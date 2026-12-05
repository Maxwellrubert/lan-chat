# Networking and Web Concepts Behind Home LAN Chat

This document explains the networking and web-platform ideas used in this project. It is written for someone who is new to networking and wants to connect the theory to real code. Read it with the source open: every section points at the part of the app where the concept appears.

The short version:

- A browser talks to a Python server over **HTTP** for ordinary request/response work.
- The same browser also keeps a **WebSocket** open for realtime events.
- The server stores data in **SQLite** and uploads in a folder.
- The browser caches data locally with **localStorage**, **IndexedDB**, and a **service worker** so the app keeps working when the network drops.

---

## 1. The big picture: layers

Networking is easier if you think in layers. A chat message passes through all of these:

| Layer | What it does here | Example |
| --- | --- | --- |
| Physical / Wi-Fi | Moves radio packets between devices | Your phone and laptop on the same router |
| IP | Addresses devices and routes packets | `192.168.1.42` |
| TCP | Reliable, ordered byte stream | The connection under HTTP and WebSocket |
| HTTP / WebSocket | Application-level message formats | `GET /api/chats`, `message:send` |
| App protocol | Our JSON event names and fields | `{"type":"message:send", ...}` |
| UI / local state | React state, IndexedDB, service worker | Optimistic bubble, offline outbox |

Each layer only needs to understand the layer above and below it. The browser handles Wi-Fi, IP, and TCP for you. This project writes code at the HTTP/WebSocket layer and above.

---

## 2. Hosts, clients, servers, and LANs

- A **host** is any device with an address: your phone, laptop, or the machine running the app.
- A **client** asks for something. Here, the browser is the client.
- A **server** waits for requests and answers. Here, FastAPI/Uvicorn is the server.
- A **LAN** (Local Area Network) is a group of devices that can reach each other directly, usually through one home router.

This project is **client-server**, not peer-to-peer. Every message goes:

```text
phone browser  ->  FastAPI server  ->  other browsers
```

The server is the central meeting point. That is why messages cannot move between devices while the server is off, and why the server can store history.

The server binds to `0.0.0.0` in `run.sh`:

```bash
--host 0.0.0.0 --port 8000
```

`0.0.0.0` is a **wildcard bind address**. It means "listen on every network interface this machine has", not "this machine's address". A client cannot usefully connect to `0.0.0.0`; it connects to the machine's real LAN IP or to `127.0.0.1`.

If you used `--host 127.0.0.1` instead, only programs on the same machine could connect. That is a good experiment: try it, then try opening the app from your phone. The connection will fail.

### IP addresses you will see

| Address | Meaning |
| --- | --- |
| `127.0.0.1` | IPv4 loopback: "this same machine" |
| `::1` | IPv6 loopback |
| `0.0.0.0` | Wildcard bind address on the server |
| `192.168.x.x` | Common home LAN private address |
| `10.x.x.x` | Private address range |
| `172.16.x.x` - `172.31.x.x` | Private address range |
| `169.254.x.x` | Link-local address, often a sign DHCP failed |

Private addresses are not routable on the public internet. Your router translates them when you browse the web (**NAT**, Network Address Translation). For this project all devices are on the same LAN, so no NAT or port forwarding is involved.

Find your address with:

```bash
hostname -I
ip -4 addr show
```

### DNS

**DNS** translates names like `example.com` into IP addresses. This project usually does not use DNS names between devices; you type the LAN IP directly. `localhost` is a special name that the operating system resolves to loopback.

You could give the server a local name with mDNS/Avahi (for example `chat.local`), but that is optional and depends on the network. A fixed IP or router DHCP reservation is simpler for a beginner project.

---

## 3. Ports and sockets

An IP address identifies a machine. A **port** identifies a program on that machine. A **socket** is roughly an IP address plus a port plus a protocol.

- FastAPI listens on TCP port **8000** in production.
- Vite's dev server listens on port **5173** by default in development.
- Browsers pick random **ephemeral ports** for their side of each connection.

A connection is identified by four values:

```text
(client IP, client port, server IP, server port)
```

That is how one server can handle many browsers at once: each browser connection has a different client port.

Useful commands:

```bash
ss -ltnp | grep 8000        # who is listening on 8000
lsof -i :8000               # alternative on some systems
nc -vz 127.0.0.1 8000       # can I open a TCP connection?
```

Ports below 1024 are traditionally privileged; port 8000 is unprivileged, which is why you do not need `sudo` to run this app.

---

## 4. TCP and UDP

Most of this app uses **TCP**.

TCP gives you:

- a connection that is established before data flows,
- reliable delivery (lost packets are retransmitted),
- ordered bytes (data arrives in the order it was sent),
- flow control and congestion control.

TCP starts with a **three-way handshake**:

```text
client -> server: SYN
server -> client: SYN + ACK
client -> server: ACK
```

HTTP and WebSocket both run on top of TCP. When the browser opens `http://192.168.1.42:8000`, it first completes a TCP connection, then sends an HTTP request.

**UDP** is connectionless, does not guarantee delivery or order, and has less overhead. Voice/video calls and games often use UDP because a late packet is less useful than a fresh one. This project does not use UDP directly.

WebRTC (not used here) is interesting because it can use UDP for peer-to-peer audio/video/data. See section 14.

---

## 5. HTTP fundamentals

HTTP is a **request/response** protocol. The client sends a request; the server sends one response. HTTP itself is stateless: each request is independent. Our app state lives in SQLite, browser storage, and the WebSocket, not in HTTP itself.

### Request anatomy

```http
GET /api/chats?user_id=alice HTTP/1.1
Host: 192.168.1.42:8000
Accept: application/json
```

