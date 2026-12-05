export interface User {
  id: string;
  name: string;
  color: string;
  about: string;
  last_seen: number | null;
}

export interface Attachment {
  id: string;
  filename: string;
  mime: string;
  size: number;
  url: string;
}

export interface Reaction {
  emoji: string;
  count: number;
  users: string[];
}

export type MessageKind = "text" | "image" | "audio" | "video" | "file";
export type DeliveryStatus = "pending" | "sent" | "delivered" | "read";

export interface ReplyRef {
  id: string;
  sender_id: string;
  text: string;
  kind: string;
  deleted: boolean;
}

export interface Message {
  id: string;
  chat_id: string;
  sender_id: string;
  client_id: string | null;
  kind: MessageKind;
  text: string;
  reply_to: string | null;
  reply: ReplyRef | null;
  attachment: Attachment | null;
  created_at: number;
  edited_at: number | null;
  deleted: boolean;
  status: DeliveryStatus;
  reactions: Reaction[];
  pending?: boolean;
}

export interface Identity {
  id: string;
  name: string;
}

export type ConnectionStatus = "connecting" | "online" | "offline";

export interface Chat {
  id: string;
  type: "group" | "direct";
  name: string;
  created_at: number;
  members: User[];
  last_message: Message | null;
  unread: number;
  last_activity: number;
}

export interface WelcomeEvent {
  type: "welcome";
  user: User;
  chats: Chat[];
  members: User[];
  online: string[];
}

export interface HistoryResponse {
  messages: Message[];
  has_more: boolean;
}
