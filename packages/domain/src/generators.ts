import type * as Y from 'yjs';
import {
  CONNECTOR_PRESETS,
  connectorsOf,
  createConnector,
  readConnector,
  updateConnector,
  type ArrowStyle,
  type ConnectorPreset,
} from './connector.js';
import { entitiesOf, readEntity } from './doc.js';
import { DomainError } from './errors.js';
import { createMemo, memosOf, readMemo, readMemos } from './memo.js';
import { transact } from './origin.js';
import { shapeSpec, type ShapeType } from './shapes.js';
import { estimateSize } from './snapshot.js';
import type { Position } from './types.js';

/*
 * 한 번에 그리는 다이어그램(MCP의 create_sequence_diagram·create_flowchart·create_class_diagram).
 * 배치를 먼저 계산하고 도형·커넥터를 한 트랜잭션으로 넣는다(히스토리 한 줄, 접속자에게 한 번에 반영).
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const snap = (v: number) => Math.round(v / 10) * 10;
const bad = (message: string) => new DomainError('INVALID_INPUT', message);

/** 캔버스에 있는 엔티티·메모·도형이 차지한 영역(엔티티 크기는 추정값) */
export function occupiedBoxes(doc: Y.Doc): Box[] {
  const boxes: Box[] = [];
  for (const e of entitiesOf(doc).values()) {
    const d = readEntity(e);
    boxes.push({ ...d.position, ...estimateSize(d) });
  }
  for (const m of readMemos(doc)) boxes.push({ ...m.position, w: m.width, h: m.height });
  return boxes;
}

/** 새로 그릴 것의 왼쪽 위: 기존 내용의 오른쪽(비어 있으면 100,100) */
export function freeOrigin(doc: Y.Doc): Position {
  const boxes = occupiedBoxes(doc);
  if (!boxes.length) return { x: 100, y: 100 };
  return {
    x: snap(Math.max(...boxes.map((b) => b.x + b.w)) + 120),
    y: snap(Math.min(...boxes.map((b) => b.y))),
  };
}

/* ───────── 계층 배치(플로우차트·클래스 공용) ───────── */

/**
 * 층과 층 안 순서. 되돌아가는 간선(순환)은 무시하고 가장 긴 경로로 층을 정한 뒤,
 * 앞 층 이웃들의 평균 위치(무게중심)로 두 번 정렬한다.
 */
export function rankAndOrder(ids: string[], edges: [string, string][]): string[][] {
  const out = new Map(ids.map((id) => [id, [] as string[]]));
  for (const [a, b] of edges) if (a !== b) out.get(a)?.push(b);
  // 깊이 우선 탐색으로 되돌아가는 간선을 찾는다
  const state = new Map<string, 1 | 2>();
  const forward: [string, string][] = [];
  const visit = (v: string) => {
    state.set(v, 1);
    for (const w of out.get(v)!) {
      if (state.get(w) === 1) continue; // 순환
      forward.push([v, w]);
      if (!state.has(w)) visit(w);
    }
    state.set(v, 2);
  };
  for (const id of ids) if (!state.has(id)) visit(id);

  const preds = new Map(ids.map((id) => [id, [] as string[]]));
  for (const [a, b] of forward) preds.get(b)!.push(a);
  const rank = new Map<string, number>();
  const rankOf = (v: string): number => {
    const known = rank.get(v);
    if (known !== undefined) return known;
    const r = Math.max(-1, ...preds.get(v)!.map(rankOf)) + 1;
    rank.set(v, r);
    return r;
  };
  const layers: string[][] = [];
  for (const id of ids) (layers[rankOf(id)] ??= []).push(id);

  for (let sweep = 0; sweep < 2; sweep++) {
    const pos = new Map<string, number>();
    for (const layer of layers) {
      const center = (v: string) => {
        const ps = preds.get(v)!.filter((p) => pos.has(p));
        return ps.length ? ps.reduce((s, p) => s + pos.get(p)!, 0) / ps.length : pos.size;
      };
      const keyed = layer.map((v, i) => ({ v, k: center(v), i }));
      keyed.sort((a, b) => a.k - b.k || a.i - b.i);
      layer.splice(0, layer.length, ...keyed.map((x) => x.v));
      layer.forEach((v, i) => pos.set(v, i));
    }
  }
  return layers;
}

