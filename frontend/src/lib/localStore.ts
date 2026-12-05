import { openDB, type IDBPDatabase } from "idb";
import type { Chat, Message, MessageKind, ReplyRef, User } from "../types";

const DB_NAME = "lan-chat";
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDB(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(database) {
        database.createObjectStore("kv");
        database.createObjectStore("chats", { keyPath: "id" });
        const messages = database.createObjectStore("messages", { keyPath: "id" });
        messages.createIndex("by_chat", "chat_id");
        messages.createIndex("by_chat_created", ["chat_id", "created_at"]);
        database.createObjectStore("outbox", { keyPath: "client_id" });
      },
    });
  }
  return dbPromise;
}

export async function saveChats(chats: Chat[]): Promise<void> {
  const database = await getDB();
  const tx = database.transaction("chats", "readwrite");
  await tx.store.clear();
  await Promise.all(chats.map((chat) => tx.store.put(chat)));
  await tx.done;
}

export async function loadChats(): Promise<Chat[]> {
  const database = await getDB();
  return database.getAll("chats");
}

export async function saveMessages(chatId: string, messages: Message[]): Promise<void> {
  const database = await getDB();
  const tx = database.transaction("messages", "readwrite");
  await Promise.all(messages.map((message) => tx.store.put(message)));
  await tx.done;
  void chatId;
}

export async function loadMessages(chatId: string): Promise<Message[]> {
  const database = await getDB();
  const rows = await database.getAllFromIndex("messages", "by_chat", chatId);
  return rows.sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id));
}

export async function setValue(key: string, value: unknown): Promise<void> {
  const database = await getDB();
  await database.put("kv", value, key);
}

export async function getValue<T>(key: string): Promise<T | undefined> {
  const database = await getDB();
  return database.get("kv", key) as Promise<T | undefined>;
}

export async function saveMembers(members: User[]): Promise<void> {
  await setValue("members", members);
}

export async function loadMembers(): Promise<User[] | undefined> {
  return getValue<User[]>("members");
}

export interface OutboxItem {
  client_id: string;
  chat_id: string;
  text: string;
  reply_to: string | null;
  reply: ReplyRef | null;
  kind: MessageKind;
  created_at: number;
}

export async function addOutbox(item: OutboxItem): Promise<void> {
  const database = await getDB();
  await database.put("outbox", item);
}

export async function listOutbox(): Promise<OutboxItem[]> {
  const database = await getDB();
  const items = await database.getAll("outbox");
  return items.sort((a, b) => a.created_at - b.created_at);
}

export async function removeOutbox(clientId: string): Promise<void> {
  const database = await getDB();
  await database.delete("outbox", clientId);
}

export async function clearStore(): Promise<void> {
  const database = await getDB();
  const names = ["kv", "chats", "messages", "outbox"];
  const tx = database.transaction(names, "readwrite");
  await Promise.all(names.map((name) => tx.objectStore(name).clear()));
  await tx.done;
}
