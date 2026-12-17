import { and, asc, count, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { AppointmentInput, AppointmentStatus, DateStr } from '@dip/shared';
import { db } from '@/db';
import { appointments, evidence, washExtras, washes } from '@/db/schema';
import { getAuth, requireRole } from '@/lib/auth/guard';
import { availability } from '@/lib/availability';
import { fail, handle, ok } from '@/lib/http';
import { depositFor, notAbandoned, onlineDepositRequired } from '@/lib/payments';

export const dynamic = 'force-dynamic';
const code = () => 'DH-' + Math.random().toString(36).slice(2, 7).toUpperCase();

/** Público: crea una solicitud de cita (queda "pendiente" hasta que el admin la confirme). */
export const POST = (req: Request) => handle(async () => {
  const input = AppointmentInput.parse(await req.json());
  const [w] = await db.select().from(washes).where(eq(washes.id, input.washId));
  if (!w || !w.active) return fail('Lavada no disponible', 404);
  const chosen = input.extraIds.length ? await db.select().from(washExtras).where(and(eq(washExtras.washId, w.id), inArray(washExtras.id, input.extraIds))) : [];
  const durationMin = w.durationMin + chosen.reduce((a, x) => a + x.durationMin, 0);
  const priceCop = w.priceCop + chosen.reduce((a, x) => a + x.priceCop, 0);
  const free = (await availability(durationMin, input.date, 0))[input.date] ?? [];
  if (!free.includes(input.time)) return fail('Ese horario ya no está disponible', 409);
  const evIds = [...new Set(input.evidenceIds)];
  const ev = await db.select({ id: evidence.id }).from(evidence).where(and(inArray(evidence.id, evIds), isNull(evidence.appointmentId)));
  if (ev.length !== evIds.length) return fail('Alguna evidencia no es válida o ya fue usada. Vuelve a subirla.');
  const { washId, extraIds, evidenceIds, acceptPrivacy, ...rest } = input; void evidenceIds; void acceptPrivacy;
  const extras = JSON.stringify(chosen.map(x => ({ name: x.name, priceCop: x.priceCop, durationMin: x.durationMin })));
  const auth = await getAuth(req); // si es un cliente con sesión, la cita queda en su cuenta
  const userId = auth?.user.role === 'customer' ? auth.user.id : undefined;
  const online = onlineDepositRequired(); // con Mercado Pago configurado el anticipo es obligatorio: no se admite «pagar al final»
  const [a] = await db.insert(appointments).values({ ...rest, paymentMethod: online ? 'mercadopago' : rest.paymentMethod, depositCop: online ? depositFor(priceCop) : 0, userId, privacyAcceptedAt: new Date(), washId, washName: w.name, extras, priceCop, durationMin, code: code() }).returning();
  await db.update(evidence).set({ appointmentId: a.id }).where(inArray(evidence.id, evIds));
  return ok({ ...a, evidence: evIds.length }, 201);
});
/**
 * Personal: el admin ve todas; el empleado solo las que tiene asignadas. Todo se filtra en Postgres (con índices):
 *   ?status=pendiente|confirmada|completada|cancelada|todas   ?from=YYYY-MM-DD&to=YYYY-MM-DD   ?limit=300 (máx. 3000)
 *   ?counts=1 → { pendiente: n, confirmada: n, … }
 * Por confirmar / confirmadas salen de la más próxima a la más lejana; el historial, de la más reciente hacia atrás.
 */
export const GET = (req: Request) => handle(async () => {
  const a = await requireRole(req, ['admin', 'employee']);
  const q = new URL(req.url).searchParams;
  const mine = a.user.role === 'employee' ? eq(appointments.assignedTo, a.user.id) : undefined;
  if (q.get('counts')) {
    const rows = await db.select({ status: appointments.status, n: count() }).from(appointments).where(and(mine, notAbandoned)).groupBy(appointments.status);
    return ok(Object.fromEntries(rows.map(r => [r.status, r.n])));
  }
  const status = AppointmentStatus.safeParse(q.get('status')).data;
  const from = DateStr.safeParse(q.get('from')).data, to = DateStr.safeParse(q.get('to')).data;
  const limit = Math.min(3000, Math.max(1, +(q.get('limit') ?? 300) || 300));
  const upcoming = status === 'pendiente' || status === 'confirmada' || !!(from && to);
  const rows = await db.select().from(appointments)
    .where(and(mine, notAbandoned, status ? eq(appointments.status, status) : undefined, from ? gte(appointments.date, from) : undefined, to ? lte(appointments.date, to) : undefined))
    .orderBy(...(upcoming ? [asc(appointments.date), asc(appointments.time)] : [desc(appointments.date), desc(appointments.time)])).limit(limit + 1);
  const more = rows.length > limit, out = rows.slice(0, limit);
  // Evidencias de estas citas en UNA consulta, agrupadas con un Map (antes: un filtro por cada cita)
  const ev = new Map<string, { id: string; kind: 'image' | 'video' }[]>();
  if (out.length) for (const e of await db.select({ id: evidence.id, kind: evidence.kind, appointmentId: evidence.appointmentId }).from(evidence).where(inArray(evidence.appointmentId, out.map(r => r.id)))) {
    const l = ev.get(e.appointmentId!); if (l) l.push({ id: e.id, kind: e.kind }); else ev.set(e.appointmentId!, [{ id: e.id, kind: e.kind }]);
  }
  return NextResponse.json(out.map(r => ({ ...r, evidence: ev.get(r.id) ?? [] })), { headers: { 'X-Has-More': String(more) } });
});
