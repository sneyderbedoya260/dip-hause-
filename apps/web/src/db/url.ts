/** Quita el parámetro pgbouncer=true (lo entiende Prisma, no Postgres) sin romper el resto de la URL. */
export const cleanUrl = (u: string) => u.replace(/([?&])pgbouncer=true(&|$)/, (_, a, b) => (b ? a : '')).replace(/[?&]$/, '');
