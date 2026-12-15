import { describe, expect, it } from 'vitest';
import { addColumn } from './column.js';
import { toPlain } from './doc.js';
import { createDomain } from './domain.js';
import { createRelation } from './relation.js';
import { loadPlain, remapIds } from './remap.js';
import { newDoc, table } from './test-helpers.js';
import type { DiagramData } from './types.js';
import { validate } from './validate.js';

function sample() {
  const doc = newDoc();
  const d = createDomain(doc, { name: 'name50', type: 'VARCHAR(50)' });
  const member = table(doc, 'member', ['member_id']);
  addColumn(doc, member, { pName: 'name', domainId: d });
  const orders = table(doc, 'orders', ['order_id']);
  const cat = table(doc, 'category', ['id']);
  createRelation(doc, {
    parentId: member,
    childId: orders,
    identifying: true,
    cardinality: 'MANY',
  });
  createRelation(doc, { parentId: cat, childId: cat, identifying: false, cardinality: 'MANY' });
  return doc;
}

/** id를 지운 구조 비교용 */
function shape(data: DiagramData) {
  const names = new Map<string, string>();
  for (const e of data.entities) {
    names.set(e.id, e.pName);
    for (const c of e.columns) names.set(c.id, `${e.pName}.${c.pName}`);
  }
  for (const d of data.domains) names.set(d.id, `domain:${d.name}`);
  return {
    entities: data.entities
      .map((e) => ({
        pName: e.pName,
        columns: e.columns.map((c) => ({
          ...c,
          id: undefined,
          order: undefined,
          domainId: c.domainId && names.get(c.domainId),
        })),
      }))
      .sort((a, b) => a.pName.localeCompare(b.pName)),
    relations: data.relations
      .map((r) => ({
        parent: names.get(r.parentId),
        child: names.get(r.childId),
        identifying: r.identifying,
        mappings: r.mappings.map((m) => [names.get(m.parentColumnId), names.get(m.childColumnId)]),
      }))
      .sort((a, b) => `${a.parent}${a.child}`.localeCompare(`${b.parent}${b.child}`)),
  };
}

describe('remapIds + loadPlain', () => {
  it('복사본은 모든 id가 새것이고 관계·도메인 연결이 유지된다', () => {
    const src = toPlain(sample());
    const copy = remapIds(src);

    const oldIds = new Set([
      ...src.entities.flatMap((e) => [e.id, ...e.columns.map((c) => c.id)]),
      ...src.relations.map((r) => r.id),
      ...src.domains.map((d) => d.id),
    ]);
    const newIds = [
      ...copy.entities.flatMap((e) => [e.id, ...e.columns.map((c) => c.id)]),
      ...copy.relations.map((r) => r.id),
      ...copy.domains.map((d) => d.id),
    ];
    expect(newIds.some((id) => oldIds.has(id))).toBe(false);

    const doc = newDoc();
    loadPlain(doc, copy);
    const loaded = toPlain(doc);
    expect(validate(loaded)).toEqual([]);
    expect(shape(loaded)).toEqual(shape(src));
  });

  it('없는 도메인을 가리키던 컬럼은 연결이 끊긴다', () => {
    const src = toPlain(sample());
    src.domains = [];
    const copy = remapIds(src);
    expect(copy.entities.flatMap((e) => e.columns).every((c) => c.domainId === null)).toBe(true);
  });
});
