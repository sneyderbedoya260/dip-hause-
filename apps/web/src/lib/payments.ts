import { and, eq, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { appointments, orders } from '@/db/schema';

/** Porcentaje de anticipo (DEPOSIT_PERCENT, por defecto 50). Solo se exige si Mercado Pago está configurado. */
export const depositPercent = () => { const n = Number(process.env.DEPOSIT_PERCENT ?? 50); return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 50; };
export const onlineDepositRequired = () => !!process.env.MP_ACCESS_TOKEN && depositPercent() > 0;
/** Anticipo en COP, redondeado a la centena. */
export const depositFor = (priceCop: number) => Math.min(priceCop, Math.max(1000, Math.round(priceCop * depositPercent() / 100 / 100) * 100));

/** Reserva sin anticipo pagado en línea: no se muestra al administrador ni se cuenta, y libera el horario tras 30 min. */
export const notAbandoned = sql`NOT (${appointments.paymentMethod} = 'mercadopago' AND ${appointments.paymentStatus} = 'por_pagar')`;
export const HOLD_MIN = 30;

/** Cobro del saldo (o del total) registrado por el administrador, o pago completo en línea. Idempotente. */
export const markAppointmentPaid = (id: string, mpPaymentId?: string) =>
  db.update(appointments).set({ paymentStatus: 'pagado', paidAt: new Date(), paidCop: sql`${appointments.priceCop}`, ...(mpPaymentId ? { mpPaymentId } : {}) }).where(and(eq(appointments.id, id), ne(appointments.paymentStatus, 'pagado')));
/** Anticipo aprobado por Mercado Pago. Devuelve la cita si fue el primer pago (para enviar el comprobante una sola vez). */
export async function markAppointmentDeposit(id: string, mpPaymentId: string, amount: number) {
  const [a] = await db.select().from(appointments).where(eq(appointments.id, id));
  if (!a || a.paymentStatus !== 'por_pagar') return null;
  const full = amount >= a.priceCop;
  const r = await db.update(appointments).set({ paymentStatus: full ? 'pagado' : 'anticipo', paidAt: new Date(), paidCop: Math.min(amount, a.priceCop), mpPaymentId })
    .where(and(eq(appointments.id, id), eq(appointments.paymentStatus, 'por_pagar'))).returning();
  return r[0] ?? null;
}
export const markOrderPaid = (id: string, mpPaymentId?: string) =>
  db.update(orders).set({ paymentStatus: 'pagado', paidAt: new Date(), ...(mpPaymentId ? { mpPaymentId } : {}) }).where(and(eq(orders.id, id), ne(orders.paymentStatus, 'pagado')));
