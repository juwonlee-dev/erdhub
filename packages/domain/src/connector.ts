import * as Y from 'yjs';
import { entitiesOf, setText, textOf } from './doc.js';
import { DomainError } from './errors.js';
import { newId } from './internal.js';
import { connectorsOf, memosOf, readMemo } from './memo.js';
import { transact } from './origin.js';
import type { Position } from './types.js';

export { connectorsOf, deleteConnectorsOf } from './memo.js';

/*
 * connectors : Y.Map<id, Y.Map> { id, fromId, toId, line, start, end, dashed, color, width,
 *                                  label: Y.Text, waypoints: {x,y}[], offset }
 * ERD 관계와 별개인 다이어그램용 선. 엔티티·메모·도형 어디든 잇는다.
 */
export const LINE_STYLES = ['straight', 'elbow', 'message'] as const;
export type LineStyle = (typeof LINE_STYLES)[number];
export const ARROW_STYLES = [
  'none',
  'filled',
  'open',
  'triangle',
  'diamond',
  'diamondFilled',
  'x',
] as const;
export type ArrowStyle = (typeof ARROW_STYLES)[number];

export interface ConnectorData {
  id: string;
  fromId: string;
  toId: string;
  line: LineStyle;
  /** 시작·끝 화살촉 */
  start: ArrowStyle;
  end: ArrowStyle;
  dashed: boolean;
  /** 선 색. 비어 있으면 테마 기본색 */
  color: string;
  width: number;
  label: string;
  /** 사용자가 꺾은 점(최대 12개) */
  waypoints: Position[];
  /** 시퀀스 메시지: 보내는 생명선 위쪽에서 메시지까지의 거리 */
  offset: number;
}

export type ConnectorInput = Pick<ConnectorData, 'fromId' | 'toId'> &
  Partial<Omit<ConnectorData, 'id' | 'fromId' | 'toId'>>;
export type ConnectorPatch = Partial<Omit<ConnectorData, 'id' | 'fromId' | 'toId'>>;

export const MAX_WAYPOINTS = 12;

/** UML 관계·시퀀스 메시지 같은 자주 쓰는 모양 */
export const CONNECTOR_PRESETS = {
  arrow: { label: '화살표', line: 'straight', end: 'filled' },
  elbow: { label: '꺾은선 화살표', line: 'elbow', end: 'filled' },
  line: { label: '선', line: 'straight', end: 'none' },
  message: { label: '메시지', line: 'message', end: 'filled' },
  reply: { label: '응답', line: 'message', end: 'open', dashed: true },
  inherit: { label: '상속(일반화)', line: 'straight', end: 'triangle' },
  realize: { label: '실체화', line: 'straight', end: 'triangle', dashed: true },
  assoc: { label: '연관', line: 'straight', end: 'open' },
  aggregate: { label: '집합', line: 'straight', start: 'diamond', end: 'none' },
  compose: { label: '합성', line: 'straight', start: 'diamondFilled', end: 'none' },
  depend: { label: '의존', line: 'straight', end: 'open', dashed: true },
} as const satisfies Record<
  string,
  { label: string; line: LineStyle; start?: ArrowStyle; end: ArrowStyle; dashed?: boolean }
>;
export type ConnectorPreset = keyof typeof CONNECTOR_PRESETS;

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

const clampWidth = (v: number) => Math.min(8, Math.max(1, Math.round(v)));
const cleanPoints = (pts: Position[]) =>
  pts.slice(0, MAX_WAYPOINTS).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));

/** 빠진 값은 기본값으로(스냅샷·복사본 호환) */
export function connectorDefaults(
  input: Partial<ConnectorData> & Pick<ConnectorData, 'fromId' | 'toId'>,
): ConnectorData {
  return {
    id: input.id ?? newId(),
    fromId: input.fromId,
    toId: input.toId,
    line: isOneOf(LINE_STYLES, input.line) ? input.line : 'straight',
    start: isOneOf(ARROW_STYLES, input.start) ? input.start : 'none',
    end: isOneOf(ARROW_STYLES, input.end) ? input.end : 'filled',
    dashed: input.dashed === true,
    color: typeof input.color === 'string' ? input.color : '',
    width: clampWidth(input.width ?? 2),
    label: typeof input.label === 'string' ? input.label.slice(0, 200) : '',
    waypoints: Array.isArray(input.waypoints) ? cleanPoints(input.waypoints) : [],
    offset: Math.max(0, Math.round(input.offset ?? 80)),
  };
}

