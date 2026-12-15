import type { Cardinality, ConnectorPreset, ShapeType, VersionDiff } from '@erdhub/domain';
import { create } from 'zustand';

export type Tool =
  | { kind: 'select' }
  | { kind: 'hand' }
  | { kind: 'entity' }
  | { kind: 'memo' }
  | { kind: 'relation'; cardinality: Cardinality }
  | { kind: 'shape'; shape: ShapeType; variant?: string }
  | { kind: 'connector'; preset: ConnectorPreset };

/** 엔티티 표에서 편집할 수 있는 셀 */
export type CellField = 'name' | 'pName' | 'domain' | 'type' | 'nullable' | 'default' | 'comment';

export type Editing =
  | { kind: 'title'; entityId: string; field: 'name' | 'pName' }
  | { kind: 'cell'; entityId: string; columnId: string; field: CellField }
  | { kind: 'memo'; memoId: string }
  | { kind: 'connector'; connectorId: string }
  | null;

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'error';
  action?: { label: string; run: () => void };
}

export type Panel =
  | 'export'
  | 'import'
  | 'domains'
  | 'entities'
  | 'layout'
  | 'history'
  | 'snapshots'
  | 'comments'
  | 'chat';

/** 댓글 패널에서 보여 줄 스레드나 대상(알림 링크·노드의 댓글 배지에서) */
export type CommentFocus = { threadId: string } | { targetType: string; targetId: string } | null;

export interface Selection {
  entityIds: string[];
  memoIds: string[];
  relationIds: string[];
  connectorIds: string[];
}

const EMPTY: Selection = { entityIds: [], memoIds: [], relationIds: [], connectorIds: [] };

interface UiState {
  tool: Tool;
  /** 관계 도구로 첫 번째(부모) 엔티티를 고른 상태 */
  relationParent: string | null;
  /** 연결선 도구로 고른 시작 항목 */
  connectorFrom: string | null;
  /** 식별/비식별을 고르는 중인 관계 */
  pendingRelation: {
    parentId: string;
    childId: string;
    cardinality: Cardinality;
    x: number;
    y: number;
  } | null;
  editing: Editing;
  /** 엔티티 안에서 선택한 컬럼 */
  selectedColumn: { entityId: string; columnId: string } | null;
  selection: Selection;
  showMinimap: boolean;
  showGrid: boolean;
  showInspector: boolean;
  showHelp: boolean;
  /** 명령 팔레트(all: 명령+테이블, tables: 테이블·컬럼 찾기) */
  palette: 'all' | 'tables' | null;
  /** 오른쪽에 띄운 패널(없으면 속성 패널) */
  panel: Panel | null;
  /** 이미지로 내보내는 중: 화면 밖 항목도 그린다 */
  exporting: boolean;
  /** 오래 걸리는 작업 중 화면을 덮는 안내 문구 */
  busy: string | null;
  commentFocus: CommentFocus;
  /** 버전 기록 화면을 연 상태 */
  versions: boolean;
  /** 따라가는 접속자(awareness clientId). 그 사람의 화면 위치·배율을 계속 맞춘다 */
  following: number | null;
  /** 버전 기록에서 보고 있는 버전의 바뀐 곳(캔버스 강조용) */
  versionMarks: VersionDiff | null;
  /** 해 본 자동 정렬과 그때 놓은 자리(최근 것부터). 항목이 그 자리에 있는 동안만 패널에 선택 표시 */
  layouts: { key: string; at: Record<string, { x: number; y: number }> }[];
  toasts: Toast[];
  setTool(tool: Tool): void;
  set(patch: Partial<UiState>): void;
  toast(message: string, opts?: { tone?: Toast['tone']; action?: Toast['action'] }): void;
  dismiss(id: number): void;
}

const pref = (key: string, fallback: boolean) => {
  const v = localStorage.getItem(`erdhub-editor-${key}`);
  return v === null ? fallback : v === '1';
};
export const savePref = (key: string, v: boolean) =>
  localStorage.setItem(`erdhub-editor-${key}`, v ? '1' : '0');

let toastSeq = 0;

export const useUi = create<UiState>((set) => ({
  tool: { kind: 'select' },
  relationParent: null,
  connectorFrom: null,
  pendingRelation: null,
  editing: null,
  selectedColumn: null,
  selection: EMPTY,
  showMinimap: pref('minimap', true),
  showGrid: pref('grid', true),
  showInspector: pref('inspector', true),
  showHelp: false,
  palette: null,
  panel: null,
  exporting: false,
  busy: null,
  commentFocus: null,
  versions: false,
  following: null,
  versionMarks: null,
  layouts: [],
  toasts: [],
  setTool: (tool) =>
    set({ tool, relationParent: null, connectorFrom: null, pendingRelation: null }),
  set: (patch) => set(patch),
  toast: (message, opts = {}) => {
    const id = ++toastSeq;
    set((s) => ({
      toasts: [
        ...s.toasts.slice(-2),
        { id, message, tone: opts.tone ?? 'info', ...(opts.action ? { action: opts.action } : {}) },
      ],
    }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 5000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export const EMPTY_SELECTION = EMPTY;
