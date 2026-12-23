import { through } from '../volume/align.mjs';
import { mmPerUnit } from '../volume/radiograph.mjs';
import { measure } from './measurements.mjs';

/**
 * The same thing measured at two examinations. Two measurements belong together when they
 * are of one kind and lie in the same place; the place is found through the fit, the
 * numbers never are. They come from each examination as it was taken.
 */
export const COMPARED = Object.freeze(['distance', 'path', 'angle', 'axes', 'perio', 'ellipse', 'region', 'segment']);
const NEAR_MM = 10;
const NEAR_ON_ONE_TOOTH_MM = 25;

/** Smaller than this is not a change: it is what two people get on one picture. */
const SAME = { mm: 0.5, '°': 2, '%': 5 };
const SAME_SHARE = 0.1; // of an area or a volume

const middle = (points) => points[0].map((_, axis) => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
export const placeOf = (object) => (object.kind === 'segment' ? object.points[0] : middle(object.points));

/** From the older to the newer value; `null` when the two cannot be subtracted. */
export function changeOf(older, newer) {
  if (!Number.isFinite(older?.value) || !Number.isFinite(newer?.value) || older.unit !== newer.unit) return null;
  const by = newer.value - older.value;
  if (SAME[newer.unit]) return { by, unit: newer.unit, same: Math.abs(by) < SAME[newer.unit] };
  if (['mm²', 'mm³'].includes(newer.unit) && older.value > 0) return { by: (by / older.value) * 100, unit: 'share', same: Math.abs(by / older.value) < SAME_SHARE };
  return null; // pixels of two pictures are not the same length
}

/**
 * `here` and `there` are { objects, volume }, `back` leads from the other examination to
 * this one. Returns the pairs first, then what was measured at one of them only.
 */
export function changesBetween(here, there, back) {
  const list = ({ objects }) => objects.filter(({ kind }) => COMPARED.includes(kind));
  const [mine, theirs] = [list(here), list(there)];
  const perMm = here.volume.flat ? 1 / (mmPerUnit(here.volume) ?? 0.1) : 1;
  const candidates = mine.flatMap((a) => theirs.filter((b) => b.kind === a.kind && !(a.tooth && b.tooth && a.tooth !== b.tooth)).map((b) => {
    const apart = Math.hypot(...placeOf(a).map((mm, axis) => mm - through(back, placeOf(b))[axis])) / perMm;
    return { a, b, apart, most: a.tooth && a.tooth === b.tooth ? NEAR_ON_ONE_TOOTH_MM : NEAR_MM };
  })).filter(({ apart, most }) => apart <= most).sort((p, q) => p.apart - q.apart);
  const taken = new Set();
  const pairs = [];
  candidates.forEach(({ a, b }) => {
    if (taken.has(a) || taken.has(b)) return;
    taken.add(a).add(b);
    pairs.push({ id: a.id, here: a, there: b, values: [measure(a, here.volume), measure(b, there.volume)] });
  });
  const order = (item) => mine.indexOf(item.here);
  return [
    ...pairs.sort((p, q) => order(p) - order(q)),
    ...mine.filter((a) => !taken.has(a)).map((a) => ({ id: a.id, here: a, there: null, values: [measure(a, here.volume), null] })),
    ...theirs.filter((b) => !taken.has(b)).map((b) => ({ id: b.id, here: null, there: b, values: [null, measure(b, there.volume)] })),
  ];
}
