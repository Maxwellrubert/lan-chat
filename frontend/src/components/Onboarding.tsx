import { useState } from "react";

interface OnboardingProps {
  onCreate: (name: string) => void;
}

export function Onboarding({ onCreate }: OnboardingProps) {
  const [name, setName] = useState("");

  return (
    <div className="flex h-full items-center justify-center bg-app p-6">
      <div className="w-full max-w-sm animate-pop rounded-2xl border border-border bg-panel p-8 shadow-2xl">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-accent text-3xl shadow-lg">
            <svg viewBox="0 0 24 24" className="h-9 w-9 fill-on-accent">
              <path d="M12 3C6.9 3 3 6.4 3 10.7c0 2.4 1.4 4.6 3.6 6l-.9 3.4 3.9-2.1c.8.2 1.6.3 2.4.3 5.1 0 9-3.4 9-7.6S17.1 3 12 3z" />
            </svg>
          </div>
          <h1 className="text-xl font-semibold text-primary">Home LAN Chat</h1>
          <p className="mt-1 text-sm text-muted">
            Messages stay on your local network. No account, no cloud.
          </p>
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) onCreate(name.trim());
          }}
          className="space-y-4"
        >
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium tracking-wide text-muted uppercase">
              Display name
            </span>
            <input
              autoFocus
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Max"
              className="w-full rounded-lg border border-border bg-panel-2 px-3 py-2.5 text-sm text-primary outline-none placeholder:text-muted/70 focus:border-accent"
            />
          </label>
          <button
            type="submit"
            disabled={!name.trim()}
            className="w-full rounded-lg bg-accent py-2.5 text-sm font-semibold text-on-accent transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Start chatting
          </button>
        </form>
        <p className="mt-4 text-center text-[11px] text-muted/70">
          Your name and messages are visible to everyone on this network.
        </p>
      </div>
    </div>
  );
}
