export const DIALECTS = ['mysql', 'postgresql', 'oracle', 'mssql', 'sqlite'] as const;
export type Dialect = (typeof DIALECTS)[number];

export const DIALECT_LABELS: Record<Dialect, string> = {
  mysql: 'MySQL (MariaDB)',
  postgresql: 'PostgreSQL',
  oracle: 'Oracle',
  mssql: 'SQL Server (MSSQL)',
  sqlite: 'SQLite',
};

/** 식별자 인용. 예약어나 따옴표가 든 이름도 깨지지 않게 한다 */
export function quoteIdent(d: Dialect, name: string): string {
  switch (d) {
    case 'mysql':
      return `\`${name.replaceAll('`', '``')}\``;
    case 'mssql':
      return `[${name.replaceAll(']', ']]')}]`;
    default:
      return `"${name.replaceAll('"', '""')}"`;
  }
}

/** 문자열 리터럴. MySQL은 기본 설정에서 백슬래시도 이스케이프 문자라서 함께 처리 */
export function quoteString(d: Dialect, s: string): string {
  let v = s.replaceAll("'", "''");
  if (d === 'mysql') v = v.replaceAll('\\', '\\\\');
  return d === 'mssql' ? `N'${v}'` : `'${v}'`;
}
