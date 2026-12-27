import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { publicMediaUrl } from '../../utils/publicMedia';
import './auth.css';

const SLIDES = [
  {
    caption: 'Semua citra CBCT, radiografi 2D, dan rencana implan dalam satu tempat.',
    meta: 'Workstation Serene X-Core',
  },
  {
    caption: 'Bagikan kasus lengkap ke dokter perujuk dengan izin baca atau edit per klinik.',
    meta: 'Kolaborasi Klinis',
  },
  {
    caption: 'Pengajuan kasus mahasiswa dan persetujuan DPJP langsung dari browser.',
    meta: 'Alur Akademik RSGM & FKG',
  },
];

const SLIDE_INTERVAL_MS = 4500;

export default function AuthShell({ title, subtitle, children, footer }) {
  const [slideIndex, setSlideIndex] = useState(0);
  const current = SLIDES[slideIndex];

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        setSlideIndex((prev) => (prev + 1) % SLIDES.length);
      }
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="xc-auth" lang="id">
      <div className="xc-auth-left">
        <header className="xc-auth-brand-bar">
          <Link to="/" className="xc-auth-brand">
            <img src={publicMediaUrl('serene-logo.webp')} width="30" height="30" alt="" decoding="async" />
            <span>Serene X-Core</span>
          </Link>
        </header>

        <main className="xc-auth-main">
          <div className="xc-auth-head">
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>

          {children}

          {footer && <div className="xc-auth-footer">{footer}</div>}
        </main>

        <div className="xc-auth-foot-note">
          <Link to="/">Kembali ke beranda</Link>
          <nav className="xc-auth-legal-links" aria-label="Tautan privasi dan hukum">
            <Link to="/privacy">Privasi</Link>
            <Link to="/terms">Ketentuan</Link>
            <Link to="/clinical-disclaimer">Penafian Klinis</Link>
            <Link to="/data-security">Keamanan Data</Link>
          </nav>
        </div>
      </div>

      <aside className="xc-auth-right" aria-label="Sorotan Serene X-Core">
        <div className="xc-auth-frame">
          <img
            src={publicMediaUrl('auth-cbct-dentist.webp')}
            alt="Dokter gigi mengoperasikan mesin radiografi CBCT di ruang klinik"
            width="864"
            height="1152"
            decoding="async"
            className="xc-auth-photo"
          />
          <div className="xc-auth-scrim" aria-hidden="true" />

          <div className="xc-auth-caption-bar" aria-live="polite">
            <div key={slideIndex} className="xc-auth-slide">
              <p className="xc-auth-meta">{current.meta}</p>
              <p className="xc-auth-quote">{current.caption}</p>
            </div>
            <div className="xc-auth-indicators" aria-hidden="true">
              {SLIDES.map((slide, idx) => (
                <span
                  key={slide.meta}
                  className={idx === slideIndex ? 'is-active' : undefined}
                />
              ))}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
