import { sql } from 'drizzle-orm';
import { db } from '@/db';

/**
 * Límite de intentos COMPARTIDO entre instancias (guardado en Postgres), para que funcione igual
 * en Render con varias instancias o en Vercel (serverless). Una sola consulta atómica por intento.
 * true = permitido. Si la base falla, cae a un límite en memoria (no bloquea el login).
 */
export async function allow(key: string, max: number, windowMs: number) {
  try {
    const rows = await db.execute<{ n: number }>(sql`
      insert into rate_limits (key, n, reset_at) values (${key}, 1, now() + ${windowMs} * interval '1 millisecond')
      on conflict (key) do update set
        n = case when rate_limits.reset_at < now() then 1 else rate_limits.n + 1 end,
        reset_at = case when rate_limits.reset_at < now() then excluded.reset_at else rate_limits.reset_at end
      returning n`);
    return Number(rows[0]?.n ?? 1) <= max;
  } catch (e) {
    console.error('[ratelimit] usando memoria:', (e as Error).message);
    return allowMemory(key, max, windowMs);
  }
}
/** Borra las ventanas vencidas (lo llama el mantenimiento). */
export const purgeRateLimits = () => db.execute(sql`delete from rate_limits where reset_at < now()`);

const buckets = new Map<string, { n: number; reset: number }>();
function allowMemory(key: string, max: number, windowMs: number) {
  const now = Date.now();
  if (buckets.size > 5000) for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
  const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { n: 1, reset: now + windowMs }); return true; }
  return ++b.n <= max;
}
/**
 * IP del cliente. Vercel pone la real en x-real-ip (y no deja falsificarla); Caddy y Render, como primer valor de X-Forwarded-For.
 * CLIENT_IP_HEADER permite elegir otra cabecera de confianza (p. ej. cf-connecting-ip detrás de Cloudflare).
 */
const IP_HEADER = (process.env.CLIENT_IP_HEADER || (process.env.VERCEL ? 'x-real-ip' : 'x-forwarded-for')).toLowerCase();
/** En Render el proxy AGREGA la IP real al final de X-Forwarded-For (lo anterior lo puede escribir el visitante): se usa la última. */
const ON_RENDER = !!process.env.RENDER;
export const clientIp = (req: Request) => {
  const direct = req.headers.get(IP_HEADER)?.split(',')[0].trim();
  if (direct && IP_HEADER !== 'x-forwarded-for') return direct;
  const xff = req.headers.get('x-forwarded-for')?.split(',').map(x => x.trim()).filter(Boolean) ?? [];
  return (ON_RENDER ? xff[xff.length - 1] : xff[0]) || 'local';
};
