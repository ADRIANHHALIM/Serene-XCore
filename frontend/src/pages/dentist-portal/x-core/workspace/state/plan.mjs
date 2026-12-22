import { computeImplantEndpoints } from '../../utils/implantMprMath.mjs';
import { sampleNerveCanalCenterline } from '../../utils/nerveCanalGeometry.mjs';
import { buildArch, flatDirection, flatHeight, toFlat } from '../volume/arch.mjs';
import { mmPerUnit, showsBothSides } from '../volume/radiograph.mjs';

/**
 * Planning objects: the arch, nerve canals and implants. Everything derived from them
 * (distances, verdicts, tooth numbers) is computed here on demand and never stored, so
 * moving a nerve point cannot leave an old verdict behind.
 */

/** `apexMm` is room for the drill, which goes deeper than the implant. */
export const LIMITS = Object.freeze({ nerveMm: 2, apexMm: 3, implantMm: 3 });
export const DIAMETERS = Object.freeze([3, 3.3, 3.5, 3.75, 4.1, 4.3, 4.8, 5, 6]);
export const LENGTHS = Object.freeze([6, 7, 8, 9, 10, 11, 12, 13, 14, 16]);
export const DEFAULT_DIAMETER = 4.1;
export const DEFAULT_LENGTH = 10;
export const NERVE_DIAMETER = 2.5;

const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (a, direction, by) => a.map((value, axis) => value + (direction[axis] * by));
const size = (a) => Math.hypot(...a);
const nearest = (list, value) => list.reduce((best, item) => (Math.abs(item - value) < Math.abs(best - value) ? item : best));

export const nerveName = { right: 'nerve-right', left: 'nerve-left' };

/* ---- arch ---- */

/** The arch in use: a person's own, or the proposal that still waits for one. */
export const archObject = (state) => state.objects.find((object) => object.kind === 'arch') || null;
export const archPoints = (state) => archObject(state)?.points || state.proposal || null;

const curves = new WeakMap();
export function activeArch(state) {
  const points = archPoints(state);
  if (!points) return null;
  if (!curves.has(points)) curves.set(points, buildArch(points.map((point) => toFlat(state.volume, point))));
  return curves.get(points);
}

/* ---- teeth ---- */

// Mean mesiodistal crown widths in millimetres, midline to third molar (Wheeler).
const WIDTHS = { upper: [8.5, 6.5, 7.5, 7, 7, 10, 9, 8.5], lower: [5, 5.5, 7, 7, 7, 11, 10.5, 10] };
const QUADRANT = { upper: { right: 1, left: 2 }, lower: { right: 4, left: 3 } };

/**
 * Where each tooth is expected along the arch. Average widths laid out from the midline,
 * so this is a way to get around, not an identification. Without a known orientation
 * right and left cannot be told apart and no numbers are given at all.
 */
export function toothSites(volume, arch, jaw, midline = null) {
  if (!arch || !volume.orientationKnown) return [];
  const middle = midline ?? arch.frontS;
  return ['right', 'left'].flatMap((side) => {
    let edge = 0;
    return WIDTHS[jaw].map((width, i) => {
      const distance = edge + (width / 2);
      edge += width;
      return { tooth: String((QUADRANT[jaw][side] * 10) + i + 1), s: middle + (side === 'left' ? distance : -distance), width };
    });
  }).filter(({ s }) => s >= 0 && s <= arch.length).sort((a, b) => a.s - b.s);
}

export const toothAt = (sites, s) => sites.find((site) => Math.abs(site.s - s) <= site.width / 2)?.tooth || '';

/* ---- implants ---- */

/** Upper jaw when the apex points up. Read from the implant itself, so it cannot disagree. */
export const jawOf = (volume, implant) => {
  const axis = minus(implant.points[1], implant.points[0]);
  if (volume.flat) return axis[1] < 0 ? 'upper' : 'lower';
  const up = flatDirection(volume, [0, 0, 1]);
  return (axis[0] * up[0]) + (axis[1] * up[1]) + (axis[2] * up[2]) > 0 ? 'upper' : 'lower';
};