- **Method**: `GET`, `POST`, `PUT`, and others describe intent.
- **Path**: `/api/chats`.
- **Query string**: `?user_id=alice` supplies parameters.
- **Headers**: metadata such as `Host`, `Content-Type`, `Accept`.
- **Body**: optional data for `POST`/`PUT`.

### Response anatomy

```http
HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: 1234

{"chats": [...]}
```

- **Status code**: `200` success, `400` bad request, `403` forbidden, `404` not found, `413` payload too large, `422` validation error, `500` server error.
- **Headers** describe the body.
- **Body** carries the data, often JSON here.

The app's REST routes live in `backend/main.py`. For example:

```python
@app.get("/api/chats")
async def chats(user_id: str = Query(...)) -> dict:
    return {"chats": db.list_chats_for_user(user_id)}
```

FastAPI turns this Python function into an HTTP endpoint, validates `user_id`, and serializes the returned dict to JSON.

### Statelessness and why it matters

HTTP does not remember the previous request. If the server restarts between two requests, nothing is lost except in-memory presence, because data is in SQLite. The client must send whatever context the server needs, such as `user_id` in the query string.

This is also a security weakness in this learning app: `user_id` is not a password or token. Anyone can send someone else's id. We will return to that in section 12.

### JSON

**JSON** (JavaScript Object Notation) is a text format for structured data:

```json
{
  "type": "message:send",
  "chat_id": "home",
  "client_id": "c1a4...",
  "text": "hello"
}
```

It is easy for browsers and Python to parse. Python's `json` module parses WebSocket frames; the browser's `JSON.parse`/`JSON.stringify` does the same on the client.

Timestamps in this project are Unix milliseconds (an integer), for example `1730000000000`. That avoids timezone ambiguity on the wire; formatting happens in the browser.

### MIME types and Content-Type

A **MIME type** says what kind of data a body contains:

- `application/json`
- `text/plain`
- `image/png`
- `audio/webm`
- `multipart/form-data` for file uploads

The server stores the MIME type reported by the upload and uses it when serving the file back. In `backend/main.py`, images/audio/video are served `inline` so the browser can preview them; other files are served as `attachment` so the browser downloads them:

```python
inline = attachment["mime"].startswith(("image/", "audio/", "video/"))
return FileResponse(..., content_disposition_type="inline" if inline else "attachment")
```

### File uploads: multipart/form-data

A file cannot be put cleanly into JSON. The browser sends a **multipart/form-data** body: a boundary separates form fields and file bytes. The frontend builds it with `FormData`:

```ts
const body = new FormData();
body.append("file", file);
await fetch("/api/upload", { method: "POST", body });
```

On the server, FastAPI exposes it as an `UploadFile`. The upload route reads the stream in 1 MB chunks, enforces a 25 MB limit, and deletes a partial file if the limit is exceeded. Streaming matters for memory: you do not want to load a large file entirely into RAM.

The filename is sanitized to its basename and a random storage name is used on disk. The original name and MIME type are kept in the database for display and download.

### Range requests and media

Browsers often request only part of an audio or video file using an HTTP `Range` header, for example `Range: bytes=0-1048575`. The response is `206 Partial Content`. This lets playback start before the whole file is downloaded and lets the user seek.

The service-worker configuration enables `rangeRequests: true` for cached media. Caching partial responses is tricky; the online experience still works even if a cold media file is not fully cached.

### Caching headers and HTTP caching

HTTP has its own caching rules (`Cache-Control`, `ETag`, etc.). This project relies mostly on the **service worker** for offline caching rather than fine-grained HTTP cache headers. That is simpler for a learning app, but it means you should not expect long-term browser HTTP caching of API responses.

---

## 6. Same-origin, CORS, and proxies

### Origin

An **origin** is `scheme + host + port`:

- `http://localhost:5173` is one origin.
- `http://localhost:8000` is a different origin.

The browser's **same-origin policy** restricts some cross-origin reads for security. A page from one origin cannot freely read responses from another origin unless the other origin allows it with **CORS** (Cross-Origin Resource Sharing) headers.

### Production: one origin

In production, FastAPI serves the built frontend and the API on the same origin `http://server:8000`. The browser sees every request as same-origin. No CORS issue.

`backend/main.py` mounts the built `frontend/dist` at `/` after defining the API routes. That is why `/api/...` still works while `/` serves `index.html` and `/assets/...` serves JavaScript/CSS.

### Development: Vite proxy

In development, the page is served by Vite on `:5173`, but the API is on `:8000`. Instead of making the browser do a cross-origin request, Vite **proxies** `/api` and `/ws` to `:8000`:

```ts
server: {
  proxy: {
    "/api": "http://localhost:8000",
    "/ws": { target: "ws://localhost:8000", ws: true },
  },
}
```

A proxy is a server-side forwarder. The browser thinks it is talking to `:5173`; Vite forwards the request to `:8000` and returns the response. The browser never sees a cross-origin request, so CORS is unnecessary in normal development.

WebSocket upgrades need special proxy support; that is what `ws: true` does.

### The CORS middleware

`backend/main.py` also enables a permissive CORS middleware:

```python
allow_origins=["*"]
```

For normal use this is redundant because of the proxy/same-origin setup. More importantly, **CORS is not authentication or access control**. It is a browser rule about reading responses, not a server-side permission system. Do not treat `allow_origins=["*"]` as "public and safe"; it just tells browsers they may read the responses.

---

## 7. WebSocket: realtime, two-way, long-lived

