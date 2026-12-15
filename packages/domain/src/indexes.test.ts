import { describe, expect, it } from 'vitest';
import { deleteColumn } from './column.js';
import { toPlain } from './doc.js';
import { createIndex, deleteIndex, updateIndex } from './indexes.js';
import { loadPlain, remapIds } from './remap.js';
import { col, entity, newDoc, table } from './test-helpers.js';

describe('인덱스', () => {
  it('이름을 주지 않으면 IX_{물리명}, 다이어그램 전체에서 이름 중복 거부', () => {
    const doc = newDoc();
    const e = table(doc, 'member', ['id'], ['email', 'name']);
    const f = table(doc, 'orders', ['id']);
    createIndex(doc, e, { columnIds: [col(doc, e, 'email').id] });
    createIndex(doc, e, { columnIds: [col(doc, e, 'name').id], unique: true });
    expect(entity(doc, e).indexes.map((i) => [i.name, i.unique])).toEqual([
      ['IX_member', false],
      ['IX_member2', true],
    ]);
    expect(() =>
      createIndex(doc, f, { name: 'ix_MEMBER', columnIds: [col(doc, f, 'id').id] }),
    ).toThrow(/이미 있습니다/);
  });

  it('빈 컬럼·없는 컬럼은 거부', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['id']);
    expect(() => createIndex(doc, e, { columnIds: [] })).toThrow(/하나 이상/);
    expect(() => createIndex(doc, e, { columnIds: ['x'] })).toThrow(/찾을 수 없/);
  });

  it('수정·삭제', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['id'], ['a', 'b']);
    const ix = createIndex(doc, e, { columnIds: [col(doc, e, 'a').id] });
    updateIndex(doc, e, ix, {
      name: 'IX_AB',
      unique: true,
      columnIds: [col(doc, e, 'a').id, col(doc, e, 'b').id],
    });
    expect(entity(doc, e).indexes[0]).toMatchObject({ name: 'IX_AB', unique: true });
    expect(entity(doc, e).indexes[0]!.columnIds).toHaveLength(2);
    deleteIndex(doc, e, ix);
    expect(entity(doc, e).indexes).toEqual([]);
    expect(() => deleteIndex(doc, e, ix)).toThrow(/찾을 수 없/);
  });

  it('컬럼을 지우면 인덱스에서 빠지고, 비면 인덱스도 삭제', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['id'], ['a', 'b']);
    const a = col(doc, e, 'a').id;
    const b = col(doc, e, 'b').id;
    createIndex(doc, e, { name: 'IX_AB', columnIds: [a, b] });
    createIndex(doc, e, { name: 'IX_A', columnIds: [a] });
    deleteColumn(doc, e, a);
    expect(entity(doc, e).indexes).toEqual([
      expect.objectContaining({ name: 'IX_AB', columnIds: [b] }),
    ]);
  });

  it('id 재매핑 시 인덱스 컬럼도 따라간다', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['id'], ['a']);
    createIndex(doc, e, { name: 'IX_A', columnIds: [col(doc, e, 'a').id] });
    const copy = remapIds(toPlain(doc));
    const d2 = newDoc();
    loadPlain(d2, copy);
    const ent = toPlain(d2).entities[0]!;
    expect(ent.indexes[0]!.columnIds).toEqual([ent.columns.find((c) => c.pName === 'a')!.id]);
  });
});
