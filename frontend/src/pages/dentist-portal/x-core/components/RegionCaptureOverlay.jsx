import React, { useCallback, useEffect, useRef, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';
import {
  CAPTURE_ASPECT_PRESETS,
  applyAspectRatioToRect,
  clampSelectionRect,
} from '../utils/captureFrustumMath.mjs';

const RegionCaptureOverlay = ({
  active = false,
  onCapture,
  onCancel,
  computePhysicalSize = null,
  capturing = false,
}) => {
  const overlayRef = useRef(null);
  const [aspectPresetId, setAspectPresetId] = useState('free');
  const [dragAnchor, setDragAnchor] = useState(null);
  const [selectionRect, setSelectionRect] = useState(null);

  const activePreset = CAPTURE_ASPECT_PRESETS.find((p) => p.id === aspectPresetId)
    || CAPTURE_ASPECT_PRESETS[0];

  useEffect(() => {
    if (!active) {
      setDragAnchor(null);
      setSelectionRect(null);
    }
  }, [active]);

  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel?.();
      } else if (event.key === 'Enter' && selectionRect && !capturing) {
        event.preventDefault();
        const el = overlayRef.current;
        if (!el) return;
        onCapture?.({
          rect: clampSelectionRect(selectionRect, el.clientWidth, el.clientHeight, 24),
          viewportSize: { width: el.clientWidth, height: el.clientHeight },
          preset: activePreset,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, activePreset, capturing, onCancel, onCapture, selectionRect]);

  const toLocalPoint = useCallback((event) => {
    const el = overlayRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(r.width, event.clientX - r.left)),
      y: Math.max(0, Math.min(r.height, event.clientY - r.top)),
      width: r.width,
      height: r.height,
    };
  }, []);

  const handlePointerDown = useCallback((event) => {
    if (capturing || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const pt = toLocalPoint(event);
    if (!pt) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragAnchor({ x: pt.x, y: pt.y });
    setSelectionRect({ x: pt.x, y: pt.y, width: 4, height: 4 });
  }, [capturing, toLocalPoint]);

  const handlePointerMove = useCallback((event) => {
    if (!dragAnchor || capturing) return;
    event.preventDefault();
    event.stopPropagation();
    const pt = toLocalPoint(event);
    if (!pt) return;
    setSelectionRect(
      applyAspectRatioToRect(dragAnchor, pt, activePreset.ratio, pt.width, pt.height),
    );
  }, [activePreset.ratio, capturing, dragAnchor, toLocalPoint]);

  const handlePointerUp = useCallback((event) => {
    if (!dragAnchor) return;
    event.preventDefault();
    event.stopPropagation();
    try { event.currentTarget.releasePointerCapture?.(event.pointerId); } catch (_) { }
    const pt = toLocalPoint(event);
    setDragAnchor(null);
    if (!pt) return;
    const finalRect = applyAspectRatioToRect(dragAnchor, pt, activePreset.ratio, pt.width, pt.height);
    if (finalRect.width >= 24 && finalRect.height >= 24) {
      setSelectionRect(clampSelectionRect(finalRect, pt.width, pt.height, 24));
    } else {
      setSelectionRect(null);
    }
  }, [activePreset.ratio, dragAnchor, toLocalPoint]);

  if (!active) return null;

  const vw = overlayRef.current?.clientWidth || 1;
  const vh = overlayRef.current?.clientHeight || 1;
  const physical = selectionRect && typeof computePhysicalSize === 'function'
    ? computePhysicalSize(selectionRect, { width: vw, height: vh })
    : null;

  return (
    <div
      ref={overlayRef}
      className="absolute inset-0 z-[95] select-none cursor-crosshair"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Dimmed backdrop with bright cutout over selectionRect */}
      {selectionRect ? (
        <>
          <div className="pointer-events-none absolute left-0 right-0 top-0 bg-slate-950/60" style={{ height: selectionRect.y }} />
          <div className="pointer-events-none absolute left-0 right-0 bottom-0 bg-slate-950/60" style={{ top: selectionRect.y + selectionRect.height }} />
          <div className="pointer-events-none absolute left-0 bg-slate-950/60" style={{ top: selectionRect.y, height: selectionRect.height, width: selectionRect.x }} />
          <div className="pointer-events-none absolute right-0 bg-slate-950/60" style={{ top: selectionRect.y, height: selectionRect.height, left: selectionRect.x + selectionRect.width }} />

          {/* Selection frame + subtle rule-of-thirds */}
          <div
            className="pointer-events-none absolute border-2 border-cyan-400 shadow-[0_0_0_1px_rgba(2,6,23,0.9)]"
            style={{
              left: selectionRect.x,
              top: selectionRect.y,
              width: selectionRect.width,
              height: selectionRect.height,
            }}
          >
            <div className="absolute inset-y-0 left-1/3 w-px bg-cyan-300/25" />
            <div className="absolute inset-y-0 left-2/3 w-px bg-cyan-300/25" />
            <div className="absolute inset-x-0 top-1/3 h-px bg-cyan-300/25" />
            <div className="absolute inset-x-0 top-2/3 h-px bg-cyan-300/25" />

            <div className="absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md border border-cyan-400/50 bg-slate-950/92 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-200 shadow-lg">
              {physical?.widthMm > 0 && physical?.heightMm > 0
                ? `${physical.widthMm.toFixed(1)} × ${physical.heightMm.toFixed(1)} mm`
                : `${Math.round(selectionRect.width)} × ${Math.round(selectionRect.height)} px`}
            </div>
          </div>
        </>
      ) : (
        <div className="pointer-events-none absolute inset-0 bg-slate-950/45 flex items-center justify-center">
          <div className="rounded-xl border border-cyan-500/35 bg-slate-950/90 px-4 py-2 text-xs font-medium text-cyan-200 shadow-2xl">
            Drag to select a clinical region to capture as a calibrated 2D case
          </div>
        </div>
      )}

      {/* Floating aspect ratio & action toolbar */}
      <div
        className="absolute left-1/2 top-4 z-[98] flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950/95 px-3 py-1.5 text-xs text-slate-200 shadow-2xl backdrop-blur-md"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <span className="mr-1 font-mono text-[10px] font-bold uppercase tracking-wider text-cyan-300">
          Capture Region
        </span>
        {CAPTURE_ASPECT_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => setAspectPresetId(preset.id)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
              aspectPresetId === preset.id
                ? 'bg-cyan-500 text-slate-950'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
            }`}
          >
            {preset.label}
          </button>
        ))}

        <div className="mx-1 h-4 w-px bg-slate-700" />

        <button
          type="button"
          disabled={!selectionRect || capturing}
          onClick={() => {
            if (!selectionRect || !overlayRef.current) return;
            onCapture?.({
              rect: clampSelectionRect(selectionRect, overlayRef.current.clientWidth, overlayRef.current.clientHeight, 24),
              viewportSize: { width: overlayRef.current.clientWidth, height: overlayRef.current.clientHeight },
              preset: activePreset,
            });
          }}
          className="flex items-center gap-1.5 rounded-full bg-emerald-500 px-3 py-1 text-[11px] font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <AppIcon name={capturing ? 'Loader2' : 'Camera'} size={13} className={capturing ? 'animate-spin' : ''} />
          <span>{capturing ? 'Rendering…' : 'Capture'}</span>
        </button>

        <button
          type="button"
          disabled={capturing}
          onClick={() => onCancel?.()}
          className="rounded-full bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-300 transition hover:bg-slate-700 hover:text-white"
        >
          Cancel
        </button>
      </div>
    </div>
  );
};

export default RegionCaptureOverlay;
