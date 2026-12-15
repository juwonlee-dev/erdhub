import { readFileSync } from 'node:fs';
import type { DiagramData } from '@erdhub/domain';

export const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8');

/** id·order를 이름으로 바꾼 비교용 구조 */
export function shape(data: DiagramData) {
  const names = new Map<string, string>();
  for (const e of data.entities) {
    names.set(e.id, e.pName);
    for (const c of e.columns) names.set(c.id, c.pName);
  }
  return {
    entities: data.entities.map((e) => ({
      pName: e.pName,
      comment: e.comment,
      columns: e.columns.map(
        ({ pName, type, nullable, default: d, comment, pk, unique, autoIncrement }) => ({
          pName,
          type,
          nullable,
          default: d,
          comment,
          pk,
          unique,
          autoIncrement,
        }),
      ),
      indexes: e.indexes.map((i) => ({
        name: i.name,
        unique: i.unique,
        columns: i.columnIds.map((id) => names.get(id)),
      })),
    })),
    relations: data.relations
      .map((r) => ({
        parent: names.get(r.parentId),
        child: names.get(r.childId),
        identifying: r.identifying,
        cardinality: r.cardinality,
        columns: r.mappings.map(
          (m) => `${names.get(m.parentColumnId)}→${names.get(m.childColumnId)}`,
        ),
      }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  };
}