/** 층을 줄(TB) 또는 열(LR)로 놓는다. 층 안에서는 가운데 맞춤 */
function placeLayers(
  layers: string[][],
  size: Map<string, { w: number; h: number }>,
  dir: 'TB' | 'LR',
  gap: { node: number; layer: number },
): Map<string, Position> {
  const along = (id: string) => (dir === 'TB' ? size.get(id)!.w : size.get(id)!.h);
  const across = (id: string) => (dir === 'TB' ? size.get(id)!.h : size.get(id)!.w);
  const spans = layers.map(
    (l) => l.reduce((s, id) => s + along(id), 0) + gap.node * (l.length - 1),
  );
  const widest = Math.max(...spans);
  const pos = new Map<string, Position>();
  let depth = 0;
  layers.forEach((layer, i) => {
    let at = (widest - spans[i]!) / 2;
    const thick = Math.max(...layer.map(across));
    for (const id of layer) {
      // 층 두께 안에서 가운데
      const mid = depth + (thick - across(id)) / 2;
      pos.set(id, dir === 'TB' ? { x: at, y: mid } : { x: mid, y: at });
      at += along(id) + gap.node;
    }
    depth += thick + gap.layer;
  });
  return pos;
}

const textWidth = (lines: string[], per: number, pad: number) =>
  Math.max(0, ...lines.map((l) => [...l].length)) * per + pad;

/* ───────── 시퀀스 다이어그램 ───────── */

export interface SequenceParticipant {
  name: string;
  kind?: string;
  bottomHeader?: boolean;
  destroyed?: boolean;
}

export interface SequenceInput {
  participants: (string | SequenceParticipant)[];
  messages?: {
    from: string;
    to: string;
    text?: string;
    reply?: boolean;
    async?: boolean;
    failure?: boolean;
    delay?: number;
    color?: string;
  }[];
  notes?: { text?: string; over: string[]; afterMessage?: number }[];
  dividers?: { text?: string; afterMessage?: number }[];
  fragments?: {
    type: string;
    text?: string;
    fromMessage: number;
    toMessage: number;
    elseAt?: { message: number; text?: string }[];
  }[];
  activations?: { participant: string; fromMessage: number; toMessage: number }[];
  /** true 또는 시작 번호 */
  autoNumber?: boolean | number;
  /** 요청을 받은 쪽에 응답할 때까지 활성 구간을 자동으로 */
  autoActivation?: boolean;
  /** 첫 생명선의 왼쪽 위(없으면 기존 내용 오른쪽) */
  position?: Position;
}

export interface SequenceResult {
  lifelines: { name: string; id: string }[];
  messages: string[];
  notes: string[];
  dividers: string[];
  fragments: string[];
  activations: string[];
  autoNumber: number | false;
  warnings: string[];
}

const LIFELINE_W = 120;
const LIFELINE_STEP = 200;
const HEAD = 44;
const SELF_H = 26;
const ACT_W = 14;
export const MAX_PARTICIPANTS = 12;
export const MAX_MESSAGES = 200;
const LIFELINE_VARIANTS = ['participant', 'actor', 'database', 'boundary', 'control', 'entity'];

/** 메시지 앞 번호("3. ")를 떼거나 붙인다 */
const NUMBER = /^\d+\.\s+/;
const numbered = (n: number | false, text: string) =>
  n === false ? text.replace(NUMBER, '') : `${n}. ${text.replace(NUMBER, '')}`;

