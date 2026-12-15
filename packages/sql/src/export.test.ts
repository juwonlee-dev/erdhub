import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { DIALECTS } from './dialect.js';
import { exportDdl } from './export-ddl.js';
import { exportTypeScript, tsType } from './export-ts.js';
import { importDdl } from './import-ddl.js';
import { fixture, shape } from './test-helpers.js';

const shop = importDdl(fixture('shop.sql')).data;
const ids = (...names: string[]) =>
  shop.entities.filter((e) => names.includes(e.pName)).map((e) => e.id);

describe('골든 파일', () => {
  for (const d of DIALECTS) {
    it(d, async () => {
      await expect(exportDdl(shop, { dialect: d, drop: true })).toMatchFileSnapshot(
        `__golden__/shop.${d}.sql`,
      );
    });
  }
  it('typescript', async () => {
    await expect(exportTypeScript(shop)).toMatchFileSnapshot('__golden__/shop.ts');
  });
});

describe('왕복(Import → Export → Import)', () => {
  for (const d of DIALECTS) {
    it(`${d}: 구조가 그대로 돌아온다`, () => {
      const again = importDdl(exportDdl(shop, { dialect: d }));
      expect(again.warnings).toEqual([]);
      const expected = shape(shop);
      if (d === 'sqlite') {
        // SQLite 자동 증가는 INTEGER PRIMARY KEY로만 가능해서 타입이 바뀌고,
        // SQLite에는 코멘트 기능이 없어 /* */ 주석으로 내보내므로 다시 읽으면 사라진다
        expected.entities[0]!.columns[0]!.type = 'INTEGER';
        for (const e of expected.entities) {
          e.comment = '';
          for (const c of e.columns) c.comment = '';
        }
      }
      expect(shape(again.data)).toEqual(expected);
    });
  }
});

describe('옵션', () => {
  it('기본은 DROP 없음, FK는 식별·비식별 모두', () => {
    const sql = exportDdl(shop, { dialect: 'postgresql' });
    expect(sql).not.toContain('DROP');
    expect(sql.match(/FOREIGN KEY/g)).toHaveLength(5);
  });

  it('식별/비식별 FK를 따로 끌 수 있다', () => {
    const noFk = exportDdl(shop, { dialect: 'mysql', foreignKey: false });
    const noNfk = exportDdl(shop, { dialect: 'mysql', nonIdentifyingForeignKey: false });
    expect(noFk.match(/FOREIGN KEY/g)).toHaveLength(2);
    expect(noNfk.match(/FOREIGN KEY/g)).toHaveLength(3);
  });

  it('PK를 끄면 PK 제약이 없다(SQLite 자동 증가도 일반 컬럼으로)', () => {
    expect(exportDdl(shop, { dialect: 'oracle', primaryKey: false })).not.toContain('PRIMARY KEY');
    expect(exportDdl(shop, { dialect: 'sqlite', primaryKey: false })).not.toContain('PRIMARY KEY');
  });

  it('선택 엔티티만: 양쪽이 모두 포함된 FK만 나온다', () => {
    const sql = exportDdl(shop, { dialect: 'mysql', entityIds: ids('order', 'order_item') });
    expect(sql.match(/CREATE TABLE/g)).toHaveLength(2);
    expect(sql.match(/FOREIGN KEY/g)).toHaveLength(1);
    expect(exportDdl(shop, { dialect: 'mysql', entityIds: [] })).toBe('');
  });

  it('부모 테이블이 먼저, DROP은 역순으로 앞에 모은다', () => {
    const sql = exportDdl(shop, { dialect: 'mysql', drop: true });
    const pos = (s: string) => sql.indexOf(s);
    expect(pos('CREATE TABLE `member`')).toBeLessThan(pos('CREATE TABLE `order`'));
    expect(pos('CREATE TABLE `order`')).toBeLessThan(pos('CREATE TABLE `order_item`'));
    expect(pos('DROP TABLE IF EXISTS `order_item`')).toBeLessThan(
      pos('DROP TABLE IF EXISTS `order`;'),
    );
    expect(pos('DROP')).toBe(0);
  });
});

describe('이스케이프(따옴표가 든 코멘트·예약어)', () => {
  const tricky = importDdl(
    `CREATE TABLE "we""ird" ("a]b" INT PRIMARY KEY COMMENT 'it''s \\\\ */ x');`,
  ).data;
  it.each([
    ['mysql', '`we"ird` (', "COMMENT 'it''s \\\\ */ x'"],
    ['postgresql', '"we""ird" (', `IS 'it''s \\ */ x'`],
    ['mssql', '[we"ird] (', "@value=N'it''s \\ */ x'"],
    ['sqlite', '"we""ird" (', "/* it's \\ * / x */"],
  ] as const)('%s', (d, table, comment) => {
    const sql = exportDdl(tricky, { dialect: d });
    expect(sql).toContain(table);
    expect(sql).toContain(comment);
    if (d !== 'sqlite') expect(shape(importDdl(sql).data)).toEqual(shape(tricky));
  });
});

describe('실제 SQLite에서 실행', () => {
  it('생성한 DDL이 실행되고 FK·인덱스·자동 증가가 동작한다', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(exportDdl(shop, { dialect: 'sqlite', drop: true }));
    const fks = db
      .prepare(`SELECT "table", "from", "to" FROM pragma_foreign_key_list('order_item')`)
      .all();
    expect(fks).toHaveLength(3);
    const idx = db
      .prepare(`SELECT name FROM pragma_index_list('category') WHERE origin = 'c'`)
      .all();
    expect(idx).toEqual([{ name: 'uq_category_name' }]);
    db.exec(`INSERT INTO member (email) VALUES ('a@x'), ('b@x');`);
    expect(db.prepare('SELECT max(member_id) AS m FROM member').get()).toEqual({ m: 2 });
    expect(() =>
      db.exec(`INSERT INTO "order" (member_id, order_no, total) VALUES (99, 1, 0);`),
    ).toThrow(/FOREIGN KEY/);
    expect(() => db.exec(`INSERT INTO member (email) VALUES ('a@x');`)).toThrow(/UNIQUE/);
    db.close();
  });
});

describe('TypeScript', () => {
  it('타입 매핑', () => {
    expect(
      [
        'BIGINT',
        'DECIMAL(10,2)',
        'BOOLEAN',
        'BIT',
        'DATETIME',
        'TIMESTAMP',
        'VARCHAR(5)',
        'UUID',
        'JSON',
      ].map(tsType),
    ).toEqual([
      'number',
      'number',
      'boolean',
      'boolean',
      'Date',
      'Date',
      'string',
      'string',
      'unknown',
    ]);
  });

  it('이름 규칙: PascalCase, 숫자로 시작하면 Entity, 중복은 번호, 식별자 아닌 필드는 따옴표', () => {
    const { data } = importDdl(`
      CREATE TABLE "1st" ("my col" INT);
      CREATE TABLE user_info (id INT);
      CREATE TABLE "user-info" (id INT);
      CREATE TABLE "__" (id INT);`);
    const ts = exportTypeScript(data, { entityIds: data.entities.map((e) => e.id) });
    expect(ts).toContain('export interface Entity1st {\n  "my col": number | null;');
    expect(ts).toContain('export interface UserInfo {');
    expect(ts).toContain('export interface UserInfo2 {');
    expect(ts).toContain('export interface Entity {');
    expect(exportTypeScript(data, { entityIds: [] })).toBe('');
  });
});
