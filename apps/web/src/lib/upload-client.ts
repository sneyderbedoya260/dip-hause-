/**
 * Subida optimizada desde el navegador (funciona igual con disco local o con S3/R2):
 *  1. /api/v1/uploads/init  → plan con una URL por parte (8 MB+)
 *  2. sube hasta 4 partes a la vez, cada una con hasta 5 reintentos (redes móviles inestables) y progreso real
 *  3. /api/v1/uploads/complete → une y verifica
 * Un video de 1 GB no pasa por la memoria del servidor; con S3/R2 ni siquiera pasa por el servidor.
 */
export type Purpose = 'catalog' | 'evidence';
export type Uploaded = { id?: string; url?: string; kind: 'image' | 'video' };
type Plan = { token: string; partSize: number; parts: { n: number; url: string }[]; contentType: string; kind: 'image' | 'video'; driver: 'local' | 's3'; error?: string };

const PART_CONCURRENCY = 4, RETRIES = 5;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error ?? 'No se pudo subir'), { status: r.status });
  return d as T;
}
/** PUT con XMLHttpRequest (fetch no informa el progreso de subida). Devuelve el ETag. */
function put(url: string, blob: Blob, contentType: string | null, onProgress: (loaded: number) => void, signal?: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    if (contentType) x.setRequestHeader('Content-Type', contentType);
    x.upload.onprogress = e => onProgress(e.loaded);
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve((x.getResponseHeader('ETag') ?? '').trim() || 'sin-etag');
      let msg = 'No se pudo subir'; try { msg = JSON.parse(x.responseText).error ?? msg; } catch { /* respuesta XML de S3 */ }
      reject(Object.assign(new Error(msg), { status: x.status }));
    };
    x.onerror = () => reject(Object.assign(new Error('Sin conexión'), { status: 0 }));
    x.ontimeout = x.onerror;
    signal?.addEventListener('abort', () => x.abort());
    x.onabort = () => reject(new DOMException('Cancelado', 'AbortError'));
    x.send(blob);
  });
}
const retriable = (s: number) => s === 0 || s === 408 || s === 429 || s >= 500;

export async function uploadFile(file: File, purpose: Purpose, opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {}): Promise<Uploaded> {
  const plan = await postJson<Plan>('/api/v1/uploads/init', { purpose, name: file.name, size: file.size, type: file.type }, opts.signal);
  const loaded = new Array<number>(plan.parts.length).fill(0);
  const report = () => opts.onProgress?.(Math.min(0.99, loaded.reduce((a, b) => a + b, 0) / file.size));
  const etags: { n: number; etag: string }[] = [];
  const single = plan.parts.length === 1 && plan.driver === 's3';
  let next = 0;
  async function worker() {
    while (next < plan.parts.length) {
      const i = next++, p = plan.parts[i];
      const blob = file.slice((p.n - 1) * plan.partSize, Math.min(file.size, p.n * plan.partSize));
      for (let attempt = 1; ; attempt++) {
        try {
          // La URL firmada de PUT único incluye el Content-Type; las partes no lo necesitan
          const etag = await put(p.url, blob, single ? plan.contentType : plan.driver === 'local' ? 'application/octet-stream' : null, l => { loaded[i] = l; report(); }, opts.signal);
          etags.push({ n: p.n, etag }); loaded[i] = blob.size; report(); break;
        } catch (e) {
          const st = (e as { status?: number }).status ?? 0;
          if ((e as Error).name === 'AbortError' || !retriable(st) || attempt >= RETRIES) throw e;
          loaded[i] = 0; report();
          await sleep(Math.min(15_000, 800 * 2 ** attempt)); // 1,6 s · 3,2 s · 6,4 s · 12,8 s
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, plan.parts.length) }, worker));
  for (let attempt = 1; ; attempt++) {
    try { const r = await postJson<Uploaded>('/api/v1/uploads/complete', { token: plan.token, parts: etags }, opts.signal); opts.onProgress?.(1); return r; }
    catch (e) { if (!retriable((e as { status?: number }).status ?? 0) || attempt >= 3) throw e; await sleep(1500 * attempt); }
  }
}

/** Ejecuta tareas con un máximo de N a la vez (varios archivos en paralelo sin saturar la red del celular). */
export async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length); let k = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (k < items.length) { const i = k++; try { out[i] = { status: 'fulfilled', value: await fn(items[i], i) }; } catch (e) { out[i] = { status: 'rejected', reason: e }; } }
  }));
  return out;
}

/**
 * Fotos del CATÁLOGO (se muestran a todos los clientes): HEIC/HEIF → JPEG (Chrome y Android no muestran HEIC)
 * y fotos grandes → WebP de máx. 2400 px. Si el navegador no puede procesarla, se sube el original.
 * Las evidencias NO pasan por aquí: se conservan los originales.
 */
export async function optimizeCatalogImage(file: File): Promise<File> {
  try {
    let src: Blob = file, name = file.name;
    if (/\.(heic|heif|hif)$/i.test(file.name) || /image\/hei[cf]/.test(file.type)) {
      const heic2any = (await import('heic2any')).default;
      const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 });
      src = Array.isArray(out) ? out[0] : out; name = name.replace(/\.[^.]+$/, '') + '.jpg';
    }
    if (!/^image\/(jpeg|png|webp|bmp|avif)$/.test(src.type) || (src.size < 1.5 * 1024 * 1024 && src === file)) return src === file ? file : new File([src], name, { type: src.type });
    const bmp = await createImageBitmap(src, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    const webp = await new Promise<Blob | null>(r => c.toBlob(r, 'image/webp', 0.85));
    const blob = webp?.type === 'image/webp' ? webp : await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.88));
    if (!blob || blob.size >= src.size) return src === file ? file : new File([src], name, { type: src.type });
    return new File([blob], name.replace(/\.[^.]+$/, '') + (blob.type === 'image/webp' ? '.webp' : '.jpg'), { type: blob.type });
  } catch { return file; }
}
export const fmtSize = (b: number) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
