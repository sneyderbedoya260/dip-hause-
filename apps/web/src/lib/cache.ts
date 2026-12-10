/**
 * Caché en memoria con vencimiento (por instancia). Guarda la PROMESA: si llegan 100 visitas a la vez,
 * se hace UNA sola consulta a Postgres. Las escrituras del admin la invalidan al instante en esa instancia;
 * en las demás (si hay varias) se renueva sola al vencer (pocos segundos).
 */
type Entry = { exp: number; p: Promise<unknown> };
const g = globalThis as { __dhCache?: Map<string, Entry> };
const store = (g.__dhCache ??= new Map());
export function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.exp > Date.now()) return hit.p as Promise<T>;
  const p = fn();
  store.set(key, { exp: Date.now() + ttlMs, p });
  p.catch(() => store.delete(key));
  return p;
}
export const invalidate = (prefix: string) => { for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k); };
