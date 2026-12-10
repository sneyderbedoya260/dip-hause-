import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';
import { cleanUrl } from './url';

/**
 * Conexión a Postgres (Render, Neon/Vercel, Supabase o propio).
 * - Una sola conexión compartida por proceso (en desarrollo sobrevive a la recarga en caliente).
 * - En Vercel (serverless) cada instancia abre pocas conexiones: usa la URL «pooled» del proveedor.
 * - Con PgBouncer en modo transacción (Neon -pooler, Supabase :6543, `pgbouncer=true`) se desactivan las sentencias preparadas.
 */
export const DATABASE_URL = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5433/diphouse';
const serverless = !!process.env.VERCEL;
// Neon «-pooler», Supabase (pooler.supabase.com / :6543) o `pgbouncer=true`: PgBouncer en modo transacción
const bouncer = /pgbouncer=true|:6543\/|-pooler\.|pooler\.supabase\.com/.test(DATABASE_URL);

const g = globalThis as { __dhSql?: postgres.Sql };
export const client = g.__dhSql ??= postgres(cleanUrl(DATABASE_URL), {
  max: +(process.env.DB_POOL_MAX || (serverless ? 3 : 10)),
  idle_timeout: serverless ? 5 : 30, // segundos: en serverless se liberan rápido
  connect_timeout: 10,
  max_lifetime: 60 * 30,
  prepare: !bouncer,
  onnotice: () => {},
});
export const db = drizzle(client, { schema });