export function createSequenceDiagram(doc: Y.Doc, input: SequenceInput): SequenceResult {
  const warnings = new Set<string>();
  const people = input.participants.map((p) => (typeof p === 'string' ? { name: p } : p));
  if (people.length < 1 || people.length > MAX_PARTICIPANTS)
    throw bad(`참여자는 1~${MAX_PARTICIPANTS}명이어야 합니다.`);
  const index = new Map<string, number>();
  for (const [i, p] of people.entries()) {
    if (!p.name.trim()) throw bad('참여자 이름이 비어 있습니다.');
    if (index.has(p.name)) throw bad(`참여자 이름이 겹칩니다: ${p.name}`);
    index.set(p.name, i);
  }
  const who = (name: string) => {
    const i = index.get(name);
    if (i === undefined) throw bad(`참여자에 없는 이름입니다: ${name}`);
    return i;
  };
  const messages = input.messages ?? [];
  if (messages.length > MAX_MESSAGES) throw bad(`메시지는 ${MAX_MESSAGES}개까지입니다.`);
  const msgs = messages.map((m) => ({ ...m, a: who(m.from), b: who(m.to) }));
  const n = msgs.length;
  const msgIndex = (i: number, what: string) => {
    if (!Number.isInteger(i) || i < 0 || i >= n)
      throw bad(`${what}의 메시지 번호가 범위(0~${n - 1})를 벗어났습니다: ${i}`);
    return i;
  };
  /** afterMessage: 없으면 맨 끝, -1이면 맨 앞 */
  const slotOf = (after: number | undefined) =>
    after === undefined ? n - 1 : Math.min(n - 1, Math.max(-1, Math.floor(after)));

  const fragments = (input.fragments ?? []).map((f) => {
    const from = msgIndex(f.fromMessage, '프래그먼트');
    const to = msgIndex(f.toMessage, '프래그먼트');
    if (to < from) throw bad('프래그먼트의 toMessage가 fromMessage보다 앞입니다.');
    const elses = (f.elseAt ?? []).map((e) => {
      const at = msgIndex(e.message, 'else');
      if (at <= from || at > to)
        throw bad('else 위치는 프래그먼트 안(두 번째 메시지부터)이어야 합니다.');
      return { at, text: e.text };
    });
    return { ...f, from, to, elses, top: 0, bottom: 0 };
  });
  // 바깥 프래그먼트가 먼저(위에) 오도록
  const contains = (o: { from: number; to: number }, i: { from: number; to: number }) =>
    o !== i && o.from <= i.from && i.to <= o.to;
  const depthOf = (f: (typeof fragments)[number]) => fragments.filter((o) => contains(o, f)).length;

  // 세로 배치: 생명선 위쪽에서 잰 y
  const slotItems = new Map<number, { kind: 'note' | 'divider'; i: number }[]>();
  (input.notes ?? []).forEach((note, i) => {
    if (!note.over.length) throw bad('노트의 over에 참여자가 필요합니다.');
    note.over.forEach(who);
    const s = slotOf(note.afterMessage);
    slotItems.set(s, [...(slotItems.get(s) ?? []), { kind: 'note', i }]);
  });
  (input.dividers ?? []).forEach((_, i) => {
    const s = slotOf(input.dividers![i]!.afterMessage);
    slotItems.set(s, [...(slotItems.get(s) ?? []), { kind: 'divider', i }]);
  });
  const noteY: number[] = [];
  const noteH: number[] = [];
  const dividerY: number[] = [];
  const elseY = new Map<string, number>();
  const msgY: number[] = [];
  let y = HEAD + 30;
  const placeSlot = (s: number) => {
    for (const item of slotItems.get(s) ?? []) {
      if (item.kind === 'note') {
        const lines = (input.notes![item.i]!.text ?? '').split('\n').length;
        noteY[item.i] = y;
        noteH[item.i] = Math.max(40, lines * 20 + 16);
        y += noteH[item.i]! + 16;
      } else {
        dividerY[item.i] = y;
        y += 28 + 16;
      }
    }
  };
  placeSlot(-1);
  for (let i = 0; i < n; i++) {
    const starting = fragments.filter((f) => f.from === i).sort((p, q) => depthOf(p) - depthOf(q));
    for (const f of starting) {
      f.top = y;
      y += 34;
    }
    fragments.forEach((f, fi) =>
      f.elses.forEach((e, ei) => {
        if (e.at !== i) return;
        elseY.set(`${fi}:${ei}`, y);
        y += 30;
      }),
    );
    msgY[i] = y + 14;
    y = msgY[i]! + (msgs[i]!.a === msgs[i]!.b ? SELF_H + 14 : 0) + 26;
    const ending = fragments.filter((f) => f.to === i).sort((p, q) => depthOf(q) - depthOf(p));
    for (const f of ending) {
      f.bottom = y;
      y += 12;
    }
    placeSlot(i);
  }
  const height = y + 40;

  // 활성 구간: 지정한 것 + 자동(요청 → 그 응답까지)
  const acts = (input.activations ?? []).map((a) => ({
    p: who(a.participant),
    from: msgIndex(a.fromMessage, '활성 구간'),
    to: msgIndex(a.toMessage, '활성 구간'),
  }));
  for (const a of acts)
    if (a.to < a.from) throw bad('활성 구간의 toMessage가 fromMessage보다 앞입니다.');
  if (input.autoActivation) {
    msgs.forEach((m, i) => {
      if (m.reply || m.a === m.b) return;
      const j = msgs.findIndex((r, k) => k > i && r.reply && r.a === m.b && r.b === m.a);
      if (j > 0 && !acts.some((a) => a.p === m.b && a.from === i && a.to === j))
        acts.push({ p: m.b, from: i, to: j });
    });
  }
  const actBox = acts.map((a) => {
    const nest = acts.filter(
      (o) =>
        o !== a &&
        o.p === a.p &&
        o.from <= a.from &&
        a.to <= o.to &&
        (o.from < a.from || o.to > a.to),
    ).length;
    return { ...a, nest, top: msgY[a.from]!, bottom: Math.max(msgY[a.to]!, msgY[a.from]! + 20) };
  });

  // 위치(가로)
  const origin = input.position ?? freeOrigin(doc);
  const X0 = snap(origin.x);
  const Y0 = snap(origin.y);
  const centerX = (i: number) => X0 + i * LIFELINE_STEP + LIFELINE_W / 2;
  const startNumber =
    input.autoNumber === true ? 1 : typeof input.autoNumber === 'number' ? input.autoNumber : false;

  const result: SequenceResult = {
    lifelines: [],
    messages: [],
    notes: [],
    dividers: [],
    fragments: [],
    activations: [],
    autoNumber: startNumber,
    warnings: [],
  };
  const count =
    people.length +
    n +
    (input.notes?.length ?? 0) +
    (input.dividers?.length ?? 0) +
    fragments.reduce((s, f) => s + 1 + f.elses.length, 0) +
    actBox.length;

  transact(doc, { action: 'diagram.generate', kind: '시퀀스 다이어그램', count }, () => {
    // 프래그먼트(뒤에 깔리는 틀)
    fragments.forEach((f, fi) => {
      const involved = msgs.slice(f.from, f.to + 1).flatMap((m) => [m.a, m.b]);
      const self = msgs.slice(f.from, f.to + 1).some((m) => m.a === m.b);
      const pad = Math.max(6, 34 - depthOf(f) * 10);
      const left = centerX(Math.min(...involved)) - LIFELINE_W / 2 - pad;
      const right = centerX(Math.max(...involved)) + LIFELINE_W / 2 + pad + (self ? 40 : 0);
      result.fragments.push(
        createMemo(doc, {
          shape: 'fragment',
          variant: f.type,
          content: f.text ?? '',
          position: { x: left, y: Y0 + f.top },
          width: right - left,
          height: f.bottom - f.top,
        }),
      );
      f.elses.forEach((e, ei) =>
        result.fragments.push(
          createMemo(doc, {
            shape: 'else',
            content: e.text ?? 'else',
            position: { x: left, y: Y0 + elseY.get(`${fi}:${ei}`)! },
            width: right - left,
            height: 28,
          }),
        ),
      );
    });

    const lifelines = people.map((p, i) => {
      let variant = p.kind ?? 'participant';
      if (variant === 'rparticipant') {
        variant = 'participant';
        warnings.add('rparticipant는 participant 모양으로 그렸습니다.');
      } else if (!LIFELINE_VARIANTS.includes(variant)) {
        throw bad(`알 수 없는 참여자 모양입니다: ${variant}`);
      }
      if (p.bottomHeader || p.destroyed)
        warnings.add('bottomHeader·destroyed는 지원하지 않아 무시했습니다.');
      const id = createMemo(doc, {
        shape: 'lifeline',
        variant,
        content: p.name,
        position: { x: X0 + i * LIFELINE_STEP, y: Y0 },
        width: LIFELINE_W,
        height,
      });
      result.lifelines.push({ name: p.name, id });
      return id;
    });

    const actIds = actBox.map((a) => {
      const id = createMemo(doc, {
        shape: 'activation',
        position: { x: centerX(a.p) - ACT_W / 2 + a.nest * 6, y: Y0 + a.top },
        width: ACT_W,
        height: a.bottom - a.top,
      });
      result.activations.push(id);
      return id;
    });
    /** 받는 쪽: 그 높이를 덮는 활성 구간(가장 안쪽)이 있으면 그 가장자리로 */
    const target = (p: number, at: number) => {
      let best = -1;
      actBox.forEach((a, i) => {
        if (a.p === p && a.top <= at && at <= a.bottom && (best < 0 || a.nest > actBox[best]!.nest))
          best = i;
      });
      return best < 0 ? lifelines[p]! : actIds[best]!;
    };

    msgs.forEach((m, i) => {
      if (m.delay) warnings.add('delay(기울어진 메시지)는 지원하지 않아 무시했습니다.');
      const end: ArrowStyle = m.failure ? 'x' : m.async || m.reply ? 'open' : 'filled';
      result.messages.push(
        createConnector(doc, {
          fromId: lifelines[m.a]!,
          toId: m.a === m.b ? lifelines[m.a]! : target(m.b, msgY[i]!),
          line: 'message',
          end,
          dashed: m.reply === true,
          color: m.color ?? '',
          label: startNumber === false ? (m.text ?? '') : numbered(startNumber + i, m.text ?? ''),
          offset: msgY[i]!,
        }),
      );
    });

    (input.notes ?? []).forEach((note, i) => {
      const idx = note.over.map(who);
      const left = centerX(Math.min(...idx)) - 70;
      const right = centerX(Math.max(...idx)) + 70;
      result.notes.push(
        createMemo(doc, {
          shape: 'note',
          content: note.text ?? '',
          position: { x: left, y: Y0 + noteY[i]! },
          width: right - left,
          height: noteH[i]!,
        }),
      );
    });
    (input.dividers ?? []).forEach((d, i) =>
      result.dividers.push(
        createMemo(doc, {
          shape: 'divider',
          content: d.text ?? '',
          position: { x: X0 - 20, y: Y0 + dividerY[i]! },
          width: (people.length - 1) * LIFELINE_STEP + LIFELINE_W + 40,
          height: 28,
        }),
      ),
    );
  });
  result.warnings = [...warnings];
  return result;
}

