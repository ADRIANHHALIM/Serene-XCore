import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LayoutGrid, ScanLine, Users, GraduationCap, UserRound, Box, X, RotateCw, Volume2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getDefaultPortalPath } from '../utils/clinicRoles';
import { hasExternalMediaBase, localPublicMediaUrl, publicMediaUrl } from '../utils/publicMedia';
import './landing.css';

const LandingWorkflow3D = lazy(() => import('./LandingWorkflow3D'));
const LandingMetrics = lazy(() => import('./LandingMetrics'));
const LandingTeam = lazy(() => import('./LandingTeam'));
const Experiences = lazy(() => import('./Experiences'));
const LandingFooter = lazy(() => import('./LandingFooter'));

const VIDEO_PLAY_EVENT = 'xcore:landing-video-play';

const chapters = [
  ['radiografi', 'Radiografi 2D', ScanLine],
  ['implant', 'CBCT & implan', Box],
  ['dokter', 'Antar dokter', Users],
  ['mahasiswa', 'Mahasiswa & DPJP', GraduationCap],
];

function Navigation({ onJumpChapter = null }) {
  const { isAuthenticated, user } = useAuth();
  const portalHref = isAuthenticated ? getDefaultPortalPath(user) : '/login';
  const portalLabel = isAuthenticated ? 'Buka Portal' : 'Masuk Portal';
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('radiografi');
  const menu = useRef(null);
  const toggle = useRef(null);
  const handleJump = (event, id) => {
    setOpen(false);
    if (onJumpChapter && onJumpChapter(id)) {
      event.preventDefault();
    }
  };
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
    <a className="lp-brand" href="#radiografi">
      <img width="36" height="36" src={publicMediaUrl('serene-logo.webp')} alt="" decoding="async" />
      Serene X-Core
    </a>
    <nav ref={menu} aria-label="Navigasi utama" onKeyDown={e => {
      if (e.key === 'Escape') { setOpen(false); toggle.current.focus(); }
    }}>
      <button ref={toggle} aria-label="Daftar bagian" aria-expanded={open} aria-controls="lp-menu"
        onClick={() => setOpen(!open)}>{open ? <X /> : <LayoutGrid />}</button>
      {open && <div id="lp-menu">
        {chapters.map(([id, label, Icon]) => <a key={id} href={'#' + id} onClick={(e) => handleJump(e, id)}>
          {Icon && <Icon />}{label}
        </a>)}
        <Link to={portalHref} onClick={() => setOpen(false)}>{portalLabel}</Link>
      </div>}
      {chapters.slice(1, 4).map(([id, label, Icon]) => <a key={id} href={'#' + id} title={label} aria-label={label}
        aria-current={active === id ? 'location' : undefined} onClick={(e) => handleJump(e, id)}><Icon /></a>)}
      <Link to={portalHref} aria-label={portalLabel} title={portalLabel}><UserRound /></Link>
    </nav>
    <Link className="lp-login" to={portalHref}>{portalLabel}</Link>
  </header>;
}

