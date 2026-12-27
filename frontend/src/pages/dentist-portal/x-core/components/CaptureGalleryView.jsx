import React, { useCallback, useEffect, useMemo, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';
import {
  deleteCapture,
  fetchAuthenticatedCaptureBlobUrl,
  listAllCaptures,
  updateCapture,
} from '../utils/capturesApi';

const MODE_LABELS = {
  ortho_3d: { label: '3D ORTHO', cls: 'border-cyan-500/40 bg-cyan-500/20 text-cyan-200' },
  xray_slab: { label: 'X-RAY', cls: 'border-amber-500/40 bg-amber-500/20 text-amber-200' },
  mpr_native: { label: 'MPR', cls: 'border-emerald-500/40 bg-emerald-500/20 text-emerald-200' },
};

export const CaptureThumb = ({ imageUrl, alt }) => {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!imageUrl) return undefined;
    let cancelled = false;
    let objectUrl = '';
    const controller = new AbortController();
    fetchAuthenticatedCaptureBlobUrl(imageUrl, controller.signal)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setSrc(url);
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageUrl]);

  if (failed) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-950 text-slate-600">
        <AppIcon name="ImageOff" size={24} />
      </div>
    );
  }

  if (!src) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-950 text-slate-500">
        <AppIcon name="Loader2" size={18} className="animate-spin" />
      </div>
    );
  }

  return <img src={src} alt={alt} className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]" />;
};

const formatSize = (bytes) => {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
};

const formatDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const CaptureGalleryView = ({
  studyId = null,
  readOnly = false,
  refreshTrigger = 0,
  onOpenCapture,
  onOpenSourceView,
  onOpenAnalysisCase,
  onDeleted,
}) => {
  const [captures, setCaptures] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState('all');

  const [editingId, setEditingId] = useState(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [editingNotes, setEditingNotes] = useState('');
  const [savingId, setSavingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const loadCaptures = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const rows = await listAllCaptures();
      setCaptures(rows);
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to load captures');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCaptures();
  }, [loadCaptures, refreshTrigger]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return captures.filter((cap) => {
      if (studyId != null && Number(cap.study_id) !== Number(studyId)) return false;
      if (modeFilter !== 'all' && cap.capture_mode !== modeFilter) return false;
      if (!q) return true;
      const hay = [
        cap.title,
        cap.study_name,
        cap.patient_name,
        cap.provenance?.notes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [captures, modeFilter, search, studyId]);

  const startEdit = (cap) => {
    setEditingId(cap.id);
    setEditingTitle(cap.title || '');
    setEditingNotes(cap.provenance?.notes || '');
    setErrorMsg('');
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditingTitle('');
    setEditingNotes('');
  };

  const saveEdit = async (cap) => {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setErrorMsg('Capture title cannot be empty');
      return;
    }
    setSavingId(cap.id);
    setErrorMsg('');
    try {
      const updated = await updateCapture(cap.id, {
        title: trimmed,
        notes: editingNotes,
      });
      if (updated) {
        setCaptures((prev) =>
          prev.map((item) => (item.id === cap.id ? { ...item, ...updated } : item)),
        );
      }
      cancelEdit();
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to rename capture');
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = async (cap) => {
    if (readOnly || deletingId) return;
    setDeletingId(cap.id);
    setErrorMsg('');
    try {
      const ok = await deleteCapture(cap.id);
      if (ok) {
        setCaptures((prev) => prev.filter((item) => item.id !== cap.id));
        onDeleted?.(cap);
      } else {
        setErrorMsg('Failed to delete capture');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to delete capture');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <AppIcon name="Search" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            placeholder="Search captures, patient, or study..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-primary/20 bg-surface pl-10 pr-4 py-2 text-sm outline-none focus:ring-2 focus:ring-accent"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: `All (${captures.length})` },
            { id: 'ortho_3d', label: '3D Ortho' },
            { id: 'xray_slab', label: 'X-Ray Slab' },
            { id: 'mpr_native', label: 'MPR Native' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setModeFilter(item.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                modeFilter === item.id
                  ? 'border-accent bg-accent/15 text-accent'
                  : 'border-primary/15 text-muted hover:text-primary'
              }`}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={loadCaptures}
            className="rounded-lg border border-primary/15 p-2 text-muted transition hover:text-primary"
            title="Refresh captures"
          >
            <AppIcon name="RefreshCw" size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-500">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center py-16 gap-3 text-muted" role="status">
          <AppIcon name="Loader2" size={28} className="animate-spin text-accent" />
          <span className="text-sm">Memuat tangkapan citra…</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-primary/20 bg-surface-elevated p-12 text-center">
          <AppIcon name="Camera" size={34} className="mx-auto mb-3 text-muted/60" />
          <h3 className="text-base font-semibold text-primary">
            {captures.length === 0 ? 'No saved captures yet' : 'No captures match your filter'}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-muted">
            Open any 3D CBCT or MPR study, click Capture (S), frame your target region, and save it to build calibrated 2D clinical cases.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((cap) => {
            const modeMeta = MODE_LABELS[cap.capture_mode] || MODE_LABELS.ortho_3d;
            const physW = Number(cap?.provenance?.physical_width_mm);
            const physH = Number(cap?.provenance?.physical_height_mm);
            const isEditing = editingId === cap.id;

            return (
              <div
                key={cap.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-primary/15 bg-surface-elevated shadow-sm transition hover:border-accent/50 hover:shadow-md"
              >
                <button
                  type="button"
                  onClick={() => onOpenCapture?.(cap)}
                  className="relative aspect-[16/10] w-full overflow-hidden bg-slate-950 text-left"
                  title="Open calibrated 2D capture"
                >
                  <CaptureThumb imageUrl={cap.image_url} alt={cap.title} />
                  <span className={`absolute top-2 left-2 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold backdrop-blur-sm ${modeMeta.cls}`}>
                    {modeMeta.label}
                  </span>
                  {Number.isFinite(physW) && Number.isFinite(physH) && (
                    <span className="absolute bottom-2 right-2 rounded bg-slate-950/85 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300 backdrop-blur-sm">
                      {physW.toFixed(1)}×{physH.toFixed(1)} mm
                    </span>
                  )}
                </button>

                <div className="flex flex-1 flex-col justify-between p-3.5 space-y-3">
                  {isEditing ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveEdit(cap);
                          if (e.key === 'Escape') cancelEdit();
                        }}
                        maxLength={140}
                        autoFocus
                        className="w-full rounded-lg border border-accent bg-surface px-2.5 py-1.5 text-xs font-semibold text-primary outline-none"
                        placeholder="Capture title"
                      />
                      <input
                        type="text"
                        value={editingNotes}
                        onChange={(e) => setEditingNotes(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveEdit(cap);
                          if (e.key === 'Escape') cancelEdit();
                        }}
                        className="w-full rounded-lg border border-primary/20 bg-surface px-2.5 py-1 text-[11px] text-secondary outline-none"
                        placeholder="Optional clinical note..."
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={cancelEdit}
                          className="rounded-lg px-2 py-1 text-[11px] text-muted hover:text-primary"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingId === cap.id}
                          onClick={() => saveEdit(cap)}
                          className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                        >
                          {savingId === cap.id ? 'Saving...' : 'Save'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <h4
                          className="truncate text-sm font-semibold text-primary"
                          title={cap.title}
                        >
                          {cap.title}
                        </h4>
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => startEdit(cap)}
                            className="shrink-0 rounded p-1 text-muted transition hover:bg-primary/10 hover:text-primary"
                            title="Rename or add note"
                          >
                            <AppIcon name="Pencil" size={13} />
                          </button>
                        )}
                      </div>
                      <div className="truncate text-xs text-secondary">
                        {cap.patient_name ? `${cap.patient_name} • ` : ''}
                        {cap.study_name || cap.study_folder_name}
                      </div>
                      {cap.provenance?.notes && (
                        <p className="line-clamp-2 text-[11px] italic text-muted">
                          {cap.provenance.notes}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 font-mono text-[10px] text-muted">
                        <span>{Number(cap.pixel_spacing_mm).toFixed(4)} mm/px</span>
                        <span>•</span>
                        <span>{formatSize(cap.byte_size)}</span>
                        <span>•</span>
                        <span>{formatDate(cap.created_at)}</span>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-1.5 border-t border-primary/10 pt-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenCapture?.(cap)}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-accent-hover"
                    >
                      <AppIcon name="Maximize2" size={13} />
                      Open 2D
                    </button>
                    {onOpenSourceView && (
                      <button
                        type="button"
                        onClick={() => onOpenSourceView(cap)}
                        className="rounded-lg border border-primary/20 px-2.5 py-1.5 text-xs font-medium text-secondary transition hover:border-accent/50 hover:text-primary"
                        title={cap.capture_mode === 'mpr_native' ? 'Reopen MPR slice' : 'Reopen exact 3D view'}
                      >
                        {cap.capture_mode === 'mpr_native' ? 'MPR' : '3D'}
                      </button>
                    )}
                    {cap.case_id && onOpenAnalysisCase && (
                      <button
                        type="button"
                        onClick={() => onOpenAnalysisCase(cap.case_id)}
                        className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-600 transition hover:bg-emerald-500/20"
                        title="Open Analysis Case & PDF"
                      >
                        Case
                      </button>
                    )}
                    {!readOnly && (
                      <button
                        type="button"
                        disabled={deletingId === cap.id}
                        onClick={() => handleDelete(cap)}
                        className="rounded-lg p-1.5 text-muted transition hover:bg-rose-500/15 hover:text-rose-500 disabled:opacity-50"
                        title="Delete capture"
                      >
                        <AppIcon name={deletingId === cap.id ? 'Loader2' : 'Trash2'} size={14} className={deletingId === cap.id ? 'animate-spin' : ''} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default CaptureGalleryView;
