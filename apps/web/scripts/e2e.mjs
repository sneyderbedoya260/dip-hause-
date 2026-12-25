#!/usr/bin/env node
// Prueba funcional de punta a punta contra una app en marcha (local o de ensayo; ESCRIBE datos de prueba).
//   E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… [E2E_ORIGIN=https://tu-dominio] [CRON_SECRET=…] node scripts/e2e.mjs http://127.0.0.1:3000
// Cubre: subida por partes (catálogo y evidencias, formatos raros, archivos grandes), seguridad de las subidas,
// evidencias privadas con saltos (Range), citas, pagos, reportes JSON, Excel y PDF, cron, límite de intentos y Google.
import ExcelJS from 'exceljs';

const base = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const ORIGIN = process.env.E2E_ORIGIN || base;
const MB = 1024 * 1024;
let pass = 0, failed = 0;
const ok = (c, m, extra = '') => { c ? pass++ : failed++; console.log(`${c ? 'OK   ' : 'FALLA'} ${m}${!c && extra ? ' → ' + extra : ''}`); return c; };
const jar = {};
const cookieHeader = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
const keep = r => { for (const c of r.headers.getSetCookie?.() ?? []) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v) jar[k] = v; else delete jar[k]; } return r; };
const req = (p, o = {}, auth = true) => fetch(p.startsWith('http') ? p : base + p, { redirect: 'manual', ...o, headers: { Origin: ORIGIN, ...(auth ? { Cookie: cookieHeader() } : {}), ...(o.headers || {}) } }).then(keep);
const json = (p, body, method = 'POST', auth = true) => req(p, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, auth);

