# Despliegue

## Arquitectura de producción: Render + Vercel + Neon

La misma app corre en **dos plataformas a la vez**, conectadas a **una sola base de datos** y a **los mismos archivos**:

```
  clientes ──► Vercel Pro (CDN global, funciones)  ─┐
                                                     ├──► Neon Postgres (AWS us-east-1)  ← una sola base, mismos datos
  clientes ──► Render Standard (servidor 24/7)     ─┤
                                                     └──► Cloudflare R2  ← catálogo (público) y evidencias (privado)
```
- **Por qué Neon:** es la única opción que sirve bien a las dos plataformas. Trae *pooler* (PgBouncer) para las muchas conexiones cortas de Vercel, conexión directa para Render, copias con restauración a cualquier momento de los últimos días y ramas para probar sin tocar producción. Render Postgres solo es rápida dentro de Render y no trae pooler.
- **Todo en Virginia (EE. UU. este):** Neon `aws-us-east-1`, Vercel `iad1`, Render `virginia`. Es la zona más cercana a Colombia y la base queda a ~1–2 ms de la app.
- **Reglas para que los dos despliegues convivan:** la misma `DATA_KEY`, los mismos `S3_*`, `GOOGLE_*`, `BUSINESS_*` y `SMTP_*` en los dos. Cada uno con su propio `APP_URL` (su dirección). Las migraciones usan un candado y los recordatorios una clave única: nunca se duplican.
- **Cuál es el principal:** el dominio del cliente apunta a **Vercel** (CDN en todo el mundo); Render queda como segundo acceso y respaldo (por ejemplo `app.tudominio.com`) y además corre las tareas programadas cada minuto.

| Servicio | Plan | Costo aprox. (dic. 2026)* |
|---|---|---|
| Vercel | **Pro** | 20 US$/mes (incluye 20 US$ de uso) |
| Render | web service **Standard** (2 GB RAM, 1 CPU) | 25 US$/mes |
| Neon | **Launch**, sin suspensión (siempre encendida), autoescala 0,25–2 CU | ≈ 20–35 US$/mes (0,106 US$/CU-hora + 0,35 US$/GB-mes) |
| Cloudflare R2 | pago por uso | 0 US$ hasta 10 GB; luego 0,015 US$/GB-mes, sin costo de descarga |
| Google (inicio de sesión) | — | 0 US$ |

\* Confirma en cada sitio antes de pagar: los precios cambian.

Otros caminos con el mismo código: servidor propio con Docker (sección C, abajo).

## Antes de desplegar

