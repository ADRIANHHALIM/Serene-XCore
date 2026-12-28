import React, { useCallback, useEffect, useState } from 'react';
import AppIcon from '../../components/AppIcon';
import ModalPortal from '../../components/ui/ModalPortal';
import { getAdminStudySummary, listAdminStudies } from './adminMonitoringApi';
import {
  formatBytes,
  formatDateTime,
  formatInteger,
  formatShortDay,
} from './adminFormatters.mjs';

function ModalityBadge({ kind, primaryModality }) {
  const map = {
    cbct_3d: {
      label: '3D CBCT',
      cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300',
    },
    standalone_2d: {
      label: '2D Radiografi',
      cls: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300',
    },
    mixed: {
      label: 'Campuran (3D+2D)',
      cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
    },
    unknown: {
      label: 'Tidak Dikenal',
      cls: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    },
  };
  const item = map[kind] || map.unknown;
  return (
    <div className="space-y-0.5">
      <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${item.cls}`}>
        {item.label}
      </span>
      <div className="text-[11px] text-secondary font-mono">{primaryModality}</div>
    </div>
  );
}

function StudyStatusBadge({ status, isEffectivelyReady }) {
  if (isEffectivelyReady) {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
        Ready
      </span>
    );
  }
  if (status === 'processing' || status === 'uploading') {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
        {status === 'uploading' ? 'Uploading' : 'Processing'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300">
      {status === 'ready' ? 'Incomplete (0 B)' : status}
    </span>
  );
}

function StudyUploadMiniChart({ points }) {
  const items = Array.isArray(points) ? points : [];
  if (!items.length) return null;
  const maxVal = Math.max(1, ...items.map((p) => Number(p.studies || 0)));
  const totalStudies = items.reduce((a, b) => a + Number(b.studies || 0), 0);

  return (
    <div className="rounded-2xl border border-primary bg-surface-elevated p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-primary">Tren Unggahan Studi (14 Hari)</h3>
          <p className="text-xs text-secondary">Total {formatInteger(totalStudies)} studi baru dalam 14 hari terakhir (UTC)</p>
        </div>
      </div>
      <div className="grid grid-cols-14 gap-1.5 items-end h-20" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((p) => {
          const pct = Math.max(4, Math.round((Number(p.studies || 0) / maxVal) * 100));
          return (
            <div key={p.date} className="flex flex-col items-center justify-end h-full gap-1">
              <div
                title={`${p.date}: ${p.studies} studi (${formatBytes(p.bytes)})`}
                className={`w-full rounded-t ${p.studies > 0 ? 'bg-emerald-500/80' : 'bg-slate-200 dark:bg-slate-800'}`}
                style={{ height: `${p.studies > 0 ? pct : 6}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[10px] text-secondary">
        <span>{formatShortDay(items[0]?.date)}</span>
        <span>{formatShortDay(items[Math.floor(items.length / 2)]?.date)}</span>
        <span>{formatShortDay(items[items.length - 1]?.date)}</span>
      </div>
    </div>
  );
}

