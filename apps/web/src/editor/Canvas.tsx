import {
  CONNECTOR_PRESETS,
  createConnector,
  createMemo,
  createRelation,
  shapeSpec,
  type ConnectorData,
  type ShapeType,
  moveColumn,
  updateMeta,
  type Cardinality,
  type EntityData,
  type MemoData,
  type RelationData,
} from '@erdhub/domain';
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ViewportPortal,
  getViewportForBounds,
  useReactFlow,
  type EdgeChangeset,
  type NodeChangeset,
  type NodeMouseHandler,
  type OnNodeDrag,
} from '@xyflow/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { useAuth } from '../auth-context';
import { run } from './actions';
import { usePeers, useSession, useSnapshot } from './context';
import { useReadOnly } from './diagram-context';
import { PeerContext, peerMarks } from './peer-context';
import { RemoteCursors } from './RemoteCursors';
import { EntityNode, type EntityFlowNode, type FkInfo } from './EntityNode';
import { ConnectorEdge, type ConnectorFlowEdge, type EndInfo } from './ConnectorEdge';
import { MemoNode, type MemoFlowNode } from './MemoNode';
import { outlineOf } from './shape-geom';
import { ShapeNode, type ShapeFlowNode } from './ShapeNode';
import { MetaContext, visibleFields, type MetaValue } from './meta-context';
import { guessEntitySize } from './image-export';
import { addEntityAt } from './navigate';
import { minimapColor } from './palette';
import { RelationEdge, type RelationFlowEdge } from './RelationEdge';
import {
  applyMoves,
  copySelection,
  deleteSelection,
  parseClipboard,
  paste,
} from './selection-actions';
import { CARDINALITY_KEYS } from './cardinality';
import { Follow } from './Follow';
import { IdentifyingChooser } from './tools';
import { EMPTY_SELECTION, useUi, type Selection } from './ui';
import { ZoomControls } from './ZoomControls';

type FlowNode = EntityFlowNode | MemoFlowNode | ShapeFlowNode;
type FlowEdge = RelationFlowEdge | ConnectorFlowEdge;

const nodeTypes = { entity: EntityNode, memo: MemoNode, shape: ShapeNode };
const edgeTypes = { relation: RelationEdge, connector: ConnectorEdge };

/** 만든 뒤 바로 글자를 입력하지 않는 도형 */
const NO_TEXT_ON_CREATE = new Set<ShapeType>([
  'activation',
  'umlInitial',
  'umlFinal',
  'bracket',
  'brace',
]);

/** 활성 구간은 가까운(±40px) 생명선 가운데에 붙인다 */
function snapActivation(
  pos: { x: number; y: number },
  w: number,
  memos: Map<string, MemoData>,
): { x: number; y: number } {
  let best: { x: number; y: number } | null = null;
  let dist = 40;
  for (const l of memos.values()) {
    if (l.shape !== 'lifeline') continue;
    const cx = l.position.x + l.width / 2;
    const d = Math.abs(pos.x + w / 2 - cx);
    if (d <= dist) {
      dist = d;
      best = { x: Math.round(cx - w / 2), y: Math.max(pos.y, l.position.y + 44) };
    }
  }
  return best ?? pos;
}
const SNAP: [number, number] = [10, 10];

const NO_FK: Record<string, FkInfo> = {};

const sameFk = (a: Record<string, FkInfo>, b: Record<string, FkInfo>) => {
  const ka = Object.keys(a);
  return (
    ka.length === Object.keys(b).length &&
    ka.every(
      (k) => b[k]?.relationId === a[k]!.relationId && b[k]?.identifying === a[k]!.identifying,
    )
  );
};

