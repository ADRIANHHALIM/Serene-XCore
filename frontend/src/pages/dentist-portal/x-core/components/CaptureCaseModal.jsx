import React, { useEffect, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';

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
  const [createCase, setCreateCase] = useState(true);

  useEffect(() => {
    if (open && captureDraft) {
      setTitle(captureDraft.defaultTitle || 'Clinical Region Capture');
      setCreateCase(true);
    }
  }, [open, captureDraft]);

  if (!open || !captureDraft) return null;

  const badge = MODE_BADGES[captureDraft.captureMode] || MODE_BADGES.ortho_3d;

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => e.stopPropagation()}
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

        <div className="mb-4 overflow-hidden rounded-xl border border-slate-800 bg-black flex items-center justify-center max-h-72">
          {captureDraft.previewUrl && (
            <img
              src={captureDraft.previewUrl}
              alt="Capture preview"
              className="max-h-72 w-auto object-contain"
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
            placeholder="e.g., Virtual Bitewing #36–#37"
            className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400"
          />
        </div>

        <label className="mb-4 flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/50 px-3 py-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={createCase}
            onChange={(e) => setCreateCase(e.target.checked)}
            className="h-4 w-4 rounded border-slate-600 accent-cyan-400"
          />
          <span>Create dedicated Analysis Case (1 Capture = 1 Case)</span>
        </label>

        {error && (
          <div className="mb-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => onClose?.()}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || !title.trim()}
            onClick={() => onConfirm?.({ title: title.trim(), createCase })}
            className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <AppIcon name={saving ? 'Loader2' : 'Check'} size={14} className={saving ? 'animate-spin' : ''} />
            <span>{saving ? 'Saving Lossless WebP…' : 'Save & Open 2D Case'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default CaptureCaseModal;
