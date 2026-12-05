import { useEffect, useRef, useState } from "react";
import type { Message, User } from "../types";
import { cn, formatBytes, formatTime } from "../lib/utils";
import {
  CheckIcon,
  ChecksIcon,
  ClockIcon,
  DownloadIcon,
  MoreIcon,
  PauseIcon,
  PlayIcon,
  ReplyIcon,
  TrashIcon,
  PencilIcon,
} from "./icons";

interface MessageBubbleProps {
  message: Message;
  meId: string;
  sender?: User;
  nameFor: (id: string) => string;
  onReply: (message: Message) => void;
  onReact: (message: Message, emoji: string) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message) => void;
  showSender: boolean;
}

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "🙏"];

function StatusTicks({ status }: { status: Message["status"] }) {
  if (status === "pending") {
    return <ClockIcon className="h-3.5 w-3.5 text-muted" />;
  }
  if (status === "sent") {
    return <CheckIcon className="h-3.5 w-3.5 text-muted" />;
  }
  return (
    <ChecksIcon
      className={cn("h-3.5 w-3.5", status === "read" ? "text-tick-read" : "text-muted")}
    />
  );
}

function AudioBubble({ src }: { src: string }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTime = () => setCurrent(audio.currentTime);
    const onMeta = () => setDuration(audio.duration || 0);
    const onEnd = () => {
      setPlaying(false);
      setCurrent(0);
    };
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("ended", onEnd);
    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("ended", onEnd);
    };
  }, []);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      void audio.play();
      setPlaying(true);
    }
  };

  const fmt = (value: number) =>
    `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;

  return (
    <div className="flex min-w-[190px] items-center gap-3">
      <audio ref={audioRef} src={src} preload="metadata" />
      <button
        type="button"
        onClick={toggle}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-bubble-overlay text-bubble-text transition hover:opacity-80"
      >
        {playing ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="ml-0.5 h-4 w-4" />}
      </button>
      <div className="flex-1">
        <input
          type="range"
          min={0}
          max={duration || 0}
          value={current}
          onChange={(event) => {
            const audio = audioRef.current;
            if (!audio) return;
            audio.currentTime = Number(event.target.value);
            setCurrent(Number(event.target.value));
          }}
          className="h-1 w-full cursor-pointer accent-accent"
        />
        <div className="mt-1 flex justify-between text-[10px] text-bubble-muted">
          <span>{fmt(current)}</span>
          <span>{fmt(duration)}</span>
        </div>
      </div>
    </div>
  );
}

export function MessageBubble({
  message,
  meId,
  sender,
  nameFor,
  onReply,
  onReact,
  onEdit,
  onDelete,
  showSender,
}: MessageBubbleProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const mine = message.sender_id === meId;
  const canEdit = mine && message.kind === "text" && !message.deleted;

  return (
    <div className={cn("group flex w-full gap-2 px-2", mine ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "relative max-w-[82%] md:max-w-[65%]",
          mine ? "items-end" : "items-start",
          "flex flex-col",
        )}
      >
        <div
          className={cn(
            "relative rounded-lg px-2.5 py-1.5 text-sm shadow-sm animate-pop",
            mine ? "bg-bubble-out text-bubble-text" : "bg-bubble-in text-bubble-text",
            message.deleted && "italic",
          )}
        >
          {!mine && showSender && (
            <p
              className="mb-0.5 text-xs font-semibold"
              style={{ color: sender?.color ?? "var(--tick-read)" }}
            >
              {sender?.name ?? "Unknown"}
            </p>
          )}

          {message.reply && (
            <div className="mb-1.5 flex w-full flex-col overflow-hidden rounded-md border-l-[3px] border-accent bg-bubble-overlay px-2 py-1 text-left">
              <span className="text-[11px] font-semibold text-accent">
                {nameFor(message.reply.sender_id)}
              </span>
              <span className="truncate text-[11px] text-bubble-muted">
                {message.reply.deleted ? "Deleted message" : message.reply.text || "Attachment"}
              </span>
            </div>
          )}

          {message.deleted ? (
            <span className="text-[13px] text-bubble-muted">This message was deleted</span>
          ) : (
            <>
              {message.kind === "image" && message.attachment && (
                <a
                  href={message.attachment.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mb-1 block"
                >
                  <img
                    src={message.attachment.url}
                    alt={message.attachment.filename}
                    className="max-h-72 w-full rounded-md object-cover"
                    loading="lazy"
                  />
                </a>
              )}

              {message.kind === "video" && message.attachment && (
                <video
                  src={message.attachment.url}
                  controls
                  className="mb-1 max-h-72 w-full rounded-md"
                />
              )}

              {message.kind === "audio" && message.attachment && (
                <div className="mb-0.5">
                  <AudioBubble src={message.attachment.url} />
                </div>
              )}

              {message.kind === "file" && message.attachment && (
                <a
                  href={message.attachment.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mb-1 flex items-center gap-2 rounded-md bg-bubble-overlay px-2 py-2 hover:opacity-90"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-bubble-overlay">
                    <DownloadIcon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-xs text-bubble-text">
                      {message.attachment.filename}
                    </span>
                    <span className="block text-[10px] text-bubble-muted">
                      {formatBytes(message.attachment.size)}
                    </span>
                  </span>
                </a>
              )}

              {message.text && (
                <p className="whitespace-pre-wrap break-words pr-8 text-[13.5px] leading-relaxed">
                  {message.text}
                </p>
              )}
            </>
          )}

          <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-bubble-muted">
            {message.edited_at && !message.deleted && <span className="italic">edited</span>}
            <span>{formatTime(message.created_at)}</span>
            {mine && <StatusTicks status={message.status} />}
          </div>
        </div>

        {message.reactions.length > 0 && (
          <div className={cn("mt-0.5 flex flex-wrap gap-1", mine ? "justify-end" : "justify-start")}>
            {message.reactions.map((reaction) => (
              <button
                key={reaction.emoji}
                type="button"
                onClick={() => onReact(message, reaction.emoji)}
                className={cn(
                  "rounded-full border border-border bg-panel px-1.5 py-0.5 text-[11px] text-primary",
                  reaction.users.includes(meId) && "border-accent/60 bg-accent/15",
                )}
                title={reaction.users.map(nameFor).join(", ")}
              >
                {reaction.emoji} {reaction.count > 1 ? reaction.count : ""}
              </button>
            ))}
          </div>
        )}

        {!message.deleted && (
          <button
            type="button"
            onClick={() => setMenuOpen((value) => !value)}
            className={cn(
              "absolute top-1 flex h-6 w-6 items-center justify-center rounded-full bg-panel/90 text-muted opacity-0 transition group-hover:opacity-100 focus:opacity-100",
              mine ? "-left-8" : "-right-8",
              menuOpen && "opacity-100",
            )}
            title="Message actions"
          >
            <MoreIcon className="h-3.5 w-3.5" />
          </button>
        )}

        {menuOpen && !message.deleted && (
          <div
            className={cn(
              "absolute top-8 z-20 w-44 animate-pop rounded-lg border border-border bg-panel-2 p-1 shadow-xl",
              mine ? "right-0" : "left-0",
            )}
          >
            <div className="flex items-center justify-around border-b border-border/70 pb-1">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onReact(message, emoji);
                    setMenuOpen(false);
                  }}
                  className="rounded px-1 py-1 text-base transition hover:bg-panel-3"
                >
                  {emoji}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                onReply(message);
                setMenuOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs text-primary hover:bg-panel-3"
            >
              <ReplyIcon className="h-4 w-4" /> Reply
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  onEdit(message);
                  setMenuOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs text-primary hover:bg-panel-3"
              >
                <PencilIcon className="h-4 w-4" /> Edit
              </button>
            )}
            {mine && (
              <button
                type="button"
                onClick={() => {
                  onDelete(message);
                  setMenuOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs text-danger hover:bg-panel-3"
              >
                <TrashIcon className="h-4 w-4" /> Delete
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
