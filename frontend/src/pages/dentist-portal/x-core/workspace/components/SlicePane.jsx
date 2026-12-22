import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Glyph from './Glyph';
import SliceRuler from './SliceRuler';
import { paneProjection } from '../volume/arrange.mjs';
import { scaleBarFor, sliceNumber } from '../volume/planes.mjs';
import { extractSlice, indexToWorld, isInside, sampleNearest, storedToNative, worldToIndex } from '../volume/sourceVolume.mjs';
import { applyLut } from '../volume/windowing.mjs';
import { isOnSlice, measure, POINTS_NEEDED } from '../state/measurements.mjs';
import { clampZoom } from '../state/workspaceState.mjs';
import { formatMeasurement, t } from '../strings.id.mjs';

const RETICLE_GAP = 14; // the crosshair stays open in the middle, so it never covers what it points at
const TICK = 5;
const CURSOR = { window: 'ns-resize', pan: 'grab', zoom: 'zoom-in', select: 'default' };
const newId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export default function SlicePane({ planeId, state, dispatch, lut, fitScale, readOnly, spaceHeld, onHover }) {
  const { volume, crosshair, tool, draft, slab, objects, hiddenIds, selectedId } = state;
  const plane = volume.planes[planeId];
  const n = Math.round(crosshair[plane.n.axis]);
  const { zoom, centre } = state.view;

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

  // ---- geometry: pane pixels <-> voxels, at the scale all panes share
  const view = useMemo(
    () => paneProjection(plane, size, fitScale * zoom, centre),
    [centre, fitScale, plane, size, zoom],
  );
  const toIndex = (x, y) => view.toIndex(x, y, n);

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

  // Zooming keeps the voxel under the cursor in place; the other panes follow.
  const zoomAt = (factor, x, y) => {
    const next = clampZoom(zoom * factor);
    const held = toIndex(x, y);
    const moved = centre.map((value, axis) => (axis === plane.n.axis ? value : held[axis] + ((value - held[axis]) * (zoom / next))));
    dispatch({ type: 'view', zoom: next, centre: moved });
  };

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

  const moveCrosshair = (x, y) => dispatch({ type: 'crosshair', index: toIndex(x, y) });

  const panFrom = (drag, x, y) => {
    const projection = paneProjection(plane, size, view.scale, drag.centre);
    const now = projection.toIndex(x, y, n);
    dispatch({ type: 'view', centre: drag.centre.map((value, axis) => (axis === plane.n.axis ? value : value + drag.from[axis] - now[axis])) });
  };

  const onPointerDown = (event) => {
    const [x, y] = local(event);
    paneRef.current.focus({ preventScroll: true });
    let mode = tool;
    if (event.button === 2) mode = 'window';
    else if (event.button === 1 || spaceHeld) mode = 'pan';
    else if (event.button !== 0) return;

    if (POINTS_NEEDED[mode]) {
      const index = toIndex(x, y);
      if (isInside(volume, index)) {
        dispatch({ type: 'draftPoint', planeId, point: indexToWorld(volume, index), id: newId() });
      }
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const handle = event.target.dataset?.handle;
    if (mode === 'select' && event.target.dataset?.object) {
      dispatch({ type: 'select', id: event.target.dataset.object });
      if (handle === undefined || readOnly) return;
      dispatch({ type: 'dragStart', id: event.target.dataset.object });
      dragRef.current = { mode: 'handle', id: event.target.dataset.object, pointIndex: Number(handle) };
      return;
    }
    if (mode === 'select') {
      dispatch({ type: 'select', id: null });
      if (!isInside(volume, toIndex(x, y))) return;
      if (event.detail <= 1) beforeClickRef.current = crosshair;
      moveCrosshair(x, y);
    }
    dragRef.current = { mode, x, y, centre, zoom, window: state.window, from: toIndex(x, y) };
  };

  const onPointerMove = (event) => {
    const [x, y] = local(event);
    const drag = dragRef.current;
    if (!drag) {
      setPointer(draft?.planeId === planeId ? [x, y] : null);
      const index = toIndex(x, y);
      const stored = sampleNearest(volume, index);
      onHover(stored === null ? { outside: true } : { value: storedToNative(volume, stored) });
      return;
    }
    const dx = x - drag.x;
    const dy = y - drag.y;
    if (drag.mode === 'select') moveCrosshair(x, y);
    else if (drag.mode === 'pan') panFrom(drag, x, y);
    else if (drag.mode === 'zoom') dispatch({ type: 'view', zoom: drag.zoom * Math.exp(-dy / 200) });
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
      const index = toIndex(x, y);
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
  const shown = objects.filter((o) => !hiddenIds.includes(o.id) && isOnSlice(o, volume, plane, n));
  const draftPoints = draft?.planeId === planeId
    ? [...draft.points.map((p) => view.toScreen(worldToIndex(volume, p))), ...(pointer ? [pointer] : [])]
    : null;
  const scaleBar = scaleBarFor(view.scale);
  const number = sliceNumber(plane, n);
  const name = t.planes[planeId];
  // Panes shown together share one scale, so one bar speaks for all of them.
  const showScale = planeId === 'axial' || state.layout !== 'mpr' || state.maximized;
  const markedSlices = [...new Set(objects.filter((o) => o.planeId === planeId && !hiddenIds.includes(o.id))
    .map((o) => sliceNumber(plane, worldToIndex(volume, o.points[0])[plane.n.axis])))];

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
            <path d={`M${cx} 0V${cy - RETICLE_GAP}M${cx} ${cy + RETICLE_GAP}V${size.height}M0 ${cy}H${cx - RETICLE_GAP}M${cx + RETICLE_GAP} ${cy}H${size.width}`} />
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
            {draftPoints.map(([x, y], index) => <circle key={index} className="ws-dot" cx={x} cy={y} r={2.5} />)}
          </>
        )}
      </svg>

      <PaneHead name={name} known={volume.orientationKnown}>{t.sliceOf(number, plane.depth)}</PaneHead>
      <PaneTools paneId={planeId} state={state} dispatch={dispatch} />
      {['left', 'right', 'top', 'bottom'].map((side) => (
        <span key={side} className={`ws-side is-${side}${/^[RL]/.test(plane.labels[side]) ? ' is-lateral' : ''}`}>{plane.labels[side]}</span>
      ))}
      {showScale && <div className="ws-scale"><i style={{ width: scaleBar.widthPx }} /><span>{scaleBar.lengthMm} mm</span></div>}
      <SliceRuler volume={volume} plane={plane} n={n} marks={markedSlices} name={name} onStep={(step) => dispatch({ type: 'scroll', planeId, step })} />
    </section>
  );
}

