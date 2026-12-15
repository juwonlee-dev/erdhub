import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { addColumn } from './column.js';
import { columnsOf, entitiesOf, toPlain } from './doc.js';
import { createDomain } from './domain.js';
import { createRelation } from './relation.js';
import { col, newDoc, sync, table } from './test-helpers.js';
import { validate } from './validate.js';

const codes = (doc: Y.Doc) => validate(doc).map((d) => d.code);

describe('validate', () => {
  it('정상 문서는 진단이 없다', () => {
    const doc = newDoc();
    const p = table(doc, 'p', ['id']);
    const c = table(doc, 'c', ['cid']);
    createRelation(doc, { parentId: p, childId: c, identifying: true, cardinality: 'MANY' });
    expect(validate(doc)).toEqual([]);
  });

  it('동시 편집으로 생긴 엔티티 물리명 중복을 잡는다', () => {
    const a = newDoc();
    const b = newDoc();
    table(a, 'member', ['id']);
    table(b, 'MEMBER', ['id']);
    sync(a, b);
    expect(codes(a)).toEqual(['ENTITY_PNAME_DUPLICATE', 'ENTITY_PNAME_DUPLICATE']);
  });

  it('셀 직접 입력으로 생긴 빈 이름·컬럼 중복·빈 타입을 잡는다', () => {
    const doc = newDoc();
    const e = table(doc, 't', ['id'], ['a', 'b']);
    const cols = columnsOf(entitiesOf(doc).get(e)!);
    const text = (pName: string, key: string) =>
      cols.get(col(doc, e, pName).id)!.get(key) as Y.Text;
    const bName = text('b', 'pName');
    const aName = text('a', 'pName');
    const idType = text('id', 'type');
    bName.delete(0, 1);
    bName.insert(0, 'A');
    idType.delete(0, idType.length);
    const ent = entitiesOf(doc).get(e)!.get('pName') as Y.Text;
    ent.delete(0, ent.length);

    expect(codes(doc).sort()).toEqual([
      'COLUMN_PNAME_DUPLICATE',
      'COLUMN_PNAME_DUPLICATE',
      'COLUMN_TYPE_EMPTY',
      'ENTITY_PNAME_EMPTY',
    ]);

    aName.delete(0, 1);
    expect(codes(doc)).toContain('COLUMN_PNAME_EMPTY');
  });

  it('도메인과 타입이 다르면 경고', () => {
    const doc = newDoc();
    const d = createDomain(doc, { name: 'n', type: 'INT' });
    const e = table(doc, 't', ['id']);
    addColumn(doc, e, { pName: 'x', domainId: d });
    const t = columnsOf(entitiesOf(doc).get(e)!)
      .get(col(doc, e, 'x').id)!
      .get('type') as Y.Text;
    t.insert(t.length, 'EGER');
    expect(validate(doc)).toEqual([
      expect.objectContaining({ code: 'DOMAIN_TYPE_MISMATCH', severity: 'warning' }),
    ]);
  });

  it('끊긴 관계(평범한 데이터 입력)를 잡는다', () => {
    const doc = newDoc();
    const p = table(doc, 'p', ['id']);
    const c = table(doc, 'c', ['cid']);
    createRelation(doc, { parentId: p, childId: c, identifying: false, cardinality: 'MANY' });
    const data = toPlain(doc);
    data.relations[0]!.mappings[0]!.childColumnId = 'gone';
    data.relations.push({ ...data.relations[0]!, id: 'r2', parentId: 'none', mappings: [] });
    expect(validate(data).map((d) => d.code)).toEqual(['RELATION_DANGLING', 'RELATION_DANGLING']);
  });
});