### 0. Base de datos Neon (una sola, para Render y Vercel)
1. [neon.com](https://neon.com) → crea la cuenta y el proyecto **dip-house**: Postgres 17, región **AWS US East 1 (N. Virginia)**. Pasa la organización al plan **Launch**.
2. *Branches → production → Compute*: autoescala **0,25 a 2 CU** y desactiva **Scale to zero** (sin esperas al primer visitante).
3. *Connect*: copia la cadena **con pooling** (host con `-pooler`) → Vercel `DATABASE_URL`; y la **directa** (sin `-pooler`) → Vercel `DATABASE_URL_UNPOOLED` y Render `DATABASE_URL`.
4. Crea una rama `preview` (*Branches → New*) para las vistas previas de Vercel: así nunca tocan los datos reales.
5. Copias: Neon guarda el historial para restaurar a cualquier momento de los últimos días (ventana según el plan). Además, `scripts/backup.sh` puede sacar un `pg_dump` con la URL directa.

### 1. Credenciales de Google («Continuar con Google»)
1. [console.cloud.google.com](https://console.cloud.google.com) → crea un proyecto → **APIs y servicios → Pantalla de consentimiento de OAuth**: tipo *Externo*, nombre «Dip House», correo de soporte, dominio; alcances `openid`, `email`, `profile` (no requieren verificación de Google). Publica la app (*En producción*).
2. **Credenciales → Crear credenciales → ID de cliente de OAuth → Aplicación web.**
   - *Orígenes de JavaScript autorizados:* la dirección de **cada** despliegue: `https://TU_DOMINIO`, `https://dip-house.vercel.app`, `https://dip-house.onrender.com` (y `http://localhost:3000` para desarrollo).
   - *URI de redireccionamiento autorizados:* lo mismo + `/api/v1/auth/google/callback` en cada uno (y `http://localhost:3000/api/v1/auth/google/callback`).
3. Copia el **ID de cliente** → `GOOGLE_CLIENT_ID` y el **secreto** → `GOOGLE_CLIENT_SECRET`.
- Clientes: si el correo es nuevo se crea la cuenta (ya verificada); si existía, se vincula. Personal: solo cuentas ya creadas desde *Personal*, y se sigue pidiendo el 2FA. Para quitar Google del ingreso del personal: `GOOGLE_STAFF_LOGIN=false`.
- Si cambias de dominio, agrega el nuevo URI de redirección en Google antes de cambiar `APP_URL`.

### 2. Almacenamiento de fotos y videos en Cloudflare R2 (los mismos buckets para Render y Vercel)
1. Cloudflare → **R2** → crea dos buckets: `dip-house-catalogo` (público) y `dip-house-evidencias` (privado, **nunca** público).
2. En el de catálogo: *Settings → Public access* → activa `r2.dev` o conecta un dominio propio → esa URL es `S3_PUBLIC_URL`.
3. *R2 → Manage API tokens* → token con permiso **Object Read & Write** para esos dos buckets → `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`. El endpoint es `https://ID_DE_CUENTA.r2.cloudflarestorage.com` → `S3_ENDPOINT`, y `S3_REGION=auto`.
4. Con esas variables en un archivo `.env` local: `cd apps/web && node --env-file=.env scripts/storage-setup.mjs --origin https://dip-house.vercel.app --origin https://dip-house.onrender.com` (y el dominio propio) → configura el **CORS** (el navegador sube directo al bucket y lee el ETag de cada parte) y borra a los 2 días las subidas que quedaron a medias. Repite si cambias de dominio.
- Los archivos **no pasan por el servidor**: el navegador sube partes de 8 MB o más en paralelo, con reintentos. Las evidencias se ven con un enlace firmado de 15 minutos, solo con permiso.
- Amazon S3 también sirve: deja `S3_ENDPOINT` vacío y usa la región real.

## A. Vercel Pro (principal)
1. Vercel → **Add New → Project** → importa el repositorio → **Root Directory: `apps/web`** (Framework: Next.js; el build usa `npm run vercel-build`, ya configurado en `vercel.json`). Pasa el equipo al plan **Pro**.
2. *Settings → Functions → Region*: **Washington, D.C. (iad1)**.
3. *Settings → Environment Variables*, entorno **Production**: `DATABASE_URL` (Neon con pooler), `DATABASE_URL_UNPOOLED` (Neon directa), `DATA_KEY` (`openssl rand -base64 48`; **guárdala**: la misma va en Render), `CRON_SECRET` (`openssl rand -hex 32`), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `REQUIRE_2FA=true`, `NOTIFY_ENABLED=true`, `BUSINESS_TZ=America/Bogota`, `BUSINESS_*`, `GOOGLE_*`, `STORAGE_DRIVER=s3` + `S3_*`, `SMTP_*`, `MP_*`. `APP_URL` = el dominio principal (si no, se usa el de Vercel).
   Entorno **Preview**: las mismas, pero `DATABASE_URL`/`DATABASE_URL_UNPOOLED` de la rama `preview` de Neon y `MIGRATE_ON_BUILD=true`.
4. **Deploy.** Las migraciones corren en la compilación de producción (con candado). `https://…vercel.app/api/health` debe responder `{"ok":true}`.
5. Dominio del cliente: *Settings → Domains*. Luego actualiza `APP_URL`, Google (paso 1) y el CORS de R2 (paso 2).
- Tareas programadas: las corre Render cada minuto; el cron diario de `vercel.json` queda de respaldo. Límites de Vercel: cuerpo de petición de 4,5 MB (por eso los archivos van directo a R2); las descargas de Excel tienen 120 s.

## B. Render Standard (segundo acceso, respaldo y tareas programadas)
1. Render → **New → Blueprint** → elige el repositorio: `render.yaml` crea el servicio web (Docker, plan **Standard**, región Virginia).
2. Completa lo que pide: `DATABASE_URL` (Neon **directa**), `DATA_KEY` (**la misma de Vercel**), `ADMIN_*`, `BUSINESS_*`, `GOOGLE_*`, `S3_*`, `SMTP_*`, `MP_*`. `APP_URL`: vacía (usa la de Render) o el subdominio que le pongas.
3. `https://dip-house-xxxx.onrender.com/api/health` debe responder `{"ok":true}`. Migra al arrancar (con candado: no choca con Vercel).
4. Dominio: *Settings → Custom Domains* (p. ej. `app.tudominio.com`); actualiza `APP_URL`, Google y el CORS de R2.
5. IP real del cliente (límites de intentos): Render agrega a `X-Forwarded-For` sin limpiarlo, así que cualquiera puede falsificar su IP con esa cabecera. El blueprint ya define `CLIENT_IP_HEADER=cf-connecting-ip`, que Cloudflare (delante de Render) reescribe con la IP verdadera. Comprobado el 10/12/2026: con IPs falsas en todas las cabeceras, el límite de 40 intentos del inicio con Google se activa igual.

## C. Servidor propio (Hetzner u otro VPS) con Docker + HTTPS

**Idea:** GitHub compila la imagen (gratis) → el servidor solo la descarga y la ejecuta. Por eso un servidor de **2 GB de RAM** alcanza (la app usa ~200 MB, tope 768 MB; Postgres, tope 512 MB). Todo corre con `docker compose` en tres contenedores: **PostgreSQL 17** (volumen `pgdata`), la app (Next.js + API) y Caddy (HTTPS automático con Let's Encrypt). Catálogo y evidencias van al volumen `appdata` (o a R2/S3 si defines `S3_*`).

### Costos aproximados (consultados nov. 2026; verifica en cada sitio, cambian seguido)
| Pieza | Costo |
|---|---|
| Servidor Hetzner de 2 GB RAM (línea CPX12) | ≈ 12 €/mes sin IVA |
| Servidor más holgado, 4 GB (CPX22, Alemania/Finlandia) | ≈ 20 €/mes |
| Backups automáticos del servidor | desde 1,20 €/mes (según tamaño) |
| Storage Box 1 TB (copias externas) | 3,20 €/mes sin IVA |
| Volumen extra de disco (evidencias) | ≈ 0,05 €/GB/mes |
| Correo SMTP (Brevo gratis: 300/día) | 0 € |
| HTTPS (Let's Encrypt, automático) · GitHub (repo + compilación) | 0 € |
| Dominio | unos pocos dólares al mes prorrateados |
| Mercado Pago | comisión por pago exitoso (confirma tu tarifa) |

### C1. Preparar cuentas
GitHub (repositorio **privado**), Hetzner Cloud, dominio, SMTP (Brevo/SES/Resend…), Mercado Pago como vendedor.

### C2. Publicar la imagen
1. Sube el proyecto a GitHub (`git push`). El flujo `.github/workflows/release.yml` compila y publica `ghcr.io/TU_USUARIO/dip-house:latest` (pestaña *Actions*; la primera vez tarda unos minutos).
2. En GitHub → *Settings → Developer settings → Personal access tokens (classic)* crea uno con permiso **read:packages** (para que el servidor pueda descargar la imagen privada).

### C3. Crear el servidor en Hetzner
1. `ssh-keygen -t ed25519` en tu computador; copia la pública.
2. Hetzner Cloud → *Add Server*: Ubuntu 24.04 · **2 GB de RAM o más** · ubicación (para Colombia, Ashburn da menos latencia que Europa, si el plan está disponible) · tu SSH key · **Backups** activados.
3. **Firewall de Hetzner:** entrada solo 22 (idealmente tu IP), 80 y 443.
4. **DNS:** registro **A** `lavados.tudominio.com` → IP del servidor.
5. `ssh root@IP`, clona el repo (con una *deploy key* de solo lectura en GitHub) y ejecuta `bash scripts/server-setup.sh` (Docker, firewall, fail2ban, actualizaciones automáticas, swap).
6. Inicia sesión en el registro de imágenes: `echo TU_TOKEN | docker login ghcr.io -u TU_USUARIO --password-stdin`.
> Hetzner **bloquea el correo saliente por los puertos 25 y 465**; usa un SMTP por el **587**. Docker publica puertos por encima de `ufw`: `docker-compose.yml` solo publica 80 y 443; no agregues `ports:` a `app`.

### C4. Configurar
```bash
cp .env.production.example .env && nano .env
```
- `DATA_KEY`, `POSTGRES_PASSWORD`, `CRON_SECRET` y la clave del admin: ejecuta `./scripts/gen-secrets.sh` y copia los valores. `DATA_KEY` **Guárdala aparte**: sin ella no se pueden leer los secretos de 2FA.
- `ADMIN_EMAIL` / `ADMIN_PASSWORD` (12+ caracteres): crean el primer administrador solo la primera vez.
- Datos del negocio (`BUSINESS_*`) para la política de privacidad; SMTP; `APP_IMAGE`.
- Ejecuta `./scripts/preflight.sh`: revisa memoria, disco, DNS, correo y configuración. Corrige todo lo que marque ✘.

### C5. Levantar
```bash
docker compose pull app && docker compose up -d
docker compose logs -f app        # debe decir: [dip-house] base lista
```
La app aplica sola las migraciones (nunca borran datos). Abre `https://TU_DOMINIO` y `/api/health`.
**Primer ingreso del administrador:** `/admin/ingresar` → te llevará a `/admin/seguridad` para activar la verificación en dos pasos (app autenticadora) y guardar los 8 códigos de respaldo. Después invita a los empleados desde *Personal*; ellos también deberán activarla.

### C6. Mercado Pago
1. Access Token → `MP_ACCESS_TOKEN`. Webhook: `https://TU_DOMINIO/api/v1/payments/webhook` (evento *Pagos*); su clave secreta → `MP_WEBHOOK_SECRET`. `docker compose up -d`.
2. Prueba una compra completa con credenciales de **prueba** antes de pasar a producción.

### C7. Copias de seguridad (obligatorio antes de entregar)
```bash
./scripts/backup.sh               # base (pg_dump) y, si están en disco, catálogo y evidencias → backups/
crontab -e   →   0 3 * * * cd /opt/dip-house && ./scripts/backup.sh >> backups/backup.log 2>&1
```
Conserva 14 días. **Copia `backups/` fuera del servidor** (Storage Box de Hetzner por rsync/rclone). Restaurar la base: `docker compose exec -T db pg_restore -U dip -d diphouse --clean --if-exists < backups/db-FECHA.dump`; los archivos: `tar -xzf` dentro del volumen. **Prueba la restauración una vez.**

### C8. Actualizar
Haz `git push`: GitHub compila la imagen nueva. En el servidor: `./scripts/deploy.sh` (copia → descarga → reinicia → verifica salud).
**Volver atrás:** en `.env` pon `APP_IMAGE=ghcr.io/TU_USUARIO/dip-house:sha-XXXXXXX` (una versión anterior, visible en GitHub → Packages) y `docker compose up -d`.

### Ensayo antes de entregar (recomendado)
**Guía paso a paso: [docs/ENSAYO.md](docs/ENSAYO.md)** y prueba automática `node scripts/smoke-test.mjs https://TU_DOMINIO --write`.
Hetzner cobra por horas: crea un servidor temporal, haz todo y bórralo (centavos).
1. `preflight.sh` sin errores · 2. levantar · 3. entrar como admin y **activar 2FA** · 4. crear lavada y producto con foto y video · 5. agendar desde un **celular real** subiendo evidencias (un video grande) · 6. pagar con credenciales de prueba (tarjeta, PSE) y ver el webhook · 7. confirmar la cita, asignar empleado, ver que llegue el correo (y el de recuperar contraseña y el de verificación) · 8. hacer un pedido con el carrito · 9. revisar **Reportes**: que el dinero coincida; descargar Excel y PDF · 10. `backup.sh`, **restaurar** en otro servidor · 11. reiniciar el servidor y comprobar que todo vuelve solo.

## Dónde está la base de datos y cómo mirarla
- **Render / Neon / Supabase:** en el panel del proveedor (tienen editor SQL). Con la URL **externa** puedes abrirla en tu computador: `DATABASE_URL=… npm run db:studio` (Drizzle Studio), DBeaver o pgAdmin.
- **Servidor propio:** contenedor `db` (volumen `pgdata`). Consulta rápida: `docker compose exec db psql -U dip diphouse`.
- **En tu computador (desarrollo):** `npm run db:local` (Postgres 17 en el puerto 5433, datos en `apps/web/.pgdata`) y `npm run db:studio`.
- **No edites la base de producción a mano.** Los cambios de estructura se hacen con migraciones. Para consultar sin riesgo, restaura una copia (`backup.sh`) en tu Postgres local.

## Cambios en la base de datos (para desarrollo)
Edita `apps/web/src/db/schema.ts` → `npm run db:generate` crea un archivo en `apps/web/drizzle/` (súbelo a git) → al desplegar se aplica solo (Render y Docker: al arrancar, con un candado para que dos instancias no migren a la vez; Vercel: durante la compilación de producción).

## Mantenimiento y vigilancia
- Monitor externo gratuito (UptimeRobot, etc.) sobre `https://TU_DOMINIO/api/health`.
- Cada mes: espacio usado (disco o bucket; las evidencias crecen), revisar logs (`docker compose logs --tail=200 app`) y probar una restauración.
- La **retención de evidencias** (Ajustes → días) borra solas las de citas cerradas; debe coincidir con tu política de privacidad.

## Antes de entregar al cliente
- **Textos legales:** completa `BUSINESS_*` y haz que un abogado revise la política de privacidad y los términos (Ley 1581 de 2012); son una plantilla.
- Confirma tu tarifa de Mercado Pago y las condiciones de uso comercial de cada proveedor.
- Entrega al cliente: acceso de administrador, la `DATA_KEY` guardada con seguridad, los códigos de respaldo del 2FA y esta guía.

## Seguridad de dependencias
Al cierre (nov. 2026) `npm audit --omit=dev` reporta **0 vulnerabilidades** (Next.js 16, React 19, zod 4, drizzle-orm 0.45). Repite la auditoría y actualiza antes de cada entrega importante: `npm audit --omit=dev`.
