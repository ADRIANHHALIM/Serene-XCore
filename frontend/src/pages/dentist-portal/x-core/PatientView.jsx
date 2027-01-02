import React, { useEffect, useMemo, useReducer, useState } from 'react';
import AppIcon from '../../../components/AppIcon';
import Stage from './workspace/components/Stage';
import useStudyImages from './workspace/useStudyImages';
import useSourceVolume, { sourceKey } from './workspace/volume/useSourceVolume';
import { buildWindowLut, buildWindowPresets } from './workspace/volume/windowing.mjs';
import { createWorkspaceState, workspaceReducer } from './workspace/state/workspaceState.mjs';
import { fromRecord } from './workspace/state/measurements.mjs';
import { fromPictureRecord } from './workspace/state/pictureRecords.mjs';
import { nameOf, valueOf } from './workspace/describe.mjs';
import './workspace/palette.css';
import './workspace/workspace.css';
import './patient.css';

const ignore = () => {};
const message = text => <div className="ws patient-view"><p role="status" className="patient-message">{text}</p></div>;

export default function PatientView({ token }) {
  const [pin, setPin] = useState('');
  const [session, setSession] = useState('');
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState('');
  async function open(event) {
    event.preventDefault();
    if (busy || pin.length !== 6) return;
    setBusy(true);
    setWarning('');
    try {
      const response = await fetch('/api/v1/x-core/share/unlock', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        body: JSON.stringify({ token, pin }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.session) setWarning(payload.error || 'Tautan tidak berlaku.');
      else setSession(payload.session);
    } catch {
      setWarning('Tidak dapat menghubungi server. Coba lagi.');
    } finally {
      setPin('');
      setBusy(false);
    }
  }
  if (session) return <Unlocked token={session} />;
  return <div className="ws patient-view">
    <form className="patient-message patient-pin" onSubmit={open}>
      <strong>Serene X-Core</strong>
      <label htmlFor="patient-pin">Masukkan PIN 6 digit dari dokter</label>
      <input id="patient-pin" autoComplete="one-time-code" inputMode="numeric" type="password" maxLength={6} value={pin}
        onChange={event => setPin(event.target.value.replace(/[^0-9]/g, ''))} />
      {warning && <p role="alert">{warning}</p>}
      <button disabled={busy || pin.length !== 6}>{busy ? 'Memeriksa…' : 'Buka pemeriksaan'}</button>
    </form>
  </div>;
}

function Unlocked({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let controller;
    let timer;
    let expiry;
    let previous;
    let expiresAt;
    function pause() {
      controller?.abort();
      clearTimeout(timer);
      clearTimeout(expiry);
      previous = null;
      setData(null);
    }
    async function refresh() {
      if (document.hidden) return;
      controller = new AbortController();
      const { signal } = controller;
      const deadline = setTimeout(() => {
        if (signal.aborted) return;
        pause();
        setError('Koneksi terputus. Muat ulang untuk memeriksa akses.');
      }, 15000);
      try {
        const response = await fetch('/api/v1/x-core/share/' + encodeURIComponent(token), {
          cache: 'no-store', credentials: 'omit', signal, referrerPolicy: 'no-referrer',
        });
        if (!response.ok) throw new Error();
        const raw = await response.text();
        if (signal.aborted) return;
        if (previous !== raw) {
          const payload = JSON.parse(raw);
          const remaining = Date.parse(payload.expiresAt) - Date.now();
          if (!payload.patient || !Array.isArray(payload.records) || !(remaining > 0)) throw new Error();
          expiresAt = Date.parse(payload.expiresAt);
          previous = raw;
          setError('');
          setData(payload);
        }
        const delay = expiresAt - Date.now();
        clearTimeout(expiry);
        if (delay <= 2147483647) {
          expiry = setTimeout(() => {
            pause();
            setError('Sesi berakhir. Muat ulang untuk memasukkan PIN kembali.');
          }, Math.max(0, delay));
        }
        timer = setTimeout(refresh, 20000);
      } catch {
        if (signal.aborted) return;
        pause();
        setError('Akses tidak tersedia. Periksa koneksi atau minta tautan baru kepada dokter.');
      } finally {
        clearTimeout(deadline);
      }
    }
    function resume() {
      pause();
      if (!document.hidden) refresh();
    }
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', resume);
    refresh();
    return () => {
      controller?.abort();
      clearTimeout(timer);
      clearTimeout(expiry);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', resume);
    };
  }, [token]);
  if (error) return message(error);
  return data ? <Exam study={{ ...data.study, shareToken: token }} records={data.records} expires={data.expiresAt} /> : message('Membuka pemeriksaan…');
}

