import React from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getDefaultPortalPath } from '../utils/clinicRoles';
import { publicMediaUrl } from '../utils/publicMedia';

const questions = [
  ['Apakah saya perlu menginstal aplikasi?', 'Workstation XCore dibuka langsung di browser. Masuk melalui portal untuk membuka ruang kerja.'],
  ['Pemeriksaan apa yang bisa saya buka?', 'XCore mendukung radiografi 2D dan studi DICOM CBCT yang dapat ditinjau dengan irisan MPR dan render 3D.'],
  ['Bisakah saya membagikan studi ke dokter lain?', 'Gunakan fitur Share Study di galeri untuk membagikan radiografi dan hasil analisis. Pilih izin hanya lihat atau boleh edit hasil sesuai kebutuhan kolaborasi.'],
  ['Bagaimana mahasiswa mengajukan kasus ke DPJP?', 'Pilih kasus dan pembimbing di workstation, lalu kirim hasil analisis untuk ditinjau. DPJP dapat menyetujui kasus atau meminta revisi.'],
];

export default function LandingFooter() {
  const { isAuthenticated, user } = useAuth();
  const portalHref = isAuthenticated ? getDefaultPortalPath(user) : '/login';
  return <div className="lp-end" id="faq">
    <section className="lp-wrap lp-faq" aria-labelledby="faq-title">
      <div className="lp-faq-intro">
        <p className="lp-faq-kicker">
          <span aria-hidden="true" />
          Pertanyaan umum
        </p>
        <h2 id="faq-title">Pertanyaan tentang XCore</h2>
        <p className="lp-faq-lead">
          Jawaban singkat seputar akses browser, dukungan radiografi 2D &amp; CBCT,
          kolaborasi antar dokter, serta alur persetujuan DPJP.
        </p>
      </div>
      <div className="lp-faq-list">
        {questions.map(([question, answer]) => <details key={question} name="xcore-faq">
          <summary>{question}<Plus size={20} aria-hidden="true"/></summary>
          <p>{answer}</p>
        </details>)}
      </div>
    </section>
    <footer className="lp-footer">
      <div className="lp-footer-wordmark">
        <img src={publicMediaUrl('serene-logo.webp')} width="96" height="96" alt="" loading="lazy" decoding="async" />
        XCore Series
      </div>
      <div className="lp-footer-row">
        <Link className="lp-footer-login" to={portalHref}>
          {isAuthenticated ? 'Buka Portal' : 'Masuk Portal'}
        </Link>
        <nav aria-label="Tautan footer">
          <a href="#implant">CBCT &amp; implan</a>
          <a href="#dokter">Alur kolaborasi</a>
          <a href="#tim">Tim dokter</a>
          <a href="#pengalaman">Pengalaman pengguna</a>
          <a href="#faq">FAQ</a>
        </nav>
      </div>
      <div className="lp-footer-legal">
        <span>Tata kelola &amp; privasi (draf)</span>
        <nav aria-label="Tautan privasi dan ketentuan">
          <Link to="/privacy">Privasi</Link>
          <Link to="/terms">Ketentuan</Link>
          <Link to="/clinical-disclaimer">Penafian Klinis</Link>
          <Link to="/data-security">Keamanan Data</Link>
          <Link to="/data-retention">Retensi Data</Link>
          <Link to="/subprocessors">Subpemroses</Link>
        </nav>
      </div>
    </footer>
  </div>;
}
