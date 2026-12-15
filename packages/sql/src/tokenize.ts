/**
 * SQL 토크나이저. 문자열·인용 식별자·주석을 정확히 처리한다
 * (문자열 안의 `;`·`--`, 공백이 든 식별자도 깨지지 않는다).
 */
export type TokenKind =
  /** 인용 없는 단어(키워드·식별자·숫자) */
  | 'word'
  /** `x` 또는 [x] — 항상 식별자 */
  | 'ident'
  /** "x" — 표준 SQL은 식별자, MySQL은 문자열일 수도 있어 문맥이 정한다 */
  | 'dq'
  /** 'x', N'x', E'x' */
  | 'string'
  | 'punct';

export interface Token {
  kind: TokenKind;
  /** 인용을 벗긴 값 */
  value: string;
  /** word일 때 대문자 값, 아니면 빈 문자열 */
  upper: string;
  start: number;
  end: number;
}

const WORD = /[\p{L}\p{N}_$@#]/u;

function readQuoted(sql: string, i: number, close: string, backslash: boolean) {
  let value = '';
  let j = i + 1;
  while (j < sql.length) {
    const ch = sql[j]!;
    if (backslash && ch === '\\' && (sql[j + 1] === close || sql[j + 1] === '\\')) {
      value += sql[j + 1];
      j += 2;
    } else if (ch === close) {
      if (sql[j + 1] === close) {
        value += close;
        j += 2;
      } else return { value, end: j + 1 };
    } else {
      value += ch;
      j++;
    }
  }
  return { value, end: sql.length };
}

/** 줄에 GO만 있으면(MSSQL 배치 구분자) 문장 끝으로 본다 */
function isGoLine(sql: string, start: number, end: number): boolean {
  const lineStart = sql.lastIndexOf('\n', start - 1) + 1;
  const nl = sql.indexOf('\n', end);
  const lineEnd = nl === -1 ? sql.length : nl;
  return sql.slice(lineStart, start).trim() === '' && sql.slice(end, lineEnd).trim() === '';
}

export function tokenize(sql: string): Token[] {
  const out: Token[] = [];
  const push = (kind: TokenKind, value: string, start: number, end: number) =>
    out.push({ kind, value, upper: kind === 'word' ? value.toUpperCase() : '', start, end });
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === '-' && next === '-') {
      const nl = sql.indexOf('\n', i);
      i = nl === -1 ? sql.length : nl;
    } else if (ch === '#' && (next === undefined || /\s/.test(next))) {
      const nl = sql.indexOf('\n', i);
      i = nl === -1 ? sql.length : nl;
    } else if (ch === '/' && next === '*') {
      const close = sql.indexOf('*/', i + 2);
      i = close === -1 ? sql.length : close + 2;
    } else if (ch === "'") {
      const q = readQuoted(sql, i, "'", true);
      push('string', q.value, i, q.end);
      i = q.end;
    } else if (/[nNeE]/.test(ch) && next === "'" && !WORD.test(sql[i - 1] ?? ' ')) {
      const q = readQuoted(sql, i + 1, "'", true);
      push('string', q.value, i, q.end);
      i = q.end;
    } else if (ch === '"') {
      const q = readQuoted(sql, i, '"', false);
      push('dq', q.value, i, q.end);
      i = q.end;
    } else if (ch === '`') {
      const q = readQuoted(sql, i, '`', false);
      push('ident', q.value, i, q.end);
      i = q.end;
    } else if (ch === '[' && next !== ']') {
      const q = readQuoted(sql, i, ']', false);
      push('ident', q.value, i, q.end);
      i = q.end;
    } else if (ch === ':' && next === ':') {
      push('punct', '::', i, i + 2);
      i += 2;
    } else if (WORD.test(ch)) {
      let j = i + 1;
      while (j < sql.length && WORD.test(sql[j]!)) j++;
      const value = sql.slice(i, j);
      if (value.toUpperCase() === 'GO' && isGoLine(sql, i, j)) push('punct', ';', i, j);
      else push('word', value, i, j);
      i = j;
    } else {
      push('punct', ch, i, i + 1);
      i++;
    }
  }
  return out;
}

/** `;`로 문장을 나눈다(빈 문장 제외) */
export function splitStatements(tokens: Token[]): Token[][] {
  const out: Token[][] = [];
  let cur: Token[] = [];
  for (const t of tokens) {
    if (t.kind === 'punct' && t.value === ';') {
      if (cur.length) out.push(cur);
      cur = [];
    } else cur.push(t);
  }
  if (cur.length) out.push(cur);
  return out;
}
