import os
import uuid
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, HTTPException, Query, UploadFile, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from . import db
from .ws import handle_connection, manager

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
DIST_DIR = Path(__file__).resolve().parent.parent / "frontend" / "dist"

app = FastAPI(title="LAN Chat")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def _startup() -> None:
    db.init_db()


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/history")
async def history(
    before: Optional[int] = Query(default=None),
    limit: int = Query(default=40, ge=1, le=100),
) -> dict:
    return db.get_history(db.DEFAULT_CHAT_ID, before=before, limit=limit)


@app.get("/api/members")
async def members() -> dict:
    return {"members": db.get_all_users(), "online": sorted(manager.online_ids())}


@app.get("/api/chats")
async def chats(user_id: str = Query(...)) -> dict:
    return {"chats": db.list_chats_for_user(user_id)}


@app.get("/api/chats/{chat_id}/history")
async def chat_history(
    chat_id: str,
    user_id: str = Query(...),
    before: Optional[int] = Query(default=None),
    limit: int = Query(default=40, ge=1, le=100),
) -> dict:
    if not db.is_member(chat_id, user_id):
        raise HTTPException(status_code=403, detail="Not a member of this chat")
    return db.get_history(chat_id, before=before, limit=limit)


@app.post("/api/chats/direct")
async def open_direct(payload: dict) -> dict:
    user_id = str(payload.get("user_id") or "").strip()
    peer_id = str(payload.get("peer_id") or "").strip()
    if not user_id or not peer_id or user_id == peer_id:
        raise HTTPException(status_code=400, detail="user_id and peer_id required")
    chat = db.get_or_create_direct_chat(user_id, peer_id)
    for viewer in {user_id, peer_id}:
        summary = db.get_chat_summary(chat["id"], viewer)
        if summary is not None:
            await manager.send_to_user(viewer, {"type": "chat:new", "chat": summary})
    return {"chat": db.get_chat_summary(chat["id"], user_id)}


@app.put("/api/profile")
async def update_profile(payload: dict) -> dict:
    user_id = str(payload.get("user_id") or "").strip()
    if not user_id:
        raise HTTPException(status_code=400, detail="user_id required")
    user = db.update_user(user_id, payload.get("name"), payload.get("about"))
    return {"user": user}


@app.post("/api/upload")
async def upload(file: UploadFile = File(...)) -> dict:
    original = Path(file.filename or "file").name[:200]
    ext = Path(original).suffix[:16]
    stored = f"{uuid.uuid4().hex}{ext}"
    path = os.path.join(db.UPLOAD_DIR, stored)
    size = 0
    try:
        with open(path, "wb") as out:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="File too large (max 25 MB)")
                out.write(chunk)
    except HTTPException:
        if os.path.exists(path):
            os.remove(path)
        raise
    finally:
        await file.close()
    attachment = db.create_attachment(
        filename=original,
        mime=file.content_type or "application/octet-stream",
        size=size,
        path=path,
    )
    return {"attachment": attachment}


@app.get("/api/files/{attachment_id}")
async def download(attachment_id: str) -> FileResponse:
    attachment = db.get_attachment(attachment_id)
    if attachment is None or not os.path.exists(attachment["path"]):
        raise HTTPException(status_code=404, detail="File not found")
    inline = attachment["mime"].startswith(("image/", "audio/", "video/"))
    return FileResponse(
        attachment["path"],
        media_type=attachment["mime"],
        filename=None if inline else attachment["filename"],
        content_disposition_type="inline" if inline else "attachment",
    )


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    await handle_connection(websocket)


if DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(DIST_DIR), html=True), name="static")
else:

    @app.get("/", response_class=HTMLResponse)
    async def placeholder() -> str:
        return (
            "<h1>LAN Chat backend is running</h1>"
            "<p>Frontend not built. Run <code>cd frontend && npm install && npm run build</code>, "
            "or use <code>npm run dev</code> during development.</p>"
        )
