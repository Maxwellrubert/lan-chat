import { useCallback, useEffect, useRef } from "react";
import type { ConnectionStatus } from "../types";

interface Options {
  userId: string;
  name: string;
  enabled?: boolean;
  onEvent: (event: Record<string, unknown>) => void;
  onStatus: (status: ConnectionStatus) => void;
}

export function useSocket({ userId, name, enabled = true, onEvent, onStatus }: Options) {
  const wsRef = useRef<WebSocket | null>(null);
  const handlers = useRef({ onEvent, onStatus });
  const nameRef = useRef(name);

  useEffect(() => {
    handlers.current = { onEvent, onStatus };
  });

  useEffect(() => {
    nameRef.current = name;
  }, [name]);

  useEffect(() => {
    if (!userId || !enabled) return;

    let disposed = false;
    let retry = 0;
    let reconnectTimer: number | undefined;
    let pingTimer: number | undefined;

    handlers.current.onStatus("connecting");

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const url = `${proto}://${location.host}/ws?user_id=${encodeURIComponent(
        userId,
      )}&name=${encodeURIComponent(nameRef.current)}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        retry = 0;
        handlers.current.onStatus("online");
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          handlers.current.onEvent(JSON.parse(event.data as string));
        } catch {
          /* ignore malformed frames */
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        window.clearInterval(pingTimer);
        handlers.current.onStatus("offline");
        const delay = Math.min(1000 * 2 ** retry, 15_000);
        retry += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      window.clearTimeout(reconnectTimer);
      window.clearInterval(pingTimer);
      wsRef.current?.close();
    };
  }, [userId, enabled]);

  const send = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  return { send };
}
