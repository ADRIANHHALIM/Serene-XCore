import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { applyLut, applyTint } from '../volume/windowing.mjs';
import { BRUSH_MM, ellipseEnds, FEWEST, isOutline, isSegmentBrush, isStroke, kindDrawn, POINTS_NEEDED, thinned } from '../state/measurements.mjs';
import { mmPerUnit } from '../volume/radiograph.mjs';
import { point as light } from '../state/pointed';
import { clampZoom } from '../state/workspaceState.mjs';
import { t } from '../strings.id.mjs';
import { newId } from '../ids.mjs';
import Marks from './Marks';
import { arms, drawingCursor } from './drawingCursor.mjs';

const SAME_SPOT = 8; // pixels within which a second click means "done"
const CURSOR = { window: 'ns-resize', pan: 'grab', zoom: 'zoom-in', select: 'default' };
const DRAG_CURSOR = { pan: 'grabbing', object: 'move', window: 'ns-resize', nudge: 'move', stroke: drawingCursor };

/** Pixels between a place in the window and the line of something drawn. */
function farFrom(element, x, y) {
  const { a, e, f } = element.getScreenCTM();
  if (element.cx) return Math.hypot((element.cx.baseVal.value * a) + e - x, (element.cy.baseVal.value * a) + f - y);
  const long = element.getTotalLength();
  const steps = Math.min(200, Math.ceil((long * a) / 3));
  return Array.from({ length: steps + 1 }, (_, i) => element.getPointAtLength((long * i) / (steps || 1))).reduce((least, spot) => Math.min(least, Math.hypot((spot.x * a) + e - x, (spot.y * a) + f - y)), Infinity);
}

