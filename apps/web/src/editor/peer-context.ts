import { createContext, use } from 'react';
import type { Peer } from './presence';

export interface PeerMark {
  name: string;
  color: string;
}

/** 다른 접속자가 선택·편집 중인 것(노드에 그 사람 색 테두리와 이름을 그린다) */
export interface PeerMarks {
  entities: Map<string, PeerMark>;
  memos: Map<string, PeerMark>;
  /** `${entityId}:${columnId}:${field}`, 제목은 `${entityId}:title:${field}` */
  cells: Map<string, PeerMark>;
}

const EMPTY: PeerMarks = { entities: new Map(), memos: new Map(), cells: new Map() };

export function peerMarks(peers: Peer[]): PeerMarks {
  if (!peers.length) return EMPTY;
  const out: PeerMarks = { entities: new Map(), memos: new Map(), cells: new Map() };
  for (const p of peers) {
    const mark = { name: p.user.name, color: p.user.color };
    for (const id of p.selection?.entityIds ?? []) out.entities.set(id, mark);
    for (const id of p.selection?.memoIds ?? []) out.memos.set(id, mark);
    const ed = p.editing;
    if (ed?.kind === 'cell') {
      out.cells.set(`${ed.entityId}:${ed.columnId}:${ed.field}`, mark);
      out.entities.set(ed.entityId, mark);
    } else if (ed?.kind === 'title') {
      out.cells.set(`${ed.entityId}:title:${ed.field}`, mark);
      out.entities.set(ed.entityId, mark);
    } else if (ed?.kind === 'memo') {
      out.memos.set(ed.memoId, mark);
    }
  }
  return out;
}

export const PeerContext = createContext<PeerMarks>(EMPTY);
export const usePeerMarks = () => use(PeerContext);
