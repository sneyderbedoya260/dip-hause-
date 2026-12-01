import { NextResponse, type NextRequest } from 'next/server';

// Primera barrera (rápida): sin cookie de sesión ni se renderiza la página. La validez real se comprueba en el servidor.
const P = process.env.NODE_ENV === 'production' ? '__Host-' : '';
const OPEN = ['/admin/ingresar', '/admin/olvide', '/admin/restablecer'];
const UPLOADS = ['/api/v1/evidence', '/api/v1/uploads']; // reciben archivos grandes: quedan FUERA del proxy (Next lo guardaría en memoria) y los limita Caddy + su propio tope

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  // Defensa contra solicitudes gigantes: las rutas JSON aceptan máx. 1 MB (el límite real lo impone también el proxy Caddy)
  if (pathname.startsWith('/api/v1/') && !UPLOADS.includes(pathname) && Number(req.headers.get('content-length') ?? 0) > 1_048_576) return NextResponse.json({ error: 'La solicitud es demasiado grande' }, { status: 413 });
  const to = (path: string) => { const u = req.nextUrl.clone(); u.pathname = path; u.search = ''; return u; };
  if (pathname.startsWith('/admin') && !OPEN.some(p => pathname === p || pathname.startsWith(p + '/')) && !req.cookies.has(`${P}dh_s`)) return NextResponse.redirect(to('/admin/ingresar'));
  if (pathname.startsWith('/mi-cuenta') && !req.cookies.has(`${P}dh_c`)) return NextResponse.redirect(to('/ingresar'));
  return NextResponse.next();
}
export const config = { matcher: ['/admin/:path*', '/mi-cuenta/:path*', '/api/v1/((?!evidence|uploads).*)'] };