/** 시퀀스 메시지 번호를 켜고 끈다. 번호는 모든 메시지의 세로 순서를 따른다 */
export function setSequenceNumbering(doc: Y.Doc, autoNumber: boolean | number): number {
  const start = autoNumber === true ? 1 : autoNumber === false ? false : autoNumber;
  const memos = memosOf(doc);
  const list = [...connectorsOf(doc).values()]
    .map(readConnector)
    .filter((c) => c.line === 'message')
    .map((c) => {
      const from = memos.get(c.fromId);
      const top = from ? readMemo(from).position.y : 0;
      return { c, y: top + Math.max(HEAD + 10, c.offset) };
    })
    .sort((a, b) => a.y - b.y || a.c.id.localeCompare(b.c.id));
  if (!list.length) return 0;
  transact(
    doc,
    { action: 'diagram.generate', kind: '시퀀스 번호 매기기', count: list.length },
    () =>
      list.forEach(({ c }, i) =>
        updateConnector(doc, c.id, {
          label: numbered(start === false ? false : start + i, c.label),
        }),
      ),
  );
  return list.length;
}

/* ───────── 플로우차트 ───────── */

export const FLOW_NODE_TYPES = [
  'start',
  'end',
  'process',
  'decision',
  'io',
  'document',
  'subprocess',
  'database',
  'preparation',
  'manual',
  'connector',
] as const;
export type FlowNodeType = (typeof FLOW_NODE_TYPES)[number];

