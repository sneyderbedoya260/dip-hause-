import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

export const ok = (data: unknown, status = 200, headers?: Record<string, string>) => NextResponse.json(data, { status, headers });
export const fail = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

/** Lee JSON con tope de tamaño (las rutas de subida quedan fuera del proxy, así que se limita aquí). */
export async function readJson(req: Request, max = 64_000): Promise<unknown> {
  if (Number(req.headers.get('content-length') ?? 0) > max) throw fail('La solicitud es demasiado grande', 413);
  const text = await req.text();
  if (text.length > max) throw fail('La solicitud es demasiado grande', 413);
  try { return JSON.parse(text); } catch { throw fail('JSON inválido', 400); }
}

export async function handle(fn: () => Promise<Response>) {
  try { return await fn(); }
  catch (e) {
    if (e instanceof ZodError) return fail(e.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '), 400);
    if (e instanceof Response) return e as NextResponse;
    console.error(e); return fail('Error interno', 500);
  }
}
