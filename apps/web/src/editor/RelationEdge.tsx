import type { Cardinality, RelationData } from '@erdhub/domain';
import { BaseEdge, useInternalNode, type Edge, type EdgeProps } from '@xyflow/react';
import { memo } from 'react';

export type RelationFlowEdge = Edge<{ relation: RelationData; lane: number }, 'relation'>;

type Side = 'left' | 'right' | 'top' | 'bottom';
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Pt = [number, number];

/** 엔티티 밖으로 처음 꺾기 전까지의 거리(카디널리티 기호 자리) */
const STUB = 28;
/** 같은 두 엔티티 사이 관계선 간격 */
const LANE = 12;

/** 밖을 향하는 방향(라디안 각도, SVG 회전용) */
const ANGLE: Record<Side, number> = { right: 0, bottom: 90, left: 180, top: -90 };

function anchor(r: Rect, side: Side, shift: number): Pt {
  switch (side) {
    case 'left':
      return [r.x, r.y + r.h / 2 + shift];
    case 'right':
      return [r.x + r.w, r.y + r.h / 2 + shift];
    case 'top':
      return [r.x + r.w / 2 + shift, r.y];
    case 'bottom':
      return [r.x + r.w / 2 + shift, r.y + r.h];
  }
}

const clampShift = (r: Rect, side: Side, shift: number) => {
  const half = (side === 'left' || side === 'right' ? r.h : r.w) / 2 - 8;
  return Math.max(-half, Math.min(half, shift));
};

/**
 * 직교 경로: 두 엔티티의 상대 위치로 나가는 변을 고르고 중간에서 한 번 꺾는다.
 * (A* 장애물 회피는 계획대로 M6 이후 개선)
 */
function route(p: Rect, c: Rect, lane: number): { points: Pt[]; ps: Side; cs: Side } {
  const shift = lane * LANE;
  if (p === c || (p.x === c.x && p.y === c.y && p.w === c.w)) {
    // 자기참조: 오른쪽에서 나가 위로 돌아 들어온다
    const s = anchor(p, 'right', clampShift(p, 'right', -p.h / 2 + 14 + shift));
    const e: Pt = [p.x + p.w - 24 - shift, p.y];
    const out = p.x + p.w + STUB + shift;
    const up = p.y - STUB - shift;
    return { points: [s, [out, s[1]], [out, up], [e[0], up], e], ps: 'right', cs: 'top' };
  }
  let ps: Side, cs: Side;
  if (c.x >= p.x + p.w + STUB * 2) [ps, cs] = ['right', 'left'];
  else if (c.x + c.w <= p.x - STUB * 2) [ps, cs] = ['left', 'right'];
  else if (c.y >= p.y + p.h + STUB * 2) [ps, cs] = ['bottom', 'top'];
  else if (c.y + c.h <= p.y - STUB * 2) [ps, cs] = ['top', 'bottom'];
  else [ps, cs] = ['right', 'right'];

  const s = anchor(p, ps, clampShift(p, ps, shift));
  const e = anchor(c, cs, clampShift(c, cs, shift));
  if (ps === 'right' && cs === 'right') {
    const out = Math.max(s[0], e[0]) + STUB + Math.abs(shift);
    return { points: [s, [out, s[1]], [out, e[1]], e], ps, cs };
  }
  if (ps === 'left' || ps === 'right') {
    const mid = (s[0] + e[0]) / 2 + shift;
    return { points: [s, [mid, s[1]], [mid, e[1]], e], ps, cs };
  }
  const mid = (s[1] + e[1]) / 2 + shift;
  return { points: [s, [s[0], mid], [e[0], mid], e], ps, cs };
}

const toPath = (pts: Pt[]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ');

/** 기호 모양. x축은 엔티티 변(0)에서 바깥쪽으로 */
function marks(card: Cardinality | 'PARENT'): {
  foot: boolean;
  bars: number[];
  circle: number | null;
} {
  switch (card) {
    case 'ZERO_OR_ONE_OR_MANY':
      return { foot: true, bars: [16], circle: 24 };
    case 'ZERO_OR_MANY':
      return { foot: true, bars: [], circle: 18 };
    case 'ZERO_OR_ONE':
      return { foot: false, bars: [10], circle: 19 };
    case 'ONE_OR_MANY':
      return { foot: true, bars: [16], circle: null };
    case 'ONLY_ONE':
      return { foot: false, bars: [10, 15], circle: null };
    case 'MANY':
      return { foot: true, bars: [], circle: null };
    case 'ONE':
    case 'PARENT':
      return { foot: false, bars: [10], circle: null };
  }
}

export function SymbolMarks({ card }: { card: Cardinality | 'PARENT' }) {
  const m = marks(card);
  return (
    <>
      {m.foot && <path d="M0,-7 L12,0 L0,7" fill="none" />}
      {m.bars.map((x) => (
        <path key={x} d={`M${x},-7 L${x},7`} />
      ))}
      {m.circle !== null && <circle cx={m.circle} cy={0} r={4.5} />}
    </>
  );
}

function Symbol({ at, side, card }: { at: Pt; side: Side; card: Cardinality | 'PARENT' }) {
  return (
    <g transform={`translate(${at[0]},${at[1]}) rotate(${ANGLE[side]})`} className="rel-symbol">
      <SymbolMarks card={card} />
    </g>
  );
}

function rectOf(n: ReturnType<typeof useInternalNode>): Rect | null {
  if (!n?.measured.width || !n.measured.height) return null;
  const { x, y } = n.internals.positionAbsolute;
  return { x, y, w: n.measured.width, h: n.measured.height };
}

export const RelationEdge = memo(function RelationEdge({
  id,
  source,
  target,
  data,
  selected,
}: EdgeProps<RelationFlowEdge>) {
  const p = rectOf(useInternalNode(source));
  const c = rectOf(useInternalNode(target));
  if (!p || !c || !data) return null;
  const { relation, lane } = data;
  const r = route(p, source === target ? p : c, lane);
  const pts = r.points;
  return (
    <g
      className={`rel${relation.identifying ? ' identifying' : ''}${selected ? ' selected' : ''}`}
      data-testid={`relation-${id}`}
    >
      <BaseEdge id={id} path={toPath(pts)} interactionWidth={14} />
      <Symbol at={pts[0]!} side={r.ps} card="PARENT" />
      <Symbol at={pts[pts.length - 1]!} side={r.cs} card={relation.cardinality} />
    </g>
  );
});
