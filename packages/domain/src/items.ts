import type * as Y from 'yjs';
import {
  domainsOf,
  entitiesOf,
  indexesOf,
  newDomainMap,
  newEntityMap,
  newRelationMap,
  readDomain,
  readEntity,
  readRelation,
  relationsOf,
  textOf,
} from './doc.js';
import { findDomainByName } from './domain.js';
import { deleteEntityInternal } from './entity.js';
import { deleteRelationInternal, newId } from './internal.js';
import { connectorsOf, newConnectorMap, readConnector, type ConnectorData } from './connector.js';
import { deleteConnectorsOf, memosOf, newMemoMap, readMemo } from './memo.js';
import { nameWithNumbering } from './naming.js';
import { transact } from './origin.js';
import { remapIds } from './remap.js';
import type { DomainData, EntityData, MemoData, Position, RelationData } from './types.js';

/** 캔버스에서 여러 항목을 한 번에 다룰 때의 대상 */
export interface ItemIds {
  entityIds?: string[];
  memoIds?: string[];
  relationIds?: string[];
  connectorIds?: string[];
}

/** 복사한 항목. 다른 ERD에 붙여넣을 수 있도록 쓰인 도메인도 함께 담는다 */
export interface Clipboard {
  entities: EntityData[];
  relations: RelationData[];
  memos: MemoData[];
  domains: DomainData[];
  /** 양 끝이 모두 복사된 커넥터(옛 클립보드에는 없음) */
  connectors?: ConnectorData[];
}

export interface Moves {
  entities?: Record<string, Position>;
  memos?: Record<string, Position>;
}

/** 여러 항목 이동을 Undo 한 번으로 묶는다(다중 드래그·정렬·방향키) */
export function moveItems(doc: Y.Doc, moves: Moves): void {
  const ents = Object.entries(moves.entities ?? {}).filter(([id]) => entitiesOf(doc).has(id));
  const mems = Object.entries(moves.memos ?? {}).filter(([id]) => memosOf(doc).has(id));
  if (!ents.length && !mems.length) return;
  // 양 끝이 같은 만큼 움직인 커넥터는 꺾은 점도 함께 옮긴다
  const delta = new Map<string, Position>();
  for (const [id, p] of ents) {
    const old = entitiesOf(doc).get(id)!.get('position') as Position;
    delta.set(id, { x: p.x - old.x, y: p.y - old.y });
  }
  for (const [id, p] of mems) {
    const old = memosOf(doc).get(id)!.get('position') as Position;
    delta.set(id, { x: p.x - old.x, y: p.y - old.y });
  }
  transact(doc, { action: 'items.move', count: ents.length + mems.length }, () => {
    for (const c of connectorsOf(doc).values()) {
      const pts = c.get('waypoints') as Position[] | undefined;
      const a = delta.get(c.get('fromId') as string);
      const b = delta.get(c.get('toId') as string);
      if (!pts?.length || !a || !b || a.x !== b.x || a.y !== b.y) continue;
      c.set(
        'waypoints',
        pts.map((q) => ({ x: q.x + a.x, y: q.y + a.y })),
      );
    }
    for (const [id, p] of ents) entitiesOf(doc).get(id)!.set('position', { x: p.x, y: p.y });
    for (const [id, p] of mems) memosOf(doc).get(id)!.set('position', { x: p.x, y: p.y });
  });
}

/** 여러 항목 삭제(엔티티 삭제 규칙은 deleteEntity와 같음). 이미 없는 id는 건너뛴다 */
export function deleteItems(doc: Y.Doc, ids: ItemIds): void {
  const rels = (ids.relationIds ?? []).filter((id) => relationsOf(doc).has(id));
  const ents = (ids.entityIds ?? []).filter((id) => entitiesOf(doc).has(id));
  const mems = (ids.memoIds ?? []).filter((id) => memosOf(doc).has(id));
  const cons = (ids.connectorIds ?? []).filter((id) => connectorsOf(doc).has(id));
  const count = rels.length + ents.length + mems.length + cons.length;
  if (!count) return;
  transact(doc, { action: 'items.delete', count }, () => {
    for (const id of rels) {
      const rel = relationsOf(doc).get(id);
      if (rel) deleteRelationInternal(doc, rel);
    }
    for (const id of ents) if (entitiesOf(doc).has(id)) deleteEntityInternal(doc, id);
    for (const id of mems) memosOf(doc).delete(id);
    for (const id of cons) connectorsOf(doc).delete(id);
    deleteConnectorsOf(doc, mems);
  });
}