HTTP is request/response: the client asks, the server answers. A chat needs the server to push events even when the client did not ask. Options include polling, Server-Sent Events, and WebSockets.

This project uses a **WebSocket** at `/ws`.

### The upgrade handshake

A WebSocket starts life as an HTTP `GET` with special headers:

```http
GET /ws?user_id=alice&name=Alice HTTP/1.1
Host: 192.168.1.42:8000
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Key: <random>
Sec-WebSocket-Version: 13
```

If the server accepts, it responds:

```http
HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: <derived from key>
```

After that, the connection is no longer HTTP request/response. It is a **full-duplex** stream of WebSocket **frames** in both directions until one side closes. Frames can be text or binary; this project uses text frames containing JSON.

The initial query string is how the client says who it is:

```ts
const url = `${proto}://${location.host}/ws?user_id=${...}&name=${...}`;
const ws = new WebSocket(url);
```

FastAPI exposes this as:

```python
@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    await handle_connection(websocket)
```

`handle_connection` in `backend/ws.py` accepts the socket, reads the query parameters, creates/looks up the user, registers the socket, sends `welcome`, and then loops on incoming frames.

### Why not polling or SSE?

- **Polling** asks the server repeatedly, "any new messages?" It works but wastes requests and adds latency.
- **SSE (Server-Sent Events)** is one-way server-to-client. It is great for feeds, but receipts/typing/messages also need client-to-server events.
- **WebSocket** gives both directions on one persistent connection.

### Application protocol on top of WebSocket

The WebSocket transport just carries frames. This project defines its own small JSON protocol:

```json
{ "type": "message:send", "chat_id": "home", "client_id": "abc", "text": "hi" }
```

The server switches on `type` in `_dispatch`:

```python
if event == "message:send": ...
if event == "receipt": ...
if event == "typing": ...
```

This is a common pattern: use a standard transport (WebSocket) and a small application-level event schema on top.

### Fan-out and chat scoping

When a message is inserted, the server must deliver it to every member of that chat, not to every connected user. `broadcast_to_chat` queries `chat_members` and sends to each member's sockets:

```python
member_ids = [member["id"] for member in db.get_members(chat_id)]
await manager.broadcast_users(member_ids, payload, exclude_user=...)
```

Events such as typing, receipts, and reactions also carry `chat_id`, so the client knows which conversation they belong to.

The connection manager stores a **set of sockets per user**:

```python
self.users: dict[str, set[WebSocket]]
```

That supports multiple tabs or devices for the same identity. A user is considered online while at least one socket remains.

### Heartbeat / keepalive

Idle TCP connections can be dropped by routers, proxies, or phone networks. The client sends a small `ping` every 25 seconds:

```ts
setInterval(() => ws.send(JSON.stringify({ type: "ping" })), 25_000);
```

The server answers with `pong`. This is a heartbeat. It keeps the path active and gives the connection a reason to notice failure. The current app does not implement a strict "no pong within N seconds, close the socket" watchdog; that is a good improvement exercise.

A related WebSocket feature is protocol-level ping/pong frames, which browsers handle internally. Application-level JSON pings are easier to observe and log while learning.

### Disconnects and reconnect backoff

When the socket closes, the app sets connection state to offline and reconnects with **exponential backoff**:

```ts
const delay = Math.min(1000 * 2 ** retry, 15_000);
```

The delays are roughly 1 s, 2 s, 4 s, 8 s, then 15 s maximum. Backoff prevents a broken server from being hammered by every client at once. On success, `retry` resets to zero.

The server closes with a custom code `4001` if `user_id` is missing. WebSocket close codes in the 4000-4999 range are reserved for applications.

### Connection lifecycle in this app

```text
Browser                              Server
   |                                   |
   |--- TCP connect ------------------>|
   |--- HTTP Upgrade /ws ------------->|
   |<-- 101 Switching Protocols -------|
   |<-- welcome {user,chats,members} --|
   |--- GET /api/chats/{id}/history -->|  (separate HTTP request)
   |<-- history JSON ------------------|
   |<-- presence (to other users) -----|
   |                                   |
   |<====== JSON events both ways =====>|
```

The `welcome` event deliberately does not include the full message history. It sends chat summaries and members; the client fetches the active chat's history over HTTP, which is easier to paginate than a WebSocket event.

---

## 8. Presence, typing, and ephemeral state

**Presence** means "is this user online right now?"

- The server keeps an in-memory `dict` from user id to sockets.
- On connect, it broadcasts `presence` with `online: true`.
- On disconnect, if no sockets remain, it stores `last_seen` in SQLite and broadcasts `presence` with `online: false` and the timestamp.
- The client shows a green dot and "online" or "last seen ...".

Presence is **ephemeral**: it lives in server memory. If the server restarts, its online map is empty until clients reconnect. `last_seen` survives because it is in the database.

**Typing** is also ephemeral and best-effort:

- The client sends `typing` at most about once every 1.5 seconds while the user types.
- It sends `is_typing: false` after 2.5 seconds of inactivity or when the text is submitted.
- The receiving client hides the indicator after 3.5 seconds even if no "stop" arrived.

Typing indicators are not persisted and not reliable; losing one is harmless. This is a deliberate design choice: not every piece of state needs to be durable.

---

## 9. Message delivery, receipts, and idempotency

### What "delivered" means here

Each message gets one **receipt row per recipient** in the `receipts` table. The status is a small state machine:

```text
sent -> delivered -> read
```

- When a message is inserted, recipients who are currently online get `delivered`; offline recipients get `sent`.
- When a user connects, the server marks all undelivered messages in their chats as `delivered`.
- When the user actually views a chat, the client sends `receipt` with `status: "read"`.
- The sender's displayed status is aggregated in `_status_for`:
  - all recipients read -> `read`
  - all recipients delivered or read -> `delivered`
  - otherwise -> `sent`

A direct message has one recipient, so the aggregation is simple. A group message waits for everyone.

### Unread counts

Unread is not stored as a counter that can drift. It is derived from receipts:

```sql
SELECT COUNT(*) FROM messages m
JOIN receipts r ON r.message_id = m.id
WHERE m.chat_id = ? AND m.sender_id != ?
  AND r.user_id = ? AND r.status != 'read'
