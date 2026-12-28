import React, { useCallback, useEffect, useState } from 'react';
import AppIcon from '../../components/AppIcon';
import { getAdminActivity } from './adminMonitoringApi';
import { formatDateTime, formatInteger } from './adminFormatters.mjs';

const KIND_META = {
  registration: { label: 'Registrasi', icon: 'UserPlus', cls: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300' },
  last_login: { label: 'Login Terakhir', icon: 'LogIn', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' },
  study_upload: { label: 'Unggahan Studi', icon: 'Upload', cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300' },
  student_submission: { label: 'Pengajuan Mahasiswa', icon: 'FileText', cls: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300' },
  dpjp_review: { label: 'Review DPJP', icon: 'ClipboardCheck', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' },
  ai_request: { label: 'AI Copilot', icon: 'Sparkles', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300' },
};

export default function AdminActivityPage() {
  const [days, setDays] = useState(14);
  const [kind, setKind] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await getAdminActivity({ days, kind, limit: 80 });
      setData(res);
    } catch (err) {
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || err?.message
        || 'Gagal memuat aktivitas platform.',
      );
    } finally {
      setLoading(false);
    }
  }, [days, kind]);

  useEffect(() => {
    load();
  }, [load]);

  const counts = data?.counts;
  const events = data?.events || [];

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <div className="p-4 md:p-8 pb-0">
        <section className="admin-page-header space-y-5 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-3xl p-6 md:p-8 border border-green-100 dark:border-green-800/30">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-accent">Admin Portal</p>
              <h1 className="text-2xl font-bold text-primary">Platform Activity</h1>
              <p className="text-sm text-secondary max-w-2xl">
                Linimasa operasional berbasis timestamp database aktual (pendaftaran, login terakhir, unggahan studi, pengajuan DPJP, dan AI Copilot) tanpa membebani workstation klinis.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {[7, 14, 30].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                    days === d
                      ? 'bg-accent text-white'
                      : 'border border-primary bg-surface text-secondary hover:text-primary'
                  }`}
                >
                  {d} Hari
                </button>
              ))}
              <button
                type="button"
                onClick={load}
                disabled={loading}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-green-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-60"
              >
                <AppIcon name="RefreshCw" size={14} className={loading ? 'animate-spin' : ''} />
                <span>Muat Ulang</span>
              </button>
            </div>
          </div>
          {data?.login_caveat && (
            <div className="border-t border-border/40 pt-3 text-xs text-secondary">
              Catatan: {data.login_caveat}
            </div>
          )}
        </section>
      </div>

      <div className="flex-1 px-4 md:px-8 pt-6 pb-10 space-y-5 bg-background theme-transition">
        {counts && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { id: 'registration', label: 'Registrasi', val: counts.registrations },
              { id: 'last_login', label: 'Login Terakhir', val: counts.recent_last_logins },
              { id: 'study_upload', label: 'Studi Baru', val: counts.study_uploads },
              { id: 'student_submission', label: 'Pengajuan Mhs', val: counts.student_submissions },
              { id: 'dpjp_review', label: 'Review DPJP', val: counts.dpjp_reviews },
              { id: 'ai_request', label: 'AI Copilot', val: counts.ai_requests },
            ].map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={() => setKind((prev) => (prev === card.id ? 'all' : card.id))}
                className={`text-left rounded-2xl border p-3.5 transition-colors ${
                  kind === card.id
                    ? 'border-accent bg-accent/10'
                    : 'border-primary bg-surface-elevated hover:border-accent/60'
                }`}
              >
                <div className="text-xs text-secondary">{card.label}</div>
                <div className="mt-1 text-xl font-bold text-primary tabular-nums">
                  {formatInteger(card.val)}
                </div>
              </button>
            ))}
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <section className="rounded-2xl border border-primary bg-surface-elevated shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-primary flex flex-wrap items-center justify-between gap-2 bg-surface">
            <span className="text-xs font-semibold uppercase tracking-wide text-secondary">
              Linimasa ({kind === 'all' ? 'Semua Kategori' : KIND_META[kind]?.label || kind})
            </span>
            {kind !== 'all' && (
              <button
                type="button"
                onClick={() => setKind('all')}
                className="text-xs font-semibold text-accent hover:underline"
              >
                Tampilkan Semua
              </button>
            )}
          </div>

          {loading && !data ? (
            <div className="p-5 space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-12 rounded-xl bg-surface animate-pulse" />
              ))}
            </div>
          ) : events.length === 0 ? (
            <div className="p-10 text-center text-sm text-secondary">
              Belum ada aktivitas tercatat pada rentang {days} hari terakhir.
            </div>
          ) : (
            <ul className="divide-y divide-primary">
              {events.map((ev, idx) => {
                const meta = KIND_META[ev.kind] || { label: ev.kind, icon: 'Circle', cls: 'bg-slate-200 text-slate-700' };
                return (
                  <li key={`${ev.kind}-${ev.timestamp}-${idx}`} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-surface-hover/50">
                    <div className="flex items-start gap-3 min-w-0">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium shrink-0 ${meta.cls}`}>
                        <AppIcon name={meta.icon} size={12} />
                        {meta.label}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-primary">{ev.title}</div>
                        <div className="text-xs text-secondary">
                          {ev.actor_name ? `${ev.actor_name}` : 'Sistem'}
                          {ev.subtitle ? ` · ${ev.subtitle}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 text-xs">
                      {ev.status && (
                        <span className="rounded-full bg-surface px-2 py-0.5 border border-primary text-secondary">
                          {ev.status}
                        </span>
                      )}
                      <span className="text-secondary tabular-nums whitespace-nowrap">
                        {formatDateTime(ev.timestamp)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
