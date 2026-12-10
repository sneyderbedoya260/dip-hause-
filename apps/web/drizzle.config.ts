import { defineConfig } from 'drizzle-kit';

// Solo se usa para GENERAR migraciones (npm run db:generate) y para db:studio. Se aplican con db:migrate / al arrancar la app.
export default defineConfig({
  dialect: 'postgresql', schema: './src/db/schema.ts', out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/diphouse' },
});