```

Derived state is easier to keep correct than a manually incremented counter. The trade-off is a query per chat summary, which is fine at this scale.

### At-least-once delivery and duplicates

TCP guarantees ordered delivery **while a connection is alive**, but the application can still create duplicates:

- the client sends a message,
- the server stores it and broadcasts it,
- the connection drops before the client sees the acknowledgement,
- the client reconnects and re-sends.

This is the classic **at-least-once** problem. The fix is an **idempotency key**. The client generates `client_id` and keeps it stable across retries. The database enforces:

```sql
CREATE UNIQUE INDEX idx_messages_sender_client
  ON messages(sender_id, client_id) WHERE client_id IS NOT NULL;
```

`create_message` first looks for an existing `(sender_id, client_id)`. If found, it returns the existing message instead of inserting a new one. The retry is therefore safe. The client also deduplicates in the UI by `client_id` or message `id`.

"Exactly once" is hard across a network. A practical design is "at-least-once delivery plus idempotent processing", which is what this app does.

### Receipts are also idempotent

`set_receipt` uses an upsert on `(message_id, user_id)` and refuses to move a receipt backwards from `read` to `delivered`. Repeating a receipt is harmless.

---

## 10. Offline-first: local state, outbox, and eventual consistency

A normal chat app assumes the network is there. An **offline-first** app assumes it will disappear.

### What is cached where

| Storage | Used for | Why |
| --- | --- | --- |
| `localStorage` | Identity and theme | Tiny, synchronous, string-only |
| **IndexedDB** | Chats, messages, members, outbox | Large structured data, asynchronous |
| **Cache Storage** | App shell via service worker, media cache | HTTP responses available offline |
| React state | Current UI | Fast rendering |

`localStorage` is simple but synchronous and limited (roughly a few MB). IndexedDB is asynchronous and designed for larger structured data, which is why messages live there.

The IndexedDB schema is in `frontend/src/lib/localStore.ts`:

- `chats` keyed by `id`
- `messages` keyed by `id`, with indexes `by_chat` and `by_chat_created`
- `members`
- `kv` for small values such as the active chat
- `outbox` keyed by `client_id`

### Hydration before connecting

On startup, the app must not connect and immediately overwrite local state with server state before the local cache is ready. The flow is:

1. load identity from `localStorage`,
2. asynchronously load chats/messages/outbox from IndexedDB,
3. set `hydrated = true`,
4. only then enable the WebSocket hook.

`useSocket` takes an `enabled` flag; the socket effect does nothing until hydration is complete.

### Optimistic UI

When you press send, the bubble appears immediately with `pending: true`. The client does not wait for the server round trip before showing it. This is an **optimistic update**: assume success, then reconcile.

- If the send succeeds, the server's `message:new` event replaces the optimistic message, matched by `client_id`.
- If the send fails, the app either queues it or removes the optimistic bubble.

Optimistic UI makes the app feel fast, but it means the UI can briefly show something the server has not accepted.

### The outbox

Only text messages can be queued offline, because attachments require an upload first.

```text
user presses send while offline
  -> message added to IndexedDB outbox
  -> optimistic bubble rendered
  -> user reloads or reconnects
  -> app re-sends each outbox item with the same client_id
  -> server deduplicates
  -> message:new arrives
  -> outbox item removed
```

The outbox is a tiny **durable queue**. A queue plus idempotent processing is how many real systems survive unreliable networks.

### Reconciliation and eventual consistency

There are two copies of state: the client cache and the server database. They can temporarily disagree.

- The **server is authoritative** for message existence and status.
- The client cache is for speed and offline reads.
- Merge logic keeps optimistic messages that the server has not seen yet, while accepting server versions of messages it has.

This is **eventual consistency**: after reconnecting and flushing, both sides converge. It is not immediate consistency, and during the gap the UI may show pending items.

One limitation: if two devices edit the same message offline, there is no conflict resolution beyond "server wins when accepted". This project only queues new text, not edits, which keeps the problem small.

### What "offline" means here

There are two different cases:

1. **This device lost the server connection** but the server is running. The outbox replays when the device reconnects. Other devices may have sent messages that are waiting on the server.
2. **The server itself is down.** No device can exchange new messages with another device. There is no peer-to-peer fallback. The UI still opens from cache and queues text, but nothing can be delivered until the server returns.

Case 2 is why this is not "serverless" or "peer-to-peer". It is local-first caching around a central server.

---

## 11. Static files, SPAs, and history fallback

The frontend is a **single-page application (SPA)**:

- the server sends one `index.html`,
- JavaScript renders the current screen,
- navigation between chats does not request a new HTML page.

In production, FastAPI mounts `frontend/dist` at `/`. Any unknown path falls back to `index.html` so client-side routing can take over. The service worker also configures:

```ts
navigateFallback: "/index.html",
navigateFallbackDenylist: [/^\/api/, /^\/ws/],
```

That means a navigation request to `/anything` returns the app shell, but `/api/...` and `/ws` are never replaced by HTML. This is important: you do not want an API call to accidentally receive `index.html`.

Vite bundles the app for production: TypeScript is type-checked, modules are bundled, CSS is processed, and assets are hashed for cache busting. The development server skips most of that and serves modules directly for fast reloads.

---

## 12. Security, trust, and secure contexts

This is a home-LAN learning app. Its security model is deliberately simple, and it is important to know the limits.

### No authentication

There is no login, password, token, or session. The browser generates a random `user_id`, stores it in `localStorage`, and sends it in the WebSocket query string and API query parameters.

Consequences:

- anyone can claim any `user_id`,
- anyone who can reach the server can create an identity,
- `user_id` is an **identity claim**, not proof of identity.

Adding real authentication would mean issuing a secret token or using a session cookie, verifying it on every HTTP request and WebSocket connection, and never trusting a client-supplied id on its own.

### No transport encryption

Plain HTTP and `ws://` are readable and modifiable by anyone who can observe the network. On a home Wi-Fi network that is usually a small risk, but it is not zero. HTTPS (`https://`) and WSS (`wss://`) use **TLS** to encrypt and authenticate the connection.

