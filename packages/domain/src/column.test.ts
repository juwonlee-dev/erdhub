import { describe, expect, it } from 'vitest';
import { addColumn, deleteColumn, moveColumn, setColumnPk, updateColumn } from './column.js';
import { toPlain } from './doc.js';
import { createDomain } from './domain.js';
import { createEntity } from './entity.js';
import { createRelation } from './relation.js';
import { col, entity, newDoc, pNames, table } from './test-helpers.js';

describe('addColumn', () => {
  it('이름을 주지 않으면 Field/Field2, PK는 Key', () => {
    const doc = newDoc();
    const e = createEntity(doc, { pName: 't', position: { x: 0, y: 0 } });
    addColumn(doc, e);
    addColumn(doc, e);
    addColumn(doc, e, { pk: true });
    expect(pNames(doc, e)).toEqual(['Key', 'Field', 'Field2']);
    expect(col(doc, e, 'Field')).toMatchObject({ name: 'Field', nullable: true, pk: false });
  });

  it('PK는 항상 NOT NULL, NULL 허용 PK 요청은 거부', () => {
    const doc = newDoc();
    const e = createEntity(doc, { pName: 't', position: { x: 0, y: 0 } });
    addColumn(doc, e, { pName: 'id', pk: true });
    expect(col(doc, e, 'id').nullable).toBe(false);
    expect(() => addColumn(doc, e, { pName: 'id2', pk: true, nullable: true })).toThrow(
      /NULL을 허용할 수 없/,
    );
  });

  it('같은 엔티티 안 물리명 중복은 거부(대소문자 무시)', () => {
    const doc = newDoc();
    const e = table(doc, 'member', ['id'], ['email']);
    expect(() => addColumn(doc, e, { pName: 'EMAIL' })).toThrow(/이미 있습니다/);
  });

  it('표시 순서는 PK 먼저, 나중에 추가한 PK는 PK 묶음 끝', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['a'], ['x', 'y']);
    addColumn(doc, e, { pName: 'b', pk: true });
    expect(pNames(doc, e)).toEqual(['a', 'b', 'x', 'y']);
  });

  it('도메인을 주면 타입·기본값은 도메인 값', () => {
    const doc = newDoc();
    const d = createDomain(doc, { name: 'name50', type: 'VARCHAR(50)', default: "''" });
    const e = table(doc, 't', ['id']);
    addColumn(doc, e, { pName: 'name', domainId: d, type: 'TEXT' });
    expect(col(doc, e, 'name')).toMatchObject({ domainId: d, type: 'VARCHAR(50)', default: "''" });
  });

  it('부모에 PK를 추가하면 식별 관계 자식에 FK가 자동 추가된다', () => {
    const doc = newDoc();
    const orders = table(doc, 'orders', ['order_id']);
    const item = table(doc, 'order_item', ['seq']);
    createRelation(doc, {
      parentId: orders,
      childId: item,
      identifying: true,
      cardinality: 'MANY',
    });
    addColumn(doc, orders, { pk: true });
    expect(pNames(doc, item)).toEqual(['seq', 'order_id', 'Key']);
    expect(col(doc, item, 'Key').pk).toBe(true);
    expect(toPlain(doc).relations[0]!.mappings).toHaveLength(2);
  });

  it('비식별 자식에는 일반 컬럼으로, 식별 사슬이면 손자까지 전파', () => {
    const doc = newDoc();
    const a = table(doc, 'a', ['a_id']);
    const b = table(doc, 'b', ['b_id']);
    const c = table(doc, 'c', ['c_id']);
    const n = table(doc, 'n', ['n_id']);
    createRelation(doc, { parentId: a, childId: b, identifying: true, cardinality: 'MANY' });
    createRelation(doc, { parentId: b, childId: c, identifying: true, cardinality: 'MANY' });
    createRelation(doc, { parentId: a, childId: n, identifying: false, cardinality: 'MANY' });
    addColumn(doc, a, { pName: 'a_no', pk: true });
    expect(pNames(doc, c)).toEqual(['c_id', 'b_id', 'a_id', 'a_no']);
    expect(col(doc, n, 'a_no').pk).toBe(false);
  });
});

describe('updateColumn', () => {
  it('속성을 바꾸고 물리명 중복은 거부', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['id'], ['name']);
    const id = col(doc, e, 'name').id;
    updateColumn(doc, e, id, { name: '이름', type: 'VARCHAR(30)', unique: true, comment: 'c' });
    expect(col(doc, e, 'name')).toMatchObject({ name: '이름', type: 'VARCHAR(30)', unique: true });
    expect(() => updateColumn(doc, e, id, { pName: 'ID' })).toThrow(/이미 있습니다/);
  });

  it('PK를 NULL 허용으로 바꿀 수 없다', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['id']);
    expect(() => updateColumn(doc, e, col(doc, e, 'id').id, { nullable: true })).toThrow();
  });
});

