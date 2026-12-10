# Dip House · Lavado premium a domicilio

Monorepo con la web, la API REST y el código compartido, pensado para sumar la **app móvil** (Expo / React Native) sin reescribir la lógica.

```
apps/web         Next.js 16 (web + API REST en /api/v1), tema oscuro, animaciones de carga
apps/mobile      (pendiente) Expo + React Native, consumirá /api/v1
packages/shared  Esquemas Zod, tipos y utilidades compartidos por web y móvil
```

## Arranque en desarrollo

```bash
npm install
cp .env.example apps/web/.env.local
npm run db:local                        # PostgreSQL 17 local en el puerto 5433 (déjalo abierto en otra terminal; no hay que instalar nada)
npm run db:migrate && npm run db:seed   # tablas + datos de ejemplo
npm run dev                             # http://localhost:3000  ·  admin de desarrollo: admin@dip.local / admin-dev-12345  (/admin/ingresar)
```
¿Ya tienes Postgres (Docker, Neon, Supabase)? Pon su URL en `DATABASE_URL` y omite `db:local`.

Producción: [DEPLOY.md](DEPLOY.md) — **Render** (render.yaml), **Vercel + Neon** (vercel.json) o servidor propio con Docker. Rendimiento medido: [docs/RENDIMIENTO.md](docs/RENDIMIENTO.md).

### Pruebas
```bash
npm run typecheck
E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… npm run test:e2e -- http://127.0.0.1:3000   # 41 pruebas de punta a punta (escribe datos de prueba)
npm run perf:seed && npm run perf -- http://127.0.0.1:3000                         # carga y rendimiento (solo en local/ensayo)
node scripts/smoke-test.mjs https://tu-dominio                                     # prueba de humo del sitio desplegado
```

## Qué incluye
- **Cliente:** **Continuar con Google** o correo y contraseña, catálogo de lavadas (con servicios adicionales) y productos, **calendario de disponibilidad**, **evidencias obligatorias del vehículo** al agendar, pago con Mercado Pago o al finalizar, **carrito y pedidos**, cuenta con verificación de correo, recuperar contraseña.
- **Administrador:** **dashboard de reportes** (día / semana / mes / año / rango; dinero que entró, pedidos, citas, por método/servicio/producto; clic en cada fecha; descarga en **Excel** y **PDF con gráficos**), citas con asignación de empleado y registro de cobros, calendario con direcciones, pedidos, gestión de lavadas y productos (fotos y videos de cualquier formato), personal, ajustes (horario y retención) y seguridad (2FA).
- **Empleado:** solo ve y completa sus servicios asignados.
- **Automático:** recordatorios por correo a empleados y clientes, limpieza de evidencias, migraciones de base de datos al arrancar.

Arquitectura, lenguajes y estructura: [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) · Despliegue: [DEPLOY.md](DEPLOY.md).

## Panel de administración (`/admin`)
| Sección | Quién | Qué hace |
|---|---|---|
| **Reportes** | admin | Dashboard por día/semana/mes/año/rango, detalle por fecha, descarga Excel y PDF |
| **Pedidos** | admin | Pedidos de productos: estados, registro de pago recibido |
| **Seguridad** | todos | Verificación en dos pasos (obligatoria) y cambio de contraseña |
| **Citas** | admin | Por confirmar / confirmadas / completadas / canceladas; confirmar, rechazar, completar, **asignar empleado** y **registrar pago recibido**; ver evidencias |
| **Calendario** | admin | Mes completo con conteo de citas confirmadas y por confirmar por día; al elegir un día: servicio, adicionales, cliente, **dirección con enlace a Maps**, teléfono |
| **Lavadas** | admin | Crear, editar, activar/desactivar; precio, duración, descripción, **fotos y videos de cualquier formato** y **servicios adicionales** |
| **Productos** | admin | Crear, editar, activar/desactivar; foto, **video opcional**, precio, descripción |
| **Personal** | admin | Invitar empleados/administradores por correo, activar/desactivar |
| **Ajustes** | admin | Días de servicio y horas de apertura/cierre (definen qué ven los clientes disponible) |
| **Mis servicios** | empleado | Solo sus servicios asignados; puede marcarlos como completados |

## Evidencias del estado del vehículo (obligatorias)
Para agendar, el cliente **debe** adjuntar al menos una foto o video del estado de su vehículo («Presente aquí las evidencias del estado de su vehículo»). Sin evidencias la API responde 400 y la pantalla no deja continuar.
- Se suben **por partes, en paralelo y con barra de progreso** (`/api/v1/uploads/init` → partes → `/complete`): cualquier formato de foto o video (JPG, PNG, HEIC/HEIF de iPhone, WEBP, AVIF, RAW como DNG/CR3/NEF/ARW, MP4, MOV, MKV, AVI, WEBM, 3GP, MTS…), invitados incluidos, hasta `EVIDENCE_MAX_MB` (1 GB por defecto). Si una parte falla se reintenta sola. Se envían como `evidenceIds` (1 a 10) al crear la cita. Cada evidencia solo se puede usar en una cita.
- Con R2/S3 los archivos van **directo del navegador al bucket** (no pasan por el servidor); en disco se escriben en streaming sin ocupar memoria.
- Son **privadas**: se guardan aparte del catálogo (carpeta `evidence` o bucket privado) y solo se ven con sesión: el admin, el empleado **asignado** a esa cita o el cliente dueño. Las que se suben y no se usan se borran a las 24 h.
- El admin las ve en cada cita (lista y calendario) y puede abrirlas en grande.