If you put Caddy or another reverse proxy in front of the app with TLS, the browser-to-proxy hop is encrypted. The proxy-to-FastAPI hop on the same machine is usually plain HTTP, which is normal.

### Secure contexts

Browsers call a page a **secure context** when it is loaded over HTTPS, or from `localhost`. Many powerful APIs require one:

- service workers (and therefore PWA offline support),
- notifications,
- camera/microphone in many cases (including `getUserMedia`),
- clipboard and others.

A phone opening `http://192.168.1.42:8000` is **not** a secure context. The chat still works, but offline/PWA/notification features do not. This is a browser rule, not a bug in the app.

### XSS and rendering

React escapes text by default. Message text is rendered as text, not HTML, so a message containing `<script>` is displayed literally rather than executed. Do not add `dangerouslySetInnerHTML` for user content.

Filenames and messages are still untrusted input. The server caps text at 4000 characters and uploads at 25 MB, but there is no malware scanning or content moderation. Treat uploaded files as untrusted.

### CORS is not authorization

CORS controls whether a browser allows a page from one origin to read a response from another origin. It does not stop `curl`, a malicious native app, or a direct connection from accessing the server. Access control must be enforced on the server (authentication, authorization, network restrictions), not by CORS alone.

### Denial of service and abuse

There is no rate limiting. A user could spam messages, open many sockets, or upload large files. This is acceptable for a trusted LAN learning project but not for exposure to the internet.

---

## 13. NAT, firewalls, and AP isolation

### Do you need port forwarding?

No, for devices on the same LAN. The server is already inside the private network; other devices connect directly to its private IP and port. NAT only matters when crossing from the private network to the public internet.

If you wanted to reach the server from outside your home, you would need one of:

- a VPN into your LAN (safest for this app),
- a reverse proxy/tunnel with HTTPS,
- port forwarding plus firewall rules, which exposes the service and is risky without authentication.

### Firewalls

A host firewall may block inbound port 8000 even though the server is listening. On Linux with UFW:

```bash
sudo ufw allow 8000/tcp
```

On other systems, allow the app/port in the firewall settings.

### AP isolation

Many routers have "AP isolation", "client isolation", or "guest network isolation". It prevents Wi-Fi clients from talking to each other. If your phone cannot reach the laptop, this is a common cause. Use the main network and disable isolation, or connect both devices in a way that allows local traffic.

### Checking reachability

```bash
ping 192.168.1.42        # ICMP may be blocked even when TCP works
nc -vz 192.168.1.42 8000 # checks the actual TCP port
curl http://192.168.1.42:8000/api/health
```

A failed `ping` is not proof that the app is unreachable; some firewalls drop ICMP but allow TCP.

---

## 14. WebRTC, Web Push, and other things this app does not use

### WebRTC (peer-to-peer)

WebRTC can connect two browsers directly for audio, video, and data. It is how many video calls and some "serverless" chat apps work.

It is much more complex than a WebSocket server:

- **Signaling**: peers still need a server to exchange session descriptions and candidates.
- **ICE**: the process of finding a working network path.
- **STUN**: helps a peer discover its public address behind NAT.
- **TURN**: a relay for when direct peer-to-peer fails (symmetric NAT, restrictive firewalls).
- **UDP/NAT traversal**: direct connections often use UDP and may require relays.

For a beginner LAN project, a central FastAPI server is far simpler and more reliable. WebRTC would be a good next project once the client-server version is comfortable.

### Web Push

This app uses the page-level `Notification` API while the page is open. It does **not** use Web Push.

Web Push lets a service worker receive a push message from a push service even when the page is closed. It requires:

- HTTPS,
- a service worker,
- a push subscription,
- VAPID keys,
- a browser push service.

That is a separate architecture. The current notifications are best-effort and depend on the tab staying alive.

### Server-Sent Events (SSE)

SSE is a one-way server-to-client stream over HTTP. It is simpler than WebSockets for feeds but does not provide client-to-server events over the same connection. This app needs both directions, so WebSocket fits better.

---

## 15. The web platform features used in the frontend

### React

- **Components** describe UI as a function of props and state: `Sidebar`, `ChatWindow`, `Composer`, `MessageBubble`.
- **State** (`useState`) holds chats, messages, connection status, errors, and so on.
- **Effects** (`useEffect`) synchronize with external systems: WebSocket events, IndexedDB writes, timers, document title.
- **Refs** (`useRef`) hold mutable values that do not trigger a render, such as the WebSocket instance, typing timers, and the latest active chat id inside event handlers.
- **`useMemo` / `useCallback`** avoid recomputing or recreating values when dependencies have not changed.
- **Derived state** such as unread totals and sorted chat lists is computed from source state rather than stored twice.

