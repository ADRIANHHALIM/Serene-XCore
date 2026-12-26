import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LayoutGrid, ScanLine, Users, GraduationCap, UserRound, Volume2, Box, X, RotateCw } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getDefaultPortalPath } from '../utils/clinicRoles';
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
  const { isAuthenticated, user } = useAuth();
  const portalHref = isAuthenticated ? getDefaultPortalPath(user) : '/login';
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
    <a className="lp-brand" href="#radiografi"><img width="36" height="36" src="/serene-logo.png" alt="" />Serene X-Core</a>
    <nav ref={menu} aria-label="Navigasi utama" onKeyDown={e => {
      if (e.key === 'Escape') { setOpen(false); toggle.current.focus(); }
    }}>
      <button ref={toggle} aria-label="Daftar bagian" aria-expanded={open} aria-controls="lp-menu"
        onClick={() => setOpen(!open)}>{open ? <X /> : <LayoutGrid />}</button>
      {open && <div id="lp-menu">
        {chapters.map(([id, label, Icon]) => <a key={id} href={'#' + id} onClick={() => setOpen(false)}>
          {Icon && <Icon />}{label}
        </a>)}
        <Link to={portalHref} onClick={() => setOpen(false)}>{portalLabel}</Link>
      </div>}
      {chapters.slice(1, 4).map(([id, label, Icon]) => <a key={id} href={'#' + id} title={label} aria-label={label}
        aria-current={active === id ? 'location' : undefined} onClick={() => setOpen(false)}><Icon /></a>)}
      <Link to={portalHref} aria-label={portalLabel} title={portalLabel}><UserRound /></Link>
    </nav>
    <Link className="lp-login" to={portalHref}>{portalLabel}</Link>
  </header>;
}

function Film({ primary = false }) {
  const ref = useRef(null);
  const retryCountRef = useRef(0);
  const [muted, setMuted] = useState(primary);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const file = primary ? 'panoramic' : 'volume';
  const baseUrl = import.meta.env.BASE_URL || '/';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const baseSrc = `${normalizedBase}films/${file}.mp4`;
  const posterSrc = `${normalizedBase}films/${file}.jpg`;
  const videoSrc = reloadKey > 0 ? `${baseSrc}?v=${reloadKey}` : baseSrc;

  useEffect(() => {
    const video = ref.current;
    if (!video) return undefined;
    let disposed = false;

    const tryAutoplay = () => {
      if (disposed || !primary || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
      }
      video.muted = true;
      setMuted(true);
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Autoplay blocked by browser power-saving/data-saver policy is non-fatal; user can tap play.
        });
      }
    };

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting && !document.fullscreenElement) {
        video.pause();
      }
    });
    observer.observe(video);

    if (video.readyState >= 2) {
      tryAutoplay();
    } else {
      video.addEventListener('loadeddata', tryAutoplay, { once: true });
    }

    return () => {
      disposed = true;
      observer.disconnect();
      video.removeEventListener('loadeddata', tryAutoplay);
      video.pause();
    };
  }, [primary, reloadKey]);

  const handleMediaReady = () => {
    retryCountRef.current = 0;
    setError(false);
  };

  const handleMediaError = (event) => {
    const video = event.currentTarget;
    const mediaError = video?.error;
    // MEDIA_ERR_ABORTED (1) occurs routinely when a browser cancels a partial range request; ignore it.
    if (mediaError && mediaError.code === 1) {
      return;
    }
    if (retryCountRef.current < 2) {
      retryCountRef.current += 1;
      setReloadKey((k) => k + 1);
      return;
    }
    setError(true);
  };

  const handleManualRetry = () => {
    retryCountRef.current = 0;
    setError(false);
    setReloadKey((k) => k + 1);
  };

  const handleEnableSound = () => {
    const video = ref.current;
    if (!video) return;
    video.muted = false;
    setMuted(false);
    const p = video.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (video.error && video.error.code !== 1) setError(true);
      });
    }
  };

  return <div className="lp-film">
    <video
      key={`${file}-${reloadKey}`}
      ref={ref}
      controls
      playsInline
      muted={muted}
      preload={primary ? 'auto' : 'metadata'}
      aria-label={primary ? 'Analisis radiografi panoramik' : 'Perencanaan implan dengan CBCT'}
      width={primary ? 848 : 1920}
      height={primary ? 480 : 1080}
      src={videoSrc}
      poster={posterSrc}
      onLoadedMetadata={handleMediaReady}
      onLoadedData={handleMediaReady}
      onCanPlay={handleMediaReady}
      onPlaying={handleMediaReady}
      onVolumeChange={e => setMuted(e.currentTarget.muted)}
      onError={handleMediaError}
    />
    {primary && muted && !error && <button type="button" className="lp-film-unmute" onClick={handleEnableSound}>
      <Volume2 size={17} />Aktifkan suara
    </button>}
    {error && <div className="lp-film-error" role="alert">
      <p>Video gagal dimuat di browser ini.</p>
      <div className="lp-film-error-actions">
        <button type="button" className="lp-film-retry" onClick={handleManualRetry}>
          <RotateCw size={15} />Coba muat ulang
        </button>
        <a href={baseSrc} target="_blank" rel="noopener noreferrer">Buka file video</a>
      </div>
    </div>}
  </div>;
}

