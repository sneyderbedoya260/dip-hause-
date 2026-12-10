import { Readable } from 'node:stream';
import { inArray } from 'drizzle-orm';
import { ReportQuery } from '@dip/shared';
import { db } from '@/db';
import { users } from '@/db/schema';
import { requireRole } from '@/lib/auth/guard';
import { fail, handle } from '@/lib/http';
import { buildReport, buildSummary, MAX_DAYS } from '@/lib/reports';
import { daysBetween } from '@/lib/tz';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

/** Como mucho N descargas armándose a la vez por instancia; las demás esperan su turno (protege la memoria en planes de 512 MB). */
const MAX = Math.max(1, +(process.env.EXPORT_CONCURRENCY ?? 2));
const g = globalThis as { __dhExports?: { active: number; queue: (() => void)[] } };
const slots = (g.__dhExports ??= { active: 0, queue: [] });
const WAIT_MS = 60_000, RUN_MS = 110_000; // RUN_MS < maxDuration (Vercel corta la función a los 120 s)
/** Espera turno (máx. 60 s). Devuelve una función para liberarlo que solo actúa una vez, o null si no hubo turno. */
function acquire(signal: AbortSignal): Promise<(() => void) | null> {
  let freed = false;
  const release = () => { if (freed) return; freed = true; const next = slots.queue.shift(); if (next) next(); else slots.active--; }; // el turno pasa directo al siguiente
  if (slots.active < MAX) { slots.active++; return Promise.resolve(release); }
  return new Promise(resolve => {
    const wake = () => { clearTimeout(t); signal.removeEventListener('abort', give); resolve(release); };
    const give = () => { clearTimeout(t); const i = slots.queue.indexOf(wake); if (i >= 0) slots.queue.splice(i, 1); resolve(null); };
    const t = setTimeout(give, WAIT_MS);
    signal.addEventListener('abort', give, { once: true });
    slots.queue.push(wake);
  });
}

/** Admin: descarga el reporte del periodo. ?from&to&format=xlsx|pdf  (Excel: todos los datos, en streaming; PDF: gráficos y tablas). */
export const GET = (req: Request) => handle(async () => {
  await requireRole(req, ['admin']);
  const q = ReportQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  if (daysBetween(q.from, q.to) + 1 > MAX_DAYS) return fail(`El periodo máximo es de ${MAX_DAYS} días`);
  const fmt = q.format ?? 'xlsx';
  const name = `reporte-diphouse_${q.from === q.to ? q.from : `${q.from}_a_${q.to}`}.${fmt}`;
  const headers = { 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  const release = await acquire(req.signal);
  if (!release) return fail('Hay varias descargas en curso. Intenta de nuevo en un minuto.', 503);
  if (req.signal.aborted) { release(); return fail('Cancelado', 499); }
  let streaming = false;
  try {
    if (fmt === 'pdf') {
      const body = await (await import('@/lib/report-pdf')).reportPdf(await buildSummary(q.from, q.to)); // el PDF usa solo totales y gráficas
      return new Response(new Uint8Array(body), { headers: { ...headers, 'Content-Type': 'application/pdf' } });
    }
    const r = await buildReport(q.from, q.to);
    const ids = [...new Set(r.appointments.map(a => a.employee).filter(Boolean))];
    const emp = new Map<string, string>(ids.length ? (await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))).map(u => [u.id, u.name] as [string, string]) : []);
    const out = (await import('@/lib/report-xlsx')).reportXlsxStream(r, emp);
    // El turno se libera al terminar, si el navegador cancela la descarga o, como último recurso, a los 110 s
    const stop = () => { if (!out.destroyed) out.destroy(); };
    const timer = setTimeout(stop, RUN_MS);
    req.signal.addEventListener('abort', stop, { once: true });
    out.once('close', () => { clearTimeout(timer); req.signal.removeEventListener('abort', stop); release(); });
    streaming = true;
    return new Response(Readable.toWeb(out) as ReadableStream, { headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
  } finally {
    if (!streaming) release();
  }
});
