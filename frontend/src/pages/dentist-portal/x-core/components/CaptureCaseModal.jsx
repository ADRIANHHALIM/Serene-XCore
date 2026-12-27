import React, { useEffect, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';
import ModalPortal from '../../../../components/ui/ModalPortal';
import { listAnalysisCases } from '../../../../features/x-core-analysis/api';

const MODE_BADGES = {
  ortho_3d: {
    label: '3D Ortho • Planar mm',
    color: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
  },
  xray_slab: {
    label: 'X-Ray Slab • Planar mm',
    color: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  },
  mpr_native: {
    label: 'MPR Native • Exact XYZ',
    color: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
};

const CaptureCaseModal = ({
  open = false,
  captureDraft = null,
  saving = false,
  error = '',
  onConfirm,
  onClose,
}) => {
  const [title, setTitle] = useState('');
  const [destination, setDestination] = useState('new'); // 'new' | 'existing'
  const [existingCases, setExistingCases] = useState([]);
  const [loadingCases, setLoadingCases] = useState(false);
  const [selectedCaseId, setSelectedCaseId] = useState('');

  useEffect(() => {
    if (!open || !captureDraft) return;
    setTitle(captureDraft.defaultTitle || 'Clinical Region Capture');
    setDestination('new');
    setSelectedCaseId('');
    let cancelled = false;
    setLoadingCases(true);
    listAnalysisCases()
      .then((rows) => {
        if (!cancelled && Array.isArray(rows)) {
          setExistingCases(rows);
          if (rows[0]?.id) setSelectedCaseId(rows[0].id);
        }
      })
      .catch(() => {
        if (!cancelled) setExistingCases([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingCases(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, captureDraft]);

  if (!open || !captureDraft) return null;

  const badge = MODE_BADGES[captureDraft.captureMode] || MODE_BADGES.ortho_3d;
  const canSubmit = !saving
    && title.trim().length > 0
    && (destination === 'new' || Boolean(selectedCaseId));

  const submitWith = (openAfterSave) => {
    if (!canSubmit) return;
    onConfirm?.({
      title: title.trim(),
      createCase: destination === 'new',
      caseId: destination === 'existing' ? selectedCaseId : null,
      openAfterSave,
    });
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-950 p-5 text-slate-100 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AppIcon name="Camera" size={17} className="text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">Save Calibrated 2D Capture</h3>
            </div>
            <span className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${badge.color}`}>
              {badge.label}
            </span>
          </div>

          <div className="mb-4 overflow-hidden rounded-xl border border-slate-800 bg-black flex items-center justify-center max-h-64">
            {captureDraft.previewUrl && (
              <img
                src={captureDraft.previewUrl}
                alt="Capture preview"
                className="max-h-64 w-auto object-contain"
              />
            )}
          </div>

          <div className="mb-4 grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-center font-mono text-[11px]">
            <div>
              <div className="text-[10px] text-slate-400">Physical Size</div>
              <div className="font-semibold text-white">
                {captureDraft.physicalWidthMm?.toFixed(1)} × {captureDraft.physicalHeightMm?.toFixed(1)} mm
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Calibrated Scale</div>
              <div className="font-semibold text-emerald-300">
                {captureDraft.pixelSpacingMm?.toFixed(4)} mm/px
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Resolution</div>
              <div className="font-semibold text-cyan-300">
                {captureDraft.outputWidth} × {captureDraft.outputHeight} px
              </div>
            </div>
          </div>

          <div className="mb-3">
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Capture / Case Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Bitewing (41×31 mm) — #36–#37"
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400"
            />
          </div>

          <div className="mb-4 space-y-2 rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Save Destination
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDestination('new')}
                className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  destination === 'new'
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                <AppIcon name="PlusCircle" size={14} />
                <span>New Clinical Case</span>
              </button>
              <button
                type="button"
                onClick={() => setDestination('existing')}
                className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  destination === 'existing'
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                <AppIcon name="FolderPlus" size={14} />
                <span>Attach to Existing Case</span>
              </button>
            </div>

            {destination === 'existing' && (
              <div className="pt-1">
                {loadingCases ? (
                  <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2.5 text-xs text-slate-300" role="status">
                    <AppIcon name="Loader2" size={14} className="animate-spin text-[#8B7CF6] shrink-0" />
                    <span>Memuat daftar kasus analisis…</span>
                  </div>
                ) : existingCases.length === 0 ? (
                  <div className="text-xs text-amber-300">
                    No existing analysis cases found. Choose &ldquo;New Clinical Case&rdquo;.
                  </div>
                ) : (
                  <select
                    value={selectedCaseId}
                    onChange={(e) => setSelectedCaseId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                  >
                    {existingCases.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title} ({c.status || 'DRAFT'})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="mb-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => onClose?.()}
              className="rounded-lg px-3.5 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-800"
            >
              Cancel
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => submitWith(false)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Save &amp; Keep Capturing
              </button>
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => submitWith(true)}
                className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <AppIcon name={saving ? 'Loader2' : 'Check'} size={14} className={saving ? 'animate-spin' : ''} />
                <span>{saving ? 'Saving Lossless WebP…' : 'Save & Open 2D Case'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};

export default CaptureCaseModal;
