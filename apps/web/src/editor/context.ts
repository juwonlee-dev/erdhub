import { createContext, use, useSyncExternalStore } from 'react';
import type { Cursor, Peer } from './presence';
import type { DiagramSession, Snapshot } from './session';

export const SessionContext = createContext<DiagramSession | null>(null);

export function useSession(): DiagramSession {
  const s = use(SessionContext);
  if (!s) throw new Error('SessionContext 밖에서 useSession을 호출했습니다.');
  return s;
}

export function useSnapshot(): Snapshot {
  const s = useSession();
  return useSyncExternalStore(s.subscribe, s.getSnapshot);
}

/** 다른 접속자(커서 제외 — 커서만 움직일 때는 바뀌지 않는다) */
export function usePeers(): Peer[] {
  const s = useSession();
  return useSyncExternalStore(s.subscribePeers, s.getPeers);
}

export function useCursors(): Cursor[] {
  const s = useSession();
  return useSyncExternalStore(s.subscribeCursors, s.getCursors);
}
