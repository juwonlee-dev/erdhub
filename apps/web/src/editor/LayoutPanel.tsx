import { moveItems, shapeSpec } from '@erdhub/domain';
import { useReactFlow } from '@xyflow/react';
import { useState } from 'react';
import { useSession, useSnapshot } from './context';
import { useReadOnly } from './diagram-context';
import { computeLayout, groupUnits, LAYOUTS, type Item, type LayoutKey } from './layout';
import { SidePanel } from './SidePanel';
import { withBusy } from './busy';
import { useUi } from './ui';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

/**
 * 캔버스는 화면에 보이는 노드만 그리고, 많이 축소하면 엔티티를 큰 제목만으로 줄여 그린다.
 * 정렬 전에 잠시 전부 실제 크기로 그려 크기를 잰다
 */
async function measureAll() {
  const { set } = useUi.getState();
  set({ exporting: true });
  try {
    for (let i = 0; i < 4; i++) await nextFrame();
  } finally {
    set({ exporting: false });
  }
}

export function LayoutPanel() {
  const session = useSession();
  const { relations, connectors, entities: entityMap, memos: memoMap } = useSnapshot();
  const readOnly = useReadOnly() !== null;
  const selection = useUi((s) => s.selection);
  const toast = useUi((s) => s.toast);
  const rf = useReactFlow();
  const [busy, setBusy] = useState(false);
  const picked = new Set([...selection.entityIds, ...selection.memoIds]);
  const onlySelected = picked.size >= 2;
  // 정렬한 뒤 항목을 옮기면 표시가 사라지고, 되돌리면 그때의 정렬로 돌아간다
  const layouts = useUi((s) => s.layouts);
  const current = layouts.find(({ at }) =>
    Object.entries(at).every(([id, q]) => {
      const now = (entityMap.get(id) ?? memoMap.get(id))?.position;
      return now?.x === q.x && now.y === q.y;
    }),
  )?.key;

  const apply = async (key: LayoutKey) => {
    setBusy(true);
    try {
      await withBusy('자동 정렬하는 중…', async () => {
        await measureAll();
        // 실제 크기(컬럼 수·이름 길이·보기 모드가 반영된 크기)
        const items: Item[] = rf
          .getNodes()
          .filter((n) => entityMap.has(n.id) || memoMap.has(n.id))
          .map((n) => {
            const shape = memoMap.get(n.id)?.shape;
            const kind =
              shape === 'lifeline' || shape === 'activation'
                ? shape
                : shape && shapeSpec(shape).frame
                  ? 'frame'
                  : null;
            return {
              id: n.id,
              x: n.position.x,
              y: n.position.y,
              w: n.measured?.width ?? n.width ?? 240,
              h: n.measured?.height ?? n.height ?? 120,
              ...(kind ? { kind } : {}),
            };
          });
        const lines = [...connectors.values()].map((c) => ({ from: c.fromId, to: c.toId }));
        const inSequence = (id: string) =>
          ['lifeline', 'activation'].includes(memoMap.get(id)?.shape ?? '');
        const units = groupUnits(
          items,
          lines.filter((l) => inSequence(l.from) && inSequence(l.to)),
          onlySelected ? picked : undefined,
        ).map((members) => {
          const x = Math.min(...members.map((m) => m.x));
          const y = Math.min(...members.map((m) => m.y));
          return {
            id: members[0]!.id,
            members,
            x,
            y,
            w: Math.max(...members.map((m) => m.x + m.w)) - x,
            h: Math.max(...members.map((m) => m.y + m.h)) - y,
          };
        });
        if (units.length < 2) {
          toast(
            '정렬할 항목이 두 개 이상 있어야 합니다. 프레임 안의 항목은 프레임과 한 덩어리로 봅니다.',
          );
          return;
        }
        const unitOf = new Map(units.flatMap((u) => u.members.map((m) => [m.id, u.id])));
        const links = [...relations.map((r) => ({ from: r.parentId, to: r.childId })), ...lines]
          .map((l) => ({ from: unitOf.get(l.from) ?? '', to: unitOf.get(l.to) ?? '' }))
          .filter((l) => l.from && l.to && l.from !== l.to);
        const p = await computeLayout(key, units, links);
        // 선택한 것만 정렬할 때는 원래 자리(왼쪽 위)에서 시작
        const dx = onlySelected ? Math.min(...units.map((u) => u.x)) - 100 : 0;
        const dy = onlySelected ? Math.min(...units.map((u) => u.y)) - 100 : 0;
        const entities: Record<string, { x: number; y: number }> = {};
        const memos: Record<string, { x: number; y: number }> = {};
        for (const u of units) {
          const q = p[u.id]!;
          for (const m of u.members) {
            (entityMap.has(m.id) ? entities : memos)[m.id] = {
              x: q.x + dx + m.x - u.x,
              y: q.y + dy + m.y - u.y,
            };
          }
        }
        moveItems(session.doc, { entities, memos });
        const done = { key, at: { ...entities, ...memos } };
        useUi.getState().set({ layouts: [done, ...layouts.filter((l) => l.key !== key)] });
        setTimeout(() => void rf.fitView({ padding: '7%', duration: 300, maxZoom: 1 }), 50);
        toast('자동 정렬했습니다. Ctrl+Z로 되돌릴 수 있습니다.');
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SidePanel title="자동 정렬">
      {readOnly ? (
        <p className="insp-empty">보기 전용이라 정렬할 수 없습니다.</p>
      ) : (
        <>
          <p className="hint">
            {onlySelected
              ? `선택한 ${picked.size}개만 정렬합니다.`
              : '전체를 정렬합니다. 두 개 이상 선택하면 선택한 것만 정렬합니다.'}
          </p>
          <div className="layout-grid">
            {LAYOUTS.map((l) => (
              <button
                key={l.key}
                type="button"
                className="layout-tile"
                aria-pressed={current === l.key}
                disabled={busy}
                onClick={() => void apply(l.key)}
              >
                <span className="strong">
                  {l.label}
                  {l.key === 'layered' && <span className="badge plain">권장</span>}
                </span>
                <span className="muted">{l.desc}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </SidePanel>
  );
}
