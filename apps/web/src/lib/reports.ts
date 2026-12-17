import { and, count, gte, inArray, lt, lte, sql, sum } from 'drizzle-orm';
import { notAbandoned } from './payments';
import { db } from '@/db';
import { appointments, orderItems, orders } from '@/db/schema';
import { addDaysStr, dayKey as rawDayKey, daysBetween, mondayOf, timeKey as rawTimeKey, zonedStart } from './tz';

// Formatear fechas con Intl es costoso: se memoriza por bloques de 15 min (todas las zonas horarias son múltiplos de 15 min).
const memo = <T,>(fn: (d: Date) => T) => { const m = new Map<number, T>(); return (d: Date) => { const k = Math.floor(d.getTime() / 900_000); let v = m.get(k); if (v === undefined) { v = fn(d); if (m.size > 200_000) m.clear(); m.set(k, v); } return v; }; };
const dayKey = memo(rawDayKey);
const timeKey = (d: Date) => rawTimeKey(d);

export const METHOD_LABEL: Record<string, string> = { mercadopago: 'Mercado Pago (en línea)', cash: 'Efectivo / al finalizar' };
const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export const MAX_DAYS = 800;

export type Group = 'day' | 'week' | 'month';
export type DailyRow = { date: string; income: number; incomeAppts: number; incomeOrders: number; payments: number; appts: number; apptsDone: number; ordersMade: number; ordersValue: number };
export type Bucket = { key: string; label: string; income: number; incomeAppts: number; incomeOrders: number; appts: number; ordersMade: number };
export type PaymentRow = { when: string; kind: 'Cita' | 'Pedido'; code: string; customer: string; concept: string; method: string; amount: number };
export type OrderRow = { createdAt: string; code: string; customer: string; phone: string; delivery: string; address: string; items: string; total: number; status: string; paid: boolean; method: string };
export type ApptRow = { date: string; time: string; code: string; customer: string; phone: string; service: string; address: string; price: number; status: string; paid: boolean; method: string; employee: string };
export type Report = {
  from: string; to: string; days: number; group: Group; generatedAt: string; detail: boolean; // detail=false: sin listas de pagos/pedidos/citas (rangos largos en el panel)
  kpis: { income: number; incomeAppts: number; incomeOrders: number; payments: number; avgTicket: number; ordersMade: number; ordersValue: number; ordersDelivered: number; appts: number; apptsDone: number; apptsCancelled: number; receivable: number; refundable: number };
  series: Bucket[]; daily: DailyRow[];
  byMethod: { label: string; income: number; count: number }[]; byService: { name: string; count: number; income: number }[]; byProduct: { name: string; qty: number; income: number }[];
  payments: PaymentRow[]; orders: OrderRow[]; appointments: ApptRow[];
};

export const groupFor = (days: number): Group => (days <= 62 ? 'day' : days <= 183 ? 'week' : 'month');
const bucketKey = (d: string, g: Group) => (g === 'day' ? d : g === 'week' ? mondayOf(d) : d.slice(0, 7));
const bucketLabel = (k: string, g: Group) => (g === 'month' ? `${MONTHS[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}` : `${g === 'week' ? 'sem ' : ''}${k.slice(8, 10)}/${k.slice(5, 7)}`);
const stamp = (d: Date) => `${dayKey(d)} ${timeKey(d)}`;

/**
 * Dinero que entró = pagos RECIBIDOS en el periodo (por fecha de pago, no por fecha del servicio).
 * Los pagos de citas/pedidos cancelados no suman: se muestran aparte como «por reembolsar».
 */
