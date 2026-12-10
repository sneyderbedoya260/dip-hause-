import { assertProdEnv, isServerless } from './lib/env';
import { runMigrations } from './db/migrate';
import { bootstrapAdmin } from './db/bootstrap';
import { startScheduler } from './lib/notifications';
import { startMaintenance } from './lib/maintenance';

/**
 * Al arrancar:
 *  - Render / Docker (servidor que queda encendido): migra la base, crea el primer admin y programa recordatorios y limpieza.
 *  - Vercel (serverless): las migraciones corren en el build (`vercel-build`) y las tareas en /api/cron (Vercel Cron),
 *    porque las instancias se congelan entre peticiones.
 */
export async function start() {
  assertProdEnv();
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  if (!isServerless() && process.env.MIGRATE_ON_START !== 'false') await runMigrations();
  await bootstrapAdmin();
  if (!isServerless()) { startScheduler(); startMaintenance(); }
  console.log(`[dip-house] base lista (Postgres · archivos: ${process.env.STORAGE_DRIVER || (process.env.S3_PRIVATE_BUCKET ? 's3' : 'local')})`);
}
