import { UploadComplete } from '@dip/shared';
import { db } from '@/db';
import { evidence } from '@/db/schema';
import { requireRole } from '@/lib/auth/guard';
import { fail, handle, ok, readJson } from '@/lib/http';
import { storage, verifyUpload } from '@/lib/storage';

export const dynamic = 'force-dynamic';
/**
 * Paso 3: une las partes y comprueba que el archivo tenga exactamente el tamaño declarado.
 *  - catálogo  → { url, kind }  (para guardar en la lavada / producto)
 *  - evidencia → { id, kind }   (para `evidenceIds` al crear la cita; si no se usa en 24 h se borra)
 * Se puede repetir sin duplicar nada (si la red falla, el navegador reintenta).
 */
export const POST = (req: Request) => handle(async () => {
  const d = UploadComplete.parse(await readJson(req, 1_000_000));
  const c = verifyUpload(d.token);
  if (!c) return fail('La subida venció o no es válida. Vuelve a intentarlo.', 403);
  if (c.p === 'catalog') await requireRole(req, ['admin']);
  if (!await storage.complete(c.p === 'catalog' ? 'public' : 'private', c, d.parts)) return fail('El archivo llegó incompleto. Vuelve a subirlo.', 400);
  if (c.p === 'catalog') return ok({ url: storage.publicUrl(c.k), kind: c.kind }, 201);
  const id = /([0-9a-f-]{36})\.[a-z0-9]+$/.exec(c.k)![1]; // el uuid de la clave es el id de la evidencia (idempotente)
  await db.insert(evidence).values({ id, kind: c.kind, fileName: c.k, originalName: c.on, contentType: c.ct, sizeBytes: c.s, ip: c.ip }).onConflictDoNothing();
  return ok({ id, kind: c.kind }, 201);
});
