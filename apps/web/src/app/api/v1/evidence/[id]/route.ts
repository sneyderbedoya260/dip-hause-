import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { appointments, evidence } from '@/db/schema';
import { requireRole } from '@/lib/auth/guard';
import { fail, handle } from '@/lib/http';
import { storage } from '@/lib/storage';

export const dynamic = 'force-dynamic';
/**
 * Privado: admin (todas), empleado (solo citas que tiene asignadas) o el cliente dueño de la cita.
 * Disco: se envía con soporte de saltos (video). S3/R2: redirige a una URL firmada de 15 min.
 * ?download=1 descarga con el nombre original (útil para formatos que el navegador no muestra: HEIC, MKV, AVI…).
 */
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => handle(async () => {
  const a = await requireRole(req, ['admin', 'employee', 'customer']);
  const [e] = await db.select().from(evidence).where(eq(evidence.id, (await params).id));
  if (!e) return fail('No encontrado', 404);
  if (a.user.role !== 'admin') {
    const [ap] = e.appointmentId ? await db.select({ assignedTo: appointments.assignedTo, userId: appointments.userId }).from(appointments).where(eq(appointments.id, e.appointmentId)) : [];
    const allowed = !!ap && ((a.user.role === 'employee' && ap.assignedTo === a.user.id) || (a.user.role === 'customer' && ap.userId === a.user.id));
    if (!allowed) return fail('Sin permiso', 403);
  }
  const download = new URL(req.url).searchParams.has('download') ? e.originalName || e.fileName.split('/').pop() : undefined;
  return storage.serve(req, 'private', e.fileName, 'private, max-age=3600', download);
});
