import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppIcon from '../../components/AppIcon';
import { useAdminLayout } from './AdminPortalLayout';
import { getAdminOverview } from './adminMonitoringApi';
import {
  formatBytes,
  formatDateTime,
  formatInteger,
  formatPercent,
  formatShortDay,
} from './adminFormatters.mjs';

const PERIOD_OPTIONS = [
  { value: 7, label: '7 Hari' },
  { value: 30, label: '30 Hari' },
  { value: 90, label: '90 Hari' },
];

function KpiCard({ icon, label, value, helper, tone = 'default', onClick }) {
  const toneClass =
    tone === 'warning'
      ? 'border-amber-200 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-900/10'
      : tone === 'success'
        ? 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-900/10'
        : 'border-primary bg-surface-elevated';

  const iconTone =
    tone === 'warning'
      ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
      : tone === 'success'
        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
        : 'bg-accent/10 text-accent';

  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left rounded-2xl border p-4 shadow-sm transition-colors theme-transition ${toneClass} ${
        onClick ? 'hover:border-accent cursor-pointer' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-secondary truncate">{label}</p>
          <p className="mt-1.5 text-2xl font-bold text-primary tabular-nums">{value}</p>
        </div>
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconTone}`}>
          <AppIcon name={icon} size={18} />
        </div>
      </div>
      {helper && <p className="mt-2 text-xs text-secondary leading-relaxed">{helper}</p>}
    </Wrapper>
  );
}

function DailyTrendSvgChart({ trends, periodDays }) {
  const summary = useMemo(() => {
    const items = Array.isArray(trends) ? trends : [];
    const totalStudies = items.reduce((acc, d) => acc + Number(d.studies || 0), 0);
    const totalRegs = items.reduce((acc, d) => acc + Number(d.registrations || 0), 0);
    const maxVal = Math.max(
      1,
      ...items.map((d) => Math.max(Number(d.studies || 0), Number(d.registrations || 0))),
    );
    return { items, totalStudies, totalRegs, maxVal };
  }, [trends]);

  if (!summary.items.length) {
    return (
      <div className="rounded-xl border border-dashed border-primary p-8 text-center text-sm text-secondary">
        Belum ada data tren untuk periode yang dipilih.
      </div>
    );
  }

  const width = 760;
  const height = 200;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 30;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const stepX = summary.items.length > 1 ? chartW / (summary.items.length - 1) : chartW;
  const barW = Math.max(3, Math.min(14, (chartW / summary.items.length) * 0.45));

  const regPoints = summary.items
    .map((d, i) => {
      const x = padLeft + (summary.items.length > 1 ? i * stepX : chartW / 2);
      const y = padTop + chartH - (Number(d.registrations || 0) / summary.maxVal) * chartH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const labelStep = Math.max(1, Math.ceil(summary.items.length / 6));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-secondary">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-emerald-500/80 inline-block" />
            Studi diunggah ({formatInteger(summary.totalStudies)})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-amber-600 dark:bg-amber-400 inline-block" />
            Pendaftaran akun ({formatInteger(summary.totalRegs)})
          </span>
        </div>
        <span>Rentang {periodDays} hari terakhir (UTC)</span>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[520px] h-52"
          role="img"
          aria-label={`Tren harian ${periodDays} hari: ${summary.totalStudies} studi dan ${summary.totalRegs} pendaftaran akun`}
        >
          {[0, 0.5, 1].map((frac) => {
            const y = padTop + chartH - frac * chartH;
            const tickVal = Math.round(summary.maxVal * frac);
            return (
              <g key={frac}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity="0.12"
                  strokeDasharray={frac === 0 ? undefined : '3 3'}
                />
                <text
                  x={padLeft - 6}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-current text-[10px] opacity-60"
                >
                  {tickVal}
                </text>
              </g>
            );
          })}

          {summary.items.map((d, i) => {
            const cx = padLeft + (summary.items.length > 1 ? i * stepX : chartW / 2);
            const h = (Number(d.studies || 0) / summary.maxVal) * chartH;
            const y = padTop + chartH - h;
            return (
              <g key={d.date}>
                <rect
                  x={cx - barW / 2}
                  y={y}
                  width={barW}
                  height={Math.max(0, h)}
                  rx="2"
                  className="fill-emerald-500/75"
                >
                  <title>{`${d.date}: ${d.studies} studi, ${d.registrations} pendaftaran, ${d.logged_in_users} login terakhir`}</title>
                </rect>
                {(i % labelStep === 0 || i === summary.items.length - 1) && (
                  <text
                    x={cx}
                    y={height - 8}
                    textAnchor="middle"
                    className="fill-current text-[10px] opacity-60"
                  >
                    {formatShortDay(d.date)}
                  </text>
                )}
              </g>
            );
          })}

          {summary.items.length > 1 && (
            <polyline
              fill="none"
              stroke="#d97706"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={regPoints}
            />
          )}
        </svg>
      </div>
    </div>
  );
}

export default function AdminOverviewPage() {
  const navigate = useNavigate();
  const { setPendingCount } = useAdminLayout();

  const [periodDays, setPeriodDays] = useState(30);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOverview = useCallback(
    async (days = periodDays) => {
      setLoading(true);
      setError('');
      try {
        const res = await getAdminOverview({ days });
        setData(res);
        if (setPendingCount && typeof res?.accounts?.pending_registrations === 'number') {
          setPendingCount(res.accounts.pending_registrations);
        }
      } catch (err) {
        setError(
          err?.response?.data?.error
          || err?.response?.data?.message
          || err?.message
          || 'Gagal memuat ringkasan platform.',
        );
      } finally {
        setLoading(false);
      }
    },
    [periodDays, setPendingCount],
  );

  useEffect(() => {
    loadOverview(periodDays);
  }, [loadOverview, periodDays]);

  const accounts = data?.accounts;
  const studies = data?.studies;
  const storage = data?.storage;
  const academic = data?.academic;
  const aiUsage = data?.ai_usage;

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Header Banner — matches AdminRegistrationsPage green/emerald gradient style */}
      <div className="p-4 md:p-8 pb-0">
        <section className="admin-page-header space-y-5 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-3xl p-6 md:p-8 border border-green-100 dark:border-green-800/30">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                Admin Portal
              </p>
              <h1 className="text-2xl font-bold text-primary">
                Platform Overview
              </h1>
              <p className="text-sm text-secondary max-w-2xl">
                Pantau agregat aktual akun dokter gigi dan mahasiswa, studi radiologi, kuota penyimpanan logis, serta pengajuan akademik DPJP.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 flex-shrink-0">
              <div
                className="inline-flex rounded-xl border border-primary bg-surface p-1"
                role="group"
                aria-label="Rentang periode"
              >
                {PERIOD_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPeriodDays(opt.value)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      periodDays === opt.value
                        ? 'bg-accent text-white shadow-sm'
                        : 'text-secondary hover:text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => loadOverview(periodDays)}
                disabled={loading}
                className="inline-flex min-h-[38px] items-center gap-2 rounded-xl bg-green-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-green-700 disabled:opacity-60"
              >
                <AppIcon name="RefreshCw" size={15} className={loading ? 'animate-spin' : ''} />
                <span>Muat Ulang</span>
              </button>
            </div>
          </div>

          {data?.generated_at && (
            <div className="border-t border-border/40 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-secondary">
              <span>Diperbarui: {formatDateTime(data.generated_at)}</span>
              <span>Sumber data: agregat PostgreSQL real-time (tanpa data pasien/PHI)</span>
            </div>
          )}
        </section>
      </div>

      {/* Main Content */}
      <div className="flex-1 px-4 md:px-8 pt-6 pb-10 space-y-6 bg-background theme-transition">
        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 text-sm text-red-700 dark:text-red-300">
              <AppIcon name="AlertCircle" size={18} className="shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => loadOverview(periodDays)}
              className="rounded-xl border border-red-300 dark:border-red-700 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40"
            >
              Coba Lagi
            </button>
          </div>
        )}

        {loading && !data ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="h-28 rounded-2xl border border-primary bg-surface-elevated animate-pulse"
              />
            ))}
          </div>
        ) : data ? (
          <>
            {/* Accounts & Activity KPIs */}
            <section aria-labelledby="overview-accounts-heading" className="space-y-3">
              <h2 id="overview-accounts-heading" className="text-sm font-semibold uppercase tracking-wide text-secondary">
                Akun &amp; Aktivitas Login
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard
                  icon="Stethoscope"
                  label="Dokter Gigi Terdaftar"
                  value={formatInteger(accounts.dentists)}
                  helper={`Dari total ${formatInteger(accounts.total_registered)} akun terdaftar`}
                />
                <KpiCard
                  icon="GraduationCap"
                  label="Mahasiswa Terdaftar"
                  value={formatInteger(accounts.students)}
                  helper={`+${formatInteger(accounts.new_registrations_period)} akun baru (${periodDays} hari)`}
                />
                <KpiCard
                  icon="Clock"
                  label="Menunggu Verifikasi"
                  value={formatInteger(accounts.pending_registrations)}
                  helper={`Approved: ${formatInteger(accounts.approved_accounts)} · Rejected: ${formatInteger(accounts.rejected_accounts)}`}
                  tone={accounts.pending_registrations > 0 ? 'warning' : 'default'}
                  onClick={() => navigate('/admin/registrations')}
                />
                <KpiCard
                  icon="Activity"
                  label={`Login dalam ${periodDays} Hari`}
                  value={formatInteger(accounts.logged_in_period)}
                  helper={`Akun aktif (enabled): ${formatInteger(accounts.enabled_accounts)} · Nonaktif: ${formatInteger(accounts.disabled_accounts)}`}
                  tone="success"
                />
              </div>
            </section>

            {/* Studies & Academic KPIs */}
            <section aria-labelledby="overview-studies-heading" className="space-y-3">
              <h2 id="overview-studies-heading" className="text-sm font-semibold uppercase tracking-wide text-secondary">
                Studi Radiologi, Penyimpanan Logis &amp; Akademik
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard
                  icon="FolderKanban"
                  label="Total Studi Dimiliki"
                  value={formatInteger(studies.total_owned)}
                  helper={`Ready (>0 B): ${formatInteger(studies.ready_studies)} · Proses: ${formatInteger(studies.processing_studies)} · Gagal/kosong: ${formatInteger(studies.failed_or_incomplete_studies)}`}
                />
                <KpiCard
                  icon="Box"
                  label="Studi 3D CBCT / 2D"
                  value={`${formatInteger(studies.cbct_3d_studies)} / ${formatInteger(studies.standalone_2d_studies)}`}
                  helper={`Campuran: ${formatInteger(studies.mixed_modality_studies)} · Seri: ${formatInteger(studies.total_series)} (${formatInteger(studies.cbct_3d_series)} 3D, ${formatInteger(studies.radiograph_2d_series)} 2D)`}
                />
                <KpiCard
                  icon="HardDrive"
                  label="Total Penyimpanan Logis Akun"
                  value={formatBytes(storage.total_logical_usage_bytes)}
                  helper={`Kuota teralokasi: ${formatBytes(storage.total_allocated_quota_bytes)} (${formatPercent(storage.total_logical_usage_bytes, storage.total_allocated_quota_bytes)}) · Bukan kapasitas disk fisik`}
                />
                <KpiCard
                  icon="ClipboardCheck"
                  label="Pengajuan Mahasiswa Pending"
                  value={formatInteger(academic.pending_submissions)}
                  helper={`Revisi: ${formatInteger(academic.revision_requested_submissions)} · Disetujui: ${formatInteger(academic.approved_submissions)} · Total: ${formatInteger(academic.total_submissions)}`}
                  tone={academic.pending_submissions > 0 ? 'warning' : 'default'}
                />
              </div>
            </section>

            {/* Trend + Operational Detail Cards */}
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              <section className="xl:col-span-2 rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm theme-transition">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div>
                    <h3 className="text-base font-semibold text-primary">
                      Tren Pendaftaran &amp; Unggahan Studi
                    </h3>
                    <p className="text-xs text-secondary">
                      Dihitung langsung dari timestamp aktual `created_at` pada PostgreSQL.
                    </p>
                  </div>
                </div>
                <DailyTrendSvgChart trends={data.trends} periodDays={periodDays} />
              </section>

              <div className="space-y-4">
                {/* Sharing & Derived Captures Card */}
                <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm theme-transition space-y-3">
                  <div className="flex items-center gap-2">
                    <AppIcon name="Share2" size={16} className="text-accent" />
                    <h3 className="text-sm font-semibold text-primary">Berbagi Studi &amp; Capture</h3>
                  </div>
                  <p className="text-xs text-secondary">
                    Izin berbagi dicatat terpisah dan tidak menggandakan jumlah studi milik akun.
                  </p>
                  <dl className="grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-xl border border-primary bg-surface p-3">
                      <dt className="text-secondary">Direct Shares Aktif</dt>
                      <dd className="mt-1 text-base font-semibold text-primary tabular-nums">
                        {formatInteger(studies.active_dentist_shares)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-primary bg-surface p-3">
                      <dt className="text-secondary">Case Shares Aktif</dt>
                      <dd className="mt-1 text-base font-semibold text-primary tabular-nums">
                        {formatInteger(studies.active_case_shares)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-primary bg-surface p-3">
                      <dt className="text-secondary">Public Links Aktif</dt>
                      <dd className="mt-1 text-base font-semibold text-primary tabular-nums">
                        {formatInteger(studies.active_public_shares)}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-primary bg-surface p-3">
                      <dt className="text-secondary">Derived Captures</dt>
                      <dd className="mt-1 text-base font-semibold text-primary tabular-nums">
                        {formatInteger(storage.derived_capture_count)}
                      </dd>
                    </div>
                  </dl>
                </section>

                {/* AI Copilot Telemetry Status Card */}
                <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm theme-transition space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AppIcon name="Sparkles" size={16} className="text-accent" />
                      <h3 className="text-sm font-semibold text-primary">AI Copilot Usage</h3>
                    </div>
                    <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-[11px] font-semibold text-secondary">
                      {aiUsage?.tracked ? 'Tracked' : 'Not Tracked'}
                    </span>
                  </div>
                  <p className="text-xs text-secondary leading-relaxed">
                    {aiUsage?.message || 'Telemetri AI Copilot belum tersedia.'}
                  </p>
                </section>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
