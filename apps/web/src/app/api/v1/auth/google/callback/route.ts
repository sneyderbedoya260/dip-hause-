import { eq, or } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { users } from '@/db/schema';
import { finishGoogle, MFA_COOKIE, readState, STATE_COOKIE } from '@/lib/auth/google';
import { createToken } from '@/lib/auth/tokens';
import { createSession, setSessionCookie } from '@/lib/auth/session';
import { appUrl } from '@/lib/env';

export const dynamic = 'force-dynamic';
const prod = process.env.NODE_ENV === 'production';
const cookieOf = (req: Request, name: string) => req.headers.get('cookie')?.split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1);
/** Página mínima que navega con JS: así la cookie SameSite=Strict del personal sí viaja en la siguiente petición. */
const hop = (to: string) => new NextResponse(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${to}"><title>Entrando…</title><script>location.replace(${JSON.stringify(to)})</script>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

/**
 * Regreso desde Google.
 *  - Clientes: entra si ya tenía cuenta (por Google o por el mismo correo verificado, que queda vinculado) o se crea una nueva.
 *  - Personal: SOLO cuentas existentes (no se crean empleados desde Google) y la verificación en dos pasos se sigue pidiendo.
 */
export async function GET(req: Request) {
  const u = new URL(req.url), st = readState(cookieOf(req, STATE_COOKIE));
  const back = st?.aud === 'staff' ? '/admin/ingresar' : '/ingresar';
  const bail = (code: string) => { const r = NextResponse.redirect(new URL(`${back}?error=${code}`, appUrl()), 303); r.cookies.set(STATE_COOKIE, '', { path: '/', maxAge: 0 }); return r; };
  if (u.searchParams.get('error')) return bail('google_cancelled');
  if (!st) return bail(cookieOf(req, STATE_COOKIE) ? 'google_state_firma' : 'google_state_sincookie');
  if (u.searchParams.get('state') !== st.state) return bail('google_state_distinto');
  if (!u.searchParams.get('code')) return bail('google_state_sincodigo');

  let p;
  try { p = await finishGoogle(u.searchParams.get('code')!, st); } catch (e) { return bail((e as Error).message === 'google_unverified' ? 'google_unverified' : 'google'); }

  const found = await db.select().from(users).where(or(eq(users.googleSub, p.sub), eq(users.email, p.email)));
  let user = found.find(x => x.googleSub === p.sub) ?? found.find(x => x.email === p.email);
  if (user && !user.active) return bail('google_inactive');

  if (st.aud === 'staff') {
    if (!user || user.role === 'customer') return bail('google_nostaff');
  } else {
    if (user && user.role !== 'customer') return bail('google_staff');
    if (!user) [user] = await db.insert(users).values({ email: p.email, name: p.name, role: 'customer', passwordHash: null, googleSub: p.sub, avatarUrl: p.picture, emailVerifiedAt: new Date(), privacyAcceptedAt: new Date() }).returning();
  }
  // Vincula Google a la cuenta existente (Google ya verificó que el correo es suyo)
  if (user.googleSub !== p.sub || !user.emailVerifiedAt) await db.update(users).set({ googleSub: p.sub, emailVerifiedAt: user.emailVerifiedAt ?? new Date(), avatarUrl: user.avatarUrl ?? p.picture, lastLoginAt: new Date(), failedLogins: 0, lockedUntil: null }).where(eq(users.id, user.id));
  else await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));

  if (st.aud === 'staff' && user.totpEnabledAt) { // Google reemplaza la contraseña, NO el segundo paso
    const res = hop('/admin/ingresar?mfa=1');
    res.cookies.set(MFA_COOKIE, await createToken(user.id, 'mfa', 5 * 60e3), { httpOnly: true, secure: prod, sameSite: 'strict', path: '/', maxAge: 300 });
    res.cookies.set(STATE_COOKIE, '', { path: '/', maxAge: 0 });
    return res;
  }
  const token = await createSession(user.id, st.aud, req);
  const res = st.aud === 'staff' ? hop('/admin') : NextResponse.redirect(new URL(st.next || '/mi-cuenta', appUrl()), 303);
  setSessionCookie(res, st.aud, token);
  res.cookies.set(STATE_COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}
