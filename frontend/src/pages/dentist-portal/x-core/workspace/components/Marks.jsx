import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { hand } from '../copilot/hand.mjs';
import useHand from '../copilot/useHand';
import { nameOf, valueOf } from '../describe.mjs';
import { isOutline, isSegmentBrush, isTextual, kindDrawn, measure } from '../state/measurements.mjs';
import { labelAt, placeLabels, wrapped } from '../state/barPlace.mjs';
import { centreOfJoint, endsOf, halfOf, jointPane, readingOf } from '../state/joints.mjs';
import { activeArch, assessImplant, implantFrom, nerveLine } from '../state/plan.mjs';
import { usePointed } from '../state/pointed';
import { asIfTaken, isPeerAnnotation, SEGMENT_COLOURS } from '../state/workspaceState.mjs';
import { fromFlat } from '../volume/arch.mjs';
import { edgesOn } from '../volume/mask.mjs';
import { liesOnSlice } from '../volume/planes.mjs';
import { mmPerUnit } from '../volume/radiograph.mjs';
import { implantShape } from '../volume/implantShape.mjs';
import { cutSurface, facing, partSurfaces, shadowOf } from '../volume/superstructure.mjs';
import { cylinderOutline, runsWithin, tubeOutline } from '../volume/outline.mjs';
import { formatMeasurement, formatMm, formatNumber, t } from '../strings.id.mjs';

const SHAPED = ['nerve', 'implant', 'arch', 'keyview', 'segment', 'joint']; // drawn in a way of their own
/** What of a draft can be seen on a picture. Taking something away is seen on that thing itself. */
const isVisible = ({ kind, removes, offered }) => !removes && !offered && kind !== 'words';
const drawnAs = (kind) => (kind === 'calibrate' ? 'distance' : kind); // a length as well, only a known one
const looks = (kind, selected, lit) => `${kind}${selected ? ' is-selected' : ''}${lit ? ' is-lit' : ''}`;
const flat = (points) => points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
const line = (points) => `M${points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}`;
const toward = ([x, y], [u, v], by) => { const long = Math.hypot(u - x, v - y) || 1; return [x + (((u - x) / long) * by), y + (((v - y) / long) * by)]; };

