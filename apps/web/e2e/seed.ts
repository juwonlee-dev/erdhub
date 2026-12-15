/**
 * 테스트용 데이터 주입. Vite 개발 서버가 이 파일을 브라우저 모듈로 제공하므로
 * page.evaluate(() => import('/e2e/seed.ts'))로 불러 쓴다. 앱 번들에는 들어가지 않는다.
 */
import { addColumn, createEntity, createRelation } from '@erdhub/domain';
import { DiagramSession } from '../src/editor/session';

export async function seedGrid(count: number): Promise<void> {
  const s = new DiagramSession({ localName: 'erdhub-local' });
  await s.ready;
  const cols = Math.ceil(Math.sqrt(count));
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const id = createEntity(s.doc, {
      position: { x: (i % cols) * 320, y: Math.floor(i / cols) * 260 },
      name: `엔티티${i}`,
      pName: `table_${i}`,
    });
    addColumn(s.doc, id, { pk: true, name: '아이디', pName: 'id', type: 'BIGINT' });
    for (let c = 0; c < 5; c++)
      addColumn(s.doc, id, { name: `컬럼${c}`, pName: `col_${c}`, type: 'VARCHAR(50)' });
    ids.push(id);
  }
  for (let i = 1; i < ids.length; i++) {
    if (i % cols !== 0) {
      createRelation(s.doc, {
        parentId: ids[i - 1]!,
        childId: ids[i]!,
        identifying: false,
        cardinality: 'ZERO_OR_MANY',
      });
    }
  }
  // IndexedDB에 기록될 시간을 준 뒤 닫는다
  await new Promise((r) => setTimeout(r, 500));
  s.destroy();
}
