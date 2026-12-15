/** 자동 정렬 알고리즘. 입력은 크기를 아는 상자, 출력은 왼쪽 위 좌표 */
export interface Box {
  id: string;
  w: number;
  h: number;
}
export interface Link {
  from: string;
  to: string;
}
export type Placement = Record<string, { x: number; y: number }>;

/** 지금 자리까지 아는 상자. kind는 안의 것·붙은 것을 데리고 다니는 도형 */
export interface Item extends Box {
  x: number;
  y: number;
  kind?: 'frame' | 'lifeline' | 'activation';
}

/** o를 옮기면 i도 따라가는가: 프레임 안의 항목, 생명선에 붙은 활성 구간 */
const holds = (o: Item, i: Item) =>
  i !== o &&
  (o.kind === 'frame'
    ? i.x >= o.x && i.y >= o.y && i.x + i.w <= o.x + o.w && i.y + i.h <= o.y + o.h
    : o.kind === 'lifeline' &&
      i.kind === 'activation' &&
      Math.abs(i.x + i.w / 2 - (o.x + o.w / 2)) <= 12 &&
      i.y < o.y + o.h &&
      i.y + i.h > o.y);

/**
 * 흩어지면 안 되는 것끼리 묶는다: 프레임과 그 안의 항목, 생명선과 활성 구간, 메시지로 이어진 생명선.
 * 정렬은 묶음을 상자 하나로 보고 통째로 옮긴다. picked를 주면 고른 것과 거기 딸린 것만
 */
export function groupUnits(items: Item[], messages: Link[], picked?: Set<string>): Item[][] {
  const own = picked ? items.filter((i) => picked.has(i.id)) : items;
  const use = picked
    ? items.filter((i) => picked.has(i.id) || own.some((o) => holds(o, i)))
    : items;
  const joins = [
    ...messages,
    ...use.flatMap((o) => use.filter((i) => holds(o, i)).map((i) => ({ from: o.id, to: i.id }))),
  ];
  // 생명선 없이 활성 구간만 옮기면 자리가 어긋난다
  return clusters(use, joins).filter((u) => u.some((i) => i.kind !== 'activation'));
}

export const LAYOUTS = [
  {
    key: 'standard',
    label: '표준 그리드',
    desc: '관계가 많은 엔티티를 가운데, 이어진 것을 둘레에',
  },
  { key: 'shuffle', label: '섞은 그리드', desc: '순서를 섞어 격자로' },
  { key: 'circular', label: '원형', desc: '하나의 큰 원 위에' },
  { key: 'spiral', label: '나선형', desc: '가운데서 바깥으로' },
  { key: 'horizontal', label: '가로 흐름', desc: '왼쪽에서 오른쪽, 넘치면 줄바꿈' },
  { key: 'vertical', label: '세로 흐름', desc: '위에서 아래, 넘치면 열바꿈' },
  { key: 'grouped', label: '관계 많은 순', desc: '관계가 많은 엔티티부터 격자로' },
  { key: 'diagonal', label: '대각선', desc: '왼쪽 위에서 오른쪽 아래로 계단식' },
  { key: 'scatter', label: '흩뿌리기', desc: '무작위 위치(겹치지 않게)' },
  { key: 'layered', label: '계층형', desc: '부모 → 자식 방향으로 층을 나눠' },
  { key: 'tree', label: '트리', desc: '부모를 위, 자식을 아래로' },
  { key: 'network', label: '관계망', desc: '관계로 이어진 것끼리 가깝게, 선 길이를 고르게' },
] as const;
export type LayoutKey = (typeof LAYOUTS)[number]['key'];

const GAP = 100;
const START = 100;
/** 대각선 한 줄의 최대 높이 */
const DIAGONAL_H = 4000;

function degree(boxes: Box[], links: Link[]) {
  const d = new Map(boxes.map((b) => [b.id, 0]));
  for (const l of links) {
    if (d.has(l.from)) d.set(l.from, d.get(l.from)! + 1);
    if (d.has(l.to) && l.to !== l.from) d.set(l.to, d.get(l.to)! + 1);
  }
  return d;
}

