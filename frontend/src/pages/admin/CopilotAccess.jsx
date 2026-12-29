import React, { useEffect, useState } from 'react';
import { getAccessToken } from '../../utils/auth/tokenStorage';

const modes = { all: 'Semua akun aktif', selected: 'ID pengguna tertentu', off: 'Nonaktif' };

async function request(path, value) {
  const token = getAccessToken();
  if (!token) throw new Error('Silakan masuk kembali.');
  const response = await fetch('/copilot/' + path, {
    cache: 'no-store',
    signal: AbortSignal.timeout(25000),
    method: value ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(value && { 'Content-Type': 'application/json' }) },
    body: value ? JSON.stringify(value) : undefined,
  });
  if (response.status === 403) throw new Error('Akses ditolak untuk akun ini.');
  if (!response.ok) throw new Error('Periksa koneksi agen dan login Codex.');
  return response.json();
}

export default function CopilotAccess() {
  const [saved, setSaved] = useState(null);
  const [mode, setMode] = useState('');
  const [ids, setIds] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function run(action) {
    setNotice('');
    setBusy(true);
    try {
      if (action === 'test') {
        const { models } = await request('models');
        setNotice('Codex terhubung. ' + models.length + ' model tersedia.');
        return;
      }
      const list = mode === 'selected' ? [...new Set(ids.trim().split(/[\s,]+/))] : [];
      if (action === 'save' && (list.length > 1000 || list.some(id => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))))) {
        throw new Error('Masukkan ID numerik positif, maksimal 1.000 ID.');
      }
      const data = await request('access', action === 'save' ? { mode, ids: list.map(Number) } : undefined);
      setSaved(data);
      setMode(data.mode);
      setIds(data.ids.join(', '));
      if (action === 'save') setNotice('Pengaturan tersimpan.');
    } catch (err) {
      setNotice(err.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { run('load'); }, []);
  return (
    <section className="rounded-2xl border border-primary bg-surface-elevated p-5 space-y-3">
      <h2 className="text-base font-semibold text-primary">Akses AI Copilot · Codex lokal</h2>
      <p className="text-sm text-secondary">Status saat ini: {saved ? modes[saved.mode] : 'Belum terverifikasi'}</p>
      <p className="text-xs text-secondary">Semua pengguna memakai kuota Codex server. Gunakan hanya data riset terdeidentifikasi yang disetujui. Menonaktifkan akses akan menutup sesi terkait.</p>
      <div className="flex flex-wrap items-center gap-3">
        {saved && !saved.configured && <span className="text-sm text-secondary">Login Codex khusus layanan belum tersedia.</span>}
        {saved && <>
          <select aria-label="Akses Copilot" disabled={busy} value={mode} onChange={e => setMode(e.target.value)}
            className="rounded-lg bg-background text-primary border border-primary text-sm">
            {Object.entries(modes).map(([key, title]) => <option key={key} value={key} disabled={!saved.configured && key !== 'off'}>{title}</option>)}
          </select>
          {mode === 'selected' && <input aria-label="ID pengguna" placeholder="ID pengguna, misalnya 12, 45" disabled={busy}
            className="min-w-0 rounded-lg bg-background text-primary border border-primary text-sm" value={ids} onChange={e => setIds(e.target.value)} />}
          <button type="button" disabled={busy} className="rounded-xl bg-green-700 text-white px-4 py-2 text-sm disabled:opacity-60" onClick={() => run('save')}>Simpan akses</button>
        </>}
        <button type="button" disabled={busy} className="text-sm text-primary border border-primary rounded-xl px-4 py-2" onClick={() => run('load')}>Muat ulang akses</button>
        {saved?.configured && saved.mode !== 'off' && <button type="button" disabled={busy} className="text-sm text-accent" onClick={() => run('test')}>Tes koneksi</button>}
      </div>
      <p role="status" className="text-xs text-secondary">{busy ? 'Memproses…' : notice}</p>
    </section>
  );
}