export function readConnector(c: Y.Map<unknown>): ConnectorData {
  return connectorDefaults({
    id: c.get('id') as string,
    fromId: c.get('fromId') as string,
    toId: c.get('toId') as string,
    line: c.get('line') as LineStyle,
    start: c.get('start') as ArrowStyle,
    end: c.get('end') as ArrowStyle,
    dashed: c.get('dashed') as boolean,
    color: c.get('color') as string,
    width: c.get('width') as number,
    label: textOf(c, 'label'),
    waypoints: (c.get('waypoints') as Position[] | undefined) ?? [],
    offset: c.get('offset') as number,
  });
}

export const readConnectors = (doc: Y.Doc): ConnectorData[] =>
  [...connectorsOf(doc).values()].map(readConnector);

export function newConnectorMap(input: ConnectorData): Y.Map<unknown> {
  const d = connectorDefaults(input);
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(d)) {
    if (k === 'label') m.set(k, new Y.Text(v as string));
    else m.set(k, v);
  }
  return m;
}

const itemExists = (doc: Y.Doc, id: string) => entitiesOf(doc).has(id) || memosOf(doc).has(id);
const isSequenceItem = (doc: Y.Doc, id: string) => {
  const m = memosOf(doc).get(id);
  const shape = m && readMemo(m).shape;
  return shape === 'lifeline' || shape === 'activation';
};

export function getConnector(doc: Y.Doc, id: string): Y.Map<unknown> {
  const c = connectorsOf(doc).get(id);
  if (!c) throw new DomainError('NOT_FOUND', `커넥터를 찾을 수 없습니다: ${id}`);
  return c;
}

export function createConnector(doc: Y.Doc, input: ConnectorInput): string {
  for (const id of [input.fromId, input.toId])
    if (!itemExists(doc, id)) throw new DomainError('NOT_FOUND', `항목을 찾을 수 없습니다: ${id}`);
  const d = connectorDefaults(input);
  if (d.line === 'message') {
    if (!isSequenceItem(doc, d.fromId) || !isSequenceItem(doc, d.toId))
      throw new DomainError(
        'INVALID_CONNECTOR',
        '메시지는 생명선이나 활성 구간끼리만 이을 수 있습니다.',
      );
  } else if (d.fromId === d.toId) {
    throw new DomainError('INVALID_CONNECTOR', '같은 항목끼리는 이을 수 없습니다.');
  }
  transact(doc, { action: 'connector.create' }, () =>
    connectorsOf(doc).set(d.id, newConnectorMap(d)),
  );
  return d.id;
}

export function updateConnector(doc: Y.Doc, id: string, patch: ConnectorPatch): void {
  const c = getConnector(doc, id);
  transact(doc, { action: 'connector.update' }, () => {
    if (patch.line !== undefined && isOneOf(LINE_STYLES, patch.line)) c.set('line', patch.line);
    if (patch.start !== undefined && isOneOf(ARROW_STYLES, patch.start))
      c.set('start', patch.start);
    if (patch.end !== undefined && isOneOf(ARROW_STYLES, patch.end)) c.set('end', patch.end);
    if (patch.dashed !== undefined) c.set('dashed', patch.dashed);
    if (patch.color !== undefined) c.set('color', patch.color);
    if (patch.width !== undefined) c.set('width', clampWidth(patch.width));
    if (patch.label !== undefined) setText(c, 'label', patch.label.slice(0, 200));
    if (patch.waypoints !== undefined) c.set('waypoints', cleanPoints(patch.waypoints));
    if (patch.offset !== undefined) c.set('offset', Math.max(0, Math.round(patch.offset)));
  });
}

export function deleteConnector(doc: Y.Doc, id: string): void {
  getConnector(doc, id);
  transact(doc, { action: 'connector.delete' }, () => connectorsOf(doc).delete(id));
}
