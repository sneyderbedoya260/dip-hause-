import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** @type {import('next').NextConfig} */
export default {
  // Docker / Render: servidor autónomo liviano. En Vercel no hace falta (Vercel empaqueta cada ruta como función).
  output: process.env.VERCEL ? undefined : 'standalone',
  poweredByHeader: false,
  // La compresión la hace el borde (Vercel, Render/Cloudflare o Caddy): Node no gasta CPU comprimiendo y los archivos conservan Content-Length
  compress: process.env.NEXT_COMPRESS === 'true',
  images: { unoptimized: true },   // usamos <img>; así no se carga el optimizador de imágenes
  transpilePackages: ['@dip/shared'],
  outputFileTracingRoot: root,     // incluye los paquetes del monorepo
  serverExternalPackages: ['postgres', 'nodemailer', 'pdfkit', 'exceljs', 'qrcode', '@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner'],
  // Archivos que estas librerías leen en tiempo de ejecución y el empaquetado liviano no detecta (sin ellos, exportar reportes falla en producción)
  outputFileTracingIncludes: { '/api/v1/reports/export': [
    '../../node_modules/pdfkit/js/data/**/*', '../../node_modules/pdfkit/js/standard-fonts/**/*',
    '../../node_modules/async-function/*', '../../node_modules/generator-function/*',
  ] },
  async headers() {
    return [{ source: '/(.*)', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' }, // la cámara sirve para tomar las evidencias desde el celular
      { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
    ] }];
  },
};
