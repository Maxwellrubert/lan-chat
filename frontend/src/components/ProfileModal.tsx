import { useState } from "react";
import type { User } from "../types";
import { Avatar } from "./Avatar";
import { THEMES, type Theme } from "../lib/theme";

interface ProfileModalProps {
  user: User;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  onClose: () => void;
  onSave: (name: string, about: string) => Promise<void>;
  onClearCache: () => Promise<void>;
}

export function ProfileModal({
  user,
  theme,
  onThemeChange,
  onClose,
  onSave,
  onClearCache,
}: ProfileModalProps) {
  const [name, setName] = useState(user.name);
  const [about, setAbout] = useState(user.about);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [cleared, setCleared] = useState(false);

  const submit = async () => {
    if (!name.trim()) return;
    setSaving(true);
    setError("");
    try {
      await onSave(name.trim(), about.trim());
      onClose();
    } catch {
      setError("Could not save your profile. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4 animate-fade">
      <div className="scrollbar-thin max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-2xl border border-border bg-panel p-6 shadow-2xl animate-pop">
        <h2 className="mb-4 text-lg font-semibold text-primary">Profile & settings</h2>
        <div className="mb-4 flex justify-center">
          <Avatar name={name || user.name} color={user.color} size="lg" />
        </div>
        <label className="mb-3 block">
          <span className="mb-1 block text-xs font-medium tracking-wide text-muted uppercase">
            Name
          </span>
          <input
            value={name}
            maxLength={40}
            onChange={(event) => setName(event.target.value)}
            className="w-full rounded-lg border border-border bg-panel-2 px-3 py-2 text-sm text-primary outline-none focus:border-accent"
          />
        </label>
        <label className="mb-5 block">
          <span className="mb-1 block text-xs font-medium tracking-wide text-muted uppercase">
            About
          </span>
          <input
            value={about}
            maxLength={120}
            placeholder="Available"
            onChange={(event) => setAbout(event.target.value)}
            className="w-full rounded-lg border border-border bg-panel-2 px-3 py-2 text-sm text-primary outline-none placeholder:text-muted/60 focus:border-accent"
          />
        </label>

        <div className="mb-5">
          <p className="mb-2 text-xs font-medium tracking-wide text-muted uppercase">Appearance</p>
          <div className="grid grid-cols-3 gap-2">
            {THEMES.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => onThemeChange(option.id)}
                className={`rounded-lg border p-2 text-left transition ${
                  theme === option.id
                    ? "border-accent ring-1 ring-accent"
                    : "border-border hover:border-muted"
                }`}
              >
                <span
                  className="mb-1.5 block h-8 w-full rounded-md border border-black/10"
                  style={{
                    background: `linear-gradient(135deg, ${option.color} 55%, ${
                      option.id === "light" ? "#d9fdd3" : "#005c4b"
                    } 55%)`,
                  }}
                />
                <span className="text-xs text-primary">{option.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mb-5 rounded-lg border border-border bg-panel-2/60 px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-primary">Cached data</p>
              <p className="text-[11px] text-muted">
                Chats are stored on this device for offline use.
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await onClearCache();
                setCleared(true);
              }}
              className="shrink-0 rounded-md border border-border px-2.5 py-1.5 text-[11px] text-primary transition hover:bg-panel-3"
            >
              {cleared ? "Cleared" : "Clear"}
            </button>
          </div>
        </div>

        {error && <p className="mb-3 text-xs text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm text-muted transition hover:bg-panel-2 hover:text-primary"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!name.trim() || saving}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-110 disabled:opacity-40"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
