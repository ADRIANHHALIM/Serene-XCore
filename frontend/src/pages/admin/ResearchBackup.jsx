import React, { useCallback, useEffect, useMemo, useState } from 'react';
import AppIcon from '../../components/AppIcon';
import { http } from '../../utils/httpClient';
import { formatBytes, formatDateTime } from './adminFormatters.mjs';

const LIST_ENDPOINT = '/admin/storage/research-backup/studies';
const START_ENDPOINT = '/admin/storage/research-backup';

const WORKER_BADGE = {
  loading: { label: 'Memeriksa…', cls: 'border-border bg-surface text-secondary' },
  offline: { label: 'Worker Offline', cls: 'border-rose-500/30 bg-rose-500/10 text-rose-500' },
  running: { label: 'Sedang Menyalin…', cls: 'border-amber-500/30 bg-amber-500/10 text-amber-500' },
  ready: { label: 'Drive Terhubung', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
  verified: { label: 'Drive Terhubung', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
  empty: { label: 'Drive Terhubung', cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
  failed: { label: 'Salinan Terakhir Gagal', cls: 'border-rose-500/30 bg-rose-500/10 text-rose-500' },
  error: { label: 'Status Tidak Tersedia', cls: 'border-rose-500/30 bg-rose-500/10 text-rose-500' },
};

const STUDY_STATUS_BADGE = {
  backed_up: {
    label: 'Sudah di Drive',
    icon: 'CheckCircle2',
    cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  outdated: {
    label: 'Ada pembaruan',
    icon: 'RefreshCw',
    cls: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  not_backed_up: {
    label: 'Belum disalin',
    icon: 'CloudOff',
    cls: 'border-border bg-surface text-secondary',
  },
  syncing: {
    label: 'Menyalin…',
    icon: 'Loader2',
    cls: 'border-accent/30 bg-accent/10 text-accent',
  },
};

export default function ResearchBackup() {
  const [workerStatus, setWorkerStatus] = useState('loading');
  const [studies, setStudies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // all | pending | backed_up
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [submitting, setSubmitting] = useState(false);

  const loadStudies = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const { data } = await http.get(LIST_ENDPOINT);
      const nextStudies = Array.isArray(data?.studies) ? data.studies : [];
      setWorkerStatus(data?.worker_status || 'error');
      setStudies(nextStudies);
      setError('');
      // Drop selections for studies that are now already synced with no updates
      setSelectedIds((prev) => {
        if (prev.size === 0) return prev;
        const allowed = new Set(
          nextStudies
            .filter((s) => s.backup_status === 'not_backed_up' || s.backup_status === 'outdated')
            .map((s) => s.id),
        );
        const next = new Set([...prev].filter((id) => allowed.has(id)));
        return next.size === prev.size ? prev : next;
      });
    } catch (err) {
      setWorkerStatus('error');
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || 'Gagal memuat daftar arsip Google Drive.',
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStudies(false);
  }, [loadStudies]);

  const anySyncing = workerStatus === 'running' || studies.some((s) => s.backup_status === 'syncing');

  useEffect(() => {
    const timer = setInterval(() => {
      loadStudies(true);
    }, anySyncing ? 3000 : 30000);
    return () => clearInterval(timer);
  }, [anySyncing, loadStudies]);

  const counts = useMemo(() => {
    let backedUp = 0;
    let outdated = 0;
    let notBackedUp = 0;
    for (const s of studies) {
      if (s.backup_status === 'backed_up') backedUp += 1;
      else if (s.backup_status === 'outdated') outdated += 1;
      else if (s.backup_status === 'not_backed_up') notBackedUp += 1;
    }
    return { backedUp, outdated, notBackedUp, pending: outdated + notBackedUp };
  }, [studies]);

  const filteredStudies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return studies.filter((s) => {
      if (filter === 'pending' && s.backup_status === 'backed_up') return false;
      if (filter === 'backed_up' && s.backup_status !== 'backed_up') return false;
      if (!q) return true;
      const hay = [s.folder_name, s.modality, s.owner_name, s.owner_email, s.patient_name, String(s.id)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [studies, filter, search]);

  const selectableIds = useMemo(
    () => filteredStudies
      .filter((s) => s.backup_status === 'not_backed_up' || s.backup_status === 'outdated')
      .map((s) => s.id),
    [filteredStudies],
  );

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllPending = () => {
    setSelectedIds(new Set(selectableIds));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  const startBackup = async (ids) => {
    if (!ids.length || submitting || workerStatus === 'offline') return;
    setSubmitting(true);
    setError('');
    setFeedback('');
    try {
      const { data } = await http.post(START_ENDPOINT, { study_ids: ids });
      const queued = Number(data?.queued || 0);
      if (queued === 0) {
        setFeedback('Folder yang dipilih sudah tersalin di Google Drive tanpa pembaruan baru.');
      } else {
        setFeedback(`Menyalin ${queued} folder terpilih ke Google Drive di latar belakang…`);
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      await loadStudies(true);
    } catch (err) {
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || 'Gagal memulai penyalinan ke Google Drive.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const workerMeta = WORKER_BADGE[workerStatus] || WORKER_BADGE.error;
  const workerReady = workerStatus !== 'offline' && workerStatus !== 'error' && workerStatus !== 'loading';

  return (
    <section className="mt-5 rounded-2xl border border-border bg-surface-elevated p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-primary">Arsip Riset · Google Drive</h2>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${workerMeta.cls}`}>
              <AppIcon
                name={workerStatus === 'running' ? 'Loader2' : workerStatus === 'offline' ? 'WifiOff' : 'HardDrive'}
                size={12}
                className={workerStatus === 'running' ? 'animate-spin' : ''}
              />
              {workerMeta.label}
            </span>
          </div>
          <p className="text-sm text-secondary">
            Pilih folder studi yang ingin disalin ke Google Drive (metadata, anotasi, segmentasi, implan, laporan, dan citra asli). Folder yang sudah tersalin ditandai otomatis dan hanya perlu diperbarui bila ada perubahan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => loadStudies(false)}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-medium text-primary hover:bg-surface-hover transition disabled:opacity-50"
          >
            <AppIcon name="RefreshCw" size={14} className={loading ? 'animate-spin' : ''} />
            <span>Segarkan</span>
          </button>
          <button
            type="button"
            onClick={() => startBackup([...selectedIds])}
            disabled={selectedIds.size === 0 || submitting || !workerReady}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <AppIcon name={submitting ? 'Loader2' : 'UploadCloud'} size={15} className={submitting ? 'animate-spin' : ''} />
            <span>Salin Terpilih ke Drive ({selectedIds.size})</span>
          </button>
        </div>
      </div>

      {/* Filters & Quick Select */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between border-t border-border/60 pt-4">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <AppIcon name="Search" size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari folder, dokter, pasien…"
              className="w-full min-h-[38px] rounded-xl border border-border bg-surface pl-9 pr-3 py-1.5 text-xs text-primary outline-none focus:border-accent"
            />
          </div>

          <div className="inline-flex rounded-xl border border-border bg-surface p-0.5 text-xs">
            {[
              { id: 'all', label: `Semua (${studies.length})` },
              { id: 'pending', label: `Perlu Disalin (${counts.pending})` },
              { id: 'backed_up', label: `Sudah di Drive (${counts.backedUp})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-lg px-2.5 py-1.5 font-medium transition ${
                  filter === tab.id
                    ? 'bg-accent text-white'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {selectableIds.length > 0 && (
            <button
              type="button"
              onClick={selectAllPending}
              className="text-accent font-medium hover:underline"
            >
              Pilih yang perlu disalin ({selectableIds.length})
            </button>
          )}
          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={clearSelection}
              className="text-secondary hover:text-primary hover:underline"
            >
              Bersihkan
            </button>
          )}
        </div>
      </div>

      {/* Status banners */}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-500">
          {error}
        </div>
      )}
      {feedback && !error && (
        <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-600 dark:text-emerald-400">
          {feedback}
        </div>
      )}

      {/* Study Folder List */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-secondary">
          <AppIcon name="Loader2" size={16} className="animate-spin text-accent" />
          <span>Memuat daftar folder studi…</span>
        </div>
      ) : filteredStudies.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-surface p-6 text-center text-xs text-secondary">
          {studies.length === 0
            ? 'Belum ada folder studi aktif di server.'
            : 'Tidak ada folder studi yang cocok dengan filter.'}
        </div>
      ) : (
        <div className="max-h-[420px] overflow-auto rounded-xl border border-border bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-border bg-surface-elevated text-[11px] uppercase tracking-wider text-secondary">
              <tr>
                <th className="w-10 px-3 py-2.5" aria-label="Pilih" />
                <th className="px-3 py-2.5 font-semibold">Folder Studi</th>
                <th className="px-3 py-2.5 font-semibold">Pemilik</th>
                <th className="px-3 py-2.5 font-semibold">Ukuran & Data</th>
                <th className="px-3 py-2.5 font-semibold">Status Google Drive</th>
                <th className="px-3 py-2.5 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {filteredStudies.map((study) => {
                const badge = STUDY_STATUS_BADGE[study.backup_status] || STUDY_STATUS_BADGE.not_backed_up;
                const canSelect = study.backup_status === 'not_backed_up' || study.backup_status === 'outdated';
                const checked = selectedIds.has(study.id);

                return (
                  <tr
                    key={study.id}
                    className={`transition ${checked ? 'bg-accent/5' : 'hover:bg-surface-hover/50'}`}
                  >
                    <td className="px-3 py-3 align-middle">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!canSelect || !workerReady}
                        onChange={() => toggleSelect(study.id)}
                        title={
                          study.backup_status === 'backed_up'
                            ? 'Sudah tersalin di Google Drive tanpa pembaruan baru'
                            : 'Pilih folder ini untuk disalin ke Google Drive'
                        }
                        className="h-4 w-4 rounded border-border text-accent focus:ring-accent disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                      />
                    </td>
                    <td className="px-3 py-3 align-middle">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-primary">{study.folder_name}</span>
                        <span className="rounded border border-border bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-secondary">
                          {study.modality}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-secondary">
                        ID #{study.id}
                        {study.patient_name ? ` · Pasien: ${study.patient_name}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 align-middle text-secondary">
                      <div className="font-medium text-primary">{study.owner_name || '—'}</div>
                      {study.owner_email && <div className="text-[11px]">{study.owner_email}</div>}
                    </td>
                    <td className="px-3 py-3 align-middle font-mono text-[11px] text-secondary">
                      <div>{formatBytes(study.size_in_bytes)}</div>
                      <div>{study.annotation_count} anotasi</div>
                    </td>
                    <td className="px-3 py-3 align-middle">
                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badge.cls}`}>
                        <AppIcon
                          name={badge.icon}
                          size={12}
                          className={study.backup_status === 'syncing' ? 'animate-spin' : ''}
                        />
                        {badge.label}
                      </span>
                      {study.last_backed_up_at && (
                        <div className="mt-1 text-[10px] text-secondary">
                          Terakhir: {formatDateTime(study.last_backed_up_at)}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 align-middle text-right">
                      {study.backup_status === 'backed_up' ? (
                        <span className="text-[11px] text-secondary">Terkini</span>
                      ) : study.backup_status === 'syncing' ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent">
                          <AppIcon name="Loader2" size={12} className="animate-spin" />
                          Proses…
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={submitting || !workerReady}
                          onClick={() => startBackup([study.id])}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-surface-elevated px-3 py-1.5 text-[11px] font-semibold text-primary hover:border-accent/50 hover:text-accent transition disabled:opacity-50"
                        >
                          <AppIcon name={study.backup_status === 'outdated' ? 'RefreshCw' : 'UploadCloud'} size={12} />
                          <span>{study.backup_status === 'outdated' ? 'Perbarui' : 'Salin'}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