function StudySummaryModal({ studyId, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    getAdminStudySummary(studyId)
      .then((res) => {
        if (alive) setData(res);
      })
      .catch((err) => {
        if (alive) {
          setError(
            err?.response?.data?.error
            || err?.response?.data?.message
            || err?.message
            || 'Gagal memuat ringkasan administratif studi.',
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [studyId]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const st = data?.study;

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
        role="dialog"
        aria-modal="true"
        aria-label={`Metadata Administratif Studi #${studyId}`}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="w-full max-w-2xl max-h-[90vh] overflow-hidden rounded-3xl border border-primary bg-surface-elevated shadow-theme-lg flex flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-primary px-6 py-4 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-accent">
              Metadata Administratif Studi (Read-Only)
            </p>
            <h2 className="text-lg font-bold text-primary">Study #{studyId}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup ringkasan studi"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-primary bg-surface text-secondary hover:text-primary"
          >
            <AppIcon name="X" size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {loading ? (
            <div className="space-y-3">
              <div className="h-24 rounded-2xl bg-surface animate-pulse" />
              <div className="h-24 rounded-2xl bg-surface animate-pulse" />
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          ) : data ? (
            <>
              <div className="rounded-2xl border border-primary bg-surface p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ModalityBadge kind={st.modality_kind} primaryModality={st.primary_modality} />
                  <StudyStatusBadge status={st.status} isEffectivelyReady={st.is_effectively_ready} />
                </div>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <dt className="text-secondary">Pemilik</dt>
                    <dd className="mt-0.5 font-medium text-primary">
                      {st.owner_name || 'Tanpa pemilik'} ({st.owner_role})
                    </dd>
                    {st.owner_email && <dd className="text-secondary">{st.owner_email}</dd>}
                  </div>
                  <div>
                    <dt className="text-secondary">Ukuran Penyimpanan</dt>
                    <dd className="mt-0.5 font-semibold text-primary">{formatBytes(st.size_in_bytes)}</dd>
                  </div>
                  <div>
                    <dt className="text-secondary">Dibuat / Diperbarui</dt>
                    <dd className="mt-0.5 text-primary">{formatDateTime(st.created_at)}</dd>
                    <dd className="text-secondary">Update: {formatDateTime(st.updated_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-secondary">Tautan Pasien (Tanpa PHI)</dt>
                    <dd className="mt-0.5 font-medium text-primary">
                      {st.has_patient_link ? 'Tertaut ke rekaman pasien (identitas disembunyikan)' : 'Belum tertaut'}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-2xl border border-primary bg-surface p-4 space-y-2.5">
                <h3 className="text-sm font-semibold text-primary">
                  Daftar Seri ({data.series.length})
                </h3>
                {data.series.length === 0 ? (
                  <p className="text-xs text-secondary">Belum ada metadata seri tercatat.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-primary text-secondary">
                          <th className="py-1.5 pr-3">Seri</th>
                          <th className="py-1.5 pr-3">Modalitas</th>
                          <th className="py-1.5 pr-3">Klasifikasi</th>
                          <th className="py-1.5 pr-3 text-right">Slices</th>
                          <th className="py-1.5 text-right">Ketebalan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-primary">
                        {data.series.map((s) => (
                          <tr key={s.id}>
                            <td className="py-1.5 pr-3 font-mono">#{s.series_number ?? s.id}</td>
                            <td className="py-1.5 pr-3 font-mono">{s.modality}</td>
                            <td className="py-1.5 pr-3">{s.classification}</td>
                            <td className="py-1.5 pr-3 text-right tabular-nums">{formatInteger(s.num_slices)}</td>
                            <td className="py-1.5 text-right tabular-nums">
                              {s.slice_thickness ? `${s.slice_thickness.toFixed(2)} mm` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-2xl border border-primary bg-surface p-3.5 space-y-1">
                  <div className="font-semibold text-primary">Derived Captures</div>
                  <div className="text-secondary">
                    {formatInteger(data.captures.total_count)} item ({formatBytes(data.captures.total_logical_bytes)})
                  </div>
                </div>
                <div className="rounded-2xl border border-primary bg-surface p-3.5 space-y-1">
                  <div className="font-semibold text-primary">Active Sharing</div>
                  <div className="text-secondary">
                    Direct: {data.sharing.active_dentist_shares} · Case: {data.sharing.active_case_shares} · Public: {data.sharing.active_public_shares}
                  </div>
                </div>
                <div className="rounded-2xl border border-primary bg-surface p-3.5 space-y-1">
                  <div className="font-semibold text-primary">Pengajuan DPJP</div>
                  <div className="text-secondary">
                    Total: {data.academic.total_submissions} · Pending: {data.academic.pending} · Approved: {data.academic.approved}
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>
        </div>
      </div>
    </ModalPortal>
  );
}

export default function AdminStudiesPage() {
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [ownerRole, setOwnerRole] = useState('all');
  const [modalityKind, setModalityKind] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDir, setSortDir] = useState('desc');
  const [page, setPage] = useState(1);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedStudyId, setSelectedStudyId] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setSearchQuery(searchInput);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadStudies = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await listAdminStudies({
        q: searchQuery,
        ownerRole,
        status: statusFilter,
        modalityKind,
        fromDate,
        toDate,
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
        || 'Gagal memuat daftar studi.',
      );
    } finally {
      setLoading(false);
    }
  }, [searchQuery, ownerRole, statusFilter, modalityKind, fromDate, toDate, sortBy, sortDir, page]);

  useEffect(() => {
    loadStudies();
  }, [loadStudies]);

  const summary = data?.summary;
  const studies = data?.studies || [];
  const pagination = data?.pagination || { page: 1, page_size: 25, total_items: 0, total_pages: 1 };

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Header Banner */}
      <div className="p-4 md:p-8 pb-0">
        <section className="admin-page-header space-y-5 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-3xl p-6 md:p-8 border border-green-100 dark:border-green-800/30">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">Admin Portal</p>
              <h1 className="text-2xl font-bold text-primary">Study Management</h1>
              <p className="text-sm text-secondary max-w-2xl">
                Monitor seluruh studi radiologi (3D CBCT, 2D, dan campuran) lintas akun dokter gigi dan mahasiswa tanpa menampilkan gambar klinis maupun identitas pasien.
              </p>
            </div>
            <button
              type="button"
              onClick={loadStudies}
              disabled={loading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-green-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-green-700 disabled:opacity-60 self-start lg:self-auto"
            >
              <AppIcon name="RefreshCw" size={14} className={loading ? 'animate-spin' : ''} />
              <span>Muat Ulang</span>
            </button>
          </div>
        </section>
      </div>

      <div className="flex-1 px-4 md:px-8 pt-6 pb-10 space-y-5 bg-background theme-transition">
        {/* Summary KPIs + Upload Trend */}
        {summary && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-2xl border border-primary bg-surface-elevated p-4">
                <div className="text-xs text-secondary">Total Studi</div>
                <div className="mt-1 text-2xl font-bold text-primary tabular-nums">
                  {formatInteger(summary.total_studies)}
                </div>
                <div className="mt-1 text-[11px] text-secondary">
                  Ready: {formatInteger(summary.ready_studies)} · Proses: {formatInteger(summary.processing_studies)}
                </div>
              </div>
              <div className="rounded-2xl border border-primary bg-surface-elevated p-4">
                <div className="text-xs text-secondary">3D CBCT / 2D</div>
                <div className="mt-1 text-2xl font-bold text-primary tabular-nums">
                  {formatInteger(summary.cbct_3d_studies)} / {formatInteger(summary.standalone_2d_studies)}
                </div>
                <div className="mt-1 text-[11px] text-secondary">
                  Campuran: {formatInteger(summary.mixed_modality_studies)} · Lainnya: {formatInteger(summary.unknown_modality_studies)}
                </div>
              </div>
              <div className="rounded-2xl border border-primary bg-surface-elevated p-4">
                <div className="text-xs text-secondary">Total Seri</div>
                <div className="mt-1 text-2xl font-bold text-primary tabular-nums">
                  {formatInteger(summary.total_series)}
                </div>
                <div className="mt-1 text-[11px] text-secondary">
                  3D: {formatInteger(summary.cbct_3d_series)} · 2D: {formatInteger(summary.radiograph_2d_series)}
                </div>
              </div>
              <div className="rounded-2xl border border-primary bg-surface-elevated p-4">
                <div className="text-xs text-secondary">Gagal / Kosong</div>
                <div className="mt-1 text-2xl font-bold text-primary tabular-nums">
                  {formatInteger(summary.failed_or_incomplete_studies)}
                </div>
                <div className="mt-1 text-[11px] text-secondary">
                  Total size: {formatBytes(summary.total_storage_bytes)}
                </div>
              </div>
            </div>
            <StudyUploadMiniChart points={data.upload_trend} />
          </div>
        )}

        {/* Filter Bar */}
        <div className="rounded-2xl border border-primary bg-surface-elevated p-4 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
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
              placeholder="Cari ID studi, pemilik, modalitas…"
              aria-label="Cari studi"
              className="w-full rounded-xl border border-primary bg-surface pl-9 pr-3 py-2 text-sm text-primary placeholder:text-secondary focus:border-accent focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter peran pemilik"
            value={ownerRole}
            onChange={(e) => {
              setPage(1);
              setOwnerRole(e.target.value);
            }}
            className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary focus:border-accent focus:outline-none"
          >
            <option value="all">Semua Pemilik</option>
            <option value="dentist">Dokter Gigi</option>
            <option value="student">Mahasiswa</option>
          </select>

          <select
            aria-label="Filter modalitas"
            value={modalityKind}
            onChange={(e) => {
              setPage(1);
              setModalityKind(e.target.value);
            }}
            className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary focus:border-accent focus:outline-none"
          >
            <option value="all">Semua Modalitas</option>
            <option value="cbct_3d">3D CBCT</option>
            <option value="standalone_2d">2D Radiografi</option>
            <option value="mixed">Campuran (3D+2D)</option>
            <option value="unknown">Tidak Dikenal</option>
          </select>

          <select
            aria-label="Filter status studi"
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary focus:border-accent focus:outline-none"
          >
            <option value="all">Semua Status</option>
            <option value="ready">Ready (&gt;0 B)</option>
            <option value="processing">Processing / Uploading</option>
            <option value="failed_or_incomplete">Gagal / Incomplete</option>
          </select>

          <input
            type="date"
            aria-label="Dari tanggal"
            value={fromDate}
            onChange={(e) => {
              setPage(1);
              setFromDate(e.target.value);
            }}
            className="rounded-xl border border-primary bg-surface px-2.5 py-2 text-xs text-primary focus:border-accent focus:outline-none"
          />

          <div className="flex items-center gap-1.5">
            <input
              type="date"
              aria-label="Sampai tanggal"
              value={toDate}
              onChange={(e) => {
                setPage(1);
                setToDate(e.target.value);
              }}
              className="flex-1 min-w-0 rounded-xl border border-primary bg-surface px-2.5 py-2 text-xs text-primary focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              title={sortDir === 'desc' ? 'Terbaru dahulu' : 'Terlama dahulu'}
              aria-label="Urutan"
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

        {/* Table */}
        <div className="rounded-2xl border border-primary bg-surface-elevated shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left border-collapse">
              <thead>
                <tr className="border-b border-primary bg-surface text-xs font-semibold uppercase tracking-wide text-secondary">
                  <th className="px-4 py-3">Study ID</th>
                  <th className="px-4 py-3">Pemilik &amp; Peran</th>
                  <th className="px-4 py-3">Modalitas</th>
                  <th className="px-4 py-3 text-right">Seri</th>
                  <th className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setPage(1);
                        setSortBy('size_in_bytes');
                      }}
                      className="hover:text-primary"
                    >
                      Ukuran
                    </button>
                  </th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Captures</th>
                  <th className="px-4 py-3">Dibuat / Diperbarui</th>
                  <th className="px-4 py-3 text-right">Ringkasan</th>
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
                ) : studies.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-sm text-secondary">
                      Tidak ada studi yang cocok dengan filter saat ini.
                    </td>
                  </tr>
                ) : (
                  studies.map((s) => (
                    <tr key={s.study_id} className="hover:bg-surface-hover/60 transition-colors">
                      <td className="px-4 py-3 font-mono font-semibold text-primary">
                        #{s.study_id}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-primary">{s.owner_name || 'Tanpa pemilik'}</div>
                        <div className="text-xs text-secondary">
                          {s.owner_role} {s.owner_email ? `· ${s.owner_email}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <ModalityBadge kind={s.modality_kind} primaryModality={s.primary_modality} />
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="font-semibold text-primary">{formatInteger(s.series_count)}</div>
                        <div className="text-[11px] text-secondary">
                          {s.series_3d_count} 3D / {s.series_2d_count} 2D
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-primary tabular-nums whitespace-nowrap">
                        {formatBytes(s.size_in_bytes)}
                      </td>
                      <td className="px-4 py-3">
                        <StudyStatusBadge status={s.status} isEffectivelyReady={s.is_effectively_ready} />
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-primary">
                        {formatInteger(s.capture_count)}
                      </td>
                      <td className="px-4 py-3 text-xs text-secondary whitespace-nowrap">
                        <div>{formatDateTime(s.created_at)}</div>
                        <div className="opacity-75">Upd: {formatDateTime(s.updated_at)}</div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedStudyId(s.study_id)}
                          className="inline-flex items-center gap-1 rounded-xl border border-primary bg-surface px-3 py-1.5 text-xs font-semibold text-primary hover:border-accent hover:text-accent transition-colors"
                        >
                          <span>Metadata</span>
                          <AppIcon name="ChevronRight" size={14} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-primary px-4 py-3 text-xs text-secondary bg-surface">
            <span>
              Menampilkan {studies.length} dari {formatInteger(pagination.total_items)} studi (Halaman{' '}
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

      {selectedStudyId !== null && (
        <StudySummaryModal studyId={selectedStudyId} onClose={() => setSelectedStudyId(null)} />
      )}
    </div>
  );
}
