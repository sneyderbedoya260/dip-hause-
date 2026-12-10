import { fail } from '@/lib/http';
import { partsFor, storage, verifyUpload } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;
/**
 * Paso 2 (solo almacenamiento LOCAL): recibe UNA parte como cuerpo crudo y la escribe en su posición del archivo,
 * sin cargarla en memoria. Con S3/R2 las partes van directo al bucket y esta ruta no se usa.
 * El token firmado autoriza la subida (lo emitió /init tras validar permisos, tipo y tamaño).
 */
export async function PUT(req: Request) {
  if (storage.driver !== 'local') return fail('No disponible con este almacenamiento', 404);
  const u = new URL(req.url), c = verifyUpload(u.searchParams.get('token') ?? ''), n = +(u.searchParams.get('n') ?? 0);
  if (!c) return fail('La subida venció o no es válida. Vuelve a intentarlo.', 403);
  if (!Number.isInteger(n) || n < 1 || n > partsFor(c.s, c.ps) || !req.body) return fail('Parte inválida');
  try {
    const etag = await storage.writePart(c, n, req.body);
    return new Response(null, { status: 200, headers: { ETag: etag, 'Cache-Control': 'no-store' } });
  } catch (e) {
    const m = (e as Error).message;
    if (m === 'PART_TOO_BIG') return fail('La parte es más grande de lo esperado', 413);
    if (m === 'PART_INCOMPLETE') return fail('La parte llegó incompleta; reintenta', 400);
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fail('La subida ya terminó o venció. Vuelve a intentarlo.', 410);
    console.error('[subida]', e); return fail('No se pudo guardar la parte', 500);
  }
}
