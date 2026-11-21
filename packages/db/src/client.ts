import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite, type PgliteDatabase } from 'drizzle-orm/pglite';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { schema, type TutorAiSchema } from './schema.js';

export type TutorAiPgDb = NodePgDatabase<TutorAiSchema>;
export type TutorAiPgliteDb = PgliteDatabase<TutorAiSchema>;
export type TutorAiDb = PgDatabase<PgQueryResultHKT, TutorAiSchema>;

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const INITIAL_SQL_PATH = resolve(CURRENT_DIR, '../drizzle/0000_initial.sql');
const EXTENSIONS_SQL_PATH = resolve(CURRENT_DIR, '../drizzle/0001_extensions.sql');

export function getInitialMigrationSql(): string {
  return readFileSync(INITIAL_SQL_PATH, 'utf8');
}

export function getExtensionsMigrationSql(): string {
  return readFileSync(EXTENSIONS_SQL_PATH, 'utf8');
}

export function createPgDb(connectionString: string): { db: TutorAiPgDb; pool: Pool } {
  const pool = new Pool({ connectionString });
  const db = drizzlePg(pool, { schema });
  return { db, pool };
}

export async function createPgliteDb(
  dataDir?: string,
  options: { applyMigration?: boolean } = {},
): Promise<{ db: TutorAiPgliteDb; client: PGlite }> {
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  if (options.applyMigration !== false) {
    await applyInitialMigration(client);
  }
  const db = drizzlePglite(client, { schema });
  return { db, client };
}

export async function applyInitialMigration(client: PGlite | Pool): Promise<void> {
  const sql = getInitialMigrationSql();
  if ('exec' in client) {
    await client.exec(sql);
  } else {
    await client.query(sql);
  }
}