A subtle React issue appears in the socket code: event handlers close over the values from the render in which they were created. The app stores the latest handler in a ref so the socket can call it without reconnecting on every render.

### Vite

Vite has two roles:

- **Dev server**: serves source modules on demand, provides hot module replacement, and proxies `/api` and `/ws`.
- **Bundler**: `npm run build` type-checks and produces optimized, hashed static assets in `frontend/dist`.

The production build is what FastAPI serves.

### Tailwind CSS v4 and CSS variables

The app uses Tailwind utility classes for layout and spacing, but colors come from CSS custom properties. `src/index.css` defines tokens such as:

```css
--app, --panel, --border, --accent, --bubble-in, --bubble-out, --primary
```

and maps them into Tailwind with `@theme inline`, for example `--color-app: var(--app)`. This lets components write `bg-app`, `text-primary`, or `border-border`.

Themes are implemented by changing the variables under a `data-theme` attribute:

```css
:root, [data-theme="dark"] { ... }
[data-theme="light"] { ... }
[data-theme="oled"] { ... }
```

`color-scheme: light` or `dark` tells the browser how to render form controls, scrollbars, and other native UI.

A small inline script in `index.html` reads the saved theme **before** React loads, so the page does not flash the wrong theme on startup. React then keeps the theme in sync and persists changes to `localStorage`.

### Fetch API and async/await

All HTTP calls use the browser `fetch` API with `async/await`:

```ts
const res = await fetch(`/api/chats?user_id=${encodeURIComponent(userId)}`);
if (!res.ok) throw new Error("Could not load chats");
const data = await res.json();
```

`encodeURIComponent` matters: it escapes characters that would otherwise break the URL (spaces, `&`, `?`, etc.).

### localStorage vs IndexedDB vs Cache Storage

| API | Best for | Sync/async | Data shape |
| --- | --- | --- | --- |
| `localStorage` | tiny settings/identity | synchronous | strings |
| IndexedDB | large structured app data | asynchronous | objects, indexes, cursors |
| Cache Storage | HTTP request/response pairs | asynchronous | `Request`/`Response` |

Using the right storage matters. Putting every message in `localStorage` would be slow and size-limited. Putting the theme in IndexedDB would work but adds unnecessary async complexity.

### Service workers and Workbox

A **service worker** is a background script that sits between the page and the network. It can intercept `fetch` events and answer from a cache.

`vite-plugin-pwa` generates the service worker with Workbox. Key behaviour:

- **Precache** the built app shell (`index.html`, JS, CSS, icons) at install time.
- **Navigate fallback**: an offline navigation gets the cached `index.html`.
- **Runtime caching** for `/api/files/*` with `CacheFirst` in a cache named `lan-chat-media`.
- `registerType: "autoUpdate"` updates the service worker when a new build is deployed.

`CacheFirst` means: use the cache if present, otherwise fetch and cache. Attachment URLs contain random, immutable ids, so a stale cache entry is not a correctness problem: the same URL always means the same file.

Service worker caching is different from "the app is a PWA". The manifest makes it installable; the service worker makes it work offline. Both need a secure context on real devices.

### Notifications

The app calls `Notification.requestPermission()` after a user action and then creates notifications with `new Notification(...)`. This is the page Notification API, not Web Push. It works only while the page is alive and has permission. Some mobile browsers do not support the `Notification` constructor from a page at all; the app catches that and continues without a notification. The service-worker method `ServiceWorkerRegistration.showNotification` is the more portable approach and is required for real Web Push.

### MediaRecorder and getUserMedia

Voice notes use:

1. `navigator.mediaDevices.getUserMedia({ audio: true })` to ask for microphone permission,
2. `MediaRecorder` to collect chunks of audio,
3. `Blob` to combine the chunks,
4. `FormData` + `fetch` to upload the blob as a file.

The server stores it like any other attachment, and the message kind is `audio`.

### Web Audio API

The "ping" sound is generated at runtime with an `OscillatorNode` and a `GainNode`. No audio file is needed. This is the Web Audio API: you build a tiny audio graph in JavaScript.

### Other browser APIs

- `crypto.randomUUID()` for ids.
- `Intl`/`toLocaleTimeString` for readable times.
- `document.visibilityState` to detect whether the tab is hidden.
- CSS `env(safe-area-inset-*)` for notched phones.
- `File`/`Blob`/`FormData` for uploads.
- `window.confirm` for a simple delete confirmation.

---

## 16. End-to-end event flows

### First connection

```text
Browser                                   Server
   |                                        |
   |-- GET / (HTML, JS, CSS) -------------->|
   |<-- SPA assets -------------------------|
   |                                        |
   |-- WS /ws?user_id=alice&name=Alice ---->|
   |<-- 101 Switching Protocols ------------|
   |<-- welcome {user,chats,members,online} |
   |-- GET /api/chats/home/history -------->|
   |<-- {messages, has_more} ---------------|
   |                                        |
   |     server also broadcasts presence    |
   |     to other connected users           |
```

### Sending a message and reading it

```text
Alice browser          Server                 Bob browser
     |                    |                       |
     |-- message:send --->|                       |
     |   {client_id}      |-- INSERT message      |
     |                    |-- INSERT receipts     |
     |<-- message:new ----|---- message:new ----->|
     |   (replaces pending|                       |
     |    bubble)         |                       |
     |                    |<---- receipt read ----|
     |                    |-- UPDATE receipt      |
     |<-- message:status -|---- message:status -->|
     |   status=read      |    status=read        |
```

