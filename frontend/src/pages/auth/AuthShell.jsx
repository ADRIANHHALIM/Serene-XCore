import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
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

export default function AuthShell({ title, subtitle, children, footer }) {
  const [slideIndex, setSlideIndex] = useState(0);
  const current = SLIDES[slideIndex];

  const stepSlide = (delta) => {
    setSlideIndex((prev) => (prev + delta + SLIDES.length) % SLIDES.length);
  };

  return (
    <div className="xc-auth" lang="id">
      <div className="xc-auth-left">
        <header className="xc-auth-brand-bar">
          <Link to="/" className="xc-auth-brand">
            <img src="/serene-logo.png" width="30" height="30" alt="" />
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
        </div>
      </div>

      <aside className="xc-auth-right" aria-label="Sorotan Serene X-Core">
        <div className="xc-auth-frame">
          <img
            src="/auth-cbct-dentist.jpg"
            alt="Dokter gigi mengoperasikan mesin radiografi CBCT di ruang klinik"
            className="xc-auth-photo"
          />
          <div className="xc-auth-scrim" aria-hidden="true" />

          <div className="xc-auth-caption-bar">
            <p className="xc-auth-meta">{current.meta}</p>
            <p className="xc-auth-quote">{current.caption}</p>
            <div className="xc-auth-controls">
              <button
                type="button"
                onClick={() => stepSlide(-1)}
                aria-label="Sorotan sebelumnya"
              >
                <ArrowLeft size={16} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                onClick={() => stepSlide(1)}
                aria-label="Sorotan berikutnya"
              >
                <ArrowRight size={16} strokeWidth={1.8} />
              </button>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
