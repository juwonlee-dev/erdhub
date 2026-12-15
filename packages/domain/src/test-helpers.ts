import * as Y from 'yjs';
import { addColumn } from './column.js';
import { toPlain } from './doc.js';
import { createEntity } from './entity.js';
import type { ColumnData, EntityData } from './types.js';

export function newDoc(): Y.Doc {
  return new Y.Doc();
}

export function entity(doc: Y.Doc, id: string): EntityData {
  const e = toPlain(doc).entities.find((x) => x.id === id);
  if (!e) throw new Error(`no entity ${id}`);
  return e;
}

export function col(doc: Y.Doc, entityId: string, pName: string): ColumnData {
  const c = entity(doc, entityId).columns.find((x) => x.pName === pName);
  if (!c) throw new Error(`no column ${pName}`);
  return c;
}

export const pNames = (doc: Y.Doc, entityId: string) =>
  entity(doc, entityId).columns.map((c) => c.pName);

/** PK 컬럼들을 가진 엔티티 하나를 만든다 */
export function table(doc: Y.Doc, pName: string, pks: string[], fields: string[] = []): string {
  const id = createEntity(doc, { pName, position: { x: 0, y: 0 } });
  for (const p of pks) addColumn(doc, id, { pName: p, pk: true, type: 'BIGINT' });
  for (const f of fields) addColumn(doc, id, { pName: f, type: 'VARCHAR(100)' });
  return id;
}

/** 두 문서를 서로 동기화(네트워크 왕복 흉내) */
export function sync(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}
