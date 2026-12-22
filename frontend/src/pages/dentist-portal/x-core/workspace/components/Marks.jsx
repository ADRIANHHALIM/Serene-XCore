import React from 'react';
import { nameOf } from '../describe.mjs';
import { isTextual, measure } from '../state/measurements.mjs';
import { labelPoint } from '../state/barPlace.mjs';
import { assessImplant, implantFrom, nerveLine } from '../state/plan.mjs';
import { mmPerUnit } from '../volume/radiograph.mjs';
import { cylinderOutline, runsWithin } from '../volume/outline.mjs';
import { formatMeasurement, t } from '../strings.id.mjs';

/** A long note would lie across the anatomy; in full it is in the list and in the report. */
const onPicture = (text = '') => (text.length > 26 ? `${text.slice(0, 24).trimEnd()}…` : text);
const TICK = 5;
/** Everything people drew that this picture passes through. */
export default function Marks({ id, state, surface, toScreen, perMm, pointer, readOnly }) {
  const { objects, hiddenIds, selectedId, draft, tool } = state;
  const shown = objects.filter((object) => !hiddenIds.includes(object.id));
  const draftPoints = draft?.surfaceId === id ? [...draft.points.map(toScreen), ...(pointer ? [pointer] : [])] : null;
  // Sizes given in millimetres (canals, implants) in the units of the picture.
  const mm = mmPerUnit(state.volume);
  const units = mm ? 1 / mm : null;
  const common = (object) => ({
    key: object.id, object, toScreen, perMm, units, surface, selected: object.id === selectedId,
    grab: !readOnly && !object.locked && (tool === 'select' || (tool === 'nerve' && object.kind === 'nerve')), pick: tool === 'select' || (tool === 'nerve' && object.kind === 'nerve'),
  });
  return (
    <>
      {shown.filter((o) => o.kind === 'nerve').map((o) => { const { key, ...rest } = common(o); return <NerveMark key={key} {...rest} />; })}
      {shown.filter((o) => o.kind === 'implant').map((o) => { const { key, ...rest } = common(o); return <ImplantMark key={key} {...rest} margin={state.limits.nerveMm} deeper={state.limits.apexMm} failing={assessImplant(state, o).verdict === 'fail'} />; })}
      {shown.filter((o) => !['nerve', 'implant', 'arch', 'keyview'].includes(o.kind)).map((o) => {
        const points = o.points.map(toScreen);
        // A mark belongs to a picture only when all of it lies in that plane.
        if (surface.curved || points.some(([, , off]) => Math.abs(off) > surface.near)) return null;
        const { key, ...rest } = common(o);
        if (o.kind === 'shape') return <ShapeMark key={key} {...rest} points={points} />;
        return <PlainMark key={key} {...rest} points={points} volume={state.volume} />;
      })}
      {state.calibrating && surface.planeId === 'image' && (
        <>
          <polyline className="ws-mark-halo" points={flat(state.calibrating.map(toScreen))} />
          <polyline className="ws-mark" strokeDasharray="5 4" points={flat(state.calibrating.map(toScreen))} />
        </>
      )}
      {draftPoints && (draft.kind === 'implant' && draftPoints.length > 1
        ? <DraftImplant draft={draft} pointer={pointer} toScreen={toScreen} perMm={perMm} mm={mm} diameter={state.nextImplant.diameter} />
        : (
          <>
            {linesOf(draft.kind, draftPoints).map((run, i) => (
              <g key={i}>
                <polyline className="ws-mark-halo" points={flat(run)} />
                <polyline className="ws-mark" strokeDasharray="5 4" points={flat(run)} />
              </g>
            ))}
            {draftPoints.map(([x, y], index) => <circle key={index} className="ws-dot" cx={x} cy={y} r={2.5} />)}
          </>
        ))}
    </>
  );
}

/** Two axes are two lines; everything else is drawn in one go. */
const linesOf = (kind, points) => (kind === 'axes' ? [points.slice(0, 2), points.slice(2)] : [points]).filter((run) => run.length > 0);

const flat = (points) => points.map(([x, y]) => `${x},${y}`).join(' ');

