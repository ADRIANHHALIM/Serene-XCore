import React, { useCallback, useEffect, useState } from 'react';
import AppIcon from '../../components/AppIcon';
import { getAdminSystemHealth } from './adminMonitoringApi';
import { formatBytes, formatDateTime, formatInteger } from './adminFormatters.mjs';

function HealthStatusPill({ status }) {
  const s = String(status || 'unknown').toLowerCase();
  const cls =
    s === 'healthy' || s === 'connected' || s === 'available'
      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
      : s === 'attention' || s === 'not_configured'
        ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
        : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300';
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${cls}`}>
      {status}
    </span>
  );
}

export default function AdminSystemHealthPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await getAdminSystemHealth();
      setData(res);
    } catch (err) {
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || err?.message
        || 'Gagal memuat status kesehatan sistem.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <div className="p-4 md:p-8 pb-0">
        <section className="admin-page-header space-y-5 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-3xl p-6 md:p-8 border border-green-100 dark:border-green-800/30">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">Admin Portal</p>
              <h1 className="text-2xl font-bold text-primary">System Health</h1>
              <p className="text-sm text-secondary max-w-2xl">
                Ringkasan operasional API, PostgreSQL, penyimpanan imaging, antrean konversi, pekerjaan penghapusan, dan layanan AI Copilot (tanpa mengekspos kredensial maupun path internal).
              </p>
            </div>
            <div className="flex items-center gap-3">
              {data && <HealthStatusPill status={data.overall_status} />}
              <button
                type="button"
                onClick={load}
                disabled={loading}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-green-600 px-4 py-2 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-60"
              >
                <AppIcon name="RefreshCw" size={14} className={loading ? 'animate-spin' : ''} />
                <span>Periksa Ulang</span>
              </button>
            </div>
          </div>
          {data?.generated_at && (
            <div className="border-t border-border/40 pt-3 text-xs text-secondary">
              Pemeriksaan terakhir: {formatDateTime(data.generated_at)}
            </div>
          )}
        </section>
      </div>

      <div className="flex-1 px-4 md:px-8 pt-6 pb-10 space-y-5 bg-background theme-transition">
        {error && (
          <div role="alert" className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-36 rounded-2xl border border-primary bg-surface-elevated animate-pulse" />
            ))}
          </div>
        ) : data ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {/* API */}
            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-primary text-sm">
                  <AppIcon name="Server" size={16} className="text-accent" />
                  <span>API Server</span>
                </div>
                <HealthStatusPill status={data.api.status} />
              </div>
              <dl className="text-xs space-y-1 text-secondary">
                <div>Service: <strong className="text-primary">{data.api.service}</strong></div>
                <div>Version: <strong className="text-primary font-mono">{data.api.version}</strong></div>
              </dl>
            </section>

            {/* Database */}
            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-primary text-sm">
                  <AppIcon name="Database" size={16} className="text-accent" />
                  <span>PostgreSQL Database</span>
                </div>
                <HealthStatusPill status={data.database.status} />
              </div>
              <dl className="text-xs space-y-1 text-secondary">
                <div>
                  Latensi probe:{' '}
                  <strong className="text-primary tabular-nums">
                    {data.database.latency_ms !== null && data.database.latency_ms !== undefined
                      ? `${data.database.latency_ms} ms`
                      : 'Tidak tersedia'}
                  </strong>
                </div>
              </dl>
            </section>

            {/* Imaging Storage */}
            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-primary text-sm">
                  <AppIcon name="HardDrive" size={16} className="text-accent" />
                  <span>Imaging Storage &amp; Cache</span>
                </div>
                <HealthStatusPill status={data.imaging_storage.status} />
              </div>
              <dl className="text-xs space-y-1 text-secondary">
                <div>
                  Disk tersedia:{' '}
                  <strong className="text-primary">
                    {formatBytes(data.imaging_storage.filesystem_available_bytes)}
                  </strong>{' '}
                  / {formatBytes(data.imaging_storage.filesystem_total_bytes)}
                </div>
                <div>
                  Volume Cache:{' '}
                  <strong className="text-primary">
                    {formatBytes(data.imaging_storage.volume_cache_bytes)}
                  </strong>{' '}
                  {data.imaging_storage.volume_cache_budget_bytes
                    ? `(batas ${formatBytes(data.imaging_storage.volume_cache_budget_bytes)})`
                    : '(unbounded)'}
                </div>
              </dl>
            </section>

            {/* Study Processing */}
            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-primary text-sm">
                  <AppIcon name="Cpu" size={16} className="text-accent" />
                  <span>Konversi &amp; Pemrosesan Studi</span>
                </div>
                <HealthStatusPill
                  status={data.study_processing.studies_failed_or_incomplete > 0 ? 'attention' : 'healthy'}
                />
              </div>
              <dl className="text-xs space-y-1 text-secondary">
                <div>Konversi aktif di memori: <strong className="text-primary">{formatInteger(data.study_processing.active_conversion_jobs)}</strong></div>
                <div>Studi berstatus processing/uploading: <strong className="text-primary">{formatInteger(data.study_processing.studies_processing)}</strong></div>
                <div>Studi gagal / kosong: <strong className="text-primary">{formatInteger(data.study_processing.studies_failed_or_incomplete)}</strong></div>
              </dl>
            </section>

            {/* Deletion Jobs */}
            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-primary text-sm">
                  <AppIcon name="Trash2" size={16} className="text-accent" />
                  <span>Deletion Jobs</span>
                </div>
                <HealthStatusPill
                  status={data.deletion_jobs.partial_cleanup_failed > 0 ? 'attention' : 'healthy'}
                />
              </div>
              <dl className="text-xs space-y-1 text-secondary">
                <div>Pending: <strong className="text-primary">{formatInteger(data.deletion_jobs.pending)}</strong></div>
                <div>Partial cleanup failed: <strong className="text-primary">{formatInteger(data.deletion_jobs.partial_cleanup_failed)}</strong></div>
                <div>Completed: <strong className="text-primary">{formatInteger(data.deletion_jobs.completed)}</strong></div>
              </dl>
            </section>

            {/* Copilot Service */}
            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 space-y-3 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-primary text-sm">
                  <AppIcon name="Sparkles" size={16} className="text-accent" />
                  <span>AI Copilot Service</span>
                </div>
                <HealthStatusPill status={data.copilot_service.status} />
              </div>
              <dl className="text-xs space-y-1 text-secondary">
                <div>Telemetry write secret: <strong className="text-primary">{data.copilot_service.telemetry_configured ? 'Aktif' : 'Belum dikonfigurasi'}</strong></div>
                <div>Request 24 jam terakhir: <strong className="text-primary">{formatInteger(data.copilot_service.requests_24h)}</strong> (gagal: {formatInteger(data.copilot_service.failed_requests_24h)})</div>
              </dl>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
