// Solo para pruebas: borra los contadores del límite de intentos (las pruebas inician sesión muchas veces seguidas).
import postgres from 'postgres';
const sql = postgres(process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5433/diphouse', { max: 1, onnotice: () => {} });
const r = await sql`delete from rate_limits`; console.log(`límites de intentos reiniciados (${r.count})`); await sql.end();
