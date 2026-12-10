import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { ProductInput } from '@dip/shared';
import { db } from '@/db';
import { products } from '@/db/schema';
import { requireRole } from '@/lib/auth/guard';
import { invalidateCatalog, listProducts, replaceMedia } from '@/lib/catalog';
import { fail, handle, ok } from '@/lib/http';

type Ctx = { params: Promise<{ id: string }> };
export const dynamic = 'force-dynamic';
export const GET = (_: Request, { params }: Ctx) => handle(async () => {
  const { id } = await params;
  const p = (await listProducts()).find(x => x.id === id);
  return p ? ok(p) : fail('No encontrado', 404);
});
export const PUT = (req: Request, { params }: Ctx) => handle(async () => {
  await requireRole(req, ['admin']);
  const { media, ...data } = ProductInput.parse(await req.json());
  const [p] = await db.update(products).set(data).where(eq(products.id, (await params).id)).returning();
  invalidateCatalog();
  if (!p) return fail('No encontrado', 404);
  await replaceMedia('product', p.id, media);
  return ok({ ...p, media });
});
/** Admin: activar / desactivar (baja lógica). */
export const PATCH = (req: Request, { params }: Ctx) => handle(async () => {
  await requireRole(req, ['admin']);
  const { active } = z.object({ active: z.boolean() }).parse(await req.json());
  await db.update(products).set({ active }).where(eq(products.id, (await params).id));
  invalidateCatalog();
  return ok({ active });
});
export const DELETE = (req: Request, { params }: Ctx) => handle(async () => {
  await requireRole(req, ['admin']);
  await db.update(products).set({ active: false }).where(eq(products.id, (await params).id));
  invalidateCatalog();
  return ok({ deleted: true });
});
