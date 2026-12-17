'use client';
import { useState } from 'react';

export default function RetryPay({ appointmentId }: { appointmentId: string }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  async function go() {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/v1/payments/preference', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appointmentId }) });
      const d = await r.json();
      if (!r.ok || !d.init_point) throw new Error(d.error || 'No se pudo abrir el pago');
      window.location.href = d.init_point;
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return <><button className={`btn${busy ? ' loading' : ''}`} onClick={go} disabled={busy}>Intentar pagar de nuevo</button>{err && <p className="err" role="alert">{err}</p>}</>;
}
