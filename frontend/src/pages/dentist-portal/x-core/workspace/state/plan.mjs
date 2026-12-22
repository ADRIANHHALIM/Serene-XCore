import { computeImplantEndpoints } from '../../utils/implantMprMath.mjs';
import { sampleNerveCanalCenterline } from '../../utils/nerveCanalGeometry.mjs';
import { computeImplantToNerveCanalClearance } from '../../utils/nerveClearanceMath.mjs';
import { buildArch, flatDirection, flatHeight, toFlat } from '../volume/arch.mjs';

/**
 * Planning objects: the arch, nerve canals and implants. Everything derived from them
 * (distances, verdicts, tooth numbers) is computed here on demand and never stored, so
 * moving a nerve point cannot leave an old verdict behind.
 */

export const LIMITS = Object.freeze({ nerveMm: 2, implantMm: 3 });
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
  const up = flatDirection(volume, [0, 0, 1]);
  return (axis[0] * up[0]) + (axis[1] * up[1]) + (axis[2] * up[2]) > 0 ? 'upper' : 'lower';
};

/** Second click gives the direction; the length snaps to one that is made. */
export function implantFrom(collar, towards, { diameter = DEFAULT_DIAMETER, length = null } = {}) {
  const axis = minus(towards, collar);
  const reach = size(axis);
  if (reach < 0.5) return null;
  const chosen = length ?? nearest(LENGTHS, reach);
  return { points: [collar, along(collar, axis.map((value) => value / reach), chosen)], diameter, length: chosen };
}

export const resizeImplant = (implant, patch) => {
  const next = { ...implant, ...patch };
  const { points } = implantFrom(next.points[0], next.points[1], next);
  return { ...next, points };
};

/** What the shared clearance code expects. A plain cylinder is the cautious shape. */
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

/** Shortest gap between two cylinders, by walking both axes. Off by less than 0.05 mm. */
function gapBetween(a, b) {
  const [ea, eb] = [a, b].map((implant) => computeImplantEndpoints(asFixture(implant)));
  let least = Infinity;
  const steps = 60;
  for (let i = 0; i <= steps; i += 1) {
    const p = along(ea.collar, ea.axis, (ea.length * i) / steps);
    const d = minus(p, eb.collar);
    const t = Math.max(0, Math.min(eb.length, (d[0] * eb.axis[0]) + (d[1] * eb.axis[1]) + (d[2] * eb.axis[2])));
    least = Math.min(least, size(minus(p, along(eb.collar, eb.axis, t))));
  }
  return Math.max(0, least - (a.diameter / 2) - (b.diameter / 2));
}

export const sideOf = (volume, point) => {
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

function judge(state, implant) {
  const { volume, objects, limits } = state;
  const checks = [];
  const jaw = jawOf(volume, implant);
  if (jaw === 'lower') {
    const side = sideOf(volume, implant.points[0]);
    const nerves = objects.filter((o) => o.kind === 'nerve' && o.points.length > 1);
    const hit = nerves.length ? computeImplantToNerveCanalClearance(asFixture(implant), nerves.map(asCanal)) : null;
    const closest = hit && nerves.find((nerve) => nerve.id === hit.canalId);
    const ownSide = nerves.some((nerve) => nerve.side === side || side === 'unknown');
    const value = hit ? Math.max(0, hit.rawSurfaceDistanceMm) : null;
    if (value !== null && value < limits.nerveMm) checks.push({ id: 'nerve', verdict: 'fail', value });
    else if (!ownSide) checks.push({ id: 'nerve', verdict: 'open', value: null, reason: 'nerveMissing', side });
    else if (!coversImplant(state, implant, nerves.filter((nerve) => nerve.side === side || side === 'unknown'))) checks.push({ id: 'nerve', verdict: 'open', value, reason: 'nerveShort', side });
    else if (closest.unchecked?.length) checks.push({ id: 'nerve', verdict: 'review', value, reason: 'nerveUnchecked', nerveId: closest.id });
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
  const rank = ['fail', 'open', 'review', 'pass'];
  return { jaw, checks, verdict: rank.find((verdict) => checks.some((check) => check.verdict === verdict)) };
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
  const arch = activeArch(state);
  if (!arch) return points.length;
  const s = (p) => arch.locate(toFlat(state.volume, p)).s;
  const own = s(point);
  const at = points.findIndex((other) => s(other) > own);
  return at < 0 ? points.length : at;
}

/* ---- storage ---- */

const isPoint = (point) => Array.isArray(point) && point.length >= 3 && point.slice(0, 3).every(Number.isFinite);

/** Stored form keeps the fields older viewers read and adds the exact two end points. */
export const toStoredPlan = (objects) => ({
  implants: objects.filter((o) => o.kind === 'implant').map(({ points, ...implant }) => ({
    ...asFixture({ ...implant, points }),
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
        diameter: Number(item.diameter) || DEFAULT_DIAMETER, length: size(minus(points[1], points[0])),
        tooth: String(item.toothNumber ?? item.tooth ?? ''), boneChecked: Boolean(item.boneChecked),
      };
    }),
    ...nerveCanals.map((item, i) => {
      const points = (item.points || []).filter(isPoint).map((point) => point.slice(0, 3).map(Number));
      if (!points.length) return null;
      const side = item.side === 'left' || item.side === 'right' ? item.side : 'unknown';
      return {
        ...base(item), id: String(item.id ?? `nerve-${i}`), kind: 'nerve', points, side,
        diameter: Number(item.diameterMm) || NERVE_DIAMETER,
        // Traces from the older viewer were never checked section by section.
        unchecked: Array.isArray(item.unchecked) ? item.unchecked.filter((n) => n < points.length) : points.map((_, n) => n),
      };
    }),
  ].filter(Boolean);
}