### Typing indicator

```text
Alice -- typing {chat_id, is_typing:true} --> Server
Server -- typing {chat_id, user_id, name} --> Bob
Alice -- typing {chat_id, is_typing:false} -> Server   (after idle)
```

Typing is not stored in the database. If the stop event is lost, Bob's client hides the indicator after 3.5 seconds.

### Opening a direct chat

```text
Alice -- chat:open {peer_id: bob} --> Server
Server -- find or create chat id "dm:<hash>"
Server -- chat:opened {chat,messages,has_more} --> Alice
Server -- chat:new {chat} ---------------------> Bob
```

Both users compute the same deterministic chat id from their two user ids, so no central "create chat" negotiation is needed beyond the first lookup.

### Offline queue and replay

```text
Alice offline:
  send text
    -> optimistic bubble (pending)
    -> IndexedDB outbox {client_id, chat_id, text}

Alice reconnects:
  welcome arrives
    -> app shows online
    -> outbox flush sends message:send with same client_id
    -> server finds no existing message, inserts it
    -> message:new broadcast
    -> Alice's UI replaces pending bubble
    -> outbox item removed
```

If the server had already stored that `client_id` before the disconnect, `create_message` returns the existing row. The retry is idempotent.

---

## 17. Feature-to-concept map

| Feature | Concepts involved |
| --- | --- |
| Open the app on a phone | LAN, IP, port, HTTP, static files, SPA |
| See older messages | HTTP GET, query parameters, pagination with `before`, SQL ordering |
| Realtime messages | TCP, WebSocket, HTTP Upgrade, JSON frames, fan-out |
| Multiple tabs | Per-user socket set, presence counts, idempotent UI updates |
| Online/offline dot | Presence, in-memory state, connect/disconnect events, `last_seen` |
| Typing indicator | Ephemeral events, throttling, debounce, best-effort delivery |
| Sent/delivered/read ticks | State machine, per-recipient receipts, aggregation, unread queries |
| No duplicate messages on retry | At-least-once delivery, idempotency keys, unique index |
| Direct messages | Deterministic ids, hashing, membership checks, chat-scoped fan-out |
| Upload a photo | `multipart/form-data`, MIME types, streaming, size limit, `Content-Disposition` |
| Voice note | `getUserMedia`, `MediaRecorder`, `Blob`, `FormData`, upload |
| Reply/edit/delete | Message references, soft delete, authorization check on sender id |
| Reactions | Toggle semantics, per-user row, aggregation, broadcast |
| Themes | CSS custom properties, `data-theme`, `color-scheme`, pre-paint script |
| Offline reload | IndexedDB hydration, service-worker precache, app-shell fallback |
| Queued text | Durable outbox, optimistic UI, reconnect, idempotent replay |
| Cached media | Service worker runtime cache, `CacheFirst`, immutable attachment URLs |
| Notifications | Notification API, permission, secure context, page lifecycle |
| LAN access failure | Firewall, AP isolation, binding address, wrong IP/port |
| PWA install on a phone | Manifest, service worker, secure context (HTTPS) |

---

## 18. Debugging toolkit for beginners

### Server-side

```bash
# Is the server healthy?
curl -s http://127.0.0.1:8000/api/health

# Inspect JSON nicely
curl -s 'http://127.0.0.1:8000/api/chats?user_id=alice' | python3 -m json.tool

# Who is listening?
ss -ltnp | grep 8000

# What is my LAN address?
hostname -I

# Can this machine reach port 8000?
nc -vz 127.0.0.1 8000
```

Uvicorn logs each accepted WebSocket and HTTP request. If you expect a connection and see nothing, the packets are not reaching the process: check the address, port, firewall, and interface binding.

### Browser DevTools

- **Network -> WS**: inspect the WebSocket handshake and individual sent/received frames. This is the best way to see `welcome`, `message:new`, `typing`, and `receipt` events.
- **Application -> Local Storage**: see `lan-chat-identity` and `lan-chat-theme`.
- **Application -> IndexedDB -> lan-chat**: inspect `chats`, `messages`, and `outbox` directly.
- **Application -> Service Workers**: check registration, update state, and unregister when testing.
- **Application -> Cache Storage**: inspect `lan-chat-media`.
- **Network throttling / Offline**: simulate a dropped connection and watch the outbox flow.
- **Console**: watch for WebSocket errors and React errors.

### Packet-level (optional)

```bash
sudo tcpdump -i any -n port 8000
```

This shows packets, not decrypted HTTPS. It is useful for understanding handshakes and retransmissions, but reading chat JSON over plain HTTP is exactly why TLS matters. Only capture traffic on networks you own or have permission to test.

### Common failure patterns

| Symptom | Think about |
| --- | --- |
| `ERR_CONNECTION_REFUSED` | Nothing listening on that IP/port, or bound only to localhost |
| Request works on server, not phone | Firewall, AP isolation, wrong LAN IP |
| WS stuck "connecting" | Proxy missing WebSocket upgrade, backend down, TLS/wss mismatch |
| API works but WS fails | `ws: true` missing in Vite proxy, or reverse proxy not configured for upgrades |
| PWA unavailable on phone | HTTP LAN origin is not a secure context |
| Messages duplicate | Idempotency key not stable, or unique index missing |
| Old messages missing | History pagination or local cache hydration issue |
| Attachment 404 | File removed from `data/uploads` while metadata remains |

---

## 19. Learning exercises

