import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Pause, Play, Plus, X } from 'lucide-react';
import { http } from '../utils/httpClient';

const roles = { dentist: 'Dokter gigi', student: 'Mahasiswa' };

function getInitials(name = '') {
  const parts = String(name)
    .replace(/^(drg\.?|dr\.?)\s+/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return 'XC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function Experiences() {
  const [stories, setStories] = useState(null);
  const [failed, setFailed] = useState(false);
  const [role, setRole] = useState('dentist');
  const [status, setStatus] = useState('');
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const dialog = useRef(null);
  const viewportRef = useRef(null);
  const trackRef = useRef(null);
  const refreshRef = useRef(null);

  const offsetRef = useRef(0);
  const velocityRef = useRef(0);
  const dragRef = useRef({ active: false, pointerId: null, startX: 0, lastX: 0, moved: false });

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function refresh(force = false) {
      if (pending || (!force && document.hidden)) return;
      pending = true;
      try {
        const { data } = await http.get('/experiences', { signal: controller.signal, timeout: 8000 });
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
    const interval = window.setInterval(() => refresh(false), 5000);
    const onVisibility = () => refresh(false);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      refreshRef.current = null;
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Build enough seamless repetitions so even 1-2 real stories fill wide viewports cleanly
  const { setItems, loopItems } = useMemo(() => {
    if (!stories?.length) return { setItems: [], loopItems: [] };
    const indexed = stories.map((item, idx) => ({ ...item, idx }));
    const repeatsPerHalf = Math.max(1, Math.ceil(6 / indexed.length));
    const singleHalf = [];
    for (let r = 0; r < repeatsPerHalf; r += 1) {
      for (const item of indexed) {
        singleHalf.push({ ...item, copy: r });
      }
    }
    return {
      setItems: singleHalf,
      loopItems: [
        ...singleHalf.map((it) => ({ ...it, half: 0 })),
        ...singleHalf.map((it) => ({ ...it, half: 1 })),
      ],
    };
  }, [stories]);

  // Smooth rAF continuous kinetic glide + drag inertia + directional step nudges
  useEffect(() => {
    if (!loopItems.length) return;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const track = trackRef.current;
      if (track) {
        const halfWidth = track.scrollWidth / 2;
        if (halfWidth > 0) {
          if (!dragRef.current.active) {
            const autoSpeed = paused || hovered || reducedMotion ? 0 : 34;
            offsetRef.current += (autoSpeed + velocityRef.current) * dt;
            velocityRef.current *= Math.pow(0.04, dt);
            if (Math.abs(velocityRef.current) < 0.5) velocityRef.current = 0;
          }
          // Wrap smoothly within [0, halfWidth)
          offsetRef.current = ((offsetRef.current % halfWidth) + halfWidth) % halfWidth;
          track.style.transform = `translate3d(${-offsetRef.current.toFixed(2)}px, 0, 0)`;
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [loopItems.length, paused, hovered, reducedMotion]);

  function onPointerDown(event) {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    dragRef.current = {
      active: true,
      pointerId: event.pointerId,
      startX: event.clientX,
      lastX: event.clientX,
      moved: false,
    };
    velocityRef.current = 0;
    viewport.setPointerCapture?.(event.pointerId);
    viewport.classList.add('is-dragging');
  }

  function onPointerMove(event) {
    if (!dragRef.current.active) return;
    const dx = event.clientX - dragRef.current.lastX;
    dragRef.current.lastX = event.clientX;
    if (Math.abs(event.clientX - dragRef.current.startX) > 4) {
      dragRef.current.moved = true;
    }
    offsetRef.current -= dx;
    velocityRef.current = Math.max(-900, Math.min(900, -dx * 22));
  }

  function onPointerEnd(event) {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    viewportRef.current?.releasePointerCapture?.(event.pointerId);
    viewportRef.current?.classList.remove('is-dragging');
  }

  function stepRibbon(direction) {
    // Smooth impulse of ~1 card width in chosen direction
    velocityRef.current = direction * 760;
  }

  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setStatus('sending');
    try {
      const response = await http.post('/experiences', {
        role, name: fields.get('name'), story: fields.get('story'), email: fields.get('email'),
      }, { timeout: 10000 });
      if (response.status !== 204) throw new Error('Unexpected response');
      setStatus('saved');
      refreshRef.current?.(true);
    } catch (error) {
      setStatus(error.response?.status === 400 ? 'invalid' : 'error');
    }
  }

  function open(selectedRole) {
    setRole(selectedRole);
    setStatus('');
    dialog.current.showModal();
  }

  return (
    <section id="pengalaman" className="lp-experiences" aria-labelledby="experience-heading">
      <div className="lp-wrap lp-exp-header">
        <div className="lp-exp-copy">
          <p className="lp-exp-kicker">
            <span aria-hidden="true" />
            Suara klinisi &amp; mahasiswa
          </p>
          <h2 id="experience-heading">Pengalaman dokter gigi dan mahasiswa</h2>
          <p className="lp-exp-lead">
            Cerita nyata dari pengguna Serene X-Core saat membaca radiografi, merencanakan implan,
            dan meninjau kasus bersama DPJP.
          </p>
        </div>

        <div className="lp-exp-toolbar">
          <div className="lp-story-actions">
            <button type="button" className="lp-exp-btn-primary" onClick={() => open('dentist')}>
              <Plus size={16} strokeWidth={2} aria-hidden="true" />
              Cerita dokter gigi
            </button>
            <button type="button" className="lp-exp-btn-secondary" onClick={() => open('student')}>
              <Plus size={16} strokeWidth={2} aria-hidden="true" />
              Cerita mahasiswa
            </button>
          </div>

          {!!stories?.length && (
            <div className="lp-story-controls" role="group" aria-label="Kontrol kartu cerita">
              <button
                type="button"
                className="lp-exp-icon-btn"
                onClick={() => stepRibbon(-1)}
                aria-label="Geser ke kiri"
              >
                <ArrowLeft size={16} strokeWidth={1.9} />
              </button>
              <button
                type="button"
                className="lp-exp-icon-btn"
                onClick={() => setPaused((p) => !p)}
                aria-label={paused ? 'Putar animasi kartu' : 'Jeda animasi kartu'}
                aria-pressed={paused}
              >
                {paused ? <Play size={15} strokeWidth={2} /> : <Pause size={15} strokeWidth={2} />}
              </button>
              <button
                type="button"
                className="lp-exp-icon-btn"
                onClick={() => stepRibbon(1)}
                aria-label="Geser ke kanan"
              >
                <ArrowRight size={16} strokeWidth={1.9} />
              </button>
            </div>
          )}
        </div>
      </div>

      {!stories?.length && (
        <div className="lp-wrap">
          <p className="lp-story-empty" role="status">
            {failed
              ? 'Cerita belum bisa dimuat. Halaman akan mencoba lagi.'
              : stories
                ? 'Belum ada cerita yang diterbitkan.'
                : 'Memuat cerita…'}
          </p>
        </div>
      )}

      {!!loopItems.length && (
        <div
          ref={viewportRef}
          className="lp-marquee-viewport"
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => {
            setHovered(false);
            if (dragRef.current.active) {
              dragRef.current.active = false;
              viewportRef.current?.classList.remove('is-dragging');
            }
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          aria-label="Daftar cerita pengguna"
        >
          <ul className="lp-marquee-track" ref={trackRef}>
            {loopItems.map((item) => {
              const isOriginal = item.half === 0 && item.copy === 0;
              const isDentist = item.role === 'dentist';
              const num = String(item.idx + 1).padStart(2, '0');
              return (
                <li
                  key={`${item.half}-${item.copy}-${item.idx}-${item.name}`}
                  className="lp-story-card"
                  aria-hidden={isOriginal ? undefined : 'true'}
                >
                  <div className="lp-story-card-top">
                    <span className="lp-story-index">{num}</span>
                    <span className={`lp-story-role ${isDentist ? 'is-dentist' : 'is-student'}`}>
                      <i aria-hidden="true" />
                      {roles[item.role] || item.role}
                    </span>
                  </div>

                  <blockquote className="lp-story-quote">
                    <span className="lp-story-mark" aria-hidden="true">“</span>
                    {item.story}
                  </blockquote>

                  <footer className="lp-story-author">
                    <span className={`lp-story-avatar ${isDentist ? 'is-dentist' : 'is-student'}`} aria-hidden="true">
                      {getInitials(item.name)}
                    </span>
                    <div>
                      <strong>{item.name}</strong>
                      <span>{roles[item.role] || item.role}</span>
                    </div>
                  </footer>
                </li>
              );
            })}
          </ul>
          <p className="lp-marquee-hint">
            Arahkan kursor untuk membaca atau seret kartu untuk menelusuri · {setItems.length > 0 ? `${stories.length} cerita terbit` : ''}
          </p>
        </div>
      )}

      <dialog
        ref={dialog}
        aria-labelledby="story-form-heading"
        onCancel={(event) => {
          if (status === 'sending') event.preventDefault();
        }}
      >
        <div className="lp-dialog-head">
          <div>
            <p className="lp-dialog-kicker">{roles[role]}</p>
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
          <form onSubmit={submit} key={role}>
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
