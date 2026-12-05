import json
from typing import Any, Optional

from fastapi import WebSocket, WebSocketDisconnect

from . import db


class ConnectionManager:
    def __init__(self) -> None:
        self.users: dict[str, set[WebSocket]] = {}
        self.sockets: dict[WebSocket, str] = {}

    def online_ids(self) -> set[str]:
        return {uid for uid, sockets in self.users.items() if sockets}

    async def register(self, websocket: WebSocket, user_id: str) -> None:
        self.users.setdefault(user_id, set()).add(websocket)
        self.sockets[websocket] = user_id

    def unregister(self, websocket: WebSocket) -> Optional[str]:
        user_id = self.sockets.pop(websocket, None)
        if user_id is None:
            return None
        sockets = self.users.get(user_id)
        if sockets is not None:
            sockets.discard(websocket)
            if not sockets:
                self.users.pop(user_id, None)
        return user_id

    def is_online(self, user_id: str) -> bool:
        return bool(self.users.get(user_id))

    async def send_to_user(self, user_id: str, payload: dict[str, Any]) -> None:
        for socket in list(self.users.get(user_id, set())):
            try:
                await socket.send_json(payload)
            except Exception:
                self.unregister(socket)

    async def broadcast(
        self,
        payload: dict[str, Any],
        exclude_user: Optional[str] = None,
        exclude_socket: Optional[WebSocket] = None,
    ) -> None:
        for socket, user_id in list(self.sockets.items()):
            if exclude_user and user_id == exclude_user:
                continue
            if exclude_socket is not None and socket is exclude_socket:
                continue
            try:
                await socket.send_json(payload)
            except Exception:
                self.unregister(socket)

    async def broadcast_users(
        self,
        user_ids: set[str] | list[str],
        payload: dict[str, Any],
        exclude_user: Optional[str] = None,
    ) -> None:
        for user_id in set(user_ids):
            if exclude_user and user_id == exclude_user:
                continue
            await self.send_to_user(user_id, payload)


manager = ConnectionManager()


async def broadcast_to_chat(
    chat_id: str,
    payload: dict[str, Any],
    exclude_user: Optional[str] = None,
) -> None:
    member_ids = [member["id"] for member in db.get_members(chat_id)]
    await manager.broadcast_users(member_ids, payload, exclude_user=exclude_user)


def _derive_kind(attachment: Optional[dict[str, Any]], requested: str) -> str:
    if attachment is None:
        return "text"
    mime = attachment.get("mime", "")
    if requested in ("image", "audio", "video", "file"):
        return requested
    if mime.startswith("image/"):
        return "image"
    if mime.startswith("audio/"):
        return "audio"
    if mime.startswith("video/"):
        return "video"
    return "file"


async def _status_broadcast(message_id: str) -> None:
    message = db.get_message(message_id)
    if message is None:
        return
    await broadcast_to_chat(
        message["chat_id"],
        {
            "type": "message:status",
            "chat_id": message["chat_id"],
            "message_id": message_id,
            "status": message["status"],
        },
    )


async def handle_connection(websocket: WebSocket) -> None:
    await websocket.accept()
    user_id = (websocket.query_params.get("user_id") or "").strip()
    name = (websocket.query_params.get("name") or "").strip()
    if not user_id:
        await websocket.close(code=4001)
        return

    user = db.get_or_create_user(user_id, name)
    db.ensure_membership(db.DEFAULT_CHAT_ID, user_id)
    await manager.register(websocket, user_id)

    delivered = db.mark_all_delivered_for_user(user_id)

    await websocket.send_json(
        {
            "type": "welcome",
            "user": user,
            "chats": db.list_chats_for_user(user_id),
            "members": db.get_all_users(),
            "online": sorted(manager.online_ids()),
        }
    )

    await manager.broadcast(
        {"type": "presence", "user_id": user_id, "online": True, "last_seen": None},
        exclude_user=user_id,
    )
    for item in delivered:
        await _status_broadcast(item["message_id"])

    try:
        while True:
            raw = await websocket.receive_text()
            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if not isinstance(data, dict):
                continue
            await _dispatch(user, websocket, data)
    except WebSocketDisconnect:
        pass
    finally:
        manager.unregister(websocket)
        if user_id not in manager.users:
            last_seen = db.now_ms()
            db.touch_last_seen(user_id, last_seen)
            await manager.broadcast(
                {
                    "type": "presence",
                    "user_id": user_id,
                    "online": False,
                    "last_seen": last_seen,
                }
            )


