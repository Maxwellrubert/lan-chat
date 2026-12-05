import hashlib
import os
import sqlite3
import threading
import time
import uuid
from typing import Any, Optional

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
UPLOAD_DIR = os.path.join(DATA_DIR, "uploads")
DB_PATH = os.path.join(DATA_DIR, "chat.db")
SCHEMA_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "schema.sql")

DEFAULT_CHAT_ID = "home"
DEFAULT_CHAT_NAME = "Home Network"

COLORS = [
    "#e57373", "#ba68c8", "#7986cb", "#4fc3f7", "#4db6ac",
    "#aed581", "#ffb74d", "#ff8a65", "#a1887f", "#90a4ae",
]

_lock = threading.Lock()
_conn: Optional[sqlite3.Connection] = None


def now_ms() -> int:
    return int(time.time() * 1000)


def color_for(user_id: str) -> str:
    return COLORS[sum(user_id.encode()) % len(COLORS)]


def _connect() -> sqlite3.Connection:
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db() -> None:
    global _conn
    with _lock:
        if _conn is None:
            _conn = _connect()
        with open(SCHEMA_PATH, "r", encoding="utf-8") as f:
            _conn.executescript(f.read())
        _conn.execute(
            "INSERT OR IGNORE INTO chats (id, type, name, created_at) VALUES (?, ?, ?, ?)",
            (DEFAULT_CHAT_ID, "group", DEFAULT_CHAT_NAME, now_ms()),
        )
        _conn.commit()


def _db() -> sqlite3.Connection:
    if _conn is None:
        init_db()
    assert _conn is not None
    return _conn


def _user_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "color": row["color"],
        "about": row["about"],
        "last_seen": row["last_seen"],
    }


def get_or_create_user(user_id: str, name: str) -> dict[str, Any]:
    with _lock:
        db = _db()
        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if row is None:
            name = (name or "Guest").strip()[:40] or "Guest"
            db.execute(
                "INSERT INTO users (id, name, color, created_at) VALUES (?, ?, ?, ?)",
                (user_id, name, color_for(user_id), now_ms()),
            )
            db.commit()
            row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        elif name and name.strip() and name.strip()[:40] != row["name"]:
            db.execute("UPDATE users SET name = ? WHERE id = ?", (name.strip()[:40], user_id))
            db.commit()
            row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        assert row is not None
        return _user_dict(row)


def update_user(user_id: str, name: Optional[str] = None, about: Optional[str] = None) -> dict[str, Any]:
    with _lock:
        db = _db()
        if name is not None and name.strip():
            db.execute("UPDATE users SET name = ? WHERE id = ?", (name.strip()[:40], user_id))
        if about is not None:
            db.execute("UPDATE users SET about = ? WHERE id = ?", (about.strip()[:120], user_id))
        db.commit()
        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        assert row is not None
        return _user_dict(row)


def touch_last_seen(user_id: str, ts: Optional[int] = None) -> None:
    with _lock:
        db = _db()
        db.execute("UPDATE users SET last_seen = ? WHERE id = ?", (ts or now_ms(), user_id))
        db.commit()


def ensure_membership(chat_id: str, user_id: str) -> None:
    with _lock:
        db = _db()
        db.execute(
            "INSERT OR IGNORE INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)",
            (chat_id, user_id, now_ms()),
        )
        db.commit()


def get_members(chat_id: str = DEFAULT_CHAT_ID) -> list[dict[str, Any]]:
    with _lock:
        db = _db()
        rows = db.execute(
            """
            SELECT u.* FROM users u
            JOIN chat_members m ON m.user_id = u.id
            WHERE m.chat_id = ?
            ORDER BY u.name COLLATE NOCASE
            """,
            (chat_id,),
        ).fetchall()
        return [_user_dict(r) for r in rows]


def get_chat(chat_id: str = DEFAULT_CHAT_ID) -> Optional[dict[str, Any]]:
    with _lock:
        row = _db().execute("SELECT * FROM chats WHERE id = ?", (chat_id,)).fetchone()
        return dict(row) if row else None


def get_all_users() -> list[dict[str, Any]]:
    with _lock:
        rows = _db().execute("SELECT * FROM users ORDER BY name COLLATE NOCASE").fetchall()
        return [_user_dict(r) for r in rows]


def is_member(chat_id: str, user_id: str) -> bool:
    with _lock:
        row = _db().execute(
            "SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?",
            (chat_id, user_id),
        ).fetchone()
        return row is not None


