import type { Editing, Selection } from './ui';

/** 접속자 표시에 쓰는 사람별 색(사람마다 고정) */
const PEER_COLORS = [
  '#e5484d',
  '#f76b15',
  '#d6a100',
  '#30a46c',
  '#12a594',
  '#0090ff',
  '#3e63dd',
  '#8e4ec6',
  '#d6409f',
  '#7a5c3c',
];

export function colorFor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return PEER_COLORS[Math.abs(h) % PEER_COLORS.length]!;
}

export interface PeerUser {
  id: string | null;
  name: string;
  avatarUrl: string | null;
  color: string;
}

/** awareness로 주고받는 내 상태(서버가 user의 id·이름·사진을 덮어쓴다) */
export interface Presence {
  user: PeerUser;
  /** 캔버스 좌표의 마우스 위치 */
  cursor: { x: number; y: number } | null;
  selection: Selection | null;
  editing: Editing;
  /** 끌고 있는 노드들의 임시 위치(놓을 때만 문서에 기록) */
  drag: Record<string, { x: number; y: number }> | null;
  /** 보고 있는 화면 가운데(캔버스 좌표)와 확대율: 접속자를 누르면 그 위치로 이동 */
  view: { x: number; y: number; zoom: number } | null;
}

export interface Peer extends Omit<Presence, 'cursor'> {
  clientId: number;
}

export interface Cursor {
  clientId: number;
  x: number;
  y: number;
  name: string;
  color: string;
}
