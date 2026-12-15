import type { Db } from '../db/index.js';
import { notifications, type NotificationKind } from '../db/schema.js';

export interface NewNotification {
  userId: string;
  kind: NotificationKind;
  message: string;
  actorId?: string | null;
  teamId?: string | null;
  diagramId?: string | null;
  link?: string;
}

/** 사용자별로 열려 있는 실시간 알림 연결(서버 한 대 기준, 메모리) */
const listeners = new Map<string, Set<() => void>>();

/** 새 알림이 생기면 fn을 부른다. 돌려준 함수로 해제 */
export function onNotify(userId: string, fn: () => void): () => void {
  const set = listeners.get(userId) ?? new Set();
  set.add(fn);
  listeners.set(userId, set);
  return () => {
    set.delete(fn);
    if (!set.size) listeners.delete(userId);
  };
}

/** 앱 내 알림 보내기(자기 자신에게는 보내지 않는다). 접속 중인 사람에게는 바로 알린다 */
export async function notify(db: Db, list: NewNotification[]): Promise<void> {
  const rows = list.filter((n) => n.userId !== n.actorId);
  if (!rows.length) return;
  await db.insert(notifications).values(rows);
  signal(rows.map((n) => n.userId));
}

/** 알림 없이 "다시 읽으라"고만 알린다(초대 수락·취소처럼 화면만 바뀌는 경우) */
export function signal(userIds: Iterable<string>): void {
  for (const userId of new Set(userIds)) {
    for (const fn of listeners.get(userId) ?? []) fn();
  }
}
