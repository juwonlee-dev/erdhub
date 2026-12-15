import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import * as schema from './schema.js';

export function createDb(url: string, opts: { max?: number } = {}) {
  const client = postgres(url, { max: opts.max ?? 10, onnotice: () => {} });
  const db = drizzle(client, { schema });
  return { db, client };
}

export type Db = ReturnType<typeof createDb>['db'];

// 소스(src/db/index.ts)로 돌 때와 번들(dist/index.js)로 돌 때 apps/server/drizzle까지의 깊이가 다르다
const migrationsFolder = fileURLToPath(
  new URL(
    import.meta.url.endsWith('/db/index.ts') ? '../../drizzle' : '../drizzle',
    import.meta.url,
  ),
);

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder });
}
