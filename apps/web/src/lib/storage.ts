import { createHmac, timingSafeEqual } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { S3Client } from '@aws-sdk/client-s3';
import { fileExt } from '@dip/shared';
import { serveFile } from './serve';

/**
 * Almacenamiento de fotos y videos con SUBIDA DIRECTA POR PARTES:
 *  - el navegador parte el archivo en trozos (8 MB+) y los sube en paralelo, con reintentos y progreso;
 *  - «s3»: los trozos van DIRECTO a S3 / Cloudflare R2 / Backblaze… (el servidor nunca toca los bytes; obligatorio en Vercel);
 *  - «local»: los trozos llegan al servidor y se escriben en su posición del archivo, sin pasar por memoria (desarrollo, Docker, Render con disco).
 * Dos espacios: «public» (catálogo, se sirve a todos) y «private» (evidencias: solo con sesión y permiso).
 */
export type Space = 'public' | 'private';
export type PartUrl = { n: number; url: string };
export type Plan = { uploadId: string | null; partSize: number; parts: PartUrl[]; contentType: string };

export const EVIDENCE_MAX_MB = +(process.env.EVIDENCE_MAX_MB || 1024);
export const UPLOAD_MAX_MB = +(process.env.UPLOAD_MAX_MB || 2048);
export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), 'data', 'uploads');
export const EVIDENCE_DIR = process.env.EVIDENCE_DIR || path.join(path.dirname(UPLOAD_DIR), 'evidence');
const MB = 1024 * 1024;
/** Trozos de 8 MB (mínimo de S3: 5 MB); como mucho 1000 partes por archivo. */
export const partSizeFor = (size: number) => Math.max(8 * MB, Math.ceil(size / 1000 / MB) * MB);
export const partsFor = (size: number, partSize: number) => Math.max(1, Math.ceil(size / partSize));
export const partLength = (size: number, partSize: number, n: number) => (n < partsFor(size, partSize) ? partSize : size - (partsFor(size, partSize) - 1) * partSize);

export const DRIVER: 'local' | 's3' = (process.env.STORAGE_DRIVER as 'local' | 's3') || (process.env.S3_PRIVATE_BUCKET ? 's3' : 'local');
/** Clave del archivo: año/mes/uuid.ext (las carpetas por mes evitan directorios gigantes). */
export function newKey(name: string) {
  const d = new Date(), id = crypto.randomUUID();
  const ext = fileExt(name).replace(/[^a-z0-9.]/g, '') || '.bin';
  return { id, key: `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${id}${ext}` };
}
const SAFE_KEY = /^(\d{4}\/\d{2}\/)?[0-9a-f-]{36}\.[a-z0-9]{1,6}$|^[0-9a-f-]{36}\.[a-z0-9]{1,6}$/;
export const isSafeKey = (k: string) => SAFE_KEY.test(k);

