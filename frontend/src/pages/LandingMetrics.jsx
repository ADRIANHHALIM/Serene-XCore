import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { API_BASE_URL } from '../config/api';
import { publicMediaUrl } from '../utils/publicMedia';

function formatMetric(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value >= 0 && value < 10) return String(value).padStart(2, '0');
  return new Intl.NumberFormat('id-ID').format(value);
}

/**
 * SpeedingNumber: kinetic counter that accelerates through blurred intermediate frames
 * and decelerates razor-sharp onto the exact real value (on viewport entry and live updates).
 */
function SpeedingNumber({ value, visible, delayMs = 0 }) {
  const [display, setDisplay] = useState(() => (typeof value === 'number' ? formatMetric(value) : '—'));
  const spanRef = useRef(null);
  const prevTargetRef = useRef(null);

  useEffect(() => {
    const el = spanRef.current;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      setDisplay('—');
      if (el) {
        el.style.filter = 'none';
        el.style.transform = 'none';
      }
      return undefined;
    }

    if (!visible) return undefined;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      prevTargetRef.current = value;
      setDisplay(formatMetric(value));
      if (el) {
        el.style.filter = 'none';
        el.style.transform = 'none';
      }
      return undefined;
    }

    const from = prevTargetRef.current;
    const isInitial = from === null;
    if (from === value) {
      setDisplay(formatMetric(value));
      return undefined;
    }
    prevTargetRef.current = value;

    const duration = isInitial ? 760 : 480;
    // Build a crisp sequence of values so even small real counts (e.g. 03, 05, 06) get a true speed-blur rush
    const stepCount = isInitial ? 14 : 8;
    const startVal = isInitial ? 0 : from;
    const seq = [];
    for (let i = 0; i < stepCount; i += 1) {
      const frac = i / stepCount;
      if (Math.abs(value - startVal) >= stepCount) {
        seq.push(Math.round(startVal + (value - startVal) * frac));
      } else {
        // Rapid rolling reel burst that lands cleanly on the true value
        const baseOffset = isInitial ? stepCount - i : stepCount - i;
        seq.push(Math.max(0, (value + baseOffset) % Math.max(10, value + 6)));
      }
    }
    seq.push(value);

    let rafId = 0;
    let timerId = 0;
    let lastShown = '';

    const run = () => {
      const startTime = performance.now();
      const tick = (now) => {
        const t = Math.min(1, (now - startTime) / duration);
        // Smooth cubic ease-out so velocity starts high (speed blur) and settles crisp
        const eased = 1 - Math.pow(1 - t, 3);
        const speed = 3 * Math.pow(1 - t, 2); // derivative of eased in [0..3], peaks at start -> 0 at end
        const idx = Math.min(seq.length - 1, Math.floor(eased * (seq.length - 1)));
        const nextText = formatMetric(t >= 1 ? value : seq[idx]);
        if (nextText !== lastShown) {
          lastShown = nextText;
          setDisplay(nextText);
        }

        if (el) {
          const blurPx = t >= 1 ? 0 : Math.min(4.2, speed * 1.45);
          const stretchY = t >= 1 ? 1 : 1 + Math.min(0.14, speed * 0.045);
          const shiftY = t >= 1 ? 0 : (1 - eased) * 10;
          el.style.filter = blurPx > 0.08 ? `blur(${blurPx.toFixed(2)}px)` : 'none';
          el.style.transform =
            t >= 1 ? 'none' : `translate3d(0, ${shiftY.toFixed(2)}px, 0) scaleY(${stretchY.toFixed(3)})`;
        }

        if (t < 1) {
          rafId = requestAnimationFrame(tick);
        }
      };
      rafId = requestAnimationFrame(tick);
    };

    if (delayMs > 0 && isInitial) {
      timerId = window.setTimeout(run, delayMs);
    } else {
      run();
    }

    return () => {
      window.clearTimeout(timerId);
      cancelAnimationFrame(rafId);
      if (el) {
        el.style.filter = 'none';
        el.style.transform = 'none';
      }
    };
  }, [value, visible, delayMs]);

  return (
    <span className="lp-speed-num" ref={spanRef}>
      {display}
    </span>
  );
}