/** Drawn as a dimension line: thin, with end ticks that leave the measured edge in view. */
function PlainMark({ object, points, selected, pick, grab, volume }) {
  const tick = ([x, y], [toX, toY]) => {
    const length = Math.hypot(toX - x, toY - y) || 1;
    const [dx, dy] = [((toY - y) / length) * TICK, (-(toX - x) / length) * TICK];
    return `M${x - dx} ${y - dy}L${x + dx} ${y + dy}`;
  };
  let ends = '';
  if (object.kind === 'distance') ends = tick(points[0], points[1]) + tick(points[1], points[0]);
  if (object.kind === 'path') ends = tick(points[0], points[1]) + tick(points.at(-1), points.at(-2));
  if (object.kind === 'perio') {
    // The crest is marked across the root, where its height is read off.
    const [[x0, y0], [x1, y1], [x2, y2]] = points;
    const long = Math.hypot(x2 - x0, y2 - y0) || 1;
    const down = (((x1 - x0) * (x2 - x0)) + ((y1 - y0) * (y2 - y0))) / (long * long);
    const foot = [x0 + ((x2 - x0) * down), y0 + ((y2 - y0) * down)];
    ends = `${tick(points[0], points[2])}${tick(points[2], points[0])}M${x1} ${y1}L${foot[0]} ${foot[1]}`;
  }
  if (object.kind === 'arrow') {
    const [[x0, y0], [x, y]] = points;
    const a = Math.atan2(y - y0, x - x0);
    ends = `M${x - (11 * Math.cos(a - 0.4))} ${y - (11 * Math.sin(a - 0.4))}L${x} ${y}L${x - (11 * Math.cos(a + 0.4))} ${y - (11 * Math.sin(a + 0.4))}`;
  }
  const drawn = object.kind === 'perio' ? [[points[0], points[2]]] : linesOf(object.kind, points);
  const at = labelPoint(object.kind, points);
  const text = isTextual(object.kind) ? (object.label || object.condition ? nameOf(object, []) : selected ? '' : t.kinds[object.kind]) : formatMeasurement(measure(object, volume)); // eslint-disable-line no-nested-ternary
  return (
    <g className={selected ? 'is-selected' : ''} style={{ pointerEvents: pick ? 'auto' : 'none' }}>
      {points.length > 1 && (
        <>
          {drawn.map((run, i) => <polyline key={`h${i}`} className="ws-mark-halo" points={flat(run)} />)}
          {drawn.map((run, i) => <polyline key={`m${i}`} className="ws-mark" points={flat(run)} />)}
          <path className="ws-mark" d={ends} />
          {drawn.map((run, i) => <polyline key={`t${i}`} className="ws-hit" style={{ fill: 'none', pointerEvents: pick ? 'stroke' : 'none' }} points={flat(run)} data-object={object.id} />)}
        </>
      )}
      {points.map(([x, y], index) => (
        <g key={index}>
          {points.length === 1 && <circle className="ws-dot" cx={x} cy={y} r={2.5} />}
          {selected && grab && <circle className="ws-handle" cx={x} cy={y} r={7} />}
          <circle className="ws-hit" cx={x} cy={y} r={12} style={{ pointerEvents: pick ? 'all' : 'none', cursor: grab ? 'move' : 'pointer' }} data-object={object.id} data-handle={index} />
        </g>
      ))}
      <text className="ws-mark-label" x={at[0] + 12} y={at[1] - 9}>{onPicture(text)}</text>
    </g>
  );
}

/** Outlines from the older viewer: shown and named here, but not redrawn. */
function ShapeMark({ object, points, selected, pick }) {
  const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]));
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const line = object.shape === 'ellipse'
    ? `M${left} ${(top + bottom) / 2}a${(right - left) / 2} ${(bottom - top) / 2} 0 1 0 ${right - left} 0a${(right - left) / 2} ${(bottom - top) / 2} 0 1 0 ${left - right} 0`
    : `M${points.map(([x, y]) => `${x} ${y}`).join('L')}${object.shape === 'area' ? 'Z' : ''}`;
  return (
    <g className={selected ? 'is-selected' : ''}>
      <path className="ws-mark-halo" d={line} />
      <path className="ws-mark" d={line} />
      <path className="ws-hit" d={line} style={{ fill: 'none', pointerEvents: pick ? 'stroke' : 'none', cursor: 'pointer' }} data-object={object.id} />
      <text className="ws-mark-label" x={right + 8} y={top + 12}>{onPicture(object.label)}</text>
    </g>
  );
}

/**
 * On a flat picture the canal shows where it passes through: a circle to compare with the
 * dark ring in the bone. On the panoramic the whole course is drawn. Points not yet seen
 * in a section stay hollow.
 */
