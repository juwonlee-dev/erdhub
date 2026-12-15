import {
  copyItems,
  deleteColumn,
  deleteItems,
  moveItems,
  pasteItems,
  type Clipboard,
  type Moves,
} from '@erdhub/domain';
import { attempt, run } from './actions';
import type { DiagramSession } from './session';
import { trialFull } from './trial';
import { EMPTY_SELECTION, useUi } from './ui';

/** 선택 항목 삭제. 엔티티 하나에서 컬럼을 고른 상태면 그 컬럼만 지운다. 실행 취소 토스트 */
export function deleteSelection(session: DiagramSession): void {
  const ui = useUi.getState();
  const { selection, selectedColumn } = ui;
  const count =
    selection.entityIds.length +
    selection.memoIds.length +
    selection.relationIds.length +
    selection.connectorIds.length;
  if (
    selectedColumn &&
    selection.entityIds.length === 1 &&
    selection.entityIds[0] === selectedColumn.entityId &&
    count === 1
  ) {
    if (!attempt(() => deleteColumn(session.doc, selectedColumn.entityId, selectedColumn.columnId)))
      return;
    ui.set({ selectedColumn: null });
    return;
  }
  if (!count) return;
  run(() => deleteItems(session.doc, selection));
  ui.set({ selection: EMPTY_SELECTION, selectedColumn: null });
  ui.toast(`${count}개 항목을 삭제했습니다.`, {
    action: { label: '실행 취소', run: () => session.undo.undo() },
  });
}

const MARK = 'erdhub/clipboard';

export function copySelection(session: DiagramSession): string | null {
  const { selection } = useUi.getState();
  if (!selection.entityIds.length && !selection.memoIds.length) return null;
  return JSON.stringify({ [MARK]: 1, data: copyItems(session.doc, selection) });
}

export function parseClipboard(text: string): Clipboard | null {
  try {
    const v = JSON.parse(text) as { [MARK]?: number; data?: Clipboard };
    return v[MARK] === 1 && v.data ? v.data : null;
  } catch {
    return null;
  }
}

/** 붙여넣기: 복사한 묶음의 왼쪽 위가 at에 오도록(at이 없으면 20px 옆에) */
export function paste(
  session: DiagramSession,
  clip: Clipboard,
  at: { x: number; y: number } | null,
) {
  const pts = [...clip.entities.map((e) => e.position), ...clip.memos.map((m) => m.position)];
  if (!pts.length || trialFull(session, clip.entities.length)) return;
  const minX = Math.min(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const offset = at
    ? { x: Math.round((at.x - minX) / 10) * 10, y: Math.round((at.y - minY) / 10) * 10 }
    : { x: 20, y: 20 };
  const out = run(() => pasteItems(session.doc, clip, offset));
  if (out)
    useUi
      .getState()
      .set({ selection: { ...out, relationIds: [], connectorIds: [] }, selectedColumn: null });
}

export interface Box {
  id: string;
  kind: 'entity' | 'memo';
  x: number;
  y: number;
  w: number;
  h: number;
}

export type AlignMode =
  'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom' | 'distributeX' | 'distributeY';

/** 정렬·분배 결과 위치 */
export function alignBoxes(boxes: Box[], mode: AlignMode): Moves {
  const moves: Moves = { entities: {}, memos: {} };
  const put = (b: Box, x: number, y: number) =>
    ((b.kind === 'entity' ? moves.entities : moves.memos)![b.id] = {
      x: Math.round(x),
      y: Math.round(y),
    });
  const left = Math.min(...boxes.map((b) => b.x));
  const right = Math.max(...boxes.map((b) => b.x + b.w));
  const top = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  if (mode === 'distributeX' || mode === 'distributeY') {
    const horiz = mode === 'distributeX';
    const sorted = [...boxes].sort((a, b) => (horiz ? a.x - b.x : a.y - b.y));
    const total = sorted.reduce((s, b) => s + (horiz ? b.w : b.h), 0);
    const gap = ((horiz ? right - left : bottom - top) - total) / Math.max(1, sorted.length - 1);
    let cur = horiz ? left : top;
    for (const b of sorted) {
      if (horiz) put(b, cur, b.y);
      else put(b, b.x, cur);
      cur += (horiz ? b.w : b.h) + gap;
    }
    return moves;
  }
  for (const b of boxes) {
    switch (mode) {
      case 'left':
        put(b, left, b.y);
        break;
      case 'right':
        put(b, right - b.w, b.y);
        break;
      case 'centerX':
        put(b, (left + right) / 2 - b.w / 2, b.y);
        break;
      case 'top':
        put(b, b.x, top);
        break;
      case 'bottom':
        put(b, b.x, bottom - b.h);
        break;
      case 'centerY':
        put(b, b.x, (top + bottom) / 2 - b.h / 2);
        break;
    }
  }
  return moves;
}

export function applyMoves(session: DiagramSession, moves: Moves) {
  run(() => moveItems(session.doc, moves));
}