function shuffle<T>(a: T[], random: () => number): T[] {
  const out = [...a];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** 격자: 열 너비·행 높이는 그 열·행에서 가장 큰 것 */
function grid(boxes: Box[], x0 = START, y0 = START): Placement {
  const cols = Math.max(1, Math.ceil(Math.sqrt(boxes.length)));
  const colW: number[] = [];
  const rowH: number[] = [];
  boxes.forEach((b, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    colW[c] = Math.max(colW[c] ?? 0, b.w);
    rowH[r] = Math.max(rowH[r] ?? 0, b.h);
  });
  const out: Placement = {};
  boxes.forEach((b, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    out[b.id] = {
      x: x0 + colW.slice(0, c).reduce((s, w) => s + w + GAP, 0),
      y: y0 + rowH.slice(0, r).reduce((s, h) => s + h + GAP, 0),
    };
  });
  return out;
}

/** 원 위에 중심을 놓는다(반지름은 둘레가 모자라지 않게) */
function circle(boxes: Box[], cx: number, cy: number, minR: number): Placement {
  const out: Placement = {};
  const r = Math.max(minR, boxes.reduce((s, b) => s + Math.max(b.w, b.h) + 60, 0) / (2 * Math.PI));
  boxes.forEach((b, i) => {
    const a = (2 * Math.PI * i) / boxes.length - Math.PI / 2;
    out[b.id] = { x: cx + r * Math.cos(a) - b.w / 2, y: cy + r * Math.sin(a) - b.h / 2 };
  });
  return out;
}

/** 관계로 이어진 묶음(연결 요소) */
function clusters<T extends Box>(boxes: T[], links: Link[]): T[][] {
  const next = new Map(boxes.map((b) => [b.id, [] as string[]]));
  for (const l of links) {
    next.get(l.from)?.push(l.to);
    next.get(l.to)?.push(l.from);
  }
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const seen = new Set<string>();
  const out: T[][] = [];
  for (const b of boxes) {
    if (seen.has(b.id)) continue;
    const group: T[] = [];
    const queue = [b.id];
    seen.add(b.id);
    while (queue.length) {
      const id = queue.shift()!;
      group.push(byId.get(id)!);
      for (const n of next.get(id) ?? []) {
        if (!seen.has(n) && byId.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    }
    out.push(group);
  }
  return out;
}

const bounds = (boxes: Box[], p: Placement) => {
  const xs = boxes.map((b) => p[b.id]!.x);
  const ys = boxes.map((b) => p[b.id]!.y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    r: Math.max(...boxes.map((b) => p[b.id]!.x + b.w)),
    b: Math.max(...boxes.map((b) => p[b.id]!.y + b.h)),
  };
};

/** 상자가 고리에서 차지하는 길이(긴 변). 조금 모자라 겹치는 곳은 spread가 벌린다 */
const span = (b: Box) => Math.max(b.w, b.h);

/**
 * 표준(한 묶음): 관계가 가장 많은 것을 가운데 두고, 관계를 따라 한 단계씩 바깥 고리로.
 * 각 엔티티는 부모가 받은 각도 범위 안에 놓여 이어진 것끼리 가깝고 선이 덜 엇갈린다
 */
function radial(group: Box[], links: Link[], deg: Map<string, number>): Placement {
  const ids = new Set(group.map((b) => b.id));
  const byId = new Map(group.map((b) => [b.id, b]));
  const next = new Map(group.map((b) => [b.id, [] as string[]]));
  for (const l of links) {
    if (l.from === l.to || !ids.has(l.from) || !ids.has(l.to)) continue;
    next.get(l.from)!.push(l.to);
    next.get(l.to)!.push(l.from);
  }
  const hub = [...group].sort((a, b) => deg.get(b.id)! - deg.get(a.id)!)[0]!;
  // BFS 나무: 관계가 많은 이웃부터
  const kids = new Map<string, string[]>();
  const depth = new Map([[hub.id, 0]]);
  const queue = [hub.id];
  while (queue.length) {
    const id = queue.shift()!;
    const list = [...new Set(next.get(id))]
      .filter((n) => !depth.has(n))
      .sort((a, b) => deg.get(b)! - deg.get(a)!);
    for (const n of list) depth.set(n, depth.get(id)! + 1);
    kids.set(id, list);
    queue.push(...list);
  }
  const weight = new Map<string, number>();
  const weigh = (id: string): number => {
    const w = Math.max(
      span(byId.get(id)!),
      (kids.get(id) ?? []).reduce((s, k) => s + weigh(k), 0),
    );
    weight.set(id, w);
    return w;
  };
  weigh(hub.id);
  // 각도 범위 나누기
  const wedge = new Map<string, [number, number]>();
  const split = (id: string, a0: number, a1: number) => {
    wedge.set(id, [a0, a1]);
    const list = kids.get(id) ?? [];
    const total = list.reduce((s, k) => s + weight.get(k)!, 0);
    let a = a0;
    for (const k of list) {
      const da = ((a1 - a0) * weight.get(k)!) / total;
      split(k, a, a + da);
      a += da;
    }
  };
  split(hub.id, -Math.PI / 2, (3 * Math.PI) / 2);
  // 고리 반지름: 앞 고리와 겹치지 않고, 각자 받은 호에 들어갈 만큼
  const maxDepth = Math.max(...depth.values());
  const radius = [0];
  for (let d = 1; d <= maxDepth; d++) {
    const ring = group.filter((b) => depth.get(b.id) === d);
    const inner = group.filter((b) => depth.get(b.id) === d - 1);
    let r = radius[d - 1]! + (Math.max(...inner.map(span)) + Math.max(...ring.map(span))) / 2 + 60;
    for (const b of ring) {
      const [a0, a1] = wedge.get(b.id)!;
      r = Math.max(r, (span(b) * 0.8) / (a1 - a0));
    }
    radius.push(r);
  }
  const out: Placement = {};
  for (const b of group) {
    const [a0, a1] = wedge.get(b.id)!;
    const a = (a0 + a1) / 2;
    const r = radius[depth.get(b.id) ?? 0]!;
    out[b.id] = { x: r * Math.cos(a) - b.w / 2, y: r * Math.sin(a) - b.h / 2 };
  }
  return out;
}

/** ELK를 한 번 돌린다(시작 위치를 주면 그 배치를 다듬는다) */
async function runElk(
  options: Record<string, string>,
  boxes: Box[],
  links: Link[],
  start?: Placement,
): Promise<Placement> {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const ids = new Set(boxes.map((b) => b.id));
  const res = await new ELK().layout({
    id: 'root',
    layoutOptions: options,
    children: boxes.map((b) => ({
      id: b.id,
      width: b.w,
      height: b.h,
      ...(start ? { x: start[b.id]!.x, y: start[b.id]!.y } : {}),
    })),
    edges: links
      .filter((l) => l.from !== l.to && ids.has(l.from) && ids.has(l.to))
      .map((l, i) => ({ id: `e${i}`, sources: [l.from], targets: [l.to] })),
  });
  const out: Placement = {};
  for (const c of res.children ?? []) out[c.id] = { x: c.x ?? 0, y: c.y ?? 0 };
  return out;
}

/** 모양은 지키면서 겹친 것만 벌린다(ELK sporeOverlap) */
const spread = (boxes: Box[], links: Link[], p: Placement) =>
  runElk({ 'elk.algorithm': 'sporeOverlap', 'elk.spacing.nodeNode': '40' }, boxes, links, p);

/**
 * 관계로 이어진 묶음마다 배치하고 큰 묶음부터 줄지어 놓는다.
 * 관계가 없는 엔티티는 맨 아래에 이름순 격자로 모은다
 */
async function byClusters(
  boxes: Box[],
  links: Link[],
  place: (group: Box[]) => Promise<Placement>,
): Promise<Placement> {
  const groups = clusters(boxes, links);
  const singles = groups.filter((g) => g.length === 1).map((g) => g[0]!);
  const blocks = await Promise.all(
    groups
      .filter((g) => g.length > 1)
      .sort((a, b) => b.length - a.length)
      .map(async (g) => {
        const local = await place(g);
        return { boxes: g, local, b: bounds(g, local) };
      }),
  );
  const total = blocks.reduce((s, k) => s + (k.b.r - k.b.x + GAP) * (k.b.b - k.b.y + GAP), 0);
  const maxW = Math.max(1600, Math.sqrt(total) * 1.4);
  const out: Placement = {};
  let x = START;
  let y = START;
  let rowH = 0;
  let right = START;
  for (const k of blocks) {
    const w = k.b.r - k.b.x;
    const h = k.b.b - k.b.y;
    if (x > START && x + w > START + maxW) {
      x = START;
      y += rowH + GAP;
      rowH = 0;
    }
    for (const bx of k.boxes) {
      const p = k.local[bx.id]!;
      out[bx.id] = { x: x + p.x - k.b.x, y: y + p.y - k.b.y };
    }
    x += w + GAP;
    right = Math.max(right, x - GAP);
    rowH = Math.max(rowH, h);
  }
  Object.assign(out, belowRow(singles, blocks.length ? y + rowH + GAP * 1.5 : START, right));
  return out;
}

/** 관계 없는 엔티티를 아래쪽에 줄지어(위쪽 그림 너비에 맞춰 줄바꿈) */
function belowRow(singles: Box[], top: number, right: number): Placement {
  const limit = Math.max(right, START + 1200);
  const out: Placement = {};
  let x = START;
  let y = top;
  let rowH = 0;
  for (const b of singles) {
    if (x > START && x + b.w > limit) {
      x = START;
      y += rowH + GAP / 2;
      rowH = 0;
    }
    out[b.id] = { x, y };
    x += b.w + GAP / 2;
    rowH = Math.max(rowH, b.h);
  }
  return out;
}

/** 관계 있는 것만 ELK로, 관계 없는 것은 아래 줄로 */
async function withSinglesBelow(
  boxes: Box[],
  links: Link[],
  place: (connected: Box[]) => Promise<Placement>,
): Promise<Placement> {
  const deg = degree(
    boxes,
    links.filter((l) => l.from !== l.to),
  );
  const connected = boxes.filter((b) => deg.get(b.id)! > 0);
  const singles = boxes.filter((b) => deg.get(b.id) === 0);
  if (!connected.length) return belowRow(singles, START, START);
  const p = normalize(connected, await place(connected));
  const b = bounds(connected, p);
  return { ...p, ...belowRow(singles, b.b + GAP * 1.5, b.r) };
}

function flow(boxes: Box[], horizontal: boolean): Placement {
  const area = boxes.reduce((s, b) => s + (b.w + GAP) * (b.h + GAP), 0);
  const limit = Math.max(1600, Math.sqrt(area) * 1.5);
  const out: Placement = {};
  let main = START;
  let cross = START;
  let line = 0;
  for (const b of boxes) {
    const along = horizontal ? b.w : b.h;
    const across = horizontal ? b.h : b.w;
    if (main > START && main + along > START + limit) {
      main = START;
      cross += line + GAP;
      line = 0;
    }
    out[b.id] = horizontal ? { x: main, y: cross } : { x: cross, y: main };
    main += along + GAP;
    line = Math.max(line, across);
  }
  return out;
}

/** 겹치면 아래로 밀어낸다(여유 20px) */
export function removeOverlaps(boxes: Box[], p: Placement, margin = 20): Placement {
  const out: Placement = Object.fromEntries(boxes.map((b) => [b.id, { ...p[b.id]! }]));
  const order = [...boxes].sort(
    (a, b) => out[a.id]!.y - out[b.id]!.y || out[a.id]!.x - out[b.id]!.x,
  );
  const placed: Box[] = [];
  for (const b of order) {
    const me = out[b.id]!;
    for (let tries = 0; tries < 200; tries++) {
      const hit = placed.find((o) => {
        const q = out[o.id]!;
        return (
          me.x < q.x + o.w + margin &&
          q.x < me.x + b.w + margin &&
          me.y < q.y + o.h + margin &&
          q.y < me.y + b.h + margin
        );
      });
      if (!hit) break;
      me.y = out[hit.id]!.y + hit.h + margin;
    }
    placed.push(b);
  }
  return out;
}

/** 전체를 (START, START)에서 시작하도록 옮긴다 */
function normalize(boxes: Box[], p: Placement): Placement {
  if (!boxes.length) return p;
  const b = bounds(boxes, p);
  const out: Placement = {};
  for (const x of boxes) {
    out[x.id] = {
      x: Math.round(p[x.id]!.x - b.x + START),
      y: Math.round(p[x.id]!.y - b.y + START),
    };
  }
  return out;
}

/** 계층형에서 줄을 접기 시작하는 엔티티 수(적으면 한 줄이 보기 좋다) */
const WRAP_FROM = 8;

const layered = (boxes: Box[], links: Link[], direction: 'RIGHT' | 'DOWN') =>
  runElk(
    {
      'elk.algorithm': 'layered',
      'elk.direction': direction,
      'elk.spacing.nodeNode': '60',
      'elk.layered.spacing.nodeNodeBetweenLayers': direction === 'RIGHT' ? '120' : '100',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.separateConnectedComponents': 'true',
      // 큰 ERD에서 긴 사슬이 한 줄로 끝없이 늘어나지 않게 화면 비율에 맞춰 접는다
      ...(boxes.length >= WRAP_FROM
        ? { 'elk.layered.wrapping.strategy': 'MULTI_EDGE', 'elk.aspectRatio': '1.6' }
        : {}),
    },
    boxes,
    links,
  );

export async function computeLayout(
  key: LayoutKey,
  boxes: Box[],
  links: Link[],
  random: () => number = Math.random,
): Promise<Placement> {
  if (!boxes.length) return {};
  let p: Placement;
  switch (key) {
    case 'standard': {
      const deg = degree(boxes, links);
      p = await byClusters(boxes, links, (g) => spread(g, links, radial(g, links, deg)));
      break;
    }
    case 'shuffle':
      p = grid(shuffle(boxes, random));
      break;
    case 'circular': {
      const r = Math.max(boxes.reduce((s, b) => s + b.w + GAP, 0) / (2 * Math.PI), 600);
      p = removeOverlaps(boxes, circle(boxes, r, r, r));
      break;
    }
    case 'spiral': {
      // 상자 대각선 길이만큼 호를 따라 나아가고, 한 바퀴 돌면 그만큼 바깥으로(간격이 고르다)
      p = {};
      let a = 0;
      let r = 400;
      for (const b of boxes) {
        p[b.id] = { x: r * Math.cos(a) - b.w / 2, y: r * Math.sin(a) - b.h / 2 };
        const step = Math.hypot(b.w, b.h) + GAP;
        const turn = step / r;
        a += turn;
        r += (step * turn) / (2 * Math.PI);
      }
      p = removeOverlaps(boxes, p);
      break;
    }
    case 'horizontal':
      p = flow(boxes, true);
      break;
    case 'vertical':
      p = flow(boxes, false);
      break;
    case 'grouped': {
      const deg = degree(boxes, links);
      p = grid([...boxes].sort((a, b) => deg.get(b.id)! - deg.get(a.id)!));
      break;
    }
    case 'diagonal': {
      // 오른쪽 아래로 한 칸씩. 높이가 DIAGONAL_H를 넘으면 옆에 나란한 대각선을 하나 더
      p = {};
      const avgH = boxes.reduce((s, b) => s + b.h + GAP, 0) / boxes.length;
      const per = Math.max(3, Math.floor(DIAGONAL_H / avgH));
      const stepX = Math.max(...boxes.map((b) => b.w)) + GAP;
      let y = 0;
      for (let row = 0; row < Math.min(per, boxes.length); row++) {
        const line = boxes.filter((_, i) => i % per === row);
        line.forEach((b, band) => (p[b.id] = { x: (row + band) * stepX, y }));
        y += Math.max(...line.map((b) => b.h)) + GAP;
      }
      break;
    }
    case 'scatter': {
      const area = boxes.reduce((s, b) => s + (b.w + GAP) * (b.h + GAP), 0) * 2;
      const side = Math.sqrt(area);
      p = Object.fromEntries(
        boxes.map((b) => [b.id, { x: random() * side, y: random() * side * 0.7 }]),
      );
      p = removeOverlaps(boxes, p);
      break;
    }
    case 'layered':
      p = await withSinglesBelow(boxes, links, (c) => layered(c, links, 'RIGHT'));
      break;
    case 'tree':
      p = await withSinglesBelow(boxes, links, (c) => layered(c, links, 'DOWN'));
      break;
    case 'network': {
      // 선 길이 목표: 엔티티 크기의 평균쯤
      const len = boxes.reduce((s, b) => s + span(b), 0) / boxes.length + 80;
      p = await byClusters(boxes, links, async (g) =>
        spread(
          g,
          links,
          await runElk(
            { 'elk.algorithm': 'stress', 'elk.stress.desiredEdgeLength': String(Math.round(len)) },
            g,
            links,
          ),
        ),
      );
      break;
    }
  }
  return normalize(boxes, p);
}