export async function buildReport(from: string, to: string, opts: { detail?: boolean } = {}): Promise<Report> {
  const detail = opts.detail ?? true;
  const days = daysBetween(from, to) + 1;
  const start = zonedStart(from), end = zonedStart(addDaysStr(to, 1));
  // Solo las columnas que el reporte usa (no notas, vehículo, ids de Mercado Pago, etc.)
  const A = { id: appointments.id, code: appointments.code, washName: appointments.washName, priceCop: appointments.priceCop, paidCop: appointments.paidCop, paidAt: appointments.paidAt, status: appointments.status, paymentStatus: appointments.paymentStatus, paymentMethod: appointments.paymentMethod, customerName: appointments.customerName, date: appointments.date, time: appointments.time };
  const AD = { ...A, phone: appointments.phone, address: appointments.address, assignedTo: appointments.assignedTo };
  const O = { id: orders.id, code: orders.code, totalCop: orders.totalCop, paidAt: orders.paidAt, createdAt: orders.createdAt, status: orders.status, paymentStatus: orders.paymentStatus, paymentMethod: orders.paymentMethod, customerName: orders.customerName, phone: orders.phone, delivery: orders.delivery, address: orders.address };
  const [paidA, paidO, madeO, appts] = await Promise.all([
    db.select(A).from(appointments).where(and(inArray(appointments.paymentStatus, ['pagado', 'anticipo']), gte(appointments.paidAt, start), lt(appointments.paidAt, end))),
    db.select(O).from(orders).where(and(eqPaid(orders.paymentStatus), gte(orders.paidAt, start), lt(orders.paidAt, end))),
    db.select(O).from(orders).where(and(gte(orders.createdAt, start), lt(orders.createdAt, end))),
    db.select(AD).from(appointments).where(and(notAbandoned, gte(appointments.date, from), lte(appointments.date, to))),
  ]);
  const incA = paidA.filter(a => a.status !== 'cancelada'), incO = paidO.filter(o => o.status !== 'cancelado');
  const refundable = paidA.filter(a => a.status === 'cancelada').reduce((s, a) => s + a.paidCop, 0) + paidO.filter(o => o.status === 'cancelado').reduce((s, o) => s + o.totalCop, 0);
  const liveAppts = appts.filter(a => a.status !== 'cancelada'), liveOrders = madeO.filter(o => o.status !== 'cancelado');

  const ids = [...new Set([...incO, ...madeO].map(o => o.id))];
  // Ítems agrupados por pedido en un Map (antes: filtrar la lista completa por cada pedido = lento con miles de pedidos)
  const byOrder = new Map<string, { name: string; priceCop: number; qty: number }[]>();
  const I = { orderId: orderItems.orderId, name: orderItems.name, priceCop: orderItems.priceCop, qty: orderItems.qty };
  for (let i = 0; i < ids.length; i += 5000) for (const x of await db.select(I).from(orderItems).where(inArray(orderItems.orderId, ids.slice(i, i + 5000)))) { const l = byOrder.get(x.orderId); if (l) l.push(x); else byOrder.set(x.orderId, [x]); }
  const itemsOf = (id: string) => byOrder.get(id) ?? [];
  const itemsText = (id: string) => itemsOf(id).map(i => `${i.qty} × ${i.name}`).join(', ');

  const daily = new Map<string, DailyRow>();
  for (let i = 0; i < days; i++) { const d = addDaysStr(from, i); daily.set(d, { date: d, income: 0, incomeAppts: 0, incomeOrders: 0, payments: 0, appts: 0, apptsDone: 0, ordersMade: 0, ordersValue: 0 }); }
  const row = (d: string) => daily.get(d);
  for (const a of incA) { const r = row(dayKey(a.paidAt!)); if (r) { r.income += a.paidCop; r.incomeAppts += a.paidCop; r.payments++; } }
  for (const o of incO) { const r = row(dayKey(o.paidAt!)); if (r) { r.income += o.totalCop; r.incomeOrders += o.totalCop; r.payments++; } }
  for (const a of liveAppts) { const r = row(a.date); if (r) { r.appts++; if (a.status === 'completada') r.apptsDone++; } }
  for (const o of liveOrders) { const r = row(dayKey(o.createdAt)); if (r) { r.ordersMade++; r.ordersValue += o.totalCop; } }
  const dailyRows = [...daily.values()];

  const group = groupFor(days), buckets = new Map<string, Bucket>();
  for (const r of dailyRows) {
    const k = bucketKey(r.date, group), b = buckets.get(k) ?? { key: k, label: bucketLabel(k, group), income: 0, incomeAppts: 0, incomeOrders: 0, appts: 0, ordersMade: 0 };
    b.income += r.income; b.incomeAppts += r.incomeAppts; b.incomeOrders += r.incomeOrders; b.appts += r.appts; b.ordersMade += r.ordersMade; buckets.set(k, b);
  }

  const sum = (m: Map<string, { count: number; income: number }>, k: string, v: number) => { const x = m.get(k) ?? { count: 0, income: 0 }; x.count++; x.income += v; m.set(k, x); };
  const methods = new Map<string, { count: number; income: number }>(), services = new Map<string, { count: number; income: number }>(), prods = new Map<string, { qty: number; income: number }>();
  for (const a of incA) { sum(methods, METHOD_LABEL[a.paymentMethod] ?? a.paymentMethod, a.paidCop); sum(services, a.washName, a.paidCop); }
  for (const o of incO) { sum(methods, METHOD_LABEL[o.paymentMethod] ?? o.paymentMethod, o.totalCop); for (const i of itemsOf(o.id)) { const x = prods.get(i.name) ?? { qty: 0, income: 0 }; x.qty += i.qty; x.income += i.qty * i.priceCop; prods.set(i.name, x); } }

  const income = incA.reduce((s, a) => s + a.paidCop, 0) + incO.reduce((s, o) => s + o.totalCop, 0);
  const payments = incA.length + incO.length;
  const payRows: PaymentRow[] = !detail ? [] : [
    ...incA.map(a => ({ when: stamp(a.paidAt!), kind: 'Cita' as const, code: a.code, customer: a.customerName, concept: a.washName, method: METHOD_LABEL[a.paymentMethod] ?? a.paymentMethod, amount: a.paidCop })),
    ...incO.map(o => ({ when: stamp(o.paidAt!), kind: 'Pedido' as const, code: o.code, customer: o.customerName, concept: itemsText(o.id), method: METHOD_LABEL[o.paymentMethod] ?? o.paymentMethod, amount: o.totalCop })),
  ].sort((a, b) => a.when.localeCompare(b.when));

  return {
    from, to, days, group, generatedAt: stamp(new Date()),
    kpis: {
      income, incomeAppts: dailyRows.reduce((s, r) => s + r.incomeAppts, 0), incomeOrders: dailyRows.reduce((s, r) => s + r.incomeOrders, 0), payments, avgTicket: payments ? Math.round(income / payments) : 0,
      ordersMade: liveOrders.length, ordersValue: liveOrders.reduce((s, o) => s + o.totalCop, 0), ordersDelivered: liveOrders.filter(o => o.status === 'entregado').length,
      appts: liveAppts.length, apptsDone: liveAppts.filter(a => a.status === 'completada').length, apptsCancelled: appts.length - liveAppts.length,
      receivable: liveAppts.filter(a => a.paymentStatus !== 'pagado').reduce((s, a) => s + a.priceCop - a.paidCop, 0) + liveOrders.filter(o => o.paymentStatus !== 'pagado').reduce((s, o) => s + o.totalCop, 0), refundable,
    },
    series: [...buckets.values()], daily: dailyRows,
    byMethod: [...methods].map(([label, v]) => ({ label, ...v })).sort((a, b) => b.income - a.income),
    byService: [...services].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.income - a.income),
    byProduct: [...prods].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.income - a.income),
    detail,
    payments: detail ? payRows : [],
    orders: !detail ? [] : madeO.map(o => ({ createdAt: stamp(o.createdAt), code: o.code, customer: o.customerName, phone: o.phone, delivery: o.delivery === 'envio' ? 'Envío' : 'Recoger', address: o.address, items: itemsText(o.id), total: o.totalCop, status: o.status, paid: o.paymentStatus === 'pagado', method: METHOD_LABEL[o.paymentMethod] ?? o.paymentMethod })).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    appointments: !detail ? [] : appts.map(a => ({ date: a.date, time: a.time, code: a.code, customer: a.customerName, phone: a.phone, service: a.washName, address: a.address, price: a.priceCop, status: a.status, paid: a.paymentStatus === 'pagado', method: METHOD_LABEL[a.paymentMethod] ?? a.paymentMethod, employee: a.assignedTo ?? '' })).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)),
  };
}
import { eq } from 'drizzle-orm';
const eqPaid = (col: Parameters<typeof eq>[0]) => eq(col, 'pagado');

