import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { API_BASE_URL } from '../config/api';

const EXPERIENCES_URL = `${(API_BASE_URL || '').replace(/\/+$/, '')}/api/v1/experiences`;

const roles = { dentist: 'Dokter gigi', student: 'Mahasiswa' };

const REEL_ROWS = [
  { id: 'r0', dir: -1, speed: 1.0, drift: 16, phase: 0 },
  { id: 'r1', dir: 1, speed: 0.88, drift: 14, phase: 160 },
  { id: 'r2', dir: -1, speed: 1.12, drift: 18, phase: 80 },
  { id: 'r3', dir: 1, speed: 0.94, drift: 15, phase: 220 },
  { id: 'r4', dir: -1, speed: 1.04, drift: 17, phase: 40 },
];

export default function Experiences() {
  const [stories, setStories] = useState(null);
  const [failed, setFailed] = useState(false);
  const [role, setRole] = useState('dentist');
  const [status, setStatus] = useState('');
  const [hovered, setHovered] = useState(false);
  const [inViewport, setInViewport] = useState(false);
  const [hasEntered, setHasEntered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const sectionRef = useRef(null);
  const rowRefs = useRef([]);
  const halfWidthsRef = useRef([]);
  const dialog = useRef(null);
  const refreshRef = useRef(null);

  const driftRef = useRef(0);
  const scrollSmoothRef = useRef(0);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    const node = sectionRef.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setInViewport(entry.isIntersecting);
        if (entry.isIntersecting) setHasEntered(true);
      },
      { rootMargin: '260px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!hasEntered) return undefined;
    const controller = new AbortController();
    let pending = false;
    async function refresh(force = false) {
      if (pending || (!force && (document.hidden || !inViewport))) return;
      pending = true;
      try {
        const res = await fetch(EXPERIENCES_URL, {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) throw new Error('Invalid response');
        const data = await res.json();
        if (!Array.isArray(data)) throw new Error('Invalid response');
        setStories(data);
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        pending = false;
      }
    }
    refreshRef.current = refresh;
    refresh(true);
    const interval = window.setInterval(() => refresh(false), 15000);
    const onVisibility = () => refresh(false);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      refreshRef.current = null;
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [hasEntered, inViewport]);

  // Build 5 seamless full-bleed reel rows with staggered story order
  const rowTracks = useMemo(() => {
    if (!stories?.length) return [];
    const indexed = stories.map((item, idx) => ({ ...item, idx }));
    const repeatsPerHalf = Math.max(1, Math.ceil(6 / indexed.length));

    return REEL_ROWS.map((rowCfg, rowIdx) => {
      const shift = rowIdx % indexed.length;
      const rotated = shift > 0 ? [...indexed.slice(shift), ...indexed.slice(0, shift)] : indexed;
      const half = [];
      for (let r = 0; r < repeatsPerHalf; r += 1) {
        for (const item of rotated) {
          half.push({ ...item, copy: r });
        }
      }
      return {
        ...rowCfg,
        items: [
          ...half.map((it) => ({ ...it, half: 0 })),
          ...half.map((it) => ({ ...it, half: 1 })),
        ],
      };
    });
  }, [stories]);

  // Cache halfWidth via ResizeObserver so the animation loop never forces layout reflows.
  useEffect(() => {
    if (!rowTracks.length) return undefined;
    const measure = () => {
      halfWidthsRef.current = REEL_ROWS.map((_, idx) => {
        const el = rowRefs.current[idx];
        return el ? el.scrollWidth / 2 : 0;
      });
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro && sectionRef.current) ro.observe(sectionRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [rowTracks.length]);

  // Run scroll-coupled opposing multi-row glide only while the section is near/in viewport.
  useEffect(() => {
    if (!rowTracks.length || !inViewport) return undefined;
    let rafId = 0;
    let lastNow = performance.now();

    const tick = (now) => {
      const dt = Math.min(0.05, (now - lastNow) / 1000);
      lastNow = now;

      const section = sectionRef.current;
      if (section) {
        const rect = section.getBoundingClientRect();
        const vh = window.innerHeight || 900;
        const totalTravel = rect.height + vh;
        const progress = totalTravel > 0 ? Math.max(0, Math.min(1, (vh - rect.top) / totalTravel)) : 0.5;
        const scrollTarget = reducedMotion ? 0 : progress * 540;
        scrollSmoothRef.current += (scrollTarget - scrollSmoothRef.current) * Math.min(1, dt * 8);

        if (!hovered && !reducedMotion) {
          driftRef.current += dt;
        }

        for (let i = 0; i < REEL_ROWS.length; i += 1) {
          const el = rowRefs.current[i];
          const halfWidth = halfWidthsRef.current[i] || 0;
          if (!el || halfWidth <= 0) continue;
          const cfg = REEL_ROWS[i];
          const raw = scrollSmoothRef.current * cfg.speed + driftRef.current * cfg.drift + cfg.phase;
          const wrapped = ((raw % halfWidth) + halfWidth) % halfWidth;
          const tx = cfg.dir < 0 ? -wrapped : wrapped - halfWidth;
          el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0)`;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [rowTracks.length, hovered, reducedMotion, inViewport]);

  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setStatus('sending');
    try {
      const response = await fetch(EXPERIENCES_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          role,
          name: fields.get('name'),
          story: fields.get('story'),
          email: fields.get('email'),
        }),
      });
      if (response.status === 400) {
        setStatus('invalid');
        return;
      }
      if (response.status !== 204) throw new Error('Unexpected response');
      setStatus('saved');
      refreshRef.current?.(true);
    } catch {
      setStatus('error');
    }
  }

  function openModal() {
    setStatus('');
    dialog.current.showModal();
  }

  return (
    <section
      id="pengalaman"
      ref={sectionRef}
      className="lp-experiences"
      aria-labelledby="experience-heading"
    >
      {!stories?.length ? (
        <div className="lp-wrap lp-exp-empty-wrap">
          <div className="lp-exp-head">
            <p className="lp-exp-kicker">
              <span aria-hidden="true" />
              Pengalaman pengguna
            </p>
            <h2 id="experience-heading">Pengalaman dokter gigi dan mahasiswa</h2>
          </div>
          <p className="lp-story-empty" role="status">
            {failed
              ? 'Cerita belum bisa dimuat. Halaman akan mencoba lagi.'
              : stories
                ? 'Belum ada cerita yang diterbitkan.'
                : 'Memuat cerita…'}
          </p>
        </div>
      ) : (
        <>
          <div
            className="lp-reels-wall"
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            aria-label="Galeri cerita pengguna Serene X-Core"
          >
            <div className="lp-reels-tilt">
              {rowTracks.map((row, rowIdx) => (
                <ul
                  key={row.id}
                  className="lp-reel-row"
                  ref={(el) => {
                    rowRefs.current[rowIdx] = el;
                  }}
                  aria-hidden={rowIdx === 0 ? undefined : 'true'}
                >
                  {row.items.map((item) => {
                    const isOriginal = rowIdx === 0 && item.half === 0 && item.copy === 0;
                    return (
                      <li
                        key={`${row.id}-${item.half}-${item.copy}-${item.idx}-${item.name}`}
                        className="lp-reel-card"
                        aria-hidden={isOriginal ? undefined : 'true'}
                      >
                        <blockquote className="lp-reel-quote">{item.story}</blockquote>
                        <footer className="lp-reel-author">
                          <strong>{item.name}</strong>
                          <span>{roles[item.role] || item.role}</span>
                        </footer>
                      </li>
                    );
                  })}
                </ul>
              ))}
            </div>
          </div>

          <div className="lp-reels-scrim" aria-hidden="true" />

          <div className="lp-exp-overlay">
            <div className="lp-exp-head">
              <p className="lp-exp-kicker">
                <span aria-hidden="true" />
                Pengalaman pengguna
              </p>
              <h2 id="experience-heading">Pengalaman dokter gigi dan mahasiswa</h2>
            </div>
          </div>
        </>
      )}

      <button type="button" className="lp-exp-cta" onClick={openModal}>
        <Plus size={16} strokeWidth={2} aria-hidden="true" />
        <span>Isi form pengalaman</span>
      </button>

      <dialog
        ref={dialog}
        aria-labelledby="story-form-heading"
        onCancel={(event) => {
          if (status === 'sending') event.preventDefault();
        }}
      >
        <div className="lp-dialog-head">
          <div>
            <p className="lp-dialog-kicker">Pengalaman pengguna</p>
            <h3 id="story-form-heading">Bagikan pengalaman Anda</h3>
          </div>
          <button
            type="button"
            className="lp-story-close"
            disabled={status === 'sending'}
            onClick={() => dialog.current.close()}
            aria-label="Tutup formulir"
          >
            <X size={18} />
          </button>
        </div>
        {status === 'saved' ? (
          <div className="lp-dialog-done" role="status">
            <p>Cerita Anda berhasil diterbitkan dan langsung ditampilkan di halaman ini.</p>
            <button type="button" onClick={() => dialog.current.close()}>
              Selesai
            </button>
          </div>
        ) : (
          <form onSubmit={submit}>
            <fieldset className="lp-role-switch">
              <legend>Peran Anda</legend>
              <div className="lp-role-options">
                <button
                  type="button"
                  className={role === 'dentist' ? 'is-active' : undefined}
                  onClick={() => setRole('dentist')}
                  aria-pressed={role === 'dentist'}
                >
                  Dokter gigi
                </button>
                <button
                  type="button"
                  className={role === 'student' ? 'is-active' : undefined}
                  onClick={() => setRole('student')}
                  aria-pressed={role === 'student'}
                >
                  Mahasiswa
                </button>
              </div>
            </fieldset>
            <label>
              Nama yang ditampilkan
              <input name="name" autoComplete="name" required maxLength={80} placeholder="mis. drg. Nadia Putri" />
            </label>
            <label>
              Email
              <input name="email" type="email" autoComplete="email" maxLength={254} required placeholder="nama@klinik.id" />
            </label>
            <label>
              Pengalaman Anda
              <textarea name="story" rows={4} required maxLength={500} placeholder="Tulis pengalaman Anda menggunakan Serene X-Core…" />
            </label>
            <p className="lp-dialog-note">
              Email bersifat privat dan tidak ditampilkan. Jangan sertakan informasi pasien.
            </p>
            <button type="submit" disabled={status === 'sending'}>
              {status === 'sending' ? 'Mengirim…' : 'Terbitkan cerita'}
            </button>
            {status === 'invalid' && (
              <p className="lp-dialog-error" role="alert">
                Masukkan nama, email yang valid, dan cerita Anda.
              </p>
            )}
            {status === 'error' && (
              <p className="lp-dialog-error" role="alert">
                Layanan cerita belum tersedia. Isian Anda masih ada, silakan coba lagi nanti.
              </p>
            )}
          </form>
        )}
      </dialog>
    </section>
  );
}
