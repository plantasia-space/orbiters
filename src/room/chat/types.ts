/**
 * @file src/room/chat/types.ts
 * @description Shared shapes for the room chat UI — the message shape mirrors the chat store's
 * `ChatMessage` (see chatClient.ts), typed here once so the panel, rows, and dialogs agree.
 */

/** A member's standing in the room — the rail's only sender signal (name colour). */
export type RoomRole = 'creator' | 'player' | 'spectator';

export type ChatSender = {
  clientId: string | null;
  displayName?: string | null;
  userId?: string | null;
};

export type ChatMessageLike = {
  msgId: string;
  text: string;
  from: ChatSender;
  seq: number | null;
  serverTs: number | null;
  status: 'pending' | 'delivered' | 'failed';
};

/** The chat store surface the panel consumes (a structural slice of createChatClient's return). */
export type ChatStoreLike = {
  send(text: string): string | null;
  retry(msgId: string): boolean;
  getMessages(options?: { includeMuted?: boolean }): ChatMessageLike[];
  subscribe(fn: () => void): () => void;
  onMessage(fn: (message: ChatMessageLike, meta: { backlog: boolean }) => void): () => void;
  muteClient(clientId: string): void;
  unmuteClient(clientId: string): void;
  isMuted(clientId: string): boolean;
  applyBlockSet(userIds: string[]): void;
  isBlockedUser(userId: string): boolean;
};
