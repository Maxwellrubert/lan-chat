# Home LAN Chat

A WhatsApp-style chat app for your home network. It runs on one machine on your LAN and every phone, tablet, or computer on the same network can open it in a browser. There is no cloud service, no account server, and no external database: your messages stay on your own machine.

This project is also a learning project. If you want the networking and web-platform ideas behind it explained from scratch, read [NETWORKING_AND_WEB_CONCEPTS.md](./NETWORKING_AND_WEB_CONCEPTS.md) after this file.

## Features

- One shared group chat (`Home Network`) that every user joins automatically.
- One-to-one direct messages, created on demand from the contacts list.
- Text messages, image/video previews, file attachments, and recorded voice notes.
- Reply, edit, delete, and emoji reactions.
- Sent / delivered / read ticks, typing indicators, online presence, and last seen.
- Unread badges per chat, unread count in the tab title, notification sound, and browser notifications.
- Three themes: Dark, Light, and OLED, applied before the first paint.
- Offline-first behaviour:
  - chats and messages are cached in IndexedDB,
  - text messages are queued locally while disconnected and replayed on reconnect,
  - previously viewed media can be served from the service-worker cache,
  - the app shell can load without the server once it has been installed/cached.
- Installable PWA manifest and service worker (when served from a secure context).
- SQLite persistence with message idempotency keys, so retries do not create duplicates.

## Architecture

```text
+-------------------------------------------------------------+
| Browser (phone / laptop)                                    |
|                                                             |
|  React single-page app                                      |
|  + IndexedDB (chats, messages, outbox)                      |
|  + localStorage (identity, theme)                           |
|  + Service worker (app shell + media cache)                 |
+---------------------------+---------------------------------+
                            |
              HTTP requests | WebSocket connection
        (history, uploads)  | (live messages, typing, presence)
                            |
+---------------------------v---------------------------------+
| FastAPI server on port 8000                                 |
|                                                             |
|  REST routes          WebSocket hub         Static frontend |
|       \                   |                  /              |
|        +-----------+------+-----------------+               |
|                    |                                        |
|              SQLite database                                |
|          data/chat.db + data/uploads/                       |
+-------------------------------------------------------------+
```

In development, Vite runs a second server on port 5173 and proxies `/api` and `/ws` to FastAPI on port 8000. In production, FastAPI serves the built frontend itself, so everything is on one origin and one port.

## Tech stack

| Layer | Technology |
| --- | --- |
| Backend | Python, FastAPI, Uvicorn |
| Realtime | Raw WebSocket (`/ws`), JSON events |
| Database | SQLite (WAL mode) |
| Frontend | React 19, TypeScript, Vite 6 |
| Styling | Tailwind CSS v4 with CSS variables |
| Local persistence | IndexedDB (`idb`), localStorage, Cache Storage |
| Offline/PWA | `vite-plugin-pwa` / Workbox |
| Media | Browser `File`, `FormData`, `MediaRecorder`, `getUserMedia` |

## Requirements

- Python 3.10 or newer (3.14 was used during development).
- Node.js 20 or newer and npm.
- All devices on the same LAN/Wi-Fi network.
- A modern browser.

## Quick start (production mode)

Run these commands from the project root:

```bash
python3 -m venv venv
./venv/bin/python -m pip install --upgrade pip
./venv/bin/python -m pip install -r requirements.txt

cd frontend
npm install
npm run build
cd ..

./run.sh
```

Then open:

```text
http://localhost:8000
```

`run.sh` starts Uvicorn on `0.0.0.0:8000`, which means it listens on all network interfaces, not just localhost.

The database and upload directory are created automatically under `data/`.

## Development mode

Use two terminals.

Terminal 1, backend with auto-reload:

```bash
./venv/bin/python -m uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000
```

Terminal 2, frontend dev server:

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173`. Vite proxies API and WebSocket traffic to port 8000, so you get hot reload without CORS problems.

Note: the service worker is normally disabled in Vite dev mode. To test PWA/offline behaviour, run `npm run build` and access the app through FastAPI (`run.sh`), not through the Vite dev server.

## Using it from other devices on the LAN

1. Find the server machine's LAN address:

   ```bash
   hostname -I
   # or
   ip -4 addr show
   ```

   You will see something like `192.168.1.42`.

2. Open `http://192.168.1.42:8000` on the other device.

3. If the connection fails, check:
   - both devices are on the same Wi-Fi/VLAN,
   - the router is not using "AP isolation" / "client isolation",
   - the host firewall allows TCP port 8000, for example:

     ```bash
     sudo ufw allow 8000/tcp
     ```

   - you used the correct IP and port.

### HTTPS, PWA install, and notifications on a LAN