function Film({ primary = false }) {
  const wrapRef = useRef(null);
  const videoRef = useRef(null);
  const retryCountRef = useRef(0);
  const inViewRef = useRef(primary);
  const manualPauseRef = useRef(false);
  const programmaticPauseRef = useRef(false);
  const playPendingRef = useRef(false);
  const awaitingAudioUnlockRef = useRef(false);
  const [activated, setActivated] = useState(primary);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [useLocalFallback, setUseLocalFallback] = useState(false);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const file = primary ? 'panoramic' : 'volume';
  const relVideo = `films/${file}.mp4`;
  const relPoster = `films/${file}.webp`;
  const baseSrc = useLocalFallback ? localPublicMediaUrl(relVideo) : publicMediaUrl(relVideo);
  const posterSrc = useLocalFallback ? localPublicMediaUrl(relPoster) : publicMediaUrl(relPoster);
  const videoSrc = reloadKey > 0 ? `${baseSrc}?v=${reloadKey}` : baseSrc;
  const label = primary ? 'Analisis radiografi panoramik' : 'Perencanaan implan dengan CBCT';
  const dims = primary ? { width: 848, height: 480 } : { width: 1280, height: 720 };

  // Lazily activate the below-the-fold CBCT video once the user scrolls near #implant.
  useEffect(() => {
    if (activated) return undefined;
    const node = wrapRef.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setActivated(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [activated]);

  // Autoplay immediately (with audio on hero; fallback to muted + auto-unmute on first gesture
  // if browser autoplay policy blocks unmuted audio on initial load) and pause when off-screen.
  useEffect(() => {
    if (!activated) return undefined;
    const video = videoRef.current;
    if (!video) return undefined;

    let cancelled = false;

    const pauseProgrammatically = () => {
      if (!video || video.paused) return;
      programmaticPauseRef.current = true;
      video.pause();
    };

    const tryAutoplay = async () => {
      if (cancelled || !video || manualPauseRef.current || playPendingRef.current || !video.paused) return;
      playPendingRef.current = true;
      try {
        if (!primary) {
          video.muted = true;
          try {
            await video.play();
          } catch {
            // Ignore transient abort before media buffers.
          }
          return;
        }

        // First try unmuted autoplay with audio enabled.
        video.muted = false;
        video.volume = 1;
        try {
          await video.play();
          if (!cancelled) {
            awaitingAudioUnlockRef.current = false;
            setAudioBlocked(false);
          }
        } catch (err) {
          if (cancelled || video.error) return;
          if (err?.name !== 'NotAllowedError') {
            // Transient AbortError while media loads — do not mute; canplay/loadeddata will retry.
            return;
          }
          // Browser policy blocked unmuted autoplay before a user gesture:
          // keep video autoplaying muted and unmute automatically on first interaction.
          video.muted = true;
          awaitingAudioUnlockRef.current = true;
          setAudioBlocked(true);
          try {
            await video.play();
          } catch {
            // Ignore if aborted during rapid scroll/reload.
          }
        }
      } finally {
        playPendingRef.current = false;
      }
    };

    const onMediaPlayable = () => {
      if (inViewRef.current && video.paused && !manualPauseRef.current) {
        tryAutoplay();
      }
    };
    video.addEventListener('loadeddata', onMediaPlayable);
    video.addEventListener('canplay', onMediaPlayable);

    const unlockAudioOnGesture = () => {
      if (!primary || !awaitingAudioUnlockRef.current || !video) return;
      awaitingAudioUnlockRef.current = false;
      video.muted = false;
      video.volume = 1;
      setAudioBlocked(false);
      if (inViewRef.current && video.paused && !manualPauseRef.current) {
        video.play().catch(() => { });
      }
    };

    const gestureEvents = ['pointerdown', 'touchstart', 'keydown', 'click'];
    if (primary) {
      gestureEvents.forEach((evt) =>
        window.addEventListener(evt, unlockAudioOnGesture, { capture: true, passive: true }),
      );
    }

    const onOtherPlay = (event) => {
      if (event.detail?.file !== file && !video.paused) {
        pauseProgrammatically();
      }
    };
    window.addEventListener(VIDEO_PLAY_EVENT, onOtherPlay);

    const observer = new IntersectionObserver(
      ([entry]) => {
        inViewRef.current = entry.isIntersecting;
        if (!entry.isIntersecting) {
          if (!document.fullscreenElement && !video.paused) {
            pauseProgrammatically();
          }
        } else if (!manualPauseRef.current && video.paused) {
          tryAutoplay();
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(video);

    if (inViewRef.current) {
      tryAutoplay();
    }

    return () => {
      cancelled = true;
      playPendingRef.current = false;
      video.removeEventListener('loadeddata', onMediaPlayable);
      video.removeEventListener('canplay', onMediaPlayable);
      window.removeEventListener(VIDEO_PLAY_EVENT, onOtherPlay);
      if (primary) {
        gestureEvents.forEach((evt) =>
          window.removeEventListener(evt, unlockAudioOnGesture, { capture: true }),
        );
      }
      observer.disconnect();
      pauseProgrammatically();
    };
  }, [activated, file, primary, reloadKey, useLocalFallback]);

  const handleUnmuteClick = () => {
    const video = videoRef.current;
    if (!video) return;
    awaitingAudioUnlockRef.current = false;
    manualPauseRef.current = false;
    video.muted = false;
    video.volume = 1;
    setAudioBlocked(false);
    video.play().catch(() => { });
  };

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
    if (!useLocalFallback && hasExternalMediaBase()) {
      setUseLocalFallback(true);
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
    manualPauseRef.current = false;
    setError(false);
    setReloadKey((k) => k + 1);
  };

  return <div className="lp-film" ref={wrapRef}>
    {!activated ? (
      <div className="lp-film-poster-btn" aria-label={label}>
        <img
          src={posterSrc}
          alt={label}
          width={dims.width}
          height={dims.height}
          loading="lazy"
          decoding="async"
          onError={() => {
            if (!useLocalFallback && hasExternalMediaBase()) setUseLocalFallback(true);
          }}
        />
      </div>
    ) : (
      <>
        <video
          key={`${file}-${useLocalFallback ? 'local' : 'cdn'}-${reloadKey}`}
          ref={videoRef}
          controls
          playsInline
          autoPlay={!primary}
          loop
          muted={!primary}
          preload={primary ? 'auto' : 'metadata'}
          aria-label={label}
          width={dims.width}
          height={dims.height}
          src={videoSrc}
          poster={posterSrc}
          onPlay={() => {
            manualPauseRef.current = false;
            window.dispatchEvent(new CustomEvent(VIDEO_PLAY_EVENT, { detail: { file } }));
          }}
          onPause={() => {
            if (programmaticPauseRef.current) {
              programmaticPauseRef.current = false;
              return;
            }
            if (inViewRef.current && !document.hidden) {
              manualPauseRef.current = true;
            }
          }}
          onVolumeChange={(event) => {
            if (primary && !event.currentTarget.muted) {
              awaitingAudioUnlockRef.current = false;
              setAudioBlocked(false);
            }
          }}
          onLoadedMetadata={handleMediaReady}
          onLoadedData={handleMediaReady}
          onCanPlay={handleMediaReady}
          onPlaying={handleMediaReady}
          onError={handleMediaError}
        />
        {primary && audioBlocked && !error && (
          <button
            type="button"
            className="lp-film-unmute"
            onClick={handleUnmuteClick}
            aria-label="Aktifkan suara video panoramik"
          >
            <Volume2 size={17} strokeWidth={2} aria-hidden="true" />
            <span>Aktifkan suara</span>
          </button>
        )}
      </>
    )}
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

const BELOW_FOLD_HASHES = new Set(['dokter', 'mahasiswa', 'dampak', 'tim', 'pengalaman', 'faq']);

export default function Landing() {
  const belowFoldRef = useRef(null);
  const [mountBelowFold, setMountBelowFold] = useState(() => {
    if (typeof window === 'undefined') return false;
    return BELOW_FOLD_HASHES.has(window.location.hash.slice(1));
  });

  useEffect(() => {
    if (mountBelowFold) return undefined;
    const enable = () => setMountBelowFold(true);
    const onHash = () => {
      if (BELOW_FOLD_HASHES.has(window.location.hash.slice(1))) enable();
    };
    const onScroll = () => {
      if (window.scrollY > 80) enable();
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('scroll', onScroll, { passive: true });
    let observer;
    if (belowFoldRef.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) {
            enable();
            observer.disconnect();
          }
        },
        { rootMargin: '320px 0px' },
      );
      observer.observe(belowFoldRef.current);
    }
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('scroll', onScroll);
      observer?.disconnect();
    };
  }, [mountBelowFold]);

  const pendingTargetRef = useRef(null);

  const handleJumpChapter = (id) => {
    const existing = document.getElementById(id);
    if (existing) {
      if (window.location.hash !== `#${id}`) {
        window.history.replaceState(null, '', `#${id}`);
      }
      existing.scrollIntoView({ behavior: 'smooth' });
      return true;
    }
    if (BELOW_FOLD_HASHES.has(id)) {
      pendingTargetRef.current = id;
      if (window.location.hash !== `#${id}`) {
        window.history.replaceState(null, '', `#${id}`);
      }
      setMountBelowFold(true);
      return true;
    }
    return false;
  };

  useEffect(() => {
    const target = pendingTargetRef.current || window.location.hash.slice(1);
    if (!target || !mountBelowFold) return undefined;
    if (!chapters.some(([id]) => id === target) && !BELOW_FOLD_HASHES.has(target)) return undefined;

    let attempts = 0;
    let rafId = 0;
    const tryScroll = () => {
      const el = document.getElementById(target);
      if (el) {
        pendingTargetRef.current = null;
        el.scrollIntoView({ behavior: 'smooth' });
        return;
      }
      if (attempts < 45) {
        attempts += 1;
        rafId = window.requestAnimationFrame(tryScroll);
      }
    };
    rafId = window.requestAnimationFrame(tryScroll);
    return () => window.cancelAnimationFrame(rafId);
  }, [mountBelowFold]);

  const heroStyle = { '--lp-jaw-bg': `url('${publicMediaUrl('films/jaw.webp')}')` };

  return <main className="landing" lang="id">
    <section id="radiografi" style={heroStyle}>
      <Navigation onJumpChapter={handleJumpChapter} />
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
    <div ref={belowFoldRef}>
      {mountBelowFold ? (
        <Suspense
          fallback={
            <div className="lp-section-skeleton" role="status" aria-live="polite" aria-busy="true">
              <div className="lp-section-skeleton-card">
                <p className="lp-section-skeleton-title">Memuat bagian alur kolaborasi &amp; tim dokter</p>
                <div className="lp-section-skeleton-track" aria-hidden="true">
                  <div className="lp-section-skeleton-bar" />
                </div>
              </div>
            </div>
          }
        >
          <LandingWorkflow3D />
          <LandingMetrics />
          <LandingTeam />
          <Experiences />
          <LandingFooter />
        </Suspense>
      ) : (
        <div className="lp-section-skeleton" aria-hidden="true" />
      )}
    </div>
  </main>;
}
