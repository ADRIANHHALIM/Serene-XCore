import React, { useEffect, useState } from 'react';
import { QrCode } from 'lucide-react';
import AppIcon from '../../../components/AppIcon';
import qrcode from './vendor/qrcode.mjs';

const MOBILE_PATH = '/scan/mobile';

function usePreview(file) {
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

export function MobileScanPage() {
  const [file, setFile] = useState(null);
  const preview = usePreview(file);

  return (
    <main className="min-h-screen bg-background p-4 py-6 sm:p-6">
      <section className="mx-auto w-full max-w-lg rounded-2xl border border-primary bg-surface-elevated p-5 sm:p-6 text-primary shadow-theme-lg space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-accent/25 bg-accent/10 text-accent">
            <AppIcon name="Smartphone" size={20} />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-bold tracking-tight text-primary">Scan Lengkung Gigi</h1>
            <p className="text-xs text-secondary">3D Reconstruction with Smartphone</p>
          </div>
        </div>

        <p className="rounded-xl border border-primary bg-surface px-3.5 py-2.5 text-xs leading-relaxed text-secondary">
          Gunakan objek uji sintetis. Video hanya dipratinjau secara lokal di perangkat ini dan tidak diunggah ke server.
        </p>

        <label className="block space-y-2 text-sm font-medium text-primary">
          <span>Rekam atau pilih video</span>
          <input
            type="file"
            accept="video/*"
            capture="environment"
            className="block w-full min-h-[44px] rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary file:mr-3 file:rounded-lg file:border-0 file:bg-accent file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-accent-hover"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </label>

        {preview && (
          <div className="overflow-hidden rounded-xl border border-primary bg-black">
            <video className="w-full max-h-[60vh] object-contain" src={preview} controls playsInline />
          </div>
        )}
      </section>
    </main>
  );
}

export default function ScanPage() {
  const { hostname } = window.location;
  const mobilePort = import.meta.env.VITE_SCAN_MOBILE_PORT || 5187;
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  const [lanAddress, setLanAddress] = useState(import.meta.env.VITE_SCAN_LAN_HOST ?? '');
  const [copied, setCopied] = useState(false);

  const address = lanAddress.trim();
  const octets = address.split('.').map(Number);
  const isLanAddress = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(address)
    && octets.every((part) => part <= 255)
    && octets[0] !== 0 && octets[0] !== 127;
  const host = isLoopback ? (isLanAddress ? octets.join('.') : '') : hostname;
  const mobileUrl = host ? new URL(MOBILE_PATH, 'http://' + host + ':' + mobilePort).href : '';

  let qrImage = '';
  if (mobileUrl) {
    const code = qrcode(0, 'M');
    code.addData(mobileUrl);
    code.make();
    qrImage = code.createDataURL(6, 24);
  }

  const handleCopyUrl = async () => {
    if (!mobileUrl) return;
    try {
      await navigator.clipboard.writeText(mobileUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-8 space-y-6 md:space-y-8">
      {/* Header Banner — matches X-Core Series & portal pages */}
      <div className="bg-gradient-to-r from-slate-900 to-slate-800 rounded-2xl md:rounded-3xl p-5 md:p-8 text-white relative overflow-hidden shadow-2xl shrink-0">
        <div className="hidden sm:block absolute top-0 right-0 p-12 opacity-10">
          <QrCode size={180} aria-hidden="true" />
        </div>
        <div className="relative z-10 space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 md:p-3 bg-white/10 rounded-2xl backdrop-blur-md border border-white/20 shrink-0">
              <QrCode size={26} className="text-accent md:w-8 md:h-8" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-white">Scan</h1>
              <p className="text-xs sm:text-sm text-slate-300">
                3D Reconstruction with Smartphone
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 md:gap-4 pt-2 md:pt-4">
            <div className="inline-flex min-h-[42px] items-center gap-2 text-xs sm:text-sm text-slate-300 bg-white/5 px-3.5 py-2 rounded-lg border border-white/10">
              <AppIcon name="Wifi" size={15} className="text-emerald-400 shrink-0" />
              <span>Pairing via QR · Wi-Fi Lokal</span>
            </div>
            <div className="inline-flex min-h-[42px] items-center gap-2 text-xs sm:text-sm text-slate-300 bg-white/5 px-3.5 py-2 rounded-lg border border-white/10">
              <AppIcon name="ShieldCheck" size={15} className="text-accent shrink-0" />
              <span>Mode Uji: Pratinjau Video Lokal</span>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Instructions & LAN Host Input */}
        <section className="lg:col-span-7 rounded-2xl border border-primary bg-surface-elevated p-5 sm:p-6 space-y-5 shadow-theme-sm">
          <div>
            <h2 className="text-lg font-semibold text-primary">Scan dengan ponsel</h2>
            <p className="mt-1 text-sm text-secondary leading-relaxed">
              Hubungkan ponsel dan komputer ke jaringan Wi-Fi yang sama, lalu pindai kode QR menggunakan kamera ponsel untuk membuka halaman rekam &amp; pratinjau video.
            </p>
          </div>

          {isLoopback && (
            <div className="space-y-2">
              <label htmlFor="scan-lan-ip" className="block text-xs font-semibold uppercase tracking-wider text-secondary">
                Alamat IP komputer di Wi-Fi
              </label>
              <input
                id="scan-lan-ip"
                value={lanAddress}
                onChange={(event) => setLanAddress(event.target.value)}
                placeholder="192.168.1.10"
                autoComplete="off"
                className="w-full min-h-[44px] rounded-xl border border-primary bg-surface px-3.5 py-2.5 font-mono text-sm text-primary outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20"
              />
              {address.length > 0 && !isLanAddress && (
                <p role="alert" className="text-xs text-rose-500">
                  Masukkan alamat IPv4 jaringan lokal yang valid (bukan 127.0.0.1 atau 0.x.x.x).
                </p>
              )}
            </div>
          )}

          <ol className="space-y-2.5 border-t border-primary pt-4 text-xs text-secondary">
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/15 font-mono text-[11px] font-semibold text-accent">1</span>
              <span>Pastikan ponsel dan komputer berada di jaringan Wi-Fi yang sama.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/15 font-mono text-[11px] font-semibold text-accent">2</span>
              <span>Pindai kode QR di samping menggunakan kamera bawaan smartphone.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/15 font-mono text-[11px] font-semibold text-accent">3</span>
              <span>Rekam objek uji sintetis lalu tinjau hasil video langsung di perangkat ponsel.</span>
            </li>
          </ol>
        </section>

        {/* Right: QR Card */}
        <section className="lg:col-span-5 rounded-2xl border border-primary bg-surface-elevated p-5 sm:p-6 flex flex-col items-center justify-center text-center space-y-4 shadow-theme-sm">
          {mobileUrl ? (
            <>
              <div className="rounded-2xl border border-primary/15 bg-white p-3 shadow-sm">
                <img
                  src={qrImage}
                  alt="Kode QR untuk membuka halaman Scan di ponsel"
                  className="mx-auto h-56 w-56 object-contain"
                />
              </div>
              <div className="w-full space-y-2">
                <a
                  className="block break-all font-mono text-xs text-accent underline underline-offset-2"
                  href={mobileUrl}
                >
                  {mobileUrl}
                </a>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-primary bg-surface px-3.5 py-2 text-xs font-semibold text-primary transition hover:bg-surface-hover"
                >
                  <AppIcon name={copied ? 'Check' : 'Copy'} size={14} />
                  <span>{copied ? 'Tautan disalin' : 'Salin tautan'}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="py-10 space-y-3 text-secondary">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-primary bg-surface text-secondary">
                <QrCode size={26} aria-hidden="true" />
              </div>
              <div className="text-sm font-medium text-primary">Kode QR siap dibuat</div>
              <p className="max-w-xs text-xs leading-relaxed">
                Masukkan alamat IP Wi-Fi komputer Anda di sebelah kiri untuk menampilkan kode QR.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
