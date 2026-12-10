import { and, eq, inArray, isNull, lt, or, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import { appointments, authTokens, evidence, sessions } from '@/db/schema';
import { getSettings } from './availability';
import { purgeRateLimits } from './auth/ratelimit';
import { addDaysStr, dayKey } from './tz';
import { storage } from './storage';

/** Borra las evidencias que se subieron pero nunca se usaron en una cita (más de 24 h). */
export async function cleanupEvidence() {
  const rows = await db.select({ id: evidence.id, fileName: evidence.fileName }).from(evidence).where(and(isNull(evidence.appointmentId), lt(evidence.createdAt, new Date(Date.now() - 24 * 3600e3)))).limit(5000);
  await storage.remove('private', rows.map(r => r.fileName));
  if (rows.length) await db.delete(evidence).where(inArray(evidence.id, rows.map(r => r.id)));
  return rows.length;
}
/** Política de retención: borra las evidencias de citas cerradas (completadas/canceladas) con más de N días. 0 = nunca. */
export async function purgeOldEvidence() {
  const { retention } = await getSettings();
  if (!retention) return 0;
  const cutoff = addDaysStr(dayKey(new Date()), -retention);
  const aps = await db.select({ id: appointments.id }).from(appointments).where(and(lt(appointments.date, cutoff), inArray(appointments.status, ['completada', 'cancelada']), eq(appointments.evidencePurged, false)));
  let n = 0;
  for (let i = 0; i < aps.length; i += 400) {
    const ids = aps.slice(i, i + 400).map(a => a.id);
    const rows = await db.select({ id: evidence.id, fileName: evidence.fileName }).from(evidence).where(inArray(evidence.appointmentId, ids));
    await storage.remove('private', rows.map(r => r.fileName));
    if (rows.length) await db.delete(evidence).where(inArray(evidence.id, rows.map(r => r.id)));
    await db.update(appointments).set({ evidencePurged: true }).where(inArray(appointments.id, ids));
    n += rows.length;
  }
  return n;
}
/** Limpieza general: evidencias huérfanas, retención, subidas a medias, sesiones y tokens vencidos, límites de intentos. */
export async function runMaintenance() {
  const orphans = await cleanupEvidence();
  const purged = await purgeOldEvidence();
  await storage.sweep();
  const now = new Date();
  await db.delete(sessions).where(or(lt(sessions.expiresAt, now), lt(sessions.absoluteExpiresAt, now)));
  await db.delete(authTokens).where(or(lt(authTokens.expiresAt, new Date(Date.now() - 24 * 3600e3)), and(isNotNull(authTokens.usedAt), lt(authTokens.expiresAt, now))));
  await purgeRateLimits();
  return { orphans, purged };
}
export function startMaintenance() {
  const g = globalThis as { __dhMaint?: NodeJS.Timeout };
  if (g.__dhMaint) return;
  const run = () => runMaintenance().catch(e => console.error('[mantenimiento]', e));
  g.__dhMaint = setInterval(run, 3600e3);
  setTimeout(run, 30_000); // no compite con el arranque
}
