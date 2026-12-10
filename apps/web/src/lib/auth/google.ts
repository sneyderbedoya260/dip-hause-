import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { appUrl } from '@/lib/env';

/**
 * Inicio de sesión con Google (OpenID Connect, flujo «authorization code» + PKCE + state + nonce).
 * No usa librerías externas: el id_token llega DIRECTO del endpoint de tokens de Google por TLS con nuestro
 * client_secret, así que basta validar emisor, audiencia, vencimiento y nonce (OIDC Core §3.1.3.7).
 */
export const googleEnabled = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export const redirectUri = () => `${appUrl()}/api/v1/auth/google/callback`;
const prod = process.env.NODE_ENV === 'production';
export const STATE_COOKIE = `${prod ? '__Host-' : ''}dh_g`;
export const MFA_COOKIE = `${prod ? '__Host-' : ''}dh_mfa`;

const b64 = (b: Buffer) => b.toString('base64url');
const key = () => process.env.DATA_KEY || 'dev-google-state-solo-para-desarrollo';
const sign = (s: string) => createHmac('sha256', key()).update('google-state:' + s).digest('base64url');

export type GoogleState = { state: string; verifier: string; nonce: string; next: string; aud: 'customer' | 'staff'; exp: number };
/** Crea la URL de Google y el valor (firmado) de la cookie que guarda state/verifier/nonce mientras el usuario está en Google. */
export function startGoogle(aud: 'customer' | 'staff', next: string) {
  const st: GoogleState = { state: b64(randomBytes(24)), verifier: b64(randomBytes(48)), nonce: b64(randomBytes(24)), next, aud, exp: Date.now() + 10 * 60e3 };
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(), response_type: 'code', scope: 'openid email profile',
    state: st.state, nonce: st.nonce, code_challenge: b64(createHash('sha256').update(st.verifier).digest()), code_challenge_method: 'S256',
    prompt: 'select_account', include_granted_scopes: 'true',
  }).toString();
  const body = b64(Buffer.from(JSON.stringify(st)));
  return { url: url.toString(), cookie: `${body}.${sign(body)}` };
}
export function readState(cookie: string | undefined): GoogleState | null {
  if (!cookie) return null;
  const [body, sig] = cookie.split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const st = JSON.parse(Buffer.from(body, 'base64url').toString()) as GoogleState;
  return st.exp > Date.now() ? st : null;
}

export type GoogleProfile = { sub: string; email: string; name: string; picture?: string };
/** Cambia el código por tokens y valida el id_token. Lanza Error con un código corto si algo no cuadra. */
export async function finishGoogle(code: string, st: GoogleState): Promise<GoogleProfile> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri(), grant_type: 'authorization_code', code_verifier: st.verifier }),
  });
  const tok = await r.json().catch(() => ({})) as { id_token?: string; error?: string };
  if (!r.ok || !tok.id_token) { console.error('[google] token', r.status, tok.error); throw new Error('google'); }
  const c = JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64url').toString()) as Record<string, unknown>;
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(String(c.iss))) throw new Error('google');
  if (c.aud !== process.env.GOOGLE_CLIENT_ID || Number(c.exp) * 1000 < Date.now() - 60e3 || c.nonce !== st.nonce) throw new Error('google');
  if (c.email_verified !== true && c.email_verified !== 'true') throw new Error('google_unverified');
  const email = String(c.email ?? '').trim().toLowerCase();
  if (!email || !c.sub) throw new Error('google');
  return { sub: String(c.sub), email, name: String(c.name || c.given_name || email.split('@')[0]).slice(0, 80), picture: typeof c.picture === 'string' ? c.picture : undefined };
}
/** Solo rutas internas como destino después de entrar. */
export const safeNext = (n?: string | null) => (n && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') ? n.slice(0, 300) : '');
