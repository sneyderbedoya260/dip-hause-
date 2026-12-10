#!/usr/bin/env node
// Carga datos de VOLUMEN para pruebas de rendimiento (solo en una base de prueba, nunca en producción):
//   DATABASE_URL=postgres://… node scripts/perf/seed-bulk.mjs [citas=30000] [pedidos=15000] [clientes=5000]
// Simula ~2 años de un negocio con mucho movimiento: citas en todos los estados, pagos, pedidos con productos, evidencias, clientes.
import postgres from 'postgres';

const url = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5433/diphouse';
if (/render\.com|neon\.tech|supabase|amazonaws/.test(url) && !process.argv.includes('--force')) { console.error('Parece una base en la nube. Usa --force si de verdad es una base de PRUEBA.'); process.exit(2); }
const [appts = 30000, ords = 15000, custs = 5000] = process.argv.slice(2).filter(a => /^\d+$/.test(a)).map(Number);
const sql = postgres(url, { max: 1, onnotice: () => {} });
const t0 = performance.now();
const [w] = await sql`select count(*)::int n from washes`;
if (!w.n) { console.error('Primero corre npm run db:seed (lavadas y productos).'); process.exit(1); }

await sql`insert into users (id, email, name, phone, role, password_hash, email_verified_at, created_at)
  select gen_random_uuid()::text, 'perf' || g || '@example.com', 'Cliente ' || g, '300' || lpad(g::text, 7, '0'), 'customer', null, now(), now() - (random() * interval '700 days')
  from generate_series(1, ${custs}) g on conflict (email) do nothing`;
await sql`insert into users (id, email, name, role, password_hash, email_verified_at)
  select gen_random_uuid()::text, 'empleado' || g || '@example.com', 'Empleado ' || g, 'employee', null, now() from generate_series(1, 8) g on conflict (email) do nothing`;

await sql`
  with w as (select id, name, price_cop, duration_min, row_number() over () rn, count(*) over () c from washes),
       e as (select id, row_number() over () rn, count(*) over () c from users where role = 'employee'),
       u as (select id, email, name, phone, row_number() over () rn, count(*) over () c from users where role = 'customer'),
       base as (
         select g, (current_date - 600 + (g % 690))::date d, 8 + (g % 10) h, random() r1, random() r2,
                1 + (g % (select max(c) from w)) wi, 1 + (g % (select max(c) from e)) ei, 1 + ((g * 7) % (select max(c) from u)) ui
         from generate_series(1, ${appts}) g)
  insert into appointments (id, code, wash_id, wash_name, price_cop, duration_min, date, time, customer_name, phone, email, vehicle, plate, address, status, payment_method, payment_status, paid_at, user_id, assigned_to, created_at, privacy_accepted_at)
  select gen_random_uuid()::text, 'PF-' || to_char(g, 'FM000000'), w.id, w.name, w.price_cop, w.duration_min, to_char(b.d, 'YYYY-MM-DD'), lpad(b.h::text, 2, '0') || ':00',
         u.name, u.phone, u.email, 'Vehículo ' || (g % 50), 'P' || lpad((g % 99999)::text, 5, '0'), 'Calle ' || (g % 200) || ' # ' || (g % 90) || '-' || (g % 70) || ', Bogotá',
         case when b.d > current_date then (case when b.r1 < .5 then 'pendiente' else 'confirmada' end) when b.r1 < .08 then 'cancelada' when b.r1 < .9 then 'completada' else 'confirmada' end,
         case when b.r2 < .55 then 'mercadopago' else 'cash' end,
         case when b.d <= current_date and b.r1 < .9 then 'pagado' else 'por_pagar' end,
         case when b.d <= current_date and b.r1 < .9 then (b.d + make_interval(hours => b.h + 1)) at time zone 'America/Bogota' else null end,
         case when g % 3 = 0 then u.id end, e.id, (b.d - 3) at time zone 'America/Bogota', now()
  from base b join w on w.rn = b.wi join e on e.rn = b.ei join u on u.rn = b.ui`;

await sql`
  with p as (select id, name, price_cop, row_number() over () rn, count(*) over () c from products),
       o as (
         insert into orders (id, code, customer_name, phone, email, delivery, address, total_cop, payment_method, payment_status, paid_at, status, created_at)
         select gen_random_uuid()::text, 'PO-' || to_char(g, 'FM000000'), 'Cliente ' || g, '3001112233', 'pedido' || g || '@example.com',
                case when g % 2 = 0 then 'envio' else 'pickup' end, 'Carrera ' || (g % 100), 0,
                case when g % 3 = 0 then 'cash' else 'mercadopago' end, case when g % 10 < 8 then 'pagado' else 'por_pagar' end,
                case when g % 10 < 8 then now() - ((g % 690) * interval '1 day') + interval '2 hours' end,
                case when g % 25 = 0 then 'cancelado' when g % 10 < 7 then 'entregado' else 'nuevo' end, now() - ((g % 690) * interval '1 day')
         from generate_series(1, ${ords}) g returning id, code)
  insert into order_items (id, order_id, product_id, name, price_cop, qty)
  select gen_random_uuid()::text, o.id, p.id, p.name, p.price_cop, 1 + (abs(hashtext(o.id || k)) % 3)
  from o cross join generate_series(1, 2) k join p on p.rn = 1 + (abs(hashtext(o.code || k)) % p.c)`;
await sql`update orders o set total_cop = s.t from (select order_id, sum(price_cop * qty) t from order_items group by order_id) s where s.order_id = o.id and o.total_cop = 0`;
await sql`insert into evidence (id, appointment_id, kind, file_name, original_name, size_bytes)
  select gen_random_uuid()::text, id, case when random() < .3 then 'video' else 'image' end, gen_random_uuid()::text || '.jpg', 'foto.jpg', 2000000 from appointments where code like 'PF-%' and random() < .6`;
await sql`analyze`;
const [c] = await sql`select (select count(*) from appointments)::int a, (select count(*) from orders)::int o, (select count(*) from order_items)::int i, (select count(*) from users)::int u, (select count(*) from evidence)::int e`;
console.log(`Listo en ${((performance.now() - t0) / 1000).toFixed(1)} s → citas ${c.a} · pedidos ${c.o} (${c.i} ítems) · usuarios ${c.u} · evidencias ${c.e}`);
await sql.end();
