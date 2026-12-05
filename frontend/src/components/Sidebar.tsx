import { useMemo, useState } from "react";
import type { Chat, ConnectionStatus, Message, User } from "../types";
import { cn, formatTime, lastSeenLabel } from "../lib/utils";
import type { Theme } from "../lib/theme";
import { Avatar } from "./Avatar";
import { BellIcon, PencilIcon, PaletteIcon, SearchIcon, UsersIcon } from "./icons";

interface SidebarProps {
  me: User;
  chats: Chat[];
  members: User[];
  online: Set<string>;
  activeChatId: string | null;
  connection: ConnectionStatus;
  theme: Theme;
  notificationPermission: NotificationPermission | "unsupported";
  onSelectChat: (chatId: string) => void;
  onOpenDirect: (peerId: string) => void;
  onEnableNotifications: () => void;
  onEditProfile: () => void;
  onCycleTheme: () => void;
}

export function chatPeer(chat: Chat, meId: string): User | undefined {
  return chat.members.find((member) => member.id !== meId);
}

export function chatTitle(chat: Chat, meId: string): string {
  if (chat.type === "group") return chat.name || "Group chat";
  return chatPeer(chat, meId)?.name ?? "Direct chat";
}

const CONNECTION_STYLE: Record<ConnectionStatus, string> = {
  online: "bg-accent",
  connecting: "bg-amber-400 animate-pulse",
  offline: "bg-danger",
};

function preview(message: Message | null, meId: string, senderName: string, group: boolean): string {
  if (!message) return "No messages yet — say hello";
  const prefix = message.sender_id === meId ? "You: " : group ? `${senderName}: ` : "";
  if (message.deleted) return `${prefix}This message was deleted`;
  if (message.text) return `${prefix}${message.text}`;
  if (message.kind === "image") return `${prefix}Photo`;
  if (message.kind === "video") return `${prefix}Video`;
  if (message.kind === "audio") return `${prefix}Voice message`;
  if (message.attachment) return `${prefix}${message.attachment.filename}`;
  return prefix.trim();
}