Browsers only treat `localhost` and HTTPS sites as "secure contexts". A plain `http://192.168.x.x:8000` page is not a secure context, so on phones and other computers:

- the service worker will not register,
- offline app-shell loading will not work,
- the app cannot be installed as a PWA,
- browser notifications are unavailable.

The chat itself still works over plain HTTP on the LAN. To use the PWA/offline/notification features from other devices, put the app behind HTTPS, for example with Caddy:

```caddyfile
chat.home.lan {
    reverse_proxy 127.0.0.1:8000
    tls internal
}
```

You would then need the devices to trust Caddy's local CA (or use a real certificate for a real domain). WebSocket traffic automatically becomes `wss://` when the page is loaded over HTTPS.

On `localhost` no reverse proxy is needed; browsers treat localhost as secure.

## How the main pieces fit together

### Connection and initial state

1. The browser opens the SPA and creates or restores a local identity (`localStorage`).
2. The app hydrates cached chats and messages from IndexedDB.
3. It opens a WebSocket to `/ws?user_id=...&name=...`.
4. The server replies with a `welcome` event containing the user, their chats, all known members, and the online user list.
5. The client fetches recent messages for the selected chat over HTTP.

### Sending a message

1. The client creates a `client_id` and shows an optimistic bubble immediately.
2. It sends `message:send` over the WebSocket with the chat id and `client_id`.
3. The server inserts the message, creates per-recipient receipts, and broadcasts `message:new` to every member of that chat.
4. The client replaces the optimistic bubble with the server message (matched by `client_id`).
5. Recipients send `read` receipts when they view the message; the server aggregates the status and broadcasts `message:status`.

### Offline queue

- A text message sent while disconnected is written to the `outbox` store in IndexedDB.
- When the socket reconnects, the app re-sends every queued item with its original `client_id`.
- The database has a unique partial index on `(sender_id, client_id)`, so a retry of an already-stored message returns the existing row instead of creating a duplicate.
- Attachments cannot be queued offline because the file must first be uploaded to the server.

## HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness check |
| `GET` | `/api/history?before=&limit=` | Legacy group-chat history |
| `GET` | `/api/members` | All known users plus online ids |
| `GET` | `/api/chats?user_id=` | Chat summaries for one user |
| `GET` | `/api/chats/{chat_id}/history?user_id=&before=&limit=` | Paged chat history |
| `POST` | `/api/chats/direct` | Create/find a DM from JSON body |
| `PUT` | `/api/profile` | Update name/about from JSON body |
| `POST` | `/api/upload` | Upload a file (`multipart/form-data`) |
| `GET` | `/api/files/{attachment_id}` | Download or inline-preview an attachment |

History limits are clamped to 1-100 messages per request; the app requests 40 at a time.

## WebSocket protocol

The server and client exchange JSON text frames.

Client to server:

| Event | Important fields | Meaning |
| --- | --- | --- |
| `message:send` | `chat_id`, `client_id`, `text`, `reply_to`, `attachment_id`, `kind` | Send a message |
| `receipt` | `message_id`, `status` (`delivered` or `read`) | Mark a message seen |
| `typing` | `chat_id`, `is_typing` | Typing indicator |
| `reaction` | `message_id`, `emoji` | Toggle a reaction |
| `message:edit` | `message_id`, `text` | Edit your own message |
| `message:delete` | `message_id` | Soft-delete your own message |
| `chat:open` | `peer_id` | Open/create a direct chat |
| `ping` | none | Keepalive |

Server to client:

| Event | Important fields | Meaning |
| --- | --- | --- |
| `welcome` | `user`, `chats`, `members`, `online` | Initial state |
| `message:new` | `message` | New message in a chat |
| `message:status` | `chat_id`, `message_id`, `status` | Receipt/status change |
| `message:update` | `message` | Edited/deleted message |
| `reaction` | `chat_id`, `message_id`, `reactions` | Reaction update |
| `typing` | `chat_id`, `user_id`, `name`, `is_typing` | Typing update |
| `presence` | `user_id`, `online`, `last_seen` | User connected/disconnected |
| `chat:new` | `chat` | A direct chat was created/opened |
| `chat:opened` | `chat`, `messages`, `has_more` | Response to `chat:open` |
| `error` | `message` | Request-level error |

## Data model

| Table | Purpose |
| --- | --- |
| `users` | Identity, display name, color, about, last seen |
| `chats` | Group and direct chats (`home`, `dm:<hash>`) |
| `chat_members` | Which users belong to which chats |
| `messages` | Text/attachment messages, replies, edits, soft deletes |
| `receipts` | Per-recipient delivery/read state |
| `reactions` | One emoji per user per message |
| `attachments` | Uploaded file metadata |

