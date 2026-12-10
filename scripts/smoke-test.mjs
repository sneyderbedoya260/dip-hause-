#!/usr/bin/env node
// Prueba de humo del servidor desplegado. Se ejecuta DESDE TU COMPUTADOR (Node 18+), no en el servidor:
//   node scripts/smoke-test.mjs https://ensayo.tudominio.com            → solo lectura (seguro en producción)
//   node scripts/smoke-test.mjs https://ensayo.tudominio.com --write    → además crea una cita y un pedido de PRUEBA (solo en el ensayo)
const base = (process.argv[2] || '').replace(/\/$/, '');
if (!/^https?:\/\//.test(base)) { console.error('Uso: node scripts/smoke-test.mjs https://tu-dominio [--write]'); process.exit(2); }
const write = process.argv.includes('--write');
const local = /^http:\/\/(localhost|127\.0\.0\.1)/.test(base);
let pass = 0, fail = 0;
const ok = (c, m, extra = '') => { c ? pass++ : fail++; console.log(`${c ? 'OK   ' : 'FALLA'} ${m}${!c && extra ? ' → ' + extra : ''}`); return c; };
const get = (p, o = {}) => fetch(base + p, { redirect: 'manual', ...o });
const json = async r => { try { return await r.json(); } catch { return null; } };
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

console.log(`\nProbando ${base} ${write ? '(con escritura)' : '(solo lectura)'}\n`);
try {
  const h = await get('/api/health'); ok(h.status === 200 && (await json(h))?.ok === true, 'La aplicación responde y la base de datos está viva (/api/health)');
} catch (e) { ok(false, 'No se pudo conectar', e.message); process.exit(1); }

if (!local) {
  ok(base.startsWith('https://'), 'Usa HTTPS (el certificado es válido: la conexión no falló)');
  try { const r = await fetch(base.replace('https://', 'http://'), { redirect: 'manual' }); ok([301, 302, 307, 308].includes(r.status) && (r.headers.get('location') || '').startsWith('https://'), 'http:// redirige a https://', `estado ${r.status}`); } catch (e) { ok(false, 'http:// no responde', e.message); }
}
const home = await get('/');
for (const [h, v] of [['x-content-type-options', 'nosniff'], ['x-frame-options', 'DENY'], ['strict-transport-security', 'max-age']]) ok((home.headers.get(h) || '').includes(v), `Cabecera de seguridad ${h}`);
ok(!home.headers.get('x-powered-by'), 'No revela la tecnología (X-Powered-By)');

for (const p of ['/', '/privacidad', '/terminos', '/ingresar', '/registro', '/olvide-contrasena', '/admin/ingresar', '/admin/olvide', '/carrito']) {
  const r = await get(p); ok(r.status === 200, `Página ${p}`, `estado ${r.status}`);
}
const priv = await (await get('/privacidad')).text();
ok(!priv.includes('[NIT]') && !priv.includes('[Nombre o razón social]'), 'Política de privacidad con los datos del negocio completos (BUSINESS_* en .env)');

for (const p of ['/admin', '/admin/reportes', '/mi-cuenta']) { const r = await get(p); ok([302, 307, 308].includes(r.status) || (r.status === 200 && (await r.text()).includes('NEXT_REDIRECT')), `${p} sin sesión no muestra nada (redirige)`, `estado ${r.status}`); }
for (const p of ['/api/v1/appointments', '/api/v1/orders', '/api/v1/reports?from=2026-01-01&to=2026-01-02', '/api/v1/staff', '/api/v1/evidence/x', '/api/v1/auth/me']) { const r = await get(p); ok(r.status === 401, `API protegida ${p.split('?')[0]} → 401 sin sesión`, `estado ${r.status}`); }
{ const r = await get('/uploads/..%2Fevidence'); ok(r.status === 404, 'Las evidencias no son accesibles públicamente por /uploads'); }
{ const r = await get('/api/v1/auth/staff/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: process.env.APP_ORIGIN || base }, body: JSON.stringify({ email: 'nadie@ejemplo.com', password: 'incorrecta-1234' }) }); ok(r.status === 401 && (await json(r))?.error === 'Correo o contraseña incorrectos', 'Login del personal: error genérico, no revela cuentas'); }

const washes = (await json(await get('/api/v1/washes'))) || [], products = (await json(await get('/api/v1/products'))) || [];
ok(Array.isArray(washes) && Array.isArray(products), `Catálogo público (${washes.length} lavadas, ${products.length} productos)`);
let slot = null;
if (washes[0]) {
  const av = await json(await get(`/api/v1/availability?washId=${washes[0].id}&days=30`));
  const d = Object.keys(av?.days || {}).sort()[0]; ok(!!d, 'Hay días con horarios disponibles para agendar', 'revisa Ajustes (días y horas de servicio)');
  if (d) slot = { date: d, time: av.days[d][0] };
} else console.log('AVISO Sin lavadas creadas: crea al menos una desde el panel para probar el agendamiento.');

if (write) {
  console.log('\n— Pruebas con escritura (crean datos de PRUEBA; bórralos después) —');
  // Subida en 3 pasos: init → PUT de cada parte (a la app o directo a S3/R2) → complete
  const post = (p, b) => get(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const init = await post('/api/v1/uploads/init', { purpose: 'evidence', name: 'prueba.png', size: PNG.length, type: 'image/png' }); const plan = await json(init);
  let ev = null;
  if (ok(init.status === 201 && plan?.parts?.length === 1, `Subida de evidencia: plan (${plan?.driver ?? '?'})`, `estado ${init.status} ${plan?.error ?? ''}`)) {
    const p = plan.parts[0], url = p.url.startsWith('http') ? p.url : base + p.url;
    const put = await fetch(url, { method: 'PUT', body: PNG, headers: { 'Content-Type': plan.driver === 's3' ? plan.contentType : 'application/octet-stream' } });
    ok(put.ok && !!put.headers.get('etag'), 'Subida de evidencia: envío del archivo' + (plan.driver === 's3' ? ' (si falla, revisa el CORS del bucket: npm run storage:setup)' : ''), `estado ${put.status}`);
    const done = await post('/api/v1/uploads/complete', { token: plan.token, parts: [{ n: 1, etag: put.headers.get('etag') }] }); ev = await json(done);
    ok(done.status === 201 && ev?.id, 'Subida de evidencia (foto) completa', `estado ${done.status} ${ev?.error ?? ''}`);
  }
  if (washes[0] && slot && ev?.id) {
    const body = { washId: washes[0].id, ...slot, customerName: 'PRUEBA ENSAYO (borrar)', phone: '3000000000', email: 'prueba@ejemplo.com', vehicle: 'Prueba', plate: 'PRU000', address: 'Dirección de prueba 123', paymentMethod: 'cash', evidenceIds: [ev.id], acceptPrivacy: true };
    const noEv = await get('/api/v1/appointments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, evidenceIds: [] }) }); ok(noEv.status === 400, 'Sin evidencias NO se puede agendar', `estado ${noEv.status}`);
    const noPriv = await get('/api/v1/appointments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, acceptPrivacy: false }) }); ok(noPriv.status === 400, 'Sin aceptar la privacidad NO se puede agendar', `estado ${noPriv.status}`);
    const a = await get('/api/v1/appointments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const aj = await json(a);
    ok(a.status === 201 && aj?.status === 'pendiente', `Cita creada en estado "pendiente" (código ${aj?.code})`, `estado ${a.status} ${JSON.stringify(aj)}`);
    const again = await get('/api/v1/appointments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); ok(again.status === 400 || again.status === 409, 'El mismo horario/evidencia no se puede reservar dos veces', `estado ${again.status}`);
    const evRead = await get(`/api/v1/evidence/${ev.id}`); ok(evRead.status === 401, 'La evidencia subida es privada (401 sin sesión)');
  }
  if (products[0]) {
    const o = await get('/api/v1/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ productId: products[0].id, qty: 2 }], customerName: 'PRUEBA ENSAYO (borrar)', phone: '3000000000', email: 'prueba@ejemplo.com', delivery: 'pickup', paymentMethod: 'cash', acceptPrivacy: true }) }); const oj = await json(o);
    ok(o.status === 201 && oj?.totalCop === products[0].priceCop * 2, `Pedido creado con total calculado por el servidor (${oj?.code})`, `estado ${o.status}`);
  }
}
console.log(`\nResultado: ${pass} bien, ${fail} con problemas.${fail ? ' Revisa las líneas FALLA.' : ' Todo en orden.'}\n`);
process.exit(fail ? 1 : 0);
