import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Pause, Play, Plus, X } from 'lucide-react';
import { http } from '../utils/httpClient';

const roles = { dentist: 'Dokter gigi', student: 'Mahasiswa' };

export default function Experiences() {
  const [stories, setStories] = useState(null);
  const [failed, setFailed] = useState(false);
  const [role, setRole] = useState('dentist');
  const [status, setStatus] = useState('');
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [activeSlot, setActiveSlot] = useState(0);

  const dialog = useRef(null);
  const stageRef = useRef(null);
  const cardRefs = useRef([]);
  const refreshRef = useRef(null);

  // Momentum Ring physics state (degrees)
  const angleRef = useRef(0);
  const velocityRef = useRef(0);
  const targetAngleRef = useRef(null);
  const lastActiveSlotRef = useRef(0);
  const dragRef = useRef({
    active: false,
    pointerId: null,
    startX: 0,
    lastX: 0,
    lastTime: 0,
    moved: false,
  });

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

  // Build a balanced cylindrical ring (minimum 6 slots so curvature & side cards always look full)
  const ringItems = useMemo(() => {
    if (!stories?.length) return [];
    const base = stories.map((item, idx) => ({ ...item, storyIndex: idx }));
    const minSlots = 6;
    const repeats = Math.max(1, Math.ceil(minSlots / base.length));
    const slots = [];
    for (let r = 0; r < repeats; r += 1) {
      for (const item of base) {
        slots.push({ ...item, copy: r, slotIndex: slots.length });
      }
    }
    return slots;
  }, [stories]);

  const slotCount = ringItems.length;
  const stepDeg = slotCount > 0 ? 360 / slotCount : 60;

  const spinBySlots = useCallback(
    (deltaSlots) => {
      if (!slotCount) return;
      const baseAngle =
        targetAngleRef.current !== null ? targetAngleRef.current : Math.round(angleRef.current / stepDeg) * stepDeg;
      targetAngleRef.current = baseAngle + deltaSlots * stepDeg;
      // Inject crisp angular kick so the ring blurs momentarily as it spins before clicking into place
      velocityRef.current += deltaSlots * Math.min(260, stepDeg * 3.8);
    },
    [slotCount, stepDeg],
  );

  // Auto-advance ring smoothly one slot every 4.2s when idle
  useEffect(() => {
    if (!slotCount || paused || hovered || reducedMotion) return;
    const timer = window.setInterval(() => {
      if (!dragRef.current.active && !document.hidden) {
        spinBySlots(1);
      }
    }, 4200);
    return () => window.clearInterval(timer);
  }, [slotCount, paused, hovered, reducedMotion, spinBySlots]);

  // Momentum + velocity motion-blur + magnetic detent spring-snap loop
  useEffect(() => {
    if (!slotCount) return;
    let rafId = 0;
    let lastNow = performance.now();

    const applyRingTransforms = (angle, speedDegPerSec) => {
      const stage = stageRef.current;
      const stageWidth = stage ? stage.clientWidth : 1200;
      const isCompact = stageWidth < 720;
      const radiusX = isCompact ? Math.min(stageWidth * 0.62, 260) : Math.min(stageWidth * 0.56, 760);
      const radiusZ = isCompact ? 180 : 320;
      const spinBlur = reducedMotion ? 0 : Math.min(5.2, Math.abs(speedDegPerSec) * 0.015);

      let nearestIdx = 0;
      let bestCos = -2;

      for (let i = 0; i < slotCount; i += 1) {
        const el = cardRefs.current[i];
        if (!el) continue;

        let relDeg = ((i * stepDeg - angle) % 360 + 540) % 360 - 180;
        const rad = (relDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);

        if (cos > bestCos) {
          bestCos = cos;
          nearestIdx = i;
        }

        const depth = (cos + 1) / 2; // 1 at front center, 0 at rear
        const x = sin * radiusX;
        const z = (cos - 1) * radiusZ;
        const rotY = -relDeg * (isCompact ? 0.28 : 0.42);
        const scale = 0.76 + 0.24 * Math.pow(depth, 1.1);
        const opacity = cos < -0.25 ? 0 : Math.max(0, Math.min(1, Math.pow(depth, 1.35)));
        const depthBlur = reducedMotion ? 0 : Math.max(0, (1 - depth) * 1.8);
        const totalBlur = spinBlur + depthBlur;

        el.style.transform = `translate3d(${x.toFixed(2)}px, 0px, ${z.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
        el.style.opacity = opacity.toFixed(3);
        el.style.zIndex = String(Math.round(depth * 100));
        el.style.pointerEvents = cos > 0.15 ? 'auto' : 'none';
        el.style.filter = totalBlur > 0.12 ? `blur(${totalBlur.toFixed(2)}px)` : 'none';
        el.classList.toggle('is-center', Math.abs(relDeg) < stepDeg * 0.36);
      }

      if (nearestIdx !== lastActiveSlotRef.current) {
        lastActiveSlotRef.current = nearestIdx;
        setActiveSlot(nearestIdx);
      }
    };

    const tick = (now) => {
      const dt = Math.min(0.05, (now - lastNow) / 1000);
      lastNow = now;

      if (!dragRef.current.active) {
        if (targetAngleRef.current !== null) {
          // Critically-damped detent spring toward clicked/snapped target slot
          const diff = targetAngleRef.current - angleRef.current;
          const springAccel = diff * 195 - velocityRef.current * 22;
          velocityRef.current += springAccel * dt;
          angleRef.current += velocityRef.current * dt;

          if (Math.abs(diff) < 0.08 && Math.abs(velocityRef.current) < 0.35) {
            angleRef.current = targetAngleRef.current;
            velocityRef.current = 0;
            targetAngleRef.current = null;
          }
        } else if (Math.abs(velocityRef.current) > 0.2) {
          // Free momentum coasting after flick
          angleRef.current += velocityRef.current * dt;
          velocityRef.current *= Math.pow(0.08, dt);

          // Engage magnetic detent click once angular speed slows under threshold
          if (Math.abs(velocityRef.current) < 42) {
            const snapped = Math.round(angleRef.current / stepDeg) * stepDeg;
            targetAngleRef.current = snapped;
          }
        }
      }

      applyRingTransforms(angleRef.current, velocityRef.current);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [slotCount, stepDeg, reducedMotion]);

  function onPointerDown(event) {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const stage = stageRef.current;
    if (!stage) return;
    targetAngleRef.current = null;
    velocityRef.current = 0;
    dragRef.current = {
      active: true,
      pointerId: event.pointerId,
      startX: event.clientX,
      lastX: event.clientX,
      lastTime: performance.now(),
      moved: false,
    };
    stage.setPointerCapture?.(event.pointerId);
    stage.classList.add('is-dragging');
  }

  function onPointerMove(event) {
    if (!dragRef.current.active) return;
    const now = performance.now();
    const dx = event.clientX - dragRef.current.lastX;
    const dt = Math.max(0.004, (now - dragRef.current.lastTime) / 1000);
    dragRef.current.lastX = event.clientX;
    dragRef.current.lastTime = now;

    if (Math.abs(event.clientX - dragRef.current.startX) > 6) {
      dragRef.current.moved = true;
    }

    const degDelta = -dx * 0.24;
    angleRef.current += degDelta;
    velocityRef.current = Math.max(-680, Math.min(680, degDelta / dt));
  }

  function onPointerEnd(event) {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    stageRef.current?.releasePointerCapture?.(event.pointerId);
    stageRef.current?.classList.remove('is-dragging');

    // If user barely flicked, snap directly to nearest detent slot
    if (Math.abs(velocityRef.current) < 48) {
      targetAngleRef.current = Math.round(angleRef.current / stepDeg) * stepDeg;
    }
  }

  function focusSlot(slotIdx) {
    if (dragRef.current.moved) return;
    let relDeg = ((slotIdx * stepDeg - angleRef.current) % 360 + 540) % 360 - 180;
    if (Math.abs(relDeg) < 1) return;
    targetAngleRef.current = angleRef.current + relDeg;
    velocityRef.current = Math.sign(relDeg) * Math.min(280, Math.abs(relDeg) * 3.5);
  }

  function onStageKeyDown(event) {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      spinBySlots(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      spinBySlots(-1);
    }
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

  const activeStoryIndex = ringItems[activeSlot]?.storyIndex ?? 0;

  return (
    <section id="pengalaman" className="lp-experiences" aria-labelledby="experience-heading">
      <div className="lp-wrap lp-exp-header">
        <div className="lp-exp-copy">
          <p className="lp-exp-kicker">
            <span aria-hidden="true" />
            Pengalaman pengguna
          </p>
          <h2 id="experience-heading">Pengalaman dokter gigi dan mahasiswa</h2>
          <p className="lp-exp-lead">
            Cerita dari pengguna Serene X-Core saat membaca radiografi, merencanakan perawatan,
            dan meninjau kasus bersama DPJP.
          </p>
        </div>

        <div className="lp-exp-toolbar">
          <div className="lp-story-actions">
            <button type="button" className="lp-exp-btn-primary" onClick={() => open('dentist')}>
              <Plus size={16} strokeWidth={2} aria-hidden="true" />
              Isi form dokter gigi
            </button>
            <button type="button" className="lp-exp-btn-secondary" onClick={() => open('student')}>
              <Plus size={16} strokeWidth={2} aria-hidden="true" />
              Isi form mahasiswa
            </button>
          </div>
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

      {!!ringItems.length && (
        <div className="lp-ring-shell">
          <div
            ref={stageRef}
            className="lp-ring-stage"
            tabIndex={0}
            role="region"
            aria-roledescription="carousel"
            aria-label="Cincin cerita pengguna Serene X-Core"
            onKeyDown={onStageKeyDown}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => {
              setHovered(false);
              if (dragRef.current.active) {
                dragRef.current.active = false;
                stageRef.current?.classList.remove('is-dragging');
                targetAngleRef.current = Math.round(angleRef.current / stepDeg) * stepDeg;
              }
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
          >
            <div className="lp-ring-track">
              {ringItems.map((item, idx) => {
                const isOriginal = item.copy === 0;
                const isDentist = item.role === 'dentist';
                return (
                  <article
                    key={`${item.copy}-${item.storyIndex}-${item.name}`}
                    ref={(el) => {
                      cardRefs.current[idx] = el;
                    }}
                    className={`lp-story-card ${isDentist ? 'is-dentist' : 'is-student'}`}
                    aria-hidden={isOriginal ? undefined : 'true'}
                    onClick={() => focusSlot(idx)}
                  >
                    <div className="lp-story-top">
                      <span className={`lp-story-pill ${isDentist ? 'is-dentist' : 'is-student'}`}>
                        {roles[item.role] || item.role}
                      </span>
                      <span className="lp-story-brand">Serene X-Core</span>
                    </div>

                    <div className="lp-story-body">
                      <blockquote className="lp-story-quote">{item.story}</blockquote>
                    </div>

                    <footer className="lp-story-author">
                      <strong>{item.name}</strong>
                      <span>{roles[item.role] || item.role}</span>
                    </footer>
                  </article>
                );
              })}
            </div>
          </div>

          <div className="lp-wrap lp-ring-controls">
            <div className="lp-ring-dots" role="tablist" aria-label="Pilih cerita">
              {stories.map((story, idx) => (
                <button
                  key={`${story.name}-${idx}`}
                  type="button"
                  role="tab"
                  aria-selected={activeStoryIndex === idx}
                  aria-label={`Cerita ${idx + 1}: ${story.name}`}
                  className={activeStoryIndex === idx ? 'is-active' : undefined}
                  onClick={() => {
                    const targetSlot = ringItems.findIndex((it) => it.storyIndex === idx);
                    if (targetSlot >= 0) focusSlot(targetSlot);
                  }}
                />
              ))}
            </div>

            <div className="lp-story-controls" role="group" aria-label="Kontrol cincin cerita">
              <button
                type="button"
                className="lp-exp-icon-btn"
                onClick={() => spinBySlots(-1)}
                aria-label="Putar ke cerita sebelumnya"
              >
                <ArrowLeft size={16} strokeWidth={1.9} />
              </button>
              <button
                type="button"
                className="lp-exp-icon-btn"
                onClick={() => setPaused((p) => !p)}
                aria-label={paused ? 'Putar cincin otomatis' : 'Jeda putaran otomatis'}
                aria-pressed={paused}
              >
                {paused ? <Play size={15} strokeWidth={2} /> : <Pause size={15} strokeWidth={2} />}
              </button>
              <button
                type="button"
                className="lp-exp-icon-btn"
                onClick={() => spinBySlots(1)}
                aria-label="Putar ke cerita berikutnya"
              >
                <ArrowRight size={16} strokeWidth={1.9} />
              </button>
            </div>
          </div>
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