export function Sidebar({
  me,
  chats,
  members,
  online,
  activeChatId,
  connection,
  theme,
  notificationPermission,
  onSelectChat,
  onOpenDirect,
  onEnableNotifications,
  onEditProfile,
  onCycleTheme,
}: SidebarProps) {
  const [query, setQuery] = useState("");

  const memberById = useMemo(() => {
    const map = new Map<string, User>();
    members.forEach((member) => map.set(member.id, member));
    map.set(me.id, me);
    return map;
  }, [members, me]);

  const sortedChats = useMemo(
    () =>
      [...chats].sort((a, b) => {
        if (a.type !== b.type) return a.type === "group" ? -1 : 1;
        return b.last_activity - a.last_activity;
      }),
    [chats],
  );

  const q = query.trim().toLowerCase();
  const visibleChats = q
    ? sortedChats.filter((chat) => {
        const title = chatTitle(chat, me.id).toLowerCase();
        const text = chat.last_message?.text?.toLowerCase() ?? "";
        return title.includes(q) || text.includes(q);
      })
    : sortedChats;

  const contacts = useMemo(() => {
    const list = members.filter((member) => member.id !== me.id);
    list.sort((a, b) => {
      const ao = online.has(a.id) ? 0 : 1;
      const bo = online.has(b.id) ? 0 : 1;
      if (ao !== bo) return ao - bo;
      return a.name.localeCompare(b.name);
    });
    return list.filter((member) => !q || member.name.toLowerCase().includes(q));
  }, [members, me.id, online, q]);

  return (
    <div className="flex h-full flex-col bg-panel">
      <header className="flex items-center justify-between border-b border-border px-4 py-3 safe-top">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold text-primary">Chats</h1>
          <span
            className={`h-2 w-2 rounded-full ${CONNECTION_STYLE[connection]}`}
            title={connection}
          />
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onCycleTheme}
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition hover:bg-panel-2 hover:text-primary"
            title={`Theme: ${theme}`}
          >
            <PaletteIcon className="h-5 w-5" />
          </button>
          {notificationPermission !== "granted" && (
            <button
              type="button"
              onClick={onEnableNotifications}
              className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition hover:bg-panel-2 hover:text-primary"
              title="Enable notifications"
            >
              <BellIcon className="h-5 w-5" />
            </button>
          )}
          <button
            type="button"
            onClick={onEditProfile}
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition hover:bg-panel-2 hover:text-primary"
            title="Profile & settings"
          >
            <PencilIcon className="h-5 w-5" />
          </button>
        </div>
      </header>

      <div className="px-3 py-2">
        <div className="flex items-center gap-2 rounded-lg bg-panel-2 px-3 py-2">
          <SearchIcon className="h-4 w-4 text-muted" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats or contacts"
            className="w-full bg-transparent text-sm text-primary outline-none placeholder:text-muted/70"
          />
        </div>
      </div>

      <div className="scrollbar-thin flex-1 overflow-y-auto">
        <div className="px-4 pt-3 pb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">
          Chats
        </div>
        {visibleChats.length === 0 && (
          <p className="px-4 py-3 text-xs text-muted">No chats match your search.</p>
        )}
        <ul>
          {visibleChats.map((chat) => {
            const peer = chatPeer(chat, me.id);
            const last = chat.last_message;
            const senderName = last
              ? (memberById.get(last.sender_id)?.name ?? "Unknown")
              : "";
            const active = chat.id === activeChatId;
            const isOnline = peer ? online.has(peer.id) : false;
            return (
              <li key={chat.id}>
                <button
                  type="button"
                  onClick={() => onSelectChat(chat.id)}
                  className={cn(
                    "flex w-full items-center gap-3 border-b border-border/50 px-4 py-3 text-left transition hover:bg-panel-2/70",
                    active && "bg-panel-2",
                  )}
                >
                  {chat.type === "group" ? (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
                      <UsersIcon className="h-6 w-6" />
                    </div>
                  ) : (
                    <Avatar
                      name={peer?.name ?? "?"}
                      color={peer?.color ?? "#8696a0"}
                      online={isOnline}
                      showPresence
                      size="md"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-medium text-primary">
                        {chatTitle(chat, me.id)}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted">
                        {last ? formatTime(last.created_at) : ""}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-muted">
                        {preview(last, me.id, senderName, chat.type === "group")}
                      </span>
                      {chat.unread > 0 && (
                        <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-on-accent">
                          {chat.unread > 99 ? "99+" : chat.unread}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="px-4 pt-4 pb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">
          {online.size > 1 ? `${online.size} people online` : "Contacts"}
        </div>
        {contacts.length === 0 && (
          <p className="px-4 py-3 text-xs text-muted">
            {q ? "No one matches your search." : "No other users yet."}
          </p>
        )}
        <ul className="pb-2">
          {contacts.map((member) => {
            const isOnline = online.has(member.id);
            return (
              <li key={member.id}>
                <button
                  type="button"
                  onClick={() => onOpenDirect(member.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-panel-2/70"
                >
                  <Avatar
                    name={member.name}
                    color={member.color}
                    online={isOnline}
                    showPresence
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-primary">{member.name}</span>
                    <span className={`text-xs ${isOnline ? "text-accent" : "text-muted"}`}>
                      {isOnline ? "online" : lastSeenLabel(member.last_seen)}
                    </span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <footer className="flex items-center gap-3 border-t border-border bg-panel px-4 py-3 safe-bottom">
        <Avatar name={me.name} color={me.color} size="md" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-primary">{me.name}</p>
          <p className="truncate text-xs text-muted">{me.about || "Available"}</p>
        </div>
        <button
          type="button"
          onClick={onEditProfile}
          className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition hover:bg-panel-2 hover:text-primary"
          title="Profile & settings"
        >
          <PencilIcon className="h-4 w-4" />
        </button>
      </footer>
    </div>
  );
}
