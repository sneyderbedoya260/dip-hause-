import { asc, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { media, products, washExtras, washes } from '@/db/schema';
import { cached, invalidate } from './cache';

const TTL = 30_000; // el catálogo casi no cambia: la página de inicio sale de memoria
export const invalidateCatalog = () => invalidate('catalog:');

async function mediaFor(type: 'wash' | 'product') {
  const rows = await db.select().from(media).where(eq(media.ownerType, type)).orderBy(asc(media.position));
  const map = new Map<string, { url: string; kind: 'image' | 'video' }[]>();
  for (const m of rows) { const l = map.get(m.ownerId); if (l) l.push({ url: m.url, kind: m.kind }); else map.set(m.ownerId, [{ url: m.url, kind: m.kind }]); }
  return map;
}
export const listWashes = (all = false) => cached(`catalog:washes:${all}`, TTL, () => loadWashes(all));
async function loadWashes(all: boolean) {
  const [rows, m, ex] = await Promise.all([db.select().from(washes).where(all ? undefined : eq(washes.active, true)).orderBy(asc(washes.priceCop)), mediaFor('wash'), db.select().from(washExtras).orderBy(asc(washExtras.position))]);
  const byWash = new Map<string, typeof ex>();
  for (const x of ex) { const l = byWash.get(x.washId); if (l) l.push(x); else byWash.set(x.washId, [x]); }
  return rows.map(w => ({ ...w, media: m.get(w.id) ?? [], extras: byWash.get(w.id) ?? [] }));
}
export async function replaceExtras(washId: string, items: { name: string; description: string; priceCop: number; durationMin: number }[]) {
  invalidateCatalog();
  await db.delete(washExtras).where(eq(washExtras.washId, washId));
  if (items.length) await db.insert(washExtras).values(items.map((x, i) => ({ ...x, washId, position: i })));
}
export const listProducts = (all = false) => cached(`catalog:products:${all}`, TTL, () => loadProducts(all));
async function loadProducts(all: boolean) {
  const [rows, m] = await Promise.all([db.select().from(products).where(all ? undefined : eq(products.active, true)).orderBy(desc(products.createdAt)), mediaFor('product')]);
  return rows.map(p => ({ ...p, media: m.get(p.id) ?? [] }));
}
export async function replaceMedia(type: 'wash' | 'product', ownerId: string, items: { url: string; kind: 'image' | 'video' }[]) {
  invalidateCatalog();
  await db.delete(media).where(eq(media.ownerId, ownerId));
  if (items.length) await db.insert(media).values(items.map((m, i) => ({ ownerType: type, ownerId, kind: m.kind, url: m.url, position: i })));
}
