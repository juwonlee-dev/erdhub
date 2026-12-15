import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { addColumn } from './column.js';
import { entitiesOf, relationsOf, toPlain } from './doc.js';
import { assignDomainByName } from './domain.js';
import { createEntity } from './entity.js';
import { createIndex } from './indexes.js';
import { copyItems, deleteItems, moveItems, pasteItems } from './items.js';
import { createMemo, memosOf, readMemos } from './memo.js';
import { DomainOrigin } from './origin.js';
import { createRelation } from './relation.js';
import { col, entity, newDoc, table } from './test-helpers.js';

const undoOf = (doc: Y.Doc) =>
  new Y.UndoManager([entitiesOf(doc), relationsOf(doc), memosOf(doc)], {
    trackedOrigins: new Set([DomainOrigin]),
    captureTimeout: 0,
  });

function shop(doc: Y.Doc) {
  const member = table(doc, 'member', ['member_id'], ['email']);
  const orders = table(doc, 'orders', ['order_id']);
  const rel = createRelation(doc, {
    parentId: member,
    childId: orders,
    identifying: false,
    cardinality: 'ZERO_OR_MANY',
  });
  return { member, orders, rel };
}

describe('moveItems', () => {
  it('엔티티·메모 이동이 Undo 한 번으로 되돌아간다', () => {
    const doc = newDoc();
    const e = createEntity(doc, { position: { x: 0, y: 0 } });
    const m = createMemo(doc, { position: { x: 5, y: 5 } });
    const undo = undoOf(doc);
    moveItems(doc, { entities: { [e]: { x: 100, y: 50 } }, memos: { [m]: { x: 10, y: 20 } } });
    expect(entity(doc, e).position).toEqual({ x: 100, y: 50 });
    expect(readMemos(doc)[0]!.position).toEqual({ x: 10, y: 20 });
    undo.undo();
    expect(entity(doc, e).position).toEqual({ x: 0, y: 0 });
    expect(readMemos(doc)[0]!.position).toEqual({ x: 5, y: 5 });
  });

  it('없는 id만 있으면 아무것도 기록하지 않는다', () => {
    const doc = newDoc();
    const undo = undoOf(doc);
    moveItems(doc, { entities: { nope: { x: 1, y: 1 } } });
    moveItems(doc, {});
    expect(undo.undoStack).toHaveLength(0);
  });
});

describe('deleteItems', () => {
  it('부모·자식·메모를 함께 지우고 Undo 한 번으로 모두 복원', () => {
    const doc = newDoc();
    const { member, orders } = shop(doc);
    const m = createMemo(doc, { position: { x: 0, y: 0 }, content: '메모' });
    const before = toPlain(doc);
    const undo = undoOf(doc);
    deleteItems(doc, { entityIds: [member, orders, 'nope'], memoIds: [m] });
    expect(toPlain(doc)).toMatchObject({ entities: [], relations: [] });
    expect(readMemos(doc)).toEqual([]);
    expect(undo.undoStack).toHaveLength(1);
    undo.undo();
    expect(toPlain(doc)).toEqual(before);
    expect(readMemos(doc)[0]!.content).toBe('메모');
  });

  it('관계를 지우면 자식 FK 컬럼도 지워지고, 같은 호출의 엔티티 삭제와 충돌하지 않는다', () => {
    const doc = newDoc();
    const { member, orders, rel } = shop(doc);
    deleteItems(doc, { relationIds: [rel] });
    expect(entity(doc, orders).columns.map((c) => c.pName)).toEqual(['order_id']);
    expect(entitiesOf(doc).has(member)).toBe(true);
    const doc2 = newDoc();
    const again = shop(doc2);
    deleteItems(doc2, { relationIds: [again.rel], entityIds: [again.member] });
    expect(toPlain(doc2).relations).toEqual([]);
    expect(toPlain(doc2).entities.map((e) => e.pName)).toEqual(['orders']);
  });

  it('빈 대상이면 기록하지 않는다', () => {
    const doc = newDoc();
    const undo = undoOf(doc);
    deleteItems(doc, { entityIds: ['x'] });
    deleteItems(doc, {});
    expect(undo.undoStack).toHaveLength(0);
  });
});

