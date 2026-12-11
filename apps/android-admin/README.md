# Dip House Admin (APK de Android)

App ligera (WebView nativo, sin librerías) que abre **solo** el panel `/admin` de https://dip-house.vercel.app
y **solo permite entrar a administradores**: la app se identifica con el User-Agent `DipHouseAdmin/x.y` y el
servidor (`apps/web/src/lib/auth/login.ts` y `guard.ts`) rechaza ahí a empleados y clientes con el mismo mensaje genérico.

- Icono: logo de Dip House (adaptativo, fondo negro).
- Solo HTTPS; sin copias de seguridad de Android; sin acceso a archivos locales.
- Subida de fotos/videos (selector del teléfono) y descarga de reportes Excel/PDF a la carpeta Descargas.
- Otra dirección: `-PBASE_URL=https://tu-dominio.com`

## Obtener el APK
**GitHub:** pestaña *Actions* → *Android APK* → *Run workflow* → al terminar, descargar `DipHouse-Admin-apk`.
(O etiqueta `android-v1.0.0` y queda en *Releases*.)

**En tu PC** (JDK 17 + Android SDK + Gradle 8.9):
```
cd apps/android-admin
gradle assembleRelease
# APK: app/build/outputs/apk/release/app-release.apk
```
Con firma propia: `-PDH_KEYSTORE=ruta.jks -PDH_STORE_PASSWORD=... -PDH_KEY_ALIAS=diphouse -PDH_KEY_PASSWORD=...`
(sin ellas se firma con la clave de depuración).

> Para usar GitHub Actions: mueve `apps/android-admin/android.yml` a `.github/workflows/android.yml`.
