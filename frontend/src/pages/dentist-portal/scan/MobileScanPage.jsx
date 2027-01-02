import React, { useEffect, useRef, useState } from 'react';

import { getAccessToken } from '../../../utils/auth/tokenStorage';

const MAX_VIDEO_BYTES = 96 * 1024 * 1024;
const panelClass = 'mx-auto w-full max-w-lg rounded-2xl border border-primary bg-surface p-6 text-primary';

function useObjectUrl(file) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!file) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return preview;
}

export default function MobileScanPage() {
  const [file, setFile] = useState(null);
  const [cloud, setCloud] = useState(null);
  const [error, setError] = useState('');
  const [processing, setProcessing] = useState(false);
  const upload = useRef(null);
  const preview = useObjectUrl(file);
  const download = useObjectUrl(cloud);

  useEffect(() => () => upload.current?.abort(), []);

  async function processVideo(event) {
    event.preventDefault();
    if (!file || upload.current) return;
    const token = getAccessToken();
    if (!token) {
      setError('Masuk kembali ke XCore untuk mengirim video.');
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setError('Ukuran video maksimal 96 MiB.');
      return;
    }

    const controller = new AbortController();
    upload.current = controller;
    setError('');
    setCloud(null);
    setProcessing(true);

    try {
      const response = await fetch('/scan-api/v1/reconstruct/video', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token },
        body: file,
        signal: controller.signal,
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.error || 'Service rekonstruksi lokal tidak dapat memproses video.');
      }
      if (response.headers.get('Content-Type') !== 'application/octet-stream') {
        throw new Error('Buka kembali halaman Scan menggunakan kode QR.');
      }
      setCloud(await response.blob());
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      if (!controller.signal.aborted) {
        upload.current = null;
        setProcessing(false);
      }
    }
  }

  return (
    <main className="min-h-screen bg-background p-4 py-8">
      <section className={panelClass}>
        <h1 className="text-2xl font-semibold">Scan lengkung gigi</h1>
        <p className="mt-2 text-sm text-secondary">
          Gunakan objek uji sintetis. Video diproses sementara di komputer lokal.
        </p>
        <form onSubmit={processVideo}>
          <label className="mt-5 block text-sm font-medium">
            Rekam atau pilih video
            <input
              type="file"
              accept="video/mp4,video/quicktime,video/webm"
              capture="environment"
              disabled={processing}
              className="mt-2 block w-full text-sm"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setCloud(null);
                setError('');
              }}
            />
          </label>
          {preview && <video className="mt-5 w-full rounded-lg" src={preview} controls playsInline />}
          <button
            type="submit"
            disabled={!file || processing}
            className="mt-5 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            Proses di komputer
          </button>
        </form>
        {processing && <p className="mt-3 text-sm text-secondary" role="status">Mengirim dan memproses video. Biarkan halaman ini terbuka.</p>}
        {error && <p className="mt-3 text-sm" role="alert">{error}</p>}
        {download && (
          <a className="mt-5 inline-block text-sm font-medium underline" href={download} download="scan-sparse.ply">
            Unduh point cloud 3D (.ply)
          </a>
        )}
      </section>
    </main>
  );
}
