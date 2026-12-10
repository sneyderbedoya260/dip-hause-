# Arquitectura de Dip House

## Resumen en una frase
Una sola aplicación **Next.js** (pantallas + API) escrita en **TypeScript**, con una base de datos **PostgreSQL**. Se despliega en **Render**, en **Vercel + Neon** o en un servidor propio con **Docker** detrás de **Caddy** (HTTPS). Fotos y videos van a **Cloudflare R2 / S3** (o al disco del servidor).

```
Navegador / app móvil futura
        │  HTTPS
  [ Caddy / CDN de Render o Vercel ]  ← certificado, compresión, caché del catálogo
        │                         ╲  subidas por partes directo al bucket (URLs firmadas)
   [ App Next.js (Node 22) ]       [ R2 / S3 ]  catálogo (público) · evidencias (privado)
        │  pantallas + API REST /api/v1 + tareas programadas (/api/cron en Vercel)
   [ PostgreSQL 17 ]  datos · límites de intentos · candado de migraciones
```
Servicios externos: **Google** (inicio de sesión OpenID Connect), **Mercado Pago** (pagos), un **SMTP** (correo: recuperar contraseña, verificación, recordatorios).

## Lenguajes y qué se usa en cada uno
| Lenguaje | Líneas aprox. | Para qué |
|---|---|---|
| **TypeScript** (`.ts`) | ~2.000 | Todo el «cerebro»: API, base de datos, seguridad, reportes, correos, tareas programadas |
| **TSX** (`.tsx`) = TypeScript + React | ~1.100 | Las pantallas: tienda, carrito, panel de administración, login, reportes |
| **SQL** (`.sql`) | ~175 | Migraciones de la base de datos (se generan solas desde el esquema TypeScript) |
| **CSS** | ~140 | Todo el diseño (tema oscuro negro/rojo/amarillo, animaciones) en `globals.css` |
| **Bash** (`.sh`) | ~90 | Scripts del servidor: preparar, revisar, actualizar, copias de seguridad |
| **YAML, Dockerfile, Caddyfile** | ~100 | Configuración: contenedores, HTTPS, publicación automática desde GitHub |
| **JSON / Markdown** | — | Configuración de paquetes y esta documentación |

*TypeScript* es JavaScript con tipos: el editor y el compilador detectan errores antes de ejecutar. *React* es la librería que arma las pantallas. No hay Python ni PHP en el proyecto.

## Tecnologías principales
Next.js 16 · React 19 · Node.js 22 · **Drizzle ORM** + PostgreSQL (driver `postgres`) · **Zod** (validación de datos) · Mercado Pago SDK · nodemailer (correo) · **exceljs** (Excel) · **pdfkit** (PDF con gráficos) · qrcode (QR de 2FA) · AWS SDK v3 (R2/S3: subidas por partes con URLs firmadas) · heic2any (vista previa de fotos de iPhone en el catálogo).

