import { NextResponse } from 'next/server';
import { googleEnabled, safeNext, startGoogle, STATE_COOKIE } from '@/lib/auth/google';
import { allow, clientIp } from '@/lib/auth/ratelimit';
import { appUrl } from '@/lib/env';

export const dynamic = 'force-dynamic';
/** Botón «Continuar con Google»: GET /api/v1/auth/google?aud=customer|staff&next=/ruta → redirige a Google. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  // La cookie de estado se guarda en el dominio desde el que se pulsa el botón y Google devuelve SIEMPRE al dominio de APP_URL.
  // Si son distintos (otro alias de Vercel, www, etc.) la cookie no llega y sale «la sesión con Google venció»: se arranca en el dominio oficial.
  const canon = new URL(appUrl());
  const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? u.host).split(',')[0].trim(); // detrás del proxy, req.url trae el host interno
  if (canon.host !== host && canon.protocol === 'https:') return NextResponse.redirect(new URL(u.pathname + u.search, canon), 303);
  const aud = u.searchParams.get('aud') === 'staff' ? 'staff' : 'customer';
  const back = aud === 'staff' ? '/admin/ingresar' : '/ingresar';
  if (!googleEnabled()) return NextResponse.redirect(new URL(`${back}?error=google_off`, appUrl()), 303);
  if (!await allow(`google:ip:${clientIp(req)}`, 40, 15 * 60e3)) return NextResponse.redirect(new URL(`${back}?error=google_limit`, appUrl()), 303);
  const { url, cookie } = startGoogle(aud, safeNext(u.searchParams.get('next')));
  const res = NextResponse.redirect(url, 303);
  // Lax (no Strict): la cookie debe volver cuando Google redirige de regreso a /callback
  res.cookies.set(STATE_COOKIE, cookie, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 1800 });
  return res;
}
