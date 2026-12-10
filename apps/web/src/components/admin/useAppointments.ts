'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, Appt, Staff } from './api';

/** Citas del panel: se piden ya filtradas al servidor (estado o rango de fechas), nunca la base completa. */
export function useAppointments(admin: boolean, query: string) {
  const [appts, setAppts] = useState<Appt[] | null>(null); const [team, setTeam] = useState<Staff[]>([]); const [err, setErr] = useState('');
  const [more, setMore] = useState(false); const [counts, setCounts] = useState<Record<string, number>>({});
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/v1/appointments?${query}`); const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? 'Ocurrió un error');
      setAppts(d); setMore(r.headers.get('X-Has-More') === 'true');
      if (admin) setCounts(await api('/api/v1/appointments?counts=1'));
    } catch (e) { setErr((e as Error).message); }
  }, [admin, query]);
  useEffect(() => { setAppts(null); load(); }, [load]);
  useEffect(() => { if (admin) api('/api/v1/staff').then((s: Staff[]) => setTeam(s.filter(x => x.role === 'employee' && x.active))).catch(() => {}); }, [admin]);
  const patch = async (id: string, b: object) => { try { setErr(''); await api(`/api/v1/appointments/${id}`, 'PATCH', b); await load(); } catch (e) { setErr((e as Error).message); } };
  return { appts, team, err, patch, more, counts };
}
