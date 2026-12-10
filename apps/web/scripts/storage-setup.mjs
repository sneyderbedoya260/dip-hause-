#!/usr/bin/env node
// Deja listos los buckets de Cloudflare R2 / Amazon S3 para las subidas directas desde el navegador:
//   · CORS: el navegador sube las partes directo al bucket (PUT) y lee el ETag de cada parte.
//   · Ciclo de vida: borra a los 2 días las subidas por partes que nunca se completaron (no ocupan espacio pagado).
//   · Comprueba que las llaves funcionan (sube y borra un archivo de prueba en cada bucket).
// Uso (con las variables S3_* y APP_URL definidas, por ejemplo en un archivo .env):
//   node --env-file=.env scripts/storage-setup.mjs            [--origin https://otro-dominio] [--dev]
//   --dev agrega http://localhost:3000 a los orígenes permitidos (para probar desde tu computador).
import { DeleteObjectCommand, GetBucketCorsCommand, HeadBucketCommand, PutBucketCorsCommand, PutBucketLifecycleConfigurationCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const need = ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_PUBLIC_BUCKET', 'S3_PRIVATE_BUCKET'];
const missing = need.filter(k => !process.env[k]);
if (missing.length) { console.error(`Faltan variables: ${missing.join(', ')}`); process.exit(2); }

const args = process.argv.slice(2);
const origins = new Set();
const appUrl = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '') || process.env.RENDER_EXTERNAL_URL;
if (appUrl) origins.add(new URL(appUrl).origin);
for (let i = 0; i < args.length; i++) if (args[i] === '--origin' && args[i + 1]) origins.add(new URL(args[++i]).origin);
for (const o of (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)) origins.add(new URL(o).origin);
if (args.includes('--dev')) { origins.add('http://localhost:3000'); origins.add('http://127.0.0.1:3000'); }
if (!origins.size) { console.error('Define APP_URL (o usa --origin https://tu-dominio): es el sitio que podrá subir archivos al bucket.'); process.exit(2); }

const s3 = new S3Client({
  region: process.env.S3_REGION || 'auto', endpoint: process.env.S3_ENDPOINT || undefined, forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY },
  requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
});

const cors = [...origins];
let fail = 0;
for (const [label, Bucket, isPublic] of [['catálogo (público)', process.env.S3_PUBLIC_BUCKET, true], ['evidencias (privado)', process.env.S3_PRIVATE_BUCKET, false]]) {
  console.log(`\n${label}: ${Bucket}`);
  try {
    await s3.send(new HeadBucketCommand({ Bucket }));
    console.log('  ✔ acceso con las llaves');
    await s3.send(new PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules: [
      { AllowedOrigins: cors, AllowedMethods: ['PUT', 'GET', 'HEAD'], AllowedHeaders: ['content-type'], ExposeHeaders: ['ETag'], MaxAgeSeconds: 3600 },
      ...(isPublic ? [{ AllowedOrigins: ['*'], AllowedMethods: ['GET', 'HEAD'], MaxAgeSeconds: 86400 }] : []),
    ] } }));
    const got = await s3.send(new GetBucketCorsCommand({ Bucket }));
    console.log(`  ✔ CORS: subidas permitidas desde ${cors.join(', ')} (${got.CORSRules?.length ?? 0} reglas)`);
    try {
      await s3.send(new PutBucketLifecycleConfigurationCommand({ Bucket, LifecycleConfiguration: { Rules: [
        { ID: 'abortar-subidas-incompletas', Status: 'Enabled', Filter: { Prefix: '' }, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 2 } },
      ] } }));
      console.log('  ✔ ciclo de vida: subidas incompletas se borran a los 2 días');
    } catch (e) { console.log(`  · no se pudo fijar el ciclo de vida (${e.name}); configúralo en el panel si tu proveedor lo pide`); }
    const Key = `_prueba/${Date.now()}.txt`;
    await s3.send(new PutObjectCommand({ Bucket, Key, Body: 'ok', ContentType: 'text/plain' }));
    await s3.send(new DeleteObjectCommand({ Bucket, Key }));
    console.log('  ✔ escritura y borrado');
  } catch (e) {
    fail++;
    console.log(`  ✘ ${e.name}: ${e.message}`);
  }
}
if (process.env.S3_PUBLIC_URL) {
  console.log(`\nURL pública del catálogo: ${process.env.S3_PUBLIC_URL}`);
  console.log('  (en R2: bucket público → Settings → Public access → r2.dev o un dominio propio)');
} else { console.log('\n✘ Falta S3_PUBLIC_URL: la dirección pública del bucket del catálogo'); fail++; }
console.log(fail ? '\nCorrige lo marcado con ✘.' : '\nBuckets listos.');
process.exit(fail ? 1 : 0);
