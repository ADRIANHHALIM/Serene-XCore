import React, { useEffect, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';

export const SMARTPHONE_MAX_WIDTH_PX = 767;

export function useIsSmartphone() {
  const [isSmartphone, setIsSmartphone] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia(`(max-width: ${SMARTPHONE_MAX_WIDTH_PX}px)`).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const mq = window.matchMedia(`(max-width: ${SMARTPHONE_MAX_WIDTH_PX}px)`);
    const sync = (event) => setIsSmartphone(event.matches);
    setIsSmartphone(mq.matches);
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  return isSmartphone;
}

const CLINICAL_REASONS = [
  {
    icon: 'ScanEye',
    title: 'Akurasi Diagnostik & Resolusi Spasial',
    description:
      'Evaluasi struktur anatomi halus seperti kanal saraf alveolar inferior (IAN), korteks sinus, tulang alveolar, dan lesi periapikal membutuhkan layar berdimensi besar untuk mencegah kesalahan interpretasi klinis.',
  },
  {
    icon: 'Ruler',
    title: 'Presisi Pengukuran & Perencanaan Implan',
    description:
      'Kalibrasi skala milimeter, pengukuran jarak aman saraf (< 2,0 mm), serta penyesuaian angulasi implan 2D/3D berisiko meleset pada layar sentuh berukuran kecil.',
  },
  {
    icon: 'Layers',
    title: 'Stabilitas Render Volumetrik CBCT 3D & MPR',
    description:
      'Rekonstruksi irisan multiplanar (MPR) dan volume DICOM 3D memerlukan bidang pandang lebar serta stabilitas grafis desktop atau tablet agar citra klinis tampil utuh tanpa distorsi.',
  },
];

export default function WorkstationMobileNotice({
  studyLabel = '',
  modeLabel = 'Workstation Radiografi 2D & CBCT 3D',
  backLabel = 'Kembali ke Galeri Studi',
  onBack = null,
  variant = 'portal',
}) {
  const [copied, setCopied] = useState(false);

  const handleCopyLink = async () => {
    if (typeof window === 'undefined') return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2600);
    } catch {
      setCopied(false);
    }
  };

  const isDarkSurface = variant === 'shared';

  return (
    <div
      className={`flex min-h-[70vh] w-full items-center justify-center px-4 py-8 ${
        isDarkSurface ? 'min-h-screen bg-slate-950 text-slate-100' : ''
      }`}
    >
      <section
        role="region"
        aria-labelledby="workstation-mobile-notice-title"
        className={`w-full max-w-lg rounded-3xl border p-6 space-y-5 shadow-theme-lg ${
          isDarkSurface
            ? 'border-slate-800 bg-slate-900 text-slate-100'
            : 'border-border/40 bg-surface text-primary'
        }`}
      >
        <div className="flex items-start gap-3.5">
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border ${
              isDarkSurface
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                : 'border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/25 text-orange-600 dark:text-orange-400'
            }`}
          >
            <AppIcon name="Monitor" size={24} />
          </div>
          <div className="min-w-0 space-y-1">
            <div
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                isDarkSurface
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'bg-orange-100 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300'
              }`}
            >
              <AppIcon name="ShieldAlert" size={12} />
              <span>Standar Tampilan Klinis</span>
            </div>
            <h1
              id="workstation-mobile-notice-title"
              className={`text-xl font-bold leading-snug ${
                isDarkSurface ? 'text-white' : 'text-primary'
              }`}
            >
              Workstation Tidak Tersedia di Smartphone
            </h1>
            <p className={`text-xs leading-relaxed ${isDarkSurface ? 'text-slate-300' : 'text-secondary'}`}>
              Untuk menjaga keselamatan pasien dan standar akurasi radiografi klinis,{' '}
              <strong className={isDarkSurface ? 'text-white' : 'text-primary'}>{modeLabel}</strong>{' '}
              hanya dapat dibuka melalui laptop, komputer desktop, atau tablet (lebar layar minimal 768 px).
            </p>
          </div>
        </div>

        {studyLabel && (
          <div
            className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
              isDarkSurface
                ? 'border-slate-800 bg-slate-950/70 text-slate-300'
                : 'border-border/40 bg-surface-elevated text-secondary'
            }`}
          >
            <AppIcon name="FolderOpen" size={15} className="shrink-0 text-accent" />
            <span className="truncate">
              Studi aktif:{' '}
              <strong className={isDarkSurface ? 'text-white' : 'text-primary'}>{studyLabel}</strong>
            </span>
          </div>
        )}

        <div className="space-y-2.5">
          <h2
            className={`text-[11px] font-semibold uppercase tracking-wide ${
              isDarkSurface ? 'text-slate-400' : 'text-secondary'
            }`}
          >
            Pertimbangan Medis &amp; Klinis
          </h2>
          <ul className="space-y-2.5">
            {CLINICAL_REASONS.map((item) => (
              <li
                key={item.title}
                className={`flex items-start gap-3 rounded-2xl border p-3.5 ${
                  isDarkSurface
                    ? 'border-slate-800 bg-slate-950/60'
                    : 'border-border/40 bg-surface-elevated'
                }`}
              >
                <div
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                    isDarkSurface
                      ? 'bg-cyan-500/15 text-cyan-300'
                      : 'bg-accent/10 text-accent'
                  }`}
                >
                  <AppIcon name={item.icon} size={16} />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className={`text-xs font-semibold ${isDarkSurface ? 'text-white' : 'text-primary'}`}>
                    {item.title}
                  </div>
                  <p className={`text-xs leading-relaxed ${isDarkSurface ? 'text-slate-400' : 'text-secondary'}`}>
                    {item.description}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-2.5 pt-1">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-hover"
            >
              <AppIcon name="ArrowLeft" size={16} />
              <span>{backLabel}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopyLink}
            className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition ${
              isDarkSurface
                ? 'border-slate-700 bg-slate-800/80 text-slate-100 hover:bg-slate-800'
                : 'border-border/40 bg-surface-elevated text-primary hover:bg-surface-hover'
            }`}
          >
            <AppIcon name={copied ? 'Check' : 'Link2'} size={16} />
            <span>{copied ? 'Tautan disalin — buka di desktop' : 'Salin Tautan untuk Desktop'}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
