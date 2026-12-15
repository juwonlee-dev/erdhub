import {
  nameWithNumbering,
  newId,
  orderKeys,
  type Cardinality,
  type ColumnData,
  type DiagramData,
  type EntityData,
  type IndexData,
  type RelationData,
} from '@erdhub/domain';
import { splitStatements, tokenize, type Token } from './tokenize.js';

export interface ImportResult {
  data: DiagramData;
  /** 건너뛴 문장·관계 등 사용자에게 알릴 내용 */
  warnings: string[];
}

interface RawColumn {
  name: string;
  type: string;
  nullable: boolean;
  default: string;
  comment: string;
  pk: boolean;
  unique: boolean;
  autoIncrement: boolean;
}

interface RawForeignKey {
  columns: string[];
  refTable: string;
  refColumns: string[];
}

interface RawIndex {
  name: string | undefined;
  columns: string[];
  unique: boolean;
}

interface RawTable {
  name: string;
  comment: string;
  columns: RawColumn[];
  primaryKey: string[];
  fks: RawForeignKey[];
  indexes: RawIndex[];
}

class ParseError extends Error {}

/** 컬럼 정의에서 타입이 끝나고 속성이 시작되는 키워드 */
const ATTRIBUTE = new Set([
  'NOT',
  'NULL',
  'DEFAULT',
  'PRIMARY',
  'UNIQUE',
  'KEY',
  'AUTO_INCREMENT',
  'AUTOINCREMENT',
  'IDENTITY',
  'GENERATED',
  'COMMENT',
  'REFERENCES',
  'CONSTRAINT',
  'CHECK',
  'COLLATE',
  'CHARSET',
  'ON',
  'AS',
]);

const TABLE_CONSTRAINT = new Set([
  'CONSTRAINT',
  'PRIMARY',
  'FOREIGN',
  'UNIQUE',
  'KEY',
  'INDEX',
  'CHECK',
  'FULLTEXT',
  'SPATIAL',
  'EXCLUDE',
  'LIKE',
]);

const SERIAL: Record<string, string> = {
  SERIAL: 'INTEGER',
  SERIAL4: 'INTEGER',
  BIGSERIAL: 'BIGINT',
  SERIAL8: 'BIGINT',
  SMALLSERIAL: 'SMALLINT',
  SERIAL2: 'SMALLINT',
};

class Cursor {
  i = 0;
  constructor(
    readonly t: Token[],
    readonly sql: string,
  ) {}

  get done() {
    return this.i >= this.t.length;
  }
  peek(o = 0): Token | undefined {
    return this.t[this.i + o];
  }
  /** o번째 앞 토큰이 words 중 하나인 키워드인가 */
  is(o: number, ...words: string[]) {
    const t = this.peek(o);
    return t?.kind === 'word' && words.includes(t.upper);
  }
  isPunct(v: string, o = 0) {
    const t = this.peek(o);
    return t?.kind === 'punct' && t.value === v;
  }
  accept(...words: string[]): boolean {
    if (!this.is(0, ...words)) return false;
    this.i++;
    return true;
  }
  acceptSeq(...words: string[]): boolean {
    if (!words.every((w, k) => this.is(k, w))) return false;
    this.i += words.length;
    return true;
  }
  acceptPunct(v: string): boolean {
    if (!this.isPunct(v)) return false;
    this.i++;
    return true;
  }
  take(): Token {
    const t = this.t[this.i++];
    if (!t) throw new ParseError('문장이 예상보다 일찍 끝났습니다.');
    return t;
  }
  expect(word: string) {
    if (!this.accept(word)) throw new ParseError(`${word}가 필요합니다.`);
  }
  /** 식별자 하나(인용 여부 무관) */
  ident(): string {
    const t = this.take();
    if (t.kind === 'punct' || t.kind === 'string') {
      throw new ParseError(`이름이 필요한 곳에 [${t.value}]가 있습니다.`);
    }
    return t.value;
  }
  /** schema.table 같은 점 구분 이름의 각 부분 */
  qualified(): string[] {
    const parts = [this.ident()];
    while (this.acceptPunct('.')) parts.push(this.ident());
    return parts;
  }
  /** 문자열 리터럴(MySQL의 "..."도 허용) */
  string(): string {
    const t = this.take();
    if (t.kind !== 'string' && t.kind !== 'dq') throw new ParseError('문자열이 필요합니다.');
    return t.value;
  }
  /** 현재 `(`부터 짝이 맞는 `)`까지 건너뛰고 안쪽 토큰을 돌려준다 */
  group(): Token[] {
    if (!this.isPunct('(')) throw new ParseError('`(`가 필요합니다.');
    const start = ++this.i;
    for (let depth = 1; ; this.i++) {
      const t = this.t[this.i];
      if (!t) throw new ParseError('괄호가 닫히지 않았습니다.');
      if (t.kind !== 'punct') continue;
      if (t.value === '(') depth++;
      else if (t.value === ')' && --depth === 0) return this.t.slice(start, this.i++);
    }
  }
  skipGroupIf() {
    if (this.isPunct('(')) this.group();
  }
  raw(from: number, to: number): string {
    if (to <= from) return '';
    return this.sql.slice(this.t[from]!.start, this.t[to - 1]!.end);
  }
  /** 다음 속성 키워드 전까지의 식(DEFAULT 값 등). 첫 토큰은 항상 포함 */
  expr(stop: ReadonlySet<string> = ATTRIBUTE): string {
    const from = this.i;
    while (!this.done) {
      const t = this.peek()!;
      if (this.i > from && t.kind === 'word' && stop.has(t.upper)) break;
      if (t.kind === 'punct' && t.value === ',') break;
      if (t.kind === 'punct' && t.value === '(') this.group();
      else this.i++;
    }
    return this.raw(from, this.i);
  }
}

