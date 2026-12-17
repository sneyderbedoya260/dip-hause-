'use client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { formatCop, formatDuration, kindOfFile, MEDIA_ACCEPT } from '@dip/shared';
import { fmtSize, pool, uploadFile } from '@/lib/upload-client';

type Extra = { id: string; name: string; description: string; priceCop: number; durationMin: number };
type Wash = { id: string; name: string; priceCop: number; durationMin: number; extras: Extra[] };
const label = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
type Ev = { id: string; kind: 'image' | 'video'; name: string; preview: string };
type Job = { key: string; name: string; size: number; p: number; err?: string };
const empty = { customerName: '', phone: '', email: '', vehicle: '', plate: '', address: '', refs: '', notes: '' };

export default function Agendar() {
  const { washId } = useParams<{ washId: string }>();
  const [wash, setWash] = useState<Wash | null>(null);
  const [days, setDays] = useState<Record<string, string[]>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [date, setDate] = useState(''); const [time, setTime] = useState('');
  const [f, setF] = useState(empty); const [method, setMethod] = useState<'mercadopago' | 'cash'>('mercadopago');
  const [accept, setAccept] = useState(false);
  const [dep, setDep] = useState<{ depositRequired: boolean; depositPercent: number }>({ depositRequired: false, depositPercent: 50 });
  const [ev, setEv] = useState<Ev[]>([]); const [jobs, setJobs] = useState<Job[]>([]);
  const [noPrev, setNoPrev] = useState<string[]>([]); // HEIC y otros formatos sin vista previa en este navegador
  const uploading = jobs.some(j => j.p < 1 && !j.err);
  const patch = (key: string, v: Partial<Job>) => setJobs(js => js.map(j => (j.key === key ? { ...j, ...v } : j)));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [done, setDone] = useState<string | null>(null);

  useEffect(() => { fetch('/api/v1/payments/config').then(r => r.json()).then(setDep).catch(() => {}); }, []);
  useEffect(() => {
    fetch(`/api/v1/washes/${washId}`).then(r => r.json()).then(setWash);
  }, [washId]);
  useEffect(() => {
    fetch(`/api/v1/availability?washId=${washId}&days=60&extraIds=${picked.join(',')}`).then(r => r.json()).then(d => { setDays(d.days ?? {}); setDate(''); setTime(''); });
  }, [washId, picked]);
  const chosen = wash?.extras.filter(x => picked.includes(x.id)) ?? [];
  const total = (wash?.priceCop ?? 0) + chosen.reduce((a, x) => a + x.priceCop, 0);
  const deposit = dep.depositRequired ? Math.min(total, Math.max(1000, Math.round(total * dep.depositPercent / 100 / 100) * 100)) : 0;
  const minutes = (wash?.durationMin ?? 0) + chosen.reduce((a, x) => a + x.durationMin, 0);
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  /** Sube las evidencias de 3 en 3, por partes y con reintentos (videos grandes desde el celular). Se conservan los originales. */
  async function addEvidence(list: FileList | null) {
    if (!list?.length) return;
    setErr('');
    const room = 10 - ev.length - jobs.filter(j => !j.err && j.p < 1).length;
    const files = Array.from(list).filter(f => { if (kindOfFile(f.name, f.type)) return true; setErr(`${f.name}: no es una foto ni un video`); return false; });
    if (files.length > room) setErr('Máximo 10 archivos.');
    const take = files.slice(0, Math.max(0, room));
    const batch = take.map(f => ({ key: crypto.randomUUID(), name: f.name, size: f.size, p: 0 }));
    setJobs(js => [...js.filter(j => !j.err), ...batch]);
    await pool(take, 3, async (file, i) => {
      const key = batch[i].key;
      try {
        const d = await uploadFile(file, 'evidence', { onProgress: p => patch(key, { p }) });
        setEv(prev => [...prev, { id: d.id!, kind: d.kind, name: file.name, preview: URL.createObjectURL(file) }]);
        setJobs(js => js.filter(j => j.key !== key));
      } catch (e) { patch(key, { err: (e as Error).message || 'no se pudo subir' }); }
    });
  }
  async function submit() {
    setErr('');
    if (!accept) return setErr('Debes aceptar la política de privacidad.');
    if (ev.length === 0) return setErr('Debes adjuntar al menos una foto o video del estado del vehículo para agendar.');
    if (!date || !time) return setErr('Elige un día y una hora disponibles.');
    setBusy(true);
    try {
      const r = await fetch('/api/v1/appointments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ washId, date, time, paymentMethod: method, extraIds: picked, evidenceIds: ev.map(x => x.id), acceptPrivacy: true, ...f }) });
      const a = await r.json();
      if (!r.ok) throw new Error(a.error);
      if (a.paymentMethod === 'mercadopago') {
        const p = await fetch('/api/v1/payments/preference', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appointmentId: a.id }) });
        const pj = await p.json();
        if (p.ok && pj.init_point) { window.location.href = pj.init_point; return; }
        if (dep.depositRequired) throw new Error(pj.error || 'No se pudo abrir el pago. Intenta de nuevo.');
      }
      setDone(a.code);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  if (done) return <main className="center"><div><h2 className="sec" style={{ margin: 0 }}>¡Solicitud enviada!</h2><p className="sub" style={{ margin: '10px 0' }}>Código <b>{done}</b>. El administrador confirmará tu cita y te avisaremos.</p><a className="btn" href="/">Volver al inicio</a></div></main>;
  if (!wash) return <main className="wrap" style={{ paddingTop: 32 }} aria-busy="true"><div className="skel" style={{ height: 80 }} /><div className="skel" style={{ height: 320, marginTop: 16 }} /></main>;

  return (
    <main className="wrap" style={{ maxWidth: 560, paddingBottom: 40 }}>
      <h2 className="sec">{wash.name}</h2>
      <p className="sub">{formatCop(total)} · {formatDuration(minutes)} · a domicilio</p>
      {wash.extras.length > 0 && <><b>Servicios adicionales (opcional)</b><div style={{ margin: '8px 0 16px' }}>{wash.extras.map(x => (
        <button key={x.id} className="pill" role="checkbox" aria-checked={picked.includes(x.id)} aria-pressed={picked.includes(x.id)} onClick={() => toggle(x.id)} style={{ display: 'flex', width: '100%', justifyContent: 'space-between', textAlign: 'left', marginBottom: 8, gap: 12 }}>
          <span>{x.name}<br /><small style={{ fontWeight: 400, opacity: .8 }}>{x.description ? x.description + ' · ' : ''}+{formatDuration(x.durationMin)}</small></span><span>+{formatCop(x.priceCop)}</span></button>))}</div></>}
      <b>Elige el día</b>
      <div className="chips" role="group" aria-label="Días disponibles">
        {Object.keys(days).length === 0 && <span className="note">Sin días disponibles por ahora.</span>}
        {Object.keys(days).map(d => <button key={d} className="pill" aria-pressed={date === d} onClick={() => { setDate(d); setTime(''); }}>{label(d)}</button>)}
      </div>
      {date && <><b>Horarios disponibles</b><div className="slots" style={{ marginTop: 8 }}>{days[date].map(t => <button key={t} className="pill" aria-pressed={time === t} onClick={() => setTime(t)}>{t}</button>)}</div></>}
      {([['customerName', 'Nombre completo'], ['phone', 'Teléfono'], ['email', 'Correo electrónico'], ['vehicle', 'Vehículo (marca y modelo)'], ['plate', 'Placa'], ['address', 'Dirección del servicio'], ['refs', 'Barrio o referencias (opcional)']] as const).map(([k, l]) =>
        <label className="f" key={k}>{l}<input value={f[k]} onChange={set(k)} type={k === 'email' ? 'email' : k === 'phone' ? 'tel' : 'text'} /></label>)}
      <div className="f"><span style={{ fontWeight: 600, fontSize: 14 }}>Evidencias del estado del vehículo <b style={{ color: 'var(--red)' }} aria-label="obligatorio">*</b></span>
        <p className="note" style={{ margin: '2px 0 0' }}>Presente aquí las evidencias del estado de su vehículo (fotos y/o videos). Es obligatorio para poder agendar.</p>
        <label className={`drop${uploading ? ' loading' : ''}`}>{uploading ? 'Subiendo… puedes seguir llenando el formulario' : 'Subir fotos o videos'}<input className="vh" type="file" multiple accept={MEDIA_ACCEPT} onChange={e => { addEvidence(e.target.files); e.target.value = ''; }} /></label>
        {jobs.length > 0 && <div className="upl" aria-live="polite">{jobs.map(j => (
          <div key={j.key} className={`upl-i${j.err ? ' err' : ''}`}><span className="nm">{j.name}</span><span className="note">{j.err ?? `${Math.round(j.p * 100)} % · ${fmtSize(j.size)}`}</span><span className="bar"><i style={{ width: `${j.err ? 100 : Math.round(j.p * 100)}%` }} /></span></div>))}</div>}
        {ev.length > 0 && <><div className="mgrid">{ev.map(x => (
          <div className="mi" key={x.id}>{x.kind === 'video' ? <video src={x.preview} muted playsInline preload="metadata" /> : noPrev.includes(x.id) ? <span className="ph">{x.name}</span> : <img src={x.preview} alt={x.name} onError={() => setNoPrev(p => [...p, x.id])} />}
            {x.kind === 'video' && <span className="vb">video</span>}
            <button type="button" onClick={() => setEv(ev.filter(y => y.id !== x.id))} aria-label={`Quitar ${x.name}`}>✕</button></div>))}</div>
          <p className="note">{ev.length} archivo(s) adjunto(s)</p></>}</div>
      <label className="f">Notas (opcional)<textarea rows={2} value={f.notes} onChange={set('notes')} /></label>
      {dep.depositRequired
        ? <div className="f"><span style={{ fontWeight: 600, fontSize: 14 }}>Pago</span><p className="note" style={{ margin: '2px 0 0' }}>Para reservar pagas un anticipo del {dep.depositPercent} % ({formatCop(deposit)}) con Mercado Pago. El saldo ({formatCop(total - deposit)}) lo pagas el día del servicio.</p></div>
        : <label className="f">Método de pago
          <select value={method} onChange={e => setMethod(e.target.value as 'mercadopago' | 'cash')}>
            <option value="mercadopago">Pagar en línea con Mercado Pago</option><option value="cash">Pagar al finalizar el servicio</option>
          </select></label>}
      <label className="f" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontWeight: 400 }}><input type="checkbox" checked={accept} onChange={e => setAccept(e.target.checked)} style={{ width: 20, minHeight: 20, marginTop: 3 }} /><span>He leído y acepto la <a href="/privacidad" target="_blank" rel="noopener" style={{ color: 'var(--blue)' }}>política de privacidad</a> y los <a href="/terminos" target="_blank" rel="noopener" style={{ color: 'var(--blue)' }}>términos</a>, incluido el uso de las evidencias del vehículo.</span></label>
      {err && <p className="err" role="alert">{err}</p>}
      <p className="note">{dep.depositRequired ? 'Tu reserva queda registrada cuando se acredita el anticipo. El administrador la confirmará después.' : 'El administrador debe confirmar tu cita. Tu horario queda reservado mientras tanto.'}</p>
      <button className={`btn${busy ? ' loading' : ''}`} disabled={uploading} style={{ width: '100%', marginTop: 12 }} onClick={submit}>{dep.depositRequired ? `Pagar anticipo ${formatCop(deposit)}` : method === 'mercadopago' ? `Pagar ${formatCop(total)}` : 'Enviar solicitud'}</button>
    </main>
  );
}
