import { contentTypeOf, kindOfFile, UploadInit } from '@dip/shared';
import { requireRole } from '@/lib/auth/guard';
import { allow, clientIp } from '@/lib/auth/ratelimit';
import { fail, handle, ok, readJson } from '@/lib/http';
import { EVIDENCE_MAX_MB, newKey, signUpload, storage, UPLOAD_MAX_MB } from '@/lib/storage';

export const dynamic = 'force-dynamic';
const human = (mb: number) => (mb >= 1024 ? `${+(mb / 1024).toFixed(1)} GB` : `${mb} MB`);
/**
 * Paso 1 de la subida: valida el archivo (cualquier formato de foto o video) y devuelve el plan:
 * URLs para subir cada parte en paralelo (directo a S3/R2, o a /api/v1/uploads/part en modo local) y un token firmado.
 *  - purpose=catalog  → solo admin (fotos/videos de lavadas y productos, públicos)
 *  - purpose=evidence → público, también invitados (evidencias del vehículo, privadas). Límite por red.
 */
export const POST = (req: Request) => handle(async () => {
  const d = UploadInit.parse(await readJson(req));
  const ip = clientIp(req);
  if (d.purpose === 'catalog') await requireRole(req, ['admin']);
  else if (!await allow(`ev:${ip}`, 80, 3600e3)) return fail('Demasiadas subidas desde esta red. Intenta más tarde.', 429);
  const kind = kindOfFile(d.name, d.type);
  if (!kind) return fail('Formato no reconocido. Sube una foto o un video.', 415);
  const maxMb = d.purpose === 'catalog' ? UPLOAD_MAX_MB : EVIDENCE_MAX_MB;
  if (d.size > maxMb * 1024 * 1024) return fail(`El archivo supera ${human(maxMb)}`, 413);
  const { key } = newKey(d.name), ct = contentTypeOf(d.name, d.type);
  const plan = await storage.createUpload(d.purpose === 'catalog' ? 'public' : 'private', key, d.size, ct, c =>
    signUpload({ p: d.purpose, k: key, s: d.size, ps: c.ps, u: c.u, ct, kind, on: d.name.slice(0, 120), ip, exp: Date.now() + 6 * 3600e3 }));
  return ok({ ...plan, kind, driver: storage.driver }, 201);
});