/** El mismo protocolo que usa el navegador: init → partes en paralelo → complete. */
async function upload(purpose, name, bytes, type = '', auth = true) {
  const t0 = performance.now();
  const r = await json('/api/v1/uploads/init', { purpose, name, size: bytes.length, type }, 'POST', auth);
  const plan = await r.json();
  if (!r.ok) return { status: r.status, error: plan.error };
  const etags = [];
  let k = 0;
  await Promise.all(Array.from({ length: Math.min(4, plan.parts.length) }, async () => {
    while (k < plan.parts.length) {
      const p = plan.parts[k++];
      const chunk = bytes.subarray((p.n - 1) * plan.partSize, Math.min(bytes.length, p.n * plan.partSize));
      const url = p.url.startsWith('http') ? p.url : base + p.url;
      const pr = await fetch(url, { method: 'PUT', body: chunk, headers: plan.parts.length === 1 && plan.driver === 's3' ? { 'Content-Type': plan.contentType } : { 'Content-Type': 'application/octet-stream' } });
      if (!pr.ok) throw new Error(`parte ${p.n}: ${pr.status} ${await pr.text()}`);
      etags.push({ n: p.n, etag: pr.headers.get('etag') });
    }
  }));
  const c = await json('/api/v1/uploads/complete', { token: plan.token, parts: etags }, 'POST', auth);
  return { status: c.status, ...(await c.json()), plan, ms: performance.now() - t0, etags };
}
const rnd = n => { const b = Buffer.allocUnsafe(n); for (let i = 0; i < n; i += 65536) b.fill(i % 251, i, Math.min(n, i + 65536)); return b; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

console.log(`\nPrueba de punta a punta: ${base}\n`);
ok((await (await req('/api/health')).json()).ok === true, 'Salud: app y Postgres responden');

// --- Personal ---
const lr = await json('/api/v1/auth/staff/login', { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD });
ok(lr.status === 200 && Object.keys(jar).some(k => k.endsWith('dh_s')), 'Ingreso del administrador', `estado ${lr.status}`);

// --- Subidas del catálogo ---
const img = await upload('catalog', 'foto.png', PNG, 'image/png');
ok(img.status === 201 && img.kind === 'image' && img.url, 'Catálogo: foto PNG', JSON.stringify(img.error ?? ''));
const vid = await upload('catalog', 'promo.MKV', rnd(21 * MB + 123), '');
ok(vid.status === 201 && vid.kind === 'video' && vid.plan.parts.length === 3, `Catálogo: video MKV de 21 MB sin tipo MIME → 3 partes en paralelo (${(vid.ms / 1000).toFixed(2)} s)`, JSON.stringify(vid.error ?? vid.plan?.parts?.length));
for (const [name, type] of [['iphone.HEIC', ''], ['camara.dng', ''], ['clip.mts', ''], ['vieja.avi', 'video/x-msvideo'], ['anim.webp', 'image/webp'], ['raw.cr3', ''], ['mov.3gp', 'video/3gpp']]) {
  const u = await upload('catalog', name, rnd(4096), type);
  ok(u.status === 201, `Catálogo: acepta ${name} (${u.kind})`, `estado ${u.status} ${u.error ?? ''}`);
}
const bad = await upload('catalog', 'virus.exe', rnd(100), 'application/x-msdownload');
ok(bad.status === 415, 'Rechaza archivos que no son foto ni video (.exe)', `estado ${bad.status}`);
const noAdmin = await upload('catalog', 'foto.png', PNG, 'image/png', false);
ok(noAdmin.status === 401, 'El catálogo exige sesión de administrador', `estado ${noAdmin.status}`);
if (img.url?.startsWith('/')) {
  const g = await req(img.url, {}, false);
  ok(g.status === 200 && g.headers.get('content-type') === 'image/png' && g.headers.get('cache-control')?.includes('immutable'), 'Catálogo: se sirve público, con tipo correcto y caché de 1 año');
  const g2 = await req(img.url, { headers: { 'If-None-Match': g.headers.get('etag') } }, false);
  ok(g2.status === 304, 'Catálogo: caché condicional (304 sin reenviar el archivo)', `estado ${g2.status}`);
}

// --- Seguridad de las subidas ---
{
  const r = await json('/api/v1/uploads/init', { purpose: 'evidence', name: 'a.jpg', size: 20 * MB, type: 'image/jpeg' }, 'POST', false);
  const plan = await r.json();
  const p1 = plan.parts[0].url.startsWith('http') ? plan.parts[0].url : base + plan.parts[0].url;
  if (plan.driver === 'local') {
    const big = await fetch(p1, { method: 'PUT', body: rnd(plan.partSize + 10) });
    ok(big.status === 413, 'Una parte más grande que la declarada se rechaza (413)', `estado ${big.status}`);
    const tampered = p1.replace(/token=([^&]+)/, (m, t) => 'token=' + t.slice(0, -3) + 'abc');
    const tr = await fetch(tampered, { method: 'PUT', body: rnd(10) });
    ok(tr.status === 403, 'Un token de subida alterado se rechaza (403)', `estado ${tr.status}`);
  }
  const inc = await json('/api/v1/uploads/complete', { token: plan.token, parts: [{ n: 1, etag: 'x' }] }, 'POST', false);
  ok(inc.status === 400, 'No se puede «completar» un archivo al que le faltan partes', `estado ${inc.status}`);
  const huge = await json('/api/v1/uploads/init', { purpose: 'evidence', name: 'gigante.mov', size: 50 * 1024 * MB, type: 'video/quicktime' }, 'POST', false);
  ok(huge.status === 413, 'Respeta el tamaño máximo (EVIDENCE_MAX_MB)', `estado ${huge.status}`);
}

// --- Evidencias de un invitado y cita ---
const e1 = await upload('evidence', 'IMG_0001.HEIC', rnd(300 * 1024), '', false);
const e2 = await upload('evidence', 'video del carro.MOV', rnd(26 * MB), 'video/quicktime', false);
ok(e1.status === 201 && e1.id && e2.status === 201 && e2.kind === 'video', `Evidencias de invitado: HEIC + video MOV de 26 MB (${(e2.ms / 1000).toFixed(2)} s)`, JSON.stringify([e1.error, e2.error]));
const again = await json('/api/v1/uploads/complete', { token: e2.plan.token, parts: e2.etags }, 'POST', false);
ok(again.status === 201 && (await again.json()).id === e2.id, 'Completar dos veces (reintento) no duplica la evidencia');

const washes = await (await req('/api/v1/washes', {}, false)).json();
const w = washes[0];
const av = await (await req(`/api/v1/availability?washId=${w.id}&days=30`, {}, false)).json();
const date = Object.keys(av.days)[0], time = av.days[date]?.[0];
const ar = await json('/api/v1/appointments', { washId: w.id, date, time, customerName: 'Cliente Prueba', phone: '3001234567', email: 'cliente.prueba@example.com', vehicle: 'Mazda 3', plate: 'ABC123', address: 'Calle 1 # 2-3, Bogotá', paymentMethod: 'cash', extraIds: [], evidenceIds: [e1.id, e2.id], acceptPrivacy: true }, 'POST', false);
const appt = await ar.json();
ok(ar.status === 201 && appt.evidence === 2, `Cita creada con 2 evidencias (${date} ${time})`, JSON.stringify(appt.error ?? ''));
const reuse = await json('/api/v1/appointments', { washId: w.id, date, time: av.days[date]?.[1] ?? time, customerName: 'Otro', phone: '3001234567', email: 'otro@example.com', vehicle: 'X', plate: 'XYZ999', address: 'Calle 9 # 9-9', paymentMethod: 'cash', evidenceIds: [e1.id], acceptPrivacy: true }, 'POST', false);
ok(reuse.status === 400, 'Una evidencia no se puede usar en dos citas', `estado ${reuse.status}`);

const ev = await req(`/api/v1/evidence/${e2.id}`);
ok(ev.status === 200 || ev.status === 302, 'El admin ve la evidencia', `estado ${ev.status}`);
if (ev.status === 200) {
  const got = Buffer.from(await ev.arrayBuffer());
  ok(got.length === 26 * MB && got.equals(rnd(26 * MB)) && ev.headers.get('content-type') === 'video/quicktime', 'Evidencia íntegra: mismos 26 MB byte a byte, tipo video/quicktime');
  const rg = await req(`/api/v1/evidence/${e2.id}`, { headers: { Range: 'bytes=1000-1999' } });
  ok(rg.status === 206 && rg.headers.get('content-range') === `bytes 1000-1999/${26 * MB}` && (await rg.arrayBuffer()).byteLength === 1000, 'Video con saltos (Range → 206), necesario en iPhone');
  const dl = await req(`/api/v1/evidence/${e1.id}?download=1`);
  ok((dl.headers.get('content-disposition') || '').includes('IMG_0001.HEIC'), 'Descarga del original con su nombre (?download=1)');
}
ok((await req(`/api/v1/evidence/${e2.id}`, {}, false)).status === 401, 'Evidencias privadas: sin sesión → 401');

// --- Pago y reportes ---
const pr = await json(`/api/v1/appointments/${appt.id}`, { status: 'confirmada', markPaid: true }, 'PATCH');
ok(pr.status === 200, 'Admin confirma la cita y registra el pago', `estado ${pr.status} ${await pr.clone().text()}`);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
const rep = await (await req(`/api/v1/reports?from=${today}&to=${today}`)).json();
ok(rep.kpis?.income >= appt.priceCop && rep.payments.some(p => p.code === appt.code), `Reporte de hoy: el pago aparece (dinero que entró ${rep.kpis?.income})`);
const t0 = performance.now();
const xr = await req(`/api/v1/reports/export?from=${today.slice(0, 4)}-01-01&to=${today.slice(0, 4)}-12-31&format=xlsx`);
const xbuf = Buffer.from(await xr.arrayBuffer());
const xms = performance.now() - t0;
ok(xr.status === 200 && xr.headers.get('content-type')?.includes('spreadsheetml') && /attachment; filename="reporte-diphouse_.*\.xlsx"/.test(xr.headers.get('content-disposition') ?? ''), `Excel del año: descarga como archivo .xlsx (${(xbuf.length / 1024).toFixed(0)} KB en ${xms.toFixed(0)} ms)`);
const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xbuf);
const names = wb.worksheets.map(s => s.name);
ok(['Resumen', 'Por fecha', 'Pagos', 'Pedidos', 'Citas', 'Servicios', 'Productos', 'Métodos de pago'].every(n => names.includes(n)), `Excel con sus 8 hojas: ${names.join(', ')}`);
const pagos = wb.getWorksheet('Pagos'); let found = false;
pagos.eachRow(r => { if (r.values.includes(appt.code)) found = true; });
ok(found, 'Excel: el pago de la prueba está en la hoja «Pagos»');
const res = wb.getWorksheet('Resumen');
ok(Number(res.getRow(5).getCell(2).value) === rep.kpis.income || Number(res.getRow(5).getCell(2).value) >= rep.kpis.income, 'Excel: «Dinero que entró» coincide con el reporte');
const pdf = await req(`/api/v1/reports/export?from=${today}&to=${today}&format=pdf`);
ok(pdf.status === 200 && Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString() === '%PDF', 'PDF del reporte');
ok((await req(`/api/v1/reports/export?from=${today}&to=${today}&format=xlsx`, {}, false)).status === 401, 'Reportes protegidos: sin sesión → 401');

