#!/usr/bin/env node
// Compilación en Vercel: aplica las migraciones (solo en producción, o si MIGRATE_ON_BUILD=true) y compila.
// Así una vista previa de una rama nunca cambia la base de producción, salvo que ese entorno tenga su propia base.
import { execSync } from 'node:child_process';
const run = c => execSync(c, { stdio: 'inherit' });
const env = process.env.VERCEL_ENV || 'local';
if (env === 'production' || process.env.MIGRATE_ON_BUILD === 'true') run('npx tsx src/db/migrate.ts');
else console.log(`[vercel-build] migraciones omitidas en «${env}» (define MIGRATE_ON_BUILD=true si este entorno tiene su propia base)`);
run('npx next build --webpack');
