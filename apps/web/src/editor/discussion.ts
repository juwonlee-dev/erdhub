import { api } from '../api';

export type CommentTarget = 'diagram' | 'entity' | 'column' | 'relation' | 'memo' | 'connector';

export interface Person {
  id: string;
  publicId: string;
  name: string;
  avatarUrl: string | null;
}

export interface Comment {
  id: string;
  body: string;
  author: Person;
  createdAt: string;
  editedAt: string | null;
}

export interface Thread {
  id: string;
  targetType: CommentTarget;
  /** column이면 'entityId:columnId', diagram이면 '' */
  targetId: string;
  createdBy: string | null;
  resolved: boolean;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  comments: Comment[];
}

export interface ChatMessage {
  id: string;
  body: string;
  user: Person;
  createdAt: string;
}

const base = (id: string) => `/api/diagrams/${id}`;

export const listPeople = (id: string) =>
  api<{ people: Person[] }>(`${base(id)}/people`).then((r) => r.people);

export const listThreads = (id: string) =>
  api<{ threads: Thread[] }>(`${base(id)}/comments`).then((r) => r.threads);

export const createThread = (
  id: string,
  targetType: CommentTarget,
  targetId: string,
  body: string,
) =>
  api<{ thread: { id: string } }>(`${base(id)}/comments`, {
    method: 'POST',
    json: { targetType, targetId, body },
  }).then((r) => r.thread.id);

export const reply = (id: string, threadId: string, body: string) =>
  api<unknown>(`${base(id)}/comments/${threadId}/replies`, { method: 'POST', json: { body } });

export const editComment = (id: string, threadId: string, commentId: string, body: string) =>
  api<void>(`${base(id)}/comments/${threadId}/replies/${commentId}`, {
    method: 'PATCH',
    json: { body },
  });

export const deleteComment = (id: string, threadId: string, commentId: string) =>
  api<void>(`${base(id)}/comments/${threadId}/replies/${commentId}`, { method: 'DELETE' });

export const resolveThread = (id: string, threadId: string, resolved: boolean) =>
  api<void>(`${base(id)}/comments/${threadId}/resolve`, { method: 'POST', json: { resolved } });

export const listChat = (id: string, before?: string) =>
  api<{ messages: ChatMessage[]; hasMore: boolean }>(
    `${base(id)}/chat${before ? `?before=${encodeURIComponent(before)}` : ''}`,
  );

export const sendChat = (id: string, body: string) =>
  api<{ message: { id: string } }>(`${base(id)}/chat`, { method: 'POST', json: { body } });

export const deleteChat = (id: string, messageId: string) =>
  api<void>(`${base(id)}/chat/${messageId}`, { method: 'DELETE' });

export const chatUnread = (id: string) => api<{ unread: number }>(`${base(id)}/chat/unread`);

export const markChatRead = (id: string) => api<void>(`${base(id)}/chat/read`, { method: 'POST' });