/** 최상위 쉼표로 나눈다 */
function splitTop(tokens: Token[]): Token[][] {
  const out: Token[][] = [];
  let cur: Token[] = [];
  let depth = 0;
  for (const t of tokens) {
    if (t.kind === 'punct' && t.value === '(') depth++;
    if (t.kind === 'punct' && t.value === ')') depth--;
    if (depth === 0 && t.kind === 'punct' && t.value === ',') {
      out.push(cur);
      cur = [];
    } else cur.push(t);
  }
  if (cur.length) out.push(cur);
  return out;
}

/** 타입 토큰을 글자로: 인용([int], `int`)을 벗기고 괄호·쉼표 주변 공백을 없앤다 */
function typeText(tokens: Token[]): string {
  let out = '';
  let prev: Token | undefined;
  for (const t of tokens) {
    const wordLike = t.kind !== 'punct';
    if (prev && wordLike && (prev.kind !== 'punct' || prev.value === ')')) out += ' ';
    out += t.kind === 'string' ? `'${t.value.replaceAll("'", "''")}'` : t.value;
    prev = t;
  }
  return out;
}

export function importDdl(sql: string): ImportResult {
  const warnings: string[] = [];
  const tables = new Map<string, RawTable>();
  const key = (name: string) => name.toLowerCase();
  const table = (name: string): RawTable | undefined => {
    const t = tables.get(key(name));
    if (!t) warnings.push(`[${name}] 테이블이 스크립트에 없어 해당 구문을 건너뛰었습니다.`);
    return t;
  };

  /** ( a ASC, b(10), ... ) → 컬럼 이름들. 식 인덱스면 null */
  const columnList = (c: Cursor): string[] | null => {
    const parts = splitTop(c.group());
    const names: string[] = [];
    for (const p of parts) {
      const first = p[0];
      if (!first || first.kind === 'punct' || first.kind === 'string') return null;
      // b(10)은 MySQL 접두 길이, lower(b) 같은 함수면 식 인덱스
      const second = p[1];
      if (second?.kind === 'punct' && second.value === '(' && !/^\d+$/.test(p[2]?.value ?? '')) {
        return null;
      }
      names.push(first.value);
    }
    return names;
  };

  function parseColumn(c: Cursor, t: RawTable): void {
    const name = c.ident();
    const typeFrom = c.i;
    while (!c.done) {
      const tok = c.peek()!;
      if (tok.kind === 'word' && ATTRIBUTE.has(tok.upper)) break;
      if (tok.kind === 'word' && tok.upper === 'CHARACTER' && c.is(1, 'SET')) break;
      if (c.isPunct('(')) c.group();
      else c.i++;
    }
    const type = typeText(c.t.slice(typeFrom, c.i));
    const col: RawColumn = {
      name,
      type,
      nullable: true,
      default: '',
      comment: '',
      pk: false,
      unique: false,
      autoIncrement: false,
    };
    const serial = SERIAL[type.toUpperCase()];
    if (serial) {
      col.type = serial;
      col.autoIncrement = true;
      col.nullable = false;
    }

    while (!c.done) {
      if (c.acceptSeq('NOT', 'NULL')) col.nullable = false;
      else if (c.accept('NULL')) col.nullable = true;
      else if (c.accept('PRIMARY')) {
        c.accept('KEY');
        c.accept('ASC', 'DESC');
        col.pk = true;
      } else if (c.accept('KEY')) col.pk = true;
      else if (c.accept('UNIQUE')) {
        c.accept('KEY', 'INDEX');
        col.unique = true;
      } else if (c.accept('AUTO_INCREMENT', 'AUTOINCREMENT')) col.autoIncrement = true;
      else if (c.accept('IDENTITY')) {
        c.skipGroupIf();
        col.autoIncrement = true;
      } else if (c.accept('GENERATED')) {
        if (!c.accept('ALWAYS')) c.acceptSeq('BY', 'DEFAULT');
        c.acceptSeq('ON', 'NULL');
        c.expect('AS');
        if (c.accept('IDENTITY')) col.autoIncrement = true;
        c.skipGroupIf();
        c.accept('STORED', 'VIRTUAL');
      } else if (c.accept('AS')) {
        c.skipGroupIf();
        c.accept('STORED', 'VIRTUAL', 'PERSISTED');
      } else if (c.accept('DEFAULT')) {
        const v = c.expr();
        col.default = v.toUpperCase() === 'NULL' ? '' : v;
      } else if (c.accept('COMMENT')) {
        c.acceptPunct('=');
        col.comment = c.string();
      } else if (c.accept('REFERENCES')) {
        const ref = c.qualified().at(-1)!;
        const cols = c.isPunct('(') ? columnList(c) : [];
        if (cols) t.fks.push({ columns: [name], refTable: ref, refColumns: cols });
      } else if (c.accept('ON')) {
        c.accept('DELETE', 'UPDATE');
        if (c.accept('SET')) c.accept('NULL', 'DEFAULT');
        else if (c.accept('NO')) c.accept('ACTION');
        else if (!c.accept('CASCADE', 'RESTRICT')) c.expr();
      } else if (c.accept('CONSTRAINT')) c.ident();
      else if (c.accept('CHECK')) c.skipGroupIf();
      else if (c.accept('COLLATE', 'CHARSET')) c.take();
      else if (c.acceptSeq('CHARACTER', 'SET')) c.take();
      else c.take();
    }
    if (col.pk) col.nullable = false;
    if (t.columns.some((x) => key(x.name) === key(name))) {
      warnings.push(`[${t.name}.${name}] 컬럼이 두 번 정의되어 뒤의 것을 건너뛰었습니다.`);
      return;
    }
    t.columns.push(col);
  }

  function parseTableConstraint(c: Cursor, t: RawTable): void {
    const cname =
      c.accept('CONSTRAINT') && !c.is(0, 'PRIMARY', 'UNIQUE', 'FOREIGN', 'CHECK')
        ? c.ident()
        : undefined;
    const optName = () => (c.isPunct('(') ? undefined : c.ident());
    if (c.accept('PRIMARY')) {
      c.expect('KEY');
      c.accept('CLUSTERED', 'NONCLUSTERED');
      optName();
      const cols = columnList(c);
      if (cols) t.primaryKey = cols;
    } else if (c.accept('UNIQUE')) {
      c.accept('KEY', 'INDEX');
      c.accept('CLUSTERED', 'NONCLUSTERED');
      const name = optName() ?? cname;
      const cols = columnList(c);
      if (cols) t.indexes.push({ name, columns: cols, unique: true });
    } else if (c.accept('FOREIGN')) {
      c.expect('KEY');
      optName();
      const cols = columnList(c);
      c.expect('REFERENCES');
      const ref = c.qualified().at(-1)!;
      const refCols = c.isPunct('(') ? columnList(c) : [];
      if (cols && refCols) t.fks.push({ columns: cols, refTable: ref, refColumns: refCols });
    } else if (c.accept('KEY', 'INDEX')) {
      const name = optName();
      const cols = columnList(c);
      if (cols) t.indexes.push({ name, columns: cols, unique: false });
    } else if (c.accept('DEFAULT')) {
      // MSSQL: ADD CONSTRAINT DF_x DEFAULT (v) FOR col
      const v = c.expr(new Set(['FOR']));
      c.expect('FOR');
      const target = key(c.ident());
      const col = t.columns.find((x) => key(x.name) === target);
      if (col) col.default = v;
    } else if (c.is(0, 'FULLTEXT', 'SPATIAL')) {
      warnings.push(`[${t.name}]의 ${c.take().upper} 인덱스는 지원하지 않아 건너뛰었습니다.`);
    }
    // CHECK·EXCLUDE 등은 무시
  }

  function createTable(c: Cursor): void {
    if (c.accept('IF')) {
      c.expect('NOT');
      c.expect('EXISTS');
    }
    const name = c.qualified().at(-1)!;
    if (!c.isPunct('(')) {
      warnings.push(`[${name}] CREATE TABLE … AS/LIKE 구문은 지원하지 않아 건너뛰었습니다.`);
      return;
    }
    const body = c.group();
    if (tables.has(key(name))) {
      warnings.push(`[${name}] 테이블이 두 번 정의되어 뒤의 것을 건너뛰었습니다.`);
      return;
    }
    const t: RawTable = { name, comment: '', columns: [], primaryKey: [], fks: [], indexes: [] };
    for (const part of splitTop(body)) {
      const pc = new Cursor(part, c.sql);
      const first = part[0];
      if (!first) continue;
      if (first.kind === 'word' && TABLE_CONSTRAINT.has(first.upper)) parseTableConstraint(pc, t);
      else parseColumn(pc, t);
    }
    // 테이블 옵션: MySQL COMMENT [=] '...'
    while (!c.done) {
      if (c.accept('COMMENT')) {
        c.acceptPunct('=');
        t.comment = c.string();
      } else c.take();
    }
    tables.set(key(name), t);
  }

  function alterTable(c: Cursor): void {
    c.accept('ONLY');
    if (c.accept('IF')) c.expect('EXISTS');
    const t = table(c.qualified().at(-1)!);
    if (!t) return;
    if (c.accept('WITH')) c.accept('CHECK', 'NOCHECK');
    if (c.is(0, 'CHECK', 'NOCHECK') && c.is(1, 'CONSTRAINT')) return;
    for (const part of splitTop(c.t.slice(c.i))) {
      const a = new Cursor(part, c.sql);
      if (a.accept('ADD')) {
        if (a.done) continue;
        const first = a.peek()!;
        if (first.kind === 'word' && TABLE_CONSTRAINT.has(first.upper)) {
          parseTableConstraint(a, t);
        } else {
          a.accept('COLUMN');
          if (a.accept('IF')) a.acceptSeq('NOT', 'EXISTS');
          parseColumn(a, t);
        }
      } else if (a.accept('ALTER')) {
        a.accept('COLUMN');
        const target = key(a.ident());
        const col = t.columns.find((x) => key(x.name) === target);
        if (!col) continue;
        if (a.acceptSeq('SET', 'DEFAULT')) col.default = a.expr();
        else if (a.acceptSeq('SET', 'NOT', 'NULL')) col.nullable = false;
        else if (a.acceptSeq('DROP', 'NOT', 'NULL')) col.nullable = !col.pk;
        else if (a.accept('ADD') && a.accept('GENERATED')) col.autoIncrement = true;
      } else if (a.accept('OWNER')) {
        // pg_dump 소유자 지정 — 무시
      } else {
        warnings.push(
          `[${t.name}] 지원하지 않는 ALTER TABLE 구문을 건너뛰었습니다: ${a.raw(0, 3)}…`,
        );
      }
    }
  }

  function createIndex(c: Cursor, unique: boolean): void {
    c.accept('CLUSTERED', 'NONCLUSTERED');
    c.expect('INDEX');
    c.accept('CONCURRENTLY');
    if (c.accept('IF')) c.acceptSeq('NOT', 'EXISTS');
    const name = c.is(0, 'ON') ? undefined : c.qualified().at(-1);
    c.expect('ON');
    c.accept('ONLY');
    const t = table(c.qualified().at(-1)!);
    if (!t) return;
    if (c.accept('USING')) c.take();
    const cols = columnList(c);
    if (!cols) {
      warnings.push(`[${name ?? t.name}] 식 인덱스는 지원하지 않아 건너뛰었습니다.`);
      return;
    }
    t.indexes.push({ name, columns: cols, unique });
  }

  function commentOn(c: Cursor): void {
    if (c.accept('TABLE')) {
      const t = table(c.qualified().at(-1)!);
      c.expect('IS');
      const v = c.string();
      if (t) t.comment = v;
    } else if (c.accept('COLUMN')) {
      const parts = c.qualified();
      c.expect('IS');
      const v = c.string();
      const t = table(parts.at(-2) ?? '');
      const col = t?.columns.find((x) => key(x.name) === key(parts.at(-1)!));
      if (col) col.comment = v;
    }
  }

  function extendedProperty(c: Cursor): void {
    if (c.qualified().at(-1)!.toLowerCase() !== 'sp_addextendedproperty') return;
    const positional = [
      '@name',
      '@value',
      '@level0type',
      '@level0name',
      '@level1type',
      '@level1name',
      '@level2type',
      '@level2name',
    ];
    const args = new Map<string, string>();
    splitTop(c.t.slice(c.i)).forEach((part, k) => {
      const named = part[0]?.value.startsWith('@') && part[1]?.value === '=';
      const name = named ? part[0]!.value.toLowerCase() : positional[k];
      const v = part[named ? 2 : 0];
      if (name && v) args.set(name, v.value);
    });
    if (args.get('@name') !== 'MS_Description') return;
    if (args.get('@level1type')?.toUpperCase() !== 'TABLE') return;
    const t = table(args.get('@level1name') ?? '');
    if (!t) return;
    const value = args.get('@value') ?? '';
    if (args.get('@level2type')?.toUpperCase() === 'COLUMN') {
      const col = t.columns.find((x) => key(x.name) === key(args.get('@level2name') ?? ''));
      if (col) col.comment = value;
    } else t.comment = value;
  }

  for (const stmt of splitStatements(tokenize(sql))) {
    const c = new Cursor(stmt, sql);
    try {
      if (c.accept('CREATE')) {
        c.acceptSeq('OR', 'REPLACE');
        c.accept('GLOBAL', 'LOCAL');
        c.accept('TEMPORARY', 'TEMP', 'UNLOGGED');
        if (c.accept('TABLE')) createTable(c);
        else if (c.is(0, 'INDEX', 'CLUSTERED', 'NONCLUSTERED')) createIndex(c, false);
        else if (c.accept('UNIQUE')) createIndex(c, true);
        else warnings.push(`지원하지 않는 구문을 건너뛰었습니다: ${c.raw(0, 3)}…`);
      } else if (c.accept('ALTER')) {
        if (c.accept('TABLE')) alterTable(c);
      } else if (c.accept('COMMENT')) {
        c.expect('ON');
        commentOn(c);
      } else if (c.accept('EXEC', 'EXECUTE')) {
        extendedProperty(c);
      }
      // INSERT·SET·USE·DROP 등은 구조와 무관하므로 무시
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      warnings.push(`해석하지 못한 구문을 건너뛰었습니다(${e.message}): ${c.raw(0, 4)}…`);
    }
  }
  return { data: build([...tables.values()], warnings), warnings };
}

