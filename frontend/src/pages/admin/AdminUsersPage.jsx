import React, { useCallback, useEffect, useState } from 'react';
import AppIcon from '../../components/AppIcon';
import ModalPortal from '../../components/ui/ModalPortal';
import { getAdminUserDetail, listAdminUsers } from './adminMonitoringApi';
import {
  formatBytes,
  formatDate,
  formatDateTime,
  formatInteger,
  formatUsd,
} from './adminFormatters.mjs';

function RoleBadge({ role }) {
  if (role === 'student') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-2.5 py-0.5 text-xs font-medium text-purple-700 dark:bg-purple-900/30 dark:text-purple-300">
        <AppIcon name="GraduationCap" size={12} />
        Mahasiswa
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
      <AppIcon name="Stethoscope" size={12} />
      Dokter Gigi
    </span>
  );
}

function RegStatusBadge({ status }) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-700 dark:bg-green-900/30 dark:text-green-400">
        Approved
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-700 dark:bg-red-900/30 dark:text-red-400">
        Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-medium text-orange-700 dark:bg-orange-900/30 dark:text-orange-400">
      Pending
    </span>
  );
}

function EnabledBadge({ active }) {
  return active ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
      Enabled
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
      Disabled
    </span>
  );
}

function UserDetailModal({ userId, onClose }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    getAdminUserDetail(userId)
      .then((res) => {
        if (alive) setDetail(res);
      })
      .catch((err) => {
        if (alive) {
          setError(
            err?.response?.data?.error
            || err?.response?.data?.message
            || err?.message
            || 'Gagal memuat detail akun pengguna.',
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const acc = detail?.account;
  const st = detail?.studies;
  const storage = detail?.storage;
  const academic = detail?.academic;
  const ai = detail?.ai_usage;

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
        role="dialog"
        aria-modal="true"
        aria-label={`Detail Akun User #${userId}`}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="w-full max-w-3xl max-h-[90vh] overflow-hidden rounded-3xl border border-primary bg-surface-elevated shadow-theme-lg flex flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-primary px-6 py-4 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-accent">Detail Akun</p>
            <h2 className="text-lg font-bold text-primary truncate">
              {acc?.full_name || `User #${userId}`}
            </h2>
            {acc?.email && <p className="text-xs text-secondary truncate">{acc.email}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-primary bg-surface text-secondary hover:text-primary"
          >
            <AppIcon name="X" size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading ? (
            <div className="space-y-3">
              <div className="h-24 rounded-2xl bg-surface animate-pulse" />
              <div className="h-24 rounded-2xl bg-surface animate-pulse" />
              <div className="h-24 rounded-2xl bg-surface animate-pulse" />
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          ) : detail ? (
            <>
              {/* 1. Account Information */}
              <section className="rounded-2xl border border-primary bg-surface p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-primary">1. Informasi Akun</h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <RoleBadge role={acc.primary_role} />
                    <RegStatusBadge status={acc.registration_status} />
                    <EnabledBadge active={acc.is_active} />
                  </div>
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  <div>
                    <dt className="text-secondary">Tanggal Daftar</dt>
                    <dd className="mt-0.5 font-medium text-primary">{formatDateTime(acc.created_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-secondary">Login Terakhir</dt>
                    <dd className="mt-0.5 font-medium text-primary">{formatDateTime(acc.last_login_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-secondary">User ID</dt>
                    <dd className="mt-0.5 font-mono text-primary">#{acc.id}</dd>
                  </div>
                  {acc.str_number && (
                    <div>
                      <dt className="text-secondary">STR</dt>
                      <dd className="mt-0.5 font-mono text-primary">{acc.str_number}</dd>
                    </div>
                  )}
                  {acc.nidn && (
                    <div>
                      <dt className="text-secondary">NIDN</dt>
                      <dd className="mt-0.5 font-mono text-primary">{acc.nidn}</dd>
                    </div>
                  )}
                  {acc.nim && (
                    <div>
                      <dt className="text-secondary">NIM</dt>
                      <dd className="mt-0.5 font-mono text-primary">{acc.nim}</dd>
                    </div>
                  )}
                  {acc.reviewed_by_name && (
                    <div>
                      <dt className="text-secondary">Diverifikasi Oleh</dt>
                      <dd className="mt-0.5 font-medium text-primary">
                        {acc.reviewed_by_name} ({formatDate(acc.registration_reviewed_at)})
                      </dd>
                    </div>
                  )}
                </dl>
              </section>

              {/* 2. Study Statistics */}
              <section className="rounded-2xl border border-primary bg-surface p-4 space-y-3">
                <h3 className="text-sm font-semibold text-primary">2. Statistik Studi</h3>
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="rounded-xl border border-primary bg-surface-elevated p-3">
                    <dt className="text-secondary">Studi Dimiliki</dt>
                    <dd className="mt-1 text-base font-bold text-primary tabular-nums">
                      {formatInteger(st.owned_total)}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-primary bg-surface-elevated p-3">
                    <dt className="text-secondary">Ready (&gt;0 B)</dt>
                    <dd className="mt-1 text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {formatInteger(st.ready_total)}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-primary bg-surface-elevated p-3">
                    <dt className="text-secondary">3D CBCT / 2D</dt>
                    <dd className="mt-1 text-base font-bold text-primary tabular-nums">
                      {formatInteger(st.cbct_3d_total)} / {formatInteger(st.standalone_2d_total)}
                    </dd>
                  </div>
                  <div className="rounded-xl border border-primary bg-surface-elevated p-3">
                    <dt className="text-secondary">Total Seri</dt>
                    <dd className="mt-1 text-base font-bold text-primary tabular-nums">
                      {formatInteger(st.total_series)}
                    </dd>
                  </div>
                </dl>
                <p className="text-xs text-secondary">
                  Proses: {formatInteger(st.processing_total)} · Gagal/kosong: {formatInteger(st.failed_or_incomplete_total)} ·
                  Captures: {formatInteger(st.derived_captures_count)} · Dibagikan ke orang lain: {formatInteger(st.shared_out_dentist_count)} ·
                  Diterima lewat sharing: {formatInteger(st.shared_in_dentist_count + st.shared_in_case_count)} (tidak dihitung sebagai kepemilikan)
                </p>
              </section>

              {/* 3. Storage Information */}
              <section className="rounded-2xl border border-primary bg-surface p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-primary">3. Kuota Penyimpanan Logis</h3>
                  <span className="rounded-full bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent">
                    Plan: {storage.plan_name}
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      storage.is_exceeding_quota
                        ? 'bg-red-500'
                        : storage.is_nearing_quota
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, storage.utilization_percent))}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-secondary">
                  <span>
                    Terpakai: <strong className="text-primary">{formatBytes(storage.usage_bytes)}</strong> dari{' '}
                    <strong className="text-primary">{formatBytes(storage.limit_bytes)}</strong> (
                    {storage.utilization_percent.toFixed(1)}%)
                  </span>
                  <span>Sisa: {formatBytes(storage.remaining_bytes)}</span>
                </div>
              </section>

              {/* 4. Academic / DPJP Activity */}
              <section className="rounded-2xl border border-primary bg-surface p-4 space-y-3">
                <h3 className="text-sm font-semibold text-primary">4. Aktivitas Akademik &amp; DPJP</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl border border-primary bg-surface-elevated p-3 space-y-1">
                    <div className="font-semibold text-primary">Pengajuan Mahasiswa</div>
                    <div className="text-secondary">
                      Total: {formatInteger(academic.as_student.total)} · Pending:{' '}
                      {formatInteger(academic.as_student.pending)} · Revisi:{' '}
                      {formatInteger(academic.as_student.revision_requested)} · Approved:{' '}
                      {formatInteger(academic.as_student.approved)} · Rejected:{' '}
                      {formatInteger(academic.as_student.rejected)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-primary bg-surface-elevated p-3 space-y-1">
                    <div className="font-semibold text-primary">Review sebagai DPJP</div>
                    <div className="text-secondary">
                      Total: {formatInteger(academic.as_dpjp.total)} · Pending:{' '}
                      {formatInteger(academic.as_dpjp.pending)} · Revisi:{' '}
                      {formatInteger(academic.as_dpjp.revision_requested)} · Approved:{' '}
                      {formatInteger(academic.as_dpjp.approved)} · Rejected:{' '}
                      {formatInteger(academic.as_dpjp.rejected)}
                    </div>
                  </div>
                </div>
              </section>

              {/* 5. AI Usage Summary */}
              <section className="rounded-2xl border border-primary bg-surface p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-primary">5. Ringkasan Penggunaan AI Copilot</h3>
                  <span className="rounded-full bg-slate-200 dark:bg-slate-800 px-2.5 py-0.5 text-[11px] font-semibold text-secondary">
                    {ai.tracked ? 'Tracked' : 'Not Tracked'}
                  </span>
                </div>
                {ai.tracked ? (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <div className="text-secondary">Total Request</div>
                        <div className="font-semibold text-primary">{formatInteger(ai.total_requests)}</div>
                      </div>
                      <div>
                        <div className="text-secondary">Total Token</div>
                        <div className="font-semibold text-primary">{formatInteger(ai.known_total_tokens)}</div>
                      </div>
                      <div>
                        <div className="text-secondary">Gagal</div>
                        <div className="font-semibold text-primary">{formatInteger(ai.failed_requests)}</div>
                      </div>
                      <div>
                        <div className="text-secondary">Estimasi Biaya</div>
                        <div className="font-semibold text-primary">{formatUsd(ai.estimated_cost_usd)}</div>
                      </div>
                    </div>
                    <div className="text-secondary">
                      Request terakhir: <strong className="text-primary">{formatDateTime(ai.last_request_at)}</strong>
                    </div>
                    {Array.isArray(ai.models) && ai.models.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {ai.models.map((m) => (
                          <span
                            key={m.model}
                            className="rounded-lg border border-primary bg-surface-elevated px-2.5 py-1 font-mono text-[11px] text-primary"
                          >
                            {m.model}: {formatInteger(m.requests)} req · {formatInteger(m.total_tokens)} tok
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-secondary">{ai.message}</p>
                )}
              </section>

              {/* 6. Administrative Account Activity */}
              <section className="rounded-2xl border border-primary bg-surface p-4 space-y-2.5">
                <h3 className="text-sm font-semibold text-primary">6. Riwayat Timestamp Akun</h3>
                {Array.isArray(detail.activity) && detail.activity.length > 0 ? (
                  <ul className="space-y-2">
                    {detail.activity.map((item, idx) => (
                      <li
                        key={`${item.kind}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary bg-surface-elevated px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-medium text-primary">{item.label}</span>
                          {item.detail && <span className="ml-2 text-secondary">· {item.detail}</span>}
                        </div>
                        <span className="text-secondary tabular-nums">{formatDateTime(item.timestamp)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-secondary">Belum ada catatan aktivitas.</p>
                )}
              </section>
            </>
          ) : null}
        </div>
        </div>
      </div>
    </ModalPortal>
  );
}

export default function AdminUsersPage() {
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [enabledFilter, setEnabledFilter] = useState('all');
  const [sortBy, setSortBy] = useState('last_login_at');
  const [sortDir, setSortDir] = useState('desc');
  const [page, setPage] = useState(1);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedUserId, setSelectedUserId] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setSearchQuery(searchInput);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await listAdminUsers({
        q: searchQuery,
        role: roleFilter,
        registrationStatus: statusFilter,
        enabled: enabledFilter,
        sortBy,
        sortDir,
        page,
        pageSize: 25,
      });
      setData(res);
    } catch (err) {
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || err?.message
        || 'Gagal memuat daftar akun pengguna.',
      );
    } finally {
      setLoading(false);
    }
  }, [searchQuery, roleFilter, statusFilter, enabledFilter, sortBy, sortDir, page]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const users = data?.users || [];
  const pagination = data?.pagination || { page: 1, page_size: 25, total_items: 0, total_pages: 1 };
  const summary = data?.summary || { total: 0, dentists: 0, students: 0, enabled: 0, disabled: 0 };

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Header Banner */}
      <div className="p-4 md:p-8 pb-0">
        <section className="admin-page-header space-y-5 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-3xl p-6 md:p-8 border border-green-100 dark:border-green-800/30">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">Admin Portal</p>
              <h1 className="text-2xl font-bold text-primary">User Management</h1>
              <p className="text-sm text-secondary max-w-2xl">
                Monitor akun dokter gigi dan mahasiswa, status verifikasi, aktivitas login terakhir, kepemilikan studi, dan pemakaian kuota penyimpanan.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 flex-shrink-0">
              <div className="rounded-2xl border border-border/40 bg-surface px-3.5 py-2 text-xs text-secondary">
                Total: <strong className="text-primary">{formatInteger(summary.total)}</strong>
              </div>
              <div className="rounded-2xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 px-3.5 py-2 text-xs text-blue-700 dark:text-blue-300">
                Dokter: <strong>{formatInteger(summary.dentists)}</strong>
              </div>
              <div className="rounded-2xl border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-900/20 px-3.5 py-2 text-xs text-purple-700 dark:text-purple-300">
                Mahasiswa: <strong>{formatInteger(summary.students)}</strong>
              </div>
              <button
                type="button"
                onClick={loadUsers}
                disabled={loading}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-green-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-green-700 disabled:opacity-60"
              >
                <AppIcon name="RefreshCw" size={14} className={loading ? 'animate-spin' : ''} />
                <span>Muat Ulang</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Filters + Table */}
      <div className="flex-1 px-4 md:px-8 pt-6 pb-10 space-y-5 bg-background theme-transition">
        {/* Filter Bar */}
        <div className="rounded-2xl border border-primary bg-surface-elevated p-4 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="sm:col-span-2 relative">
            <AppIcon
              name="Search"
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary pointer-events-none"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Cari nama atau email…"
              aria-label="Cari pengguna"
              className="w-full rounded-xl border border-primary bg-surface pl-9 pr-3 py-2 text-sm text-primary placeholder:text-secondary focus:border-accent focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter peran"
            value={roleFilter}
            onChange={(e) => {
              setPage(1);
              setRoleFilter(e.target.value);
            }}
            className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary focus:border-accent focus:outline-none"
          >
            <option value="all">Semua Peran</option>
            <option value="dentist">Dokter Gigi</option>
            <option value="student">Mahasiswa</option>
          </select>

          <select
            aria-label="Filter status pendaftaran"
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary focus:border-accent focus:outline-none"
          >
            <option value="all">Semua Verifikasi</option>
            <option value="approved">Approved</option>
            <option value="pending">Pending</option>
            <option value="rejected">Rejected</option>
          </select>

          <select
            aria-label="Filter status aktif"
            value={enabledFilter}
            onChange={(e) => {
              setPage(1);
              setEnabledFilter(e.target.value);
            }}
            className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary focus:border-accent focus:outline-none"
          >
            <option value="all">Enabled &amp; Disabled</option>
            <option value="enabled">Enabled</option>
            <option value="disabled">Disabled</option>
          </select>

          <div className="flex items-center gap-1.5">
            <select
              aria-label="Urutkan berdasarkan"
              value={sortBy}
              onChange={(e) => {
                setPage(1);
                setSortBy(e.target.value);
              }}
              className="flex-1 min-w-0 rounded-xl border border-primary bg-surface px-2.5 py-2 text-sm text-primary focus:border-accent focus:outline-none"
            >
              <option value="last_login_at">Login Terakhir</option>
              <option value="study_count">Jumlah Studi</option>
              <option value="storage_utilization">Utilisasi Storage</option>
              <option value="created_at">Tanggal Daftar</option>
            </select>
            <button
              type="button"
              onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              title={sortDir === 'desc' ? 'Urutan menurun' : 'Urutan menaik'}
              aria-label="Balik urutan"
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-primary bg-surface text-secondary hover:text-primary shrink-0"
            >
              <AppIcon name={sortDir === 'desc' ? 'ArrowDown' : 'ArrowUp'} size={15} />
            </button>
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

        {/* Responsive Users Table */}
        <div className="rounded-2xl border border-primary bg-surface-elevated shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left border-collapse">
              <thead>
                <tr className="border-b border-primary bg-surface text-xs font-semibold uppercase tracking-wide text-secondary">
                  <th className="px-4 py-3">Pengguna</th>
                  <th className="px-4 py-3">Peran</th>
                  <th className="px-4 py-3">Verifikasi / Status</th>
                  <th className="px-4 py-3">Daftar</th>
                  <th className="px-4 py-3">Login Terakhir</th>
                  <th className="px-4 py-3 text-right">Studi Dimiliki</th>
                  <th className="px-4 py-3">Penyimpanan</th>
                  <th className="px-4 py-3 text-right">AI Token</th>
                  <th className="px-4 py-3 text-right">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-primary text-sm">
                {loading && !data ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i}>
                      <td colSpan={9} className="px-4 py-4">
                        <div className="h-5 rounded bg-surface animate-pulse" />
                      </td>
                    </tr>
                  ))
                ) : users.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-sm text-secondary">
                      Tidak ada akun yang cocok dengan filter saat ini.
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr
                      key={u.id}
                      className="hover:bg-surface-hover/60 transition-colors"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-primary">{u.full_name}</div>
                        <div className="text-xs text-secondary">{u.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        <RoleBadge role={u.primary_role} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <RegStatusBadge status={u.registration_status} />
                          <EnabledBadge active={u.is_active} />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-secondary whitespace-nowrap">
                        {formatDate(u.created_at)}
                      </td>
                      <td className="px-4 py-3 text-xs text-secondary whitespace-nowrap">
                        {formatDateTime(u.last_login_at)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="font-semibold text-primary">{formatInteger(u.owned_studies_count)}</div>
                        <div className="text-[11px] text-secondary">
                          {formatInteger(u.ready_studies_count)} ready
                        </div>
                      </td>
                      <td className="px-4 py-3 min-w-[180px]">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-primary tabular-nums">
                            {formatBytes(u.storage_usage_bytes)}
                          </span>
                          <span className="text-secondary tabular-nums">
                            {u.storage_utilization_percent.toFixed(1)}%
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              u.storage_utilization_percent > 100
                                ? 'bg-red-500'
                                : u.storage_utilization_percent >= 80
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, u.storage_utilization_percent))}%` }}
                          />
                        </div>
                        <div className="mt-0.5 text-[11px] text-secondary">
                          Batas: {formatBytes(u.storage_limit_bytes)} ({u.storage_plan_name})
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-secondary tabular-nums whitespace-nowrap">
                        {u.ai_tokens_total !== null && u.ai_tokens_total !== undefined
                          ? formatInteger(u.ai_tokens_total)
                          : 'Belum terlacak'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedUserId(u.id)}
                          className="inline-flex items-center gap-1 rounded-xl border border-primary bg-surface px-3 py-1.5 text-xs font-semibold text-primary hover:border-accent hover:text-accent transition-colors"
                        >
                          <span>Detail</span>
                          <AppIcon name="ChevronRight" size={14} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Server-Side Pagination Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-primary px-4 py-3 text-xs text-secondary bg-surface">
            <span>
              Menampilkan {users.length} dari {formatInteger(pagination.total_items)} akun (Halaman{' '}
              {pagination.page} / {pagination.total_pages})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-primary bg-surface-elevated px-3 py-1.5 font-medium text-primary hover:bg-surface-hover disabled:opacity-40"
              >
                Sebelumnya
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.total_pages || loading}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-primary bg-surface-elevated px-3 py-1.5 font-medium text-primary hover:bg-surface-hover disabled:opacity-40"
              >
                Berikutnya
              </button>
            </div>
          </div>
        </div>
      </div>

      {selectedUserId !== null && (
        <UserDetailModal userId={selectedUserId} onClose={() => setSelectedUserId(null)} />
      )}
    </div>
  );
}
