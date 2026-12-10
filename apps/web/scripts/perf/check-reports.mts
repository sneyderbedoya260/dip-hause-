// Comprueba que el resumen calculado en Postgres (buildSummary) da los MISMOS números que el cálculo fila por fila (buildReport).
//   npx tsx scripts/perf/check-reports.mts
import { client } from '../../src/db';
import { buildReport, buildSummary } from '../../src/lib/reports';
import { addDaysStr } from '../../src/lib/tz';

const today = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.BUSINESS_TZ ?? 'America/Bogota' }).format(new Date());
const y = +today.slice(0, 4);
const ranges: [string, string][] = [[today, today], [addDaysStr(today, -6), today], [`${today.slice(0, 7)}-01`, today], [`${y}-01-01`, `${y}-12-31`], [`${y - 1}-01-01`, `${y - 1}-12-31`], [addDaysStr(today, -700), today]];
let bad = 0;
for (const [from, to] of ranges) {
  const t0 = performance.now(); const a = await buildReport(from, to); const t1 = performance.now(); const b = await buildSummary(from, to); const t2 = performance.now();
  const strip = (r: typeof a) => JSON.stringify({ k: r.kpis, s: r.series, d: r.daily, m: r.byMethod, sv: r.byService, p: r.byProduct });
  const same = strip(a) === strip(b);
  if (!same) bad++;
  console.log(`${same ? 'IGUAL' : 'DISTINTO'}  ${from} → ${to}  ingresos ${a.kpis.income.toLocaleString('es-CO')} · fila por fila ${(t1 - t0).toFixed(0)} ms · en Postgres ${(t2 - t1).toFixed(0)} ms`);
  if (!same) for (const k of ['kpis', 'byMethod', 'byService', 'byProduct'] as const) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) console.log('  ', k, JSON.stringify(a[k]).slice(0, 300), '\n   ', JSON.stringify(b[k]).slice(0, 300));
}
await client.end();
process.exit(bad ? 1 : 0);
