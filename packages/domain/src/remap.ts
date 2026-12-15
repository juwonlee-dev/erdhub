import type * as Y from 'yjs';
import {
  domainsOf,
  entitiesOf,
  newDomainMap,
  newEntityMap,
  newRelationMap,
  relationsOf,
} from './doc.js';
import { newId } from './internal.js';
import { transact } from './origin.js';
import type { DiagramData } from './types.js';

/**
 * 모든 id(엔티티·컬럼·관계·도메인)를 새로 발급하고 참조(관계 양끝, 매핑, 컬럼의 도메인)를 함께 바꾼다.
 * ERD 복사·스냅샷 복원·스냅샷 병합이 모두 이 함수를 쓴다.
 */
export function remapIds(data: DiagramData): DiagramData {
  const ids = new Map<string, string>();
  const map = (old: string) => {
    let id = ids.get(old);
    if (!id) {
      id = newId();
      ids.set(old, id);
    }
    return id;
  };
  const mapOpt = (old: string | null) => (old === null ? null : (ids.get(old) ?? null));

  const domains = data.domains.map((d) => ({ ...d, id: map(d.id) }));
  const entities = data.entities.map((e) => ({
    ...e,
    id: map(e.id),
    position: { ...e.position },
    columns: e.columns.map((c) => ({ ...c, id: map(c.id) })),
    indexes: e.indexes.map((i) => ({ ...i, id: map(i.id), columnIds: i.columnIds.map(map) })),
  }));
  // 도메인 id가 모두 매핑된 뒤에 컬럼의 domainId를 바꾼다(없는 도메인이면 연결을 끊음)
  for (const e of entities) for (const c of e.columns) c.domainId = mapOpt(c.domainId);

  const relations = data.relations.map((r) => ({
    ...r,
    id: map(r.id),
    parentId: map(r.parentId),
    childId: map(r.childId),
    mappings: r.mappings.map((m) => ({
      parentColumnId: map(m.parentColumnId),
      childColumnId: map(m.childColumnId),
    })),
  }));
  return { entities, relations, domains };
}

/** 평범한 데이터를 문서에 그대로 넣는다(id는 바꾸지 않음 — 필요하면 remapIds를 먼저) */
export function loadPlain(doc: Y.Doc, data: DiagramData): void {
  transact(doc, { action: 'diagram.load' }, () => {
    for (const d of data.domains) domainsOf(doc).set(d.id, newDomainMap(d));
    for (const e of data.entities) entitiesOf(doc).set(e.id, newEntityMap(e));
    for (const r of data.relations) relationsOf(doc).set(r.id, newRelationMap(r));
  });
}
