'use client';
import { useState } from 'react';
import { IMAGE_ACCEPT, kindOfFile, MEDIA_ACCEPT, VIDEO_ACCEPT } from '@dip/shared';
import { fmtSize, optimizeCatalogImage, pool, uploadFile } from '@/lib/upload-client';
import { M } from './api';

type Job = { key: string; name: string; size: number; p: number; err?: string };

/**
 * Fotos y videos del catálogo, de CUALQUIER formato. Sube varios a la vez, por partes, con progreso y reintentos.
 * Las fotos HEIC se convierten a JPEG y las muy grandes se optimizan (WebP) para que la tienda cargue rápido.
 */
export default function MediaPicker({ label, items, onChange, accept, multiple }: { label: string; items: M[]; onChange: (m: M[]) => void; accept: 'image' | 'video' | 'both'; multiple?: boolean }) {
  const [jobs, setJobs] = useState<Job[]>([]); const [err, setErr] = useState('');
  const busy = jobs.some(j => j.p < 1 && !j.err);
  const patch = (key: string, v: Partial<Job>) => setJobs(js => js.map(j => (j.key === key ? { ...j, ...v } : j)));

  async function pick(list: FileList | null) {
    if (!list?.length) return;
    setErr('');
    const files = Array.from(list).slice(0, multiple ? 30 : 1).filter(f => {
      const k = kindOfFile(f.name, f.type);
      if (!k) { setErr(`${f.name}: no es una foto ni un video`); return false; }
      if (accept !== 'both' && k !== accept) { setErr(`${f.name}: aquí va ${accept === 'image' ? 'una foto' : 'un video'}`); return false; }
      return true;
    });
    const batch = files.map(f => ({ key: crypto.randomUUID(), name: f.name, size: f.size, p: 0 }));
    setJobs(js => [...js.filter(j => !j.err && j.p < 1), ...batch]);
    let out = [...items];
    const res = await pool(files, 3, async (f, i) => {
      const key = batch[i].key;
      const ready = kindOfFile(f.name, f.type) === 'image' ? await optimizeCatalogImage(f) : f;
      if (ready !== f) patch(key, { name: `${f.name} → ${fmtSize(ready.size)}` });
      const r = await uploadFile(ready, 'catalog', { onProgress: p => patch(key, { p }) });
      return { url: r.url!, kind: r.kind } as M;
    });
    res.forEach((r, i) => {
      if (r.status === 'fulfilled') out = multiple ? [...out, r.value] : [r.value];
      else patch(batch[i].key, { err: (r.reason as Error).message || 'no se pudo subir' });
    });
    onChange(out);
    setJobs(js => js.filter(j => j.err));
  }
  return (
    <div className="f"><span style={{ fontWeight: 600, fontSize: 14 }}>{label}</span>
      <label className={`drop${busy ? ' loading' : ''}`}>{busy ? 'Subiendo…' : `Subir ${accept === 'image' ? 'foto' : accept === 'video' ? 'video' : 'fotos o videos'}`}
        <input className="vh" type="file" multiple={multiple} disabled={busy} accept={accept === 'image' ? IMAGE_ACCEPT : accept === 'video' ? VIDEO_ACCEPT : MEDIA_ACCEPT} onChange={e => { pick(e.target.files); e.target.value = ''; }} /></label>
      {jobs.length > 0 && <div className="upl" aria-live="polite">{jobs.map(j => (
        <div key={j.key} className={`upl-i${j.err ? ' err' : ''}`}><span className="nm">{j.name}</span><span className="note">{j.err ?? `${Math.round(j.p * 100)} % · ${fmtSize(j.size)}`}</span><span className="bar"><i style={{ width: `${j.err ? 100 : Math.round(j.p * 100)}%` }} /></span></div>))}</div>}
      {err && <p className="err" role="alert">{err}</p>}
      {items.length > 0 && <div className="mgrid">{items.map((m, i) => (
        <div className="mi" key={m.url + i}>{m.kind === 'video' ? <video src={m.url} muted playsInline preload="metadata" /> : <img src={m.url} alt="" loading="lazy" />}
          {m.kind === 'video' && <span className="vb">video</span>}
          <button type="button" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Quitar archivo">✕</button></div>))}</div>}
    </div>
  );
}
