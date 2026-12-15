import { describe, expect, it } from 'vitest';
import { addColumn, deleteColumn, moveColumn, setColumnPk, updateColumn } from './column.js';
import { createDomain, deleteDomain, updateDomain } from './domain.js';
import { createEntity, deleteEntity, updateEntity } from './entity.js';
import { DomainOrigin, formatChange } from './origin.js';
import { createRelation, deleteRelation, updateRelation } from './relation.js';
import { loadPlain } from './remap.js';
import { col, newDoc } from './test-helpers.js';

describe('변경 메시지(히스토리)', () => {
  it('각 연산이 한 건의 한국어 메시지를 남긴다', () => {
    const doc = newDoc();
    const log: string[] = [];
    doc.on('afterTransaction', (tr) => {
      if (tr.origin instanceof DomainOrigin) log.push(formatChange(tr.origin.message));
    });

    const m = createEntity(doc, { name: '회원', pName: 'member', position: { x: 0, y: 0 } });
    const o = createEntity(doc, { name: '주문', pName: 'orders', position: { x: 0, y: 0 } });
    updateEntity(doc, m, { comment: 'x' });
    const id = addColumn(doc, m, { name: '아이디', pName: 'id', pk: true });
    addColumn(doc, m, { name: '이름', pName: 'name' });
    updateColumn(doc, m, col(doc, m, 'name').id, { type: 'TEXT' });
    moveColumn(doc, m, col(doc, m, 'name').id, 0);
    setColumnPk(doc, m, col(doc, m, 'name').id, true);
    setColumnPk(doc, m, col(doc, m, 'name').id, false);
    const r = createRelation(doc, {
      parentId: m,
      childId: o,
      identifying: false,
      cardinality: 'MANY',
    });
    updateRelation(doc, r, { cardinality: 'ONE' });
    deleteRelation(doc, r);
    deleteColumn(doc, m, id);
    const d = createDomain(doc, { name: 'money' });
    updateDomain(doc, d, { type: 'INT' });
    deleteDomain(doc, d);
    deleteEntity(doc, o);
    loadPlain(doc, { entities: [], relations: [], domains: [] });

    expect(log).toEqual([
      '엔티티 [회원] 생성',
      '엔티티 [주문] 생성',
      '엔티티 [회원] 수정',
      '[회원]에 컬럼 [아이디] 추가',
      '[회원]에 컬럼 [이름] 추가',
      '[회원]의 컬럼 [이름] 수정',
      '[회원]의 컬럼 [이름] 순서 변경',
      '[회원]의 컬럼 [이름]을 PK로 지정',
      '[회원]의 컬럼 [이름]을 PK에서 해제',
      '관계 [회원 → 주문] 생성',
      '관계 [회원 → 주문] 수정',
      '관계 [회원 → 주문] 삭제',
      '[회원]의 컬럼 [아이디] 삭제',
      '도메인 [money] 생성',
      '도메인 [money] 수정',
      '도메인 [money] 삭제',
      '엔티티 [주문] 삭제',
      '다이어그램 불러오기',
    ]);
  });
});
