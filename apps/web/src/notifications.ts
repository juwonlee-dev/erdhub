import { api } from './api';

export interface AppNotification {
  id: string;
  kind:
    | 'TEAM_INVITE'
    | 'TEAM_DECLINED'
    | 'TEAM_REMOVED'
    | 'TEAM_LEFT'
    | 'TEAM_DELETED'
    | 'MENTION'
    | 'REPLY'
    | 'DIAGRAM_SHARED'
    | 'DIAGRAM_ROLE_CHANGED'
    | 'BILLING';
  message: string;
  link: string;
  teamId: string | null;
  diagramId: string | null;
  actor: { name: string; avatarUrl: string | null } | null;
  read: boolean;
  /** 아직 답하지 않은 팀 초대 */
  pendingInvite: boolean;
  createdAt: string;
}

export const listNotifications = () =>
  api<{ unread: number; notifications: AppNotification[] }>('/api/notifications');

export const markRead = (id: string) =>
  api<void>(`/api/notifications/${id}/read`, { method: 'POST' });

export const markAllRead = () => api<void>('/api/notifications/read-all', { method: 'POST' });

/** 새 알림이 왔다는 창 이벤트(알림 벨이 실시간 연결로 받아 퍼뜨린다). 내 ERD·팀 목록이 새로 읽는다 */
export const NOTIFIED = 'erdhub:notified';