/** Everything people drew that this picture passes through. */
export default function Marks({ id, state, surface, toScreen, perMm, size: { width, height }, pointer, stroke = null, readOnly }) {
  const { objects, hiddenIds, selectedId, draft, tool, numbers = null } = state;
  const pointed = usePointed();
  const lit = state.density ? null : pointed; // nobody points at a picture for paper
  const shown = objects.filter((object) => !hiddenIds.includes(object.id));
  const draftPoints = draft?.surfaceId === id ? [...draft.points.map(toScreen), ...(pointer ? [pointer] : [])] : null;
  // Sizes given in millimetres (canals, implants) in the units of the picture.
  const mm = mmPerUnit(state.volume);
  const units = mm ? 1 / mm : null;
  // Neighbouring sections show the same objects again; names and handles are on the middle one.
  const aside = id.startsWith('section') && id !== 'section0';
  const common = (object, still) => {
    const pick = tool === 'select' || (!still && tool === 'nerve' && object.kind === 'nerve');
    return { key: object.id, object, aside, toScreen, perMm, units, surface, selected: object.id === selectedId, lit: object.id === lit, number: numbers?.[object.id], pick, grab: pick && !still && !object.locked && !isPeerAnnotation(state, object) };
  };
  const arch = useMemo(() => (state.volume.flat ? null : activeArch(state)), [state.objects, state.proposal, state.volume]); // eslint-disable-line react-hooks/exhaustive-deps
  const size = { mm, perMm, diameter: state.nextImplant.diameter };
  const taken = useMemo(() => (state.proposals?.length ? asIfTaken(state) : state), [state.objects, state.proposals, state.limits]); // eslint-disable-line react-hooks/exhaustive-deps
  const spots = numbers ? numeralSpots(shown.filter((o) => numbers[o.id] && o.kind !== 'joint').map((o) => [o.id, o.kind, o.points.map(toScreen)])) : {};
  const drafts = !state.density && !state.bare ? (state.proposals || []).filter(isVisible) : [];
  const onPlane = new Map([...shown, ...drafts].filter(({ kind }) => !SHAPED.includes(kind)).map((o) => {
    const points = o.points.map(toScreen);
    // A mark belongs to a picture only when all of it lies in that plane.
    return [o.id, liesOnSlice(o, points, surface) ? points : null];
  }));
  const labels = labelsOf([...shown, ...drafts].filter((o) => onPlane.get(o.id) && !numbers?.[o.id]).map((o) => [o, onPlane.get(o.id), wordsOf(o, state.volume, o.id === selectedId)]), { width, height }, [selectedId, lit]);
  const drawn = (list, still = readOnly) => (
    <>
      {list.filter((o) => o.kind === 'segment').map((o) => <SegmentMark key={o.id} object={o} state={state} surface={surface} toScreen={toScreen} named={id === (state.selectedOn ?? 'axial')} pick={tool === 'select'} selected={o.id === selectedId} lit={o.id === lit} number={numbers?.[o.id]} />)}
      {list.filter((o) => o.kind === 'nerve').map((o) => { const { key, ...rest } = common(o, still); return <NerveMark key={key} {...rest} />; })}
      {list.filter((o) => o.kind === 'implant').map((o) => { const { key, ...rest } = common(o, still); return <ImplantMark key={key} {...rest} arch={arch} volume={state.volume} margin={state.limits.nerveMm} deeper={state.limits.apexMm} failing={assessImplant(o.replaces || drafts.includes(o) ? taken : state, o).verdict === 'fail'} />; })}
      {list.filter((o) => o.kind === 'joint').map((o) => { const { key, ...rest } = common(o, still); return <JointMark key={key} {...rest} volume={state.volume} always={state.layout === 'tmj'} />; })}
      {list.filter((o) => onPlane.get(o.id)).map((o) => { const { key, ...rest } = common(o, still); return <PlainMark key={key} {...rest} points={onPlane.get(o.id)} spot={spots[o.id]} />; })}
      {/* Words come after every line, so no neighbour runs through them. */}
      {list.filter((o) => labels[o.id]).map((o) => <Words key={`w${o.id}`} {...labels[o.id]} id={o.id} selected={o.id === selectedId} lit={o.id === lit} pick={tool === 'select'} />)}
    </>
  );
  return (
    <>
      {drawn(shown)}
      {/* What the assistant proposes looks like nothing a person drew, and is not in the way of drawing. */}
      {drafts.length > 0 && <g className="ws-proposed">{surface.planeId === 'axial' && drafts.filter((o) => o.kind === 'arch').map((o) => <ArchMark key={o.id} object={o} volume={state.volume} toScreen={toScreen} selected={o.id === selectedId} lit={o.id === lit} pick={tool === 'select'} />)}{drawn(drafts, true)}</g>}
      {state.proposals && !state.density && !state.bare && <HandStroke id={id} volume={state.volume} surface={surface} toScreen={toScreen} width={width} size={size} />}
      {state.calibrating && surface.planeId === 'image' && <Draft kind="distance" points={state.calibrating.map(toScreen)} />}
      {draftPoints && (draft.kind === 'implant' && draftPoints.length > 1 && pointer
        ? <DraftImplant draft={draft} pointer={pointer} toScreen={toScreen} room={width} {...size} />
        : <Draft kind={draft.kind} points={draftPoints} placed={draft.points.length} />)}
      {stroke && <Outline kind={stroke.kind} points={stroke.line} wide={isSegmentBrush(stroke.kind) ? 2 * state.brushMm * perMm : (stroke.kind === 'brush' && Math.max(4, 1.5 * perMm * (units ?? 1))) || 0} />}
      {pointer && isSegmentBrush(kindDrawn(state)) && !readOnly && <circle className={`ws-ball${kindDrawn(state) === 'segmentErase' ? ' is-erase' : ''}`} cx={pointer[0]} cy={pointer[1]} r={state.brushMm * perMm} />}
    </>
  );
}

/** A line of the jaw that is only proposed. The one in use is part of the axial picture itself. */
function ArchMark({ object, volume, toScreen, selected, lit, pick }) {
  const course = useMemo(() => { const { xs, ys, count } = activeArch({ volume, objects: [object] }); return Array.from({ length: Math.ceil(count / 5) + 1 }, (_, i) => { const at = Math.min(count - 1, i * 5); return fromFlat(volume, [xs[at], ys[at], 0]); }); }, [object, volume]);
  const d = line(course.map(toScreen));
  return (
    <g className={looks('', selected, lit)} style={{ pointerEvents: pick ? 'auto' : 'none' }}>
      <path className="ws-mark-halo" d={d} />
      <path className="ws-mark" d={d} />
      {object.points.map(toScreen).map(([x, y], i) => <circle key={i} className="ws-node" cx={x} cy={y} r={3} />)}
      <path className="ws-hit" d={d} style={{ fill: 'none', strokeWidth: 14, pointerEvents: pick ? 'stroke' : 'none', cursor: 'pointer' }} data-object={object.id} />
    </g>
  );
}

/** What the assistant is drawing right now, the way a person's own drawing looks while it is made. */
function HandStroke({ id, volume, surface, toScreen, width, size }) {
  const ref = useRef(null);
  const stroke = useHand((shown) => (shown?.stroke?.pane === id && shown.stroke.volume === volume ? shown.stroke : null));
  useLayoutEffect(() => {
    const place = { id, volume, element: ref.current.closest('.ws-pane'), surface, toScreen };
    hand.surfaces.add(place);
    return () => { hand.surfaces.delete(place); };
  }, [id, surface, toScreen, volume]);
  const { kind, points = [], pointer, diameter } = stroke || {};
  return (
    <g ref={ref} className="ws-proposed" style={{ pointerEvents: 'none' }}>
      {stroke && (kind === 'implant'
        ? <DraftImplant draft={stroke} pointer={pointer || toScreen(points.at(-1))} toScreen={toScreen} room={width} {...size} diameter={diameter} />
        : <Draft kind={kind} points={[...points.map(toScreen), ...(pointer ? [pointer] : [])]} placed={points.length} />)}
    </g>
  );
}