describe('setColumnPk', () => {
  it('일반 컬럼을 PK로 올리면 NOT NULL이 되고 자식에 전파', () => {
    const doc = newDoc();
    const p = table(doc, 'p', ['id'], ['code']);
    const c = table(doc, 'c', ['cid']);
    createRelation(doc, { parentId: p, childId: c, identifying: false, cardinality: 'MANY' });
    setColumnPk(doc, p, col(doc, p, 'code').id, true);
    expect(pNames(doc, p)).toEqual(['id', 'code']);
    expect(col(doc, p, 'code')).toMatchObject({ pk: true, nullable: false });
    expect(pNames(doc, c)).toEqual(['cid', 'id', 'code']);
  });

  it('PK를 해제하면 자식·손자의 FK가 연쇄 삭제된다', () => {
    const doc = newDoc();
    const a = table(doc, 'a', ['a_id', 'a_no']);
    const b = table(doc, 'b', ['b_id']);
    const c = table(doc, 'c', ['c_id']);
    createRelation(doc, { parentId: a, childId: b, identifying: true, cardinality: 'MANY' });
    createRelation(doc, { parentId: b, childId: c, identifying: true, cardinality: 'MANY' });
    setColumnPk(doc, a, col(doc, a, 'a_no').id, false);
    expect(pNames(doc, a)).toEqual(['a_id', 'a_no']);
    expect(col(doc, a, 'a_no').pk).toBe(false);
    expect(pNames(doc, b)).toEqual(['b_id', 'a_id']);
    expect(pNames(doc, c)).toEqual(['c_id', 'b_id', 'a_id']);
  });

  it('해제한 PK는 일반 컬럼 맨 앞으로 간다', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['a', 'b'], ['x']);
    setColumnPk(doc, e, col(doc, e, 'b').id, false);
    expect(pNames(doc, e)).toEqual(['a', 'b', 'x']);
    expect(col(doc, e, 'b').pk).toBe(false);
  });

  it('FK 컬럼의 PK 여부는 직접 바꿀 수 없다', () => {
    const doc = newDoc();
    const p = table(doc, 'p', ['id']);
    const c = table(doc, 'c', ['cid']);
    createRelation(doc, { parentId: p, childId: c, identifying: false, cardinality: 'MANY' });
    expect(() => setColumnPk(doc, c, col(doc, c, 'id').id, true)).toThrow(/식별\/비식별/);
  });
});

describe('deleteColumn', () => {
  it('FK 컬럼을 지우면 그 관계의 FK 전체와 관계가 사라진다', () => {
    const doc = newDoc();
    const p = table(doc, 'p', ['k1', 'k2']);
    const c = table(doc, 'c', ['cid']);
    createRelation(doc, { parentId: p, childId: c, identifying: false, cardinality: 'MANY' });
    deleteColumn(doc, c, col(doc, c, 'k1').id);
    expect(pNames(doc, c)).toEqual(['cid']);
    expect(toPlain(doc).relations).toHaveLength(0);
  });

  it('PK를 지우면 자식 FK도 지워지고, 매핑이 남지 않은 관계는 사라진다', () => {
    const doc = newDoc();
    const p = table(doc, 'p', ['id']);
    const c = table(doc, 'c', ['cid']);
    createRelation(doc, { parentId: p, childId: c, identifying: true, cardinality: 'MANY' });
    deleteColumn(doc, p, col(doc, p, 'id').id);
    expect(pNames(doc, c)).toEqual(['cid']);
    expect(toPlain(doc).relations).toHaveLength(0);
  });

  it('복합 PK 중 하나만 지우면 관계는 남고 해당 FK만 사라진다', () => {
    const doc = newDoc();
    const p = table(doc, 'p', ['k1', 'k2']);
    const c = table(doc, 'c', ['cid']);
    createRelation(doc, { parentId: p, childId: c, identifying: true, cardinality: 'MANY' });
    deleteColumn(doc, p, col(doc, p, 'k2').id);
    expect(pNames(doc, c)).toEqual(['cid', 'k1']);
    expect(toPlain(doc).relations[0]!.mappings).toHaveLength(1);
  });
});

describe('moveColumn', () => {
  it('같은 묶음 안에서 위치를 옮긴다', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['id'], ['a', 'b', 'c']);
    moveColumn(doc, e, col(doc, e, 'c').id, 0);
    expect(pNames(doc, e)).toEqual(['id', 'c', 'a', 'b']);
    moveColumn(doc, e, col(doc, e, 'c').id, 99);
    expect(pNames(doc, e)).toEqual(['id', 'a', 'b', 'c']);
    moveColumn(doc, e, col(doc, e, 'a').id, 1);
    expect(entity(doc, e).columns.map((c) => c.pName)).toEqual(['id', 'b', 'a', 'c']);
  });
});
