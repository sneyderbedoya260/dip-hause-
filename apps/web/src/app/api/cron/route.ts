import { timingSafeEqual } from 'node:crypto';
import { runMaintenance } from '@/lib/maintenance';
import { runNotifications } from '@/lib/notifications';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
/**
 * Tareas programadas para plataformas serverless (Vercel Cron, Render Cron Job o un servicio externo):
 *   GET /api/cron            con  Authorization: Bearer <CRON_SECRET>
 * Envía los recordatorios pendientes (idempotente) y, una vez por hora, hace la limpieza.
 * En un servidor que queda encendido (Render web service, Docker) esto ya corre solo cada minuto.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET || '', got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (secret.length < 16 || got.length !== secret.length || !timingSafeEqual(Buffer.from(got), Buffer.from(secret))) return Response.json({ error: 'No autorizado' }, { status: 401 });
  const out: Record<string, unknown> = {};
  out.notifications = process.env.NOTIFY_ENABLED === 'true' ? await runNotifications().catch(e => ({ error: String(e) })) : 'desactivadas';
  const minute = new Date().getUTCMinutes(), force = new URL(req.url).searchParams.has('maintenance');
  if (force || minute < 10) out.maintenance = await runMaintenance().catch(e => ({ error: String(e) })); // una vez por hora (si el cron corre cada 5-10 min)
  return Response.json({ ok: true, ...out });
}
