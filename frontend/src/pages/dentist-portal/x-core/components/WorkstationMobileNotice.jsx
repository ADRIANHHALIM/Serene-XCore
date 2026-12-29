import React, { useEffect, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';
import '../workspace/palette.css';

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

export default function WorkstationMobileNotice({
  studyLabel = '',
  modeLabel = 'Workstation Radiografi 2D & CBCT 3D',
  backLabel = 'Kembali ke Galeri Studi',
  onBack = null,
  variant = 'portal',
}) {
  const [copyState, setCopyState] = useState('idle');
  const shared = variant === 'shared';
  const copied = copyState === 'copied';

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopyState('idle'), 2600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  return (
    <div className={`ws-mobile-notice flex w-full items-center justify-center py-6 ${shared ? 'min-h-screen bg-[var(--ws-gap)] px-4' : 'min-h-[70vh]'}`}>
      <section
        aria-labelledby="workstation-mobile-notice-title"
        className="w-full min-w-0 max-w-md space-y-5 rounded-3xl border border-[var(--ws-line)] bg-[var(--ws-bg)] p-5 text-[color:var(--ws-text)]"
      >
        <div className="flex items-center gap-3 text-sm font-medium">
          <AppIcon name="Monitor" size={22} className="shrink-0" />
          {modeLabel}
        </div>
        <div className="space-y-2">
          <h1 id="workstation-mobile-notice-title" className="text-xl font-semibold leading-tight text-[color:var(--ws-text)]">
            Buka di layar yang lebih lebar
          </h1>
          <p className="text-sm leading-relaxed text-[color:var(--ws-dim)]">
            Gunakan laptop, komputer, atau tablet dengan lebar layar minimal {SMARTPHONE_MAX_WIDTH_PX + 1} px untuk meninjau detail citra dan melakukan pengukuran.
          </p>
        </div>
        {studyLabel && (
          <div className="flex items-start gap-2 text-sm">
            <AppIcon name="FolderOpen" size={18} className="mt-0.5 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{studyLabel}</span>
          </div>
        )}
        <div className="grid gap-2">
          <button type="button" onClick={handleCopyLink}
            className="flex min-h-[46px] items-center justify-center gap-2 rounded-full bg-[var(--ws-accent)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--ws-accent-over)]">
            <AppIcon name={copied ? 'Check' : 'Link2'} size={18} />
            <span role="status">{copied ? 'Tautan disalin' : 'Salin tautan studi'}</span>
          </button>
          {copyState === 'failed' && <p role="alert" className="text-sm">Salin tautan dari bilah alamat browser.</p>}
          {onBack && (
            <button type="button" onClick={onBack}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-full px-3 text-sm font-medium hover:bg-[var(--ws-hover)]">
              <AppIcon name="ArrowLeft" size={16} />
              {backLabel}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