Direct chat ids are deterministic: `dm:` plus the first 16 hex characters of `SHA-1(sorted user ids)`. Both participants compute the same id without a lookup table.

## Project layout

```text
.
├── backend/
│   ├── main.py          FastAPI app, REST routes, static frontend mounting
│   ├── ws.py            WebSocket connection manager and event dispatch
│   ├── db.py            SQLite access layer and serialization
│   └── schema.sql       Tables and indexes
├── frontend/
│   ├── src/
│   │   ├── App.tsx      App state, socket events, offline outbox, sends
│   │   ├── api.ts       HTTP helpers
│   │   ├── types.ts     Shared TypeScript payload types
│   │   ├── components/  Sidebar, ChatWindow, Composer, bubbles, modals
│   │   ├── hooks/       useSocket
│   │   └── lib/         IndexedDB store, themes, utilities
│   ├── index.html       No-flash theme bootstrap
│   └── vite.config.ts   Dev proxy, PWA/workbox configuration
├── data/                Created at runtime; ignored by git
├── run.sh               Production entrypoint on port 8000
├── requirements.txt
└── server.py            Early single-file prototype; superseded by backend/
```

## Configuration

- **Port**: change `--port 8000` in `run.sh` or your Uvicorn command.
- **Upload limit**: `MAX_UPLOAD_BYTES` in `backend/main.py` (25 MB).
- **Message/history limits**: `4000` characters per message, 40 messages per history page (maximum 100).
- **Database location**: `data/chat.db`; uploads in `data/uploads/`.
- **Theme storage**: `localStorage["lan-chat-theme"]`.
- **Identity storage**: `localStorage["lan-chat-identity"]`.

## Resetting the app

Stop the server, then remove the runtime data:

```bash
rm -f data/chat.db data/chat.db-shm data/chat.db-wal
rm -f data/uploads/*
```

To reset a browser's local cache, use the "Clear" button under Profile & settings, or clear site data in DevTools.

## Troubleshooting

| Problem | Likely cause / fix |
| --- | --- |
| `ModuleNotFoundError` | Install requirements with `./venv/bin/python -m pip install -r requirements.txt` |
| `pip` command misbehaves | Always call pip through Python: `./venv/bin/python -m pip ...` |
| Port already in use | Stop the other process or choose another port and update the URL |
| Phone cannot connect | Wrong IP, host firewall, different VLAN, or router AP isolation |
| WebSocket stays "connecting" | Backend not running, wrong port, or a proxy that does not forward WebSocket upgrades |
| PWA/offline/notifications missing on a phone | The page is not a secure context; use HTTPS or localhost |
| Messages duplicate after retry | Should not happen; the `(sender_id, client_id)` index makes sends idempotent. If it does, check the index exists in `schema.sql` |
| `sqlite3.OperationalError` on startup | Permissions on `data/`, or an old/incompatible database file; back up and reset it |
| Frontend shows placeholder text instead of the app | Run `npm run build` so `frontend/dist` exists, or use `npm run dev` |

## Security and limitations

This is a learning app for a trusted home LAN, not a production messenger.

- **No authentication.** A user id is a claim stored in the browser; anyone can forge one.
- **No encryption.** Plain HTTP and `ws://` are readable by anyone who can observe the network. Use HTTPS/WSS if that matters.
- **Anyone who can reach the server can join** and create a local identity.
- **No end-to-end encryption.** The server stores message text in SQLite.
- **No rate limiting or moderation.** Do not expose the port to the public internet.
- **Single-process design.** Presence lives in server memory; chat fan-out is per-process. Running multiple Uvicorn workers would require a shared presence/broadcast layer.
- **Offline is local-first, not peer-to-peer.** While the server is down, other devices cannot exchange messages. Only text can be queued from the disconnected client; attachments require an upload.
- **Notifications are page notifications, not Web Push.** They only work while the page is running and connected. Some mobile browsers do not allow constructing a notification from a page at all, so the app falls back silently. Web Push would require a push service, VAPID keys, HTTPS, and `ServiceWorkerRegistration.showNotification`.
- **Media caching depends on the browser cache and the service worker.** Large files and cold cache entries may still need the server.

## Verification commands used during development

```bash
# backend syntax check
./venv/bin/python -m py_compile backend/db.py backend/ws.py backend/main.py

# frontend type check and production build
cd frontend
npm run typecheck
npm run build
```

The project was also exercised end-to-end with WebSocket tests and a Playwright browser test covering themes, sending, direct chats, offline reload, and queued-message replay.

## License

Personal/educational project. Add a license if you intend to publish or share it.
