import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import AppIcon from '../../../../../components/AppIcon';
import { indexToPlane, planeToIndex, scaleBarFor, sliceNumber } from '../volume/planes.mjs';
import { extractSlice, indexToWorld, isInside, sampleNearest, storedToNative, worldToIndex } from '../volume/sourceVolume.mjs';
import { applyLut } from '../volume/windowing.mjs';
import { isOnSlice, measure, POINTS_NEEDED } from '../state/measurements.mjs';
import { formatMeasurement, formatNumber, t } from '../strings.id.mjs';

const ZOOM_RANGE = [0.5, 20];
const clampZoom = (zoom) => Math.max(ZOOM_RANGE[0], Math.min(ZOOM_RANGE[1], zoom));
const CURSOR = { window: 'ns-resize', pan: 'grab', zoom: 'zoom-in', select: 'default' };
const newId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export default function SlicePane({ planeId, state, dispatch, lut, readOnly, spaceHeld, onHover }) {
  const { volume, views, crosshair, tool, draft, slab, objects, hiddenIds, selectedId } = state;
  const plane = volume.planes[planeId];
  const n = Math.round(crosshair[plane.n.axis]);
  const { zoom, pan } = views[planeId];

  const paneRef = useRef(null);
  const canvasRef = useRef(null);
  const bufferRef = useRef(null);
  const dragRef = useRef(null);
  const beforeClickRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [pointer, setPointer] = useState(null);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(paneRef.current);
    return () => observer.disconnect();
  }, []);

  // ---- geometry: pane pixels <-> plane pixels <-> voxels
  const view = useMemo(() => {
    const fit = Math.min(size.width / (plane.width * plane.uSpacing), size.height / (plane.height * plane.vSpacing));
    const scale = (Number.isFinite(fit) && fit > 0 ? fit * 0.96 : 1) * zoom; // screen px per mm
    const sx = plane.uSpacing * scale;
    const sy = plane.vSpacing * scale;
    const left = (size.width / 2) + pan[0] - ((plane.width * sx) / 2);
    const top = (size.height / 2) + pan[1] - ((plane.height * sy) / 2);
    return {
      scale,
      sx,
      sy,
      left,
      top,
      toScreen: (index) => {
        const { u, v } = indexToPlane(plane, index);
        return [left + ((u + 0.5) * sx), top + ((v + 0.5) * sy)];
      },
      toIndex: (x, y) => planeToIndex(plane, ((x - left) / sx) - 0.5, ((y - top) / sy) - 0.5, n),
    };
  }, [n, pan, plane, size, zoom]);

  // ---- pixels
  const thickness = Math.max(1, Math.round(slab.thicknessMm / plane.nSpacing) || 1);
  const slice = useMemo(
    () => extractSlice(volume, plane, n, { thickness, mode: slab.mode }),
    [n, plane, slab.mode, thickness, volume],
  );

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size.width || !size.height) return;
    if (!bufferRef.current || bufferRef.current.width !== plane.width || bufferRef.current.height !== plane.height) {
      bufferRef.current = document.createElement('canvas');
      bufferRef.current.width = plane.width;
      bufferRef.current.height = plane.height;
    }
    const buffer = bufferRef.current;
    const image = new ImageData(plane.width, plane.height);
    applyLut(slice, lut, new Uint32Array(image.data.buffer));
    buffer.getContext('2d').putImageData(image, 0, 0);

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const context = canvas.getContext('2d');
    context.scale(dpr, dpr);
    context.imageSmoothingEnabled = view.sx < 6; // show real voxels once they are large
    context.imageSmoothingQuality = 'high';
    context.drawImage(buffer, view.left, view.top, plane.width * view.sx, plane.height * view.sy);
  }, [lut, plane, size, slice, view]);

  // ---- input
  const local = (event) => {
    const rect = paneRef.current.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };

  const zoomAt = useCallback((factor, x, y) => {
    const next = clampZoom(zoom * factor);
    const ratio = next / zoom;
    const dx = x - (size.width / 2);
    const dy = y - (size.height / 2);
    dispatch({ type: 'view', planeId, patch: { zoom: next, pan: [dx - ((dx - pan[0]) * ratio), dy - ((dy - pan[1]) * ratio)] } });
  }, [dispatch, pan, planeId, size, zoom]);

  // React attaches wheel listeners as passive; zooming needs preventDefault.
  const wheelRef = useRef(null);
  wheelRef.current = (event) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) zoomAt(event.deltaY < 0 ? 1.15 : 1 / 1.15, ...local(event));
    else dispatch({ type: 'scroll', planeId, step: (event.deltaY < 0 ? 1 : -1) * (event.shiftKey ? 5 : 1) });
  };
  useEffect(() => {
    const element = paneRef.current;
    const listener = (event) => wheelRef.current(event);
    element.addEventListener('wheel', listener, { passive: false });
    return () => element.removeEventListener('wheel', listener);
  }, []);

  const moveCrosshair = (x, y) => dispatch({ type: 'crosshair', index: view.toIndex(x, y) });

  const onPointerDown = (event) => {
    const [x, y] = local(event);
    paneRef.current.focus({ preventScroll: true });
    let mode = tool;
    if (event.button === 2) mode = 'window';
    else if (event.button === 1 || spaceHeld) mode = 'pan';
    else if (event.button !== 0) return;

    if (POINTS_NEEDED[mode]) {
      const index = view.toIndex(x, y);
      if (isInside(volume, index)) {
        dispatch({ type: 'draftPoint', planeId, point: indexToWorld(volume, index), id: newId() });
      }
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const handle = event.target.dataset?.handle;
    if (mode === 'select' && event.target.dataset?.object) {
      dispatch({ type: 'select', id: event.target.dataset.object });
      dispatch({ type: 'inspector', open: true, tab: 'properties' });
      if (handle === undefined || readOnly) return;
      dispatch({ type: 'dragStart', id: event.target.dataset.object });
      dragRef.current = { mode: 'handle', id: event.target.dataset.object, pointIndex: Number(handle) };
      return;
    }
    if (mode === 'select') {
      dispatch({ type: 'select', id: null });
      if (!isInside(volume, view.toIndex(x, y))) return;
      if (event.detail <= 1) beforeClickRef.current = crosshair;
      moveCrosshair(x, y);
    }
    dragRef.current = { mode, x, y, pan, zoom, window: state.window };
  };

  const onPointerMove = (event) => {
    const [x, y] = local(event);
    const drag = dragRef.current;
    if (!drag) {
      setPointer(draft?.planeId === planeId ? [x, y] : null);
      const index = view.toIndex(x, y);
      const stored = sampleNearest(volume, index);
      onHover(stored === null ? { outside: true } : { value: storedToNative(volume, stored) });
      return;
    }
    const dx = x - drag.x;
    const dy = y - drag.y;
    if (drag.mode === 'select') moveCrosshair(x, y);
    else if (drag.mode === 'pan') dispatch({ type: 'view', planeId, patch: { pan: [drag.pan[0] + dx, drag.pan[1] + dy] } });
    else if (drag.mode === 'zoom') dispatch({ type: 'view', planeId, patch: { zoom: clampZoom(drag.zoom * Math.exp(-dy / 200)) } });
    else if (drag.mode === 'window') {
      const range = volume.valueRange[1] - volume.valueRange[0];
      dispatch({
        type: 'window',
        patch: {
          width: Math.max(range / 500, drag.window.width + ((dx / 600) * range)),
          center: drag.window.center + ((dy / 600) * range),
        },
      });
    } else if (drag.mode === 'handle') {
      const index = view.toIndex(x, y);
      if (isInside(volume, index)) {
        dispatch({ type: 'dragPoint', id: drag.id, pointIndex: drag.pointIndex, point: indexToWorld(volume, index) });
      }
    }
  };

  const endDrag = () => { dragRef.current = null; };

  const onKeyDown = (event) => {
    const step = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    dispatch({ type: 'scroll', planeId, step });
  };

  // ---- overlay
  const [cx, cy] = view.toScreen(crosshair);
  const crossing = (axis) => Object.values(volume.planes).find((other) => other.n.axis === axis)?.id;
  const shown = objects.filter((o) => !hiddenIds.includes(o.id) && isOnSlice(o, volume, plane, n));
  const draftPoints = draft?.planeId === planeId
    ? [...draft.points.map((p) => view.toScreen(worldToIndex(volume, p))), ...(pointer ? [pointer] : [])]
    : null;
  const scaleBar = scaleBarFor(view.scale);
  const number = sliceNumber(plane, n);
  const name = t.planes[planeId];

  return (
    <section
      ref={paneRef}
      className="ws-pane"
      data-plane={planeId}
      tabIndex={0}
      aria-label={`${name}, ${t.sliceOf(number, plane.depth)}`}
      style={{ cursor: spaceHeld ? 'grab' : CURSOR[tool] || 'crosshair' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={() => { setPointer(null); onHover(null); }}
      onDoubleClick={() => {
        if (tool !== 'select') return;
        // Enlarging a pane is not aiming: put the crosshair back where the first click found it.
        if (beforeClickRef.current) dispatch({ type: 'crosshair', index: beforeClickRef.current });
        dispatch({ type: 'maximize', pane: planeId });
      }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
    >
      <canvas ref={canvasRef} />
      <svg className="ws-overlay" aria-hidden="true">
        {state.crosshairVisible && (
          <g className="ws-crosshair">
            <line x1={cx} x2={cx} y1={0} y2={size.height} stroke={`var(--ws-${crossing(plane.u.axis)})`} />
            <line x1={0} x2={size.width} y1={cy} y2={cy} stroke={`var(--ws-${crossing(plane.v.axis)})`} />
          </g>
        )}
        {shown.map((object) => (
          <ObjectMark
            key={object.id}
            object={object}
            points={object.points.map((p) => view.toScreen(worldToIndex(volume, p)))}
            text={formatMeasurement(measure(object, volume))}
            selected={object.id === selectedId}
            interactive={tool === 'select'}
          />
        ))}
        {draftPoints && (
          <>
            <polyline className="ws-mark-halo" points={draftPoints.join(' ')} />
            <polyline className="ws-mark" strokeDasharray="5 4" points={draftPoints.join(' ')} />
            {draftPoints.map(([x, y], index) => <circle key={index} className="ws-handle" cx={x} cy={y} r={4} />)}
          </>
        )}
      </svg>

      <div className="ws-pane-head"><h2>{name}</h2><span>{t.sliceOf(number, plane.depth)}</span></div>
      <PaneTools paneId={planeId} state={state} dispatch={dispatch} />
      {['left', 'right', 'top', 'bottom'].map((side) => (
        <span key={side} className={`ws-side is-${side}`}>{plane.labels[side]}</span>
      ))}
      <p className="ws-readout">
        W {formatNumber(state.window.width, 0)} &nbsp; L {formatNumber(state.window.center, 0)}
        {thickness > 1 && ` · ${formatNumber(thickness * plane.nSpacing, 1)} mm ${slab.mode === 'max' ? 'MIP' : 'rata-rata'}`}
      </p>
      <div className="ws-scale"><span>{scaleBar.lengthMm} mm</span><i style={{ width: scaleBar.widthPx }} /></div>
      <div className="ws-slider" onPointerDown={(event) => event.stopPropagation()}>
        <input
          type="range"
          aria-label={t.sliceSlider(name)}
          aria-valuetext={t.sliceOf(number, plane.depth)}
          min={1}
          max={plane.depth}
          value={number}
          onChange={(event) => dispatch({ type: 'scroll', planeId, step: Number(event.target.value) - number })}
        />
      </div>
    </section>
  );
}

function ObjectMark({ object, points, text, selected, interactive }) {
  const line = points.join(' ');
  const labelAt = object.kind === 'angle' ? points[1] : points[points.length - 1];
  const state = selected ? ' is-selected' : '';
  return (
    <g style={{ pointerEvents: interactive ? 'auto' : 'none' }}>
      {points.length > 1 && (
        <>
          <polyline className="ws-mark-halo" points={line} />
          <polyline className={`ws-mark${state}`} points={line} />
          <polyline className="ws-hit" fill="none" style={{ fill: 'none', pointerEvents: interactive ? 'stroke' : 'none' }} points={line} data-object={object.id} />
        </>
      )}
      {points.map(([x, y], index) => (
        <g key={index}>
          <circle className={`ws-handle${state}`} cx={x} cy={y} r={object.locked ? 2.5 : 4} />
          <circle className="ws-hit" cx={x} cy={y} r={12} style={{ pointerEvents: interactive ? 'all' : 'none', cursor: object.locked ? 'pointer' : 'move' }} data-object={object.id} data-handle={index} />
        </g>
      ))}
      <text className="ws-mark-label" x={labelAt[0] + 10} y={labelAt[1] - 8}>{text}</text>
    </g>
  );
}

export function PaneTools({ paneId, state, dispatch, children = null }) {
  if (state.layout !== 'mpr') return children ? <div className="ws-pane-tools">{children}</div> : null;
  const enlarged = state.maximized === paneId;
  const label = enlarged ? t.restore : t.maximize;
  return (
    <div className="ws-pane-tools" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      {children}
      <button type="button" className="ws-btn is-icon" aria-label={`${label}: ${t.planes[paneId]}`} title={label} onClick={() => dispatch({ type: 'maximize', pane: paneId })}>
        <AppIcon name={enlarged ? 'Minimize2' : 'Maximize2'} size={15} />
      </button>
    </div>
  );
}