const FLOW_SHAPE: Record<FlowNodeType, ShapeType> = {
  start: 'terminator',
  end: 'terminator',
  process: 'process',
  decision: 'decision',
  io: 'parallelogram',
  document: 'document',
  subprocess: 'subprocess',
  database: 'cylinder',
  preparation: 'hexagon',
  manual: 'manualInput',
  connector: 'ellipse',
};

export interface FlowchartInput {
  nodes: { id: string; type?: FlowNodeType; text?: string; color?: string }[];
  edges?: { from: string; to: string; text?: string; dashed?: boolean; color?: string }[];
  direction?: 'TB' | 'LR';
  lanes?: { name?: string; nodes: string[] }[];
  origin?: Position;
}

export interface FlowchartResult {
  nodes: Record<string, string>;
  edges: string[];
  lanes: string[];
  warnings: string[];
}

const LANE_HEAD = 30;

export function createFlowchart(doc: Y.Doc, input: FlowchartInput): FlowchartResult {
  if (!input.nodes.length) throw bad('노드가 하나 이상 필요합니다.');
  const nodes = new Map<string, (typeof input.nodes)[number]>();
  for (const node of input.nodes) {
    if (nodes.has(node.id)) throw bad(`노드 id가 겹칩니다: ${node.id}`);
    nodes.set(node.id, node);
  }
  const edges = input.edges ?? [];
  for (const e of edges) {
    for (const id of [e.from, e.to]) if (!nodes.has(id)) throw bad(`없는 노드입니다: ${id}`);
    if (e.from === e.to) throw bad(`노드를 자기 자신에게 이을 수 없습니다: ${e.from}`);
  }
  const warnings: string[] = [];
  const dir = input.direction ?? 'TB';
  let lanes = input.lanes ?? [];
  if (lanes.length && dir !== 'TB') {
    warnings.push('lanes는 direction TB에서만 쓸 수 있어 무시했습니다.');
    lanes = [];
  }
  const laneOf = new Map<string, number>();
  lanes.forEach((l, i) =>
    l.nodes.forEach((id) => {
      if (!nodes.has(id)) throw bad(`레인에 없는 노드입니다: ${id}`);
      if (laneOf.has(id)) throw bad(`노드가 두 레인에 들어 있습니다: ${id}`);
      laneOf.set(id, i);
    }),
  );
  if (lanes.length && laneOf.size !== nodes.size)
    throw bad('레인을 쓰면 모든 노드가 한 레인에 들어 있어야 합니다.');

  const size = new Map<string, { w: number; h: number }>();
  for (const node of nodes.values()) {
    const shape = FLOW_SHAPE[node.type ?? 'process'];
    const spec = shapeSpec(shape);
    const lines = (node.text ?? node.id).split('\n');
    if (node.type === 'connector') size.set(node.id, { w: 40, h: 40 });
    else
      size.set(node.id, {
        w: snap(Math.max(spec.w, textWidth(lines, 8, node.type === 'decision' ? 70 : 40))),
        h: snap(Math.max(spec.h, lines.length * 20 + (node.type === 'decision' ? 40 : 20))),
      });
  }
  const layers = rankAndOrder(
    [...nodes.keys()],
    edges.map((e) => [e.from, e.to]),
  );
  const gap = { node: 60, layer: 70 };
  let pos: Map<string, Position>;
  const laneBoxes: Box[] = [];
  if (lanes.length) {
    // 레인 = 열. 각 층을 레인별로 나눠 레인 안에서 가운데 맞춤
    pos = new Map();
    const rows = layers.map((layer) =>
      lanes.map((_, li) => layer.filter((id) => laneOf.get(id) === li)),
    );
    const laneW = lanes.map((_, li) =>
      Math.max(
        200,
        ...rows.map(
          (r) =>
            r[li]!.reduce((s, id) => s + size.get(id)!.w, 0) + gap.node * (r[li]!.length - 1) + 60,
        ),
      ),
    );
    let top = LANE_HEAD + 30;
    for (const r of rows) {
      const thick = Math.max(...r.flat().map((id) => size.get(id)!.h));
      let left = 0;
      r.forEach((ids, li) => {
        const span = ids.reduce((s, id) => s + size.get(id)!.w, 0) + gap.node * (ids.length - 1);
        let x = left + (laneW[li]! - span) / 2;
        for (const id of ids) {
          pos.set(id, { x, y: top + (thick - size.get(id)!.h) / 2 });
          x += size.get(id)!.w + gap.node;
        }
        left += laneW[li]!;
      });
      top += thick + gap.layer;
    }
    let left = 0;
    for (const w of laneW) {
      laneBoxes.push({ x: left, y: 0, w, h: top - gap.layer + 40 });
      left += w;
    }
  } else {
    pos = placeLayers(layers, size, dir, gap);
  }

  const origin = input.origin ?? freeOrigin(doc);
  const ox = snap(origin.x);
  const oy = snap(origin.y);
  const result: FlowchartResult = { nodes: {}, edges: [], lanes: [], warnings };
  const count = nodes.size + edges.length + laneBoxes.length;
  transact(doc, { action: 'diagram.generate', kind: '플로우차트', count }, () => {
    laneBoxes.forEach((b, i) =>
      result.lanes.push(
        createMemo(doc, {
          shape: 'swimlane',
          content: lanes[i]!.name ?? '',
          position: { x: ox + b.x, y: oy + b.y },
          width: b.w,
          height: b.h,
        }),
      ),
    );
    for (const node of nodes.values()) {
      const p = pos.get(node.id)!;
      const s = size.get(node.id)!;
      result.nodes[node.id] = createMemo(doc, {
        shape: FLOW_SHAPE[node.type ?? 'process'],
        content: node.type === 'connector' ? (node.text ?? '') : (node.text ?? node.id),
        ...(node.color ? { color: node.color } : {}),
        position: { x: snap(ox + p.x), y: snap(oy + p.y) },
        width: s.w,
        height: s.h,
      });
    }
    for (const e of edges)
      result.edges.push(
        createConnector(doc, {
          fromId: result.nodes[e.from]!,
          toId: result.nodes[e.to]!,
          line: 'elbow',
          end: 'filled',
          dashed: e.dashed === true,
          color: e.color ?? '',
          label: e.text ?? '',
        }),
      );
  });
  return result;
}

