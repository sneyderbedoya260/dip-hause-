import { NextResponse } from 'next/server';
import { googleEnabled, safeNext, startGoogle, STATE_COOKIE } from '@/lib/auth/google';
import { allow, clientIp } from '@/lib/auth/ratelimit';

export const dynamic = 'force-dynamic';
/** Botón «Continuar con Google»: GET /api/v1/auth/google?aud=customer|staff&next=/ruta → redirige a Google. */
export async function GET(req: Request) {
  const u = new URL(req.url), aud = u.searchParams.get('aud') === 'staff' ? 'staff' : 'customer';
  const back = aud === 'staff' ? '/admin/ingresar' : '/ingresar';
  if (!googleEnabled()) return NextResponse.redirect(new URL(`${back}?error=google_off`, req.url), 303);
  if (!await allow(`google:ip:${clientIp(req)}`, 40, 15 * 60e3)) return NextResponse.redirect(new URL(`${back}?error=google_limit`, req.url), 303);
  const { url, cookie } = startGoogle(aud, safeNext(u.searchParams.get('next')));
  const res = NextResponse.redirect(url, 303);
  // Lax (no Strict): la cookie debe volver cuando Google redirige de regreso a /callback
  res.cookies.set(STATE_COOKIE, cookie, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 600 });
  return res;
}
