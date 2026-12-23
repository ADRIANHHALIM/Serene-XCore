import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { applyLut, applyTint } from '../volume/windowing.mjs';
import { BRUSH_MM, ellipseEnds, FEWEST, isOutline, isSegmentBrush, isStroke, kindDrawn, POINTS_NEEDED, thinned } from '../state/measurements.mjs';
import { mmPerUnit } from '../volume/radiograph.mjs';
import { clampZoom } from '../state/workspaceState.mjs';
import { t } from '../strings.id.mjs';
import { newId } from '../ids.mjs';
import Marks from './Marks';

const SAME_SPOT = 8; // pixels within which a second click means "done"
const CURSOR = { window: 'ns-resize', pan: 'grab', zoom: 'zoom-in', select: 'default' };

/**
 * Every grey picture in the workspace: axial, coronal, sagittal, panoramic, jaw section
 * and implant-aligned plane. A `surface` says what is shown and how pixels relate to the
 * patient; gestures, tools and drawing are the same everywhere, so nothing has to be
 * learned twice.
 *
 *   surface.image    { width, height, data }   stored grey values
 *   surface.pixel    [mm, mm]                  size of one image pixel (1 in a radiograph,
 *                                              whose unit of length is the pixel itself)
 *   surface.toWorld(x, y)                      image millimetres from its centre to patient
 *   surface.project(point) -> [x, y, off]      the inverse, `off` = millimetres off the plane
 *   surface.shadow                             solids show their whole outline, not a cut
 *   surface.refuses(tool)                      reason a tool does not work here, or null
 *   surface.enlarged                           pixels here per unit of what is drawn, when a
 *                                              radiograph is shown on the pixels of another
 *
 * `tint` { image, lut } lays a second picture of the same size over this one: this one green,
 * the other magenta, so whatever is the same in both turns grey. `onNudge(surface, from, to)`
 * and `onSpot(point)` take the left button while two examinations are laid on each other.
 *
 * `view` is { zoom, x, y }: the image position, in millimetres, at the middle of the pane.
 */
