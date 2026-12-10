import path from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { cleanUrl } from './url';
import { settings } from './schema';

const LOCK = 727274;
/**
 * Aplica las migraciones pendientes (idempotente) y deja la configuración base. Nunca borra datos.
 * Usa una conexión DIRECTA (no la del pool/PgBouncer) y un candado de Postgres para que dos instancias
 * (Render/Vercel pueden arrancar varias a la vez) no migren al mismo tiempo.
 */
export async function runMigrations() {
  const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5433/diphouse';
  const sql = postgres(cleanUrl(url), { max: 1, onnotice: () => {}, connect_timeout: 15 });
  try {
    await sql`select pg_advisory_lock(${LOCK})`;
    const db = drizzle(sql);
    await migrate(db, { migrationsFolder: process.env.MIGRATIONS_DIR || path.join(process.cwd(), 'drizzle') });
    await db.insert(settings).values({ id: 1 }).onConflictDoNothing();
    await sql`select pg_advisory_unlock(${LOCK})`;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1]?.endsWith('migrate.ts')) {
  runMigrations().then(() => console.log('Migraciones aplicadas')).catch(e => { console.error(e); process.exit(1); });
}
