import React, { useEffect, useState } from 'react';
import { http } from '../../utils/httpClient';

const endpoint = '/admin/storage/research-backup';
const messages = {
  loading: 'Memeriksa koneksi…',
  offline: 'Server belum terhubung. Periksa proses penyalinan dan otorisasi Google Drive di server.',
  ready: 'Siap menyalin paket yang sudah disetujui.',
  running: 'Memeriksa dan menyalin paket. Anda boleh meninggalkan halaman ini.',
  empty: 'Belum ada paket riset yang disetujui.',
  verified: 'Salinan terakhir berhasil diverifikasi di Google Drive.',
  failed: 'Salinan belum terverifikasi. Periksa persetujuan paket dan koneksi Drive.',
  error: 'Status tidak tersedia. Muat ulang halaman untuk memeriksa kembali.',
};

export default function ResearchBackup() {
  const [status, setStatus] = useState('loading');
  useEffect(() => {
    let active = true;
    async function poll() {
      try {
        const { data } = await http.get(endpoint);
        if (active) setStatus(data.status);
      } catch {
        if (active) setStatus('error');
      }
    }
    if (status === 'loading') poll();
    const timer = setInterval(poll, status === 'running' ? 3000 : 30000);
    return () => { active = false; clearInterval(timer); };
  }, [status]);

  async function copy() {
    setStatus('running');
    try {
      await http.post(endpoint, {});
    } catch {
      setStatus('error');
    }
  }

  return (
    <section className="mt-5 rounded-2xl border border-border p-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="space-y-1">
        <h2 className="font-semibold text-primary">Arsip riset · Google Drive</h2>
        <p className="text-sm text-secondary">Salin paket riset dari unggahan pengguna yang telah terdeidentifikasi dan disetujui ke SereneXcore-Backup. Data asli dan pemakaian kuota tetap sama.</p>
        <p role="status" className="text-xs text-secondary">{messages[status] || messages.error}</p>
      </div>
      <button type="button" onClick={copy} disabled={!['ready', 'verified', 'failed', 'empty'].includes(status)}
        className="shrink-0 rounded-xl bg-green-700 px-4 py-3 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-60">
        {status === 'running' ? 'Menyalin…' : 'Salin ke Google Drive'}
      </button>
    </section>
  );
}