def direct_chat_id(user_a: str, user_b: str) -> str:
    digest = hashlib.sha1("|".join(sorted([user_a, user_b])).encode()).hexdigest()[:16]
    return f"dm:{digest}"


def get_or_create_direct_chat(user_a: str, user_b: str) -> dict[str, Any]:
    chat_id = direct_chat_id(user_a, user_b)
    with _lock:
        db = _db()
        row = db.execute("SELECT * FROM chats WHERE id = ?", (chat_id,)).fetchone()
        if row is None:
            db.execute(
                "INSERT INTO chats (id, type, name, created_at) VALUES (?, 'direct', '', ?)",
                (chat_id, now_ms()),
            )
            for uid in {user_a, user_b}:
                db.execute(
                    "INSERT OR IGNORE INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)",
                    (chat_id, uid, now_ms()),
                )
            db.commit()
        chat = db.execute("SELECT * FROM chats WHERE id = ?", (chat_id,)).fetchone()
    assert chat is not None
    return _chat_summary(chat, user_a)


def _last_message(chat_id: str) -> Optional[dict[str, Any]]:
    with _lock:
        row = _db().execute(
            "SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
            (chat_id,),
        ).fetchone()
    return serialize_message(row) if row else None


def _unread_count(chat_id: str, user_id: str) -> int:
    with _lock:
        row = _db().execute(
            """
            SELECT COUNT(*) AS total FROM messages m
            JOIN receipts r ON r.message_id = m.id
            WHERE m.chat_id = ? AND m.sender_id != ?
              AND r.user_id = ? AND r.status != 'read'
            """,
            (chat_id, user_id, user_id),
        ).fetchone()
    return int(row["total"]) if row else 0


def _chat_summary(row: sqlite3.Row, viewer_id: str) -> dict[str, Any]:
    last = _last_message(row["id"])
    return {
        "id": row["id"],
        "type": row["type"],
        "name": row["name"],
        "created_at": row["created_at"],
        "members": get_members(row["id"]),
        "last_message": last,
        "unread": _unread_count(row["id"], viewer_id),
        "last_activity": last["created_at"] if last else row["created_at"],
    }


def get_chat_summary(chat_id: str, viewer_id: str) -> Optional[dict[str, Any]]:
    with _lock:
        row = _db().execute("SELECT * FROM chats WHERE id = ?", (chat_id,)).fetchone()
    return _chat_summary(row, viewer_id) if row else None


def list_chats_for_user(user_id: str) -> list[dict[str, Any]]:
    with _lock:
        rows = _db().execute(
            """
            SELECT c.* FROM chats c
            JOIN chat_members m ON m.chat_id = c.id
            WHERE m.user_id = ?
            """,
            (user_id,),
        ).fetchall()
    chats = [_chat_summary(row, user_id) for row in rows]
    chats.sort(key=lambda chat: (0 if chat["type"] == "group" else 1, -chat["last_activity"]))
    return chats


def get_attachment(attachment_id: str) -> Optional[dict[str, Any]]:
    with _lock:
        row = _db().execute("SELECT * FROM attachments WHERE id = ?", (attachment_id,)).fetchone()
        return dict(row) if row else None


def create_attachment(filename: str, mime: str, size: int, path: str) -> dict[str, Any]:
    attachment_id = uuid.uuid4().hex
    with _lock:
        db = _db()
        db.execute(
            "INSERT INTO attachments (id, filename, mime, size, path, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (attachment_id, filename, mime, size, path, now_ms()),
        )
        db.commit()
    return {
        "id": attachment_id,
        "filename": filename,
        "mime": mime,
        "size": size,
        "url": f"/api/files/{attachment_id}",
    }


def _status_for(message_id: str, sender_id: str) -> str:
    rows = _db().execute(
        "SELECT status FROM receipts WHERE message_id = ? AND user_id != ?",
        (message_id, sender_id),
    ).fetchall()
    statuses = [r["status"] for r in rows]
    if not statuses:
        return "sent"
    if all(s == "read" for s in statuses):
        return "read"
    if all(s in ("delivered", "read") for s in statuses):
        return "delivered"
    return "sent"


def _reactions_for(message_id: str) -> list[dict[str, Any]]:
    rows = _db().execute(
        "SELECT emoji, user_id FROM reactions WHERE message_id = ?", (message_id,)
    ).fetchall()
    grouped: dict[str, list[str]] = {}
    for r in rows:
        grouped.setdefault(r["emoji"], []).append(r["user_id"])
    return [
        {"emoji": emoji, "count": len(users), "users": users}
        for emoji, users in grouped.items()
    ]


