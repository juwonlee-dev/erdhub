import * as Y from 'yjs';
import { setText, textOf } from './doc.js';
import { DomainError } from './errors.js';
import { newId } from './internal.js';
import { transact, type ChangeMessage } from './origin.js';
import { isShapeType, shapeSpec, type ShapeType } from './shapes.js';
import type { MemoData, Position } from './types.js';

/*
 * memos : Y.Map<id, Y.Map>  { id, shape, content: Y.Text, color, stroke, textColor, fontSize,
 *                             rotation, variant, position: {x,y}, width, height }
 * 메모와 도형을 함께 담는다(이동·삭제·복사·정렬을 같은 경로로 처리). shape가 없으면 메모.
 */
export type YMemo = Y.Map<unknown>;
export const memosOf = (doc: Y.Doc) => doc.getMap<YMemo>('memos');

export const MEMO_MIN_SIZE = 100;
const FONT_MIN = 6;
const FONT_MAX = 200;

export interface MemoInput {
  position: Position;
  shape?: ShapeType;
  content?: string;
  color?: string;
  stroke?: string;
  textColor?: string;
  fontSize?: number;
  rotation?: number;
  variant?: string;
  width?: number;
  height?: number;
}

export type MemoPatch = Partial<Omit<MemoInput, 'shape'>>;

export function getMemo(doc: Y.Doc, id: string): YMemo {
  const m = memosOf(doc).get(id);
  if (!m) throw new DomainError('NOT_FOUND', `메모를 찾을 수 없습니다: ${id}`);
  return m;
}

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const num = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

export function readMemo(m: YMemo): MemoData {
  const raw = m.get('shape');
  const shape: ShapeType = isShapeType(raw) ? raw : 'memo';
  return {
    id: m.get('id') as string,
    shape,
    content: textOf(m, 'content'),
    color: str(m.get('color'), shapeSpec(shape).fill),
    stroke: str(m.get('stroke'), shapeSpec(shape).stroke),
    textColor: str(m.get('textColor')),
    fontSize: num(m.get('fontSize'), 14),
    rotation: num(m.get('rotation'), 0),
    variant: str(m.get('variant')),
    position: { ...(m.get('position') as Position) },
    width: m.get('width') as number,
    height: m.get('height') as number,
  };
}

export const readMemos = (doc: Y.Doc): MemoData[] => [...memosOf(doc).values()].map(readMemo);

const clampSize = (shape: ShapeType, w: number, h: number) => {
  const s = shapeSpec(shape);
  return {
    width: Math.min(10000, Math.max(s.minW, Math.round(w))),
    height: Math.min(10000, Math.max(s.minH, Math.round(h))),
  };
};
const clampFont = (v: number) => Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(v)));
const normAngle = (v: number) => ((Math.round(v) % 360) + 360) % 360;

/** 빠진 값을 도형 기본값으로 채운다(스냅샷·복사본이 옛 형식이어도 받아들이게) */
export function memoDefaults(input: Partial<MemoData> & { position: Position }): MemoData {
  const shape: ShapeType = isShapeType(input.shape) ? input.shape : 'memo';
  const s = shapeSpec(shape);
  return {
    id: input.id ?? newId(),
    shape,
    content: input.content ?? s.text ?? '',
    color: input.color ?? s.fill,
    stroke: input.stroke ?? s.stroke,
    textColor: input.textColor ?? '',
    fontSize: clampFont(input.fontSize ?? 14),
    rotation: normAngle(input.rotation ?? 0),
    variant: input.variant ?? '',
    position: { x: input.position.x, y: input.position.y },
    ...clampSize(shape, input.width ?? s.w, input.height ?? s.h),
  };
}

export function newMemoMap(input: MemoData): YMemo {
  const d = memoDefaults(input);
  const m = new Y.Map<unknown>();
  m.set('id', d.id);
  m.set('shape', d.shape);
  m.set('content', new Y.Text(d.content));
  m.set('color', d.color);
  m.set('stroke', d.stroke);
  m.set('textColor', d.textColor);
  m.set('fontSize', d.fontSize);
  m.set('rotation', d.rotation);
  m.set('variant', d.variant);
  m.set('position', { ...d.position });
  m.set('width', d.width);
  m.set('height', d.height);
  return m;
}

const message = (shape: ShapeType, op: 'create' | 'update' | 'delete'): ChangeMessage =>
  shape === 'memo'
    ? { action: `memo.${op}` }
    : { action: `shape.${op}`, shape: shapeSpec(shape).label };

/** 메모(shape 생략) 또는 도형을 만든다 */
export function createMemo(doc: Y.Doc, input: MemoInput): string {
  const shape = input.shape ?? 'memo';
  const d = memoDefaults({
    ...input,
    shape,
    ...(shape === 'memo' ? { color: input.color ?? 'yellow' } : {}),
  });
  transact(doc, message(shape, 'create'), () => memosOf(doc).set(d.id, newMemoMap(d)));
  return d.id;
}

export function updateMemo(doc: Y.Doc, id: string, patch: MemoPatch): void {
  const m = getMemo(doc, id);
  const cur = readMemo(m);
  transact(doc, message(cur.shape, 'update'), () => {
    if (patch.content !== undefined) setText(m, 'content', patch.content);
    for (const k of ['color', 'stroke', 'textColor', 'variant'] as const)
      if (patch[k] !== undefined) m.set(k, patch[k]);
    if (patch.fontSize !== undefined) m.set('fontSize', clampFont(patch.fontSize));
    if (patch.rotation !== undefined) m.set('rotation', normAngle(patch.rotation));
    if (patch.position !== undefined) m.set('position', { ...patch.position });
    if (patch.width !== undefined || patch.height !== undefined) {
      const size = clampSize(cur.shape, patch.width ?? cur.width, patch.height ?? cur.height);
      if (patch.width !== undefined) m.set('width', size.width);
      if (patch.height !== undefined) m.set('height', size.height);
    }
  });
}

export function deleteMemo(doc: Y.Doc, id: string): void {
  const m = getMemo(doc, id);
  transact(doc, message(readMemo(m).shape, 'delete'), () => {
    memosOf(doc).delete(id);
    deleteConnectorsOf(doc, [id]);
  });
}

/* ───────── 커넥터(엔티티·메모·도형 사이의 선) ───────── */
// 순환 import를 피하려고 커넥터 삭제 헬퍼는 여기 둔다(connector.ts가 다시 내보냄)
export const connectorsOf = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('connectors');

/** 항목이 지워질 때 그 항목에 붙은 커넥터도 지운다(트랜잭션 안에서 호출) */
export function deleteConnectorsOf(doc: Y.Doc, itemIds: string[]): void {
  const ids = new Set(itemIds);
  for (const [id, c] of [...connectorsOf(doc).entries()]) {
    if (ids.has(c.get('fromId') as string) || ids.has(c.get('toId') as string))
      connectorsOf(doc).delete(id);
  }
}
