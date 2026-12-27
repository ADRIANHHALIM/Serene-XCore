import React, { useEffect, useState } from 'react';

const SLOW_NETWORK_DEFAULT_MS = 8000;

export function resolveRouteLoaderCopy(pathname = '') {
  const path = String(pathname || '').toLowerCase();
  if (path.startsWith('/x-core/workstation')) {
    return {
      title: 'Menyiapkan Workstation Radiografi',
      subtitle: 'Mengunduh modul tampilan 2D dan CBCT 3D…',
      scope: 'Workstation',
      surface: 'dark',
    };
  }
  if (path.startsWith('/x-core/cases')) {
    return {
      title: 'Menyiapkan Kasus Analisis',
      subtitle: 'Memuat ruang kerja laporan klinis dan temuan…',
      scope: 'Portal Klinis',
      surface: 'auto',
    };
  }
  if (path.startsWith('/x-core/studies')) {
    return {
      title: 'Menyiapkan Detail Studi',
      subtitle: 'Memuat seri radiografi dan riwayat analisis…',
      scope: 'Portal Klinis',
      surface: 'auto',
    };
  }
  if (path.startsWith('/x-core')) {
    return {
      title: 'Menyiapkan Portal X-Core',
      subtitle: 'Memuat galeri studi radiografi Anda…',
      scope: 'Portal Klinis',
      surface: 'auto',
    };
  }
  if (path.startsWith('/student-approvals')) {
    return {
      title: 'Menyiapkan Persetujuan Mahasiswa',
      subtitle: 'Memuat daftar pengajuan kasus dan status DPJP…',
      scope: 'Akademik',
      surface: 'auto',
    };
  }
  if (path.startsWith('/admin')) {
    return {
      title: 'Menyiapkan Portal Admin',
      subtitle: 'Memuat antrean verifikasi pendaftaran akun…',
      scope: 'Portal Admin',
      surface: 'auto',
    };
  }
  if (path.startsWith('/share/')) {
    return {
      title: 'Menyiapkan Studi Dibagikan',
      subtitle: 'Memuat tampilan radiografi mode baca-saja…',
      scope: 'Baca-Saja',
      surface: 'dark',
    };
  }
  if (path.startsWith('/login') || path.startsWith('/register')) {
    return {
      title: 'Menyiapkan Halaman Akses',
      subtitle: 'Memuat formulir autentikasi Serene X-Core…',
      scope: 'Autentikasi',
      surface: 'light',
    };
  }
  if (
    path.startsWith('/privacy')
    || path.startsWith('/terms')
    || path.startsWith('/clinical-disclaimer')
    || path.startsWith('/data-security')
    || path.startsWith('/data-retention')
    || path.startsWith('/subprocessors')
  ) {
    return {
      title: 'Menyiapkan Dokumen Kebijakan',
      subtitle: 'Memuat informasi privasi dan tata kelola data…',
      scope: 'Tata Kelola',
      surface: 'light',
    };
  }
  return {
    title: 'Menyiapkan Serene X-Core',
    subtitle: 'Memuat antarmuka pencitraan radiografi gigi…',
    scope: 'Serene X-Core',
    surface: 'light',
  };
}

function RefreshGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 16h5v5" />
    </svg>
  );
}

function AlertGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