1. **Bind address**: run Uvicorn on `127.0.0.1`, open the app locally, then try from a phone. Explain the result with section 2.
2. **Ports**: change the port to 9000 and update the URL. Find the process with `ss -ltnp`.
3. **Watch the handshake**: open DevTools Network -> WS, reload, and identify the HTTP Upgrade request and the `101` response.
4. **Watch the app protocol**: send a message and find `message:send`, `message:new`, and `message:status` frames. Match each to a `type` in `backend/ws.py`.
5. **Break the network**: use DevTools offline mode or stop the server. Send text, inspect the outbox in IndexedDB, reconnect, and watch it flush.
6. **Idempotency test**: send the same `client_id` twice with a WebSocket client. Verify the database has one row and the UI shows one message.
7. **Presence test**: open two tabs as different users, close one, and observe the `presence` event and `last_seen`.
8. **Add an endpoint**: create `GET /api/chats/{id}/members` and call it with `curl`. Then call it from the frontend.
9. **TLS**: put Caddy in front of the app, trust its local CA on a phone, and observe that the page becomes a secure context, the service worker registers, and the socket URL becomes `wss://`.
10. **Add a second group**: extend the database and API to create another group chat. Notice what has to change in membership, chat summaries, and the sidebar.
11. **Pong watchdog**: implement a client-side timeout that closes the socket if no `pong` arrives within a few seconds, then observe faster reconnects.
12. **Delivered receipts**: the server already creates delivered receipts. Add a visible "delivered" event trace in the UI and explain when it fires.

---

## 20. Glossary

- **API**: a defined interface for one program to talk to another. Here, HTTP routes and WebSocket events.
- **AP isolation**: a router feature that prevents Wi-Fi clients from talking to each other.
- **At-least-once**: delivery guarantee where a message may arrive more than once but not be lost.
- **Cache Storage**: browser storage for HTTP request/response pairs, commonly used by service workers.
- **CORS**: browser rules that let one origin read responses from another origin.
- **Client**: the program that initiates requests; the browser here.
- **Delivery receipt**: a record that a message reached or was read by a recipient.
- **DNS**: translates hostnames to IP addresses.
- **DTO / payload**: the shape of data sent between systems; our JSON objects.
- **Ephemeral state**: state that is allowed to disappear, such as typing indicators.
- **Eventual consistency**: replicas converge after some delay rather than being identical at every instant.
- **Fan-out**: delivering one event to many recipients.
- **Frame**: a unit of WebSocket data.
- **Heartbeat**: a small periodic message that keeps a connection alive and detects failure.
- **Host**: a device on a network.
- **HTTP**: request/response application protocol.
- **HTTPS**: HTTP over TLS.
- **Idempotency key**: a client-generated identifier that makes retries safe.
- **IndexedDB**: asynchronous browser database for structured data.
- **IP address**: numeric address of a host on a network.
- **LAN**: local area network, such as devices on one home router.
- **localStorage**: small synchronous key/value storage in the browser.
- **MIME type**: a label for a data format, such as `image/png`.
- **NAT**: translation between private and public addresses at a router.
- **Optimistic UI**: showing the expected result before the server confirms it.
- **Origin**: scheme + host + port.
- **Outbox**: a durable local queue of messages waiting to be sent.
- **PWA**: progressive web app; installable web app using a manifest and service worker.
- **Port**: numeric identifier for a service on a host.
- **Presence**: whether a user is currently connected.
- **Proxy**: a server that forwards requests to another server.
- **Receipt**: see delivery receipt.
- **Reconnect backoff**: waiting longer between retries after repeated failures.
- **Secure context**: HTTPS or localhost; required for service workers and other powerful APIs.
- **Server**: the program that answers requests; FastAPI here.
- **Service worker**: a background script that can intercept network requests and serve cached responses.
- **Socket**: an endpoint for network communication, identified by address/port/protocol.
- **SQLite**: an embedded SQL database stored in a file.
- **STUN/TURN**: helpers for WebRTC NAT traversal and relaying.
- **TCP**: reliable, ordered, connection-oriented transport.
- **TLS**: encryption and authentication for network connections.
- **UDP**: connectionless, unreliable transport with low overhead.
- **Unread count**: derived from receipts, not a separate counter.
- **Web Push**: push notifications delivered by a browser push service even when the page is closed.
- **WebRTC**: browser APIs for direct peer-to-peer audio/video/data.
- **WebSocket**: a persistent, full-duplex protocol started by an HTTP Upgrade.
- **WSS**: WebSocket over TLS.
- **`0.0.0.0`**: wildcard bind address meaning "all local interfaces".

---

## 21. Further reading

- MDN, HTTP: <https://developer.mozilla.org/en-US/docs/Web/HTTP>
- MDN, WebSockets API: <https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API>
- MDN, Service Worker API: <https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API>
- MDN, IndexedDB API: <https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API>
- MDN, CORS: <https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS>
- MDN, Secure contexts: <https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts>
- RFC 6455, The WebSocket Protocol: <https://datatracker.ietf.org/doc/html/rfc6455>
- RFC 9110, HTTP Semantics: <https://datatracker.ietf.org/doc/html/rfc9110>
- FastAPI documentation: <https://fastapi.tiangolo.com/>
- Vite guide: <https://vite.dev/guide/>
- Caddy documentation: <https://caddyserver.com/docs/>
- Workbox documentation: <https://developer.chrome.com/docs/workbox>

The best next step is to keep the app open in one window, DevTools open in another, and trace one feature end to end: press send once and follow the bytes from the React handler, through the WebSocket frame, into `_dispatch`, through SQLite, back out as `message:new`, and into the other browser's UI.
