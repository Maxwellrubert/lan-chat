import { useEffect, useMemo, useRef, useState } from "react";
import type { Chat, ConnectionStatus, Message, User } from "../types";
import { cn, dayLabel, lastSeenLabel, sameDay } from "../lib/utils";
import { Avatar } from "./Avatar";
import { MessageBubble } from "./MessageBubble";
import { Composer } from "./Composer";
import { chatPeer, chatTitle } from "./Sidebar";
import { BackIcon, UsersIcon } from "./icons";

interface ChatWindowProps {
  me: User;
  chat: Chat;
  members: User[];
  online: Set<string>;
  messages: Message[];
  typingNames: string[];
  connection: ConnectionStatus;
  hasMore: boolean;
  loadingMore: boolean;
  replyTo: Message | null;
  editing: Message | null;
  onBack: () => void;
  onLoadMore: () => void;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSendText: (text: string) => void;
  onSaveEdit: (text: string) => void;
  onSendFile: (file: File) => Promise<void>;
  onSendVoice: (blob: Blob) => Promise<void>;
  onTyping: (isTyping: boolean) => void;
  onReply: (message: Message) => void;
  onReact: (message: Message, emoji: string) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message) => void;
}

export function ChatWindow({
  me,
  chat,
  members,
  online,
  messages,
  typingNames,
  connection,
  hasMore,
  loadingMore,
  replyTo,
  editing,
  onBack,
  onLoadMore,
  onCancelReply,
  onCancelEdit,
  onSendText,
  onSaveEdit,
  onSendFile,
  onSendVoice,
  onTyping,
  onReply,
  onReact,
  onEdit,
  onDelete,
}: ChatWindowProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const pendingPrependRef = useRef(false);
  const prevHeightRef = useRef(0);
  const [showJump, setShowJump] = useState(false);

  const memberById = useMemo(() => {
    const map = new Map<string, User>();
    members.forEach((member) => map.set(member.id, member));
    chat.members.forEach((member) => map.set(member.id, member));
    map.set(me.id, me);
    return map;
  }, [members, chat.members, me]);

  const senderFor = (id: string) => memberById.get(id);
  const nameFor = (id: string) => memberById.get(id)?.name ?? "Unknown";
  const peer = chatPeer(chat, me.id);
  const title = chatTitle(chat, me.id);
  const isGroup = chat.type === "group";

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (pendingPrependRef.current) {
      el.scrollTop += el.scrollHeight - prevHeightRef.current;
      pendingPrependRef.current = false;
      stickRef.current = false;
      return;
    }
    if (stickRef.current) {
      el.scrollTop = el.scrollHeight;
      setShowJump(false);
    } else if (messages.length > 0) {
      setShowJump(true);
    }
  }, [messages]);

  useEffect(() => {
    stickRef.current = true;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.id]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickRef.current = distance < 120;
    if (stickRef.current) setShowJump(false);
  };

  const loadOlder = () => {
    const el = listRef.current;
    if (!el) return;
    prevHeightRef.current = el.scrollHeight;
    pendingPrependRef.current = true;
    onLoadMore();
  };

  const chatOnline = chat.members.filter(
    (member) => member.id !== me.id && online.has(member.id),
  ).length;
  const subtitle =
    typingNames.length > 0
      ? `${typingNames.slice(0, 2).join(", ")} ${
          typingNames.length === 1 ? "is" : "are"
        } typing…`
      : isGroup
        ? chatOnline > 0
          ? `${chatOnline} online · ${chat.members.length} members`
          : `${chat.members.length} members`
        : peer && online.has(peer.id)
          ? "online"
          : lastSeenLabel(peer?.last_seen ?? null);

  return (
    <div className="relative flex h-full min-w-0 flex-col chat-wallpaper">
      <header className="flex items-center gap-2 border-b border-border bg-panel px-3 py-2 safe-top">
        <button
          type="button"
          onClick={onBack}
          className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition hover:bg-panel-2 hover:text-primary md:hidden"
        >
          <BackIcon className="h-5 w-5" />
        </button>
        {isGroup ? (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
            <UsersIcon className="h-5 w-5" />
          </div>
        ) : (
          <Avatar
            name={peer?.name ?? "?"}
            color={peer?.color ?? "#8696a0"}
            online={peer ? online.has(peer.id) : false}
            showPresence
            size="md"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-primary">{title}</p>
          <p
            className={cn(
              "truncate text-xs",
              typingNames.length > 0 ? "text-accent" : isGroup ? "text-muted" : "text-muted",
            )}
          >
            {subtitle}
          </p>
        </div>
        {isGroup && (
          <div className="hidden items-center -space-x-2 md:flex">
            {chat.members
              .filter((member) => member.id !== me.id)
              .slice(0, 4)
              .map((member) => (
                <Avatar key={member.id} name={member.name} color={member.color} size="sm" />
              ))}
          </div>
        )}
      </header>

      {connection !== "online" && (
        <div
          className={cn(
            "px-3 py-1.5 text-center text-xs",
            connection === "connecting"
              ? "bg-amber-500/15 text-amber-300"
              : "bg-danger/15 text-danger",
          )}
        >
          {connection === "connecting"
            ? "Connecting to the network…"
            : "You're offline — text messages are queued and will send when reconnected"}
        </div>
      )}

      <div
        ref={listRef}
        onScroll={handleScroll}
        className="scrollbar-thin relative flex-1 space-y-1 overflow-y-auto py-3"
      >
        {hasMore && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              onClick={loadOlder}
              disabled={loadingMore}
              className="rounded-full bg-panel/80 px-3 py-1 text-xs text-primary backdrop-blur transition hover:bg-panel-2 disabled:opacity-50"
            >
              {loadingMore ? "Loading…" : "Load earlier messages"}
            </button>
          </div>
        )}

        {messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-panel/70 text-accent">
              {isGroup ? (
                <UsersIcon className="h-8 w-8" />
              ) : (
                <Avatar
                  name={peer?.name ?? "?"}
                  color={peer?.color ?? "#8696a0"}
                  size="lg"
                />
              )}
            </div>
            <p className="text-sm font-medium text-primary">
              {isGroup ? "No messages yet" : `Say hello to ${peer?.name ?? "them"}`}
            </p>
            <p className="max-w-xs text-xs text-muted">
              {isGroup
                ? "Send the first message to everyone on your home network."
                : "This is the start of your private conversation."}
            </p>
          </div>
        )}

        {messages.map((message, index) => {
          const prev = messages[index - 1];
          const showDivider = !prev || !sameDay(prev.created_at, message.created_at);
          const showSender =
            isGroup &&
            message.sender_id !== me.id &&
            (!prev ||
              prev.sender_id !== message.sender_id ||
              message.created_at - prev.created_at > 5 * 60_000);
          return (
            <div key={message.id}>
              {showDivider && (
                <div className="my-3 flex justify-center">
                  <span className="rounded-md bg-panel/80 px-2.5 py-1 text-[11px] font-medium text-muted backdrop-blur">
                    {dayLabel(message.created_at)}
                  </span>
                </div>
              )}
              <MessageBubble
                message={message}
                meId={me.id}
                sender={senderFor(message.sender_id)}
                nameFor={nameFor}
                onReply={onReply}
                onReact={onReact}
                onEdit={onEdit}
                onDelete={onDelete}
                showSender={showSender}
              />
            </div>
          );
        })}

        {typingNames.length > 0 && (
          <div className="flex items-end gap-2 px-3 pt-1">
            <div className="flex items-center gap-1 rounded-2xl bg-bubble-in px-3 py-2.5">
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-muted" />
              <span
                className="typing-dot h-1.5 w-1.5 rounded-full bg-muted"
                style={{ animationDelay: "0.15s" }}
              />
              <span
                className="typing-dot h-1.5 w-1.5 rounded-full bg-muted"
                style={{ animationDelay: "0.3s" }}
              />
            </div>
          </div>
        )}
      </div>

      {showJump && (
        <button
          type="button"
          onClick={() => {
            const el = listRef.current;
            if (el) {
              el.scrollTop = el.scrollHeight;
              stickRef.current = true;
              setShowJump(false);
            }
          }}
          className="absolute right-4 bottom-24 flex items-center gap-1 rounded-full bg-panel-2 px-3 py-2 text-xs text-primary shadow-lg transition hover:bg-panel-3"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2}>
            <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          New messages
        </button>
      )}

      <Composer
        replyTo={replyTo}
        editing={editing}
        nameFor={nameFor}
        onCancelReply={onCancelReply}
        onCancelEdit={onCancelEdit}
        onSendText={onSendText}
        onSaveEdit={onSaveEdit}
        onSendFile={onSendFile}
        onSendVoice={onSendVoice}
        onTyping={onTyping}
        connected={connection === "online"}
      />
    </div>
  );
}