export default function PageLoader({
  title = 'Menyiapkan Serene X-Core',
  subtitle = 'Memuat modul aplikasi…',
  scope = 'Serene X-Core',
  surface = 'auto', // 'auto' | 'light' | 'dark'
  variant = 'fullscreen', // 'fullscreen' | 'inline' | 'overlay'
  slowDelayMs = SLOW_NETWORK_DEFAULT_MS,
  error = false,
  onRetry = null,
  retryLabel = null,
  secondaryAction = null,
}) {
  const [isSlow, setIsSlow] = useState(false);

  useEffect(() => {
    if (error || !slowDelayMs || slowDelayMs <= 0) {
      setIsSlow(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setIsSlow(true), slowDelayMs);
    return () => window.clearTimeout(timer);
  }, [error, slowDelayMs, title]);

  const handleAction = () => {
    if (typeof onRetry === 'function') {
      onRetry();
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  const isDarkForced = surface === 'dark';
  const isLightForced = surface === 'light';

  const containerSurfaceClass = isDarkForced
    ? 'bg-[#0B1120] text-[#F8FAFC]'
    : isLightForced
      ? 'bg-[#F2F1F8] text-[#0F172A]'
      : 'bg-[#F2F1F8] text-[#0F172A] dark:bg-[#0F172A] dark:text-[#F8FAFC]';

  const cardSurfaceClass = isDarkForced
    ? 'border-slate-800 bg-[#111827] text-slate-100'
    : isLightForced
      ? 'border-[#483AA0]/15 bg-white text-[#0F172A]'
      : 'border-[#483AA0]/15 bg-white text-[#0F172A] dark:border-slate-700/80 dark:bg-[#1E293B] dark:text-slate-100';

  const dividerClass = isDarkForced
    ? 'border-slate-800'
    : isLightForced
      ? 'border-slate-100'
      : 'border-slate-100 dark:border-slate-700/70';

  const mutedTextClass = isDarkForced
    ? 'text-slate-400'
    : isLightForced
      ? 'text-[#475569]'
      : 'text-[#475569] dark:text-slate-300';

  const scopeTextClass = isDarkForced
    ? 'text-slate-400'
    : isLightForced
      ? 'text-[#64748B]'
      : 'text-[#64748B] dark:text-slate-400';

  const headingTextClass = isDarkForced
    ? '!text-[#F8FAFC]'
    : isLightForced
      ? '!text-[#0F172A]'
      : '!text-[#0F172A] dark:!text-[#F8FAFC]';

  const trackClass = isDarkForced
    ? 'bg-slate-800'
    : isLightForced
      ? 'bg-[#483AA0]/15'
      : 'bg-[#483AA0]/15 dark:bg-slate-700/80';

  const barClass = isDarkForced
    ? 'bg-[#8B7CF6]'
    : isLightForced
      ? 'bg-[#483AA0]'
      : 'bg-[#483AA0] dark:bg-[#8B7CF6]';

  const secondaryBtnClass = isDarkForced
    ? 'border-slate-700 text-slate-200 hover:bg-slate-800 active:bg-slate-700'
    : isLightForced
      ? 'border-slate-300 text-slate-700 hover:bg-slate-100 active:bg-slate-200'
      : 'border-slate-300 text-slate-700 hover:bg-slate-100 active:bg-slate-200 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700/70';

  const wrapperClass =
    variant === 'overlay'
      ? 'fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/55 p-6 backdrop-blur-[2px]'
      : variant === 'inline'
        ? `flex h-full min-h-[340px] w-full items-center justify-center p-6 ${isDarkForced ? 'bg-[#0B1120] text-[#F8FAFC]' : ''}`
        : `flex min-h-screen w-full items-center justify-center p-6 ${containerSurfaceClass}`;

  return (
    <div
      className={wrapperClass}
      role={error ? 'alert' : 'status'}
      aria-live={error ? 'assertive' : 'polite'}
      aria-busy={!error}
    >
      <div
        className={`w-full max-w-[380px] rounded-2xl border p-6 shadow-sm ${cardSurfaceClass}`}
      >
        {/* Brand header */}
        <div className={`flex items-center justify-between gap-3 border-b pb-4 ${dividerClass}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/serene-logo.webp"
              onError={(e) => {
                if (e.currentTarget.dataset.fallbackApplied) return;
                e.currentTarget.dataset.fallbackApplied = '1';
                e.currentTarget.src = '/serene-logo.png';
              }}
              alt=""
              width="28"
              height="28"
              className="h-7 w-7 shrink-0 object-contain"
            />
            <span className={`truncate text-sm font-semibold tracking-tight ${headingTextClass}`}>
              Serene X-Core
            </span>
          </div>
          {scope && (
            <span className={`shrink-0 text-[11px] font-medium ${scopeTextClass}`}>
              {scope}
            </span>
          )}
        </div>

        {/* Status body */}
        <div className="pt-5">
          {error ? (
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:bg-amber-500/20 dark:text-amber-400">
                <AlertGlyph />
              </span>
              <div className="min-w-0">
                <h1 className={`text-[15px] font-semibold leading-snug ${headingTextClass}`}>{title}</h1>
                {subtitle && (
                  <p className={`mt-1.5 text-xs leading-relaxed ${mutedTextClass}`}>
                    {subtitle}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div>
              <h1 className={`text-[15px] font-semibold leading-snug ${headingTextClass}`}>{title}</h1>
              {subtitle && (
                <p className={`mt-1 text-xs leading-relaxed ${mutedTextClass}`}>
                  {subtitle}
                </p>
              )}
              <div
                className={`mt-4 h-[3px] w-full overflow-hidden rounded-full ${trackClass}`}
                aria-hidden="true"
              >
                <div className={`xcore-loader-sweep h-full w-2/5 rounded-full ${barClass}`} />
              </div>
            </div>
          )}

          {(error || isSlow) && (
            <div className={`mt-5 border-t pt-4 ${dividerClass}`}>
              {!error && isSlow && (
                <p className={`mb-3 text-xs leading-relaxed ${mutedTextClass}`}>
                  Koneksi tampak lambat. Modul masih diunduh—Anda dapat menunggu sebentar atau memuat ulang halaman.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleAction}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#483AA0] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#3b2f88] active:bg-[#312673] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#483AA0]"
                >
                  <RefreshGlyph />
                  <span>{retryLabel || (onRetry ? 'Coba Lagi' : 'Muat Ulang Halaman')}</span>
                </button>
                {secondaryAction?.href && (
                  <a
                    href={secondaryAction.href}
                    className={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-4 py-2 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#483AA0] ${secondaryBtnClass}`}
                  >
                    {secondaryAction.label}
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function RouteSuspenseFallback() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const copy = resolveRouteLoaderCopy(pathname);
  return (
    <PageLoader
      title={copy.title}
      subtitle={copy.subtitle}
      scope={copy.scope}
      surface={copy.surface}
    />
  );
}