/* ======================================================================================
 * Resumen para el PANEL (rangos de varios días): los totales se calculan DENTRO de Postgres (GROUP BY por día
 * en la zona horaria del negocio). Viajan ~cientos de filas en vez de decenas de miles: un año completo
 * con 15.000 citas responde en milisegundos y casi sin memoria. Mismas reglas y mismos números que buildReport.
 * ==================================================================================== */
const TZ = process.env.BUSINESS_TZ || 'America/Bogota';
type N = number | string | null;
const num = (v: N) => Number(v ?? 0);

export async function buildSummary(from: string, to: string): Promise<Report> {
  const days = daysBetween(from, to) + 1;
  const start = zonedStart(from), end = zonedStart(addDaysStr(to, 1));
  const dayOf = (col: unknown) => sql<string>`to_char(${col} at time zone ${TZ}, 'YYYY-MM-DD')`;
  const [payA, payO, made, ap, prods] = await Promise.all([
    // Pagos de citas recibidos en el periodo, por día de pago / método / servicio / si la cita se canceló
    db.select({ d: dayOf(appointments.paidAt), m: appointments.paymentMethod, s: appointments.washName, canc: sql<boolean>`${appointments.status} = 'cancelada'`, n: count(), v: sum(appointments.paidCop) })
      .from(appointments).where(and(inArray(appointments.paymentStatus, ['pagado', 'anticipo']), gte(appointments.paidAt, start), lt(appointments.paidAt, end))).groupBy(sql`1, 2, 3, 4`),
    db.select({ d: dayOf(orders.paidAt), m: orders.paymentMethod, canc: sql<boolean>`${orders.status} = 'cancelado'`, n: count(), v: sum(orders.totalCop) })
      .from(orders).where(and(eqPaid(orders.paymentStatus), gte(orders.paidAt, start), lt(orders.paidAt, end))).groupBy(sql`1, 2, 3`),
    // Pedidos hechos en el periodo (por día de creación)
    db.select({ d: dayOf(orders.createdAt), st: orders.status, paid: sql<boolean>`${orders.paymentStatus} = 'pagado'`, n: count(), v: sum(orders.totalCop) })
      .from(orders).where(and(gte(orders.createdAt, start), lt(orders.createdAt, end))).groupBy(sql`1, 2, 3`),
    // Citas del periodo (por fecha del servicio)
    db.select({ d: appointments.date, st: appointments.status, paid: sql<boolean>`${appointments.paymentStatus} = 'pagado'`, n: count(), v: sql<string>`sum(${appointments.priceCop} - ${appointments.paidCop})` })
      .from(appointments).where(and(notAbandoned, gte(appointments.date, from), lte(appointments.date, to))).groupBy(sql`1, 2, 3`),
    // Productos vendidos (pedidos pagados en el periodo y no cancelados)
    db.select({ name: orderItems.name, qty: sum(orderItems.qty), income: sql<string>`sum(${orderItems.qty} * ${orderItems.priceCop})` })
      .from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(and(eqPaid(orders.paymentStatus), sql`${orders.status} <> 'cancelado'`, gte(orders.paidAt, start), lt(orders.paidAt, end))).groupBy(orderItems.name),
  ]);

  const daily = new Map<string, DailyRow>();
  for (let i = 0; i < days; i++) { const d = addDaysStr(from, i); daily.set(d, { date: d, income: 0, incomeAppts: 0, incomeOrders: 0, payments: 0, appts: 0, apptsDone: 0, ordersMade: 0, ordersValue: 0 }); }
  const methods = new Map<string, { count: number; income: number }>(), services = new Map<string, { count: number; income: number }>();
  const add = (m: Map<string, { count: number; income: number }>, k: string, n: number, v: number) => { const x = m.get(k) ?? { count: 0, income: 0 }; x.count += n; x.income += v; m.set(k, x); };
  let refundable = 0, receivable = 0;
  for (const r of payA) {
    const n = num(r.n), v = num(r.v);
    if (r.canc) { refundable += v; continue; }
    const row = daily.get(r.d); if (row) { row.income += v; row.incomeAppts += v; row.payments += n; }
    add(methods, METHOD_LABEL[r.m] ?? r.m, n, v); add(services, r.s, n, v);
  }
  for (const r of payO) {
    const n = num(r.n), v = num(r.v);
    if (r.canc) { refundable += v; continue; }
    const row = daily.get(r.d); if (row) { row.income += v; row.incomeOrders += v; row.payments += n; }
    add(methods, METHOD_LABEL[r.m] ?? r.m, n, v);
  }
  let ordersMade = 0, ordersValue = 0, ordersDelivered = 0;
  for (const r of made) {
    if (r.st === 'cancelado') continue;
    const n = num(r.n), v = num(r.v);
    ordersMade += n; ordersValue += v; if (r.st === 'entregado') ordersDelivered += n; if (!r.paid) receivable += v;
    const row = daily.get(r.d); if (row) { row.ordersMade += n; row.ordersValue += v; }
  }
  let appts = 0, apptsDone = 0, apptsCancelled = 0;
  for (const r of ap) {
    const n = num(r.n), v = num(r.v);
    if (r.st === 'cancelada') { apptsCancelled += n; continue; }
    appts += n; if (r.st === 'completada') apptsDone += n; if (!r.paid) receivable += v;
    const row = daily.get(r.d); if (row) { row.appts += n; if (r.st === 'completada') row.apptsDone += n; }
  }
  const dailyRows = [...daily.values()];
  const group = groupFor(days), buckets = new Map<string, Bucket>();
  for (const r of dailyRows) {
    const k = bucketKey(r.date, group), b = buckets.get(k) ?? { key: k, label: bucketLabel(k, group), income: 0, incomeAppts: 0, incomeOrders: 0, appts: 0, ordersMade: 0 };
    b.income += r.income; b.incomeAppts += r.incomeAppts; b.incomeOrders += r.incomeOrders; b.appts += r.appts; b.ordersMade += r.ordersMade; buckets.set(k, b);
  }
  const incomeAppts = dailyRows.reduce((s, r) => s + r.incomeAppts, 0), incomeOrders = dailyRows.reduce((s, r) => s + r.incomeOrders, 0);
  const income = incomeAppts + incomeOrders, payments = dailyRows.reduce((s, r) => s + r.payments, 0);
  return {
    from, to, days, group, generatedAt: stamp(new Date()), detail: false,
    kpis: { income, incomeAppts, incomeOrders, payments, avgTicket: payments ? Math.round(income / payments) : 0, ordersMade, ordersValue, ordersDelivered, appts, apptsDone, apptsCancelled, receivable, refundable },
    series: [...buckets.values()], daily: dailyRows,
    byMethod: [...methods].map(([label, v]) => ({ label, ...v })).sort((a, b) => b.income - a.income),
    byService: [...services].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.income - a.income),
    byProduct: prods.map(p => ({ name: p.name, qty: num(p.qty), income: num(p.income) })).sort((a, b) => b.income - a.income),
    payments: [], orders: [], appointments: [],
  };
}
