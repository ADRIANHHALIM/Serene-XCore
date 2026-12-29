import React, { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../workspace/strings.id.mjs';
import AppIcon from '../../../../components/AppIcon';
import {
  CAPTURE_PHYSICAL_PRESETS,
  applyAspectRatioToRect,
  clampSelectionRect,
  computePresetSelectionRect,
  moveSelectionRect,
  resizeSelectionRectByCorner,
} from '../utils/captureFrustumMath.mjs';

const CORNER_HANDLES = [
  { id: 'nw', cursor: 'nwse-resize', style: { top: -5, left: -5 } },
  { id: 'ne', cursor: 'nesw-resize', style: { top: -5, right: -5 } },
  { id: 'sw', cursor: 'nesw-resize', style: { bottom: -5, left: -5 } },
  { id: 'se', cursor: 'nwse-resize', style: { bottom: -5, right: -5 } },
];

const RegionCaptureOverlay = ({
  active = false,
  workstation = false,
  aspectOnly = false,
  onCapture,
  onCancel,
  computePhysicalSize = null,
  getMmPerViewportPx = null,
  capturing = false,
  error = '',
}) => {
  const copy = workstation ? t.regionCapture : t.legacyCapture;
  const overlayRef = useRef(null);
  const [aspectPresetId, setAspectPresetId] = useState('bitewing');
  const [dragState, setDragState] = useState(null);
  const [selectionRect, setSelectionRect] = useState(null);

  const labelOf = (preset) => copy.presets?.[preset.id] ?? preset.label;
  const activePreset = CAPTURE_PHYSICAL_PRESETS.find((p) => p.id === aspectPresetId)
    || CAPTURE_PHYSICAL_PRESETS[0];

  const spawnPresetFrame = useCallback((presetId) => {
    const el = overlayRef.current;
    if (!el) return;
    const vw = el.clientWidth || 800;
    const vh = el.clientHeight || 600;
    const mmPerPx = typeof getMmPerViewportPx === 'function'
      ? getMmPerViewportPx({ width: vw, height: vh })
      : 0.15;
    const nextRect = computePresetSelectionRect(presetId, { width: vw, height: vh }, mmPerPx);
    if (nextRect) {
      setSelectionRect(nextRect);
    }
  }, [getMmPerViewportPx]);

  useEffect(() => {
    if (!active) {
      setDragState(null);
      setSelectionRect(null);
      return;
    }
    if (aspectOnly) {
      setAspectPresetId('free');
      overlayRef.current?.focus();
      return undefined;
    }
    setAspectPresetId('bitewing');
    const raf = window.requestAnimationFrame?.(() => spawnPresetFrame('bitewing'));
    return () => {
      if (raf) window.cancelAnimationFrame?.(raf);
    };
  }, [active, aspectOnly, spawnPresetFrame]);

  const triggerCapture = useCallback(() => {
    if (!selectionRect || capturing || !overlayRef.current) return;
    onCapture?.({
      rect: clampSelectionRect(selectionRect, overlayRef.current.clientWidth, overlayRef.current.clientHeight, 24),
      viewportSize: { width: overlayRef.current.clientWidth, height: overlayRef.current.clientHeight },
      preset: activePreset,
    });
  }, [activePreset, capturing, onCapture, selectionRect]);

  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel?.();
      } else if (event.key === 'Enter' && selectionRect && !capturing && !event.target.closest?.('button')) {
        event.preventDefault();
        triggerCapture();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, capturing, onCancel, selectionRect, triggerCapture]);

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

  const handleBackgroundPointerDown = useCallback((event) => {
    if (capturing || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const pt = toLocalPoint(event);
    if (!pt) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragState({ mode: 'create', anchor: { x: pt.x, y: pt.y } });
    setSelectionRect({ x: pt.x, y: pt.y, width: 4, height: 4 });
  }, [capturing, toLocalPoint]);

  const handleFramePointerDown = useCallback((event) => {
    if (capturing || event.button !== 0 || !selectionRect) return;
    event.preventDefault();
    event.stopPropagation();
    const pt = toLocalPoint(event);
    if (!pt) return;
    overlayRef.current?.setPointerCapture?.(event.pointerId);
    setDragState({
      mode: 'move',
      startPointer: { x: pt.x, y: pt.y },
      originRect: { ...selectionRect },
    });
  }, [capturing, selectionRect, toLocalPoint]);

  const handleCornerPointerDown = useCallback((cornerId, event) => {
    if (capturing || event.button !== 0 || !selectionRect) return;
    event.preventDefault();
    event.stopPropagation();
    overlayRef.current?.setPointerCapture?.(event.pointerId);
    setDragState({
      mode: 'resize',
      corner: cornerId,
      originRect: { ...selectionRect },
    });
  }, [capturing, selectionRect]);

  const handlePointerMove = useCallback((event) => {
    if (!dragState || capturing) return;
    event.preventDefault();
    event.stopPropagation();
    const pt = toLocalPoint(event);
    if (!pt) return;

    if (dragState.mode === 'move') {
      const dx = pt.x - dragState.startPointer.x;
      const dy = pt.y - dragState.startPointer.y;
      setSelectionRect(moveSelectionRect(dragState.originRect, dx, dy, pt.width, pt.height));
      return;
    }

    if (dragState.mode === 'resize') {
      setSelectionRect(
        resizeSelectionRectByCorner(
          dragState.originRect,
          dragState.corner,
          pt,
          activePreset.ratio,
          pt.width,
          pt.height,
          36,
        ),
      );
      return;
    }

    setSelectionRect(
      applyAspectRatioToRect(dragState.anchor, pt, activePreset.ratio, pt.width, pt.height),
    );
  }, [activePreset.ratio, capturing, dragState, toLocalPoint]);

  const handlePointerUp = useCallback((event) => {
    if (!dragState) return;
    event.preventDefault();
    event.stopPropagation();
    try { overlayRef.current?.releasePointerCapture?.(event.pointerId); } catch (_) { }
    const pt = toLocalPoint(event);
    const prevMode = dragState.mode;
    const prevAnchor = dragState.anchor;
    setDragState(null);
    if (!pt) return;

    if (prevMode === 'create' && prevAnchor) {
      const finalRect = applyAspectRatioToRect(prevAnchor, pt, activePreset.ratio, pt.width, pt.height);
      if (finalRect.width >= 24 && finalRect.height >= 24) {
        setSelectionRect(clampSelectionRect(finalRect, pt.width, pt.height, 24));
      } else {
        setSelectionRect(null);
      }
    }
  }, [activePreset.ratio, dragState, toLocalPoint]);

  if (!active) return null;

  const vw = overlayRef.current?.clientWidth || 1;
  const vh = overlayRef.current?.clientHeight || 1;
  const physical = selectionRect && typeof computePhysicalSize === 'function'
    ? computePhysicalSize(selectionRect, { width: vw, height: vh })
    : null;

  const stopAll = (e) => {
    e.stopPropagation();
  };

  return (
    <div
      ref={overlayRef}
      data-ws-capture={workstation || undefined}
      tabIndex={-1}
      className="absolute inset-0 z-[95] select-none cursor-crosshair"
      onPointerDown={handleBackgroundPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onMouseDown={stopAll}
    >
      {/* Dimmed backdrop with bright cutout over selectionRect */}
      {selectionRect ? (
        <>
          <div className="pointer-events-none absolute left-0 right-0 top-0 bg-slate-950/60" style={{ height: selectionRect.y }} />
          <div className="pointer-events-none absolute left-0 right-0 bottom-0 bg-slate-950/60" style={{ top: selectionRect.y + selectionRect.height }} />
          <div className="pointer-events-none absolute left-0 bg-slate-950/60" style={{ top: selectionRect.y, height: selectionRect.height, width: selectionRect.x }} />
          <div className="pointer-events-none absolute right-0 bg-slate-950/60" style={{ top: selectionRect.y, height: selectionRect.height, left: selectionRect.x + selectionRect.width }} />

          {/* Interactive Moveable & Resizable Selection Frame */}
          <div
            data-frame=""
            onPointerDown={handleFramePointerDown}
            onMouseDown={stopAll}
            className={`absolute border-2 border-cyan-400 shadow-[0_0_0_1px_rgba(2,6,23,0.9)] ${
              dragState?.mode === 'move' ? 'cursor-grabbing' : 'cursor-move'
            }`}
            style={{
              left: selectionRect.x,
              top: selectionRect.y,
              width: selectionRect.width,
              height: selectionRect.height,
            }}
          >
            <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-cyan-300/25" />
            <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-cyan-300/25" />
            <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-cyan-300/25" />
            <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-cyan-300/25" />

            {CORNER_HANDLES.map((handle) => (
              <div
                key={handle.id}
                data-handle=""
                onPointerDown={(e) => handleCornerPointerDown(handle.id, e)}
                onMouseDown={stopAll}
                className="absolute h-2.5 w-2.5 rounded-sm border border-slate-950 bg-cyan-300 shadow"
                style={{ ...handle.style, cursor: handle.cursor }}
              />
            ))}

            <div data-frame-label="" className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-slate-950/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-300 border border-cyan-500/40">
              {labelOf(activePreset)}{!aspectOnly && activePreset.subtitle ? ` • ${activePreset.subtitle}` : ''}
            </div>

            <div data-frame-label="" className="pointer-events-none absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md border border-cyan-400/50 bg-slate-950/92 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-200 shadow-lg">
              {physical?.widthMm > 0 && physical?.heightMm > 0
                ? `${physical.widthMm.toFixed(1)} × ${physical.heightMm.toFixed(1)} mm`
                : `${Math.round(selectionRect.width)} × ${Math.round(selectionRect.height)} px`}
            </div>
          </div>
        </>
      ) : (
        <div className="pointer-events-none absolute inset-0 bg-slate-950/45 flex items-center justify-center">
          <div className="rounded-xl border border-cyan-500/35 bg-slate-950/90 px-4 py-2 text-xs font-medium text-cyan-200 shadow-2xl">
            {copy.select}
          </div>
        </div>
      )}

      {/* Floating physical sensor preset & action toolbar */}
      <div
        className="absolute left-1/2 top-4 z-[98] flex w-max max-w-[95vw] -translate-x-1/2 flex-col items-center gap-1.5"
        onPointerDown={stopAll}
        onMouseDown={stopAll}
        onClick={stopAll}
      >
        <div data-presets="" className="flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-slate-700 bg-slate-950/95 px-3 py-1.5 text-xs text-slate-200 shadow-2xl backdrop-blur-md">
          {CAPTURE_PHYSICAL_PRESETS.map((preset) => (
            <button
              key={preset.id}
              aria-pressed={workstation ? aspectPresetId === preset.id : undefined}
              type="button"
              disabled={capturing}
              onClick={(e) => {
                e.stopPropagation();
                setAspectPresetId(preset.id);
                if (aspectOnly) overlayRef.current?.focus();
                if (preset.id === 'free') {
                  setSelectionRect(null);
                } else {
                  spawnPresetFrame(preset.id);
                }
              }}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                aspectPresetId === preset.id
                  ? 'bg-cyan-500 text-slate-950'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
              }`}
              title={preset.widthMm && !aspectOnly ? `${labelOf(preset)} (${preset.subtitle})` : labelOf(preset)}
            >
              {labelOf(preset)}
              {preset.widthMm ? (
                <span className={`ml-1 font-mono text-[9px] ${aspectPresetId === preset.id ? 'text-slate-900' : 'text-slate-400'}`}>
                  {preset.widthMm}{aspectOnly ? ':' : '×'}{preset.heightMm}
                </span>
              ) : null}
            </button>
          ))}

          <div className="mx-1 h-4 w-px bg-slate-700" />

          <button
            type="button"
            data-confirm=""
            disabled={!selectionRect || capturing}
            onClick={(e) => {
              e.stopPropagation();
              triggerCapture();
            }}
            className="flex items-center gap-1.5 rounded-full bg-emerald-500 px-3.5 py-1 text-[11px] font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <AppIcon name={capturing ? 'Loader2' : 'Camera'} size={13} className={capturing ? 'animate-spin' : ''} />
            <span>{capturing ? 'Memproses…' : copy.capture}</span>
          </button>

          <button
            type="button"
            disabled={capturing}
            onClick={(e) => {
              e.stopPropagation();
              onCancel?.();
            }}
            className="rounded-full bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-300 transition hover:bg-slate-700 hover:text-white"
          >
            {copy.cancel}
          </button>
        </div>

        {(!workstation || selectionRect) && <div className="pointer-events-none rounded-full bg-slate-950/85 px-3 py-0.5 text-[10px] text-slate-300 border border-slate-800">
          {copy.move}
        </div>}

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-950/95 px-3 py-1.5 text-xs font-medium text-rose-200 shadow-lg">
            {error}
          </div>
        )}
      </div>
    </div>
  );
};

export default RegionCaptureOverlay;