/**
 * Second click gives the direction; the length snaps to one that is made. `mm` is the
 * size of one unit of the points: 1 in a scan, millimetres per pixel in a picture.
 */
export function implantFrom(collar, towards, { diameter = DEFAULT_DIAMETER, length = null, mm = 1 } = {}) {
  const axis = minus(towards, collar);
  const reach = size(axis);
  if (reach * mm < 0.5) return null;
  const chosen = length ?? nearest(LENGTHS, reach * mm);
  return { points: [collar, along(collar, axis.map((value) => value / reach), chosen / mm)], diameter, length: chosen };
}

export const resizeImplant = (implant, patch, mm = 1) => {
  const next = { ...implant, ...patch };
  const placed = implantFrom(next.points[0], next.points[1], { ...next, mm });
  return placed ? { ...next, points: placed.points } : next;
};

/** Implants keep their size in millimetres when the scale of a picture changes. */
export function refitImplants(volume, objects) {
  const mm = mmPerUnit(volume);
  return volume.flat && mm ? objects.map((o) => (o.kind === 'implant' ? resizeImplant(o, {}, mm) : o)) : objects;
}

/** The stored form that older viewers read as well. */
const asFixture = ({ id, points: [collar, apex], diameter, length }) => ({
  id,
  position: collar.map((value, axis) => (value + apex[axis]) / 2),
  direction: minus(apex, collar).map((value) => value / length),
  diameter,
  length,
  geometryType: 'cylindrical',
});

const asCanal = (nerve) => ({ id: nerve.id, label: nerve.id, side: nerve.side, diameterMm: nerve.diameter, points: nerve.points });
export const nerveLine = (nerve) => (nerve.points.length > 1 ? sampleNerveCanalCenterline(nerve.points, { samplesPerSegment: 12 }) : nerve.points);

/**
 * Implants count as full cylinders with flat ends, the way they are drawn. The shared
 * clearance code rounds the tip off, which reports up to 0.6 mm more room to a canal that
 * passes the tip at an angle; without a known implant shape that room must not be claimed.
 */
const cylinder = ({ points: [collar, apex], diameter, length }) => ({ collar, length, radius: diameter / 2, axis: minus(apex, collar).map((value) => value / length) });

function gapToCylinder(point, { collar, axis, length, radius }) {
  const d = minus(point, collar);
  const down = (d[0] * axis[0]) + (d[1] * axis[1]) + (d[2] * axis[2]);
  const aside = size(minus(d, axis.map((value) => value * down)));
  return Math.hypot(Math.max(0, -down, down - length), Math.max(0, aside - radius));
}

/** From the outline of an implant to the wall of a canal; negative when they cross. */
function gapToCanal(implant, nerve) {
  const body = cylinder(implant);
  const line = nerveLine(nerve);
  let least = Infinity;
  for (let i = 1; i < line.length; i += 1) {
    const leg = minus(line[i], line[i - 1]);
    const steps = Math.max(1, Math.ceil(size(leg) / 0.1));
    for (let k = 0; k <= steps; k += 1) least = Math.min(least, gapToCylinder(along(line[i - 1], leg, k / steps), body));
  }
  return least - (nerve.diameter / 2);
}