const awayFrom = ([x, y], [a, b]) => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const along = Math.max(0, Math.min(1, (((x - a[0]) * dx) + ((y - a[1]) * dy)) / ((dx * dx) + (dy * dy) || 1)));
  return Math.hypot(x - a[0] - (dx * along), y - a[1] - (dy * along));
};
const APART = 25;
const AROUND = [[0, 0], [1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, 1], [1, 1], [-1, -1], [2, 0], [-2, 0], [0, -2], [0, 2]];
/** Where the numbers stand on a picture for paper: beside their mark, not on another one. */
function numeralSpots(marks) {
  const taken = [];
  const lines = marks.flatMap(([id, , points]) => points.slice(1).map((point, i) => [id, points[i], point]));
  return Object.fromEntries(marks.map(([id, kind, points]) => {
    // A number is small enough to stand right beside a single point.
    const wanted = kind === 'probe' ? [points[0][0] + 15, points[0][1] - 13] : labelAt(kind, points);
    const free = ([x, y]) => taken.every(([u, v]) => Math.hypot(x - u, y - v) >= APART);
    const clear = (spot) => lines.every(([of, a, b]) => of === id || awayFrom(spot, [a, b]) >= 14);
    const around = AROUND.map(([dx, dy]) => [wanted[0] + (dx * APART), wanted[1] + (dy * APART)]).filter(free);
    const at = around.find(clear) || around[0] || wanted;
    taken.push(at);
    const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]));
    const middle = [xs, ys].map((values) => values.reduce((sum, value) => sum + value, 0) / values.length);
    return [id, { at, to: at === wanted || Math.hypot(at[0] - wanted[0], at[1] - wanted[1]) < 1 ? null : middle }];
  }));
}

/** Two axes are two lines; everything else is drawn in one go. */
const linesOf = (kind, points) => (kind === 'axes' ? [points.slice(0, 2), points.slice(2)] : [points]).filter((run) => run.length > 1);

