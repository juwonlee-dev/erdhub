import { describe, expect, it } from 'vitest';
import { addColumn, deleteColumn, updateColumn } from './column.js';
import { createConnector, updateConnector } from './connector.js';
import { deleteEntity, updateEntity } from './entity.js';
import { createMemo, deleteMemo, updateMemo } from './memo.js';
import { createRelation } from './relation.js';
import { snapshotOf } from './snapshot.js';
import { col, newDoc, table } from './test-helpers.js';
import { countChanges, diffVersions, withRemoved } from './version-diff.js';

function base() {
  const doc = newDoc();
  const member = table(doc, 'member', ['member_id'], ['name']);
  const orders = table(doc, 'orders', ['order_id']);
  const gone = table(doc, 'gone', ['gone_id']);
  const rel = createRelation(doc, {
    parentId: member,
    childId: gone,
    identifying: false,
    cardinality: 'ZERO_OR_MANY',
  });
  const memo = createMemo(doc, { position: { x: 0, y: 0 }, content: 'A' });
  const memo2 = createMemo(doc, { position: { x: 0, y: 0 }, content: 'B' });
  const conn = createConnector(doc, { fromId: memo, toId: memo2 });
  return { doc, member, orders, gone, rel, memo, memo2, conn, prev: snapshotOf(doc) };
}

describe('diffVersions', () => {
  it('첫 버전은 모두 추가', () => {
    const { prev, member } = base();
    const d = diffVersions(null, prev);
    expect(d.entities[member]).toBe('added');
    expect(countChanges(d).entities).toEqual({ added: 3, changed: 0, removed: 0 });
    expect(withRemoved(prev, null, d)).toBe(prev);
  });

  it('위치만 바뀐 것은 변경이 아니고, 이름·컬럼 변경과 삭제를 구분한다', () => {
    const { doc, member, orders, gone, rel, memo, memo2, conn, prev } = base();
    updateEntity(doc, orders, { position: { x: 500, y: 500 } });
    updateMemo(doc, memo2, { position: { x: 300, y: 0 }, width: 300 });
    updateConnector(doc, conn, { waypoints: [{ x: 1, y: 2 }] });
    expect(diffVersions(prev, snapshotOf(doc))).toEqual({
      entities: {},
      columns: {},
      relations: {},
      memos: {},
      connectors: {},
    });

    updateEntity(doc, orders, { name: '주문' });
    const email = addColumn(doc, member, { pName: 'email' });
    updateColumn(doc, member, col(doc, member, 'name').id, { type: 'TEXT' });
    deleteEntity(doc, gone);
    updateMemo(doc, memo, { content: 'A2' });
    deleteMemo(doc, memo2);
    const cur = snapshotOf(doc);
    const d = diffVersions(prev, cur);
    expect(d.entities).toEqual({ [orders]: 'changed', [member]: 'changed', [gone]: 'removed' });
    expect(d.columns).toEqual({
      [`${member}:${email}`]: 'added',
      [`${member}:${col(doc, member, 'name').id}`]: 'changed',
    });
    expect(d.relations[rel]).toBe('removed');
    expect(d.memos).toEqual({ [memo]: 'changed', [memo2]: 'removed' });
    expect(d.connectors[conn]).toBe('removed');

    // 지운 것은 흐리게 보여 주려고 다시 넣는다(관계는 양쪽이 있을 때만)
    const shown = withRemoved(cur, prev, d);
    expect(shown.entities.map((e) => e.id)).toContain(gone);
    expect(shown.relations.map((r) => r.id)).toContain(rel);
    expect(shown.memos.map((m) => m.id)).toContain(memo2);
  });

  it('컬럼만 지워도 엔티티가 바뀐 것', () => {
    const { doc, member, prev } = base();
    deleteColumn(doc, member, col(doc, member, 'name').id);
    const d = diffVersions(prev, snapshotOf(doc));
    expect(d.entities[member]).toBe('changed');
    expect(d.columns).toEqual({});
  });
});
