import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchChats,
  fetchChatHistory,
  loadIdentity,
  saveIdentity,
  updateProfile,
  uploadFile,
} from "./api";
import { useSocket } from "./hooks/useSocket";
import { colorFor, kindForMime, playPing, uuid } from "./lib/utils";
import {
  addOutbox,
  clearStore,
  getValue,
  listOutbox,
  loadChats,
  loadMembers,
  loadMessages,
  removeOutbox,
  saveChats,
  saveMembers,
  saveMessages,
  setValue,
  type OutboxItem,
} from "./lib/localStore";
import { applyTheme, loadTheme, nextTheme, saveTheme, type Theme } from "./lib/theme";
import type {
  Attachment,
  Chat,
  ConnectionStatus,
  DeliveryStatus,
  Identity,
  Message,
  MessageKind,
  User,
  WelcomeEvent,
} from "./types";
import { Sidebar, chatTitle } from "./components/Sidebar";
import { ChatWindow } from "./components/ChatWindow";
import { Onboarding } from "./components/Onboarding";
import { ProfileModal } from "./components/ProfileModal";
import { UsersIcon } from "./components/icons";

const STATUS_RANK: Record<string, number> = {
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

function sortMessages(list: Message[]): Message[] {
  return [...list].sort(
    (a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id),
  );
}

function mergeMessages(existing: Message[], incoming: Message[]): Message[] {
  const byKey = new Map<string, Message>();
  for (const message of existing) byKey.set(message.client_id ?? message.id, message);
  for (const message of incoming) byKey.set(message.client_id ?? message.id, message);
  const byId = new Map<string, Message>();
  for (const message of byKey.values()) byId.set(message.id, message);
  return sortMessages([...byId.values()]);
}

function outboxMessage(item: OutboxItem, userId: string): Message {
  return {
    id: `tmp-${item.client_id}`,
    chat_id: item.chat_id,
    sender_id: userId,
    client_id: item.client_id,
    kind: item.kind,
    text: item.text,
    reply_to: item.reply_to,
    reply: item.reply,
    attachment: null,
    created_at: item.created_at,
    edited_at: null,
    deleted: false,
    status: "pending",
    reactions: [],
    pending: true,
  };
}

function messageBody(message: Message): string {
  if (message.deleted) return "Deleted message";
  if (message.text) return message.text;
  if (message.kind === "image") return "Photo";
  if (message.kind === "audio") return "Voice message";
  if (message.kind === "video") return "Video";
  return "Attachment";
}

type Toast = { text: string; kind: "success" | "error" };

export default function App() {
  const [identity, setIdentity] = useState<Identity | null>(() => loadIdentity());
  const [me, setMe] = useState<User | null>(() => {
    const stored = loadIdentity();
    return stored
      ? {
          id: stored.id,
          name: stored.name,
          color: colorFor(stored.id),
          about: "",
          last_seen: null,
        }
      : null;
  });

  const [connection, setConnection] = useState<ConnectionStatus>("connecting");
  const [hydrated, setHydrated] = useState(false);
  const [chats, setChats] = useState<Chat[]>([]);
  const [messagesByChat, setMessagesByChat] = useState<Record<string, Message[]>>({});
  const [members, setMembers] = useState<User[]>([]);
  const [online, setOnline] = useState<Set<string>>(new Set());
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [typingByChat, setTypingByChat] = useState<Record<string, Record<string, string>>>({});
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [theme, setTheme] = useState<Theme>(() => loadTheme());
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(
    () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission),
  );

  const activeChatRef = useRef<string | null>(null);
  const showChatRef = useRef(false);
  const connectionRef = useRef<ConnectionStatus>("connecting");
  const meRef = useRef<User | null>(me);
  const messagesRef = useRef<Record<string, Message[]>>({});
  const dirtyRef = useRef<Set<string>>(new Set());
  const flushingRef = useRef(false);
  const typingTimers = useRef<Record<string, number>>({});
  const typingSentRef = useRef(false);
  const typingChatRef = useRef<string | null>(null);
  const typingLastSentRef = useRef(0);
  const typingStopTimer = useRef<number | undefined>(undefined);
  const readSentRef = useRef<Set<string>>(new Set());
  const toastTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    activeChatRef.current = activeChatId;
  }, [activeChatId]);
  useEffect(() => {
    showChatRef.current = showChat;
  }, [showChat]);
  useEffect(() => {
    connectionRef.current = connection;
  }, [connection]);
  useEffect(() => {
    meRef.current = me;
  }, [me]);
  useEffect(() => {
    messagesRef.current = messagesByChat;
  }, [messagesByChat]);

  useEffect(() => {
    applyTheme(theme);
    saveTheme(theme);
  }, [theme]);

  const showToast = useCallback((text: string, kind: Toast["kind"] = "success") => {
    setToast({ text, kind });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    if (!identity?.id) {
      setHydrated(false);
      return;
    }
    let cancelled = false;
    setHydrated(false);
    void (async () => {
      const [storedChats, storedMembers, storedActive, outbox] = await Promise.all([
        loadChats(),
        loadMembers(),
        getValue<string>("activeChat"),
        listOutbox(),
      ]);
      const map: Record<string, Message[]> = {};
      await Promise.all(
        storedChats.map(async (chat) => {
          map[chat.id] = await loadMessages(chat.id);
        }),
      );
      for (const item of outbox) {
        const list = map[item.chat_id] ?? (map[item.chat_id] = []);
        if (!list.some((message) => message.client_id === item.client_id)) {
          list.push(outboxMessage(item, identity.id));
        }
      }
      for (const key of Object.keys(map)) map[key] = sortMessages(map[key]);
      if (cancelled) return;
      setChats(storedChats);
      setMembers(storedMembers ?? []);
      setMessagesByChat(map);
      const desired =
        typeof storedActive === "string" && storedChats.some((chat) => chat.id === storedActive)
          ? storedActive
          : (storedChats[0]?.id ?? null);
      setActiveChatId(desired);
      setHydrated(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [identity?.id]);

  useEffect(() => {
    if (!hydrated) return;
    void saveChats(chats);
  }, [chats, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    void saveMembers(members);
  }, [members, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    void setValue("activeChat", activeChatId);
  }, [activeChatId, hydrated]);

  useEffect(() => {
    if (!hydrated) {
      dirtyRef.current.clear();
      return;
    }
    const ids = [...dirtyRef.current];
    dirtyRef.current.clear();
    for (const id of ids) {
      void saveMessages(id, messagesByChat[id] ?? []);
    }
  }, [messagesByChat, hydrated]);

  const setChatMessages = useCallback((chatId: string, incoming: Message[]) => {
    dirtyRef.current.add(chatId);
    setMessagesByChat((prev) => ({
      ...prev,
      [chatId]: mergeMessages(prev[chatId] ?? [], incoming),
    }));
  }, []);

  const upsertChat = useCallback((chat: Chat) => {
    setChats((prev) => {
      const index = prev.findIndex((item) => item.id === chat.id);
      if (index < 0) return [...prev, chat];
      const next = [...prev];
      next[index] = { ...next[index], ...chat };
      return next;
    });
    setMembers((prev) => {
      const map = new Map(prev.map((member) => [member.id, member]));
      chat.members.forEach((member) => map.set(member.id, member));
      return [...map.values()];
    });
  }, []);

  const refreshChats = useCallback(async () => {
    const userId = meRef.current?.id;
    if (!userId) return;
    try {
      setChats(await fetchChats(userId));
    } catch {
      /* ignore */
    }
  }, []);

  const loadChatFromServer = useCallback(
    async (chatId: string, userId: string) => {
      try {
        const data = await fetchChatHistory(chatId, userId);
        setChatMessages(chatId, data.messages);
        if (activeChatRef.current === chatId) setHasMore(data.has_more);
      } catch {
        if (activeChatRef.current === chatId) {
          showToast("Could not load messages", "error");
        }
      }
    },
    [setChatMessages, showToast],
  );

  const notify = useCallback((message: Message, title: string) => {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") {
      return;
    }
    try {
      const notification = new Notification(title, {
        body: messageBody(message),
        icon: "/pwa-icon.svg",
        tag: `lan-chat-${message.chat_id}`,
        silent: true,
      });
      notification.onclick = () => {
        window.focus();
        notification.close();
      };
    } catch {
      /* ignore */
    }
  }, []);

  const removeTyping = useCallback((chatId: string, userId: string) => {
    setTypingByChat((prev) => {
      const room = prev[chatId];
      if (!room || !(userId in room)) return prev;
      const nextRoom = { ...room };
      delete nextRoom[userId];
      return { ...prev, [chatId]: nextRoom };
    });
  }, []);

  const handleEvent = (event: Record<string, unknown>) => {
    const type = event.type as string;

    if (type === "welcome") {
      const data = event as unknown as WelcomeEvent;
      setMe(data.user);
      setMembers(() => {
        const map = new Map(data.members.map((member) => [member.id, member]));
        map.set(data.user.id, data.user);
        return [...map.values()];
      });
      setOnline(new Set(data.online));
      setChats(data.chats);
      const ids = new Set(data.chats.map((chat) => chat.id));
      const desired =
        activeChatRef.current && ids.has(activeChatRef.current)
          ? activeChatRef.current
          : (data.chats[0]?.id ?? null);
      setActiveChatId(desired);
      setHasMore(false);
      if (desired) void loadChatFromServer(desired, data.user.id);
      return;
    }

    if (type === "message:new") {
      const message = event.message as Message;
      const chatId = message.chat_id;
      const userId = meRef.current?.id;
      const fromMe = message.sender_id === userId;
      if (message.client_id) void removeOutbox(message.client_id);

      const loaded = messagesRef.current[chatId] !== undefined;
      if (loaded || chatId === activeChatRef.current) {
        setChatMessages(chatId, [message]);
      }

      const visible =
        chatId === activeChatRef.current &&
        document.visibilityState === "visible" &&
        !(window.innerWidth < 768 && !showChatRef.current);

      setChats((prev) => {
        const index = prev.findIndex((chat) => chat.id === chatId);
        if (index < 0) {
          void refreshChats();
          return prev;
        }
        const chat = prev[index];
        const next: Chat = {
          ...chat,
          last_message: message,
          last_activity: Math.max(chat.last_activity, message.created_at),
          unread: fromMe || visible ? chat.unread : chat.unread + 1,
        };
        const copy = [...prev];
        copy[index] = next;
        return copy;
      });

      if (!fromMe && userId) {
        const chat = chats.find((item) => item.id === chatId);
        const title = chat ? chatTitle(chat, userId) : "New message";
        if (document.visibilityState === "hidden" || chatId !== activeChatRef.current) {
          playPing();
          notify(message, title);
        }
      }
      return;
    }

    if (type === "message:status") {
      const chatId = event.chat_id as string;
      const messageId = event.message_id as string;
      const status = event.status as DeliveryStatus;
      const list = messagesRef.current[chatId];
      if (!list) return;
      let changed = false;
      const next = list.map((message) => {
        if (message.id !== messageId) return message;
        if ((STATUS_RANK[status] ?? 0) <= (STATUS_RANK[message.status] ?? 0)) return message;
        changed = true;
        return { ...message, status };
      });
      if (changed) {
        dirtyRef.current.add(chatId);
        setMessagesByChat((prev) => ({ ...prev, [chatId]: next }));
      }
      return;
    }

    if (type === "message:update") {
      const message = event.message as Message;
      setChatMessages(message.chat_id, [message]);
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === message.chat_id && chat.last_message?.id === message.id
            ? {
                ...chat,
                last_message: message,
                last_activity: Math.max(chat.last_activity, message.created_at),
              }
            : chat,
        ),
      );
      return;
    }

    if (type === "reaction") {
      const chatId = event.chat_id as string;
      const messageId = event.message_id as string;
      const reactions = event.reactions as Message["reactions"];
      const list = messagesRef.current[chatId];
      if (!list) return;
      dirtyRef.current.add(chatId);
      setMessagesByChat((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map((message) =>
          message.id === messageId ? { ...message, reactions } : message,
        ),
      }));
      return;
    }

    if (type === "typing") {
      const chatId = event.chat_id as string;
      const userId = event.user_id as string;
      const name = event.name as string;
      const isTyping = Boolean(event.is_typing);
      const key = `${chatId}:${userId}`;
      window.clearTimeout(typingTimers.current[key]);
      if (isTyping) {
        setTypingByChat((prev) => ({
          ...prev,
          [chatId]: { ...(prev[chatId] ?? {}), [userId]: name },
        }));
        typingTimers.current[key] = window.setTimeout(() => {
          removeTyping(chatId, userId);
        }, 3500);
      } else {
        removeTyping(chatId, userId);
      }
      return;
    }

    if (type === "presence") {
      const userId = event.user_id as string;
      const isOnline = Boolean(event.online);
      const lastSeen = (event.last_seen as number | null) ?? null;
      setOnline((prev) => {
        const next = new Set(prev);
        if (isOnline) next.add(userId);
        else next.delete(userId);
        return next;
      });
      setMembers((prev) =>
        prev.map((member) =>
          member.id === userId
            ? { ...member, last_seen: isOnline ? null : lastSeen }
            : member,
        ),
      );
      setChats((prev) =>
        prev.map((chat) =>
          chat.members.some((member) => member.id === userId)
            ? {
                ...chat,
                members: chat.members.map((member) =>
                  member.id === userId
                    ? { ...member, last_seen: isOnline ? null : lastSeen }
                    : member,
                ),
              }
            : chat,
        ),
      );
      return;
    }

    if (type === "chat:new") {
      upsertChat(event.chat as Chat);
      return;
    }

    if (type === "chat:opened") {
      const chat = event.chat as Chat;
      const messages = event.messages as Message[];
      upsertChat(chat);
      setChats((prev) =>
        prev.map((item) => (item.id === chat.id ? { ...item, unread: 0 } : item)),
      );
      setActiveChatId(chat.id);
      setShowChat(true);
      setReplyTo(null);
      setEditing(null);
      setChatMessages(chat.id, messages);
      setHasMore(Boolean(event.has_more));
      return;
    }

    if (type === "error") {
      showToast(String(event.message ?? "Something went wrong"), "error");
    }
  };

  const { send } = useSocket({
    userId: identity?.id ?? "",
    name: me?.name ?? "",
    enabled: hydrated && Boolean(identity?.id),
    onEvent: handleEvent,
    onStatus: setConnection,
  });

  useEffect(() => {
    if (!hydrated || connection !== "online" || !me || flushingRef.current) return;
    let cancelled = false;
    void (async () => {
      flushingRef.current = true;
      try {
        const items = await listOutbox();
        for (const item of items) {
          if (cancelled) break;
          const ok = send({
            type: "message:send",
            chat_id: item.chat_id,
            client_id: item.client_id,
            text: item.text,
            reply_to: item.reply_to,
            kind: item.kind,
          });
          if (!ok) break;
          await removeOutbox(item.client_id);
        }
      } finally {
        flushingRef.current = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hydrated, connection, me, send]);

  useEffect(() => {
    if (typingSentRef.current && typingChatRef.current) {
      send({ type: "typing", chat_id: typingChatRef.current, is_typing: false });
    }
    typingSentRef.current = false;
    typingChatRef.current = null;
    window.clearTimeout(typingStopTimer.current);
  }, [activeChatId, send]);

  const activeChat = useMemo(
    () => chats.find((chat) => chat.id === activeChatId) ?? null,
    [chats, activeChatId],
  );

  const typingNames = useMemo(() => {
    if (!activeChatId) return [];
    const room = typingByChat[activeChatId] ?? {};
    return Object.entries(room)
      .filter(([id]) => id !== me?.id)
      .map(([, name]) => name);
  }, [typingByChat, activeChatId, me?.id]);

  const totalUnread = useMemo(
    () => chats.reduce((sum, chat) => sum + chat.unread, 0),
    [chats],
  );

  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) Home LAN Chat` : "Home LAN Chat";
  }, [totalUnread]);

  useEffect(() => {
    const userId = me?.id;
    if (!hydrated || connection !== "online" || !activeChatId || !userId) return;
    if (document.visibilityState !== "visible") return;
    if (window.innerWidth < 768 && !showChat) return;
    const list = messagesByChat[activeChatId] ?? [];
    const toRead = list.filter(
      (message) =>
        !message.pending &&
        message.sender_id !== userId &&
        !readSentRef.current.has(message.id),
    );
    if (toRead.length === 0) return;
    for (const message of toRead.slice(-80)) {
      readSentRef.current.add(message.id);
      send({ type: "receipt", message_id: message.id, status: "read" });
    }
    setChats((prev) =>
      prev.map((chat) =>
        chat.id === activeChatId && chat.unread > 0 ? { ...chat, unread: 0 } : chat,
      ),
    );
  }, [messagesByChat, activeChatId, connection, hydrated, me, send, showChat]);

  useEffect(() => {
    return () => {
      Object.values(typingTimers.current).forEach((timer) => window.clearTimeout(timer));
      window.clearTimeout(toastTimer.current);
      window.clearTimeout(typingStopTimer.current);
    };
  }, []);

  const selectChat = useCallback(
    (chatId: string) => {
      setActiveChatId(chatId);
      setShowChat(true);
      setReplyTo(null);
      setEditing(null);
      setHasMore(false);
      setChats((prev) =>
        prev.map((chat) => (chat.id === chatId && chat.unread ? { ...chat, unread: 0 } : chat)),
      );
      const userId = meRef.current?.id;
      if (userId && connectionRef.current === "online") {
        void loadChatFromServer(chatId, userId);
      }
    },
    [loadChatFromServer],
  );

  const openDirect = useCallback(
    (peerId: string) => {
      const existing = chats.find(
        (chat) => chat.type === "direct" && chat.members.some((member) => member.id === peerId),
      );
      if (existing) {
        selectChat(existing.id);
        return;
      }
      const ok = send({ type: "chat:open", peer_id: peerId });
      if (!ok) showToast("You're offline — reconnect to start a new chat", "error");
    },
    [chats, selectChat, send, showToast],
  );

  const handleTyping = useCallback(
    (isTyping: boolean) => {
      const chatId = activeChatRef.current;
      if (!chatId) return;
      if (isTyping) {
        const now = Date.now();
        if (
          !typingSentRef.current ||
          typingChatRef.current !== chatId ||
          now - typingLastSentRef.current > 1500
        ) {
          send({ type: "typing", chat_id: chatId, is_typing: true });
          typingSentRef.current = true;
          typingChatRef.current = chatId;
          typingLastSentRef.current = now;
        }
        window.clearTimeout(typingStopTimer.current);
        typingStopTimer.current = window.setTimeout(() => {
          send({ type: "typing", chat_id: chatId, is_typing: false });
          typingSentRef.current = false;
          typingChatRef.current = null;
        }, 2500);
      } else {
        window.clearTimeout(typingStopTimer.current);
        if (typingSentRef.current) {
          send({ type: "typing", chat_id: typingChatRef.current ?? chatId, is_typing: false });
          typingSentRef.current = false;
          typingChatRef.current = null;
        }
      }
    },
    [send],
  );

  const dispatchMessage = (
    text: string,
    kind: MessageKind = "text",
    attachment: Attachment | null = null,
  ) => {
    const userId = meRef.current?.id;
    const chatId = activeChatRef.current;
    if (!userId || !chatId) return;
    const clientId = uuid();
    const reply = replyTo
      ? {
          id: replyTo.id,
          sender_id: replyTo.sender_id,
          text: replyTo.text,
          kind: replyTo.kind,
          deleted: replyTo.deleted,
        }
      : null;
    const optimistic: Message = {
      id: `tmp-${clientId}`,
      chat_id: chatId,
      sender_id: userId,
      client_id: clientId,
      kind,
      text,
      reply_to: replyTo?.id ?? null,
      reply,
      attachment,
      created_at: Date.now(),
      edited_at: null,
      deleted: false,
      status: "pending",
      reactions: [],
      pending: true,
    };
    setChatMessages(chatId, [optimistic]);
    setChats((prev) =>
      prev.map((chat) =>
        chat.id === chatId
          ? { ...chat, last_message: optimistic, last_activity: optimistic.created_at }
          : chat,
      ),
    );

    const payload = {
      type: "message:send",
      chat_id: chatId,
      client_id: clientId,
      text,
      reply_to: replyTo?.id ?? null,
      attachment_id: attachment?.id ?? null,
      kind,
    };

    if (kind === "text" && !attachment) {
      void addOutbox({
        client_id: clientId,
        chat_id: chatId,
        text,
        reply_to: optimistic.reply_to,
        reply: optimistic.reply,
        kind: "text",
        created_at: optimistic.created_at,
      });
      if (connectionRef.current !== "online" || !send(payload)) {
        showToast("You're offline — message queued", "success");
      }
    } else if (!send(payload)) {
      setMessagesByChat((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).filter((message) => message.id !== optimistic.id),
      }));
      dirtyRef.current.add(chatId);
      showToast("Could not send — connection lost", "error");
      return;
    }

    setReplyTo(null);
    setEditing(null);
  };

  const sendText = (text: string) => {
    const trimmed = text.trim();
    if (trimmed) dispatchMessage(trimmed, "text");
  };

  const sendFile = async (file: File) => {
    if (connectionRef.current !== "online") {
      showToast("You're offline — reconnect to send attachments", "error");
      return;
    }
    try {
      const attachment = await uploadFile(file);
      dispatchMessage("", kindForMime(attachment.mime), attachment);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Upload failed", "error");
    }
  };

  const sendVoice = async (blob: Blob) => {
    if (connectionRef.current !== "online") {
      showToast("You're offline — reconnect to send voice messages", "error");
      return;
    }
    const file = new File([blob], `voice-${Date.now()}.webm`, {
      type: blob.type || "audio/webm",
    });
    try {
      const attachment = await uploadFile(file);
      dispatchMessage("", "audio", attachment);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not send voice message", "error");
    }
  };

  const saveEdit = (text: string) => {
    if (!editing) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    if (connectionRef.current !== "online") {
      showToast("You're offline — reconnect to edit", "error");
      return;
    }
    setChatMessages(editing.chat_id, [
      { ...editing, text: trimmed, edited_at: Date.now() },
    ]);
    send({ type: "message:edit", message_id: editing.id, text: trimmed });
    setEditing(null);
  };

  const react = (message: Message, emoji: string) => {
    if (message.pending) return;
    send({ type: "reaction", message_id: message.id, emoji });
  };

  const removeMessage = (message: Message) => {
    if (!window.confirm("Delete this message for everyone?")) return;
    if (connectionRef.current !== "online") {
      showToast("You're offline — reconnect to delete", "error");
      return;
    }
    setChatMessages(message.chat_id, [
      { ...message, deleted: true, text: "", attachment: null, reply: null },
    ]);
    send({ type: "message:delete", message_id: message.id });
  };

  const loadMore = async () => {
    const userId = meRef.current?.id;
    const chatId = activeChatRef.current;
    if (!userId || !chatId || loadingMore || !hasMore) return;
    const list = messagesByChat[chatId] ?? [];
    if (list.length === 0) return;
    if (connectionRef.current !== "online") {
      showToast("Reconnect to load older messages", "error");
      return;
    }
    setLoadingMore(true);
    try {
      const data = await fetchChatHistory(chatId, userId, list[0].created_at, 40);
      setChatMessages(chatId, data.messages);
      setHasMore(data.has_more);
    } catch {
      showToast("Could not load earlier messages", "error");
    } finally {
      setLoadingMore(false);
    }
  };

  const enableNotifications = async () => {
    if (typeof Notification === "undefined") {
      setPermission("unsupported");
      showToast("Notifications are not supported here", "error");
      return;
    }
    const result = await Notification.requestPermission();
    setPermission(result);
    if (result === "granted") showToast("Notifications enabled");
  };

  const saveProfile = async (name: string, about: string) => {
    if (!me) return;
    const user = await updateProfile(me.id, name, about);
    setMe(user);
    setMembers((prev) => prev.map((member) => (member.id === user.id ? user : member)));
    setChats((prev) =>
      prev.map((chat) =>
        chat.members.some((member) => member.id === user.id)
          ? {
              ...chat,
              members: chat.members.map((member) => (member.id === user.id ? user : member)),
            }
          : chat,
      ),
    );
    const nextIdentity = { id: user.id, name: user.name };
    setIdentity(nextIdentity);
    saveIdentity(nextIdentity);
    showToast("Profile updated");
  };

  const clearCache = async () => {
    await clearStore();
    try {
      if ("caches" in window) await caches.delete("lan-chat-media");
    } catch {
      /* ignore */
    }
    readSentRef.current.clear();
    dirtyRef.current.clear();
    const userId = meRef.current?.id;
    if (userId && connectionRef.current === "online") {
      try {
        const list = await fetchChats(userId);
        setChats(list);
        setMessagesByChat({});
        const desired =
          activeChatRef.current && list.some((chat) => chat.id === activeChatRef.current)
            ? activeChatRef.current
            : (list[0]?.id ?? null);
        setActiveChatId(desired);
        if (desired) void loadChatFromServer(desired, userId);
      } catch {
        setMessagesByChat({});
      }
    } else {
      setChats([]);
      setMessagesByChat({});
      setActiveChatId(null);
    }
    showToast("Cached data cleared");
  };

  if (!identity || !me) {
    return (
      <Onboarding
        onCreate={(name) => {
          const id = uuid();
          const nextIdentity = { id, name };
          saveIdentity(nextIdentity);
          setIdentity(nextIdentity);
          setMe({ id, name, color: colorFor(id), about: "", last_seen: null });
        }}
      />
    );
  }

  return (
    <div className="flex h-full overflow-hidden bg-app">
      <aside
        className={`h-full w-full shrink-0 md:w-[380px] md:border-r md:border-border ${
          showChat ? "hidden md:block" : "block"
        }`}
      >
        <Sidebar
          me={me}
          chats={chats}
          members={members}
          online={online}
          activeChatId={activeChatId}
          connection={connection}
          theme={theme}
          notificationPermission={permission}
          onSelectChat={selectChat}
          onOpenDirect={openDirect}
          onEnableNotifications={() => void enableNotifications()}
          onEditProfile={() => setProfileOpen(true)}
          onCycleTheme={() => setTheme((current) => nextTheme(current))}
        />
      </aside>

      <main className={`h-full min-w-0 flex-1 ${showChat ? "block" : "hidden md:block"}`}>
        {activeChat ? (
          <ChatWindow
            me={me}
            chat={activeChat}
            members={members}
            online={online}
            messages={messagesByChat[activeChat.id] ?? []}
            typingNames={typingNames}
            connection={connection}
            hasMore={hasMore}
            loadingMore={loadingMore}
            replyTo={replyTo}
            editing={editing}
            onBack={() => setShowChat(false)}
            onLoadMore={() => void loadMore()}
            onCancelReply={() => setReplyTo(null)}
            onCancelEdit={() => setEditing(null)}
            onSendText={sendText}
            onSaveEdit={saveEdit}
            onSendFile={sendFile}
            onSendVoice={sendVoice}
            onTyping={handleTyping}
            onReply={(message) => {
              setReplyTo(message);
              setEditing(null);
            }}
            onReact={react}
            onEdit={(message) => {
              setEditing(message);
              setReplyTo(null);
            }}
            onDelete={removeMessage}
          />
        ) : (
          <div className="chat-wallpaper flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-panel text-accent shadow-lg">
              <UsersIcon className="h-10 w-10" />
            </div>
            <p className="text-lg font-medium text-primary">Home LAN Chat</p>
            <p className="max-w-sm text-sm text-muted">
              Select a chat or start a conversation with someone on your network.
            </p>
          </div>
        )}
      </main>

      {profileOpen && (
        <ProfileModal
          user={me}
          theme={theme}
          onThemeChange={setTheme}
          onClose={() => setProfileOpen(false)}
          onSave={saveProfile}
          onClearCache={clearCache}
        />
      )}

      {toast && (
        <div
          className={`fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-lg px-4 py-2 text-sm shadow-xl animate-pop ${
            toast.kind === "error" ? "bg-danger text-white" : "bg-accent text-on-accent"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
