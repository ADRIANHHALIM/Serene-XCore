import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, X } from 'lucide-react';
import { http } from '../utils/httpClient';
import './landing.css';

function Film({ name, title, duration }) {
  const dialog = useRef(null);
  const video = useRef(null);
  const [failed, setFailed] = useState(false);
  const volume = name === 'volume';

  function open() {
    dialog.current.showModal();
    setFailed(false);
    video.current.src = `/films/${name}.mp4`;
    video.current.play().catch(() => {
      if (video.current.error) setFailed(true);
    });
  }

  return <figure className={`film ${name}`}>
    <button type="button" onClick={open} aria-label={`Putar video ${title}`}>
      <img src={`/films/${name}.jpg`} alt="" width={volume ? 770 : 848} height={volume ? 790 : 478}
        loading={volume ? 'eager' : 'lazy'} fetchpriority={volume ? 'high' : 'auto'} />
      <span><Play size={16} fill="currentColor" />{title}<time>{duration}</time></span>
    </button>
    <dialog ref={dialog} aria-label={title} onClose={() => video.current.pause()}
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <button type="button" aria-label="Tutup video" onClick={() => dialog.current.close()}><X/></button>
      <video controls playsInline ref={video} width="1280" height="720" aria-label={title} onError={() => setFailed(true)}/>
      {failed && <p role="alert">Video gagal dimuat. <a href={`/films/${name}.mp4`}>Buka file video</a></p>}
    </dialog>
  </figure>;
}

function Demo() {
  const [status, setStatus] = useState('');
  async function submit(event) {
    event.preventDefault();
    const contact = Object.fromEntries(new FormData(event.currentTarget));
    setStatus('pending');
    try {
      const response = await http.post('/demo-requests', contact, { timeout: 12000 });
      setStatus(response.status === 204 ? 'saved' : 'error');
    } catch {
      setStatus('error');
    }
  }
  return <section id="demo">
    <div><h2>Jadwalkan demo</h2><p>Lihat cara kerja Serene X-Core untuk klinik, RSGM, atau FKG Anda. Masukkan email kerja untuk menyepakati waktu demo.</p></div>
    {status === 'saved' ? <p role="status">Permintaan demo sudah tersimpan. Terima kasih.</p> :
      <form onSubmit={submit}>
        <label>Nama lengkap<input required pattern=".*\S.*" name="name" autoComplete="name" maxLength={120}/></label>
        <label>Klinik atau institusi<input required pattern=".*\S.*" name="institution" autoComplete="organization" maxLength={160}/></label>
        <label>Email kerja<input required type="email" pattern=".+@.+\..+" name="email" autoComplete="email" maxLength={254}/></label>
        <small>Kontak ini digunakan untuk penjadwalan demo. Jangan sertakan data pasien.</small>
        <button className="lp-action primary" disabled={status === 'pending'}>{status === 'pending' ? 'Mengirim…' : 'Kirim permintaan demo'}</button>
        {status === 'error' && <p role="alert">Permintaan belum tersimpan. Periksa isian dan koneksi, lalu coba lagi.</p>}
      </form>}
  </section>;
}

export default function Landing() {
  return <main className="landing" lang="id">
    <div className="lp-dark">
      <header className="lp-wrap">
        <a className="lp-brand" href="/"><img width="36" height="36" src="/serene-logo.png" alt=""/>Serene X-Core</a>
        <nav><a href="#radiografi">Radiografi 2D</a><a href="#implant">Implan</a><a href="#kolaborasi">Kolaborasi</a></nav>
        <Link className="lp-login" to="/login">Masuk Portal</Link>
      </header>
      <section className="lp-wrap lp-hero">
        <div>
          <h1>Radiografi gigi<br/> dalam satu<br/> browser.</h1>
          <p>Baca CBCT 3D dan radiografi 2D, rencanakan implan, lalu tinjau kasus bersama dokter lain.</p>
          <a className="lp-action" href="#demo">Jadwalkan Demo</a>
        </div>
        <Film name="volume" title="Tonton alur CBCT 3D" duration="01:27"/>
      </section>
    </div>
    <div className="lp-wrap">
      <section id="radiografi">
        <Film name="panoramic" title="Tonton analisis panoramik" duration="01:28"/>
        <div>
          <h2>Dari panoramik ke satu gigi.</h2>
          <p>Buka citra DICOM, perbesar area yang perlu diperiksa, lalu tandai dan ukur temuan. Simpan potongan radiografi 2D untuk dibahas bersama tim klinik.</p>
        </div>
      </section>
      <section id="implant">
        <h2>Perencanaan implan</h2>
        <div>
          <h3>Bandingkan irisan MPR</h3>
          <p>Periksa titik yang sama pada irisan aksial, koronal, dan sagital sambil melihat posisinya di render volume 3D.</p>
          <h3>Telusuri kanal saraf</h3>
          <p>Tandai jalur saraf alveolar inferior (IAN). Pilih implan dari katalog parametrik, sesuaikan diameter dan panjangnya, lalu ekspor rencana klinis ke PDF.</p>
        </div>
      </section>
      <section id="kolaborasi">
        <h2>Siapa yang meninjau kasus?</h2>
        <div>
          <h3>Dokter di klinik lain</h3>
          <p>Gunakan Share Complete Case untuk membagikan kasus lengkap. Atur akses per klinik dan per kasus, termasuk siapa yang boleh melihat atau ikut mengedit.</p>
          <h3>Supervisor atau DPJP</h3>
          <p>Di RSGM dan FKG, mahasiswa dapat mengirim hasil analisis ke dokter pembimbing. DPJP dapat menyetujui kasus atau meminta revisi langsung di browser tanpa instalasi aplikasi desktop.</p>
        </div>
      </section>
      <Demo/>
    </div>
  </main>;
}