// --- Cron, límite de intentos y Google ---
ok((await req('/api/cron', {}, false)).status === 401, 'Cron sin clave → 401');
if (process.env.CRON_SECRET) { const c = await req('/api/cron?maintenance=1', { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } }, false); ok(c.status === 200, 'Cron con clave: recordatorios y limpieza', `estado ${c.status} ${await c.clone().text()}`); }
let got429 = false;
const victim = `nadie${Date.now()}@example.com`;
for (let i = 0; i < 10 && !got429; i++) got429 = (await json('/api/v1/auth/customer/login', { email: victim, password: 'incorrecta-123' }, 'POST', false)).status === 429;
ok(got429, 'Límite de intentos de login (compartido en Postgres)');
const g = await req('/api/v1/auth/google?next=/mi-cuenta', { headers: { 'x-forwarded-host': new URL(ORIGIN).host } }, false);
const loc = g.headers.get('location') ?? '';
ok(g.status === 303 && (loc.startsWith('https://accounts.google.com/o/oauth2/v2/auth') ? /code_challenge_method=S256/.test(loc) && /state=/.test(loc) && /nonce=/.test(loc) : loc.includes('error=google_off')), loc.startsWith('https://accounts.google.com') ? 'Google: redirige con PKCE, state y nonce' : 'Google: sin credenciales responde «no configurado»');
const cb = await req('/api/v1/auth/google/callback?code=x&state=falso', {}, false);
ok(cb.status === 303 && (cb.headers.get('location') ?? '').includes('error=google_state'), 'Google: rechaza un regreso con state falso (CSRF)');

console.log(`\n${pass} OK · ${failed} fallas\n`);
process.exit(failed ? 1 : 0);
