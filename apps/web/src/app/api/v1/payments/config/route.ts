import { ok, handle } from '@/lib/http';
import { depositPercent, onlineDepositRequired } from '@/lib/payments';

export const dynamic = 'force-dynamic';
/** Público: ¿se exige anticipo en línea y de cuánto? (lo usa la página de agendar). */
export const GET = () => handle(async () => ok({ depositRequired: onlineDepositRequired(), depositPercent: depositPercent() }));