/** Midpoints as ends and points as controls: a drawn line without the corners of its samples. */
function smooth(points, closed) {
  if (points.length < 6) return `${line(points)}${closed ? 'Z' : ''}`;
  const middle = (a, b) => `${((a[0] + b[0]) / 2).toFixed(2)} ${((a[1] + b[1]) / 2).toFixed(2)}`;
  const at = (p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
  if (!closed) return `M${at(points[0])}${points.slice(1, -1).map((p, i) => `Q${at(p)} ${middle(p, points[i + 2])}`).join('')}L${at(points.at(-1))}`;
  return `M${middle(points.at(-1), points[0])}${points.map((p, i) => `Q${at(p)} ${middle(p, points[(i + 1) % points.length])}`).join('')}Z`;
}

const ellipsePath = ([left, right, top, bottom]) => {
  const [rx, ry] = [Math.hypot(right[0] - left[0], right[1] - left[1]) / 2, Math.hypot(bottom[0] - top[0], bottom[1] - top[1]) / 2];
  const turn = (Math.atan2(right[1] - left[1], right[0] - left[0]) * 180) / Math.PI;
  return `M${left[0]} ${left[1]}A${rx} ${ry} ${turn} 1 1 ${right[0]} ${right[1]}A${rx} ${ry} ${turn} 1 1 ${left[0]} ${left[1]}Z`;
};

function Outline({ kind, points, wide = 0 }) {
  if (points.length < 2) return null;
  const d = smooth(points, isOutline(kind) && points.length > 2);
  if (kind === 'segmentErase') return <path className="ws-brush is-erase" d={d} strokeWidth={wide} />;
  if (wide) return <path className="ws-brush" d={d} strokeWidth={wide} />;
  return <><path className="ws-mark-halo" d={d} /><path className="ws-mark is-filled" d={d} /></>;
}

/** What is being drawn: solid where it is fixed, dashed to where the hand is. */
function Draft({ kind, points, placed = points.length }) {
  let shape = linesOf(kind, points).map(line).join('');
  if (kind === 'ellipse' && points.length > 1) {
    const [[x0, y0], [x1, y1]] = points;
    shape = ellipsePath([[x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2], [(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1]]);
  }
  if (isOutline(kind) && points.length > 2) shape += 'Z';
  return (
    <>
      {shape && <><path className="ws-mark-halo" d={shape} /><path className={`ws-mark is-draft${isOutline(kind) || kind === 'ellipse' ? ' is-filled' : ''}`} d={shape} /></>}
      {points.slice(0, placed).map(([x, y], index) => <circle key={index} className="ws-node" cx={x} cy={y} r={3.5} />)}
    </>
  );
}

let pen = null;
/** Real width of the words, so they can be given room. */
function widthOf(text) {
  pen ??= document.createElement('canvas').getContext('2d');
  pen.font = "13px 'IBM Plex Sans', sans-serif";
  return pen.measureText(text).width;
}

const labelWidth = (text) => Math.ceil(widthOf(text)) + 12;
const LINE = 17;

/** What stands beside a drawing: its words if it is there to say something, otherwise its size. */
function wordsOf(object, volume, selected) {
  const { kind } = object;
  if (isTextual(kind)) return object.label || object.condition ? nameOf(object, []) : selected ? '' : t.kinds[kind]; // eslint-disable-line no-nested-ternary
  if (kind === 'shape' || kind === 'brush') return object.label || '';
  if (kind === 'calibrate') return valueOf(object, volume);
  return formatMeasurement(measure(object, volume)) || '';
}

const RULER = 30; // the slices are along the right edge
/** The words of the drawings on one picture, whole, each with a place of its own; `asked` are shown wherever there is room. */
function labelsOf(marks, { width, height }, asked) {
  const seen = ([x, y]) => x > 0 && x < width && y > 0 && y < height;
  const most = Math.max(90, Math.min(240, Math.max(150, width * 0.45), width - RULER - 20));
  const lines = {};
  const wordy = marks.filter(([, points, text]) => text && points.some(seen)).map(([{ id, kind }, points, text]) => {
    lines[id] = wrapped(text, most, widthOf);
    const size = { width: Math.max(...lines[id].map(labelWidth)), height: 3 + (lines[id].length * LINE) };
    return { id, points, lines: linesOf(kind, points), wanted: labelAt(drawnAs(kind), points, size), ...size };
  });
  // What the pane says itself stays readable: its name, and which side is which.
  const right = width - RULER;
  const said = [[70, 17, 140, 34], [width / 2, 33, 28, 46], [width / 2, height - 23, 28, 30], [18, height / 2, 28, 28], [right - 18, height / 2, 28, 28]]
    .map(([x, y, wide, high]) => ({ left: x - (wide / 2), right: x + (wide / 2), top: y - (high / 2), bottom: y + (high / 2) }));
  // In crowded slices, give the selected finding first choice of readable space.
  wordy.sort((a, b) => Number(b.id === asked[0]) - Number(a.id === asked[0]));
  const places = placeLabels(wordy, { left: 4, top: 4, right: right - 4, bottom: height - 4 }, said, asked);
  return Object.fromEntries(wordy.filter(({ id }) => places[id]).map(({ id, width: wide, height: high }) => [id, { ...places[id], lines: lines[id], wide, high }]));
}

function Words({ id, at: [x, y], away, lines, wide, high, selected, lit, pick }) {
  return (
    <g className={looks('', selected, lit)}>
      {away && <path className="ws-mark is-guide" d={line([[x, y], away])} />}
      <g className="ws-label">
        <rect x={x - (wide / 2)} y={y - (high / 2)} width={wide} height={high} rx={3} data-object={id} style={{ pointerEvents: pick ? 'all' : 'none', cursor: 'pointer' }} />
        {lines.map((words, i) => <text key={i} x={x} y={y - (high / 2) + 14.5 + (i * LINE)} textAnchor="middle">{words}</text>)}
      </g>
    </g>
  );
}

/** Words beside a mark, readable on any grey. `from`: `at` is the left end. */
export function Label({ at: [x, y], text, from = false }) {
  if (!text) return null;
  const width = labelWidth(text);
  const middle = from ? x + (width / 2) : x;
  return (
    <g className="ws-label">
      <rect x={middle - (width / 2)} y={y - 10} width={width} height={20} rx={3} />
      <text x={middle} y={y + 4.5} textAnchor="middle">{text}</text>
    </g>
  );
}

/** In a report a number stands on the picture and the words stand in the table. */
export const Numeral = ({ at: [x, y], children }) => <g className="ws-numeral"><circle cx={x} cy={y} r={11} /><text x={x} y={y + 4.7} textAnchor="middle">{children}</text></g>;

const TICK = 6;
function details(kind, points) {
  const tick = (a, b) => {
    const [x, y] = toward(a, b, TICK);
    const [dx, dy] = [y - a[1], a[0] - x];
    return `M${a[0] - dx} ${a[1] - dy}L${a[0] + dx} ${a[1] + dy}`;
  };
  const arc = (middle, a, b, r) => {
    const [p, q] = [toward(middle, a, r), toward(middle, b, r)];
    const turn = ((p[0] - middle[0]) * (q[1] - middle[1])) - ((p[1] - middle[1]) * (q[0] - middle[0]));
    return `M${p[0]} ${p[1]}A${r} ${r} 0 0 ${turn > 0 ? 1 : 0} ${q[0]} ${q[1]}`;
  };
  if (kind === 'distance') return tick(points[0], points[1]) + tick(points[1], points[0]);
  if (kind === 'path') return tick(points[0], points[1]) + tick(points.at(-1), points.at(-2));
  if (kind === 'angle') {
    const [a, b, c] = points;
    return arc(b, a, c, Math.max(10, Math.min(30, Math.hypot(a[0] - b[0], a[1] - b[1]) * 0.45, Math.hypot(c[0] - b[0], c[1] - b[1]) * 0.45)));
  }
  if (kind === 'axes') return points.map((point, i) => (i % 2 ? '' : tick(point, points[i + 1]) + tick(points[i + 1], point))).join('');
  if (kind === 'perio') {
    // The crest is marked across the root, where its height is read off.
    const [[x0, y0], [x1, y1], [x2, y2]] = points;
    const long = Math.hypot(x2 - x0, y2 - y0) || 1;
    const down = (((x1 - x0) * (x2 - x0)) + ((y1 - y0) * (y2 - y0))) / (long * long);
    const foot = [x0 + ((x2 - x0) * down), y0 + ((y2 - y0) * down)];
    return `${tick(points[0], points[2])}${tick(points[2], points[0])}M${x1} ${y1}L${foot[0]} ${foot[1]}`;
  }
  return '';
}

/** Where the lines of two teeth would meet: the angle that is given is the one between them. */
function meeting([a, b, c, d]) {
  const den = ((a[0] - b[0]) * (c[1] - d[1])) - ((a[1] - b[1]) * (c[0] - d[0]));
  if (Math.abs(den) < 1e-6) return '';
  const along = (((a[0] - c[0]) * (c[1] - d[1])) - ((a[1] - c[1]) * (c[0] - d[0]))) / den;
  const point = [a[0] + ((b[0] - a[0]) * along), a[1] + ((b[1] - a[1]) * along)];
  const from = (p, q) => (Math.hypot(p[0] - point[0], p[1] - point[1]) < Math.hypot(q[0] - point[0], q[1] - point[1]) ? p : q);
  const ends = [from(a, b), from(c, d)];
  return ends.some((end) => Math.hypot(end[0] - point[0], end[1] - point[1]) > 260) ? '' : ends.map((end) => line([end, point])).join('');
}

function PlainMark({ object, points, spot, selected, lit, number, pick, grab, perMm }) {
  const kind = drawnAs(object.kind);
  const wide = kind === 'brush' ? Math.max(4, object.width * perMm) : 0;
  let shape = linesOf(kind, points).map(line).join('');
  let head = null;
  if (kind === 'ellipse') shape = ellipsePath(points);
  if (kind === 'region' || kind === 'brush') shape = smooth(points, kind === 'region');
  if (kind === 'shape') shape = `${line(points)}${object.shape === 'area' ? 'Z' : ''}`;
  if (kind === 'perio') shape = line([points[0], points[2]]);
  if (kind === 'arrow') {
    const [tail, tip] = points;
    const angle = Math.atan2(tip[1] - tail[1], tip[0] - tail[0]);
    const back = (reach, by) => [tip[0] - (reach * Math.cos(angle + by)), tip[1] - (reach * Math.sin(angle + by))];
    head = [tip, back(14, 0.36), back(10, 0), back(14, -0.36)];
    shape = line([tail, back(9, 0)]);
  }
  // Ends reach further than the line, for a hand that wants to move one. What cannot be moved takes no more room than it shows.
  const ends = grab || points.length === 1 ? points : [];
  const handles = kind === 'region' || kind === 'brush' ? (ends.length <= 40 && kind === 'region' ? ends : []) : ends;
  return (
    <g className={looks('', selected, lit)} style={{ pointerEvents: pick ? 'auto' : 'none' }}>
      {kind === 'brush' && <path className="ws-brush" d={shape} strokeWidth={wide} />}
      {kind !== 'brush' && shape && (
        <>
          <path className="ws-mark-halo" d={shape + details(kind, points)} />
          <path className={`ws-mark${['ellipse', 'region'].includes(kind) ? ' is-filled' : ''}`} d={shape} />
          <path className="ws-mark" d={details(kind, points)} />
          {kind === 'axes' && <path className="ws-mark is-guide" d={meeting(points)} />}
          {head && <polygon className="ws-mark-head" points={flat(head)} />}
        </>
      )}
      {shape && <path className="ws-hit" d={shape} style={{ fill: 'none', strokeWidth: Math.max(14, wide), pointerEvents: pick ? 'stroke' : 'none', cursor: grab && kind !== 'shape' ? 'move' : 'pointer' }} data-object={object.id} />}
      {points.length === 1 && <circle className="ws-dot" cx={points[0][0]} cy={points[0][1]} r={3} />}
      {handles.map(([x, y], index) => (
        <g key={index}>
          {selected && grab && kind !== 'shape' && <circle className="ws-node" cx={x} cy={y} r={4.5} />}
          <circle className="ws-hit" cx={x} cy={y} r={kind === 'region' ? 7 : 11} style={{ pointerEvents: pick && (selected || kind !== 'region') ? 'all' : 'none', cursor: grab ? 'move' : 'pointer' }} data-object={object.id} data-handle={index} />
        </g>
      ))}
      {spot?.to && <path className="ws-mark is-guide" d={line([spot.at, spot.to])} />}
      {number && spot && <Numeral at={spot.at}>{number}</Numeral>}
    </g>
  );
}

/**
 * A segment where this picture cuts it. Its edge is worked out once for a slice, in the
 * picture's own millimetres; zooming and moving only change where that is drawn.
 */
function SegmentMark({ object, state, surface, toScreen, named, pick, selected, lit, number }) {
  const { volume, pano } = state;
  const arch = surface.curved ? activeArch(state) : null;
  const loops = useMemo(
    () => edgesOn(object.mask, volume, surface, { arch, slabMm: pano.thicknessMm, toWorld: (point) => fromFlat(volume, point) }),
    [arch, object.mask, pano.thicknessMm, surface, volume],
  );
  const shape = useMemo(() => loops.map((loop) => `M${loop.map(([x, y]) => `${x.toFixed(3)} ${y.toFixed(3)}`).join('L')}Z`).join(''), [loops]);
  if (!shape) return null;
  const [zero, one] = [[0, 0], [1, 0]].map((spot) => toScreen(surface.toWorld(...spot)));
  const perMm = one[0] - zero[0];
  const onScreen = ([x, y]) => [zero[0] + (x * perMm), zero[1] + (y * perMm)];
  const largest = loops.reduce((a, b) => (b.length > a.length ? b : a)).map(onScreen);
  const [xs, ys] = [0, 1].map((axis) => largest.map((point) => point[axis]));
  const top = [(Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...ys) - 16];
  const place = { d: shape, transform: `translate(${zero[0]} ${zero[1]}) scale(${perMm})`, vectorEffect: 'non-scaling-stroke' };
  return (
    <g className={looks('ws-segment', selected, lit)} style={{ '--ws-wax': SEGMENT_COLOURS[object.colour % SEGMENT_COLOURS.length], pointerEvents: pick ? 'auto' : 'none' }}>
      <path className="ws-mark-halo" {...place} />
      <path className="ws-mark is-filled" fillRule="evenodd" {...place} />
      {/* Only the edge can be picked: inside it people still aim, as anywhere else. */}
      <path className="ws-hit" {...place} style={{ fill: 'none', pointerEvents: pick ? 'stroke' : 'none', cursor: 'pointer' }} data-object={object.id} />
      {number && <Numeral at={[top[0], Math.max(14, top[1])]}>{number}</Numeral>}
      {!number && selected && named && !surface.curved && <Label at={[top[0], Math.max(14, top[1])]} text={formatMeasurement(measure(object, volume))} />}
    </g>
  );
}

/**
 * On a flat picture the canal shows where it passes through: a circle to compare with the
 * dark ring in the bone. On the panoramic the whole course is drawn. Points not yet seen
 * in a section stay hollow.
 */
function NerveMark({ object, toScreen, perMm, units, surface, selected, lit, pick, grab }) {
  const course = nerveLine(object).map(toScreen);
  const radius = units ? Math.max(3, (object.diameter / 2) * units * perMm) : 3;
  const piercings = [];
  // Where the canal runs along the picture instead of through it, its course is drawn.
  const courses = surface.curved ? [course] : runsWithin(course, object.diameter / 2)
    .filter((run) => run.length > 1 && Math.hypot(run.at(-1)[0] - run[0][0], run.at(-1)[1] - run[0][1]) > radius * 4);
  if (!surface.curved) {
    for (let i = 1; i < course.length; i += 1) {
      const [a, b] = [course[i - 1], course[i]];
      if ((a[2] <= 0) === (b[2] <= 0) || courses.some((run) => run.includes(a) || run.includes(b))) continue;
      const f = a[2] / (a[2] - b[2]);
      piercings.push([a[0] + ((b[0] - a[0]) * f), a[1] + ((b[1] - a[1]) * f)]);
    }
  }
  const points = object.points.map(toScreen);
  return (
    <g className={looks('ws-nerve', selected, lit)} style={{ pointerEvents: pick ? 'auto' : 'none' }}>
      {courses.filter((run) => run.length > 1).map((run, i) => (
        <g key={`c${i}`}>
          <polygon className="ws-mark-halo" points={flat(tubeOutline(run, radius))} />
          <polygon className="ws-mark is-filled" points={flat(tubeOutline(run, radius))} />
          <path className="ws-hit" style={{ fill: 'none', strokeWidth: Math.max(14, radius * 2), pointerEvents: pick ? 'stroke' : 'none' }} d={line(run)} data-object={object.id} />
        </g>
      ))}
      {piercings.map(([x, y], i) => <g key={`p${i}`}><circle className="ws-mark-halo" cx={x} cy={y} r={radius} /><circle className="ws-mark is-filled" cx={x} cy={y} r={radius} /></g>)}
      {points.map(([x, y, off], index) => {
        if (!surface.curved && Math.abs(off) > 0.75) return null;
        const open = object.unchecked?.includes(index);
        return (
          <g key={index}>
            {!courses.length && !piercings.length && <circle className="ws-mark" cx={x} cy={y} r={radius} />}
            {(open || selected) && <circle className={open ? 'ws-dot is-open' : 'ws-dot'} cx={x} cy={y} r={open ? 3.5 : 2.5} />}
            <circle className="ws-hit" cx={x} cy={y} r={Math.max(12, surface.curved ? 0 : radius)} style={{ pointerEvents: pick ? 'all' : 'none', cursor: grab ? 'move' : 'pointer' }} data-object={object.id} data-handle={index} />
          </g>
        );
      })}
    </g>
  );
}

const CROSS_MM = 11;
/**
 * A joint. In axial slices the long axis of the condyle, with the plane that cuts it drawn
 * across; along the axis its width; across it the three spaces, each with its millimetres.
 */
function JointMark({ object, toScreen, perMm, surface, selected, lit, number, pick, grab, volume, always }) {
  const view = jointPane(surface.planeId);
  const mine = view?.side === halfOf(volume, centreOfJoint(object));
  const poles = object.points.slice(0, 2).map(toScreen);
  const off = Math.max(...poles.map(([, , by]) => Math.abs(by)));
  if (surface.planeId === 'axial' ? !always && off > 2 : !mine) return null;
  const reading = readingOf(volume, object);
  const handles = (points, from) => points.map(([x, y], i) => (
    <g key={from + i}>
      {selected && grab && <circle className="ws-node" cx={x} cy={y} r={from ? 2.8 : 4} />}
      <circle className="ws-hit" cx={x} cy={y} r={10} style={{ cursor: grab ? 'move' : 'pointer' }} data-object={object.id} data-handle={from + i} />
    </g>
  ));
  const group = (children) => <g className={looks('ws-joint', selected, lit)} style={{ pointerEvents: pick ? 'auto' : 'none' }}>{children}</g>;
  const [a, b] = poles;
  const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const axis = <><path className="ws-mark-halo" d={line(poles)} /><path className="ws-mark" d={line(poles)} /><path className="ws-hit" d={line(poles)} style={{ fill: 'none', strokeWidth: 12, pointerEvents: pick ? 'stroke' : 'none', cursor: 'pointer' }} data-object={object.id} /></>;

  if (surface.planeId === 'axial') {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const across = [-(b[1] - a[1]) / long, (b[0] - a[0]) / long].map((value) => value * CROSS_MM * perMm);
    const outer = reading.outer === 0 ? a : b;
    return group(
      <>
        <path className="ws-mark is-guide" d={line([[middle[0] - across[0], middle[1] - across[1]], [middle[0] + across[0], middle[1] + across[1]]])} />
        {axis}{handles(poles, 0)}
        <Label at={[outer[0] + (Math.sign(outer[0] - middle[0]) * 26), outer[1] - 14]} text={`${formatNumber(reading.turn, 0)}°`} />
      </>,
    );
  }
  if (off > surface.near && view.cut === 'along') return null;
  if (view.cut === 'along') return group(<>{axis}{handles(poles, 0)}<Label at={[middle[0], middle[1] + 20]} text={formatMm(reading.wide)} /></>);
  const spaces = object.spaces.map((space, i) => ({ space, at: 2 + (i * 2), ends: endsOf(object, space).map(toScreen) })).filter(({ ends }) => ends.every(([, , by]) => Math.abs(by) <= surface.near));
  return group(
    <>
      {spaces.map(({ space, at, ends }) => {
        const [head, socket] = ends;
        const [x, y] = toward(socket, head, space === 'top' ? -20 : -28);
        return (
          <g key={space}>
            <path className="ws-mark-halo" d={line(ends) + details('distance', ends)} />
            <path className="ws-mark" d={line(ends) + details('distance', ends)} />
            <path className="ws-hit" d={line(ends)} style={{ fill: 'none', strokeWidth: 12, pointerEvents: pick ? 'stroke' : 'none', cursor: 'pointer' }} data-object={object.id} />
            {handles(ends, at)}
            <Label at={[x, y]} text={formatNumber(reading[space], 1)} />
          </g>
        );
      })}
      {number && <Numeral at={[20, 20]}>{number}</Numeral>}
    </>,
  );
}

/** Collar, socket and threads; the outline alone when the picture is too small for more. */
function Fixture({ shape }) {
  if (!shape.body.length) return null; // beside the implant: only its safety zone is in this picture
  return (
    <>
      <polygon className="ws-mark-halo" points={flat(shape.body)} />
      <polygon className="ws-implant-body" points={flat(shape.body)} />
      {shape.socket && <path className="ws-implant-line" d={line(shape.socket)} />}
      {shape.threads.length > 0 && <path className="ws-implant-line" d={`${line(shape.rim)}${shape.threads.map(([a, b, c]) => `M${a[0]} ${a[1]}Q${b[0]} ${b[1]} ${c[0]} ${c[1]}`).join('')}`} />}
    </>
  );
}

/** Crown, abutment and the like: cut by a slice, as a shadow in a picture through the jaw. */
function Superstructure({ surfaces, toScreen, shadow }) {
  return surfaces.map((surface) => {
    if (shadow) return <polygon key={surface.id} className="ws-implant-top" points={flat(shadowOf(surface, toScreen))} />;
    const cuts = cutSurface(surface, toScreen);
    return cuts.length > 0 && <path key={surface.id} className="ws-implant-top" d={cuts.map(line).join('')} />;
  });
}

function ImplantMark({ object, arch, volume, aside, toScreen, perMm, units, surface, selected, lit, number, pick, grab, margin, deeper, failing }) {
  const { points } = object;
  const surfaces = useMemo(() => (units && object.parts ? partSurfaces(object, facing(volume, arch, object), units) : []), [arch, object, units, volume]);
  if (!units) return null; // drawn to size or not at all
  const diameter = object.diameter * units;
  // Distances are worked out on the full cylinder, so that is also what is picked up here.
  const body = cylinderOutline(points, diameter / 2, toScreen, surface.shadow);
  const top = surfaces.length > 0 && <Superstructure surfaces={surfaces} toScreen={toScreen} shadow={surface.shadow} />;
  // A slice above the implant can still pass through its crown.
  if (!body.length) return top ? <g className={`ws-implant${selected ? ' is-selected' : ''}`} style={{ pointerEvents: 'none' }}>{top}</g> : null;
  const ends = points.map(toScreen);
  const holdsAxis = ends.every(([, , off]) => Math.abs(off) < Math.max(2.5, diameter / 2));
  const shape = implantShape(object, toScreen, { perMm: perMm * units, shadow: surface.shadow, unit: 1 / units });
  const zone = cylinderOutline(points, (diameter / 2) + (margin * units), toScreen, surface.shadow, deeper * units);
  const middle = [(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2];
  const right = Math.max(...body.map(([x]) => x));
  return (
    <g className={`${looks('ws-implant', selected, lit)}${failing ? ' is-fail' : ''}`} style={{ pointerEvents: pick ? 'auto' : 'none' }}>
      <polygon className="ws-implant-zone" points={flat(zone)} />
      {top}
      {shape ? <Fixture shape={shape} /> : (
        <>
          <polygon className="ws-mark-halo" points={flat(body)} />
          <polygon className="ws-implant-body" points={flat(body)} />
        </>
      )}
      <polygon className="ws-hit" points={flat(body)} data-object={object.id} style={{ strokeWidth: 4, cursor: grab ? 'move' : 'pointer', pointerEvents: pick ? 'all' : 'none' }} />
      {(holdsAxis || surface.curved) && selected && <line className="ws-mark is-guide" x1={ends[0][0]} y1={ends[0][1]} x2={ends[1][0]} y2={ends[1][1]} />}
      {selected && grab && holdsAxis && !aside && !surface.curved && ends.map(([x, y], index) => (
        <g key={index}>
          <circle className="ws-node" cx={x} cy={y} r={4.5} />
          <circle className="ws-hit" cx={x} cy={y} r={13} style={{ cursor: 'move' }} data-object={object.id} data-handle={index} />
        </g>
      ))}
      {number ? <Numeral at={[right + 18, middle[1]]}>{number}</Numeral> : !aside && <Label from at={[right + 8, middle[1]]} text={object.tooth || t.kinds.implant} />}
    </g>
  );
}

function DraftImplant({ draft, pointer, toScreen, room, perMm: perUnit, mm, diameter }) {
  const [collar] = draft.points;
  const perMm = perUnit / mm;
  const [x0, y0] = toScreen(collar);
  const reach = Math.hypot(pointer[0] - x0, pointer[1] - y0) / perMm;
  // Length comes from the same rule that will place it, so the preview cannot promise another size.
  const planned = implantFrom([0, 0, 0], [reach, 0, 0], { diameter });
  if (!planned) return <circle className="ws-node" cx={x0} cy={y0} r={3.5} />;
  const angle = Math.atan2(pointer[1] - y0, pointer[0] - x0);
  const onScreen = ([along, across]) => [x0 + (((along * Math.cos(angle)) - (across * Math.sin(angle))) * perMm), y0 + (((along * Math.sin(angle)) + (across * Math.cos(angle))) * perMm), 0];
  const shape = implantShape(planned, onScreen, { perMm, shadow: true });
  const text = t.implantSize(diameter, planned.length);
  // A section can be narrower than the words beside the tip. Behind the collar they hide nothing that is being aimed at.
  const wide = labelWidth(text);
  const beside = pointer[0] + 14 + wide <= room;
  const behind = [Math.min(room - (wide / 2) - 2, Math.max((wide / 2) + 2, x0)), y0 + (pointer[1] < y0 ? 22 : -22)];
  return (
    <>
      {shape && <Fixture shape={shape} />}
      <circle className="ws-node" cx={x0} cy={y0} r={3.5} />
      <Label from={beside} at={beside ? [pointer[0] + 14, pointer[1]] : behind} text={text} />
    </>
  );
}
