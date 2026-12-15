import { describe, expect, it } from 'vitest';
import { createEntity, deleteEntity, updateEntity } from './entity.js';
import { toPlain } from './doc.js';
import { DomainError } from './errors.js';
import { DomainOrigin, formatChange } from './origin.js';
import { createRelation } from './relation.js';
import { entity, newDoc, pNames, table } from './test-helpers.js';

describe('createEntity', () => {
  it('이름을 주지 않으면 Untitled, Untitled2 …', () => {
    const doc = newDoc();
    const a = createEntity(doc, { position: { x: 0, y: 0 } });
    const b = createEntity(doc, { position: { x: 0, y: 0 } });
    expect(entity(doc, a)).toMatchObject({ name: 'Untitled', pName: 'Untitled', color: 'default' });
    expect(entity(doc, b).pName).toBe('Untitled2');
  });

  it('물리명 중복은 대소문자 무시로 거부', () => {
    const doc = newDoc();
    createEntity(doc, { pName: 'member', position: { x: 0, y: 0 } });
    expect(() => createEntity(doc, { pName: 'MEMBER', position: { x: 0, y: 0 } })).toThrow(
      DomainError,
    );
  });

  it('빈 물리명은 거부', () => {
    const doc = newDoc();
    expect(() => createEntity(doc, { pName: ' ', position: { x: 0, y: 0 } })).toThrow(/비울 수 없/);
  });

  it('트랜잭션 origin에 히스토리 메시지가 실린다', () => {
    const doc = newDoc();
    const messages: string[] = [];
    doc.on('afterTransaction', (tr) => {
      if (tr.origin instanceof DomainOrigin) messages.push(formatChange(tr.origin.message));
    });
    createEntity(doc, { name: '회원', pName: 'member', position: { x: 0, y: 0 } });
    expect(messages).toEqual(['엔티티 [회원] 생성']);
  });
});

describe('updateEntity', () => {
  it('이름·색·위치를 바꾼다', () => {
    const doc = newDoc();
    const id = createEntity(doc, { pName: 'member', position: { x: 0, y: 0 } });
    updateEntity(doc, id, { name: '회원', color: 'blue', position: { x: 10, y: 20 } });
    expect(entity(doc, id)).toMatchObject({
      name: '회원',
      color: 'blue',
      position: { x: 10, y: 20 },
    });
  });

  it('다른 엔티티와 같은 물리명으로 바꿀 수 없다(자기 자신은 허용)', () => {
    const doc = newDoc();
    const a = createEntity(doc, { pName: 'a', position: { x: 0, y: 0 } });
    createEntity(doc, { pName: 'b', position: { x: 0, y: 0 } });
    expect(() => updateEntity(doc, a, { pName: 'B' })).toThrow(DomainError);
    expect(() => updateEntity(doc, a, { pName: 'A' })).not.toThrow();
  });
});

describe('deleteEntity', () => {
  it('부모를 지우면 자식의 FK 컬럼과 관계가 사라진다', () => {
    const doc = newDoc();
    const member = table(doc, 'member', ['member_id']);
    const order = table(doc, 'orders', ['order_id']);
    createRelation(doc, {
      parentId: member,
      childId: order,
      identifying: false,
      cardinality: 'ZERO_OR_MANY',
    });
    expect(pNames(doc, order)).toEqual(['order_id', 'member_id']);
    deleteEntity(doc, member);
    expect(pNames(doc, order)).toEqual(['order_id']);
    expect(toPlain(doc).relations).toHaveLength(0);
  });

  it('식별 관계 사슬이면 손자의 FK까지 사라진다', () => {
    const doc = newDoc();
    const a = table(doc, 'a', ['a_id']);
    const b = table(doc, 'b', ['b_id']);
    const c = table(doc, 'c', ['c_id']);
    createRelation(doc, { parentId: a, childId: b, identifying: true, cardinality: 'MANY' });
    createRelation(doc, { parentId: b, childId: c, identifying: true, cardinality: 'MANY' });
    expect(pNames(doc, c)).toEqual(['c_id', 'b_id', 'a_id']);
    deleteEntity(doc, a);
    expect(pNames(doc, b)).toEqual(['b_id']);
    expect(pNames(doc, c)).toEqual(['c_id', 'b_id']);
  });

  it('자식을 지우면 관계만 사라지고 부모는 그대로', () => {
    const doc = newDoc();
    const member = table(doc, 'member', ['member_id']);
    const order = table(doc, 'orders', ['order_id']);
    createRelation(doc, {
      parentId: member,
      childId: order,
      identifying: true,
      cardinality: 'MANY',
    });
    deleteEntity(doc, order);
    expect(pNames(doc, member)).toEqual(['member_id']);
    expect(toPlain(doc).relations).toHaveLength(0);
  });

  it('자기참조 관계가 있는 엔티티도 깔끔하게 지워진다', () => {
    const doc = newDoc();
    const cat = table(doc, 'category', ['id']);
    createRelation(doc, { parentId: cat, childId: cat, identifying: false, cardinality: 'MANY' });
    deleteEntity(doc, cat);
    expect(toPlain(doc)).toEqual({ entities: [], relations: [], domains: [] });
  });
});