describe('copyItems / pasteItems', () => {
  it('관계는 양쪽이 모두 복사된 경우만, 새 id·물리명 번호·위치 오프셋으로 붙여넣는다', () => {
    const doc = newDoc();
    const { member, orders } = shop(doc);
    const clip = copyItems(doc, { entityIds: [member, orders] });
    expect(clip.relations).toHaveLength(1);
    const undo = undoOf(doc);
    const out = pasteItems(doc, clip, { x: 20, y: 30 });
    expect(undo.undoStack).toHaveLength(1);
    const data = toPlain(doc);
    expect(data.entities.map((e) => e.pName).sort()).toEqual([
      'member',
      'member2',
      'orders',
      'orders2',
    ]);
    const [m2, o2] = out.entityIds;
    expect(entity(doc, m2!)).toMatchObject({ pName: 'member2', name: 'member2' });
    expect(entity(doc, m2!).position).toEqual({ x: 20, y: 30 });
    const rel2 = data.relations.find((r) => r.parentId === m2)!;
    expect(rel2.childId).toBe(o2);
    expect(rel2.mappings[0]!.parentColumnId).toBe(col(doc, m2!, 'member_id').id);
    expect(rel2.mappings[0]!.childColumnId).toBe(col(doc, o2!, 'member_id').id);
    undo.undo();
    expect(toPlain(doc).entities).toHaveLength(2);
  });

  it('부모 없이 자식만 복사하면 FK였던 컬럼은 일반 컬럼으로 남는다', () => {
    const doc = newDoc();
    const { orders } = shop(doc);
    const out = pasteItems(doc, copyItems(doc, { entityIds: [orders] }), { x: 0, y: 0 });
    expect(entity(doc, out.entityIds[0]!).columns.map((c) => c.pName)).toEqual([
      'order_id',
      'member_id',
    ]);
    expect(toPlain(doc).relations).toHaveLength(1);
  });

  it('도메인: 같은 이름이 있으면 연결, 없으면(다른 ERD) 만든다. 논리명이 다르면 유지', () => {
    const a = newDoc();
    const e = createEntity(a, { pName: 'member', name: '회원', position: { x: 0, y: 0 } });
    const c = addColumn(a, e, { pName: 'email', type: 'VARCHAR(100)' });
    assignDomainByName(a, e, c, 'EMAIL');
    createIndex(a, e, { columnIds: [c], name: 'IX_email' });
    const clip = copyItems(a, { entityIds: [e] });
    expect(clip.domains.map((d) => d.name)).toEqual(['EMAIL']);

    pasteItems(a, clip, { x: 0, y: 0 });
    expect(toPlain(a).domains).toHaveLength(1);
    const copy = toPlain(a).entities.find((x) => x.pName === 'member2')!;
    expect(copy.name).toBe('회원');
    expect(copy.columns[0]!.domainId).toBe(toPlain(a).domains[0]!.id);
    expect(copy.indexes[0]!.name).toBe('IX_email2');

    const b = newDoc();
    pasteItems(b, JSON.parse(JSON.stringify(clip)), { x: 0, y: 0 });
    const [dom] = toPlain(b).domains;
    expect(dom).toMatchObject({ name: 'EMAIL', type: 'VARCHAR(100)' });
    expect(toPlain(b).entities[0]!.columns[0]!.domainId).toBe(dom!.id);
  });

  it('메모를 붙여넣고, 빈 클립보드는 아무것도 하지 않는다', () => {
    const doc = newDoc();
    const m = createMemo(doc, { position: { x: 1, y: 2 }, content: 'hi', color: 'blue' });
    const out = pasteItems(doc, copyItems(doc, { memoIds: [m, 'x'] }), { x: 10, y: 10 });
    expect(out.memoIds).toHaveLength(1);
    expect(readMemos(doc).find((x) => x.id === out.memoIds[0])).toMatchObject({
      content: 'hi',
      color: 'blue',
      position: { x: 11, y: 12 },
    });
    expect(pasteItems(doc, copyItems(doc, {}), { x: 0, y: 0 })).toEqual({
      entityIds: [],
      memoIds: [],
    });
  });
});
