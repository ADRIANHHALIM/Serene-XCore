import React, { useCallback, useEffect, useMemo, useState } from 'react';
import CopilotAccess from './CopilotAccess';
import AppIcon from '../../components/AppIcon';
import {
  getAdminAiModels,
  getAdminAiSummary,
  getAdminAiTrends,
  getAdminAiUsers,
  listAdminAiRequests,
} from './adminMonitoringApi';
import {
  formatDateTime,
  formatInteger,
  formatShortDay,
  formatUsd,
} from './adminFormatters.mjs';

const RANGE_PRESETS = [
  { id: 'today', label: 'Hari Ini' },
  { id: '7d', label: '7 Hari' },
  { id: '30d', label: '30 Hari' },
  { id: 'this_month', label: 'Bulan Ini' },
  { id: 'custom', label: 'Kustom' },
];

function TokenComparisonChart({ points }) {
  const items = Array.isArray(points) ? points : [];
  const stats = useMemo(() => {
    const maxTok = Math.max(
      1,
      ...items.map((p) => Number(p.input_tokens || 0) + Number(p.output_tokens || 0) + Number(p.cache_tokens || 0)),
    );
    const sumIn = items.reduce((a, p) => a + Number(p.input_tokens || 0), 0);
    const sumOut = items.reduce((a, p) => a + Number(p.output_tokens || 0), 0);
    const sumCache = items.reduce((a, p) => a + Number(p.cache_tokens || 0), 0);
    return { maxTok, sumIn, sumOut, sumCache };
  }, [items]);

  if (!items.length || stats.sumIn + stats.sumOut + stats.sumCache === 0) {
    return (
      <div className="rounded-xl border border-dashed border-primary p-8 text-center text-xs text-secondary">
        Belum ada konsumsi token tercatat pada rentang tanggal yang dipilih.
      </div>
    );
  }

  const width = 740;
  const height = 190;
  const padL = 48;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;
  const stepX = items.length > 1 ? chartW / (items.length - 1) : chartW;
  const barW = Math.max(4, Math.min(18, (chartW / Math.max(items.length, 1)) * 0.55));
  const labelEvery = Math.max(1, Math.ceil(items.length / 6));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 text-xs text-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-emerald-500 inline-block" />
          Input ({formatInteger(stats.sumIn)})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-amber-500 inline-block" />
          Output ({formatInteger(stats.sumOut)})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-sky-500 inline-block" />
          Cached ({formatInteger(stats.sumCache)})
        </span>
      </div>

      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[500px] h-48"
          role="img"
          aria-label={`Konsumsi token harian: input ${stats.sumIn}, output ${stats.sumOut}, cache ${stats.sumCache}`}
        >
          {[0, 0.5, 1].map((f) => {
            const y = padT + chartH - f * chartH;
            return (
              <g key={f}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity="0.12"
                  strokeDasharray={f === 0 ? undefined : '3 3'}
                />
                <text x={padL - 6} y={y + 4} textAnchor="end" className="fill-current text-[10px] opacity-60">
                  {formatInteger(Math.round(stats.maxTok * f))}
                </text>
              </g>
            );
          })}

          {items.map((p, i) => {
            const cx = padL + (items.length > 1 ? i * stepX : chartW / 2);
            const hIn = (Number(p.input_tokens || 0) / stats.maxTok) * chartH;
            const hOut = (Number(p.output_tokens || 0) / stats.maxTok) * chartH;
            const hCache = (Number(p.cache_tokens || 0) / stats.maxTok) * chartH;
            const yIn = padT + chartH - hIn;
            const yOut = yIn - hOut;
            const yCache = yOut - hCache;
            return (
              <g key={p.date}>
                <rect x={cx - barW / 2} y={yIn} width={barW} height={Math.max(0, hIn)} className="fill-emerald-500">
                  <title>{`${p.date} — Input: ${formatInteger(p.input_tokens)}, Output: ${formatInteger(p.output_tokens)}, Cache: ${formatInteger(p.cache_tokens)}, Req: ${p.requests} (${p.failed_requests} gagal)`}</title>
                </rect>
                <rect x={cx - barW / 2} y={yOut} width={barW} height={Math.max(0, hOut)} className="fill-amber-500" />
                <rect x={cx - barW / 2} y={yCache} width={barW} height={Math.max(0, hCache)} className="fill-sky-500" />
                {(i % labelEvery === 0 || i === items.length - 1) && (
                  <text x={cx} y={height - 8} textAnchor="middle" className="fill-current text-[10px] opacity-60">
                    {formatShortDay(p.date)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function StatusBadge({ status }) {
  const map = {
    success: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
    error: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
    aborted: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    refused: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
    budget_exceeded: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300',
  };
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${map[status] || map.aborted}`}>
      {status}
    </span>
  );
}

export default function AdminAiUsagePage() {
  const [range, setRange] = useState('30d');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [role, setRole] = useState('all');
  const [model, setModel] = useState('all');
  const [status, setStatus] = useState('all');
  const [reqPage, setReqPage] = useState(1);

  const [summary, setSummary] = useState(null);
  const [trends, setTrends] = useState([]);
  const [usersData, setUsersData] = useState(null);
  const [models, setModels] = useState([]);
  const [requestsData, setRequestsData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const activeFilters = useMemo(
    () => ({
      range: range === 'custom' ? '' : range,
      fromDate: range === 'custom' ? fromDate : '',
      toDate: range === 'custom' ? toDate : '',
      role,
      model,
      status,
    }),
    [range, fromDate, toDate, role, model, status],
  );

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [sumRes, trRes, usrRes, modRes, reqRes] = await Promise.all([
        getAdminAiSummary(activeFilters),
        getAdminAiTrends(activeFilters),
        getAdminAiUsers({ ...activeFilters, page: 1, pageSize: 10 }),
        getAdminAiModels(activeFilters),
        listAdminAiRequests({ ...activeFilters, page: reqPage, pageSize: 20 }),
      ]);
      setSummary(sumRes);
      setTrends(Array.isArray(trRes?.points) ? trRes.points : []);
      setUsersData(usrRes);
      setModels(Array.isArray(modRes?.models) ? modRes.models : []);
      setRequestsData(reqRes);
    } catch (err) {
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || err?.message
        || 'Gagal memuat analitik penggunaan AI Copilot.',
      );
    } finally {
      setLoading(false);
    }
  }, [activeFilters, reqPage]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const requests = requestsData?.requests || [];
  const reqPagination = requestsData?.pagination || { page: 1, page_size: 20, total_items: 0, total_pages: 1 };
  const cachedTokens =
    Number(summary?.known_cache_creation_tokens || 0) + Number(summary?.known_cache_read_tokens || 0);

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Header Banner */}
      <div className="p-4 md:p-8 pb-0">
        <section className="admin-page-header space-y-5 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-3xl p-6 md:p-8 border border-green-100 dark:border-green-800/30">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">Admin Portal</p>
              <h1 className="text-2xl font-bold text-primary">AI Usage Analytics</h1>
              <p className="text-sm text-secondary max-w-2xl">
                Pantau pemakaian token input/output/cache, distribusi model, kegagalan request, serta estimasi biaya administratif AI Copilot tanpa menyimpan prompt, jawaban, atau berkas klinis.
              </p>
            </div>
            <button
              type="button"
              onClick={loadAnalytics}
              disabled={loading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-green-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-green-700 disabled:opacity-60 self-start lg:self-auto"
            >
              <AppIcon name="RefreshCw" size={14} className={loading ? 'animate-spin' : ''} />
              <span>Muat Ulang</span>
            </button>
          </div>
          <div className="border-t border-border/40 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-secondary">
            <span>
              Pengaturan Copilot lokal hanya berlaku pada server yang menjalankan agen.
            </span>
            {summary && (
              <span>
                Telemetry write key:{' '}
                <strong className="text-primary">
                  {summary.telemetry_configured ? 'Terkonfigurasi' : 'Belum dikonfigurasi (AI_TELEMETRY_SECRET)'}
                </strong>{' '}
                · Pricing: {summary.pricing_version}
              </span>
            )}
          </div>
        </section>
      </div>

      <div className="flex-1 px-4 md:px-8 pt-6 pb-10 space-y-6 bg-background theme-transition">
        {import.meta.env.DEV && import.meta.env.VITE_COPILOT_MANAGED === 'true' && <CopilotAccess />}
        {/* Filters */}
        <div className="rounded-2xl border border-primary bg-surface-elevated p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {RANGE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setReqPage(1);
                  setRange(p.id);
                }}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                  range === p.id
                    ? 'bg-accent text-white'
                    : 'border border-primary bg-surface text-secondary hover:text-primary'
                }`}
              >
                {p.label}
              </button>
            ))}

            {range === 'custom' && (
              <div className="flex items-center gap-2 ml-1">
                <input
                  type="date"
                  aria-label="Dari tanggal AI"
                  value={fromDate}
                  onChange={(e) => {
                    setReqPage(1);
                    setFromDate(e.target.value);
                  }}
                  className="rounded-xl border border-primary bg-surface px-2.5 py-1.5 text-xs text-primary"
                />
                <span className="text-xs text-secondary">s/d</span>
                <input
                  type="date"
                  aria-label="Sampai tanggal AI"
                  value={toDate}
                  onChange={(e) => {
                    setReqPage(1);
                    setToDate(e.target.value);
                  }}
                  className="rounded-xl border border-primary bg-surface px-2.5 py-1.5 text-xs text-primary"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              aria-label="Filter peran AI"
              value={role}
              onChange={(e) => {
                setReqPage(1);
                setRole(e.target.value);
              }}
              className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary"
            >
              <option value="all">Semua Peran</option>
              <option value="dentist">Dokter Gigi</option>
              <option value="student">Mahasiswa</option>
              <option value="unattributed">Unattributed (Local Dev)</option>
            </select>

            <select
              aria-label="Filter model AI"
              value={model}
              onChange={(e) => {
                setReqPage(1);
                setModel(e.target.value);
              }}
              className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary"
            >
              <option value="all">Semua Model</option>
              {models.map((m) => (
                <option key={`${m.provider}-${m.model}`} value={m.model}>
                  {m.model}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter status request AI"
              value={status}
              onChange={(e) => {
                setReqPage(1);
                setStatus(e.target.value);
              }}
              className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary"
            >
              <option value="all">Semua Status Request</option>
              <option value="success">Success</option>
              <option value="error">Error</option>
              <option value="aborted">Aborted</option>
              <option value="refused">Refused</option>
              <option value="budget_exceeded">Budget Exceeded</option>
            </select>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4 text-sm text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {/* Zero-event truthful banner */}
        {summary && summary.total_requests === 0 && (
          <div className="rounded-2xl border border-primary bg-surface-elevated p-5 flex items-start gap-3">
            <AppIcon name="Info" size={18} className="text-accent shrink-0 mt-0.5" />
            <div className="text-sm text-secondary space-y-1">
              <div className="font-semibold text-primary">Belum ada telemetri AI Copilot yang terekam</div>
              <p className="text-xs leading-relaxed">
                Database belum mencatat permintaan AI Copilot pada periode ini. Angka 0 di bawah mencerminkan kondisi aktual tanpa data simulasi. Pastikan `AI_TELEMETRY_SECRET` terpasang pada `xcore-server` dan `xcore-agent` saat pengujian Copilot diaktifkan.
              </p>
            </div>
          </div>
        )}

        {/* KPI Cards */}
        {summary && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl border border-primary bg-surface-elevated p-4">
                <div className="text-xs text-secondary">Total Permintaan Tercatat</div>
                <div className="mt-1 text-2xl font-bold text-primary tabular-nums">
                  {formatInteger(summary.total_requests)}
                </div>
                <div className="mt-1 text-xs text-secondary">
                  Sukses: {formatInteger(summary.successful_requests)} · Gagal: {formatInteger(summary.failed_requests)} · Batal: {formatInteger(summary.aborted_requests)}
                </div>
              </div>

              <div className="rounded-2xl border border-primary bg-surface-elevated p-4">
                <div className="text-xs text-secondary">Total Token Terukur</div>
                <div className="mt-1 text-2xl font-bold text-primary tabular-nums">
                  {formatInteger(summary.known_total_tokens)}
                </div>
                <div className="mt-1 text-xs text-secondary">
                  In: {formatInteger(summary.known_input_tokens)} · Out: {formatInteger(summary.known_output_tokens)} · Cache: {formatInteger(cachedTokens)}
                </div>
              </div>

              <div className="rounded-2xl border border-primary bg-surface-elevated p-4">
                <div className="text-xs text-secondary">Rata-rata Durasi Proses</div>
                <div className="mt-1 text-2xl font-bold text-primary tabular-nums">
                  {summary.avg_duration_ms !== null && summary.avg_duration_ms !== undefined
                    ? `${(summary.avg_duration_ms / 1000).toFixed(2)} dtk`
                    : '—'}
                </div>
                <div className="mt-1 text-xs text-secondary">
                  Data tidak lengkap: {formatInteger(summary.incomplete_usage_requests)} · Unattributed: {formatInteger(summary.unattributed_requests)}
                </div>
              </div>

              <div className="rounded-2xl border border-primary bg-surface-elevated p-4">
                <div className="text-xs text-secondary">Biaya (Estimasi / Provider)</div>
                <div className="mt-1 text-2xl font-bold text-primary tabular-nums">
                  {summary.reported_cost_usd !== null && summary.reported_cost_usd !== undefined
                    ? formatUsd(summary.reported_cost_usd)
                    : summary.estimated_cost_usd !== null && summary.estimated_cost_usd !== undefined
                      ? `~${formatUsd(summary.estimated_cost_usd)}`
                      : 'Tidak diketahui'}
                </div>
                <div className="mt-1 text-xs text-secondary">
                  Tanpa biaya terhitung: {formatInteger(summary.unknown_cost_requests)} req (bukan sistem billing)
                </div>
              </div>
            </div>

            {/* Visualizations */}
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
              <section className="xl:col-span-2 rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm">
                <h2 className="text-base font-semibold text-primary mb-1">
                  Konsumsi Token Harian (Input vs Output vs Cache)
                </h2>
                <p className="text-xs text-secondary mb-4">
                  Rentang {summary.from_date} s/d {summary.to_date} (UTC)
                </p>
                <TokenComparisonChart points={trends} />
              </section>

              <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm space-y-3">
                <h2 className="text-base font-semibold text-primary">Pemakaian Berdasarkan Peran</h2>
                {usersData?.by_role?.length ? (
                  <div className="space-y-2.5">
                    {usersData.by_role.map((r) => (
                      <div key={r.role} className="rounded-xl border border-primary bg-surface p-3 text-xs">
                        <div className="flex items-center justify-between font-semibold text-primary">
                          <span className="capitalize">{r.role}</span>
                          <span className="tabular-nums">{formatInteger(r.known_total_tokens)} tok</span>
                        </div>
                        <div className="mt-1 text-secondary">
                          Req: {formatInteger(r.requests)} · Gagal: {formatInteger(r.failed_requests)} · Est. biaya:{' '}
                          {formatUsd(r.estimated_cost_usd)}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-secondary">Belum ada distribusi peran pada periode ini.</p>
                )}
              </section>
            </div>

            {/* Models & Top Consumers */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm space-y-3">
                <h2 className="text-sm font-semibold text-primary">Distribusi Model</h2>
                {models.length === 0 ? (
                  <p className="text-xs text-secondary">Belum ada penggunaan model tercatat.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-primary text-secondary">
                          <th className="py-2 pr-3">Model</th>
                          <th className="py-2 pr-3 text-right">Req</th>
                          <th className="py-2 pr-3 text-right">Total Token</th>
                          <th className="py-2 text-right">Est. Biaya</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-primary">
                        {models.map((m) => (
                          <tr key={`${m.provider}-${m.model}`}>
                            <td className="py-2 pr-3 font-mono text-primary">{m.model}</td>
                            <td className="py-2 pr-3 text-right tabular-nums">
                              {formatInteger(m.requests)} ({m.failed_requests} fail)
                            </td>
                            <td className="py-2 pr-3 text-right tabular-nums font-semibold text-primary">
                              {formatInteger(m.total_tokens)}
                            </td>
                            <td className="py-2 text-right tabular-nums text-secondary">
                              {formatUsd(m.reported_cost_usd ?? m.estimated_cost_usd)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm space-y-3">
                <h2 className="text-sm font-semibold text-primary">Pengguna Teratas (Top Consumers)</h2>
                {!usersData?.users?.length ? (
                  <p className="text-xs text-secondary">Belum ada pengguna dengan pemakaian AI tercatat.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-primary text-secondary">
                          <th className="py-2 pr-3">Pengguna</th>
                          <th className="py-2 pr-3 text-right">Req</th>
                          <th className="py-2 pr-3 text-right">Token</th>
                          <th className="py-2 text-right">Est. Biaya</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-primary">
                        {usersData.users.map((u, idx) => (
                          <tr key={u.user_id ?? `unattr-${idx}`}>
                            <td className="py-2 pr-3">
                              <div className="font-medium text-primary">{u.full_name}</div>
                              <div className="text-[11px] text-secondary capitalize">
                                {u.primary_role} {u.email ? `· ${u.email}` : ''}
                              </div>
                            </td>
                            <td className="py-2 pr-3 text-right tabular-nums">
                              {formatInteger(u.total_requests)}
                            </td>
                            <td className="py-2 pr-3 text-right tabular-nums font-semibold text-primary">
                              {formatInteger(u.known_total_tokens)}
                            </td>
                            <td className="py-2 text-right tabular-nums text-secondary">
                              {formatUsd(u.reported_cost_usd ?? u.estimated_cost_usd)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>

            {/* Operational Request History (No prompts/responses/clinical content) */}
            <section className="rounded-2xl border border-primary bg-surface-elevated shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-primary flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-primary">Riwayat Permintaan Operasional</h2>
                  <p className="text-xs text-secondary">
                    Hanya metadata teknis (tanpa isi prompt, jawaban AI, maupun data klinis pasien).
                  </p>
                </div>
                <span className="text-xs text-secondary">
                  Total: {formatInteger(reqPagination.total_items)} permintaan
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-primary bg-surface uppercase tracking-wide text-secondary font-semibold">
                      <th className="px-4 py-3">Waktu</th>
                      <th className="px-4 py-3">Pengguna</th>
                      <th className="px-4 py-3">Model</th>
                      <th className="px-4 py-3 text-right">In / Out / Cache</th>
                      <th className="px-4 py-3 text-right">Durasi</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Biaya</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-primary">
                    {requests.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-secondary">
                          Belum ada riwayat permintaan AI Copilot pada filter ini.
                        </td>
                      </tr>
                    ) : (
                      requests.map((r) => (
                        <tr key={r.id} className="hover:bg-surface-hover/60">
                          <td className="px-4 py-2.5 whitespace-nowrap text-secondary">
                            {formatDateTime(r.created_at)}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-primary">
                              {r.user_name || 'Unattributed (Dev)'}
                            </div>
                            <div className="text-[11px] text-secondary capitalize">{r.user_role}</div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-primary">
                            {r.model || 'unknown'}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-primary">
                            {r.total_tokens !== null && r.total_tokens !== undefined ? (
                              <>
                                {formatInteger(r.input_tokens)} / {formatInteger(r.output_tokens)} /{' '}
                                {formatInteger(
                                  Number(r.cache_creation_tokens || 0) + Number(r.cache_read_tokens || 0),
                                )}
                                {!r.usage_complete && (
                                  <span className="ml-1 text-[10px] text-amber-600 dark:text-amber-400">
                                    (parsial)
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="text-secondary">Tidak tersedia</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-secondary">
                            {r.duration_ms !== null && r.duration_ms !== undefined
                              ? `${(r.duration_ms / 1000).toFixed(2)}s`
                              : '—'}
                          </td>
                          <td className="px-4 py-2.5">
                            <StatusBadge status={r.status} />
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-secondary">
                            {r.cost_status === 'reported'
                              ? formatUsd(r.reported_cost_usd)
                              : r.cost_status === 'estimated'
                                ? `~${formatUsd(r.estimated_cost_usd)}`
                                : 'Tidak diketahui'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-primary px-4 py-3 text-xs text-secondary bg-surface">
                <span>
                  Halaman {reqPagination.page} / {reqPagination.total_pages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={reqPagination.page <= 1 || loading}
                    onClick={() => setReqPage((p) => Math.max(1, p - 1))}
                    className="rounded-lg border border-primary bg-surface-elevated px-3 py-1.5 font-medium text-primary disabled:opacity-40"
                  >
                    Sebelumnya
                  </button>
                  <button
                    type="button"
                    disabled={reqPagination.page >= reqPagination.total_pages || loading}
                    onClick={() => setReqPage((p) => p + 1)}
                    className="rounded-lg border border-primary bg-surface-elevated px-3 py-1.5 font-medium text-primary disabled:opacity-40"
                  >
                    Berikutnya
                  </button>
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