function NerveMark({ object, toScreen, perMm, units, surface, selected, pick, grab }) {
  const line = nerveLine(object).map(toScreen);
  const radius = units ? Math.max(3, (object.diameter / 2) * units * perMm) : 3;
  const piercings = [];
  // Where the canal runs along the picture instead of through it, its course is drawn.
  const courses = surface.curved ? [line] : runsWithin(line, object.diameter / 2)
    .filter((run) => run.length > 1 && Math.hypot(run.at(-1)[0] - run[0][0], run.at(-1)[1] - run[0][1]) > radius * 4);
  if (!surface.curved) {
    for (let i = 1; i < line.length; i += 1) {
      const [a, b] = [line[i - 1], line[i]];
      if ((a[2] <= 0) === (b[2] <= 0) || courses.some((run) => run.includes(a) || run.includes(b))) continue;
      const f = a[2] / (a[2] - b[2]);
      piercings.push([a[0] + ((b[0] - a[0]) * f), a[1] + ((b[1] - a[1]) * f)]);
    }
  }
  const points = object.points.map(toScreen);
  return (
    <g className={`ws-nerve${selected ? ' is-selected' : ''}`} style={{ pointerEvents: pick ? 'auto' : 'none' }}>
      {courses.filter((run) => run.length > 1).map((run, i) => (
        <g key={`c${i}`}>
          <polyline className="ws-nerve-body" style={{ strokeWidth: radius * 2 }} points={flat(run)} />
          <polyline className="ws-mark" points={flat(run)} />
          <polyline className="ws-hit" style={{ fill: 'none', pointerEvents: pick ? 'stroke' : 'none' }} points={flat(run)} data-object={object.id} />
        </g>
      ))}
      {piercings.map(([x, y], i) => <circle key={`p${i}`} className="ws-mark" cx={x} cy={y} r={radius} />)}
      {points.map(([x, y, off], index) => {
        if (!surface.curved && Math.abs(off) > 0.75) return null;
        const open = object.unchecked?.includes(index);
        return (
          <g key={index}>
            {!courses.length && !piercings.length && <circle className="ws-mark" cx={x} cy={y} r={radius} />}
            <circle className={open ? 'ws-dot is-open' : 'ws-dot'} cx={x} cy={y} r={open ? 3.5 : 2.5} />
            <circle className="ws-hit" cx={x} cy={y} r={Math.max(12, surface.curved ? 0 : radius)} style={{ pointerEvents: pick ? 'all' : 'none', cursor: grab ? 'move' : 'pointer' }} data-object={object.id} data-handle={index} />
          </g>
        );
      })}
    </g>
  );
}

function ImplantMark({ object, toScreen, units, surface, selected, pick, grab, margin, deeper, failing }) {
  const { points } = object;
  if (!units) return null; // drawn to size or not at all
  const diameter = object.diameter * units;
  const body = cylinderOutline(points, diameter / 2, toScreen, surface.shadow);
  const ends = points.map(toScreen);
  const holdsAxis = ends.every(([, , off]) => Math.abs(off) < Math.max(2.5, diameter / 2));
  if (!body.length) return null;
  const zone = cylinderOutline(points, (diameter / 2) + (margin * units), toScreen, surface.shadow, deeper * units);
  const middle = [(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2];
  return (
    <g className={`ws-implant${selected ? ' is-selected' : ''}${failing ? ' is-fail' : ''}`} style={{ pointerEvents: pick ? 'auto' : 'none' }}>
      <polygon className="ws-implant-zone" points={flat(zone)} />
      <polygon className="ws-implant-body" points={flat(body)} data-object={object.id} style={{ cursor: grab ? 'move' : 'pointer', pointerEvents: pick ? 'all' : 'none' }} />
      {(holdsAxis || surface.curved) && <line className="ws-mark" x1={ends[0][0]} y1={ends[0][1]} x2={ends[1][0]} y2={ends[1][1]} strokeDasharray="2 4" />}
      {selected && grab && holdsAxis && !surface.curved && ends.map(([x, y], index) => (
        <g key={index}>
          <circle className="ws-handle" cx={x} cy={y} r={7} />
          <circle className="ws-hit" cx={x} cy={y} r={13} style={{ cursor: 'move' }} data-object={object.id} data-handle={index} />
        </g>
      ))}
      <text className="ws-mark-label" x={Math.max(...body.map(([x]) => x)) + 8} y={middle[1]}>{object.tooth || t.kinds.implant}</text>
    </g>
  );
}

function DraftImplant({ draft, pointer, toScreen, perMm: perUnit, mm, diameter }) {
  const [collar] = draft.points;
  const perMm = perUnit / mm;
  const [x0, y0] = toScreen(collar);
  const reach = Math.hypot(pointer[0] - x0, pointer[1] - y0) / perMm;
  // Length comes from the same rule that will place it, so the preview cannot promise another size.
  const planned = implantFrom([0, 0, 0], [reach, 0, 0], { diameter });
  if (!planned) return <circle className="ws-dot" cx={x0} cy={y0} r={2.5} />;
  const angle = Math.atan2(pointer[1] - y0, pointer[0] - x0);
  const [w, h] = [planned.length * perMm, diameter * perMm];
  return (
    <>
      <rect className="ws-implant-body" x={x0} y={y0 - (h / 2)} width={w} height={h} transform={`rotate(${(angle * 180) / Math.PI} ${x0} ${y0})`} />
      <circle className="ws-dot" cx={x0} cy={y0} r={2.5} />
      <text className="ws-mark-label" x={pointer[0] + 14} y={pointer[1]}>{t.implantSize(diameter, planned.length)}</text>
    </>
  );
}
