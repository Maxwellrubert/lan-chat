import type { Attachment, Chat, HistoryResponse, Identity, User } from "./types";

const IDENTITY_KEY = "lan-chat-identity";

export function loadIdentity(): Identity | null {
  try {
    const raw = localStorage.getItem(IDENTITY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Identity;
    if (!parsed?.id || !parsed?.name) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveIdentity(identity: Identity): void {
  localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity));
}

export async function fetchChats(userId: string): Promise<Chat[]> {
  const res = await fetch(`/api/chats?user_id=${encodeURIComponent(userId)}`);
  if (!res.ok) throw new Error("Could not load chats");
  const data = (await res.json()) as { chats: Chat[] };
  return data.chats;
}

export async function fetchChatHistory(
  chatId: string,
  userId: string,
  before?: number,
  limit = 40,
): Promise<HistoryResponse> {
  const params = new URLSearchParams({ user_id: userId, limit: String(limit) });
  if (before) params.set("before", String(before));
  const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/history?${params.toString()}`);
  if (!res.ok) throw new Error("Could not load history");
  return res.json();
}

export async function fetchMembers(): Promise<{ members: User[]; online: string[] }> {
  const res = await fetch("/api/members");
  if (!res.ok) throw new Error("Could not load members");
  return res.json();
}

export async function uploadFile(file: File): Promise<Attachment> {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch("/api/upload", { method: "POST", body });
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new Error(detail?.detail || "Upload failed");
  }
  const data = (await res.json()) as { attachment: Attachment };
  return data.attachment;
}

export async function updateProfile(userId: string, name: string, about: string): Promise<User> {
  const res = await fetch("/api/profile", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: userId, name, about }),
  });
  if (!res.ok) throw new Error("Could not save profile");
  const data = (await res.json()) as { user: User };
  return data.user;
}
