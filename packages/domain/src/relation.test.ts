import { describe, expect, it } from 'vitest';
import { addColumn } from './column.js';
import { toPlain } from './doc.js';
import { createEntity } from './entity.js';
import { createRelation, deleteRelation, updateRelation } from './relation.js';
import { col, newDoc, pNames, table } from './test-helpers.js';

describe('createRelation', () => {
  it('부모 PK를 이름·타입·도메인·코멘트 그대로 자식 FK로 복제한다', () => {
    const doc = newDoc();
    const member = table(doc, 'member', []);
    addColumn(doc, member, {
      name: '회원ID',
      pName: 'member_id',
      pk: true,
      type: 'VARCHAR(255)',
      comment: 'PK',
    });
    const order = table(doc, 'orders', ['order_id']);
    const id = createRelation(doc, {
      parentId: member,
      childId: order,
      identifying: false,
      cardinality: 'ZERO_OR_MANY',
    });
    expect(col(doc, order, 'member_id')).toMatchObject({
      name: '회원ID',
      type: 'VARCHAR(255)',
      comment: 'PK',
      pk: false,
      nullable: false,
    });
    expect(toPlain(doc).relations).toEqual([
      expect.objectContaining({
        id,
        parentId: member,
        childId: order,
        identifying: false,
        cardinality: 'ZERO_OR_MANY',
      }),
    ]);
  });

  it('복합 PK 부모면 PK 컬럼 전부가 FK로 복사된다', () => {
    const doc = newDoc();
    const p = table(doc, 'p', ['k1', 'k2']);
    const c = table(doc, 'c', ['cid']);
    createRelation(doc, { parentId: p, childId: c, identifying: true, cardinality: 'MANY' });
    expect(pNames(doc, c)).toEqual(['cid', 'k1', 'k2']);
    expect(col(doc, c, 'k2').pk).toBe(true);
  });

  it('자식에 같은 물리명이 있으면 숫자가 붙는다(member_id2)', () => {
    const doc = newDoc();
    const member = table(doc, 'member', ['member_id']);
    const c = table(doc, 'c', ['cid'], ['member_id']);
    createRelation(doc, { parentId: member, childId: c, identifying: false, cardinality: 'MANY' });
    expect(pNames(doc, c)).toEqual(['cid', 'member_id', 'member_id2']);
  });

  it('자기참조는 식별을 요청해도 비식별로 만들어진다', () => {
    const doc = newDoc();
    const cat = table(doc, 'category', ['id']);
    createRelation(doc, { parentId: cat, childId: cat, identifying: true, cardinality: 'MANY' });
    expect(toPlain(doc).relations[0]!.identifying).toBe(false);
    expect(pNames(doc, cat)).toEqual(['id', 'id2']);
    expect(col(doc, cat, 'id2').pk).toBe(false);
  });

  it('부모에 PK가 없으면 거부', () => {
    const doc = newDoc();
    const p = createEntity(doc, { pName: 'p', position: { x: 0, y: 0 } });
    const c = table(doc, 'c', ['cid']);
    expect(() =>
      createRelation(doc, { parentId: p, childId: c, identifying: false, cardinality: 'MANY' }),
    ).toThrow(/PK가 없어/);
  });

  it('식별 관계 순환은 거부', () => {
    const doc = newDoc();
    const a = table(doc, 'a', ['a_id']);
    const b = table(doc, 'b', ['b_id']);
    createRelation(doc, { parentId: a, childId: b, identifying: true, cardinality: 'MANY' });
    expect(() =>
      createRelation(doc, { parentId: b, childId: a, identifying: true, cardinality: 'MANY' }),
    ).toThrow(/순환/);
    // 비식별이면 허용
    createRelation(doc, { parentId: b, childId: a, identifying: false, cardinality: 'MANY' });
    expect(toPlain(doc).relations).toHaveLength(2);
  });

  it('식별 관계로 생긴 FK는 손자에게도 전파된다', () => {
    const doc = newDoc();
    const a = table(doc, 'a', ['a_id']);
    const b = table(doc, 'b', ['b_id']);
    const c = table(doc, 'c', ['c_id']);
    createRelation(doc, { parentId: b, childId: c, identifying: true, cardinality: 'MANY' });
    createRelation(doc, { parentId: a, childId: b, identifying: true, cardinality: 'MANY' });
    expect(pNames(doc, c)).toEqual(['c_id', 'b_id', 'a_id']);
  });
});

describe('updateRelation', () => {
  it('카디널리티를 바꿀 수 있다', () => {
    const doc = newDoc();
    const p = table(doc, 'p', ['id']);
    const c = table(doc, 'c', ['cid']);
    const r = createRelation(doc, {
      parentId: p,
      childId: c,
      identifying: false,
      cardinality: 'MANY',
    });
    updateRelation(doc, r, { cardinality: 'ZERO_OR_ONE' });
    expect(toPlain(doc).relations[0]!.cardinality).toBe('ZERO_OR_ONE');
  });

  it('식별 → 비식별 전환 시 FK가 일반 컬럼이 되고 손자의 FK는 사라진다', () => {
    const doc = newDoc();
    const a = table(doc, 'a', ['a_id']);
    const b = table(doc, 'b', ['b_id']);
    const c = table(doc, 'c', ['c_id']);
    const ab = createRelation(doc, {
      parentId: a,
      childId: b,
      identifying: true,
      cardinality: 'MANY',
    });
    createRelation(doc, { parentId: b, childId: c, identifying: true, cardinality: 'MANY' });
    updateRelation(doc, ab, { identifying: false });
    expect(pNames(doc, b)).toEqual(['b_id', 'a_id']);
    expect(col(doc, b, 'a_id').pk).toBe(false);
    expect(pNames(doc, c)).toEqual(['c_id', 'b_id']);

    updateRelation(doc, ab, { identifying: true });
    expect(col(doc, b, 'a_id')).toMatchObject({ pk: true, nullable: false });
    expect(pNames(doc, c)).toEqual(['c_id', 'b_id', 'a_id']);
  });
});

describe('deleteRelation', () => {
  it('관계를 지우면 FK 컬럼도 지워진다', () => {
    const doc = newDoc();
    const p = table(doc, 'p', ['k1', 'k2']);
    const c = table(doc, 'c', ['cid']);
    const r = createRelation(doc, {
      parentId: p,
      childId: c,
      identifying: false,
      cardinality: 'MANY',
    });
    deleteRelation(doc, r);
    expect(pNames(doc, c)).toEqual(['cid']);
    expect(toPlain(doc).relations).toHaveLength(0);
  });
});