function RisingInk({ text }) {
  const headingRef = useRef(null);
  const charRefs = useRef([]);
  const centersRef = useRef([]);
  const pointerRef = useRef({ active: false, x: 0, y: 0 });
  const stateRef = useRef([]);

  const words = React.useMemo(() => text.split(' '), [text]);

  useEffect(() => {
    const heading = headingRef.current;
    if (!heading) return undefined;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return undefined;

    const measure = () => {
      centersRef.current = charRefs.current.map((el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          cx: r.left + r.width / 2 + window.scrollX,
          cy: r.top + r.height / 2 + window.scrollY,
        };
      });
    };

    measure();
    if (document.fonts?.ready) {
      document.fonts.ready.then(measure);
    }

    let rafId = 0;
    let running = false;
    const radius = 175;

    const tick = () => {
      const ptr = pointerRef.current;
      const centers = centersRef.current;
      const chars = charRefs.current;
      let anyMoving = false;

      for (let i = 0; i < chars.length; i += 1) {
        const el = chars[i];
        const center = centers[i];
        if (!el || !center) continue;

        let targetLift = 0;
        let targetRx = 0;
        let targetRy = 0;
        let targetTx = 0;

        if (ptr.active) {
          const dx = ptr.x - center.cx;
          const dy = ptr.y - center.cy;
          const dist = Math.hypot(dx, dy);
          if (dist < radius) {
            const norm = 1 - dist / radius;
            const influence = norm * norm * (3 - 2 * norm); // smoothstep bell
            targetLift = influence;
            targetRx = (dy / radius) * influence * 24;
            targetRy = -(dx / radius) * influence * 22;
            targetTx = -(dx / radius) * influence * 5;
          }
        }

        const cur = stateRef.current[i] || { lift: 0, rx: 0, ry: 0, tx: 0 };
        cur.lift += (targetLift - cur.lift) * 0.18;
        cur.rx += (targetRx - cur.rx) * 0.18;
        cur.ry += (targetRy - cur.ry) * 0.18;
        cur.tx += (targetTx - cur.tx) * 0.18;
        stateRef.current[i] = cur;

        if (
          Math.abs(targetLift - cur.lift) > 0.002 ||
          Math.abs(cur.lift) > 0.002 ||
          Math.abs(cur.rx) > 0.02 ||
          Math.abs(cur.ry) > 0.02
        ) {
          anyMoving = true;
          const z = cur.lift * 48;
          const y = -cur.lift * 13;
          const scale = 1 + cur.lift * 0.09;
          const shadowY = cur.lift * 18;
          const shadowBlur = cur.lift * 20;
          const shadowAlpha = cur.lift * 0.24;
          el.style.transform = `translate3d(${cur.tx.toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(2)}px) rotateX(${cur.rx.toFixed(2)}deg) rotateY(${cur.ry.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
          el.style.textShadow = `0 ${shadowY.toFixed(1)}px ${shadowBlur.toFixed(1)}px rgba(15, 23, 42, ${shadowAlpha.toFixed(3)})`;
          el.style.color = cur.lift > 0.32 ? '#483AA0' : '';
        } else if (el.style.transform) {
          el.style.transform = '';
          el.style.textShadow = '';
          el.style.color = '';
        }
      }

      if (anyMoving || ptr.active) {
        rafId = requestAnimationFrame(tick);
      } else {
        running = false;
      }
    };

    const kick = () => {
      if (!running) {
        running = true;
        rafId = requestAnimationFrame(tick);
      }
    };

    const hero = heading.closest('#radiografi') || heading;
    const onMove = (event) => {
      if (event.pointerType === 'touch') return;
      pointerRef.current = {
        active: true,
        x: event.clientX + window.scrollX,
        y: event.clientY + window.scrollY,
      };
      kick();
    };

    const onLeave = () => {
      pointerRef.current.active = false;
      kick();
    };

    hero.addEventListener('pointermove', onMove, { passive: true });
    hero.addEventListener('pointerleave', onLeave);
    window.addEventListener('resize', measure);

    return () => {
      cancelAnimationFrame(rafId);
      hero.removeEventListener('pointermove', onMove);
      hero.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('resize', measure);
    };
  }, [text]);

  let charCursor = 0;

  return (
    <h1 ref={headingRef} className="lp-rising-ink" aria-label={text}>
      {words.map((word, wordIdx) => (
        <span key={`${word}-${wordIdx}`} className="lp-ink-word" aria-hidden="true">
          {[...word].map((ch) => {
            const idx = charCursor;
            charCursor += 1;
            return (
              <span
                key={idx}
                ref={(el) => {
                  charRefs.current[idx] = el;
                }}
                className="lp-ink-char"
              >
                {ch}
              </span>
            );
          })}
          {wordIdx < words.length - 1 && <span className="lp-ink-space">&nbsp;</span>}
        </span>
      ))}
    </h1>
  );
}

export default function Landing() {
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (chapters.some(([id]) => id === target)) document.getElementById(target)?.scrollIntoView();
  }, []);
  return <main className="landing" lang="id">
    <section id="radiografi">
      <Navigation />
      <RisingInk text="Helping dentists for Indonesia better" />
      <p>Baca citra panoramik, rencanakan implan 3D, dan tinjau kasus bersama.</p>
      <div className="lp-screen"><Film primary /></div>
    </section>
    <section id="implant" className="lp-wrap">
      <div>
        <h2>Dari irisan <span className="lp-caps">CBCT</span> ke rencana implan</h2>
        <p>Buka DICOM tanpa instalasi aplikasi desktop. Bandingkan irisan MPR dan render 3D, lalu simpan area pilihan sebagai citra 2D.</p>
        <p>Telusuri kanal saraf alveolar inferior (IAN), pilih ukuran implan dari katalog parametrik, dan ekspor laporan klinis ke PDF.</p>
      </div>
      <Film />
    </section>
    <LandingWorkflow3D />
    <LandingMetrics />
    <LandingTeam />
    <Experiences />
    <LandingFooter />
  </main>;
}