/* ───────── 클래스 다이어그램 ───────── */

export const CLASS_RELATIONS = [
  'inherit',
  'realize',
  'assoc',
  'aggregate',
  'compose',
  'depend',
] as const satisfies readonly ConnectorPreset[];
export type ClassRelation = (typeof CLASS_RELATIONS)[number];

export interface ClassDiagramInput {
  classes: {
    name: string;
    kind?: 'class' | 'interface';
    stereotype?: string;
    attributes?: string[];
    methods?: string[];
    color?: string;
  }[];
  relations?: { from: string; to: string; type: ClassRelation; label?: string; color?: string }[];
  origin?: Position;
}

export interface ClassDiagramResult {
  classes: Record<string, string>;
  relations: string[];
}

export function createClassDiagram(doc: Y.Doc, input: ClassDiagramInput): ClassDiagramResult {
  if (!input.classes.length) throw bad('클래스가 하나 이상 필요합니다.');
  const classes = new Map<string, ClassDiagramInput['classes'][number]>();
  for (const c of input.classes) {
    if (!c.name.trim()) throw bad('클래스 이름이 비어 있습니다.');
    if (classes.has(c.name)) throw bad(`클래스 이름이 겹칩니다: ${c.name}`);
    classes.set(c.name, c);
  }
  const relations = input.relations ?? [];
  for (const r of relations) {
    for (const name of [r.from, r.to])
      if (!classes.has(name)) throw bad(`없는 클래스입니다: ${name}`);
    if (r.from === r.to) throw bad(`클래스를 자기 자신에게 이을 수 없습니다: ${r.from}`);
  }

  const content = new Map<string, string>();
  const size = new Map<string, { w: number; h: number }>();
  for (const c of classes.values()) {
    const stereo = c.stereotype ?? (c.kind === 'interface' ? 'interface' : '');
    const head = stereo ? [`«${stereo}»`, c.name] : [c.name];
    const attrs = c.attributes ?? [];
    const methods = c.methods ?? [];
    content.set(c.name, [head.join('\n'), '--', ...attrs, '--', ...methods].join('\n'));
    size.set(c.name, {
      w: snap(Math.max(160, textWidth([...head, ...attrs, ...methods], 7.5, 30))),
      h: snap(
        head.length * 20 +
          16 +
          Math.max(1, attrs.length) * 18 +
          12 +
          Math.max(1, methods.length) * 18 +
          12,
      ),
    });
  }
  // 부모가 위: 상속·실체화는 to(부모) → from(자식) 방향으로 층을 정한다
  const hierarchy = relations
    .filter((r) => r.type === 'inherit' || r.type === 'realize')
    .map((r): [string, string] => [r.to, r.from]);
  const layers = rankAndOrder([...classes.keys()], hierarchy);
  const pos = placeLayers(layers, size, 'TB', { node: 60, layer: 90 });

  const origin = input.origin ?? freeOrigin(doc);
  const result: ClassDiagramResult = { classes: {}, relations: [] };
  const count = classes.size + relations.length;
  transact(doc, { action: 'diagram.generate', kind: '클래스 다이어그램', count }, () => {
    for (const c of classes.values()) {
      const p = pos.get(c.name)!;
      const s = size.get(c.name)!;
      result.classes[c.name] = createMemo(doc, {
        shape: c.kind === 'interface' ? 'umlInterface' : 'umlClass',
        content: content.get(c.name)!,
        ...(c.color ? { color: c.color } : {}),
        position: { x: snap(origin.x + p.x), y: snap(origin.y + p.y) },
        width: s.w,
        height: s.h,
      });
    }
    for (const r of relations) {
      const preset: { line: 'straight'; start?: ArrowStyle; end: ArrowStyle; dashed?: boolean } =
        CONNECTOR_PRESETS[r.type];
      result.relations.push(
        createConnector(doc, {
          fromId: result.classes[r.from]!,
          toId: result.classes[r.to]!,
          line: preset.line,
          start: preset.start ?? 'none',
          end: preset.end,
          dashed: preset.dashed === true,
          color: r.color ?? '',
          label: r.label ?? '',
        }),
      );
    }
  });
  return result;
}
