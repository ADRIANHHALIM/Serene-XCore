import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LayoutGrid, ScanLine, Users, GraduationCap, UserRound, Volume2, Box, X } from 'lucide-react';
import './landing.css';

const chapters = [
  ['radiografi', 'Radiografi 2D', ScanLine],
  ['implant', 'CBCT & implan', Box],
  ['dokter', 'Antar dokter', Users],
  ['mahasiswa', 'Mahasiswa & DPJP', GraduationCap],
];

function Navigation() {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('radiografi');
  const menu = useRef(null);
  const toggle = useRef(null);
  useEffect(() => {
    function update() {
      const current = chapters.filter(([id]) => document.getElementById(id).getBoundingClientRect().top <= window.innerHeight * .4);
      setActive(current.at(-1)?.[0] || 'radiografi');
    }
    function dismiss(event) {
      if (!menu.current.contains(event.target)) setOpen(false);
    }
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, []);

  return <header className="lp-head">
    <a className="lp-brand" href="#radiografi"><img width="36" height="36" src="/serene-logo.png" alt=""/>Serene X-Core</a>
    <nav ref={menu} aria-label="Navigasi utama" onKeyDown={e => {
      if (e.key === 'Escape') { setOpen(false); toggle.current.focus(); }
    }}>
      <button ref={toggle} aria-label="Daftar bagian" aria-expanded={open} aria-controls="lp-menu"
        onClick={() => setOpen(!open)}>{open ? <X/> : <LayoutGrid/>}</button>
      {open && <div id="lp-menu">
        {chapters.map(([id, label, Icon]) => <a key={id} href={'#'+id} onClick={() => setOpen(false)}>
          {Icon && <Icon/>}{label}
        </a>)}
        <Link to="/login">Masuk Portal</Link>
      </div>}
      {chapters.slice(1,4).map(([id,label,Icon]) => <a key={id} href={'#'+id} title={label} aria-label={label}
        aria-current={active === id ? 'location' : undefined} onClick={() => setOpen(false)}><Icon/></a>)}
      <Link to="/login" aria-label="Masuk Portal" title="Masuk Portal"><UserRound/></Link>
    </nav>
    <Link className="lp-login" to="/login">Masuk Portal</Link>
  </header>;
}

function Film({ primary = false }) {
  const ref = useRef(null);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState(false);
  const file = primary ? 'panoramic' : 'volume';
  useEffect(() => {
    const video = ref.current;
    let disposed = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting && !document.fullscreenElement) video.pause();
    });
    observer.observe(video);
    if (primary && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      video.play().catch(err => {
        if (disposed || err.name !== 'NotAllowedError') return;
        video.muted = true;
        video.play().catch(() => setError(Boolean(video.error)));
      });
    }
    return () => { disposed = true; observer.disconnect(); video.pause(); };
  }, [primary]);

  return <div className="lp-film">
    <video ref={ref} controls playsInline preload={primary ? 'auto' : 'none'}
      aria-label={primary ? 'Analisis radiografi panoramik' : 'Perencanaan implan dengan CBCT'}
      width={primary ? 848 : 1920} height={primary ? 478 : 1080}
      src={`/films/${file}.mp4`} poster={`/films/${file}.jpg`}
      onVolumeChange={e => setMuted(e.currentTarget.muted)} onError={() => setError(true)}/>
    {primary && muted && !error && <button onClick={() => {
      ref.current.muted = false;
      ref.current.play().catch(() => setError(Boolean(ref.current.error)));
    }}><Volume2 size={17}/>Aktifkan suara</button>}
    {error && <a href={`/films/${file}.mp4`}>Video gagal dimuat. Buka file video</a>}
  </div>;
}

const branches = [
  [
    ['Radiolog', 'Baca citra pasien dan tandai temuan pada irisan MPR.'],
    ['Bagikan kasus', 'Kirim kasus lengkap ke dokter perujuk dengan izin baca atau edit per kasus dan klinik.'],
    ['Dokter perujuk', 'Tinjau anotasi dan laporan bersama pasien untuk membahas rencana perawatan.'],
  ],
  [
    ['Mahasiswa', 'Ajukan analisis kasus kepada supervisor atau DPJP di RSGM atau FKG.'],
    ['Supervisor / DPJP', 'Tinjau hasil analisis. Kirim catatan kepada mahasiswa jika perlu revisi.'],
    ['Persetujuan', 'Mahasiswa mengirim ulang hasil revisi untuk disetujui DPJP.'],
  ],
];

function Workflow() {
  const root = useRef(null);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    const section = root.current;
    let frame;
    function update() {
      const { top, height } = section.getBoundingClientRect();
      const distance = height - section.firstElementChild.offsetHeight;
      if (distance < 2) {
        setProgress(Math.min(6, Math.max(0, 6 * (window.innerHeight - top) / height)));
        return;
      }
      setProgress(Math.min(6, Math.max(0, 0.65 - 5.65 * top / Math.max(1, distance))));
    }
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  const current = Math.min(5, Math.floor(progress));
  return <section className="lp-flow" ref={root} aria-label="Alur kolaborasi">
    <div className="lp-stage">
      <h2>Satu pemeriksaan, dua alur klinis</h2>
      <div className="lp-tree">
        <div className="lp-source"><ScanLine/>Pemeriksaan pasien</div>
        {branches.map((steps, side) => <ol key={side} aria-label={side ? 'Akademik' : 'Antar dokter'}>
          {steps.map(([title, caption], row) => {
            const index = side * 3 + row;
            const drawn = Math.min(1, Math.max(0, progress - index));
            const path = row === 0
              ? 'M100 0 C100 55 50 25 50 100'
              : 'M50 0 C50 42 35 54 50 100';
            return <li key={title} data-reached={index <= current || undefined} aria-current={index === current ? 'step' : undefined}>
              <div className="lp-branch"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <path d={path}/>
                <path d={path} style={{ clipPath: `inset(-4px -4px ${(1-drawn)*100}% -4px)` }}/>
              </svg></div>
              <div><strong>{title}</strong><p>{caption}</p></div>
            </li>;
          })}
        </ol>)}
      </div>
    </div>
    <span className="lp-anchor" id="dokter"/>
    <span className="lp-anchor" id="mahasiswa"/>
  </section>;
}

export default function Landing() {
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (chapters.some(([id]) => id === target)) document.getElementById(target)?.scrollIntoView();
  }, []);
  return <main className="landing" lang="id">
    <section id="radiografi">
      <Navigation/>
      <h1>Radiografi gigi dalam satu browser</h1>
      <p>Baca citra panoramik, rencanakan implan 3D, dan tinjau kasus bersama.</p>
      <div className="lp-screen"><Film primary/></div>
    </section>
    <section id="implant" className="lp-wrap">
      <div>
        <h2>Dari irisan <span className="lp-caps">CBCT</span> ke rencana implan</h2>
        <p>Buka DICOM tanpa instalasi aplikasi desktop. Bandingkan irisan MPR dan render 3D, lalu simpan area pilihan sebagai citra 2D.</p>
        <p>Telusuri kanal saraf alveolar inferior (IAN), pilih ukuran implan dari katalog parametrik, dan ekspor laporan klinis ke PDF.</p>
      </div>
      <Film/>
    </section>
    <Workflow/>
  </main>;
}
