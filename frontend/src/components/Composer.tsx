import { useEffect, useRef, useState } from "react";
import type { Message } from "../types";
import {
  CloseIcon,
  MicIcon,
  PaperclipIcon,
  PencilIcon,
  ReplyIcon,
  SendIcon,
  SmileIcon,
} from "./icons";

interface ComposerProps {
  replyTo: Message | null;
  editing: Message | null;
  nameFor: (id: string) => string;
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSendText: (text: string) => void;
  onSaveEdit: (text: string) => void;
  onSendFile: (file: File) => Promise<void>;
  onSendVoice: (blob: Blob) => Promise<void>;
  onTyping: (isTyping: boolean) => void;
  connected: boolean;
}

const EMOJIS = [
  "😀", "😂", "😊", "😍", "😎", "🤔", "😅", "😭", "😡", "👍",
  "👎", "🙏", "👏", "🔥", "❤️", "💯", "🎉", "✅", "👀", "🤝",
  "☕", "🍕", "🌙", "⭐", "🚀", "💡", "📷", "🎵", "🏠", "💬",
];

export function Composer({
  replyTo,
  editing,
  nameFor,
  onCancelReply,
  onCancelEdit,
  onSendText,
  onSaveEdit,
  onSendFile,
  onSendVoice,
  onTyping,
  connected,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | undefined>(undefined);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (editing) {
      setText(editing.text);
      textareaRef.current?.focus();
    }
  }, [editing]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);

  useEffect(() => {
    return () => {
      window.clearInterval(timerRef.current);
      recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const submit = () => {
    const value = text.trim();
    if (!value) return;
    if (editing) {
      onSaveEdit(value);
    } else {
      onSendText(value);
    }
    setText("");
    setEmojiOpen(false);
    onTyping(false);
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      await onSendFile(file);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      cancelledRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        window.clearInterval(timerRef.current);
        setRecording(false);
        setElapsed(0);
        if (cancelledRef.current) return;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (blob.size > 0) {
          setBusy(true);
          try {
            await onSendVoice(blob);
          } finally {
            setBusy(false);
          }
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setElapsed(0);
      timerRef.current = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    } catch {
      setRecording(false);
    }
  };

  const stopRecording = (cancel: boolean) => {
    cancelledRef.current = cancel;
    recorderRef.current?.stop();
  };

  const fmtElapsed = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;

  return (
    <div className="border-t border-border bg-panel px-2 pt-2 pb-2 safe-bottom">
      {(replyTo || editing) && (
        <div className="mx-1 mb-2 flex items-stretch gap-2 rounded-md border-l-[3px] border-accent bg-panel-2 px-3 py-2">
          {editing ? (
            <PencilIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          ) : (
            <ReplyIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold text-accent">
              {editing ? "Editing message" : replyTo ? nameFor(replyTo.sender_id) : ""}
            </p>
            <p className="truncate text-xs text-muted">
              {editing
                ? editing.text
                : replyTo
                  ? replyTo.deleted
                    ? "Deleted message"
                    : replyTo.text || "Attachment"
                  : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (editing) {
                onCancelEdit();
                setText("");
              } else {
                onCancelReply();
              }
            }}
            className="self-center rounded-full p-1 text-muted hover:bg-panel-3 hover:text-primary"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {emojiOpen && (
        <div className="mx-1 mb-2 grid max-h-32 grid-cols-10 gap-1 overflow-y-auto rounded-lg border border-border bg-panel-2 p-2 animate-pop">
          {EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => {
                setText((value) => value + emoji);
                textareaRef.current?.focus();
              }}
              className="rounded p-1 text-lg transition hover:bg-panel-3"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {recording ? (
        <div className="flex items-center gap-3 px-2 py-1.5">
          <button
            type="button"
            onClick={() => stopRecording(true)}
            className="flex h-10 w-10 items-center justify-center rounded-full text-danger transition hover:bg-panel-2"
            title="Cancel recording"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
          <div className="flex flex-1 items-center gap-2 text-sm text-primary">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" />
            <span className="tabular-nums">{fmtElapsed}</span>
            <span className="text-muted">Recording voice message…</span>
          </div>
          <button
            type="button"
            onClick={() => stopRecording(false)}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-accent text-on-accent transition hover:brightness-110"
            title="Send voice message"
          >
            <SendIcon className="h-5 w-5" />
          </button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="flex items-end gap-1.5"
        >
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(event) => void handleFile(event.target.files?.[0])}
          />
          <button
            type="button"
            disabled={busy || !connected}
            onClick={() => fileRef.current?.click()}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-panel-2 hover:text-primary disabled:opacity-40"
            title="Attach file"
          >
            <PaperclipIcon className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setEmojiOpen((value) => !value)}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-panel-2 hover:text-primary"
            title="Emoji"
          >
            <SmileIcon className="h-5 w-5" />
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            placeholder={connected ? "Type a message" : "Connecting…"}
            onChange={(event) => {
              setText(event.target.value);
              onTyping(event.target.value.length > 0);
            }}
            onBlur={() => onTyping(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            className="scrollbar-thin max-h-36 min-h-[42px] flex-1 resize-none rounded-2xl bg-panel-2 px-4 py-2.5 text-sm text-primary outline-none placeholder:text-muted/60"
          />

          {text.trim() || editing ? (
            <button
              type="submit"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent transition hover:brightness-110"
              title={editing ? "Save edit" : "Send"}
            >
              {editing ? <PencilIcon className="h-5 w-5" /> : <SendIcon className="h-5 w-5" />}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || !connected}
              onClick={() => void startRecording()}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent transition hover:brightness-110 disabled:opacity-40"
              title="Record voice message"
            >
              <MicIcon className="h-5 w-5" />
            </button>
          )}
        </form>
      )}
    </div>
  );
}