/* ---------- token firmado: el servidor no guarda estado entre «init» y «complete» ---------- */
const SECRET = () => process.env.UPLOAD_SECRET || process.env.DATA_KEY || 'dev-upload-secret-solo-para-desarrollo';
const hmac = (s: string) => createHmac('sha256', SECRET()).update(s).digest('base64url');
export type UploadClaims = { p: 'catalog' | 'evidence'; k: string; s: number; ps: number; u: string | null; ct: string; kind: 'image' | 'video'; on: string; ip: string; exp: number };
export function signUpload(c: UploadClaims) { const body = Buffer.from(JSON.stringify(c)).toString('base64url'); return `${body}.${hmac(body)}`; }
export function verifyUpload(token: string): UploadClaims | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(hmac(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const c = JSON.parse(Buffer.from(body, 'base64url').toString()) as UploadClaims;
  return c.exp > Date.now() && isSafeKey(c.k) ? c : null;
}
/** «ETag» de una parte subida al servidor local: prueba que esa parte llegó completa. */
export const localEtag = (key: string, n: number, len: number) => hmac(`${key}:${n}:${len}`).slice(0, 32);

/* ======================= Motor LOCAL (disco) ======================= */
const rootOf = (s: Space) => path.resolve(s === 'public' ? UPLOAD_DIR : EVIDENCE_DIR);
const pathOf = (s: Space, key: string) => { const r = rootOf(s), f = path.resolve(r, key); if (!f.startsWith(r + path.sep)) throw new Error('Ruta inválida'); return f; };
const partialOf = (s: Space, key: string) => path.join(rootOf(s), '.partial', key.replace(/\//g, '_'));

const local = {
  async createUpload(s: Space, key: string, size: number, ct: string, token: (c: { u: string | null; ps: number }) => string): Promise<Plan & { token: string }> {
    const ps = partSizeFor(size), tmp = partialOf(s, key);
    await mkdir(path.dirname(tmp), { recursive: true });
    const fh = await open(tmp, 'w'); await fh.truncate(size); await fh.close(); // reserva el tamaño: cada parte se escribe en su posición
    const t = token({ u: null, ps });
    return { token: t, uploadId: null, partSize: ps, contentType: ct, parts: Array.from({ length: partsFor(size, ps) }, (_, i) => ({ n: i + 1, url: `/api/v1/uploads/part?n=${i + 1}&token=${encodeURIComponent(t)}` })) };
  },
  /** Recibe UNA parte (cuerpo crudo) y la escribe directo en su posición del archivo, sin cargarla en memoria. */
  async writePart(c: UploadClaims, n: number, body: ReadableStream<Uint8Array>) {
    const expected = partLength(c.s, c.ps, n);
    let got = 0;
    const counter = new Transform({ transform(chunk: Buffer, _e, cb) { got += chunk.length; if (got > expected) cb(new Error('PART_TOO_BIG')); else cb(null, chunk); } });
    await pipeline(Readable.fromWeb(body as never), counter, createWriteStream(partialOf(c.p === 'catalog' ? 'public' : 'private', c.k), { flags: 'r+', start: (n - 1) * c.ps }));
    if (got !== expected) throw new Error('PART_INCOMPLETE');
    return localEtag(c.k, n, expected);
  },
  async complete(s: Space, c: UploadClaims, parts: { n: number; etag: string }[]) {
    const final = pathOf(s, c.k), tmp = partialOf(s, c.k);
    const done = await stat(final).catch(() => null);
    if (done?.size === c.s) return true; // reintento de «complete»: ya estaba listo
    const total = partsFor(c.s, c.ps), seen = new Set<number>();
    for (const p of parts) if (p.n >= 1 && p.n <= total && p.etag === localEtag(c.k, p.n, partLength(c.s, c.ps, p.n))) seen.add(p.n);
    if (seen.size !== total) return false;
    await mkdir(path.dirname(final), { recursive: true });
    await rename(tmp, final);
    return true;
  },
  async remove(s: Space, keys: string[]) { for (const k of keys) await unlink(pathOf(s, k)).catch(() => {}); },
  serve: (req: Request, s: Space, key: string, cache: string, download?: string) => serveFile(req, pathOf(s, key), cache, download),
  /** Borra subidas a medias con más de 24 h. */
  async sweep() {
    for (const s of ['public', 'private'] as Space[]) {
      const dir = path.join(rootOf(s), '.partial');
      for (const f of await readdir(dir).catch(() => [] as string[])) {
        const st = await stat(path.join(dir, f)).catch(() => null);
        if (st && Date.now() - st.mtimeMs > 24 * 3600e3) await rm(path.join(dir, f), { force: true });
      }
    }
  },
};

/* ======================= Motor S3 / R2 ======================= */
let s3c: S3Client | undefined;
async function s3() {
  if (s3c) return s3c;
  const { S3Client } = await import('@aws-sdk/client-s3');
  s3c = new S3Client({
    region: process.env.S3_REGION || 'auto', endpoint: process.env.S3_ENDPOINT || undefined, forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID || '', secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '' },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED', // compatible con R2/Backblaze y URLs firmadas
  });
  return s3c;
}
const bucketOf = (s: Space) => (s === 'public' ? process.env.S3_PUBLIC_BUCKET : process.env.S3_PRIVATE_BUCKET) ?? '';
const SINGLE_MAX = 8 * MB; // hasta 8 MB: una sola petición PUT

const s3d = {
  async createUpload(s: Space, key: string, size: number, ct: string, token: (c: { u: string | null; ps: number }) => string): Promise<Plan & { token: string }> {
    const { PutObjectCommand, CreateMultipartUploadCommand, UploadPartCommand } = await import('@aws-sdk/client-s3');
    const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
    const c = await s3(), Bucket = bucketOf(s), ttl = { expiresIn: 6 * 3600 };
    const cache = s === 'public' ? 'public, max-age=31536000, immutable' : 'private, max-age=600';
    if (size <= SINGLE_MAX) {
      const url = await getSignedUrl(c, new PutObjectCommand({ Bucket, Key: key, ContentType: ct, CacheControl: cache }), { ...ttl, signableHeaders: new Set(['content-type']) });
      return { token: token({ u: null, ps: size }), uploadId: null, partSize: size, contentType: ct, parts: [{ n: 1, url }] };
    }
    const ps = partSizeFor(size);
    const { UploadId } = await c.send(new CreateMultipartUploadCommand({ Bucket, Key: key, ContentType: ct, CacheControl: cache }));
    const parts = await Promise.all(Array.from({ length: partsFor(size, ps) }, async (_, i) => ({ n: i + 1, url: await getSignedUrl(c, new UploadPartCommand({ Bucket, Key: key, UploadId, PartNumber: i + 1 }), ttl) })));
    return { token: token({ u: UploadId!, ps }), uploadId: UploadId!, partSize: ps, contentType: ct, parts };
  },
  async complete(s: Space, cl: UploadClaims, parts: { n: number; etag: string }[]) {
    const { CompleteMultipartUploadCommand, HeadObjectCommand, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    const c = await s3(), Bucket = bucketOf(s), Key = cl.k;
    if (cl.u) {
      const sorted = [...new Map(parts.map(p => [p.n, p])).values()].sort((a, b) => a.n - b.n);
      if (sorted.length !== partsFor(cl.s, cl.ps)) return false;
      await c.send(new CompleteMultipartUploadCommand({ Bucket, Key, UploadId: cl.u, MultipartUpload: { Parts: sorted.map(p => ({ PartNumber: p.n, ETag: p.etag })) } }))
        .catch(async e => { if ((e as { name?: string }).name !== 'NoSuchUpload') throw e; }); // reintento: ya se completó
    }
    const head = await c.send(new HeadObjectCommand({ Bucket, Key })).catch(() => null);
    if (!head || head.ContentLength !== cl.s) { if (head) await c.send(new DeleteObjectCommand({ Bucket, Key })); return false; } // el tamaño debe ser el declarado
    return true;
  },
  async remove(s: Space, keys: string[]) {
    if (!keys.length) return;
    const { DeleteObjectsCommand } = await import('@aws-sdk/client-s3');
    const c = await s3();
    for (let i = 0; i < keys.length; i += 1000)
      await c.send(new DeleteObjectsCommand({ Bucket: bucketOf(s), Delete: { Objects: keys.slice(i, i + 1000).map(Key => ({ Key })), Quiet: true } }));
  },
  /** Evidencia privada: tras comprobar permisos, redirige a una URL firmada de 15 min (el video se reproduce directo desde R2/S3, con saltos). */
  async serve(req: Request, s: Space, key: string, cache: string, download?: string) {
    const { GetObjectCommand } = await import('@aws-sdk/client-s3');
    const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
    const url = await getSignedUrl(await s3(), new GetObjectCommand({ Bucket: bucketOf(s), Key: key, ...(download ? { ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(download)}` } : {}) }), { expiresIn: 900 });
    return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': cache.startsWith('private') ? 'private, max-age=600' : cache } });
  },
  sweep: async () => {}, // las subidas abandonadas las borra la regla de ciclo de vida del bucket (npm run storage:setup)
};

export const storage = {
  driver: DRIVER,
  createUpload: (s: Space, key: string, size: number, ct: string, token: (c: { u: string | null; ps: number }) => string) => (DRIVER === 's3' ? s3d : local).createUpload(s, key, size, ct, token),
  complete: (s: Space, c: UploadClaims, parts: { n: number; etag: string }[]) => (DRIVER === 's3' ? s3d : local).complete(s, c, parts),
  remove: (s: Space, keys: string[]) => (DRIVER === 's3' ? s3d : local).remove(s, keys.filter(isSafeKey)),
  serve: (req: Request, s: Space, key: string, cache: string, download?: string) => (DRIVER === 's3' ? s3d.serve(req, s, key, cache, download) : local.serve(req, s, key, cache, download)),
  writePart: local.writePart,
  sweep: () => (DRIVER === 's3' ? s3d : local).sweep(),
  /** URL pública de un archivo del catálogo. */
  publicUrl: (key: string) => (DRIVER === 's3' ? `${(process.env.S3_PUBLIC_URL || '').replace(/\/$/, '')}/${key}` : `/uploads/${key}`),
};