function Exam({ study, records, expires }) {
  const images = useStudyImages(study);
  const [choice, choose] = useState('');
  const image = images?.find(item => item.key === choice) || images?.[0];
  const { volume, key, error, retry } = useSourceVolume(study, image);
  if (!images) return message('Memuat daftar citra…');
  if (!image) return message('Citra tidak tersedia.');
  if (error) return message(<>Citra gagal dimuat. <button className="ws-btn" onClick={retry}>Coba lagi</button></>);
  if (!volume || key !== sourceKey(study, image)) return message('Memuat citra…');
  return <Reader key={image.key} {...{ volume, image, images, choose, records, expires }} />;
}

function Reader({ volume, image, images, choose, records, expires }) {
  const [state, dispatch] = useReducer(workspaceReducer, null, () => createWorkspaceState({
    volume, presets: buildWindowPresets(volume), initialSliceIndex: image.initialSliceIndex,
  }));
  const lut = useMemo(() => buildWindowLut(volume, state.window), [volume, state.window]);
  const [show, setShow] = useState(true);
  const items = useMemo(() => records.filter(record => {
    if (record.series_uid !== image.seriesUid) return false;
    if (!image.instance) return true;
    return record.source_instance_key ? record.source_instance_key === image.instance.source_instance_key
      : record.image_index != null && record.image_index === image.instance.image_index;
  }).map(record => {
    const object = (volume.flat && fromPictureRecord(record, volume)) || fromRecord(record, volume);
    return { record, object: object && { ...object, locked: true } };
  }), [image, records, volume]);
  useEffect(() => {
    dispatch({ type: 'hydrate', kinds: Array.from(new Set(state.objects.map(o => o.kind))), objects: items.map(item => item.object).filter(Boolean) });
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="ws patient-view">
    <header className="patient-head">
      <strong>Serene X-Core</strong>
      <span><AppIcon name="Lock" size={14} /> Hanya lihat</span>
      {images.length > 1 && <select aria-label="Pilih citra" value={image.key} onChange={e => choose(e.target.value)}>
        {images.map((entry, i) => <option key={entry.key} value={entry.key}>{entry.flat ? 'Gambar' : 'CBCT'} {i + 1}</option>)}
      </select>}
      {!volume.flat && ['mpr', 'volume'].map(layout => <button key={layout} aria-pressed={state.layout === layout} onClick={() => dispatch({ type: 'layout', layout })}>{layout === 'mpr' ? 'Irisan' : '3D'}</button>)}
      <button aria-label="Atur ulang tampilan" onClick={() => dispatch({ type: 'resetViews' })}><AppIcon name="RotateCcw" size={17} /></button>
    </header>
    <div className="ws-center">
      <Stage state={show ? state : { ...state, hiddenIds: state.objects.map(o => o.id), bare: true }} dispatch={dispatch} lut={lut} readOnly review run={ignore} onMenu={ignore} />
    </div>
    <aside className="patient-notes">
      <div><strong>Catatan dokter</strong><button aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'Sembunyikan' : 'Tampilkan'} penanda</button></div>
      <section>
        {!items.length && <p>Belum ada penanda untuk citra ini.</p>}
        {items.map(({ record, object }) => <button key={record.id} disabled={!object} aria-pressed={Boolean(object && state.selectedId === object.id)}
          onClick={() => { setShow(true); dispatch({ type: 'focus', id: object.id }); }}>
          <strong>{object ? nameOf(object, state.objects) : record.type}</strong>
          <span>{object ? valueOf(object, volume) : record.metadata?.summary}</span>
          {record.label && !object?.label && <p>{record.label}</p>}
        </button>)}
      </section>
      <small>Sesi hingga {new Date(expires).toLocaleString('id-ID')}</small>
    </aside>
  </div>;
}
