import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LayoutGrid, ScanLine, Users, GraduationCap, UserRound, Volume2, Box, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import Experiences from './Experiences';
import LandingFooter from './LandingFooter';
import LandingMetrics from './LandingMetrics';
import LandingTeam from './LandingTeam';
import LandingWorkflow3D from './LandingWorkflow3D';
import './landing.css';

const chapters = [
  ['radiografi', 'Radiografi 2D', ScanLine],
  ['implant', 'CBCT & implan', Box],
  ['dokter', 'Antar dokter', Users],
  ['mahasiswa', 'Mahasiswa & DPJP', GraduationCap],
];

function Navigation() {
  const { isAuthenticated } = useAuth();
  const portalHref = isAuthenticated ? '/x-core' : '/login';
  const portalLabel = isAuthenticated ? 'Buka Portal' : 'Masuk Portal';
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('radiografi');
  const menu = useRef(null);
  const toggle = useRef(null);
  useEffect(() => {
    function update() {
      const current = chapters.filter(([id]) => document.getElementById(id)?.getBoundingClientRect().top <= window.innerHeight * .4);
      setActive(current.at(-1)?.[0] || 'radiografi');
    }
    function dismiss(event) {
      if (!menu.current?.contains(event.target)) setOpen(false);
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
        <Link to={portalHref} onClick={() => setOpen(false)}>{portalLabel}</Link>
      </div>}
      {chapters.slice(1,4).map(([id,label,Icon]) => <a key={id} href={'#'+id} title={label} aria-label={label}
        aria-current={active === id ? 'location' : undefined} onClick={() => setOpen(false)}><Icon/></a>)}
      <Link to={portalHref} aria-label={portalLabel} title={portalLabel}><UserRound/></Link>
    </nav>
    <Link className="lp-login" to={portalHref}>{portalLabel}</Link>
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
    <LandingWorkflow3D/>
    <LandingMetrics/>
    <LandingTeam/>
    <Experiences/>
    <LandingFooter/>
  </main>;
}
