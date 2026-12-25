import React from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';

const questions = [
  ['Apakah saya perlu menginstal aplikasi?', 'Workstation XCore dibuka langsung di browser. Masuk melalui portal untuk membuka ruang kerja.'],
  ['Pemeriksaan apa yang bisa saya buka?', 'XCore mendukung radiografi 2D dan studi DICOM CBCT yang dapat ditinjau dengan irisan MPR dan render 3D.'],
  ['Bisakah saya membagikan kasus ke dokter lain?', 'Gunakan Share Complete Case untuk membagikan kasus lengkap. Pilih izin baca atau edit sesuai kebutuhan kolaborasi.'],
  ['Bagaimana mahasiswa mengajukan kasus ke DPJP?', 'Pilih kasus dan pembimbing di workstation, lalu kirim hasil analisis untuk ditinjau. DPJP dapat menyetujui kasus atau meminta revisi.'],
];

export default function LandingFooter() {
  return <div className="lp-end">
    <section id="faq" className="lp-wrap lp-faq" aria-labelledby="faq-title">
      <h2 id="faq-title">Pertanyaan tentang XCore</h2>
      <div>
        {questions.map(([question, answer]) => <details key={question} name="xcore-faq">
          <summary>{question}<Plus size={21} aria-hidden="true"/></summary>
          <p>{answer}</p>
        </details>)}
      </div>
    </section>
    <footer className="lp-wrap lp-footer">
      <div className="lp-footer-wordmark">
        <img src="/serene-logo.png" width="96" height="96" alt="" loading="lazy"/>
        XCore Series
      </div>
      <div className="lp-footer-row">
        <Link className="lp-footer-login" to="/login">Masuk Portal</Link>
        <nav aria-label="Tautan footer">
          <a href="#implant">CBCT & implan</a>
          <a href="#dokter">Alur kolaborasi</a>
          <a href="#pengalaman">Pengalaman pengguna</a>
          <a href="#faq">FAQ</a>
        </nav>
      </div>
    </footer>
  </div>;
}
