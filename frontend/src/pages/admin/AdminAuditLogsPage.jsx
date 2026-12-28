import React, { useCallback, useEffect, useState } from 'react';
import AppIcon from '../../components/AppIcon';
import { listAdminAuditLogs } from './adminMonitoringApi';
import { formatDateTime, formatInteger } from './adminFormatters.mjs';

export default function AdminAuditLogsPage() {
  const [action, setAction] = useState('all');
  const [outcome, setOutcome] = useState('all');
  const [page, setPage] = useState(1);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await listAdminAuditLogs({ action, outcome, page, pageSize: 25 });
      setData(res);
    } catch (err) {
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || err?.message
        || 'Gagal memuat log audit administratif.',
      );
    } finally {
      setLoading(false);
    }
  }, [action, outcome, page]);

  useEffect(() => {
    load();
  }, [load]);

  const logs = data?.logs || [];
  const actions = data?.recorded_actions || [];
  const pagination = data?.pagination || { page: 1, page_size: 25, total_items: 0, total_pages: 1 };

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <div className="p-4 md:p-8 pb-0">
        <section className="admin-page-header space-y-5 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-3xl p-6 md:p-8 border border-green-100 dark:border-green-800/30">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">Admin Portal</p>
              <h1 className="text-2xl font-bold text-primary">Administrative Audit Logs</h1>
              <p className="text-sm text-secondary max-w-2xl">
                Catatan append-only tindakan administratif (persetujuan pendaftaran, retry deletion job, dsb.). Log tidak dapat diubah atau dihapus melalui dashboard dan tidak memuat data klinis pasien.
              </p>
            </div>
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-green-600 px-4 py-2 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-60 self-start lg:self-auto"
            >
              <AppIcon name="RefreshCw" size={14} className={loading ? 'animate-spin' : ''} />
              <span>Muat Ulang</span>
            </button>
          </div>
        </section>
      </div>

      <div className="flex-1 px-4 md:px-8 pt-6 pb-10 space-y-5 bg-background theme-transition">
        <div className="rounded-2xl border border-primary bg-surface-elevated p-4 shadow-sm flex flex-wrap items-center gap-3">
          <select
            aria-label="Filter aksi audit"
            value={action}
            onChange={(e) => {
              setPage(1);
              setAction(e.target.value);
            }}
            className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary"
          >
            <option value="all">Semua Aksi</option>
            {actions.map((act) => (
              <option key={act} value={act}>
                {act}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter hasil audit"
            value={outcome}
            onChange={(e) => {
              setPage(1);
              setOutcome(e.target.value);
            }}
            className="rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary"
          >
            <option value="all">Semua Outcome</option>
            <option value="success">Success</option>
            <option value="failure">Failure</option>
            <option value="denied">Denied</option>
          </select>
        </div>

        {error && (
          <div role="alert" className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="rounded-2xl border border-primary bg-surface-elevated shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-primary bg-surface uppercase tracking-wide text-secondary font-semibold">
                  <th className="px-4 py-3">Waktu (UTC/Lokal)</th>
                  <th className="px-4 py-3">Aktor Admin</th>
                  <th className="px-4 py-3">Aksi</th>
                  <th className="px-4 py-3">Resource</th>
                  <th className="px-4 py-3">Outcome</th>
                  <th className="px-4 py-3">Metadata Tersanitasi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-primary">
                {loading && !data ? (
                  Array.from({ length: 4 }).map((_, i) => (
                    <tr key={i}>
                      <td colSpan={6} className="px-4 py-4">
                        <div className="h-5 rounded bg-surface animate-pulse" />
                      </td>
                    </tr>
                  ))
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-sm text-secondary">
                      Belum ada entri audit administratif yang tercatat.
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr key={log.id} className="hover:bg-surface-hover/50">
                      <td className="px-4 py-3 whitespace-nowrap text-secondary">
                        {formatDateTime(log.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-primary">
                          {log.actor_name || `User #${log.actor_user_id ?? '-'}`}
                        </div>
                        {log.actor_email && <div className="text-[11px] text-secondary">{log.actor_email}</div>}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold text-primary">{log.action}</td>
                      <td className="px-4 py-3 font-mono text-secondary">
                        {log.resource_type} #{log.resource_id}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            log.outcome === 'success'
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                              : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
                          }`}
                        >
                          {log.outcome}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-secondary max-w-xs truncate">
                        {JSON.stringify(log.metadata || {})}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-primary px-4 py-3 text-xs text-secondary bg-surface">
            <span>
              Total {formatInteger(pagination.total_items)} entri (Halaman {pagination.page} / {pagination.total_pages})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-primary bg-surface-elevated px-3 py-1.5 font-medium text-primary disabled:opacity-40"
              >
                Sebelumnya
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.total_pages || loading}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-primary bg-surface-elevated px-3 py-1.5 font-medium text-primary disabled:opacity-40"
              >
                Berikutnya
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