/** Drawn as a dimension line: thin, with end ticks that leave the measured edge itself in view. */
function ObjectMark({ object, points, text, selected, interactive }) {
  const line = points.join(' ');
  const labelAt = object.kind === 'angle' ? points[1] : points[points.length - 1];
  const tick = ([x, y], [toX, toY]) => {
    const length = Math.hypot(toX - x, toY - y) || 1;
    const [dx, dy] = [((toY - y) / length) * TICK, (-(toX - x) / length) * TICK];
    return `M${x - dx} ${y - dy}L${x + dx} ${y + dy}`;
  };
  const ends = object.kind === 'distance' ? tick(points[0], points[1]) + tick(points[1], points[0]) : '';
  return (
    <g className={selected ? 'is-selected' : ''} style={{ pointerEvents: interactive ? 'auto' : 'none' }}>
      {points.length > 1 && (
        <>
          <polyline className="ws-mark-halo" points={line} />
          <polyline className="ws-mark" points={line} />
          <path className="ws-mark" d={ends} />
          <polyline className="ws-hit" fill="none" style={{ fill: 'none', pointerEvents: interactive ? 'stroke' : 'none' }} points={line} data-object={object.id} />
        </>
      )}
      {points.map(([x, y], index) => (
        <g key={index}>
          {object.kind === 'probe' && <circle className="ws-dot" cx={x} cy={y} r={2.5} />}
          {selected && !object.locked && <circle className="ws-handle" cx={x} cy={y} r={7} />}
          <circle className="ws-hit" cx={x} cy={y} r={12} style={{ pointerEvents: interactive ? 'all' : 'none', cursor: object.locked ? 'pointer' : 'move' }} data-object={object.id} data-handle={index} />
        </g>
      ))}
      <text className="ws-mark-label" x={labelAt[0] + 12} y={labelAt[1] - 9}>{text}</text>
    </g>
  );
}

/**
 * The dot follows the raised dot on dental film, which told the reader which way the
 * film faced. Solid: the scan recorded its orientation. Hollow: it did not, so no side
 * letters are shown.
 */
export function PaneHead({ name, known, children = null }) {
  return (
    <div className="ws-pane-head">
      <i className={known ? '' : 'is-hollow'} role="img" aria-label={known ? t.orientationDot.known : t.orientationDot.unknown} title={known ? t.orientationDot.known : t.orientationDot.unknown} />
      <h2>{name}</h2>{children && <span>{children}</span>}
    </div>
  );
}

export function PaneTools({ paneId, state, dispatch }) {
  if (state.layout !== 'mpr') return null;
  const enlarged = state.maximized === paneId;
  const label = enlarged ? t.restore : t.maximize;
  return (
    <div className="ws-pane-tools" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      <button type="button" className="ws-btn is-icon is-quiet" aria-label={`${label}: ${t.planes[paneId]}`} title={label} onClick={() => dispatch({ type: 'maximize', pane: paneId })}>
        <Glyph of={enlarged ? 'restore' : 'maximize'} size={16} />
      </button>
    </div>
  );
}