async function fetchPublicStats(signal) {
  const urls = ['/api/v1/public/stats'];
  if (API_BASE_URL) {
    urls.push(`${API_BASE_URL.replace(/\/+$/, '')}/api/v1/public/stats`);
  }
  let lastError;
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal,
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        return await res.json();
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }
  throw lastError || new Error('Failed to load public stats');
}

export default function LandingMetrics() {
  const { isAuthenticated } = useAuth();
  const [stats, setStats] = useState(null);
  const [failed, setFailed] = useState(false);
  const [inView, setInView] = useState(false);
  const [nearView, setNearView] = useState(false);
  const sectionRef = useRef(null);

  useEffect(() => {
    const node = sectionRef.current;
    if (!node) return undefined;
    const nearObserver = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setNearView(true);
          nearObserver.disconnect();
        }
      },
      { rootMargin: '320px 0px' },
    );
    const viewObserver = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
        }
      },
      { threshold: 0.25 },
    );
    nearObserver.observe(node);
    viewObserver.observe(node);
    return () => {
      nearObserver.disconnect();
      viewObserver.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!nearView) return undefined;
    const controller = new AbortController();
    let active = true;
    let pending = false;

    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const data = await fetchPublicStats(controller.signal);
        if (!active || !data) return;
        const dentists = Number(data.dentists);
        const students = Number(data.students);
        const analyzed_patients = Number(data.analyzed_patients);
        const total_studies = Number(data.total_studies);
        if (Number.isFinite(dentists) && Number.isFinite(students)) {
          setStats({ dentists, students, analyzed_patients, total_studies });
          setFailed(false);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setFailed(true);
          console.warn('[LandingMetrics] Failed to load public stats:', err);
        }
      } finally {
        pending = false;
      }
    }

    refresh();
    const interval = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [nearView]);

  const items = [
    { value: stats?.dentists, label: 'Dokter gigi aktif' },
    { value: stats?.students, label: 'Mahasiswa terdaftar' },
    { value: stats?.analyzed_patients, label: 'Pasien telah dianalisis' },
    { value: stats?.total_studies, label: 'Studi radiografi diunggah' },
  ];

  const sectionStyle = nearView
    ? { '--lp-metrics-bg': `url('${publicMediaUrl('metrics-backdrop.webp')}')` }
    : undefined;

  return (
    <section
      id="dampak"
      ref={sectionRef}
      className={`lp-metrics${nearView ? ' is-near-view' : ''}`}
      style={sectionStyle}
      aria-labelledby="lp-metrics-heading"
    >
      <div className="lp-metrics-sheet">
        <div className="lp-metrics-left">
          <p className="lp-metrics-kicker">
            <span aria-hidden="true" />
            Data langsung dari Serene X-Core
          </p>
          <figure className="lp-metrics-photo">
            <img
              src={publicMediaUrl('metrics-clinic.webp')}
              alt="Dokter gigi meninjau citra radiografi bersama pasien di ruang klinik"
              width="960"
              height="720"
              loading="lazy"
              decoding="async"
            />
          </figure>
        </div>

        <div className="lp-metrics-right">
          <h2 id="lp-metrics-heading">
            Kepercayaan tumbuh dari praktik nyata.
          </h2>
          <p className="lp-metrics-lead">
            Angka berikut diambil langsung dari pengguna aktif dokter gigi,
            mahasiswa kedokteran gigi, serta jumlah studi radiografi nyata yang
            diunggah dan dianalisis di Serene&nbsp;X&#8209;Core.
          </p>
          <Link className="lp-metrics-cta" to={isAuthenticated ? '/x-core' : '/login'}>
            {isAuthenticated ? 'Buka Portal' : 'Masuk Portal'}
          </Link>

          <dl className="lp-metrics-grid" aria-live="polite" aria-busy={!stats && !failed}>
            {items.map((item, idx) => (
              <div key={item.label} className="lp-metric-cell">
                <dt>{item.label}</dt>
                <dd>
                  {stats === null && !failed ? (
                    <span className="lp-metric-skeleton" aria-label="Memuat angka statistik" />
                  ) : (
                    <SpeedingNumber value={item.value} visible={inView} delayMs={idx * 85} />
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
