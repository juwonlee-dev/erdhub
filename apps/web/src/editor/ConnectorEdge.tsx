import {
  ARROW_STYLES,
  MAX_WAYPOINTS,
  updateConnector,
  type ArrowStyle,
  type ConnectorData,
  type Position as Pos,
} from '@erdhub/domain';
import {
  BaseEdge,
  EdgeLabelRenderer,
  useInternalNode,
  useReactFlow,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import {
  ArrowLeftRight,
  CornerDownRight,
  Minus,
  Palette,
  RotateCcw,
  Slash,
  SquareDashed,
  Trash2,
  Type,
} from 'lucide-react';
import { memo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { run } from './actions';
import { useSession } from './context';
import { useMeta } from './meta-context';
import { SHAPE_PALETTE } from './palette';
import { deleteSelection } from './selection-actions';
import { LIFELINE_HEAD, type Outline } from './shape-geom';
import { useUi } from './ui';

export interface EndInfo {
  outline: Outline;
  /** 시퀀스 메시지용: 생명선·활성 구간 */
  seq: 'lifeline' | 'activation' | null;
}
export type ConnectorFlowEdge = Edge<
  { connector: ConnectorData; from: EndInfo; to: EndInfo },
  'connector'
>;

type Pt = [number, number];
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function rectOf(n: ReturnType<typeof useInternalNode>): Rect | null {
  if (!n?.measured.width || !n.measured.height) return null;
  const { x, y } = n.internals.positionAbsolute;
  return { x, y, w: n.measured.width, h: n.measured.height };
}

const center = (r: Rect): Pt => [r.x + r.w / 2, r.y + r.h / 2];

/** 도형 중심에서 toward 방향으로 나간 선이 테두리와 만나는 점 */
function boundary(r: Rect, outline: Outline, toward: Pt): Pt {
  const [cx, cy] = center(r);
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const hw = r.w / 2;
  const hh = r.h / 2;
  let t: number;
  if (outline === 'ellipse') t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
  else if (outline === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return [cx + dx * t, cy + dy * t];
}

/** 직교 경로: 두 항목 상대 위치로 나가는 변을 정하고 가운데에서 꺾는다 */
function elbow(a: Rect, b: Rect): Pt[] {
  const [ax, ay] = center(a);
  const [bx, by] = center(b);
  const horizontal = b.x >= a.x + a.w + 20 || b.x + b.w <= a.x - 20;
  if (horizontal) {
    const right = bx > ax;
    const s: Pt = [right ? a.x + a.w : a.x, ay];
    const e: Pt = [right ? b.x : b.x + b.w, by];
    const mid = (s[0] + e[0]) / 2;
    return [s, [mid, s[1]], [mid, e[1]], e];
  }
  const down = by > ay;
  const s: Pt = [ax, down ? a.y + a.h : a.y];
  const e: Pt = [bx, down ? b.y : b.y + b.h];
  const mid = (s[1] + e[1]) / 2;
  return [s, [s[0], mid], [e[0], mid], e];
}

/** 꺾은 점을 지나는 직교 경로(점 사이를 가로 → 세로로) */
function orthogonal(pts: Pt[]): Pt[] {
  const out: Pt[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    const p = out[out.length - 1]!;
    const q = pts[i]!;
    if (p[0] !== q[0] && p[1] !== q[1]) out.push([q[0], p[1]]);
    out.push(q);
  }
  return out;
}

function route(c: ConnectorData, a: Rect, b: Rect, from: EndInfo, to: EndInfo): Pt[] {
  if (c.line === 'message') {
    const y = a.y + Math.max(LIFELINE_HEAD + 10, c.offset);
    const ax = from.seq === 'activation' ? a.x + a.w / 2 : a.x + a.w / 2;
    if (c.fromId === c.toId) {
      // 자기 자신에게 보내는 메시지: 오른쪽으로 나갔다 돌아온다
      const x = ax + (from.seq === 'activation' ? a.w / 2 : 0);
      return [
        [x, y],
        [x + 44, y],
        [x + 44, y + 26],
        [x, y + 26],
      ];
    }
    const bxC = b.x + b.w / 2;
    const right = bxC > ax;
    // 활성 구간이면 그 가장자리에서
    const sx = from.seq === 'activation' ? (right ? a.x + a.w : a.x) : ax;
    const ex = to.seq === 'activation' ? (right ? b.x : b.x + b.w) : bxC;
    return [
      [sx, y],
      [ex, y],
    ];
  }
  const wps: Pt[] = c.waypoints.map((p) => [p.x, p.y]);
  if (c.line === 'elbow') {
    if (!wps.length) return elbow(a, b);
    const s = boundary(a, from.outline, wps[0]!);
    const e = boundary(b, to.outline, wps[wps.length - 1]!);
    return orthogonal([s, ...wps, e]);
  }
  const s = boundary(a, from.outline, wps[0] ?? center(b));
  const e = boundary(b, to.outline, wps[wps.length - 1] ?? center(a));
  return [s, ...wps, e];
}

const toPath = (pts: Pt[]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ');

/** 경로 길이의 가운데 점 */
function midpoint(pts: Pt[]): Pt {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1]));
  let half = lens.reduce((s, l) => s + l, 0) / 2;
  for (let i = 0; i < lens.length; i++) {
    if (half <= lens[i]! || i === lens.length - 1) {
      const t = lens[i] ? Math.min(1, half / lens[i]!) : 0;
      const a = pts[i]!;
      const b = pts[i + 1]!;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    half -= lens[i]!;
  }
  return pts[0]!;
}

/** 화살촉(끝점 at, 들어오는 방향 from) */
function Arrow({ at, from, style, width }: { at: Pt; from: Pt; style: ArrowStyle; width: number }) {
  if (style === 'none') return null;
  const angle = (Math.atan2(at[1] - from[1], at[0] - from[0]) * 180) / Math.PI;
  const L = 10 + width * 1.5;
  const W = L * 0.45;
  let shape;
  switch (style) {
    case 'filled':
      shape = <path d={`M0,0 L${-L},${-W} L${-L},${W} Z`} className="arrow-fill" />;
      break;
    case 'open':
      shape = <path d={`M${-L},${-W} L0,0 L${-L},${W}`} className="arrow-line" />;
      break;
    case 'triangle':
      shape = <path d={`M0,0 L${-L},${-W} L${-L},${W} Z`} className="arrow-hollow" />;
      break;
    case 'diamond':
      shape = <path d={`M0,0 L${-L},${-W} L${-2 * L},0 L${-L},${W} Z`} className="arrow-hollow" />;
      break;
    case 'diamondFilled':
      shape = <path d={`M0,0 L${-L},${-W} L${-2 * L},0 L${-L},${W} Z`} className="arrow-fill" />;
      break;
    case 'x':
      shape = (
        <path d={`M${-W * 2},${-W} L0,${W} M${-W * 2},${W} L0,${-W}`} className="arrow-line" />
      );
      break;
  }
  return <g transform={`translate(${at[0]},${at[1]}) rotate(${angle})`}>{shape}</g>;
}

/** 화살표 방향 순환: 없음 → 끝 → 시작 → 양쪽 */
function nextDirection(c: ConnectorData): Pick<ConnectorData, 'start' | 'end'> {
  const arrow = c.end !== 'none' ? c.end : c.start !== 'none' ? c.start : 'filled';
  if (c.start === 'none' && c.end === 'none') return { start: 'none', end: arrow };
  if (c.start === 'none') return { start: arrow, end: 'none' };
  if (c.end === 'none') return { start: arrow, end: arrow };
  return { start: 'none', end: 'none' };
}

export const ConnectorEdge = memo(function ConnectorEdge({
  id,
  source,
  target,
  data,
  selected,
}: EdgeProps<ConnectorFlowEdge>) {
  const a = rectOf(useInternalNode(source));
  const b = rectOf(useInternalNode(target));
  const session = useSession();
  const rf = useReactFlow();
  const { readOnly } = useMeta();
  const single = useUi(
    (s) =>
      s.selection.connectorIds.length === 1 &&
      s.selection.entityIds.length + s.selection.memoIds.length === 0,
  );
  const editing = useUi((s) => s.editing?.kind === 'connector' && s.editing.connectorId === id);
  const set = useUi((s) => s.set);
  // 끄는 중인 꺾은 점·메시지 위치(놓을 때 저장)
  const [drag, setDrag] = useState<{ waypoints?: Pos[]; offset?: number } | null>(null);
  const [palette, setPalette] = useState(false);
  const latest = useRef<{ waypoints?: Pos[]; offset?: number } | null>(null);
  if (!a || !b || !data) return null;
  const c: ConnectorData = { ...data.connector, ...drag };
  const pts = route(c, a, b, data.from, data.to);
  const mid = midpoint(pts);
  const color = c.color || 'var(--connector)';
  const patch = (p: Parameters<typeof updateConnector>[2]) =>
    run(() => updateConnector(session.doc, id, p));
  const tools = selected && single && !readOnly && !editing;
  const flowAt = (e: { clientX: number; clientY: number }) =>
    rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });

  /** 꺾은 점·메시지 손잡이 끌기 */
  const startDrag = (e: ReactPointerEvent, move: (p: Pos) => typeof drag, commit: () => void) => {
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent) => setDrag(move(flowAt(ev)));
    const onUp = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      commit();
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
  };
  const snap5 = (v: number) => Math.round(v / 5) * 5;
  const track = (fn: (p: Pos) => typeof drag) => (p: Pos) => (latest.current = fn(p));
  const commitDrag = () => {
    if (latest.current) patch(latest.current);
    latest.current = null;
    setDrag(null);
  };

  const lastIdx = pts.length - 1;
  return (
    <>
      <g
        className={`connector${selected ? ' selected' : ''}${c.dashed ? ' dashed' : ''}`}
        style={{ color, strokeWidth: c.width }}
        data-testid={`connector-${id}`}
      >
        <BaseEdge id={id} path={toPath(pts)} interactionWidth={16} />
        <Arrow at={pts[lastIdx]!} from={pts[lastIdx - 1]!} style={c.end} width={c.width} />
        <Arrow at={pts[0]!} from={pts[1]!} style={c.start} width={c.width} />
      </g>
      <EdgeLabelRenderer>
        {(c.label || editing) && (
          <div
            className={`connector-label nopan${c.line === 'message' ? ' message' : ''}`}
            style={{
              transform: `translate(-50%, ${c.line === 'message' ? '-120%' : '-50%'}) translate(${mid[0]}px,${mid[1]}px)`,
            }}
            onDoubleClick={() =>
              !readOnly && set({ editing: { kind: 'connector', connectorId: id } })
            }
          >
            {editing ? (
              <input
                className="connector-input nodrag"
                defaultValue={c.label}
                autoFocus
                maxLength={200}
                aria-label="연결선 글자"
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') {
                    e.currentTarget.value = c.label;
                    e.currentTarget.blur();
                  }
                }}
                onBlur={(e) => {
                  if (e.target.value !== c.label) patch({ label: e.target.value });
                  set({ editing: null });
                }}
              />
            ) : (
              c.label
            )}
          </div>
        )}
        {tools && c.line !== 'message' && (
          <>
            {c.waypoints.map((p, i) => (
              <div
                key={`w${i}`}
                className="wp-handle nodrag nopan"
                title="끌어서 옮기기 · 더블클릭으로 지우기"
                style={{ transform: `translate(-50%,-50%) translate(${p.x}px,${p.y}px)` }}
                onPointerDown={(e) =>
                  startDrag(
                    e,
                    track((q) => ({
                      waypoints: c.waypoints.map((w, j) =>
                        j === i ? { x: snap5(q.x), y: snap5(q.y) } : w,
                      ),
                    })),
                    commitDrag,
                  )
                }
                onDoubleClick={() => patch({ waypoints: c.waypoints.filter((_, j) => j !== i) })}
              />
            ))}
            {c.waypoints.length < MAX_WAYPOINTS &&
              pointsForAdd(c, pts).map(({ at, index }) => (
                <button
                  key={`a${index}-${at[0]}`}
                  type="button"
                  className="wp-add nodrag nopan"
                  title="꺾는 점 추가"
                  aria-label="꺾는 점 추가"
                  style={{ transform: `translate(-50%,-50%) translate(${at[0]}px,${at[1]}px)` }}
                  onClick={() => {
                    const next = [...c.waypoints];
                    next.splice(index, 0, { x: Math.round(at[0]), y: Math.round(at[1]) });
                    patch({ waypoints: next });
                  }}
                >
                  +
                </button>
              ))}
          </>
        )}
        {tools && c.line === 'message' && (
          <div
            className="wp-handle msg nodrag nopan"
            title="위아래로 끌어 옮기기"
            style={{ transform: `translate(-50%,-50%) translate(${mid[0]}px,${mid[1]}px)` }}
            onPointerDown={(e) =>
              startDrag(
                e,
                track((q) => ({
                  offset: Math.max(LIFELINE_HEAD + 10, Math.round((q.y - a.y) / 10) * 10),
                })),
                commitDrag,
              )
            }
          />
        )}
        {tools && (
          <div
            className="connector-toolbar node-toolbar nodrag nopan"
            style={{ transform: `translate(-50%, -100%) translate(${mid[0]}px,${mid[1] - 22}px)` }}
          >
            <button
              type="button"
              title="화살표 방향"
              aria-label="화살표 방향"
              onClick={() => patch(nextDirection(c))}
            >
              <ArrowLeftRight size={14} />
            </button>
            {c.line !== 'message' && (
              <button
                type="button"
                title={c.line === 'elbow' ? '직선으로' : '꺾은선으로'}
                aria-label="선 모양"
                onClick={() => patch({ line: c.line === 'elbow' ? 'straight' : 'elbow' })}
              >
                {c.line === 'elbow' ? <Slash size={14} /> : <CornerDownRight size={14} />}
              </button>
            )}
            <button
              type="button"
              title="점선"
              aria-label="점선"
              aria-pressed={c.dashed}
              onClick={() => patch({ dashed: !c.dashed })}
            >
              <SquareDashed size={14} />
            </button>
            <button
              type="button"
              title="화살촉 모양"
              aria-label="화살촉 모양"
              onClick={() => {
                const list = ARROW_STYLES.filter((s) => s !== 'none');
                const cur = c.end !== 'none' ? c.end : c.start;
                const next = list[(list.indexOf(cur as (typeof list)[number]) + 1) % list.length]!;
                patch({
                  ...(c.end !== 'none' || c.start === 'none' ? { end: next } : {}),
                  ...(c.start !== 'none' ? { start: next } : {}),
                });
              }}
            >
              <ArrowGlyph style={c.end !== 'none' ? c.end : c.start} />
            </button>
            <button
              type="button"
              title={`선 굵기 ${c.width}`}
              aria-label="선 굵기"
              onClick={() => patch({ width: (c.width % 4) + 1 })}
            >
              <Minus size={14} strokeWidth={c.width + 1} />
            </button>
            <button
              type="button"
              title="글자"
              aria-label="연결선 글자"
              onClick={() => set({ editing: { kind: 'connector', connectorId: id } })}
            >
              <Type size={14} />
            </button>
            <button
              type="button"
              title="색"
              aria-label="선 색"
              aria-expanded={palette}
              onClick={() => setPalette((p) => !p)}
            >
              <Palette size={14} />
            </button>
            {c.waypoints.length > 0 && (
              <button
                type="button"
                title="경로 초기화"
                aria-label="경로 초기화"
                onClick={() => patch({ waypoints: [] })}
              >
                <RotateCcw size={14} />
              </button>
            )}
            <button
              type="button"
              title="삭제 (Delete)"
              aria-label="연결선 삭제"
              className="danger"
              onClick={() => deleteSelection(session)}
            >
              <Trash2 size={14} />
            </button>
            {palette && (
              <div className="swatch-grid below" role="listbox" aria-label="선 색">
                <button
                  type="button"
                  className="swatch auto"
                  title="기본"
                  onClick={() => patch({ color: '' })}
                >
                  A
                </button>
                {SHAPE_PALETTE.map((col) => (
                  <button
                    key={col}
                    type="button"
                    title={col}
                    className="swatch"
                    style={{ background: col }}
                    onClick={() => patch({ color: col })}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
});

/** 선분 가운데의 "+"(꺾는 점 추가). index는 waypoints에 넣을 자리 */
function pointsForAdd(c: ConnectorData, pts: Pt[]): { at: Pt; index: number }[] {
  if (c.line === 'elbow' && !c.waypoints.length) {
    // 자동 꺾은선: 가운데 선분의 1/3 지점에 하나(가운데는 글자 자리)
    const p = pts[1]!;
    const q = pts[2]!;
    return [{ at: [p[0] + (q[0] - p[0]) / 3, p[1] + (q[1] - p[1]) / 3], index: 0 }];
  }
  // 직선: 끝점·꺾은 점 사이마다. 꺾은선: 사용자 점 사이(끝점 포함)
  const anchors: Pt[] = [
    pts[0]!,
    ...c.waypoints.map((p) => [p.x, p.y] as Pt),
    pts[pts.length - 1]!,
  ];
  return anchors.slice(1).map((q, i) => {
    const p = anchors[i]!;
    // 가운데는 글자 자리라서 1/3 지점에
    return { at: [p[0] + (q[0] - p[0]) / 3, p[1] + (q[1] - p[1]) / 3] as Pt, index: i };
  });
}

function ArrowGlyph({ style }: { style: ArrowStyle }) {
  return (
    <svg width={16} height={14} viewBox="-16 -7 18 14" className="arrow-glyph">
      <line x1={-16} y1={0} x2={-2} y2={0} stroke="currentColor" strokeWidth={1.5} />
      <Arrow at={[1, 0]} from={[-10, 0]} style={style === 'none' ? 'filled' : style} width={0} />
    </svg>
  );
}

/** 도구 막대용 연결선 모양 미리보기 */
export function ConnectorGlyph({
  start = 'none',
  end,
  dashed = false,
  elbowed = false,
}: {
  start?: ArrowStyle;
  end: ArrowStyle;
  dashed?: boolean;
  elbowed?: boolean;
}) {
  const pts: Pt[] = elbowed
    ? [
        [2, 15],
        [12, 15],
        [12, 3],
        [24, 3],
      ]
    : [
        [2, 15],
        [24, 3],
      ];
  return (
    <svg width={26} height={18} viewBox="0 0 26 18" className="connector-glyph" overflow="visible">
      <path
        d={toPath(pts)}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeDasharray={dashed ? '3 2' : undefined}
      />
      <g className="connector">
        <Arrow at={pts[pts.length - 1]!} from={pts[pts.length - 2]!} style={end} width={-3} />
        <Arrow at={pts[0]!} from={pts[1]!} style={start} width={-3} />
      </g>
    </svg>
  );
}
