#!/usr/bin/env node
// Postgres LOCAL para desarrollo y pruebas (no necesita instalar PostgreSQL ni Docker).
//   npm run db:local            → arranca Postgres 17 en el puerto 5433 (datos en apps/web/.pgdata)
// Deja esta terminal abierta. En apps/web/.env.local usa:
//   DATABASE_URL=postgres://postgres:postgres@localhost:5433/diphouse
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import EmbeddedPostgres from 'embedded-postgres';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.pgdata');
const port = +(process.env.PGPORT_LOCAL ?? 5433);
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port, persistent: true, onLog: () => {}, postgresFlags: ['-c', 'max_connections=200', '-c', 'shared_buffers=256MB'] });

if (!existsSync(path.join(dir, 'PG_VERSION'))) { console.log('Creando la base local por primera vez…'); await pg.initialise(); }
await pg.start();
try { await pg.createDatabase('diphouse'); } catch { /* ya existe */ }
console.log(`Postgres local listo → postgres://postgres:postgres@localhost:${port}/diphouse  (Ctrl+C para detener)`);
const stop = async () => { await pg.stop(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