## Estructura de carpetas
```
dip-house/
├─ apps/web/                  ← LA aplicación
│  ├─ drizzle/                  migraciones SQL versionadas (se aplican solas, con candado)
│  ├─ scripts/                  Postgres local, e2e, rendimiento (perf/), buckets, build de Vercel
│  ├─ public/                   logo y archivos estáticos
│  └─ src/
│     ├─ app/                   pantallas (cada carpeta = una URL) y API
│     │  ├─ page.tsx              inicio (lavadas y productos)
│     │  ├─ agendar/[washId]/     agendamiento: calendario, adicionales, evidencias, pago
│     │  ├─ carrito/              carrito y pedido de productos
│     │  ├─ ingresar, registro…   login y cuenta de clientes
│     │  ├─ mi-cuenta/            citas y pedidos del cliente
│     │  ├─ privacidad, terminos/ textos legales
│     │  ├─ admin/                login del personal + panel (reportes, citas, calendario,
│     │  │                        pedidos, lavadas, productos, personal, ajustes, seguridad)
│     │  └─ api/v1/               API REST (36 rutas) — la misma para web y futura app móvil
│     ├─ components/            piezas de pantalla reutilizables (admin/, cart/, formularios)
│     ├─ db/                    esquema (14 tablas), conexión (pool), migraciones, administrador inicial
│     ├─ lib/                   lógica de negocio
│     │  ├─ auth/                 contraseñas, sesiones, roles, 2FA, Google, tokens, límites de intentos
│     │  ├─ availability.ts       días y horas disponibles según duración y horario
│     │  ├─ reports.ts            cálculo de reportes (+ report-xlsx.ts y report-pdf.ts)
│     │  ├─ notifications.ts      recordatorios por correo (empleados y clientes)
│     │  ├─ maintenance.ts        limpieza y política de retención de evidencias
│     │  ├─ storage.ts            almacenamiento (disco o R2/S3) y subidas por partes firmadas
│     │  ├─ upload-client.ts      subida desde el navegador: partes en paralelo, progreso, reintentos
│     │  └─ cache.ts              caché corta en memoria (catálogo y ajustes)
│     ├─ proxy.ts               primera barrera: sin cookie no se renderiza /admin ni /mi-cuenta
│     └─ instrumentation*.ts    al arrancar: valida configuración, migra la base, crea el admin
├─ packages/shared/           reglas y tipos compartidos (validaciones Zod) — las usará la app móvil
├─ scripts/                   server-setup, preflight, deploy, backup (pg_dump), smoke-test
├─ docs/                      esta guía
├─ render.yaml · apps/web/vercel.json · Dockerfile · docker-compose.yml · Caddyfile
└─ .github/workflows/         CI (Postgres + compilación + 41 pruebas e2e), release (imagen) y cron
```

## Tablas de la base de datos (14)
`users`, `sessions`, `auth_tokens` (cuentas) · `washes`, `wash_extras`, `products`, `media` (catálogo) · `appointments`, `evidence`, `notifications` (citas) · `orders`, `order_items` (pedidos) · `settings` (horario y retención) · `rate_limits` (límites de intentos compartidos entre instancias).

## Flujos importantes
- **Agendar:** el cliente elige lavada y adicionales → calendario con días/horas libres → sube evidencias (obligatorio) → acepta privacidad → paga (Mercado Pago o al finalizar) → la cita queda *pendiente* → el administrador confirma y asigna empleado.
- **Dinero que entró:** se cuenta por fecha de **pago recibido** (Mercado Pago lo registra solo; efectivo lo marca el admin). Lo cancelado se muestra aparte como «por reembolsar».
- **Reportes:** día / semana / mes / año / rango, calculados con `GROUP BY` en Postgres; clic en una fecha muestra sus pagos, pedidos y citas. Excel generado en streaming (no se arma entero en memoria) y PDF (gráficos y tablas); máximo 2 descargas a la vez, las demás esperan turno.
- **Subir fotos y videos:** `init` (valida formato y tamaño, devuelve URLs firmadas) → partes en paralelo (4 a la vez, reintentos) → `complete`. Cualquier formato de foto o video, hasta 1 GB (evidencias) / 2 GB (catálogo).
- **Seguridad:** Google OIDC con PKCE, state y nonce · contraseñas con scrypt · sesiones en servidor revocables · bloqueo por intentos · CSRF por origen · 2FA (TOTP) obligatorio para el personal · evidencias privadas · secretos de 2FA cifrados (AES-256-GCM).

## Por qué es liviano
La imagen la compila GitHub (el servidor no compila); la app usa ~200 MB de RAM (tope 768 MB); con R2/S3 los videos ni siquiera pasan por el servidor, y en disco se escriben en streaming; Excel y PDF se cargan solo al descargar un reporte y el Excel sale por partes; el catálogo se guarda 30 s en memoria y en la CDN; los listados de citas se filtran en la base. Números medidos: [RENDIMIENTO.md](RENDIMIENTO.md).