async def _dispatch(user: dict[str, Any], websocket: WebSocket, data: dict[str, Any]) -> None:
    event = data.get("type")

    if event == "ping":
        await websocket.send_json({"type": "pong"})
        return

    if event == "typing":
        chat_id = str(data.get("chat_id") or db.DEFAULT_CHAT_ID)
        if not db.is_member(chat_id, user["id"]):
            return
        await broadcast_to_chat(
            chat_id,
            {
                "type": "typing",
                "chat_id": chat_id,
                "user_id": user["id"],
                "name": user["name"],
                "is_typing": bool(data.get("is_typing")),
            },
            exclude_user=user["id"],
        )
        return

    if event == "message:send":
        chat_id = str(data.get("chat_id") or db.DEFAULT_CHAT_ID)
        if not db.is_member(chat_id, user["id"]):
            await websocket.send_json({"type": "error", "message": "Not a member of this chat"})
            return
        text = str(data.get("text") or "").strip()[:4000]
        reply_to = data.get("reply_to") or None
        attachment_id = data.get("attachment_id") or None
        attachment = db.get_attachment(attachment_id) if attachment_id else None
        if attachment_id and attachment is None:
            await websocket.send_json({"type": "error", "message": "Attachment not found"})
            return
        if not text and attachment is None:
            return
        kind = _derive_kind(attachment, str(data.get("kind") or "text"))
        message = db.create_message(
            sender_id=user["id"],
            text=text,
            client_id=data.get("client_id"),
            kind=kind,
            reply_to=reply_to,
            attachment_id=attachment["id"] if attachment else None,
            chat_id=chat_id,
            online_user_ids=manager.online_ids(),
        )
        await broadcast_to_chat(chat_id, {"type": "message:new", "message": message})
        return

    if event == "receipt":
        result = db.set_receipt(
            str(data.get("message_id") or ""),
            user["id"],
            str(data.get("status") or ""),
        )
        if result:
            await _status_broadcast(result["message_id"])
        return

    if event == "reaction":
        message = db.get_message(str(data.get("message_id") or ""))
        if message is None or not db.is_member(message["chat_id"], user["id"]):
            return
        reactions = db.toggle_reaction(
            message["id"],
            user["id"],
            str(data.get("emoji") or "")[:16],
        )
        if reactions is not None:
            await broadcast_to_chat(
                message["chat_id"],
                {
                    "type": "reaction",
                    "chat_id": message["chat_id"],
                    "message_id": message["id"],
                    "reactions": reactions,
                },
            )
        return

    if event == "message:edit":
        message = db.get_message(str(data.get("message_id") or ""))
        if message is None or not db.is_member(message["chat_id"], user["id"]):
            return
        updated = db.edit_message(message["id"], user["id"], str(data.get("text") or ""))
        if updated:
            await broadcast_to_chat(
                message["chat_id"],
                {"type": "message:update", "message": updated},
            )
        return

    if event == "message:delete":
        message = db.get_message(str(data.get("message_id") or ""))
        if message is None or not db.is_member(message["chat_id"], user["id"]):
            return
        updated = db.delete_message(message["id"], user["id"])
        if updated:
            await broadcast_to_chat(
                message["chat_id"],
                {"type": "message:update", "message": updated},
            )
        return

    if event == "chat:open":
        peer_id = str(data.get("peer_id") or "").strip()
        if not peer_id or peer_id == user["id"]:
            return
        chat = db.get_or_create_direct_chat(user["id"], peer_id)
        history = db.get_history(chat["id"], limit=40)
        await websocket.send_json(
            {
                "type": "chat:opened",
                "chat": db.get_chat_summary(chat["id"], user["id"]),
                "messages": history["messages"],
                "has_more": history["has_more"],
            }
        )
        peer_chat = db.get_chat_summary(chat["id"], peer_id)
        if peer_chat is not None:
            await manager.send_to_user(peer_id, {"type": "chat:new", "chat": peer_chat})
        return