## Autenticación y roles

| Rol | Entra por | Cookie | Sesión |
|---|---|---|---|
| **cliente** | `/ingresar`, `/registro`, **Google** | `dh_c` (SameSite=Lax) | 14 días sin uso / 90 máx. |
| **empleado** y **admin** | `/admin/ingresar` (Google solo para cuentas ya creadas; el 2FA se sigue pidiendo) | `dh_s` (SameSite=Strict) | 4 h sin uso / 12 h máx. |

- Dos pantallas, dos endpoints y dos cookies separadas: una cuenta de cliente no puede iniciar en el login del personal ni al revés (siempre responde el mismo error genérico).
- Contraseñas con scrypt; sesiones en base de datos (token aleatorio, solo se guarda su hash) y revocables; bloqueo progresivo tras 5 fallos; límite de intentos por IP y por correo; defensa CSRF por origen; respuestas idénticas exista o no el correo.
- **Google (OpenID Connect):** código + PKCE + state + nonce; solo correos verificados por Google. Un cliente nuevo queda creado y verificado; si el correo ya existía, se vincula. Con `GOOGLE_CLIENT_ID` vacío el botón no aparece.
- El personal se crea desde el panel (invitación por correo con enlace de 48 h); no hay registro público de empleados.
- Recuperar contraseña: enlace de un solo uso (30 min) por correo; al usarlo se cierran todas las sesiones.
- **2FA (TOTP)** obligatorio para el personal con `REQUIRE_2FA=true` (app autenticadora + 8 códigos de respaldo de un solo uso; el código no se puede reutilizar; el secreto se guarda cifrado con `DATA_KEY`).
- **Verificación de correo** del cliente: hasta confirmarlo, solo ve lo hecho con su sesión (no lo que alguien haya agendado como invitado con ese correo).

## Notificaciones (correo)
Un programador interno revisa cada minuto (con `NOTIFY_ENABLED=true`; en Vercel lo hace `/api/cron`, ver DEPLOY.md) y envía, una sola vez cada uno:
- **Empleado:** resumen de sus servicios confirmados del día, con dirección, teléfono y vehículo.
- **Admin:** aviso de los servicios del día que no tienen empleado asignado.
- **Cliente:** recordatorio el día anterior (desde `CUSTOMER_REMINDER_HOUR`) y otro unas 2 h antes.
Registro y reintentos (máx. 3) en la tabla `notifications`. Sin `SMTP_HOST` los correos se imprimen en la consola.

## API v1 (la misma para web y móvil)
Móvil: enviar `X-Client: mobile` en el login para recibir el `token` en la respuesta y usarlo como `Authorization: Bearer`.

| Método | Ruta | Acceso |
|---|---|---|
| GET | `/washes`, `/products` (+ `/:id`), `/availability?washId=&days=&extraIds=` | público |
| POST | `/uploads/init` → PUT partes → `/uploads/complete` | `purpose=evidence`: público → `{id, kind}` · `purpose=catalog`: admin → `{url, kind}` |
| GET | `/auth/google?aud=customer\|staff` | inicia sesión con Google |
| GET | `/evidence/:id` | admin · empleado asignado · cliente dueño (privado) |
| POST | `/appointments` | público, **requiere `evidenceIds`** (si hay sesión de cliente, queda en su cuenta) |
| POST | `/auth/customer/login`, `/auth/staff/login`, `/auth/register` (cliente) | público |
| POST | `/auth/forgot`, `/auth/reset`, `/auth/logout` | público / sesión |
| GET | `/auth/me` · POST `/auth/password` | sesión |
| GET | `/me/appointments` | cliente |
| GET / PATCH | `/appointments`, `/appointments/:id` | admin (todas) · empleado (solo las suyas; solo completar) |
| GET / POST / PATCH | `/staff`, `/staff/:id` | admin |
| POST / PUT / DELETE | `/washes`, `/products` | admin |
| GET | `/reports?from=&to=` · `/reports/export?format=xlsx\|pdf` | admin |
| POST | `/payments/preference`, `/payments/webhook` | público / Mercado Pago |

## Móvil
La app usará el mismo backend: login admin con `Authorization: Bearer`, `init_point` de Mercado Pago abierto en el navegador del sistema, y `@dip/shared` para validar formularios.
Los archivos subidos se guardan en `UPLOAD_DIR` (o en R2/S3) y se sirven con soporte de saltos en video (Range) para iPhone.


## Pendiente
- App móvil (Expo / React Native) sobre la misma API.
- Crear la base y los servicios en la nube (Render o Vercel + Neon, R2, credenciales de Google): pasos en DEPLOY.md.
- Revisión legal de la política de privacidad y términos (son una plantilla).
- Aviso inmediato al empleado cuando se le asigna un servicio del mismo día (hoy recibe el resumen de la mañana).