/** What a press here picks. Drawings reach a little further than they show; where several do, it is the nearest. */
function hitAt({ target, clientX, clientY }) {
  if (!target.classList?.contains('ws-hit')) return target.dataset || {};
  const hits = document.elementsFromPoint(clientX, clientY).filter((element) => element.classList.contains('ws-hit'));
  if (hits.every(({ dataset }) => dataset.object === target.dataset.object)) return target.dataset;
  const far = hits.map((element) => farFrom(element, clientX, clientY));
  const nearest = hits[far.indexOf(Math.min(...far))].dataset.object;
  return hits.find(({ dataset }) => dataset.object === nearest).dataset; // the topmost of it, which is its handle where it has one
}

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
  const pointerAim = useRef(null);
  const lastPointer = useRef(null);
  const canvasRef = useRef(null);
  const bufferRef = useRef(null);
  const dragRef = useRef(null);
  const [dragMode, setDragMode] = useState(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [pointer, setPointer] = useState(null);
  const [stroke, setStroke] = useState(null); // millimetres, while the button is down
  const lastClickRef = useRef(null);
  const [keyed, setKeyed] = useState(null); // where the arrow keys have the point of the tool, in pixels

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => flushSync(() => setSize({ width, height }))); // see Stage
    observer.observe(paneRef.current);
    return () => observer.disconnect();
  }, []);

  const perMm = scale * view.zoom;
  const [halfX, halfY] = [((image.width - 1) / 2) * pixel[0], ((image.height - 1) / 2) * pixel[1]];
  // Both drawing and hit testing use the displayed pixel edges, not the pane bounds.
  const left = size.width / 2 - (halfX + pixel[0] / 2 + view.x) * perMm;
  const top = size.height / 2 - (halfY + pixel[1] / 2 + view.y) * perMm;
  const width = image.width * pixel[0] * perMm;
  const height = image.height * pixel[1] * perMm;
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
    context.drawImage(bufferRef.current, left, top, width, height);
  }, [density, height, image, left, lut, perMm, pixel, size, tint, top, width]);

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
  const drawing = Boolean(POINTS_NEEDED[tool] || ['nerve', 'arch', 'segment', 'joint'].includes(tool));
  const refusal = (drawing ? surface.refuses?.(tool) : null)
    || (inHand === 'segmentOutline' && !state.volume.planes[surface.planeId] ? t.refuse.segmentOutline : null)
    || (inHand === 'jointPoles' && surface.planeId !== 'axial' ? t.refuse.jointPoles : null);

  const ready = drawing && !readOnly && !refusal && !spaceHeld && !onNudge && !onSpot && !density;
  const cursor = DRAG_CURSOR[dragMode] || (spaceHeld && 'grab') || (onNudge && 'move') || (onSpot && 'crosshair')
    || (drawing && !(ready && keyed) ? 'not-allowed' : CURSOR[tool] || 'default');
  const aiming = ready && !keyed && (!dragMode || dragMode === 'stroke');

  // A custom OS cursor can be replaced by the host in a remote desktop.
  // Move only the SVG marker, without rendering the entire slice on each event.
  const positionAim = (x, y, target) => {
    const marker = pointerAim.current;
    if (!marker) return;
    const onImage = target?.classList.contains('ws-draw-zone') || (dragMode === 'stroke' && inside(toMm(x, y)));
    if (onImage) marker.setAttribute('transform', `translate(${x} ${y})`);
    else marker.removeAttribute('transform');
  };
  useLayoutEffect(() => {
    // A keyboard shortcut, zoom or resize can change readiness under a still mouse.
    if (!aiming || !lastPointer.current) return;
    const { clientX, clientY } = lastPointer.current;
    const [x, y] = local(lastPointer.current);
    positionAim(x, y, document.elementFromPoint(clientX, clientY));
  }, [aiming, dragMode, left, top, width, height]); // eslint-disable-line react-hooks/exhaustive-deps

  const trackAim = (event, x, y) => {
    if (event.pointerType === 'touch') { clearAim(); return; }
    lastPointer.current = { clientX: event.clientX, clientY: event.clientY };
    positionAim(x, y, event.target);
  };
  const clearAim = () => {
    lastPointer.current = null;
    pointerAim.current?.removeAttribute('transform');
  };

  /** One point of the tool in hand, from a click or from the keyboard. `hold` begins a stroke, for a hand that can make one. */
  const put = ([x, y], { add = false, hold = null } = {}) => {
    const mm = toMm(x, y);
    if (readOnly || !inside(mm) || refusal) return;
    const point = surface.toWorld(...mm);
    const kind = kindDrawn(state);
    const own = draft?.surfaceId === id && draft.kind === kind ? draft.points : [];
    if (kind === 'joint') { dispatch({ type: 'jointSeek', id: newId(), point }); return; }
    if (kind === 'segment') { dispatch({ type: 'segmentSeed', id: newId(), point, on: id, add }); return; }
    const near = (other) => other && Math.hypot(other[0] - x, other[1] - y) <= SAME_SPOT;
    if (tool === 'nerve' || tool === 'arch') {
      // These grow point by point; the same spot twice means there are no more.
      const again = lastClickRef.current?.tool === tool && near(lastClickRef.current.at);
      lastClickRef.current = again ? null : { tool, at: [x, y] };
      if (again) dispatch({ type: 'stopDrawing' });
      else if (tool === 'nerve') dispatch({ type: 'nervePoint', point, checked: Boolean(surface.confirmsDepth), id: newId() });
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
    if (isStroke(kind) && !own.length && hold) { hold({ mode: 'stroke', kind, line: [mm] }); return; }
    if (isSegmentBrush(kind)) { dispatch({ type: 'segmentPaint', points: [point], value: kind === 'segmentPaint' ? 1 : 0, id: newId() }); return; }
    if (isStroke(kind) && !isOutline(kind)) return; // a free line is the path of a hand
    dispatch({ type: 'draftPoint', surfaceId: id, planeId: surface.planeId, point, id: newId() });
  };

  const onPointerDown = (event) => {
    if (event.target.closest?.('button, input')) return;
    const [x, y] = local(event);
    trackAim(event, x, y);
    const mm = toMm(x, y);
    paneRef.current.focus({ preventScroll: true });
    let mode = tool;
    if (event.button === 2) mode = 'window';
    else if (event.button === 1 || spaceHeld) mode = 'pan';
    else if (event.button !== 0) return;
    const begin = (drag) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = { x, y, mm, view, surface, window: state.window, ...drag };
      setDragMode(drag.mode);
    };

    if (mode === tool && onSpot) { if (inside(mm)) onSpot(surface.toWorld(...mm)); return; }
    if (mode === tool && onNudge) { begin({ mode: 'nudge' }); return; }

    const { object: hitId, handle } = hitAt(event);
    const mayGrab = mode === 'select' || (mode === 'nerve' && handle !== undefined) || (mode === 'arch' && handle !== undefined);
    if (mayGrab && hitId) {
      dispatch({ type: 'select', id: hitId, on: id });
      if (state.proposals?.some((item) => item.id === hitId)) return; // a draft is taken over or not, never moved
      const object = state.objects.find((item) => item.id === hitId);
      const movable = handle !== undefined || !['nerve', 'arch', 'shape', 'segment', 'joint'].includes(object?.kind);
      if (!movable || readOnly || object?.locked) return;
      dispatch({ type: 'dragStart', id: hitId });
      begin({ mode: 'object', id: hitId, handle: handle === undefined ? null : Number(handle) });
      return;
    }
    if (mode === tool && drawing) { put([x, y], { add: event.shiftKey, hold: begin }); return; }
    if (mode === 'select') {
      // Deselecting would remove the temporary cut before a second click can enlarge it.
      if (id !== 'oblique') dispatch({ type: 'select', id: null });
      if (!inside(mm)) return;
      onAim?.(surface.toWorld(...mm), { again: event.detail > 1 });
    }
    begin({ mode });
  };

  const onPointerMove = (event) => {
    const [x, y] = local(event);
    trackAim(event, x, y);
    const mm = toMm(x, y);
    const drag = dragRef.current;
    if (keyed && !event.movementX && !event.movementY) return; // the picture moved, not the mouse
    if (keyed) setKeyed(null);
    if (!drag) {
      light(hitAt(event).object ?? null);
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
    setDragMode(null);
    if (drag?.mode === 'object') dispatch({ type: 'dragEnd' });
    // Only the tool that was chosen: the wheel button and the right one borrow the same gestures.
    if (drag?.moved && drag.mode === tool && ['window', 'pan', 'zoom'].includes(tool)) dispatch({ type: 'handled' });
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

  // The keyboard does what a drag or a click does: arrows move the tool, Enter puts its point down.
  const aimAt = (at) => {
    const spot = [Math.min(size.width, Math.max(0, at[0])), Math.min(size.height, Math.max(0, at[1]))];
    const mm = toMm(...spot);
    setKeyed(spot);
    setPointer(spot);
    hover.set({ ...(inside(mm) ? { value: surface.valueAt(...mm) } : { outside: true }), refusal, keyed: true });
  };
  const letGo = () => { setKeyed(null); setPointer(null); hover.set(null); };
  const takesPoints = !readOnly && (drawing || Boolean(onSpot));
  useEffect(() => { if (!takesPoints && keyed) letGo(); });

  const onKeyDown = (event) => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
    const handled = () => { event.preventDefault(); event.stopPropagation(); };
    const middle = [size.width / 2, size.height / 2];
    if (event.key === 'Enter' && takesPoints && !event.repeat && (keyed || draft?.surfaceId !== id)) {
      handled();
      if (!keyed) aimAt(middle);
      else if (onSpot) { if (inside(toMm(...keyed))) onSpot(surface.toWorld(...toMm(...keyed))); }
      else put(keyed, { add: event.shiftKey });
      return;
    }
    const way = { ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowLeft: [-1, 0] }[event.key];
    if (way && keyed) {
      handled();
      const far = (event.shiftKey && 20) || (event.repeat && 6) || 1; // one press is exact, a held key travels
      aimAt([keyed[0] + (way[0] * far), keyed[1] + (way[1] * far)]);
      return;
    }
    if (way && tool === 'zoom') { handled(); onView({ ...view, zoom: clampZoom(view.zoom * (way[1] < 0 || way[0] > 0 ? 1.15 : 1 / 1.15)) }); return; }
    if (way && tool === 'pan') { handled(); onView({ ...view, x: view.x - ((way[0] * 20) / perMm), y: view.y - ((way[1] * 20) / perMm) }); return; }
    if (way && tool === 'window') {
      handled();
      const by = (state.volume.valueRange[1] - state.volume.valueRange[0]) / 60;
      dispatch({ type: 'window', patch: { width: Math.max(by / 8, state.window.width + (way[0] * by)), center: state.window.center + (way[1] * by) } });
      return;
    }
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[event.key];
    if (!step) return;
    handled();
    onStep?.(step);
  };

  return (
    <section
      ref={paneRef}
      className={`ws-pane ${className}`}
      data-surface={id}
      tabIndex={0}
      aria-label={label}
      style={{ cursor }}
      onPointerDown={onPointerDown}
      // Focus was set above. The browser would set it again after this and take it from a
      // field that the click has just opened.
      onMouseDown={(event) => { if (!event.target.closest?.('button, input')) event.preventDefault(); }}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={(event) => { clearAim(); endDrag(event); }}
      onPointerLeave={() => { clearAim(); setPointer(null); hover.set(null); light(null); }}
      onDoubleClick={(event) => { if (tool === 'select' && !event.target.closest('button, input') && !event.target.dataset?.object) onEnlarge?.(); }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
      onFocus={(event) => { if (event.target === event.currentTarget && takesPoints && !dragRef.current && event.target.matches(':focus-visible')) aimAt([size.width / 2, size.height / 2]); }}
      onBlur={() => { if (keyed) letGo(); }}
    >
      <canvas ref={canvasRef} data-mm-per-px={state.volume.flat || id === 'pano' ? undefined : 1 / perMm} />
      <svg className="ws-overlay" aria-hidden="true" pointerEvents={ready ? 'none' : undefined}>
        {/* Match the raster bounds, including pan and zoom. Annotation handles
            above this transparent target keep their own hit areas and cursors. */}
        {ready && !dragMode && !keyed && (
          <rect className="ws-draw-zone" fill="none" pointerEvents="all" style={{ cursor: drawingCursor }}
            x={left} y={top} width={width} height={height} />
        )}
        {size.width > 0 && underlay?.({ toScreen, size, perMm, view })}
        {size.width > 0 && <Marks id={id} state={state} surface={surface} toScreen={toScreen} perMm={perMm / (surface.enlarged ?? 1)} size={size} pointer={pointer} stroke={stroke && { ...stroke, line: stroke.line.map(([sx, sy]) => [(size.width / 2) + ((sx - view.x) * perMm), (size.height / 2) + ((sy - view.y) * perMm)]) }} readOnly={readOnly} />}
        {aiming && <Aim markerRef={pointerAim} allowed />}
        {keyed && !spaceHeld && <Aim at={keyed} allowed={(ready || onSpot) && inside(toMm(...keyed))} />}
      </svg>
      {typeof children === 'function' ? children({ perMm, size, toScreen }) : children}
    </section>
  );
}

/** Pointer and keyboard share the same open centre at the next drawing point. */
function Aim({ at, allowed, markerRef }) {
  const shape = allowed ? arms : 'M-7 0a7 7 0 1 0 14 0a7 7 0 1 0-14 0M-5-5 5 5';
  return <g ref={markerRef} className={markerRef ? 'ws-aim ws-pointer-aim' : 'ws-aim'} transform={at && `translate(${at[0]} ${at[1]})`}><path d={shape} /><path d={shape} /></g>;
}