/** 선택한 엔티티·메모를 복사. 관계는 양쪽 엔티티가 모두 선택된 것만 담는다 */
export function copyItems(doc: Y.Doc, ids: ItemIds): Clipboard {
  const entIds = new Set((ids.entityIds ?? []).filter((id) => entitiesOf(doc).has(id)));
  const entities = [...entIds].map((id) => readEntity(entitiesOf(doc).get(id)!));
  const relations = [...relationsOf(doc).values()]
    .map(readRelation)
    .filter((r) => entIds.has(r.parentId) && entIds.has(r.childId));
  const memos = (ids.memoIds ?? [])
    .filter((id) => memosOf(doc).has(id))
    .map((id) => readMemo(memosOf(doc).get(id)!));
  const domainIds = new Set(entities.flatMap((e) => e.columns.map((c) => c.domainId)));
  const domains = [...domainsOf(doc).values()].map(readDomain).filter((d) => domainIds.has(d.id));
  const itemIds = new Set([...entIds, ...memos.map((m) => m.id)]);
  const connectors = [...connectorsOf(doc).values()]
    .map(readConnector)
    .filter((c) => itemIds.has(c.fromId) && itemIds.has(c.toId));
  return { entities, relations, memos, domains, connectors };
}

/**
 * 붙여넣기: 모든 id를 새로 발급하고 offset만큼 옮겨 넣는다.
 * 물리명·인덱스 이름이 겹치면 숫자를 붙이고, 도메인은 같은 이름이 있으면 그것에 연결, 없으면 만든다.
 * 관계 없이 복사된 FK 컬럼은 일반 컬럼으로 남는다.
 */
export function pasteItems(
  doc: Y.Doc,
  clip: Clipboard,
  offset: Position,
): { entityIds: string[]; memoIds: string[] } {
  const count = clip.entities.length + clip.memos.length;
  if (!count) return { entityIds: [], memoIds: [] };
  const remapped = remapIds({ entities: clip.entities, relations: clip.relations, domains: [] });
  const oldDomain = new Map(clip.domains.map((d) => [d.id, d]));
  const out = { entityIds: [] as string[], memoIds: [] as string[] };

  transact(doc, { action: 'items.paste', count }, () => {
    // 도메인: 이름으로 찾고, 없으면 복사본 값으로 만든다
    const domainFor = new Map<string, string>();
    for (const d of clip.domains) {
      let id = findDomainByName(doc, d.name);
      if (!id) {
        id = newId();
        domainsOf(doc).set(id, newDomainMap({ ...d, id }));
      }
      domainFor.set(d.id, id);
    }
    const pNames = [...entitiesOf(doc).values()].map((e) => textOf(e, 'pName'));
    const indexNames = [...entitiesOf(doc).values()].flatMap((e) =>
      [...indexesOf(e).values()].map((i) => textOf(i, 'name')),
    );
    remapped.entities.forEach((e, i) => {
      const src = clip.entities[i]!;
      const pName = nameWithNumbering(e.pName, pNames);
      pNames.push(pName);
      const entity: EntityData = {
        ...e,
        pName,
        name: e.name === src.pName ? pName : e.name,
        position: { x: e.position.x + offset.x, y: e.position.y + offset.y },
        columns: e.columns.map((c, j) => {
          const old = src.columns[j]!.domainId;
          return { ...c, domainId: old && oldDomain.has(old) ? domainFor.get(old)! : null };
        }),
        indexes: e.indexes.map((ix) => {
          const name = nameWithNumbering(ix.name, indexNames);
          indexNames.push(name);
          return { ...ix, name };
        }),
      };
      entitiesOf(doc).set(entity.id, newEntityMap(entity));
      out.entityIds.push(entity.id);
    });
    for (const r of remapped.relations) relationsOf(doc).set(r.id, newRelationMap(r));
    const itemFor = new Map<string, string>();
    clip.entities.forEach((e, i) => itemFor.set(e.id, remapped.entities[i]!.id));
    for (const m of clip.memos) {
      const id = newId();
      itemFor.set(m.id, id);
      memosOf(doc).set(
        id,
        newMemoMap({
          ...m,
          id,
          position: { x: m.position.x + offset.x, y: m.position.y + offset.y },
        }),
      );
      out.memoIds.push(id);
    }
    for (const c of clip.connectors ?? []) {
      const fromId = itemFor.get(c.fromId);
      const toId = itemFor.get(c.toId);
      if (!fromId || !toId) continue;
      const id = newId();
      const waypoints = c.waypoints.map((p) => ({ x: p.x + offset.x, y: p.y + offset.y }));
      connectorsOf(doc).set(id, newConnectorMap({ ...c, id, fromId, toId, waypoints }));
    }
  });
  return out;
}