def _attachment_for(attachment_id: Optional[str]) -> Optional[dict[str, Any]]:
    if not attachment_id:
        return None
    row = _db().execute("SELECT * FROM attachments WHERE id = ?", (attachment_id,)).fetchone()
    if row is None:
        return None
    return {
        "id": row["id"],
        "filename": row["filename"],
        "mime": row["mime"],
        "size": row["size"],
        "url": f"/api/files/{row['id']}",
    }


def _reply_for(reply_to: Optional[str]) -> Optional[dict[str, Any]]:
    if not reply_to:
        return None
    row = _db().execute(
        "SELECT id, sender_id, text, kind, deleted_at FROM messages WHERE id = ?", (reply_to,)
    ).fetchone()
    if row is None:
        return None
    return {
        "id": row["id"],
        "sender_id": row["sender_id"],
        "text": "" if row["deleted_at"] else row["text"],
        "kind": row["kind"],
        "deleted": bool(row["deleted_at"]),
    }


def serialize_message(row: sqlite3.Row) -> dict[str, Any]:
    deleted = bool(row["deleted_at"])
    return {
        "id": row["id"],
        "chat_id": row["chat_id"],
        "sender_id": row["sender_id"],
        "client_id": row["client_id"],
        "kind": row["kind"],
        "text": "" if deleted else row["text"],
        "reply_to": row["reply_to"],
        "reply": _reply_for(row["reply_to"]),
        "attachment": _attachment_for(row["attachment_id"]),
        "created_at": row["created_at"],
        "edited_at": row["edited_at"],
        "deleted": deleted,
        "status": _status_for(row["id"], row["sender_id"]),
        "reactions": _reactions_for(row["id"]),
    }


def get_message(message_id: str) -> Optional[dict[str, Any]]:
    with _lock:
        row = _db().execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
        return serialize_message(row) if row else None


