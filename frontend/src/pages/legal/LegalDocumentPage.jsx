import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { publicMediaUrl } from '../../utils/publicMedia';
import {
  LEGAL_AUDIT_DATE,
  LEGAL_DOCUMENTS,
  LEGAL_DOC_VERSION,
  LEGAL_EFFECTIVE_DATE,
  LEGAL_NAV_ITEMS,
} from './legalContent';
import './legal.css';

export default function LegalDocumentPage({ docKey }) {
  const doc = LEGAL_DOCUMENTS[docKey] || LEGAL_DOCUMENTS.privacy;

  useEffect(() => {
    document.title = `${doc.title} — Serene X-Core`;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [doc.title, docKey]);

  return (
    <div className="xc-legal" lang="id">
      <header className="xc-legal-header">
        <div className="xc-legal-header-inner">
          <Link to="/" className="xc-legal-brand">
            <img
              src={publicMediaUrl('serene-logo.webp')}
              width="30"
              height="30"
              alt=""
              decoding="async"
            />
            <span>Serene X-Core</span>
          </Link>
          <div className="xc-legal-actions">
            <Link to="/login" className="xc-legal-back">
              Masuk Portal
            </Link>
            <Link to="/" className="xc-legal-back">
              Beranda
            </Link>
          </div>
        </div>
      </header>

      <div className="xc-legal-shell">
        <aside className="xc-legal-sidebar" aria-label="Navigasi dokumen tata kelola">
          <nav aria-label="Daftar dokumen privasi dan hukum">
            <p className="xc-legal-nav-title">Dokumen Tata Kelola</p>
            <ul className="xc-legal-nav">
              {LEGAL_NAV_ITEMS.map((item) => (
                <li key={item.slug}>
                  <Link
                    to={item.path}
                    aria-current={item.slug === doc.slug ? 'page' : undefined}
                  >
                    {item.shortLabel}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <nav className="xc-legal-toc" aria-label="Daftar isi halaman ini">
            <p className="xc-legal-nav-title">Pada halaman ini</p>
            <ol>
              {doc.sections.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`}>{section.heading}</a>
                </li>
              ))}
            </ol>
          </nav>
        </aside>

        <main className="xc-legal-article">
          <div className="xc-legal-draft-banner" role="note">
            <strong>DRAF BELUM DITERBITKAN — {LEGAL_DOC_VERSION}</strong>
            Dokumen ini mencerminkan perilaku teknis aplikasi berdasarkan audit kode sumber ({LEGAL_AUDIT_DATE}). Seluruh bagian bertanda{' '}
            <code>[PERLU KONFIRMASI OPERATOR: …]</code> wajib dilengkapi oleh penyelenggara layanan dan ditinjau oleh konsultan hukum sebelum dipublikasikan sebagai dokumen hukum resmi.
          </div>

          <h1>{doc.title}</h1>
          <p className="xc-legal-summary">{doc.summary}</p>

          <dl className="xc-legal-meta">
            <div>
              <dt>Versi dokumen</dt>
              <dd>{LEGAL_DOC_VERSION}</dd>
            </div>
            <div>
              <dt>Status publikasi</dt>
              <dd>Draf Teknis (Belum Final)</dd>
            </div>
            <div>
              <dt>Tanggal efektif</dt>
              <dd>{LEGAL_EFFECTIVE_DATE}</dd>
            </div>
            <div>
              <dt>Terakhir diverifikasi</dt>
              <dd>{LEGAL_AUDIT_DATE}</dd>
            </div>
          </dl>

          {doc.sections.map((section) => (
            <section
              key={section.id}
              id={section.id}
              className="xc-legal-section"
              aria-labelledby={`${section.id}-heading`}
            >
              <h2 id={`${section.id}-heading`}>{section.heading}</h2>
              {section.paragraphs?.map((text) => (
                <p key={text}>{text}</p>
              ))}
              {section.bullets && (
                <ul>
                  {section.bullets.map((bullet) => (
                    <li key={bullet}>{bullet}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </main>
      </div>

      <footer className="xc-legal-footer">
        <div className="xc-legal-footer-inner">
          <span>Serene X-Core · Draf Dokumen Privasi &amp; Tata Kelola ({LEGAL_DOC_VERSION})</span>
          <nav className="xc-legal-footer-links" aria-label="Tautan hukum lainnya">
            {LEGAL_NAV_ITEMS.map((item) => (
              <Link key={item.slug} to={item.path}>
                {item.shortLabel}
              </Link>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  );
}