/** 문서 내용으로 노드를 만든다. 바뀌지 않은 노드는 이전 객체를 그대로 써서 다시 그리지 않는다 */
function buildNodes(
  prev: FlowNode[],
  entities: Map<string, EntityData>,
  memos: Map<string, MemoData>,
  fkByEntity: Map<string, Record<string, FkInfo>>,
  selection: Selection,
  remoteDrag: Map<string, { x: number; y: number }>,
): FlowNode[] {
  const selE = new Set(selection.entityIds);
  const selM = new Set(selection.memoIds);
  const prevById = new Map(prev.map((n) => [n.id, n]));
  const out: FlowNode[] = [];
  for (const e of entities.values()) {
    const p = prevById.get(e.id) as EntityFlowNode | undefined;
    const fresh = fkByEntity.get(e.id) ?? NO_FK;
    const fk = p && sameFk(p.data.fk, fresh) ? p.data.fk : fresh;
    const selected = selE.has(e.id);
    // 내가 끄는 중이면 그 위치, 다른 사람이 끄는 중이면 그 사람의 임시 위치
    const position = p?.dragging ? p.position : (remoteDrag.get(e.id) ?? e.position);
    if (
      p &&
      p.data.entity === e &&
      p.data.fk === fk &&
      !!p.selected === selected &&
      p.position === position
    ) {
      out.push(p);
      continue;
    }
    out.push({ ...p, id: e.id, type: 'entity', position, data: { entity: e, fk }, selected });
  }
  for (const m of memos.values()) {
    const p = prevById.get(m.id) as MemoFlowNode | ShapeFlowNode | undefined;
    const type = m.shape === 'memo' ? 'memo' : 'shape';
    const selected = selM.has(m.id);
    const remote = remoteDrag.get(m.id);
    if (
      p &&
      p.data.memo === m &&
      p.type === type &&
      !!p.selected === selected &&
      !p.dragging &&
      !p.resizing &&
      !remote &&
      p.position === m.position
    ) {
      out.push(p);
      continue;
    }
    const live = p?.dragging || p?.resizing;
    out.push({
      ...p,
      id: m.id,
      type,
      position: live ? p!.position : (remote ?? m.position),
      width: (live && p!.width) || m.width,
      height: (live && p!.height) || m.height,
      data: { memo: m },
      selected,
      // 프레임류는 항상 맨 뒤
      zIndex: shapeSpec(m.shape).frame ? -2 : -1,
    } as MemoFlowNode | ShapeFlowNode);
  }
  return out;
}

/** 미니맵 노드 색. 함수가 매번 새로 만들어지면 미니맵이 모든 노드를 다시 그리므로 밖에 둔다 */
/** 엔티티 id와 관계로 이어진 엔티티·관계선만 또렷하게 하는 CSS(이어진 것이 없으면 빈 문자열) */
function focusCss(id: string, relations: RelationData[]): string {
  const nodes = new Set([id]);
  const edges: string[] = [];
  for (const r of relations) {
    if (r.parentId !== id && r.childId !== id) continue;
    nodes.add(r.parentId);
    nodes.add(r.childId);
    edges.push(r.id);
  }
  if (!edges.length) return '';
  const attr = (v: string) => `[data-id="${CSS.escape(v)}"]`;
  const not = (ids: Iterable<string>) => [...ids].map((v) => `:not(${attr(v)})`).join('');
  return (
    `.react-flow__node${not(nodes)}{opacity:.3}` +
    `.react-flow__edge${not(edges)}{opacity:.15}` +
    edges
      .map((e) => `.react-flow__edge${attr(e)} .react-flow__edge-path{stroke:var(--accent)}`)
      .join('')
  );
}

/** 강조를 즉시 해제할 때 쓰는 스타일(다음 강조 때는 다시 서서히) */
const NO_FADE = '.react-flow__node,.react-flow__edge{transition:none}';