function build(tables: RawTable[], warnings: string[]): DiagramData {
  const key = (s: string) => s.toLowerCase();
  const entities: EntityData[] = [];
  const byTable = new Map<string, EntityData>();
  const indexNames: string[] = [];

  for (const t of tables) {
    const pkOrder = t.primaryKey.map(key);
    for (const c of t.columns) {
      if (pkOrder.includes(key(c.name))) {
        c.pk = true;
        c.nullable = false;
      }
    }
    for (const missing of t.primaryKey.filter(
      (p) => !t.columns.some((c) => key(c.name) === key(p)),
    )) {
      warnings.push(`[${t.name}] PK 컬럼 [${missing}]이(가) 없습니다.`);
    }
    // PK는 PRIMARY KEY (...) 순서, 나머지는 정의 순서
    const rank = (c: RawColumn) => {
      const k = pkOrder.indexOf(key(c.name));
      return k === -1 ? pkOrder.length : k;
    };
    const ordered = [
      ...t.columns.filter((c) => c.pk).sort((a, b) => rank(a) - rank(b)),
      ...t.columns.filter((c) => !c.pk),
    ];
    const keys = orderKeys(ordered.length);
    const columns: ColumnData[] = ordered.map((c, k) => ({
      id: newId(),
      name: c.name,
      pName: c.name,
      domainId: null,
      type: c.type,
      nullable: c.nullable,
      default: c.default,
      comment: c.comment,
      pk: c.pk,
      unique: c.unique,
      autoIncrement: c.autoIncrement,
      order: keys[k]!,
    }));
    const colId = (n: string) => columns.find((c) => key(c.pName) === key(n))?.id;

    const indexes: IndexData[] = [];
    for (const ix of t.indexes) {
      const ids = ix.columns.map(colId);
      if (ids.some((id) => id === undefined)) {
        warnings.push(
          `[${t.name}] 인덱스의 컬럼을 찾지 못해 건너뛰었습니다: ${ix.columns.join(', ')}`,
        );
        continue;
      }
      // 단일 컬럼 UNIQUE는 컬럼 속성으로
      if (ix.unique && ids.length === 1 && ix.name === undefined) {
        columns.find((c) => c.id === ids[0])!.unique = true;
        continue;
      }
      const name = nameWithNumbering(ix.name ?? `${ix.unique ? 'UQ' : 'IX'}_${t.name}`, indexNames);
      indexNames.push(name);
      indexes.push({ id: newId(), name, unique: ix.unique, columnIds: ids as string[] });
    }

    const entity: EntityData = {
      id: newId(),
      name: t.name,
      pName: t.name,
      comment: t.comment,
      color: 'default',
      position: { x: 0, y: 0 },
      columns,
      indexes,
    };
    entities.push(entity);
    byTable.set(key(t.name), entity);
  }

  const relations: RelationData[] = [];
  for (const t of tables) {
    const child = byTable.get(key(t.name))!;
    for (const fk of t.fks) {
      const label = `[${t.name}(${fk.columns.join(', ')}) → ${fk.refTable}]`;
      const parent = byTable.get(key(fk.refTable));
      if (!parent) {
        warnings.push(`${label} 참조 테이블이 스크립트에 없어 관계를 만들지 않았습니다.`);
        continue;
      }
      const parentPks = parent.columns.filter((c) => c.pk);
      const refs = fk.refColumns.length
        ? fk.refColumns.map((n) => parent.columns.find((c) => key(c.pName) === key(n)))
        : parentPks;
      const cols = fk.columns.map((n) => child.columns.find((c) => key(c.pName) === key(n)));
      if (refs.length !== cols.length || refs.some((r) => !r) || cols.some((c) => !c)) {
        warnings.push(`${label} 컬럼을 맞출 수 없어 관계를 만들지 않았습니다.`);
        continue;
      }
      if (refs.some((r) => !r!.pk)) {
        warnings.push(`${label} PK가 아닌 컬럼을 참조하는 FK는 관계로 만들지 않았습니다.`);
        continue;
      }
      const identifying = parent !== child && cols.every((c) => c!.pk);
      relations.push({
        id: newId(),
        parentId: parent.id,
        childId: child.id,
        identifying,
        cardinality: cardinalityOf(
          child,
          cols.map((c) => c!.id),
        ),
        mappings: cols.map((c, k) => ({ parentColumnId: refs[k]!.id, childColumnId: c!.id })),
      });
    }
  }
  return { entities, relations, domains: [] };
}

/**
 * FK 컬럼이 자식에서 유일(UNIQUE 컬럼·유니크 인덱스·PK 전체와 일치)하면 부모 하나에 자식 0..1,
 * 아니면 0..N.
 */
export function cardinalityOf(child: EntityData, fkIds: string[]): Cardinality {
  const same = (ids: string[]) =>
    ids.length === fkIds.length && ids.every((i) => fkIds.includes(i));
  const unique =
    (fkIds.length === 1 && child.columns.find((c) => c.id === fkIds[0])!.unique) ||
    child.indexes.some((i) => i.unique && same(i.columnIds)) ||
    same(child.columns.filter((c) => c.pk).map((c) => c.id));
  return unique ? 'ZERO_OR_ONE' : 'ZERO_OR_MANY';
}
