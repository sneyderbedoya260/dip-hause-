'use client';
import { FormEvent, useEffect, useState } from 'react';

type Mode = 'login' | 'register' | 'forgot' | 'reset';
const safeNext = (n?: string) => (n && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') ? n : '');
const TITLES: Record<Mode, string> = { login: 'Iniciar sesión', register: 'Crear cuenta', forgot: 'Recuperar contraseña', reset: 'Nueva contraseña' };
const GOOGLE_ERR: Record<string, string> = {
  google: 'No se pudo entrar con Google. Intenta de nuevo.', google_cancelled: 'Cancelaste el ingreso con Google.', google_state: 'La sesión con Google venció. Intenta de nuevo.', google_state_firma: 'La sesión con Google venció (código A). Intenta de nuevo.', google_state_sincookie: 'La sesión con Google venció (código B: el navegador no devolvió la cookie). Intenta de nuevo.', google_state_distinto: 'La sesión con Google venció (código C). Intenta de nuevo.', google_state_sincodigo: 'La sesión con Google venció (código D: Google no envió el código). Intenta de nuevo.',
  google_unverified: 'Tu correo de Google no está verificado.', google_inactive: 'Esta cuenta está desactivada.', google_off: 'El ingreso con Google no está configurado.',
  google_limit: 'Demasiados intentos. Espera unos minutos.', google_staff: 'Ese correo pertenece al personal: entra por el acceso del personal.', google_nostaff: 'No hay una cuenta del personal con ese correo de Google.',
};
const GoogleLogo = () => <svg width='18' height='18' viewBox='0 0 48 48' aria-hidden='true'><path fill='#FFC107' d='M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z'/><path fill='#FF3D00' d='m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z'/><path fill='#4CAF50' d='M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z'/><path fill='#1976D2' d='M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z'/></svg>;

export default function AuthForm({ mode, audience, token, next, google, error, mfaCookie }: { mode: Mode; audience: 'customer' | 'staff'; token?: string; next?: string; google?: boolean; error?: string; mfaCookie?: boolean }) {
  const staff = audience === 'staff';
  const [inApp, setInApp] = useState(false); // la app Android de admin no usa Google (Google bloquea el login en WebView)
  useEffect(() => { setInApp(/DipHouseAdmin\//.test(navigator.userAgent)); }, []);
  const base = staff ? '/admin' : '';
  const [f, setF] = useState({ name: '', phone: '', email: '', password: '', confirm: '', code: '' });
  const [accept, setAccept] = useState(false); const [mfa, setMfa] = useState<string | null>(mfaCookie ? '' : null); // '' = el token viene en una cookie (Google)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(error ? GOOGLE_ERR[error] ?? GOOGLE_ERR.google : ''); const [msg, setMsg] = useState('');
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const call = async (url: string, body: unknown) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error ?? 'No se pudo completar la solicitud.'); return d; };

  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(''); setMsg('');
    setBusy(true);
    try {
      if (mfa !== null) { await call('/api/v1/auth/staff/mfa', { mfaToken: mfa || undefined, code: f.code }); window.location.href = '/admin'; return; }
      if ((mode === 'register' || mode === 'reset') && f.password !== f.confirm) throw new Error('Las contraseñas no coinciden.');
      if (mode === 'register' && !accept) throw new Error('Debes aceptar la política de privacidad.');
      const url = { login: `/api/v1/auth/${staff ? 'staff' : 'customer'}/login`, register: '/api/v1/auth/register', forgot: '/api/v1/auth/forgot', reset: '/api/v1/auth/reset' }[mode];
      const body = { login: { email: f.email, password: f.password }, register: { name: f.name, phone: f.phone, email: f.email, password: f.password, acceptPrivacy: true }, forgot: { email: f.email, audience }, reset: { token, password: f.password } }[mode];
      const d = await call(url, body);
      if (mode === 'login' && d.mfa) { setMfa(d.mfaToken); return; }
      if (mode === 'login' || mode === 'register') { window.location.href = staff ? '/admin' : safeNext(next) || '/mi-cuenta'; return; }
      setMsg(mode === 'forgot' ? d.message + (d.message ? ' Si no llega, revisa tu carpeta de spam.' : '') : 'Contraseña actualizada. Ya puedes iniciar sesión.');
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  const pw = (label: string, k: 'password' | 'confirm', auto: string) => <label className="f">{label}<input type="password" required autoComplete={auto} minLength={staff ? 12 : 10} value={f[k]} onChange={set(k)} /></label>;

  return (
    <form className="auth card" onSubmit={submit}>
      <div className="card-b">
        {staff && <span className="chip" style={{ alignSelf: 'flex-start', color: 'var(--red)' }}>Acceso del personal</span>}
        <h1 style={{ fontSize: 28 }}>{mfa !== null ? 'Verificación en dos pasos' : TITLES[mode]}</h1>
        {mfa !== null ? <>
          <p className="note">Escribe el código de 6 dígitos de tu app autenticadora, o un código de respaldo.</p>
          <label className="f">Código<input required inputMode="numeric" autoComplete="one-time-code" autoFocus value={f.code} onChange={set('code')} /></label>
        </> : <>
          {mode === 'register' && <><label className="f">Nombre completo<input required autoComplete="name" value={f.name} onChange={set('name')} /></label>
            <label className="f">Teléfono<input required type="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} /></label></>}
          {mode !== 'reset' && <label className="f">Correo electrónico<input required type="email" autoComplete="email" value={f.email} onChange={set('email')} /></label>}
          {mode === 'login' && pw('Contraseña', 'password', 'current-password')}
          {(mode === 'register' || mode === 'reset') && <>{pw('Contraseña nueva', 'password', 'new-password')}{pw('Repite la contraseña', 'confirm', 'new-password')}<p className="note">Mínimo {staff ? 12 : 10} caracteres. Evita claves comunes o tu correo.</p></>}
          {mode === 'register' && <label className="f" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontWeight: 400 }}><input type="checkbox" checked={accept} onChange={e => setAccept(e.target.checked)} style={{ width: 20, minHeight: 20, marginTop: 3 }} /><span>He leído y acepto la <a href="/privacidad" target="_blank" rel="noopener" style={{ color: 'var(--blue)' }}>política de privacidad</a>.</span></label>}
          {mode === 'forgot' && <p className="note">Te enviaremos un enlace para crear una contraseña nueva. Vence en 30 minutos. Si no lo ves en un par de minutos, revisa la carpeta de spam o correo no deseado.</p>}
        </>}
        {err && <p className="err" role="alert">{err}</p>}
        {msg && <p role="status" style={{ color: '#4ADE9A', fontWeight: 600 }}>{msg}</p>}
        <button className={`btn${busy ? ' loading' : ''}`} type="submit" style={{ marginTop: 14 }}>{mfa !== null ? 'Verificar' : TITLES[mode]}</button>
        {google && !inApp && mfa === null && (mode === 'login' || mode === 'register') && <>
          <div className="or"><span>o</span></div>
          <a className="btn gbtn" href={`/api/v1/auth/google?aud=${audience}${safeNext(next) ? `&next=${encodeURIComponent(safeNext(next))}` : ''}`} onClick={e => e.currentTarget.classList.add('loading')}><GoogleLogo /> Continuar con Google</a>
          {!staff && <p className="note" style={{ textAlign: 'center', margin: 0 }}>Al continuar con Google aceptas la <a href="/privacidad" target="_blank" rel="noopener" style={{ color: 'var(--blue)' }}>política de privacidad</a>.</p>}
        </>}
        {mfa === null && <div className="links">
          {mode === 'login' && <><a href={`${base}/${staff ? 'olvide' : 'olvide-contrasena'}`}>¿Olvidaste tu contraseña?</a>{!staff && <a href="/registro">Crear cuenta</a>}</>}
          {mode !== 'login' && <a href={`${base}/ingresar`}>Volver a iniciar sesión</a>}
        </div>}
      </div>
    </form>
  );
}