/** 그리기 전이라 크기를 어림해 화면(창 크기)에 맞춘 배율·위치를 구한다 */
function guessFitViewport(entities: Map<string, EntityData>, memos: Map<string, MemoData>) {
  const boxes = [
    ...[...entities.values()].map((e) => ({ ...e.position, ...guessEntitySize(e.columns.length) })),
    ...[...memos.values()].map((m) => ({ ...m.position, width: m.width, height: m.height })),
  ];
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const bounds = {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
  return getViewportForBounds(bounds, window.innerWidth, window.innerHeight, 0.1, 1, 0.15);
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

const snap10 = (v: number) => Math.round(v / 10) * 10;

/**
 * 늘 같은 함수(호출하면 최신 fn을 부른다). React Flow는 노드 이벤트 핸들러가 바뀌면 모든 노드를
 * 다시 그리는데, 캔버스는 드래그 중 매 프레임 다시 그려지므로 핸들러를 고정한다
 */
function useStable<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

export function Canvas() {
  const session = useSession();
  const snap = useSnapshot();
  const rf = useReactFlow<FlowNode, FlowEdge>();
  const { me } = useAuth();
  const ui = useUi();
  const { tool, selection, relationParent, connectorFrom, showGrid, showMinimap } = ui;
  const [spaceHand, setSpaceHand] = useState(false);
  // 처음 열 때 내용이 있으면 화면에 맞춘다(빈 ERD에서 첫 엔티티를 만들 때 화면이 움직이지 않게)
  const [initialFit] = useState(() => snap.entities.size + snap.memos.size > 0);
  // 처음부터 맞춘 배율로 그린다. 100%로 먼저 그리면 큰 ERD에서 모든 엔티티를 실제 크기로
  // 그렸다가(아직 크기를 모르는 노드는 화면 밖이어도 그린다) 다시 그리느라 몇 초씩 멈춘다
  const [initialViewport] = useState(() =>
    initialFit ? guessFitViewport(snap.entities, snap.memos) : undefined,
  );
  /** 캔버스 위 마우스의 화면 좌표(문서 좌표는 쓸 때 바꾼다) */
  const mouse = useRef<{ clientX: number; clientY: number } | null>(null);
  const readOnly = useReadOnly() !== null;
  const peers = usePeers();
  // 다른 사람이 화면을 옮기거나 끌 때마다(초당 수십 번) 모든 노드가 다시 그려지지 않게,
  // 표시에 쓰는 선택·편집이 바뀔 때만 새로 만든다
  const marksKey = JSON.stringify(peers.map((p) => [p.user, p.selection, p.editing]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const marks = useMemo(() => peerMarks(peers), [marksKey]);
  const remoteDrag = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    for (const p of peers) for (const [id, pos] of Object.entries(p.drag ?? {})) m.set(id, pos);
    return m;
  }, [peers]);
  const [preview, setPreview] = useState<{ x: number; y: number } | null>(null);

  // ───────── 엔티티 노드가 공통으로 쓰는 값 ─────────
  const metaValue = useMemo<MetaValue>(
    () => ({
      meta: snap.meta,
      domains: snap.domains,
      domainById: new Map(snap.domains.map((d) => [d.id, d])),
      fields: visibleFields(snap.meta),
      readOnly,
    }),
    [snap.meta, snap.domains, readOnly],
  );

  // 자식 엔티티별 FK 컬럼 정보
  const fkByEntity = useMemo(() => {
    const out = new Map<string, Record<string, FkInfo>>();
    for (const r of snap.relations) {
      const m = out.get(r.childId) ?? {};
      for (const map of r.mappings)
        m[map.childColumnId] = { relationId: r.id, identifying: r.identifying };
      out.set(r.childId, m);
    }
    return out;
  }, [snap.relations]);

  // ───────── 노드 상태(드래그 중 위치·측정 크기는 React Flow가 바꾼다) ─────────
  // 문서·선택이 바뀌면 렌더 중에 노드 목록을 맞춘다(React 권장 "이전 값과 비교해 상태 조정" 방식)
  const [nodes, setNodes] = useState<FlowNode[]>([]);
  const [synced, setSynced] = useState<unknown[]>([]);
  const inputs = [snap.entities, snap.memos, fkByEntity, selection, remoteDrag];
  if (inputs.some((v, i) => v !== synced[i])) {
    setSynced(inputs);
    setNodes((prev) =>
      buildNodes(prev, snap.entities, snap.memos, fkByEntity, selection, remoteDrag),
    );
  }

  // ───────── 내 상태를 다른 접속자에게 알린다(awareness) ─────────
  const editing = ui.editing;
  useEffect(() => session.setPresence('selection', selection), [session, selection]);
  useEffect(() => session.setPresence('editing', editing), [session, editing]);
  const lastSent = useRef<Record<string, number>>({});
  /** 커서·드래그는 약 50ms 간격으로 묶어 보낸다 */
  const throttled = (key: 'cursor' | 'drag' | 'view', fn: () => void) => {
    const now = performance.now();
    if (now - (lastSent.current[key] ?? 0) < 50) return;
    lastSent.current[key] = now;
    fn();
  };

  const publishView = (vp: { x: number; y: number; zoom: number }) => {
    const el = document.querySelector('.react-flow');
    const w = el?.clientWidth ?? 0;
    const h = el?.clientHeight ?? 0;
    session.setPresence('view', {
      // 정수로 자르면 확대한 화면에서 따라가는 쪽이 계단처럼 움직인다
      x: Math.round(((w / 2 - vp.x) / vp.zoom) * 10) / 10,
      y: Math.round(((h / 2 - vp.y) / vp.zoom) * 10) / 10,
      zoom: vp.zoom,
    });
  };

  // 같은 두 엔티티 사이 관계가 여러 개면 간격을 두고 그린다
  const relationEdges = useMemo<RelationFlowEdge[]>(() => {
    const sel = new Set(selection.relationIds);
    const count = new Map<string, number>();
    return snap.relations.map((r) => {
      const pair = [r.parentId, r.childId].sort().join(':');
      const i = count.get(pair) ?? 0;
      count.set(pair, i + 1);
      const lane = i === 0 ? 0 : i % 2 ? Math.ceil(i / 2) : -Math.ceil(i / 2);
      return {
        id: r.id,
        source: r.parentId,
        target: r.childId,
        type: 'relation',
        data: { relation: r, lane },
        selected: sel.has(r.id),
        zIndex: sel.has(r.id) ? 1 : 0,
      };
    });
  }, [snap.relations, selection.relationIds]);

  // 연결선: 양 끝 모양(테두리에서 시작·끝)
  const connectorEdges = useMemo<ConnectorFlowEdge[]>(() => {
    const sel = new Set(selection.connectorIds);
    const end = (id: string): EndInfo => {
      const m = snap.memos.get(id);
      if (!m) return { outline: 'rect', seq: null };
      const seq = m.shape === 'lifeline' || m.shape === 'activation' ? m.shape : null;
      return { outline: outlineOf(m.shape), seq };
    };
    return [...snap.connectors.values()].map((c: ConnectorData) => ({
      id: c.id,
      source: c.fromId,
      target: c.toId,
      type: 'connector',
      data: { connector: c, from: end(c.fromId), to: end(c.toId) },
      selected: sel.has(c.id),
      zIndex: sel.has(c.id) ? 2 : 1,
    }));
  }, [snap.connectors, snap.memos, selection.connectorIds]);
  const edges = useMemo<FlowEdge[]>(
    () => [...relationEdges, ...connectorEdges],
    [relationEdges, connectorEdges],
  );

  // ───────── 선택 동기화 ─────────
  const onNodesChange = (changes: NodeChangeset<FlowNode>) => {
    const selects = changes.getByType('select');
    if (selects.length) {
      const cur = useUi.getState().selection;
      const e = new Set(cur.entityIds);
      const m = new Set(cur.memoIds);
      for (const c of selects) {
        const set = snap.entities.has(c.id) ? e : m;
        if (c.selected) set.add(c.id);
        else set.delete(c.id);
      }
      const next: Selection = { ...cur, entityIds: [...e], memoIds: [...m] };
      const colEntity = useUi.getState().selectedColumn?.entityId;
      useUi.getState().set({
        selection: next,
        ...(colEntity && !e.has(colEntity) ? { selectedColumn: null } : {}),
      });
    }
    setNodes((ns) => changes.applyTo(ns));
  };

  const onEdgesChange = (changes: EdgeChangeset<FlowEdge>) => {
    const selects = changes.getByType('select');
    if (!selects.length) return;
    const cur = useUi.getState().selection;
    const r = new Set(cur.relationIds);
    const k = new Set(cur.connectorIds);
    for (const c of selects) {
      const set = snap.connectors.has(c.id) ? k : r;
      if (c.selected) set.add(c.id);
      else set.delete(c.id);
    }
    useUi.getState().set({ selection: { ...cur, relationIds: [...r], connectorIds: [...k] } });
  };

  // ───────── 프레임·생명선을 끌면 안에 든 항목(활성 구간)도 함께 ─────────
  const companions = useRef<Map<string, { x: number; y: number; owner: string }>>(new Map());
  const dragStart = useRef<Map<string, { x: number; y: number }>>(new Map());
  // ───────── 가리킨 엔티티와 연결된 것만 또렷하게(나머지는 흐리게) ─────────
  // 노드를 다시 그리지 않게 상태 대신 <style> 내용만 바꾼다
  const focusStyle = useRef<HTMLStyleElement>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** 지금 강조한 엔티티 */
  const focused = useRef<string | null>(null);
  /**
   * 켜고 끄기를 모두 잠깐 미룬다. 겹친 선·노드 위를 지나거나 확대·축소로 화면이 움직이면
   * 마우스가 엔티티에서 잠깐 벗어났다 돌아오는데, 그때마다 껐다 켜면 깜빡인다.
   * instant: 끌기·이동을 시작할 때는 서서히 되돌리지 않는다. 수백 개 노드·선이 한꺼번에
   * 전환 효과를 시작하면(요소마다 transition 이벤트) 그 순간 멈칫한다
   */
  const showFocus = (id: string | null, instant = false) => {
    clearTimeout(focusTimer.current);
    const el = focusStyle.current;
    if (!el) return;
    if (!id) {
      if (!focused.current) return;
      const clear = () => {
        focused.current = null;
        // 내용을 바꾸면(빈 값으로 다시 써도) 문서 전체 스타일을 다시 계산하므로 흐리게 한 것이 있을 때만
        if (el.textContent && el.textContent !== NO_FADE) el.textContent = instant ? NO_FADE : '';
      };
      if (instant) clear();
      else focusTimer.current = setTimeout(clear, 300);
      return;
    }
    // 이미 강조한 엔티티로 돌아왔으면 그대로 둔다(끄려던 것도 취소)
    if (id === focused.current) return;
    // 마우스가 지나가기만 할 때 깜빡이지 않게 0.5초 넘게 머물렀을 때만
    focusTimer.current = setTimeout(() => {
      focused.current = id;
      el.textContent = focusCss(id, snap.relations);
    }, 500);
  };

  const onNodeMouseEnter: NodeMouseHandler<FlowNode> = useStable(
    (e, n) => void (n.type === 'entity' && !e.buttons && showFocus(n.id)),
  );
  const onNodeMouseLeave = useStable(() => showFocus(null));

  const onNodeDragStart: OnNodeDrag<FlowNode> = (_e, _node, dragged) => {
    showFocus(null, true);
    const ids = new Set(dragged.map((n) => n.id));
    const out = new Map<string, { x: number; y: number; owner: string }>();
    dragStart.current = new Map(dragged.map((n) => [n.id, { ...n.position }]));
    for (const n of dragged) {
      const m = snap.memos.get(n.id);
      if (!m) continue;
      const frame = shapeSpec(m.shape).frame;
      if (!frame && m.shape !== 'lifeline') continue;
      const r = { x: m.position.x, y: m.position.y, w: m.width, h: m.height };
      for (const o of rf.getNodes()) {
        if (ids.has(o.id) || out.has(o.id) || !o.measured?.width) continue;
        const ow = o.measured.width;
        const oh = o.measured.height ?? 0;
        const om = snap.memos.get(o.id);
        const inside = frame
          ? o.position.x >= r.x &&
            o.position.y >= r.y &&
            o.position.x + ow <= r.x + r.w &&
            o.position.y + oh <= r.y + r.h &&
            !(om && shapeSpec(om.shape).frame && om.width * om.height >= m.width * m.height)
          : om?.shape === 'activation' &&
            Math.abs(o.position.x + ow / 2 - (r.x + r.w / 2)) < 2 &&
            o.position.y >= r.y &&
            o.position.y <= r.y + r.h;
        if (inside) out.set(o.id, { ...o.position, owner: n.id });
      }
    }
    companions.current = out;
  };
  const companionMoves = (dragged: FlowNode[]) => {
    const byId = new Map(dragged.map((n) => [n.id, n]));
    const out = new Map<string, { x: number; y: number }>();
    for (const [id, p] of companions.current) {
      const n = byId.get(p.owner);
      const s = dragStart.current.get(p.owner);
      if (!n || !s) continue;
      out.set(id, { x: p.x + n.position.x - s.x, y: p.y + n.position.y - s.y });
    }
    return out;
  };

  const onNodeDrag: OnNodeDrag<FlowNode> = (_e, _node, dragged) => {
    const extra = companionMoves(dragged);
    if (extra.size)
      setNodes((ns) => ns.map((n) => (extra.has(n.id) ? { ...n, position: extra.get(n.id)! } : n)));
    throttled('drag', () =>
      session.setPresence('drag', {
        ...Object.fromEntries(dragged.map((n) => [n.id, n.position])),
        ...Object.fromEntries(extra),
      }),
    );
  };

  const onNodeDragStop: OnNodeDrag<FlowNode> = (_e, _node, dragged) => {
    session.setPresence('drag', null);
    const moves = {
      entities: {} as Record<string, { x: number; y: number }>,
      memos: {} as Record<string, { x: number; y: number }>,
    };
    const docPos = (id: string) => snap.entities.get(id)?.position ?? snap.memos.get(id)?.position;
    const put = (id: string, pos: { x: number; y: number }) => {
      const old = docPos(id);
      if (old && old.x === pos.x && old.y === pos.y) return;
      (snap.entities.has(id) ? moves.entities : moves.memos)[id] = pos;
    };
    // 끈 항목은 10px 격자에, 함께 움직인 항목은 끈 항목과 같은 거리만큼(간격 유지)
    const delta = new Map<string, { x: number; y: number }>();
    for (const n of dragged) {
      let pos = { x: snap10(n.position.x), y: snap10(n.position.y) };
      const m = snap.memos.get(n.id);
      if (m?.shape === 'activation') pos = snapActivation(pos, m.width, snap.memos);
      const old = docPos(n.id);
      if (old) delta.set(n.id, { x: pos.x - old.x, y: pos.y - old.y });
      put(n.id, pos);
    }
    for (const [id, c] of companions.current) {
      const d = delta.get(c.owner);
      const old = docPos(id);
      if (d && old) put(id, { x: old.x + d.x, y: old.y + d.y });
    }
    companions.current = new Map();
    applyMoves(session, moves);
  };

  // ───────── 도구 ─────────
  const flowPoint = (e: { clientX: number; clientY: number }) =>
    rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });

  const onPaneClick = (e: ReactMouseEvent) => {
    const t = useUi.getState().tool;
    if (readOnly && t.kind !== 'select' && t.kind !== 'hand') return ui.setTool({ kind: 'select' });
    const at = flowPoint(e);
    const pos = { x: Math.ceil(at.x / 10) * 10, y: Math.ceil(at.y / 10) * 10 };
    if (t.kind === 'entity') {
      addEntityAt(session, at, snap.meta.viewMode);
    } else if (t.kind === 'memo') {
      const id = run(() => createMemo(session.doc, { position: pos }));
      if (id)
        ui.set({
          tool: { kind: 'select' },
          selection: { ...EMPTY_SELECTION, memoIds: [id] },
          editing: { kind: 'memo', memoId: id },
        });
    } else if (t.kind === 'shape') {
      addShape(t.shape, t.variant ?? '', pos);
    } else if (t.kind === 'relation' || t.kind === 'connector') {
      ui.setTool({ kind: 'select' });
    } else {
      ui.set({ selectedColumn: null, editing: null });
    }
  };

  const addShape = (shape: ShapeType, variant: string, at: { x: number; y: number }) => {
    let pos = at;
    if (shape === 'activation') pos = snapActivation(at, shapeSpec(shape).w, snap.memos);
    const id = run(() =>
      createMemo(session.doc, { shape, position: pos, ...(variant ? { variant } : {}) }),
    );
    if (id)
      ui.set({
        tool: { kind: 'select' },
        selection: { ...EMPTY_SELECTION, memoIds: [id] },
        editing: NO_TEXT_ON_CREATE.has(shape) ? null : { kind: 'memo', memoId: id },
      });
  };
  const connectorY = useRef(0);

  const createRel = (
    parentId: string,
    childId: string,
    cardinality: Cardinality,
    identifying: boolean,
  ) => {
    const id = run(() =>
      createRelation(session.doc, { parentId, childId, cardinality, identifying }),
    );
    ui.set({
      tool: { kind: 'select' },
      relationParent: null,
      pendingRelation: null,
      ...(id ? { selection: { ...EMPTY_SELECTION, relationIds: [id] } } : {}),
    });
  };

  const onNodeClick: NodeMouseHandler<FlowNode> = useStable((e, node) => {
    const t = useUi.getState().tool;
    if (t.kind === 'shape') {
      // 도형 위를 눌러도 그 자리에 만든다(생명선 위 활성 구간, 프레임 안 노트 등)
      const at = flowPoint(e);
      addShape(t.shape, t.variant ?? '', {
        x: Math.ceil(at.x / 10) * 10,
        y: Math.ceil(at.y / 10) * 10,
      });
      return;
    }
    if (t.kind === 'connector') {
      const from = useUi.getState().connectorFrom;
      const preset = CONNECTOR_PRESETS[t.preset];
      if (!from) {
        connectorY.current = flowPoint(e).y;
        ui.set({ connectorFrom: node.id });
        return;
      }
      if (from === node.id && preset.line !== 'message') return;
      const src = snap.memos.get(from);
      // 메시지는 첫 클릭 높이에, 이미 있는 메시지보다 아래로
      const offset =
        preset.line === 'message' && src
          ? Math.max(54, Math.round((connectorY.current - src.position.y) / 10) * 10)
          : undefined;
      const style = {
        line: preset.line,
        end: preset.end,
        ...('start' in preset ? { start: preset.start } : {}),
        ...('dashed' in preset ? { dashed: preset.dashed } : {}),
      };
      const id = run(() =>
        createConnector(session.doc, {
          fromId: from,
          toId: node.id,
          ...style,
          ...(offset !== undefined ? { offset } : {}),
        }),
      );
      ui.set({
        tool: { kind: 'select' },
        connectorFrom: null,
        ...(id ? { selection: { ...EMPTY_SELECTION, connectorIds: [id] } } : {}),
      });
      return;
    }
    if (t.kind !== 'relation' || node.type !== 'entity') return;
    const entity = snap.entities.get(node.id)!;
    const parentId = useUi.getState().relationParent;
    if (!parentId) {
      if (!entity.columns.some((c) => c.pk)) {
        ui.toast('부모 엔티티에 PK가 없어 관계를 만들 수 없습니다. PK를 먼저 추가하세요.', {
          tone: 'error',
        });
        return;
      }
      ui.set({ relationParent: node.id });
      return;
    }
    if (parentId === node.id) {
      createRel(parentId, node.id, t.cardinality, false);
      return;
    }
    ui.set({
      pendingRelation: {
        parentId,
        childId: node.id,
        cardinality: t.cardinality,
        x: e.clientX,
        y: e.clientY,
      },
    });
  });

  // ───────── 키보드 ─────────
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = useUi.getState();
      // 편집칸이 아직 포커스를 받기 전(새 노드)에도 입력이 단축키로 새지 않게
      if (isTyping(e.target) || s.editing || document.querySelector('dialog[open]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      // 읽기 전용이면 보기·선택·이동 관련 키만 쓴다
      if (readOnly) {
        const viewOnly =
          (mod && ['a', '=', '+', '-', '0', 'k', 'f'].includes(k)) ||
          (!mod &&
            (e.key === 'Escape' ||
              e.key === ' ' ||
              e.key === '?' ||
              k === 'v' ||
              k === 's' ||
              k === 'h')) ||
          (e.shiftKey && (e.code === 'Digit1' || e.code === 'Digit0'));
        if (!viewOnly) return;
      }
      if (mod) {
        if (k === 'z' && !e.shiftKey) return void (e.preventDefault(), session.undo.undo());
        if ((k === 'z' && e.shiftKey) || k === 'y')
          return void (e.preventDefault(), session.undo.redo());
        if (k === 'a') {
          e.preventDefault();
          return s.set({
            selection: {
              entityIds: [...snap.entities.keys()],
              memoIds: [...snap.memos.keys()],
              relationIds: [],
              connectorIds: [],
            },
          });
        }
        if (k === 'd') {
          e.preventDefault();
          const text = copySelection(session);
          const clip = text && parseClipboard(text);
          if (clip) paste(session, clip, null);
          return;
        }
        if (k === 'k') return void (e.preventDefault(), s.set({ palette: 'all' }));
        if (k === 'f') return void (e.preventDefault(), s.set({ palette: 'tables' }));
        if (k === '=' || k === '+') return void (e.preventDefault(), rf.zoomIn());
        if (k === '-') return void (e.preventDefault(), rf.zoomOut());
        if (k === '0') return void (e.preventDefault(), rf.zoomTo(1));
        return;
      }
      if (e.altKey && s.selectedColumn && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const { entityId, columnId } = s.selectedColumn;
        const ent = snap.entities.get(entityId);
        const col = ent?.columns.find((c) => c.id === columnId);
        if (!ent || !col) return;
        const block = ent.columns.filter((c) => c.pk === col.pk);
        const i = block.findIndex((c) => c.id === columnId);
        const to = e.key === 'ArrowUp' ? i - 1 : i + 1;
        if (to >= 0 && to < block.length)
          run(() => moveColumn(session.doc, entityId, columnId, to));
        return;
      }
      if (e.key.startsWith('Arrow')) {
        const ids = s.selection;
        if (!ids.entityIds.length && !ids.memoIds.length) return;
        e.preventDefault();
        const d = e.shiftKey ? 50 : 10;
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0;
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
        const moved = (p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y + dy });
        applyMoves(session, {
          entities: Object.fromEntries(
            ids.entityIds.map((id) => [id, moved(snap.entities.get(id)!.position)]),
          ),
          memos: Object.fromEntries(
            ids.memoIds.map((id) => [id, moved(snap.memos.get(id)!.position)]),
          ),
        });
        return;
      }
      switch (e.key) {
        case 'Delete':
        case 'Backspace':
          e.preventDefault();
          return deleteSelection(session);
        case 'Escape':
          return s.set({
            tool: { kind: 'select' },
            relationParent: null,
            pendingRelation: null,
            selection: EMPTY_SELECTION,
            selectedColumn: null,
          });
        case 'Enter':
        case 'F2': {
          if (s.selection.entityIds.length !== 1) return;
          e.preventDefault();
          const ent = snap.entities.get(s.selection.entityIds[0]!)!;
          const fields = visibleFields(snap.meta);
          const col = s.selectedColumn?.entityId === ent.id ? s.selectedColumn.columnId : null;
          return s.set({
            editing: col
              ? { kind: 'cell', entityId: ent.id, columnId: col, field: fields[0]! }
              : {
                  kind: 'title',
                  entityId: ent.id,
                  field: snap.meta.viewMode === 'P' ? 'pName' : 'name',
                },
          });
        }
        case ' ':
          e.preventDefault();
          return setSpaceHand(true);
        case '?':
          return s.set({ showHelp: true });
      }
      if (e.shiftKey && e.code === 'Digit1')
        return void rf.fitView({ padding: '7%', maxZoom: 1, duration: 200 });
      if (e.shiftKey && e.code === 'Digit0') return void rf.zoomTo(1, { duration: 200 });
      const card = CARDINALITY_KEYS[e.key];
      if (card) return s.setTool({ kind: 'relation', cardinality: card });
      switch (k) {
        case 'v':
        case 's':
          return s.setTool({ kind: 'select' });
        case 'h':
          return s.setTool({ kind: 'hand' });
        case 'n':
          return s.setTool({ kind: 'entity' });
        case 't': {
          // 마우스가 캔버스 위에 있으면 그 자리, 아니면 화면 가운데에 바로 만든다
          const el = document.querySelector('.react-flow');
          const m = mouse.current;
          const at = m
            ? rf.screenToFlowPosition({ x: m.clientX, y: m.clientY })
            : rf.screenToFlowPosition({
                x: (el?.getBoundingClientRect().left ?? 0) + (el?.clientWidth ?? 0) / 2,
                y: (el?.getBoundingClientRect().top ?? 0) + (el?.clientHeight ?? 0) / 2,
              });
          return addEntityAt(session, at, snap.meta.viewMode);
        }
        case 'm':
          return s.setTool({ kind: 'memo' });
        case 'q':
          return updateMeta(session.doc, { viewMode: 'LP' });
        case 'w':
          return updateMeta(session.doc, { viewMode: 'L' });
        case 'e':
          return updateMeta(session.doc, { viewMode: 'P' });
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') setSpaceHand(false);
    };
    const onCopy = (e: ClipboardEvent, cut = false) => {
      if (isTyping(e.target)) return;
      const text = copySelection(session);
      if (!text) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', text);
      if (cut && !readOnly) deleteSelection(session);
    };
    const onCut = (e: ClipboardEvent) => onCopy(e, true);
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || readOnly) return;
      const clip = parseClipboard(e.clipboardData?.getData('text/plain') ?? '');
      if (!clip) return;
      e.preventDefault();
      const m = mouse.current;
      paste(session, clip, m && rf.screenToFlowPosition({ x: m.clientX, y: m.clientY }));
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCut);
      document.removeEventListener('paste', onPaste);
    };
  }, [session, snap, rf, readOnly]);

  const hand = tool.kind === 'hand' || spaceHand;
  const zoomWheel = me?.wheelMode === 'ZOOM';
  const linking = relationParent ?? connectorFrom;
  const parent = linking ? (snap.entities.get(linking) ?? snap.memos.get(linking)) : undefined;
  const parentNode = linking ? rf.getInternalNode(linking) : undefined;

  return (
    <MetaContext value={metaValue}>
      <PeerContext value={marks}>
        <div
          className={`canvas tool-${hand ? 'hand' : tool.kind}`}
          // 문서 좌표 변환은 화면 배치를 강제로 다시 계산하게 하므로(드래그 중 끊김) 필요할 때만
          onMouseMove={(e) => {
            mouse.current = { clientX: e.clientX, clientY: e.clientY };
            if (relationParent || connectorFrom) setPreview(flowPoint(e));
            // 커서를 받을 사람이 없으면(로컬·오프라인) 좌표 변환도 하지 않는다
            if (!snap.net.connected) return;
            throttled('cursor', () => {
              const p = flowPoint(e);
              session.setPresence('cursor', { x: Math.round(p.x), y: Math.round(p.y) });
            });
          }}
          onMouseLeave={() => {
            mouse.current = null;
            session.setPresence('cursor', null);
          }}
        >
          <style ref={focusStyle} />
          <ReactFlow<FlowNode, FlowEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStart={onNodeDragStart}
            onNodeMouseEnter={onNodeMouseEnter}
            onNodeMouseLeave={onNodeMouseLeave}
            onNodeDrag={onNodeDrag}
            onNodeDragStop={onNodeDragStop}
            // 보는 화면은 움직이는 동안에도 보낸다(따라가기 하는 사람이 실시간으로 따라온다)
            // 화면을 끌어 옮기기 시작하면 가리키던 엔티티 강조를 바로 푼다
            onMoveStart={(e) => e && !('deltaY' in e) && showFocus(null, true)}
            onMove={(_e, vp) => throttled('view', () => publishView(vp))}
            onMoveEnd={(_e, vp) => publishView(vp)}
            onPaneClick={onPaneClick}
            onNodeClick={onNodeClick}
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
            selectionOnDrag={!hand && tool.kind === 'select'}
            panOnDrag={hand ? true : [1, 2]}
            nodesDraggable={
              !readOnly && !hand && tool.kind !== 'relation' && tool.kind !== 'connector'
            }
            elementsSelectable={!hand}
            panOnScroll={!zoomWheel}
            zoomOnScroll={zoomWheel}
            zoomActivationKeyCode={['Control', 'Meta']}
            zoomOnDoubleClick={false}
            snapToGrid
            snapGrid={SNAP}
            minZoom={0.1}
            maxZoom={2}
            onlyRenderVisibleElements={!ui.exporting}
            fitView={initialFit}
            {...(initialViewport ? { defaultViewport: initialViewport } : {})}
            fitViewOptions={{ padding: '7%', maxZoom: 1 }}
            attributionPosition="top-right"
          >
            <ZoomControls />
            <RemoteCursors />
            <Follow />
            {showGrid && <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />}
            {showMinimap && (
              <MiniMap pannable zoomable nodeColor={minimapColor} ariaLabel="미니맵" />
            )}
            {parent && parentNode && preview && (
              <ViewportPortal>
                <svg
                  className="rel-preview"
                  style={{ position: 'absolute', overflow: 'visible', left: 0, top: 0 }}
                >
                  <line
                    x1={
                      parentNode.internals.positionAbsolute.x + (parentNode.measured.width ?? 0) / 2
                    }
                    y1={
                      parentNode.internals.positionAbsolute.y +
                      (parentNode.measured.height ?? 0) / 2
                    }
                    x2={preview.x}
                    y2={preview.y}
                  />
                </svg>
              </ViewportPortal>
            )}
          </ReactFlow>
          {ui.pendingRelation && (
            <IdentifyingChooser
              x={ui.pendingRelation.x}
              y={ui.pendingRelation.y}
              onPick={(identifying) => {
                const p = ui.pendingRelation!;
                createRel(p.parentId, p.childId, p.cardinality, identifying);
              }}
              onCancel={() => ui.set({ pendingRelation: null })}
            />
          )}
        </div>
      </PeerContext>
    </MetaContext>
  );
}
