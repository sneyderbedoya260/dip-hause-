/**
 * URL pública de la app. Si no se define APP_URL se deduce de la plataforma:
 * Vercel (VERCEL_PROJECT_PRODUCTION_URL) o Render (RENDER_EXTERNAL_URL). En desarrollo, http://localhost:3000.
 */
export function appUrl() {
  const u = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '') || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000';
  return u.replace(/\/$/, '');
}
export const isServerless = () => !!process.env.VERCEL;

/** En producción la app se niega a arrancar con una configuración insegura. */
export function assertProdEnv() {
  if (process.env.NODE_ENV !== 'production') return;
  const missing: string[] = [];
  if (!appUrl().startsWith('https://')) missing.push('APP_URL (https://tu-dominio)');
  if (!process.env.DATA_KEY || process.env.DATA_KEY.length < 32 || process.env.DATA_KEY.startsWith('dev-')) missing.push('DATA_KEY (mínimo 32 caracteres aleatorios; cifra los secretos de 2FA y firma las subidas)');
  if (!process.env.DATABASE_URL) missing.push('DATABASE_URL (Postgres)');
  if (isServerless() && process.env.STORAGE_DRIVER !== 's3' && !process.env.S3_PRIVATE_BUCKET) missing.push('STORAGE_DRIVER=s3 y S3_* (en Vercel no hay disco: fotos y videos van a S3/R2)');
  if (process.env.STORAGE_DRIVER === 's3' || process.env.S3_PRIVATE_BUCKET)
    for (const k of ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_PUBLIC_BUCKET', 'S3_PUBLIC_URL', 'S3_PRIVATE_BUCKET']) if (!process.env[k]) missing.push(k);
  if (missing.length) throw new Error(`Configuración incompleta. Revisa: ${missing.join(' · ')}`);
  if (process.env.REQUIRE_2FA !== 'true') console.warn('[aviso] REQUIRE_2FA no es true: el personal no está obligado a usar verificación en dos pasos.');
  if (process.env.MP_ACCESS_TOKEN && !process.env.MP_WEBHOOK_SECRET) console.warn('[aviso] MP_WEBHOOK_SECRET no definido: el webhook de Mercado Pago no verificará la firma.');
  if (!process.env.SMTP_HOST) console.warn('[aviso] Sin SMTP_HOST: no saldrán correos (recuperar contraseña, recordatorios).');
  if (!process.env.GOOGLE_CLIENT_ID) console.warn('[aviso] Sin GOOGLE_CLIENT_ID: el botón «Continuar con Google» no aparece.');
  if (isServerless() && !process.env.CRON_SECRET) console.warn('[aviso] Sin CRON_SECRET: /api/cron no se puede llamar (recordatorios y limpieza en Vercel).');
}