/** Shortest gap between two implants, from points all over one to the other. Within 0.05 mm. */
function gapBetween(a, b) {
  const [body, other] = [cylinder(a), cylinder(b)];
  const across = Math.abs(other.axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const cross = (u, w) => [(u[1] * w[2]) - (u[2] * w[1]), (u[2] * w[0]) - (u[0] * w[2]), (u[0] * w[1]) - (u[1] * w[0])];
  const side = cross(other.axis, across).map((value, _, all) => value / size(all));
  const front = cross(other.axis, side);
  let least = Infinity;
  for (let i = 0; i <= 60; i += 1) {
    const centre = along(other.collar, other.axis, (other.length * i) / 60);
    // The end faces are discs, so their inside counts as well.
    const rings = i === 0 || i === 60 ? [0, 0.25, 0.5, 0.75, 1] : [1];
    rings.forEach((share) => {
      for (let turn = 0; turn < 32; turn += 1) {
        const angle = (turn * Math.PI) / 16;
        least = Math.min(least, gapToCylinder(along(along(centre, side, Math.cos(angle) * other.radius * share), front, Math.sin(angle) * other.radius * share), body));
      }
    });
  }
  return least;
}

export const sideOf = (volume, point) => {
  // A picture does not say which side of the patient it shows, only where on it something lies.
  if (volume.flat && !showsBothSides(volume)) return 'picture';
  if (volume.flat) return point[0] < volume.dimensions[0] / 2 ? 'imageLeft' : 'imageRight';
  if (!volume.orientationKnown) return 'unknown';
  return toFlat(volume, point)[0] < (volume.planes.axial.width * volume.planes.axial.uSpacing) / 2 ? 'right' : 'left';
};

/**
 * Verdict for one implant: `pass`, `review`, `fail` or `open` (not assessed). `open` is
 * never treated as safe. `reason` names a sentence in the strings file.
 */
export function assessImplant(state, implant) {
  // Every picture asks on every movement; the answer only depends on the objects.
  if (!verdicts.has(state.objects)) verdicts.set(state.objects, new Map());
  const known = verdicts.get(state.objects);
  if (!known.has(implant)) known.set(implant, judge(state, implant));
  return known.get(implant);
}
const verdicts = new WeakMap();
const rank = ['fail', 'open', 'review', 'pass'];

function judge(state, implant) {
  if (state.volume.flat) return judgeInPicture(state, implant);
  const { volume, objects, limits } = state;
  const checks = [];
  const jaw = jawOf(volume, implant);
  if (jaw === 'lower') {
    const side = sideOf(volume, implant.points[0]);
    const nerves = objects.filter((o) => o.kind === 'nerve' && o.points.length > 1);
    const [nearestNerve] = nerves.map((nerve) => ({ nerve, gap: gapToCanal(implant, nerve) })).sort((one, two) => one.gap - two.gap);
    const closest = nearestNerve?.nerve;
    const ownSide = nerves.some((nerve) => nerve.side === side || side === 'unknown');
    const value = nearestNerve ? Math.max(0, nearestNerve.gap) : null;
    if (value !== null && value < limits.nerveMm) checks.push({ id: 'nerve', verdict: 'fail', value });
    else if (!ownSide) checks.push({ id: 'nerve', verdict: 'open', value: null, reason: 'nerveMissing', side });
    else if (!coversImplant(state, implant, nerves.filter((nerve) => nerve.side === side || side === 'unknown'))) checks.push({ id: 'nerve', verdict: 'open', value, reason: 'nerveShort', side });
    else if (closest.unchecked?.length) checks.push({ id: 'nerve', verdict: 'review', value, reason: 'nerveUnchecked', nerveId: closest.id });
    else if (reachesCanal(implant, nerves, limits)) checks.push({ id: 'nerve', verdict: 'review', value, reason: 'drillRoom' });
    else checks.push({ id: 'nerve', verdict: 'pass', value });
  }
  const others = objects.filter((o) => o.kind === 'implant' && o.id !== implant.id);
  if (others.length) {
    const value = Math.min(...others.map((other) => gapBetween(implant, other)));
    checks.push({ id: 'implant', verdict: value < limits.implantMm ? 'fail' : 'pass', value });
  }
  if (leavesScan(volume, implant)) checks.push({ id: 'edge', verdict: 'fail', value: null });
  // Roots and bone walls are not segmented, so nothing here may claim they are clear.
  checks.push({ id: 'bone', verdict: implant.boneChecked ? 'pass' : 'open', value: null, reason: 'byEye' });
  return { jaw, checks, verdict: rank.find((verdict) => checks.some((check) => check.verdict === verdict)) };
}

/** Whether a canal lies in the extra room below the apex, though not too close to the implant itself. */
function reachesCanal(implant, nerves, limits) {
  const [collar, apex] = implant.points;
  const length = implant.length + limits.apexMm - limits.nerveMm;
  const axis = minus(apex, collar).map((value) => value / implant.length);
  const deeper = { ...implant, length, points: [collar, along(collar, axis, length)] };
  return nerves.some((nerve) => gapToCanal(deeper, nerve) < limits.nerveMm);
}

/**
 * A radiograph flattens the jaw: two things that seem apart may touch, and the reverse.
 * Too close is reported as such; far enough can only ever be "look again".
 */
function judgeInPicture(state, implant) {
  const { volume, objects, limits } = state;
  const jaw = jawOf(volume, implant);
  const mm = mmPerUnit(volume);
  const checks = [];
  const add = (id, gaps, limit) => {
    if (!mm) { checks.push({ id, verdict: 'open', value: null, reason: 'noScale' }); return; }
    const value = Math.min(...gaps);
    checks.push({ id, verdict: value < limit ? 'fail' : 'review', value, reason: 'projection' });
  };
  if (jaw === 'lower') {
    const nerves = objects.filter((o) => o.kind === 'nerve' && o.points.length > 1);
    if (nerves.length) add('nerve', nerves.map((nerve) => gapToBody(implant, nerveLine(nerve), mm) - (nerve.diameter / 2)).map((gap) => Math.max(0, gap)), limits.nerveMm);
    else checks.push({ id: 'nerve', verdict: 'open', value: null, reason: 'nerveMissing', side: sideOf(volume, implant.points[0]) });
  }
  const others = objects.filter((o) => o.kind === 'implant' && o.id !== implant.id);
  // Side by side on a panoramic is the one direction such a scale says nothing about.
  if (others.length && volume.scale?.upright) checks.push({ id: 'implant', verdict: 'review', value: null, reason: 'sideways' });
  else if (others.length) add('implant', others.map((other) => Math.max(0, gapToBody(implant, other.points, mm) - (other.diameter / 2))), limits.implantMm);
  const [width, height] = volume.dimensions;
  if (implant.points.some(([x, y]) => x < 0 || y < 0 || x > width - 1 || y > height - 1)) checks.push({ id: 'edge', verdict: 'fail', value: null });
  checks.push({ id: 'bone', verdict: implant.boneChecked ? 'pass' : 'open', value: null, reason: 'byEye' });
  return { jaw, checks, verdict: rank.find((verdict) => checks.some((check) => check.verdict === verdict)) };
}

/** From the outline of an implant to a drawn line, in millimetres; 0 when it crosses. */
function gapToBody(implant, line, mm) {
  const [collar, apex] = implant.points;
  const reach = size(minus(apex, collar)) || 1;
  const axis = minus(apex, collar).map((value) => value / reach);
  let least = Infinity;
  for (let i = 1; i < line.length; i += 1) {
    const steps = Math.max(1, Math.ceil((size(minus(line[i], line[i - 1])) * mm) / 0.1));
    for (let k = 0; k <= steps; k += 1) {
      const d = minus(along(line[i - 1], minus(line[i], line[i - 1]), k / steps), collar);
      const down = (d[0] * axis[0]) + (d[1] * axis[1]);
      const aside = Math.abs((d[0] * axis[1]) - (d[1] * axis[0]));
      least = Math.min(least, Math.hypot(Math.max(0, -down, down - reach) * mm, Math.max(0, (aside * mm) - (implant.diameter / 2))));
    }
  }
  return least;
}

function coversImplant(state, implant, nerves) {
  const arch = activeArch(state);
  if (!arch) return true;
  const s = arch.locate(toFlat(state.volume, implant.points[1])).s;
  return nerves.some((nerve) => {
    const at = nerve.points.map((point) => arch.locate(toFlat(state.volume, point)).s);
    return s >= Math.min(...at) - 3 && s <= Math.max(...at) + 3;
  });
}

function leavesScan(volume, implant) {
  const { width, height, uSpacing, vSpacing } = volume.planes.axial;
  const r = implant.diameter / 2;
  return implant.points.some((point) => {
    const [x, y, z] = toFlat(volume, point);
    return x < r || y < r || z < 0 || x > ((width - 1) * uSpacing) - r || y > ((height - 1) * vSpacing) - r || z > flatHeight(volume);
  });
}

/* ---- nerves ---- */

/** Puts a new point where it belongs along the arch, so clicks may come in any order. */
export function insertAlongArch(state, points, point) {
  if (state.volume.flat) return cheapestPlace(points, point);
  const arch = activeArch(state);
  if (!arch) return points.length;
  const s = (p) => arch.locate(toFlat(state.volume, p)).s;
  const own = s(point);
  const at = points.findIndex((other) => s(other) > own);
  return at < 0 ? points.length : at;
}

/** Without an arch to order by: the place that lengthens the line least. */
function cheapestPlace(points, point) {
  if (points.length < 2) return points.length;
  const gap = (a, b) => size(minus(a, b));
  let best = { at: 0, cost: gap(point, points[0]) };
  for (let i = 1; i < points.length; i += 1) {
    const cost = gap(points[i - 1], point) + gap(point, points[i]) - gap(points[i - 1], points[i]);
    if (cost < best.cost) best = { at: i, cost };
  }
  return gap(point, points.at(-1)) <= best.cost ? points.length : best.at;
}

/* ---- storage ---- */

const SIDES = ['left', 'right', 'imageLeft', 'imageRight', 'picture'];

const isPoint = (point) => Array.isArray(point) && point.length >= 3 && point.slice(0, 3).every(Number.isFinite);

const PICTURE = 'image_px'; // points are pixels; sizes stay in millimetres

/** Stored form keeps the fields older viewers read and adds the exact two end points. */
export const toStoredPlan = (objects, { flat = false } = {}) => ({
  implants: objects.filter((o) => o.kind === 'implant').map(({ points, ...implant }) => ({
    ...(flat ? { id: implant.id, space: PICTURE, diameter: implant.diameter, length: implant.length } : asFixture({ ...implant, points })),
    collar: points[0],
    apex: points[1],
    toothNumber: implant.tooth,
    label: implant.label,
    locked: implant.locked,
    boneChecked: Boolean(implant.boneChecked),
    source: 'workspace',
  })),
  nerve_canals: objects.filter((o) => o.kind === 'nerve').map((nerve) => ({
    ...asCanal(nerve),
    ...(flat ? { space: PICTURE } : {}),
    label: nerve.label,
    visible: true,
    unchecked: nerve.unchecked,
    locked: nerve.locked,
  })),
});

export function fromStoredPlan({ implants = [], nerveCanals = [] } = {}) {
  const base = (item) => ({ planeId: null, label: item.source === 'workspace' ? item.label || '' : '', locked: Boolean(item.locked) });
  return [
    ...implants.map((item, i) => {
      const exact = isPoint(item.collar) && isPoint(item.apex);
      if (!exact && !isPoint(item.position)) return null;
      const ends = exact ? item : computeImplantEndpoints(item);
      const points = [ends.collar, ends.apex].map((point) => point.slice(0, 3).map(Number));
      return {
        ...base(item), id: String(item.id ?? `implant-${i}`), kind: 'implant', points,
        diameter: Number(item.diameter) || DEFAULT_DIAMETER, length: item.space === PICTURE ? Number(item.length) : size(minus(points[1], points[0])),
        tooth: String(item.toothNumber ?? item.tooth ?? ''), boneChecked: Boolean(item.boneChecked),
      };
    }),
    ...nerveCanals.map((item, i) => {
      const points = (item.points || []).filter(isPoint).map((point) => point.slice(0, 3).map(Number));
      if (!points.length) return null;
      const side = SIDES.includes(item.side) ? item.side : 'unknown';
      return {
        ...base(item), id: String(item.id ?? `nerve-${i}`), kind: 'nerve', points, side,
        diameter: Number(item.diameterMm) || NERVE_DIAMETER,
        // Traces from the older viewer were never checked section by section.
        unchecked: Array.isArray(item.unchecked) ? item.unchecked.filter((n) => n < points.length) : points.map((_, n) => n),
      };
    }),
  ].filter(Boolean);
}
