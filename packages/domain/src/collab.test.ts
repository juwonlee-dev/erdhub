import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { addColumn, moveColumn, updateColumn } from './column.js';
import { columnsOf, entitiesOf, relationsOf, toPlain } from './doc.js';
import { createEntity, updateEntity } from './entity.js';
import { DomainOrigin } from './origin.js';
import { createRelation } from './relation.js';
import { col, newDoc, pNames, sync, table } from './test-helpers.js';

/** 두 사용자가 각자 편집 → 동기화 시나리오 */
describe('동시 편집', () => {
  it('같은 엔티티의 서로 다른 컬럼을 동시에 고쳐도 둘 다 보존', () => {
    const a = newDoc();
    const e = table(a, 'member', ['id'], ['name', 'email']);
    const b = newDoc();
    sync(a, b);

    updateColumn(a, e, col(a, e, 'name').id, { type: 'VARCHAR(30)' });
    updateColumn(b, e, col(b, e, 'email').id, { comment: '로그인용' });
    sync(a, b);

    for (const d of [a, b]) {
      expect(col(d, e, 'name').type).toBe('VARCHAR(30)');
      expect(col(d, e, 'email').comment).toBe('로그인용');
    }
  });

  it('같은 셀에 동시에 입력해도 두 입력이 모두 남는다(Y.Text 글자 단위 병합)', () => {
    const a = newDoc();
    const e = table(a, 'member', ['id'], ['email']);
    const b = newDoc();
    sync(a, b);

    const text = (d: Y.Doc) =>
      columnsOf(entitiesOf(d).get(e)!)
        .get(col(d, e, 'email').id)!
        .get('comment') as Y.Text;
    text(a).insert(0, '로그인');
    text(b).insert(0, '필수');
    sync(a, b);

    const merged = col(a, e, 'email').comment;
    expect(merged).toBe(col(b, e, 'email').comment);
    expect(merged).toContain('로그인');
    expect(merged).toContain('필수');
  });

  it('한 사람이 컬럼을 옮기는 동안 다른 사람이 그 컬럼 이름을 고쳐도 둘 다 반영', () => {
    const a = newDoc();
    const e = table(a, 't', ['id'], ['x', 'y']);
    const b = newDoc();
    sync(a, b);

    moveColumn(a, e, col(a, e, 'y').id, 0);
    updateColumn(b, e, col(b, e, 'y').id, { name: '와이' });
    sync(a, b);

    expect(pNames(a, e)).toEqual(['id', 'y', 'x']);
    expect(col(a, e, 'y').name).toBe('와이');
  });

  it('동시에 같은 위치에 컬럼을 추가해도 둘 다 남고 양쪽 순서가 같다', () => {
    const a = newDoc();
    const e = table(a, 't', ['id']);
    const b = newDoc();
    sync(a, b);

    addColumn(a, e, { pName: 'from_a' });
    addColumn(b, e, { pName: 'from_b' });
    sync(a, b);

    expect(pNames(a, e)).toEqual(pNames(b, e));
    expect(pNames(a, e).sort()).toEqual(['from_a', 'from_b', 'id']);
  });
});

describe('Undo (사용자별)', () => {
  it('Ctrl+Z는 내 변경만 되돌린다', () => {
    const a = newDoc();
    const e = createEntity(a, { pName: 'member', position: { x: 0, y: 0 } });
    const b = newDoc();
    sync(a, b);

    const undoA = new Y.UndoManager([entitiesOf(a)], {
      trackedOrigins: new Set([DomainOrigin]),
      captureTimeout: 0,
    });

    updateEntity(a, e, { name: '회원' });
    updateEntity(b, e, { color: 'blue' });
    sync(a, b);

    undoA.undo();
    sync(a, b);
    for (const d of [a, b]) {
      const ent = entitiesOf(d).get(e)!;
      expect((ent.get('name') as Y.Text).toString()).toBe('member');
      expect(ent.get('color')).toBe('blue');
    }
  });

  it('연쇄 전파까지 한 번의 Undo로 되돌아간다', () => {
    const a = newDoc();
    const p = table(a, 'p', ['id']);
    const c = table(a, 'c', ['cid']);
    createRelation(a, { parentId: p, childId: c, identifying: true, cardinality: 'MANY' });
    const undo = new Y.UndoManager([entitiesOf(a), relationsOf(a)], {
      trackedOrigins: new Set([DomainOrigin]),
      captureTimeout: 0,
    });
    addColumn(a, p, { pName: 'no', pk: true });
    expect(pNames(a, c)).toEqual(['cid', 'id', 'no']);
    undo.undo();
    expect(pNames(a, p)).toEqual(['id']);
    expect(pNames(a, c)).toEqual(['cid', 'id']);
    expect(toPlain(a).relations[0]!.mappings).toHaveLength(1);
  });
});
