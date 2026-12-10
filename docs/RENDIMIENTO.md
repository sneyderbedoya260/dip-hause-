# Pruebas de rendimiento

Medido el 10 de diciembre de 2026 en un computador con Windows 11, con la app compilada para producción
(`next build` + `server.js` standalone, memoria de Node limitada a **384 MB**) y **PostgreSQL 17** local.

**Datos de volumen** (`npm run perf:seed`): unos 2 años de un negocio con mucho movimiento —
30.001 citas, 15.000 pedidos con 30.000 productos, 5.009 clientes y 18.117 evidencias.

Herramienta: `npm run perf -- http://127.0.0.1:3000` (autocannon, 10 s por prueba; 50 conexiones simultáneas en las páginas públicas y 10 en las del panel;
las descargas de Excel se miden con peticiones reales en paralelo).

## Antes y después de la optimización

| Prueba | Antes | Después | Qué cambió |
|---|---|---|---|
| Inicio (página con catálogo) | 126 req/s · p50 385 ms | **565 req/s · p50 84 ms** | catálogo en caché 30 s (memoria) + CDN |
| API de lavadas | 338 req/s | **1.535 req/s** | caché + agrupación con `Map` en lugar de filtros anidados |
| API de productos | 413 req/s | **1.647 req/s** | ídem |
| Disponibilidad 60 días | 43 req/s · p50 1.040 ms | **186 req/s · p50 245 ms** | ajustes en caché, solo las columnas necesarias |
| Reporte del mes | 18 req/s · p50 495 ms · 558 KB | **385 req/s · p50 24 ms · 9 KB** | `GROUP BY` en Postgres; el detalle se pide al tocar una fecha |
| Reporte del año | ≈0 req/s · 6,9 s · 9,6 MB | **85 req/s · p50 116 ms · 60 KB** | ídem |
| Citas por confirmar (panel) | no respondía | **153 req/s · p50 64 ms** | filtro y límite en la base, evidencias en una sola consulta |
| Calendario del mes (panel) | no respondía | **186 req/s · p50 51 ms** | solo trae el mes visible |
| Subida de 1 GB | ≈5 MB/s, GB de RAM | **108 MB/s, RAM máx. 374 MB** | partes de 8 MB en paralelo escritas en streaming |

Cálculo interno de reportes (`scripts/perf/check-reports.mts`, que además verifica que el resultado sea **idéntico** al cálculo anterior):
año 350 ms → **30 ms**; dos años 683 ms → **34 ms**.

## Resultado final completo

| Prueba | req/s | p50 | p97,5 | p99 | Tamaño | Errores | RAM |
|---|---:|---:|---:|---:|---:|---:|---:|
| Salud (app + Postgres) | 2.561 | 17 ms | 38 ms | 48 ms | — | 0 | 201 MB |
| Inicio | 565 | 84 ms | 133 ms | 137 ms | 18 KB | 0 | 229 MB |
| Lavadas (API) | 1.535 | 30 ms | 62 ms | 72 ms | 2 KB | 0 | 220 MB |
| Productos (API) | 1.647 | 27 ms | 66 ms | 80 ms | 1 KB | 0 | 220 MB |
| Disponibilidad 60 días | 186 | 245 ms | 536 ms | 599 ms | 4 KB | 0 | 230 MB |
| Reporte del mes | 385 | 24 ms | 38 ms | 44 ms | 9 KB | 0 | 211 MB |
| Reporte del año | 85 | 116 ms | 154 ms | 169 ms | 60 KB | 0 | 216 MB |
| Citas por confirmar | 153 | 64 ms | 87 ms | 91 ms | 227 KB | 0 | 225 MB |
| Calendario del mes | 186 | 51 ms | 76 ms | 83 ms | 235 KB | 0 | 231 MB |

**Descargas de Excel** (generado en streaming, máximo 2 a la vez; las demás esperan turno):

| Descarga | Tiempo | Tamaño | RAM |
|---|---|---|---|
| Mes, 1 descarga | 0,8 s | 137 KB | 225 MB |
| Mes, 5 a la vez | todas en 0,35 s | 137 KB | 236 MB |
| Año, 1 descarga | 1,2 s | 2,2 MB | 272 MB |
| Año, 5 a la vez | todas en 5,4 s (la primera en 2,3 s) | 2,2 MB | 349 MB |

**Subida por partes:** 1 GB en 128 partes (4 en paralelo) → 9,5 s, **108 MB/s**, verificado byte a byte.
En local se mide el servidor y el disco; en producción el límite real es la conexión del cliente.
Con R2/S3 los archivos no pasan por el servidor.

La memoria del servidor se mantuvo entre 200 y 375 MB en todas las pruebas, dentro del tope de 384 MB del heap.

## Notas
- La primera descarga de Excel después de arrancar tarda unos segundos más: se carga la librería (exceljs) bajo demanda.
- En Vercel y Render la latencia real suma la red (Colombia → Virginia, unos 50–70 ms) y la distancia entre la app y la base:
  ponlas en la **misma región**.
- Las pruebas funcionales (`npm run test:e2e`, 41 comprobaciones) cubren subidas de formatos raros (HEIC, DNG, CR3, MTS, AVI, MKV, 3GP),
  archivos grandes por partes, seguridad de las subidas, evidencias privadas con saltos de video (Range), reportes, Excel, PDF, cron,
  límite de intentos y el flujo de Google. Corren en cada `git push` (GitHub Actions, con Postgres).

## Cómo repetirlas
```bash
npm run db:local                                    # Postgres 17 local en el puerto 5433 (otra terminal)
npm run db:migrate && npm run db:seed && npm run perf:seed
npm run build                                       # y arranca apps/web/.next/standalone/apps/web/server.js con NODE_ENV=production
E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… SERVER_PID=… npm run perf -- http://127.0.0.1:3000
```
No las corras contra producción con clientes: generan carga y escriben datos de prueba.
