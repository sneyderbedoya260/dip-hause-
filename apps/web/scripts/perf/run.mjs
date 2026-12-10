#!/usr/bin/env node
// Pruebas de rendimiento (carga) contra una app en marcha. Úsalo en local o en un ENSAYO, no en producción con clientes.
//   E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… [E2E_ORIGIN=…] [SERVER_PID=…] [DURATION=10] node scripts/perf/run.mjs http://127.0.0.1:3000
// Mide peticiones/segundo y latencias (p50, p97.5, p99) de las páginas y la API, los reportes y el Excel,
// y el rendimiento de la subida por partes de un video grande (con la memoria del servidor si das SERVER_PID).
import autocannon from 'autocannon';
import { execSync } from 'node:child_process';

const base = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const ORIGIN = process.env.E2E_ORIGIN || base, DURATION = +(process.env.DURATION || 10), MB = 1024 * 1024;
const rss = () => { try { const pid = process.env.SERVER_PID; if (!pid) return null; const out = process.platform === 'win32' ? execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`).toString() : execSync(`ps -o rss= -p ${pid}`).toString(); return process.platform === 'win32' ? Math.round(+out.split('","')[4].replace(/[^\d]/g, '') / 1024) : Math.round(+out / 1024); } catch { return null; } };

const login = await fetch(base + '/api/v1/auth/staff/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD }) });
if (!login.ok) { console.error('No se pudo ingresar como admin', login.status); process.exit(1); }
const cookie = login.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
const washes = await (await fetch(base + '/api/v1/washes')).json();
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date()), y = today.slice(0, 4), m = today.slice(0, 7);
const lastDay = new Date(+y, +m.slice(5), 0).getDate();

const scenarios = [
  ['Salud (app + Postgres)', '/api/health', 50],
  ['Inicio (página con catálogo)', '/', 50],
  ['Catálogo de lavadas (API)', '/api/v1/washes', 50],
  ['Productos (API)', '/api/v1/products', 50],
  ['Disponibilidad 60 días', `/api/v1/availability?washId=${washes[0].id}&days=60`, 50],
  ['Reporte del mes (admin)', `/api/v1/reports?from=${m}-01&to=${m}-${lastDay}`, 10, true],
  ['Reporte del año (admin)', `/api/v1/reports?from=${y}-01-01&to=${y}-12-31`, 10, true],
  ['Citas por confirmar (admin)', '/api/v1/appointments?status=pendiente', 10, true],
  ['Calendario del mes (admin)', `/api/v1/appointments?from=${m}-01&to=${m}-${lastDay}`, 10, true],
];
const only = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null;
const rows = [];
console.log(`\nRendimiento: ${base} · ${DURATION} s por prueba${process.env.SERVER_PID ? ` · memoria inicial del servidor ${rss()} MB` : ''}\n`);
for (const [name, path, connections, auth] of scenarios) {
  if (only && !only.test(name)) continue;
  const r = await autocannon({ url: base + path, connections, duration: DURATION, headers: auth ? { cookie } : {} });
  const bad = r.non2xx + r.errors + r.timeouts;
  rows.push({ name, rps: r.requests.average, p50: r.latency.p50, p97: r.latency.p97_5, p99: r.latency.p99, kb: Math.round(r.throughput.average / r.requests.average / 1024 || 0), bad, total: r.requests.total, mem: rss() });
  const x = rows.at(-1);
  console.log(`${name.padEnd(30)} ${String(Math.round(x.rps)).padStart(6)} req/s  p50 ${String(x.p50).padStart(5)} ms  p97.5 ${String(x.p97).padStart(5)} ms  p99 ${String(x.p99).padStart(5)} ms  ${String(x.kb).padStart(5)} KB/resp  ${x.bad ? `⚠ ${x.bad} errores` : 'sin errores'}${x.mem ? `  RAM ${x.mem} MB` : ''}`);
}

// --- Descargas de Excel: N administradores a la vez (autocannon no mide bien descargas grandes en streaming) ---
for (const [name, path] of [['Excel del mes', `/api/v1/reports/export?from=${m}-01&to=${m}-${lastDay}&format=xlsx`], ['Excel del año', `/api/v1/reports/export?from=${y}-01-01&to=${y}-12-31&format=xlsx`]]) {
  if (only && !only.test(name)) continue;
  for (const n of [1, 5]) {
    const t0 = performance.now();
    const res = await Promise.all(Array.from({ length: n }, async () => { const t = performance.now(); const r = await fetch(base + path, { headers: { cookie } }); const b = await r.arrayBuffer(); return { ok: r.ok, ms: performance.now() - t, kb: b.byteLength / 1024 }; }));
    const ms = res.map(r => r.ms).sort((a, b) => a - b);
    console.log(`${(name + ' ×' + n).padEnd(30)} todas en ${String(Math.round(performance.now() - t0)).padStart(5)} ms  (más rápida ${Math.round(ms[0])} ms, más lenta ${Math.round(ms.at(-1))} ms)  ${Math.round(res[0].kb)} KB  ${res.every(r => r.ok) ? 'sin errores' : '⚠ errores'}${rss() ? `  RAM ${rss()} MB` : ''}`);
  }
}

// --- Subida por partes de un video grande ---
if (!only || only.test('subida')) {
  const SIZE = +(process.env.UPLOAD_MB || 512) * MB;
  const buf = Buffer.alloc(SIZE, 7);
  let peak = rss() ?? 0; const watch = setInterval(() => { const v = rss(); if (v && v > peak) peak = v; }, 300);
  const t0 = performance.now();
  const init = await (await fetch(base + '/api/v1/uploads/init', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, cookie }, body: JSON.stringify({ purpose: 'catalog', name: 'video-4k.mov', size: SIZE, type: 'video/quicktime' }) })).json();
  const etags = []; let k = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (k < init.parts.length) { const p = init.parts[k++]; const url = p.url.startsWith('http') ? p.url : base + p.url; const r = await fetch(url, { method: 'PUT', body: buf.subarray((p.n - 1) * init.partSize, Math.min(SIZE, p.n * init.partSize)) }); if (!r.ok) throw new Error(`parte ${p.n}: ${r.status}`); etags.push({ n: p.n, etag: r.headers.get('etag') }); } }));
  const done = await fetch(base + '/api/v1/uploads/complete', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, cookie }, body: JSON.stringify({ token: init.token, parts: etags }) });
  const secs = (performance.now() - t0) / 1000; clearInterval(watch);
  console.log(`\nSubida por partes: ${SIZE / MB} MB en ${init.parts.length} partes (4 en paralelo) → ${secs.toFixed(1)} s, ${(SIZE / MB / secs).toFixed(0)} MB/s · ${done.status === 201 ? 'completa y verificada' : 'FALLÓ ' + done.status}${peak ? ` · RAM máx. del servidor ${peak} MB` : ''}`);
  console.log('   (en local mide el servidor y el disco; en producción el límite real es la red del cliente)');
}
console.log('\nresultado-json ' + JSON.stringify(rows));
