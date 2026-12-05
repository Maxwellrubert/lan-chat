from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse

app = FastAPI()
connected_clients: list[WebSocket] = []

html = """
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Home LAN Chat</title>
  <style>
    body { font-family: sans-serif; max-width: 600px; margin: 20px auto; padding: 0 15px; background: #111; color: #eee; }
    #messages { list-style: none; padding: 0; height: 65vh; overflow-y: auto; border: 1px solid #333; padding: 10px; border-radius: 8px; }
    #messages li { padding: 8px 12px; margin: 6px 0; background: #1f2c34; border-radius: 8px; }
    form { display: flex; gap: 8px; margin-top: 10px; }
    input { flex: 1; padding: 12px; border-radius: 20px; border: none; background: #2a3942; color: white; }
    button { padding: 12px 20px; border-radius: 20px; border: none; background: #00a884; color: black; font-weight: bold; }
  </style>
</head>
<body>
  <h3>Home Network Chat</h3>
  <ul id="messages"></ul>
  <form onsubmit="sendMessage(event)">
    <input id="name" placeholder="Name" style="max-width: 90px;" required />
    <input id="msg" placeholder="Type a message..." autocomplete="off" required />
    <button>Send</button>
  </form>
  <script>
    const ws = new WebSocket(`ws://${location.host}/ws`);
    ws.onmessage = (event) => {
      const li = document.createElement("li");
      li.textContent = event.data;
      const box = document.getElementById("messages");
      box.appendChild(li);
      box.scrollTop = box.scrollHeight;
    };
    function sendMessage(e) {
      e.preventDefault();
      const name = document.getElementById("name").value;
      const msg = document.getElementById("msg");
      ws.send(`${name}: ${msg.value}`);
      msg.value = "";
    }
  </script>
</body>
</html>
"""

@app.get("/")
async def get():
    return HTMLResponse(html)

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    connected_clients.append(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            for client in connected_clients:
                await client.send_text(data)
    except WebSocketDisconnect:
        connected_clients.remove(websocket)