def create_message(
    sender_id: str,
    text: str,
    client_id: Optional[str] = None,
    kind: str = "text",
    reply_to: Optional[str] = None,
    attachment_id: Optional[str] = None,
    chat_id: str = DEFAULT_CHAT_ID,
    online_user_ids: Optional[set[str]] = None,
) -> dict[str, Any]:
    message_id = uuid.uuid4().hex
    created = now_ms()
    with _lock:
        db = _db()
        if client_id:
            existing = db.execute(
                "SELECT * FROM messages WHERE sender_id = ? AND client_id = ?",
                (sender_id, client_id),
            ).fetchone()
            if existing is not None:
                return serialize_message(existing)
        db.execute(
            """
            INSERT INTO messages
              (id, chat_id, sender_id, client_id, kind, text, reply_to, attachment_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (message_id, chat_id, sender_id, client_id, kind, text, reply_to,
             attachment_id, created),
        )
        member_rows = db.execute(
            "SELECT user_id FROM chat_members WHERE chat_id = ? AND user_id != ?",
            (chat_id, sender_id),
        ).fetchall()
        online = online_user_ids or set()
        for m in member_rows:
            uid = m["user_id"]
            status = "delivered" if uid in online else "sent"
            db.execute(
                "INSERT OR IGNORE INTO receipts (message_id, user_id, status, updated_at) VALUES (?, ?, ?, ?)",
                (message_id, uid, status, created),
            )
        db.commit()
        row = db.execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
        assert row is not None
        return serialize_message(row)


def get_history(
    chat_id: str = DEFAULT_CHAT_ID,
    before: Optional[int] = None,
    limit: int = 40,
) -> dict[str, Any]:
    limit = max(1, min(limit, 100))
    with _lock:
        db = _db()
        if before:
            rows = db.execute(
                "SELECT * FROM messages WHERE chat_id = ? AND created_at < ? "
                "ORDER BY created_at DESC, rowid DESC LIMIT ?",
                (chat_id, before, limit + 1),
            ).fetchall()
        else:
            rows = db.execute(
                "SELECT * FROM messages WHERE chat_id = ? "
                "ORDER BY created_at DESC, rowid DESC LIMIT ?",
                (chat_id, limit + 1),
            ).fetchall()
        has_more = len(rows) > limit
        rows = rows[:limit]
        messages = [serialize_message(r) for r in reversed(rows)]
        return {"messages": messages, "has_more": has_more}


def set_receipt(message_id: str, user_id: str, status: str) -> Optional[dict[str, Any]]:
    if status not in ("delivered", "read"):
        return None
    with _lock:
        db = _db()
        row = db.execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
        if row is None or row["sender_id"] == user_id:
            return None
        existing = db.execute(
            "SELECT status FROM receipts WHERE message_id = ? AND user_id = ?",
            (message_id, user_id),
        ).fetchone()
        if existing and existing["status"] == "read" and status != "read":
            return None
        db.execute(
            """
            INSERT INTO receipts (message_id, user_id, status, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(message_id, user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
            """,
            (message_id, user_id, status, now_ms()),
        )
        db.commit()
        updated = db.execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
        assert updated is not None
        msg = serialize_message(updated)
        return {
            "message_id": message_id,
            "status": msg["status"],
            "sender_id": row["sender_id"],
            "chat_id": row["chat_id"],
        }


def mark_delivered_for_user(chat_id: str, user_id: str) -> list[str]:
    updated_ids: list[str] = []
    with _lock:
        db = _db()
        rows = db.execute(
            "SELECT id FROM messages WHERE chat_id = ? AND sender_id != ?",
            (chat_id, user_id),
        ).fetchall()
        ts = now_ms()
        for r in rows:
            existing = db.execute(
                "SELECT status FROM receipts WHERE message_id = ? AND user_id = ?",
                (r["id"], user_id),
            ).fetchone()
            if existing is None:
                db.execute(
                    "INSERT INTO receipts (message_id, user_id, status, updated_at) VALUES (?, ?, 'delivered', ?)",
                    (r["id"], user_id, ts),
                )
                updated_ids.append(r["id"])
            elif existing["status"] == "sent":
                db.execute(
                    "UPDATE receipts SET status = 'delivered', updated_at = ? WHERE message_id = ? AND user_id = ?",
                    (ts, r["id"], user_id),
                )
                updated_ids.append(r["id"])
        db.commit()
    return updated_ids


def mark_all_delivered_for_user(user_id: str) -> list[dict[str, str]]:
    with _lock:
        rows = _db().execute(
            "SELECT chat_id FROM chat_members WHERE user_id = ?", (user_id,)
        ).fetchall()
    updated: list[dict[str, str]] = []
    for row in rows:
        for message_id in mark_delivered_for_user(row["chat_id"], user_id):
            updated.append({"chat_id": row["chat_id"], "message_id": message_id})
    return updated


def toggle_reaction(message_id: str, user_id: str, emoji: str) -> Optional[list[dict[str, Any]]]:
    with _lock:
        db = _db()
        if db.execute("SELECT 1 FROM messages WHERE id = ?", (message_id,)).fetchone() is None:
            return None
        existing = db.execute(
            "SELECT emoji FROM reactions WHERE message_id = ? AND user_id = ?",
            (message_id, user_id),
        ).fetchone()
        if existing:
            if existing["emoji"] == emoji:
                db.execute(
                    "DELETE FROM reactions WHERE message_id = ? AND user_id = ?",
                    (message_id, user_id),
                )
            else:
                db.execute(
                    "UPDATE reactions SET emoji = ?, created_at = ? WHERE message_id = ? AND user_id = ?",
                    (emoji, now_ms(), message_id, user_id),
                )
        else:
            db.execute(
                "INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)",
                (message_id, user_id, emoji, now_ms()),
            )
        db.commit()
        return _reactions_for(message_id)


def edit_message(message_id: str, user_id: str, text: str) -> Optional[dict[str, Any]]:
    with _lock:
        db = _db()
        row = db.execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
        if row is None or row["sender_id"] != user_id or row["deleted_at"]:
            return None
        db.execute(
            "UPDATE messages SET text = ?, edited_at = ? WHERE id = ?",
            (text.strip()[:4000], now_ms(), message_id),
        )
        db.commit()
        updated = db.execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
        assert updated is not None
        return serialize_message(updated)


def delete_message(message_id: str, user_id: str) -> Optional[dict[str, Any]]:
    with _lock:
        db = _db()
        row = db.execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
        if row is None or row["sender_id"] != user_id:
            return None
        ts = now_ms()
        db.execute(
            "UPDATE messages SET deleted_at = ?, text = '', attachment_id = NULL WHERE id = ?",
            (ts, message_id),
        )
        db.commit()
        updated = db.execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
        assert updated is not None
        return serialize_message(updated)
