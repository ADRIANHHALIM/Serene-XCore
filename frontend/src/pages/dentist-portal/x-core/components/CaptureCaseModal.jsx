import React, { useEffect, useState } from 'react';
import { t } from '../workspace/strings.id.mjs';
import AppIcon from '../../../../components/AppIcon';
import ModalPortal from '../../../../components/ui/ModalPortal';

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
    label: 'MPR • Planar mm',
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

  useEffect(() => {
    if (!open || !captureDraft) return;
    setTitle(captureDraft.defaultTitle || t.commands.regionCapture[0]);
  }, [open, captureDraft]);

  useEffect(() => {
    if (!open || saving) return undefined;
    const cancel = (event) => { if (event.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [open, saving, onClose]);

  if (!open || !captureDraft) return null;

  const badge = MODE_BADGES[captureDraft.captureMode];
  const canSubmit = !saving && title.trim().length > 0;

  const submitWith = (openAfterSave) => {
    if (!canSubmit) return;
    onConfirm?.({
      title: title.trim(),
      createCase: false,
      caseId: null,
      openAfterSave,
    });
  };

  return (
    <ModalPortal>
      <div
        role="dialog" aria-modal="true" aria-label={t.commands.regionCapture[0]}
        className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-950 p-5 text-slate-100 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AppIcon name="Camera" size={17} className="text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">{t.commands.regionCapture[0]}</h3>
            </div>
            <span className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${badge?.color || 'text-slate-300'}`}>
              {badge?.label || 'PNG'}
            </span>
          </div>

          <div className="mb-4 overflow-hidden rounded-xl border border-slate-800 bg-black flex items-center justify-center max-h-64">
            {captureDraft.previewUrl && (
              <img
                src={captureDraft.previewUrl}
                alt={t.regionCapture.preview}
                className="max-h-64 w-auto object-contain"
              />
            )}
          </div>

          {badge ? <div className="mb-4 grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-center font-mono text-[11px]">
            <div>
              <div className="text-[10px] text-slate-400">Ukuran Fisik</div>
              <div className="font-semibold text-white">
                {captureDraft.physicalWidthMm?.toFixed(1)} × {captureDraft.physicalHeightMm?.toFixed(1)} mm
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Skala bidang</div>
              <div className="font-semibold text-emerald-300">
                {captureDraft.pixelSpacingMm?.toFixed(4)} mm/px
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Resolusi</div>
              <div className="font-semibold text-cyan-300">
                {captureDraft.outputWidth || captureDraft.widthPx} × {captureDraft.outputHeight || captureDraft.heightPx} px
              </div>
            </div>
          </div> : <p className="mb-4 text-sm text-slate-200">{t.regionCapture.local}</p>}

          <div className="mb-4">
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Judul cuplikan
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Bitewing (41×31 mm) — #36–#37"
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white outline-none focus:border-cyan-400"
            />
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
              {t.regionCapture.cancel}
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => submitWith(false)}
                className="flex items-center gap-1.5 rounded-lg bg-[#483AA0] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#3b2f88] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <AppIcon name={saving ? 'Loader2' : 'Check'} size={14} className={saving ? 'animate-spin' : ''} />
                <span>{saving ? 'Menyimpan…' : (badge ? t.regionCapture.save : t.regionCapture.download)}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};

export default CaptureCaseModal;