export default function ImagePane({
  id, surface, view, onView, scale, state, dispatch, lut, readOnly, spaceHeld, hover, label,
  onAim, onStep, onEnlarge, onMenu, onNudge = null, onNudged = null, onSpot = null, tint = null, places = null, underlay = null, children = null, className = '',
}) {
  const { tool, draft, density = null } = state; // `density`: drawn for paper
  const { image, pixel } = surface;
  const paneRef = useRef(null);
  const canvasRef = useRef(null);
  const bufferRef = useRef(null);
  const dragRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [pointer, setPointer] = useState(null);
  const [stroke, setStroke] = useState(null); // millimetres, while the button is down
  const lastClickRef = useRef(null);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => flushSync(() => setSize({ width, height }))); // see Stage
    observer.observe(paneRef.current);
    return () => observer.disconnect();
  }, []);

  const perMm = scale * view.zoom;
  const [halfX, halfY] = [((image.width - 1) / 2) * pixel[0], ((image.height - 1) / 2) * pixel[1]];
  const toScreen = useMemo(() => (point) => {
    const [x, y, off] = surface.project(point);
    return [(size.width / 2) + ((x - view.x) * perMm), (size.height / 2) + ((y - view.y) * perMm), off];
  }, [perMm, size, surface, view.x, view.y]);
  // Tells the bar of the selected object how to find it on this picture.
  useLayoutEffect(() => {
    if (!places) return undefined;
    places.surfaces.set(id, { element: paneRef.current, surface, toScreen, size });
    places.moved?.();
    return () => { places.surfaces.delete(id); };
  }, [id, places, size, surface, toScreen]);
  const toMm = (x, y) => [((x - (size.width / 2)) / perMm) + view.x, ((y - (size.height / 2)) / perMm) + view.y];
  const inside = ([x, y]) => Math.abs(x) <= halfX + (pixel[0] / 2) && Math.abs(y) <= halfY + (pixel[1] / 2);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size.width || !size.height) return;
    if (bufferRef.current?.width !== image.width || bufferRef.current?.height !== image.height) {
      bufferRef.current = document.createElement('canvas');
      bufferRef.current.width = image.width;
      bufferRef.current.height = image.height;
    }
    const pixels = new ImageData(image.width, image.height);
    if (tint) applyTint(image.data, lut, tint, new Uint32Array(pixels.data.buffer));
    else applyLut(image.data, lut, new Uint32Array(pixels.data.buffer));
    bufferRef.current.getContext('2d').putImageData(pixels, 0, 0);
    const dpr = density || window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const context = canvas.getContext('2d');
    context.scale(dpr, dpr);
    const [sx, sy] = [pixel[0] * perMm, pixel[1] * perMm];
    context.imageSmoothingEnabled = sx < 6; // show real voxels once they are large
    context.imageSmoothingQuality = 'high';
    context.drawImage(
      bufferRef.current,
      (size.width / 2) + ((-halfX - (pixel[0] / 2) - view.x) * perMm),
      (size.height / 2) + ((-halfY - (pixel[1] / 2) - view.y) * perMm),
      image.width * sx,
      image.height * sy,
    );
  }, [density, halfX, halfY, image, lut, perMm, pixel, size, tint, view.x, view.y]);

  const local = (event) => {
    const rect = paneRef.current.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };

  // React attaches wheel listeners as passive; zooming needs preventDefault.
  const wheelRef = useRef(null);
  wheelRef.current = (event) => {
    event.preventDefault();
    if (onStep && !event.ctrlKey && !event.metaKey) { onStep((event.deltaY < 0 ? 1 : -1) * (event.shiftKey ? 5 : 1)); return; }
    const [x, y] = toMm(...local(event));
    const zoom = clampZoom(view.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15));
    const keep = view.zoom / zoom;
    onView({ zoom, x: x + ((view.x - x) * keep), y: y + ((view.y - y) * keep) });
  };
  useEffect(() => {
    const element = paneRef.current;
    const listener = (event) => wheelRef.current(event);
    element.addEventListener('wheel', listener, { passive: false });
    return () => element.removeEventListener('wheel', listener);
  }, []);

  const inHand = kindDrawn(state);
  const refusal = (POINTS_NEEDED[tool] || ['nerve', 'arch', 'segment', 'joint'].includes(tool) ? surface.refuses?.(tool) : null)
    || (inHand === 'segmentOutline' && !state.volume.planes[surface.planeId] ? t.refuse.segmentOutline : null)
    || (inHand === 'jointPoles' && surface.planeId !== 'axial' ? t.refuse.jointPoles : null);

  const onPointerDown = (event) => {
    if (event.target.closest?.('button, input')) return;
    const [x, y] = local(event);
    const mm = toMm(x, y);
    paneRef.current.focus({ preventScroll: true });
    let mode = tool;
    if (event.button === 2) mode = 'window';
    else if (event.button === 1 || spaceHeld) mode = 'pan';
    else if (event.button !== 0) return;
    const begin = (drag) => { event.currentTarget.setPointerCapture(event.pointerId); dragRef.current = { x, y, mm, view, surface, window: state.window, ...drag }; };

    if (mode === tool && onSpot) { if (inside(mm)) onSpot(surface.toWorld(...mm)); return; }
    if (mode === tool && onNudge) { begin({ mode: 'nudge' }); return; }

    const { object: hitId, handle } = event.target.dataset || {};
    const mayGrab = mode === 'select' || (mode === 'nerve' && handle !== undefined) || (mode === 'arch' && handle !== undefined);
    if (mayGrab && hitId) {
      dispatch({ type: 'select', id: hitId, on: id });
      const object = state.objects.find((item) => item.id === hitId);
      const movable = handle !== undefined || !['nerve', 'arch', 'shape', 'segment', 'joint'].includes(object?.kind);
      if (!movable || readOnly || object?.locked) return;
      dispatch({ type: 'dragStart', id: hitId });
      begin({ mode: 'object', id: hitId, handle: handle === undefined ? null : Number(handle) });
      return;
    }
    if (POINTS_NEEDED[mode] || mode === 'nerve' || mode === 'arch' || mode === 'segment' || mode === 'joint') {
      if (!inside(mm) || refusal) return;
      const point = surface.toWorld(...mm);
      const kind = kindDrawn(state);
      const own = draft?.surfaceId === id && draft.kind === kind ? draft.points : [];
      if (kind === 'joint') { dispatch({ type: 'jointSeek', id: newId(), point }); return; }
      if (kind === 'segment') { dispatch({ type: 'segmentSeed', id: newId(), point, on: id, add: event.shiftKey }); return; }
      const near = (other) => other && Math.hypot(other[0] - x, other[1] - y) <= SAME_SPOT;
      if (mode === 'nerve' || mode === 'arch') {
        // These grow point by point; the same spot twice means there are no more.
        const again = lastClickRef.current?.tool === mode && near(lastClickRef.current.at);
        lastClickRef.current = again ? null : { tool: mode, at: [x, y] };
        if (again) dispatch({ type: 'stopDrawing' });
        else if (mode === 'nerve') dispatch({ type: 'nervePoint', point, checked: Boolean(surface.confirmsDepth), id: newId() });
        else dispatch({ type: 'archPoint', point });
        return;
      }
      const again = near(own.length ? toScreen(own.at(-1)) : null) || (isOutline(kind) && own.length > 2 && near(toScreen(own[0])));
      if (again) { if (own.length >= FEWEST[kind]) dispatch({ type: 'finishDraft', id: newId() }); return; }
      if (kind === 'ellipse' && own.length === 1) {
        const [cx, cy] = surface.project(own[0]);
        dispatch({ type: 'drawn', kind, surfaceId: id, planeId: surface.planeId, id: newId(), points: ellipseEnds([cx, cy], mm).map((end) => surface.toWorld(...end)) });
        return;
      }
      if (isStroke(kind) && !own.length) { begin({ mode: 'stroke', kind, line: [mm] }); return; }
      dispatch({ type: 'draftPoint', surfaceId: id, planeId: surface.planeId, point, id: newId() });
      return;
    }
    if (mode === 'select') {
      dispatch({ type: 'select', id: null });
      if (!inside(mm)) return;
      onAim?.(surface.toWorld(...mm), { again: event.detail > 1 });
    }
    begin({ mode });
  };

  const onPointerMove = (event) => {
    const [x, y] = local(event);
    const mm = toMm(x, y);
    const drag = dragRef.current;
    if (!drag) {
      setPointer(draft?.surfaceId === id || isSegmentBrush(inHand) ? [x, y] : null);
      hover.set(inside(mm) ? { value: surface.valueAt(...mm), refusal } : { outside: true, refusal });
      return;
    }
    const [dx, dy] = [x - drag.x, y - drag.y];
    drag.moved = drag.moved || Math.hypot(dx, dy) > 4;
    // Positions come from the picture the drag began on; aiming may replace it underneath.
    if (drag.mode === 'stroke') {
      const last = drag.line.at(-1);
      if (isSegmentBrush(drag.kind)) setPointer([x, y]);
      if (drag.moved && inside(mm) && Math.hypot(mm[0] - last[0], mm[1] - last[1]) * perMm >= 2) { drag.line = [...drag.line, mm]; setStroke({ kind: drag.kind, line: drag.line }); }
    } else if (drag.mode === 'select') { if (inside(mm)) onAim?.(drag.surface.toWorld(...mm), { dragging: true }); }
    else if (drag.mode === 'nudge') onNudge?.(drag.surface, drag.mm, mm);
    else if (drag.mode === 'pan') onView({ ...drag.view, x: drag.view.x - (dx / perMm), y: drag.view.y - (dy / perMm) });
    else if (drag.mode === 'zoom') {
      // Around the spot where the drag began, as with the wheel: that is what is being looked at.
      const zoom = clampZoom(drag.view.zoom * Math.exp(-dy / 200));
      const keep = drag.view.zoom / zoom;
      onView({ zoom, x: drag.mm[0] + ((drag.view.x - drag.mm[0]) * keep), y: drag.mm[1] + ((drag.view.y - drag.mm[1]) * keep) });
    }
    else if (drag.mode === 'window' && drag.moved) {
      const range = state.volume.valueRange[1] - state.volume.valueRange[0];
      dispatch({ type: 'window', patch: { width: Math.max(range / 500, drag.window.width + ((dx / 600) * range)), center: drag.window.center + ((dy / 600) * range) } });
    } else if (drag.mode === 'object' && (drag.moved || drag.handle !== null)) {
      const [from, to] = [drag.surface.toWorld(...drag.mm), drag.surface.toWorld(...mm)];
      dispatch({ type: 'dragPoint', id: drag.id, pointIndex: drag.handle, delta: to.map((value, axis) => value - from[axis]), checked: Boolean(surface.confirmsDepth) });
    }
  };

  const endDrag = (event) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.mode === 'object') dispatch({ type: 'dragEnd' });
    if (drag?.mode === 'nudge' && drag.moved) onNudged?.();
    if (drag?.mode === 'stroke') {
      setStroke(null);
      if (event.type !== 'pointerup') return;
      // Half a pixel off is not a detail anybody drew.
      const line = thinned(drag.line, 0.5 / perMm).map((spot) => drag.surface.toWorld(...spot));
      const made = { surfaceId: id, planeId: drag.surface.planeId, id: newId() };
      if (isSegmentBrush(drag.kind)) { dispatch({ type: 'segmentPaint', points: line, value: drag.kind === 'segmentPaint' ? 1 : 0, id: made.id }); return; }
      if (line.length >= FEWEST[drag.kind]) dispatch({ type: 'drawn', kind: drag.kind, ...made, points: line, ...(drag.kind === 'brush' ? { width: BRUSH_MM / (mmPerUnit(state.volume) ?? 0.1) } : {}) });
      else if (isOutline(drag.kind) && !drag.moved) dispatch({ type: 'draftPoint', ...made, point: line[0] });
    }
    if (drag?.mode === 'select' && !drag.moved && event.type === 'pointerup' && inside(drag.mm)) onAim?.(drag.surface.toWorld(...drag.mm), { settled: true });
    if (drag?.mode === 'window' && !drag.moved && event.type === 'pointerup') {
      // The right button takes the hand off whatever it is drawing. Only an idle hand gets a menu.
      if (tool !== 'select' || state.calibrating) { setPointer(null); dispatch({ type: 'stopDrawing' }); return; }
      onMenu?.({ x: event.clientX, y: event.clientY, point: inside(drag.mm) ? surface.toWorld(...drag.mm) : null, surface, surfaceId: id });
    }
  };

  const onKeyDown = (event) => {
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[event.key];
    if (!step || event.target !== event.currentTarget) return;
    event.preventDefault();
    event.stopPropagation();
    onStep?.(step);
  };

  return (
    <section
      ref={paneRef}
      className={`ws-pane ${className}`}
      data-surface={id}
      tabIndex={0}
      aria-label={label}
      style={{ cursor: spaceHeld ? 'grab' : (onNudge && 'move') || (onSpot && 'crosshair') || (refusal && 'not-allowed') || CURSOR[tool] || 'crosshair' }}
      onPointerDown={onPointerDown}
      // Focus was set above. The browser would set it again after this and take it from a
      // field that the click has just opened.
      onMouseDown={(event) => { if (!event.target.closest?.('button, input')) event.preventDefault(); }}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={() => { setPointer(null); hover.set(null); }}
      onDoubleClick={(event) => { if (tool === 'select' && !event.target.closest('button, input') && !event.target.dataset?.object) onEnlarge?.(); }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
    >
      <canvas ref={canvasRef} />
      <svg className="ws-overlay" aria-hidden="true">
        {size.width > 0 && underlay?.({ toScreen, size, perMm, view })}
        {size.width > 0 && <Marks id={id} state={state} surface={surface} toScreen={toScreen} perMm={perMm / (surface.enlarged ?? 1)} pointer={pointer} stroke={stroke && { ...stroke, line: stroke.line.map(([sx, sy]) => [(size.width / 2) + ((sx - view.x) * perMm), (size.height / 2) + ((sy - view.y) * perMm)]) }} readOnly={readOnly} />}
      </svg>
      {typeof children === 'function' ? children({ perMm, size, toScreen }) : children}
    </section>
  );
}
