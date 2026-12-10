# Ensayo en un servidor temporal de Hetzner

**Para qué:** comprobar en un servidor real, antes de entregar, que todo funciona (HTTPS, correo, pagos, subidas, reportes, copias). **Tiempo:** ~1,5 horas. **Costo:** centavos (Hetzner cobra por hora; al borrar el servidor termina el cobro).

## A. Preparar (en tu computador) — 20 min
1. Crea un repositorio **privado** en GitHub y sube el proyecto:
   ```bash
   git remote add origin https://github.com/TU_USUARIO/dip-house.git
   git push -u origin main
   ```
2. Espera a que termine *Actions → Release* (círculo verde). Publica la imagen `ghcr.io/TU_USUARIO/dip-house:latest`.
3. En GitHub → *Settings → Developer settings → Personal access tokens (classic)* crea un token con permisos **repo** y **read:packages**. Guárdalo.
4. Elige un subdominio de ensayo, p. ej. `ensayo.tudominio.com`.

## B. Crear el servidor — 10 min
Hetzner Cloud → *Add Server*: Ubuntu 24.04 · 2 GB de RAM o más · tu SSH key · Firewall: entrada 22, 80 y 443. Anota la IP y crea el registro DNS **A** `ensayo.tudominio.com` → esa IP.

## C. Instalar — 20 min
```bash
ssh root@IP_DEL_SERVIDOR
git clone https://TU_USUARIO:TU_TOKEN@github.com/TU_USUARIO/dip-house.git /opt/dip-house && cd /opt/dip-house
bash scripts/server-setup.sh
echo TU_TOKEN | docker login ghcr.io -u TU_USUARIO --password-stdin
cp .env.production.example .env && nano .env        # completa TODO (ver DEPLOY.md, paso 4)
./scripts/preflight.sh                              # corrige lo que marque ✘
docker compose pull app && docker compose up -d
docker compose logs -f app                          # espera: [dip-house] base lista  (Ctrl+C para salir)
```
Abre `https://ensayo.tudominio.com`. El certificado HTTPS tarda 1 a 2 minutos en emitirse la primera vez.

## D. Prueba automática — 2 min (desde tu computador, con Node 18+)
```bash
node scripts/smoke-test.mjs https://ensayo.tudominio.com            # solo lectura
node scripts/smoke-test.mjs https://ensayo.tudominio.com --write    # + crea una cita y un pedido de PRUEBA
```
Debe terminar con *«Todo en orden»*. Revisa cualquier línea **FALLA** (dice qué corregir). Antes crea al menos una lavada y un producto desde el panel (paso E.1), o la prueba lo avisará.

## E. Pruebas manuales — 40 min
Marca cada una:
1. [ ] `/admin/ingresar` con el admin del `.env` → te lleva a **Seguridad** → activar 2FA, guardar los 8 códigos → entrar con código. Crear **una lavada** (con un adicional, foto y video) y **un producto**.
2. [ ] **Desde un celular real:** agendar subiendo evidencias (incluye un **video grande**, de 50 a 100 MB, con datos móviles). Debe subir completo.
3. [ ] Pagar con las credenciales de **prueba** de Mercado Pago (tarjeta y PSE); la cita debe quedar «pagado» sola (webhook). Si no, revisa `MP_WEBHOOK_SECRET` y la URL del webhook.
4. [ ] Llega el **correo** de verificación al registrarte y el de **recuperar contraseña**.
5. [ ] Confirmar la cita, asignarla a un empleado (invítalo: recibe el correo y debe activar su 2FA). Ver el **correo de recordatorio** (puedes cambiar `CUSTOMER_REMINDER_HOUR` / `EMPLOYEE_DIGEST_HOUR` a la hora actual y reiniciar para probarlo).
6. [ ] Hacer un **pedido** con el carrito; en *Pedidos* marcar «pago recibido» y «entregado».
7. [ ] **Reportes:** que el dinero coincida con lo que hiciste; probar Día / Semana / Mes / Año; tocar una fecha; descargar **Excel** y **PDF**.
8. [ ] Cerrar la app, volver a abrir el sitio desde el celular (HTTPS sin advertencias).

## F. Copia de seguridad y restauración — 15 min (la parte que más se olvida)
```bash
./scripts/backup.sh                                  # crea backups/db-FECHA.dump y backups/uploads-FECHA.tar.gz
docker compose stop app
docker compose exec -T db pg_restore -U dip -d diphouse --clean --if-exists < backups/db-FECHA.dump
docker volume ls | grep appdata                      # anota el nombre, p. ej. dip-house_appdata
docker run --rm -v dip-house_appdata:/data -v "$PWD/backups":/b alpine sh -c \
  "tar -xzf /b/uploads-FECHA.tar.gz -C /data && chown -R 1001:1001 /data"
docker compose up -d
```
Comprueba que lavadas, citas y fotos siguen ahí. (Reemplaza `FECHA` por la del archivo.)

## G. Borrar todo
Hetzner → el servidor → *Delete* (y cualquier volumen o snapshot que hayas creado). Borra el registro DNS de ensayo. Revisa en *Billing* que no queden recursos.

## Problemas frecuentes
| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| El sitio no abre o sin HTTPS | DNS sin propagar o puertos 80/443 cerrados | `docker compose logs caddy`; revisa el firewall de Hetzner y el registro A |
| `502 Bad Gateway` | La app no arrancó | `docker compose logs app`: casi siempre falta una variable del `.env` |
| `pull access denied` | Falta iniciar sesión en ghcr.io o el token no tiene `read:packages` | Repite el `docker login` |
| No llegan correos | SMTP mal configurado o puerto bloqueado | Usa el **587**; revisa usuario/clave; configura SPF/DKIM del dominio en tu proveedor |
| El pago no se refleja | Webhook mal configurado | URL `https://DOMINIO/api/v1/payments/webhook` y `MP_WEBHOOK_SECRET` |
| «Debes activar la verificación en dos pasos» | `REQUIRE_2FA=true` y aún no la activas | Entra a `/admin/seguridad` |

**Cuando todo salga bien**, repite C con el dominio real y las credenciales de producción en el servidor definitivo.
