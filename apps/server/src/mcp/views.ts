import {
  domainsOf,
  estimateSize,
  memosOf,
  occupiedBoxes,
  readConnector,
  readDomain,
  readMemo,
  readRelation,
  relationsOf,
  toPlain,
  type ConnectorData,
  type EntityData,
  type MemoData,
  type Position,
} from '@erdhub/domain';
import type * as Y from 'yjs';

/*
 * MCP 응답 형태. 이름을 바꾸면 이미 연결해 쓰는 프롬프트·스킬이 깨진다.
 */

/** 도구가 사용자에게 돌려줄 오류(isError 결과로 바뀐다) */
export class ToolError extends Error {}

/* ───────── 색 ───────── */

/** 엔티티 기본 10색(웹 팔레트와 같은 이름) */
const ENTITY_COLORS = [
  'default',
  'blue',
  'cyan',
  'green',
  'yellow',
  'orange',
  'brown',
  'red',
  'magenta',
  'purple',
];
/** 이름으로 받는 확장 색 → hex */
const EXTENDED_COLORS: Record<string, string> = {
  'red-mid': '#e05a4f',
  'red-deep': '#b53229',
  'red-dark': '#7f1d1d',
  'orange-mid': '#ec8b3a',
  'orange-deep': '#c2621a',
  'orange-dark': '#7c3a10',
  'yellow-mid': '#d4b106',
  'yellow-deep': '#a68a00',
  'yellow-dark': '#6b5900',
  'green-mid': '#3fae6a',
  'green-deep': '#1f7a45',
  'green-dark': '#14532d',
  'teal-mid': '#2bb3a3',
  'teal-deep': '#138a7d',
  'teal-dark': '#115e59',
  'blue-mid': '#4a8fe0',
  'blue-deep': '#1f5fae',
  'blue-dark': '#1e3a8a',
  'purple-mid': '#9b6ad6',
  'purple-deep': '#6d3fb0',
  'purple-dark': '#4c1d95',
  'pink-mid': '#e06aa8',
  'pink-deep': '#b83c7f',
  'pink-dark': '#831843',
  gray: '#6b7280',
  charcoal: '#374151',
};
export const TABLE_COLOR_NAMES = [...ENTITY_COLORS, ...Object.keys(EXTENDED_COLORS)];
/** 메모 색(웹 팔레트와 같은 이름) */
export const MEMO_COLOR_NAMES = [
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'blue',
  'teal',
  'green',
  'gray',
];
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** 엔티티 색: 팔레트 이름 또는 hex(#rgb, #rrggbb) */
export function tableColor(value: string): string {
  const v = value.trim();
  if (ENTITY_COLORS.includes(v) || HEX.test(v)) return v;
  const ext = EXTENDED_COLORS[v];
  if (ext) return ext;
  throw new ToolError(
    `알 수 없는 색입니다: ${value}. 팔레트 이름(${ENTITY_COLORS.join(', ')} 등)이나 #RRGGBB를 쓰세요.`,
  );
}

export function memoColor(value: string): string {
  const v = value.trim();
  if (MEMO_COLOR_NAMES.includes(v) || HEX.test(v)) return v;
  throw new ToolError(
    `알 수 없는 메모 색입니다: ${value}. ${MEMO_COLOR_NAMES.join(', ')} 또는 #RRGGBB를 쓰세요.`,
  );
}

/* ───────── 배치 ───────── */

const snap = (v: number) => Math.round(v / 10) * 10;
const GAP = 40;

/**
 * 새 항목 자리. 원하는 자리가 비어 있으면 그대로(10px 맞춤), 아니면 왼쪽 위부터 훑어
 * 다른 엔티티·메모·도형과 겹치지 않는 첫 자리.
 */
export function placeBox(doc: Y.Doc, size: { w: number; h: number }, wanted?: Position): Position {
  const boxes = occupiedBoxes(doc);
  const free = (x: number, y: number) =>
    boxes.every(
      (b) =>
        x + size.w + GAP <= b.x ||
        b.x + b.w + GAP <= x ||
        y + size.h + GAP <= b.y ||
        b.y + b.h + GAP <= y,
    );
  if (wanted) {
    const p = { x: snap(wanted.x), y: snap(wanted.y) };
    if (free(p.x, p.y)) return p;
  }
  const width = Math.max(1600, ...boxes.map((b) => b.x + b.w));
  for (let y = 100; ; y += GAP)
    for (let x = 100; x + size.w <= width; x += GAP) if (free(x, y)) return { x, y };
}

/** 새 엔티티 자리(크기는 컬럼 수로 추정) */
export const placeTable = (doc: Y.Doc, columnCount: number, wanted?: Position) =>
  placeBox(doc, estimateSize({ columns: { length: columnCount } } as EntityData), wanted);

/* ───────── 응답 형태 ───────── */

export function tableView(e: EntityData, doc: Y.Doc) {
  const domains = new Map([...domainsOf(doc).values()].map((d) => [d.get('id'), readDomain(d)]));
  // 자식 FK 컬럼 → 관계 id
  const relOf = new Map<string, string>();
  for (const r of relationsOf(doc).values()) {
    const rel = readRelation(r);
    if (rel.childId === e.id) for (const m of rel.mappings) relOf.set(m.childColumnId, rel.id);
  }
  const pNameOf = new Map(e.columns.map((c) => [c.id, c.pName]));
  return {
    id: e.id,
    name: e.name,
    pName: e.pName,
    comment: e.comment,
    color: e.color,
    position: e.position,
    columns: e.columns.map((c) => ({
      id: c.id,
      name: c.name,
      pName: c.pName,
      type: c.type,
      domain: (c.domainId && domains.get(c.domainId)?.name) || null,
      defaultValue: c.default,
      notNull: !c.nullable,
      pk: c.pk,
      fk: relOf.has(c.id),
      relGroupId: relOf.get(c.id) ?? null,
      unique: c.unique,
      autoIncrement: c.autoIncrement,
      comment: c.comment,
    })),
    indexes: e.indexes.map((i) => ({
      id: i.id,
      name: i.name,
      unique: i.unique,
      columns: i.columnIds.map((id) => pNameOf.get(id) ?? id),
    })),
  };
}

export function relationViews(doc: Y.Doc) {
  const { entities, relations } = toPlain(doc);
  const pName = new Map(entities.map((e) => [e.id, e.pName]));
  return relations.map((r) => ({
    relGroupId: r.id,
    parentTableId: r.parentId,
    parent: pName.get(r.parentId) ?? '',
    childTableId: r.childId,
    child: pName.get(r.childId) ?? '',
    identifying: r.identifying,
    cardinality: r.cardinality,
    columns: r.mappings,
  }));
}

export const memoView = (m: MemoData) => ({
  id: m.id,
  content: m.content,
  color: m.color,
  position: m.position,
  size: { width: m.width, height: m.height },
});

/** 우리 'fragment' 도형은 MCP에서 frame + fragmentType으로 보인다 */
export function shapeView(m: MemoData) {
  return {
    id: m.id,
    shapeType: m.shape === 'fragment' ? 'frame' : m.shape,
    text: m.content,
    position: m.position,
    size: { width: m.width, height: m.height },
    color: m.color,
    strokeColor: m.stroke,
    textColor: m.textColor,
    fontSize: m.fontSize,
    rotation: m.rotation,
    ...(m.shape === 'fragment' ? { fragmentType: m.variant || 'alt' } : {}),
    ...(m.shape === 'lifeline' ? { lifelineKind: m.variant || 'participant' } : {}),
  };
}

/** 메시지의 세로 위치(캔버스 좌표): 보내는 쪽 위에서 offset(머리 높이 아래로는 못 감) */
const MESSAGE_MIN_OFFSET = 54;
export function messageY(doc: Y.Doc, c: ConnectorData): number {
  const from = memosOf(doc).get(c.fromId);
  return (from ? readMemo(from).position.y : 0) + Math.max(MESSAGE_MIN_OFFSET, c.offset);
}

export function connectorView(doc: Y.Doc, c: ConnectorData) {
  return {
    id: c.id,
    from: c.fromId,
    to: c.toId,
    lineStyle: c.line,
    arrowStart: c.start === 'none' ? 'none' : 'arrow',
    arrowEnd: c.end === 'none' ? 'none' : 'arrow',
    ...(c.start !== 'none' ? { startStyle: c.start } : {}),
    ...(c.end !== 'none' ? { arrowStyle: c.end } : {}),
    dashed: c.dashed,
    color: c.color,
    lineWidth: c.width,
    label: c.label,
    ...(c.line === 'message' ? { y: messageY(doc, c) } : { waypoints: c.waypoints }),
  };
}

export const connectorViews = (doc: Y.Doc, list: Y.Map<unknown>[]) =>
  list.map((c) => connectorView(doc, readConnector(c)));
