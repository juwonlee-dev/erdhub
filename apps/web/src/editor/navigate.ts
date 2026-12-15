import { createEntity, type ViewMode } from '@erdhub/domain';
import type { ReactFlowInstance } from '@xyflow/react';
import { run } from './actions';
import type { DiagramSession } from './session';
import { trialFull } from './trial';
import { EMPTY_SELECTION, useUi } from './ui';

/** 엔티티를 골라 화면 가운데로 옮기고 잠깐 깜빡여 어디 있는지 알린다(컬럼을 주면 그 컬럼까지 고른다) */
export function jumpToEntity(rf: ReactFlowInstance, id: string, columnId?: string): void {
  useUi.getState().set({
    selection: { ...EMPTY_SELECTION, entityIds: [id] },
    selectedColumn: columnId ? { entityId: id, columnId } : null,
  });
  const n = rf.getNode(id);
  if (!n) return;
  const w = n.measured?.width ?? 200;
  const h = n.measured?.height ?? 100;
  void rf
    .setCenter(n.position.x + w / 2, n.position.y + h / 2, {
      zoom: Math.max(rf.getZoom(), 0.8),
      duration: 300,
    })
    .then(() => {
      const el = document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
      if (!el) return;
      el.classList.remove('flash');
      void (el as HTMLElement).offsetWidth; // 연달아 골라도 다시 깜빡이게
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1600);
    });
}

/** 엔티티를 만들고 바로 이름을 입력하게 한다 */
export function addEntityAt(
  session: DiagramSession,
  at: { x: number; y: number },
  viewMode: ViewMode,
): void {
  if (trialFull(session, 1)) return;
  const position = { x: Math.ceil(at.x / 10) * 10, y: Math.ceil(at.y / 10) * 10 };
  const id = run(() => createEntity(session.doc, { position }));
  if (!id) return;
  useUi.getState().set({
    tool: { kind: 'select' },
    selection: { ...EMPTY_SELECTION, entityIds: [id] },
    editing: { kind: 'title', entityId: id, field: viewMode === 'P' ? 'pName' : 'name' },
  });
}
