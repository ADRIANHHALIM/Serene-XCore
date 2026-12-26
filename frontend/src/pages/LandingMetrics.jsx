import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { http } from '../utils/httpClient';

function formatMetric(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value >= 0 && value < 10) return String(value).padStart(2, '0');
  return new Intl.NumberFormat('id-ID').format(value);
}

async function fetchPublicStats(signal) {
  try {
    const res = await fetch('/api/v1/public/stats', {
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
  }
  const { data } = await http.get('/public/stats', { signal, timeout: 8000 });
  return data;
}

export default function LandingMetrics() {
  const { isAuthenticated } = useAuth();
  const [stats, setStats] = useState(null);

  useEffect(() => {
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
        }
      } catch (err) {
        if (!controller.signal.aborted) {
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
  }, []);

  const items = [
    { value: stats?.dentists, label: 'Dokter gigi aktif' },
    { value: stats?.students, label: 'Mahasiswa terdaftar' },
    { value: stats?.analyzed_patients, label: 'Pasien telah dianalisis' },
    { value: stats?.total_studies, label: 'Studi radiografi tersimpan' },
  ];

  return (
    <section
      id="dampak"
      className="lp-metrics"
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
              src="/metrics-clinic.jpg"
              alt="Dokter gigi meninjau citra radiografi bersama pasien di ruang klinik"
              width="800"
              height="600"
              loading="lazy"
            />
          </figure>
        </div>

        <div className="lp-metrics-right">
          <h2 id="lp-metrics-heading">
            Kepercayaan tumbuh dari praktik nyata.
          </h2>
          <p className="lp-metrics-lead">
            Angka berikut diambil langsung dari pengguna aktif dokter gigi,
            mahasiswa kedokteran gigi, dan jumlah pasien yang studinya telah
            dianalisis di Serene&nbsp;X&#8209;Core.
          </p>
          <Link className="lp-metrics-cta" to={isAuthenticated ? '/x-core' : '/login'}>
            {isAuthenticated ? 'Buka Portal' : 'Masuk Portal'}
          </Link>

          <dl className="lp-metrics-grid" aria-live="polite">
            {items.map((item) => (
              <div key={item.label} className="lp-metric-cell">
                <dt>{item.label}</dt>
                <dd>{formatMetric(item.value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
