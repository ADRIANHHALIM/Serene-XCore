import React, { useCallback, useEffect, useState } from 'react';
import ResearchBackup from './ResearchBackup';
import AppIcon from '../../components/AppIcon';
import {
  getAdminStorageBreakdown,
  getAdminStorageSummary,
  listAdminDeletionJobs,
  listAdminStorageUsers,
  scanAdminStorageOrphans,
} from './adminMonitoringApi';
import {
  formatBytes,
  formatDateTime,
  formatInteger,
  formatPercent,
} from './adminFormatters.mjs';

export default function AdminStoragePage() {
  const [summary, setSummary] = useState(null);
  const [breakdown, setBreakdown] = useState(null);
  const [deletionJobs, setDeletionJobs] = useState([]);
  const [orphanReport, setOrphanReport] = useState(null);
  const [scanningOrphans, setScanningOrphans] = useState(false);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [planFilter, setPlanFilter] = useState('all');
  const [quotaState, setQuotaState] = useState('all');
  const [sortBy, setSortBy] = useState('used_bytes');
  const [sortDir, setSortDir] = useState('desc');
  const [page, setPage] = useState(1);

  const [usersData, setUsersData] = useState(null);
  const [loadingTop, setLoadingTop] = useState(true);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setSearchQuery(searchInput);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadOverview = useCallback(async (forceRefresh = false) => {
    setLoadingTop(true);
    setError('');
    try {
      const [sumRes, brkRes, jobsRes] = await Promise.all([
        getAdminStorageSummary({ refresh: forceRefresh }),
        getAdminStorageBreakdown(),
        listAdminDeletionJobs('all').catch(() => ({ jobs: [] })),
      ]);
      setSummary(sumRes);
      setBreakdown(brkRes);
      setDeletionJobs(Array.isArray(jobsRes?.jobs) ? jobsRes.jobs : []);
    } catch (err) {
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || err?.message
        || 'Gagal memuat ringkasan penyimpanan.',
      );
    } finally {
      setLoadingTop(false);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const res = await listAdminStorageUsers({
        q: searchQuery,
        role: roleFilter,
        planCode: planFilter,
        quotaState,
        sortBy,
        sortDir,
        page,
        pageSize: 25,
      });
      setUsersData(res);
    } catch (err) {
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || err?.message
        || 'Gagal memuat daftar kuota pengguna.',
      );
    } finally {
      setLoadingUsers(false);
    }
  }, [searchQuery, roleFilter, planFilter, quotaState, sortBy, sortDir, page]);

  useEffect(() => {
    loadOverview(false);
  }, [loadOverview]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleInspectOrphans = async () => {
    setScanningOrphans(true);
    setError('');
    try {
      const res = await scanAdminStorageOrphans();
      setOrphanReport(res);
    } catch (err) {
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || err?.message
        || 'Gagal memeriksa berkas yatim (read-only).',
      );
    } finally {
      setScanningOrphans(false);
    }
  };

  const logical = summary?.logical;
  const physical = summary?.physical;
  const plans = logical?.plans || [];
  const users = usersData?.users || [];
  const pagination = usersData?.pagination || { page: 1, page_size: 25, total_items: 0, total_pages: 1 };

  const fsUsedPct =
    physical?.filesystem_total_bytes > 0
      ? ((physical.filesystem_used_bytes / physical.filesystem_total_bytes) * 100).toFixed(1)
      : null;

  const cacheBudgetPct =
    physical?.volume_cache_budget_bytes > 0
      ? ((physical.volume_cache_bytes / physical.volume_cache_budget_bytes) * 100).toFixed(1)
      : null;

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Header Banner */}
      <div className="p-4 md:p-8 pb-0">
        <section className="admin-page-header space-y-5 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-3xl p-6 md:p-8 border border-green-100 dark:border-green-800/30">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">Admin Portal</p>
              <h1 className="text-2xl font-bold text-primary">Storage &amp; Resource Management</h1>
              <p className="text-sm text-secondary max-w-2xl">
                Pisahkan secara transparan antara alokasi kuota logis akun, pemakaian disk fisik server, cache volume 3D, serta status pembersihan data (read-only).
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                loadOverview(true);
                loadUsers();
              }}
              disabled={loadingTop}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-green-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-green-700 disabled:opacity-60 self-start lg:self-auto"
            >
              <AppIcon name="RefreshCw" size={14} className={loadingTop ? 'animate-spin' : ''} />
              <span>Segarkan Data</span>
            </button>
          </div>
          {physical?.scanned_at && (
            <div className="border-t border-border/40 pt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-secondary">
              <span>
                Pemindaian fisik terakhir: {formatDateTime(physical.scanned_at)}{' '}
                {physical.from_cache ? '(dari cache TTL 60d)' : '(baru dipindai)'}
              </span>
              {physical.scan_truncated && (
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  Catatan: pemindaian dibatasi pada batas entri aman server.
                </span>
              )}
            </div>
          )}
        </section>
        <ResearchBackup />
      </div>

      <div className="flex-1 px-4 md:px-8 pt-6 pb-10 space-y-6 bg-background theme-transition">
        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4 text-sm text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {/* Physical vs Logical Overview */}
        {summary && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Physical Server Storage */}
            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AppIcon name="Server" size={18} className="text-accent" />
                  <h2 className="text-base font-semibold text-primary">Penyimpanan Fisik Server</h2>
                </div>
                <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {physical.storage_root_available ? 'Storage Root Aktif' : 'Belum Tersedia'}
                </span>
              </div>

              <div className="rounded-xl border border-primary bg-surface p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-secondary">Kapasitas Filesystem Host</span>
                  <span className="font-semibold text-primary tabular-nums">
                    {physical.filesystem_total_bytes
                      ? `${formatBytes(physical.filesystem_used_bytes)} / ${formatBytes(physical.filesystem_total_bytes)} (${fsUsedPct}%)`
                      : 'Tidak tersedia'}
                  </span>
                </div>
                {fsUsedPct !== null && (
                  <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.min(100, Number(fsUsedPct))}%` }}
                    />
                  </div>
                )}
                <div className="text-[11px] text-secondary">
                  Tersedia di filesystem: <strong className="text-primary">{formatBytes(physical.filesystem_available_bytes)}</strong> ·
                  Total folder imaging root: <strong className="text-primary">{formatBytes(physical.storage_root_total_bytes)}</strong>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-primary bg-surface p-3">
                  <dt className="text-secondary">DICOM / Citra Asli</dt>
                  <dd className="mt-1 text-sm font-bold text-primary tabular-nums">
                    {formatBytes(physical.imaging_original_bytes)}
                  </dd>
                </div>
                <div className="rounded-xl border border-primary bg-surface p-3">
                  <dt className="text-secondary">Volume Cache 3D ({formatInteger(physical.volume_cache_file_count)} berkas)</dt>
                  <dd className="mt-1 text-sm font-bold text-primary tabular-nums">
                    {formatBytes(physical.volume_cache_bytes)}
                  </dd>
                  <dd className="text-[11px] text-secondary mt-0.5">
                    Batas LRU: {physical.volume_cache_budget_bytes ? `${formatBytes(physical.volume_cache_budget_bytes)} (${cacheBudgetPct}%)` : 'Tidak dibatasi'}
                  </dd>
                </div>
                <div className="rounded-xl border border-primary bg-surface p-3">
                  <dt className="text-secondary">Derived Captures (Fisik)</dt>
                  <dd className="mt-1 text-sm font-bold text-primary tabular-nums">
                    {formatBytes(physical.derived_captures_physical_bytes)}
                  </dd>
                  <dd className="text-[11px] text-secondary mt-0.5">Deduplikasi per content hash</dd>
                </div>
                <div className="rounded-xl border border-primary bg-surface p-3">
                  <dt className="text-secondary">Laporan PDF &amp; Lainnya</dt>
                  <dd className="mt-1 text-sm font-bold text-primary tabular-nums">
                    {formatBytes(physical.analysis_reports_bytes + physical.other_storage_root_bytes)}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Logical Quota Allocation */}
            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AppIcon name="Database" size={18} className="text-accent" />
                  <h2 className="text-base font-semibold text-primary">Alokasi Kuota Logis Akun</h2>
                </div>
                <span className="text-xs text-secondary">
                  {formatInteger(logical.accounts_with_quota)} akun berkuota
                </span>
              </div>

              <div className="rounded-xl border border-primary bg-surface p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-secondary">Total Terpakai vs Kuota Teralokasi</span>
                  <span className="font-semibold text-primary tabular-nums">
                    {formatBytes(logical.total_used_quota_bytes)} / {formatBytes(logical.total_allocated_quota_bytes)} (
                    {logical.overall_quota_utilization_percent.toFixed(1)}%)
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${Math.min(100, logical.overall_quota_utilization_percent)}%` }}
                  />
                </div>
                <div className="text-[11px] text-secondary">
                  Total kuota teralokasi adalah batas administratif per akun (overcommit diizinkan) dan <strong>bukan</strong> kapasitas disk fisik server.
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-900/10 p-3">
                  <dt className="text-amber-800 dark:text-amber-300">Mendekati Kuota (80%–100%)</dt>
                  <dd className="mt-1 text-base font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                    {formatInteger(logical.accounts_nearing_quota)} akun
                  </dd>
                </div>
                <div className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50/40 dark:bg-red-900/10 p-3">
                  <dt className="text-red-800 dark:text-red-300">Melebihi Kuota (&gt;100%)</dt>
                  <dd className="mt-1 text-base font-bold text-red-700 dark:text-red-300 tabular-nums">
                    {formatInteger(logical.accounts_exceeding_quota)} akun
                  </dd>
                </div>
                <div className="col-span-2 rounded-xl border border-primary bg-surface p-3">
                  <dt className="text-secondary">Derived Captures (Logis vs Unik Content-Addressed)</dt>
                  <dd className="mt-1 text-xs text-primary">
                    {formatInteger(logical.derived_capture_count)} catatan ({formatBytes(logical.derived_capture_logical_bytes)} logis) ·{' '}
                    <strong>{formatInteger(logical.derived_capture_unique_blobs)}</strong> blob unik ({formatBytes(logical.derived_capture_unique_physical_bytes)} fisik terdeduplikasi)
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        )}

        {/* Breakdown by Role & Plan */}
        {breakdown && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm space-y-3">
              <h3 className="text-sm font-semibold text-primary">Pemakaian Berdasarkan Peran</h3>
              <div className="space-y-2.5">
                {breakdown.by_role.map((item) => (
                  <div key={item.role} className="rounded-xl border border-primary bg-surface p-3 text-xs">
                    <div className="flex items-center justify-between font-medium text-primary">
                      <span className="capitalize">{item.role} ({formatInteger(item.user_count)} akun)</span>
                      <span className="tabular-nums">
                        {formatBytes(item.used_bytes)} / {formatBytes(item.allocated_bytes)} ({formatPercent(item.used_bytes, item.allocated_bytes)})
                      </span>
                    </div>
                    <div className="mt-1 text-secondary">
                      Studi: {formatInteger(item.study_count)} · Captures: {formatInteger(item.capture_count)}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm space-y-3">
              <h3 className="text-sm font-semibold text-primary">Pemakaian Berdasarkan Plan (Konfigurasi DB)</h3>
              <div className="space-y-2.5">
                {breakdown.by_plan.map((plan) => (
                  <div key={plan.plan_code} className="rounded-xl border border-primary bg-surface p-3 text-xs">
                    <div className="flex items-center justify-between font-medium text-primary">
                      <span>
                        {plan.plan_name} (batas {formatBytes(plan.configured_limit_bytes)})
                      </span>
                      <span className="tabular-nums">{formatInteger(plan.user_count)} akun</span>
                    </div>
                    <div className="mt-1 text-secondary tabular-nums">
                      Terpakai: {formatBytes(plan.used_bytes)} dari {formatBytes(plan.allocated_bytes)} teralokasi
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* User Storage Table */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-primary">Kuota Penyimpanan Per Pengguna</h2>
            <span className="text-xs text-secondary">Mode monitoring read-only</span>
          </div>

          <div className="rounded-2xl border border-primary bg-surface-elevated p-4 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Cari nama atau email…"
              aria-label="Cari pengguna storage"
              className="sm:col-span-2 rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary placeholder:text-secondary focus:border-accent focus:outline-none"
            />
            <select
              aria-label="Filter peran storage"
              value={roleFilter}
              onChange={(e) => {
                setPage(1);
                setRoleFilter(e.target.value);
              }}
              className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary"
            >
              <option value="all">Semua Peran</option>
              <option value="dentist">Dokter Gigi</option>
              <option value="student">Mahasiswa</option>
            </select>
            <select
              aria-label="Filter plan storage"
              value={planFilter}
              onChange={(e) => {
                setPage(1);
                setPlanFilter(e.target.value);
              }}
              className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary"
            >
              <option value="all">Semua Plan</option>
              {plans.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter ambang kuota"
              value={quotaState}
              onChange={(e) => {
                setPage(1);
                setQuotaState(e.target.value);
              }}
              className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary"
            >
              <option value="all">Semua Status Kuota</option>
              <option value="exceeding">Melebihi (&gt;100%)</option>
              <option value="nearing">Mendekati (80–100%)</option>
              <option value="normal">Normal (&lt;80%)</option>
            </select>
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Urutkan storage"
                value={sortBy}
                onChange={(e) => {
                  setPage(1);
                  setSortBy(e.target.value);
                }}
                className="flex-1 min-w-0 rounded-xl border border-primary bg-surface px-2.5 py-2 text-sm text-primary"
              >
                <option value="used_bytes">Terpakai (B)</option>
                <option value="usage_percent">Persentase</option>
                <option value="study_count">Studi</option>
                <option value="capture_count">Captures</option>
              </select>
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                aria-label="Urutan storage"
                className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-primary bg-surface text-secondary hover:text-primary shrink-0"
              >
                <AppIcon name={sortDir === 'desc' ? 'ArrowDown' : 'ArrowUp'} size={15} />
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-primary bg-surface-elevated shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-primary bg-surface text-xs font-semibold uppercase tracking-wide text-secondary">
                    <th className="px-4 py-3">Pengguna</th>
                    <th className="px-4 py-3">Peran</th>
                    <th className="px-4 py-3">Plan</th>
                    <th className="px-4 py-3 text-right">Alokasi</th>
                    <th className="px-4 py-3 text-right">Terpakai</th>
                    <th className="px-4 py-3 text-right">Sisa</th>
                    <th className="px-4 py-3">Utilisasi</th>
                    <th className="px-4 py-3 text-right">Studi</th>
                    <th className="px-4 py-3 text-right">Captures</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-primary text-sm">
                  {loadingUsers && !usersData ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <tr key={i}>
                        <td colSpan={9} className="px-4 py-4">
                          <div className="h-5 rounded bg-surface animate-pulse" />
                        </td>
                      </tr>
                    ))
                  ) : users.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-sm text-secondary">
                        Tidak ada akun yang cocok dengan filter penyimpanan.
                      </td>
                    </tr>
                  ) : (
                    users.map((u) => (
                      <tr key={u.user_id} className="hover:bg-surface-hover/60">
                        <td className="px-4 py-3">
                          <div className="font-medium text-primary">{u.full_name}</div>
                          <div className="text-xs text-secondary">{u.email}</div>
                        </td>
                        <td className="px-4 py-3 text-xs capitalize text-secondary">{u.primary_role}</td>
                        <td className="px-4 py-3 text-xs font-medium text-primary">{u.plan_name}</td>
                        <td className="px-4 py-3 text-right text-xs text-secondary tabular-nums whitespace-nowrap">
                          {formatBytes(u.allocated_bytes)}
                        </td>
                        <td className="px-4 py-3 text-right text-xs font-semibold text-primary tabular-nums whitespace-nowrap">
                          {formatBytes(u.used_bytes)}
                        </td>
                        <td className="px-4 py-3 text-right text-xs text-secondary tabular-nums whitespace-nowrap">
                          {formatBytes(u.remaining_bytes)}
                        </td>
                        <td className="px-4 py-3 min-w-[140px]">
                          <div className="flex items-center justify-between text-xs tabular-nums">
                            <span
                              className={
                                u.is_exceeding_quota
                                  ? 'font-bold text-red-600 dark:text-red-400'
                                  : u.is_nearing_quota
                                    ? 'font-semibold text-amber-600 dark:text-amber-400'
                                    : 'text-primary'
                              }
                            >
                              {u.usage_percent.toFixed(1)}%
                            </span>
                            {u.is_exceeding_quota && (
                              <span className="text-[10px] font-semibold text-red-600 dark:text-red-400">
                                EXCEEDED
                              </span>
                            )}
                          </div>
                          <div className="mt-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                u.is_exceeding_quota
                                  ? 'bg-red-500'
                                  : u.is_nearing_quota
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                              }`}
                              style={{ width: `${Math.min(100, Math.max(0, u.usage_percent))}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-primary">
                          {formatInteger(u.study_count)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-primary">
                          {formatInteger(u.capture_count)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-primary px-4 py-3 text-xs text-secondary bg-surface">
              <span>
                Menampilkan {users.length} dari {formatInteger(pagination.total_items)} akun (Halaman{' '}
                {pagination.page} / {pagination.total_pages})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1 || loadingUsers}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-primary bg-surface-elevated px-3 py-1.5 font-medium text-primary disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.total_pages || loadingUsers}
                  onClick={() => setPage((p) => p + 1)}
                  className="rounded-lg border border-primary bg-surface-elevated px-3 py-1.5 font-medium text-primary disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Read-Only Deletion Jobs & Orphan Storage Inspection */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-primary">Deletion Jobs (Read-Only)</h3>
              <span className="text-xs text-secondary">{formatInteger(deletionJobs.length)} tercatat</span>
            </div>
            {deletionJobs.length === 0 ? (
              <p className="text-xs text-secondary">Belum ada pekerjaan penghapusan tercatat.</p>
            ) : (
              <div className="max-h-56 overflow-y-auto space-y-2">
                {deletionJobs.slice(0, 15).map((job) => (
                  <div
                    key={job.id}
                    className="rounded-xl border border-primary bg-surface px-3 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-primary truncate">
                        {job.resource_type} #{job.resource_id}
                      </div>
                      <div className="text-secondary">
                        Attempts: {job.attempts} · Update: {formatDateTime(job.updated_at)}
                      </div>
                    </div>
                    <span className="rounded-full bg-slate-200 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-primary shrink-0">
                      {job.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-primary bg-surface-elevated p-5 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-primary">Pemeriksaan Berkas Yatim (Read-Only)</h3>
                <p className="text-xs text-secondary">
                  Inspeksi manual tanpa menghapus berkas apa pun secara otomatis.
                </p>
              </div>
              <button
                type="button"
                onClick={handleInspectOrphans}
                disabled={scanningOrphans}
                className="rounded-xl border border-primary bg-surface px-3 py-1.5 text-xs font-semibold text-primary hover:border-accent hover:text-accent disabled:opacity-50"
              >
                {scanningOrphans ? 'Memindai…' : 'Periksa Orphans'}
              </button>
            </div>
            {orphanReport ? (
              <div className="rounded-xl border border-primary bg-surface p-3 text-xs space-y-1.5">
                <div className="font-medium text-primary">
                  Ditemukan {formatInteger(orphanReport.orphanCount ?? orphanReport.orphans?.length ?? 0)} artefak (
                  {formatBytes(orphanReport.totalOrphanBytes ?? 0)})
                </div>
                {Array.isArray(orphanReport.orphans) && orphanReport.orphans.length > 0 ? (
                  <ul className="max-h-36 overflow-y-auto space-y-1 text-secondary font-mono text-[11px]">
                    {orphanReport.orphans.slice(0, 20).map((o, idx) => (
                      <li key={idx}>
                        [{o.kind}] {o.relative_path} ({formatBytes(o.bytes)})
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-secondary">Tidak ada berkas yatim terdeteksi pada storage root.</p>
                )}
              </div>
            ) : (
              <p className="text-xs text-secondary">
                Klik &ldquo;Periksa Orphans&rdquo; untuk menjalankan inspeksi read-only saat dibutuhkan.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
