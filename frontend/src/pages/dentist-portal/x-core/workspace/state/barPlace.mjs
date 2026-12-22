import { cylinderOutline } from '../volume/outline.mjs';

/** Where the bar of the selected object goes. Pure geometry, so it can be checked without a browser. */

const GAP = 14; // between the bar and what it belongs to
const EDGE = 8; // kept free along the border of the pictures
// Where an object is judged best, when nobody clicked it in a particular picture.
const PREFERRED = ['section0', 'along', 'across', 'image', 'coronal', 'sagittal', 'axial', 'pano'];

export const surfaceOrder = (ids, chosen) => {
  const rank = (id) => { if (id === chosen) return -1; const at = PREFERRED.indexOf(id); return at < 0 ? PREFERRED.length : at; };
  return [...ids].sort((a, b) => rank(a) - rank(b));
};

const LABEL_WIDTH = 96;
/** The point of an object that its words are written next to. */
export const labelPoint = (kind, points) => {
  if (kind === 'angle' || kind === 'perio') return points[1];
  return kind === 'arrow' ? points[0] : points[points.length - 1];
};

const around = (points, by = 0) => {
  const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]));
  return { left: Math.min(...xs) - by, top: Math.min(...ys) - by, right: Math.max(...xs) + by, bottom: Math.max(...ys) + by };
};

/**
 * The part of a picture an object takes up, in screen pixels, or null when the object is
 * not on it. A canal is long, so only the point being looked at counts.
 */
export function extentOf(object, { surface, toScreen, size, units = 1, here = null }) {
  let box = null;
  if (object.kind === 'implant') {
    const outline = cylinderOutline(object.points, (object.diameter / 2) * units, toScreen, surface.shadow);
    if (outline.length) box = around(outline);
  } else if (object.kind === 'nerve') {
    const seen = object.points.map(toScreen).filter(([, , off]) => surface.curved || Math.abs(off) < 0.75);
    if (seen.length) {
      const [x, y] = here ? toScreen(here) : [size.width / 2, size.height / 2];
      box = around([seen.reduce((best, point) => (Math.hypot(point[0] - x, point[1] - y) < Math.hypot(best[0] - x, best[1] - y) ? point : best))], 22);
    }
  } else if (!surface.curved && object.kind !== 'keyview' && object.kind !== 'arch') {
    const points = object.points.map(toScreen);
    // The reference of a calibration is often a ball: its size matters in every direction.
    const room = object.kind === 'line' ? Math.min(80, Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]) / 2) : 0;
    if (points.every(([, , off]) => Math.abs(off) <= surface.near)) {
      box = around(points, room);
      // Its value or words stand beside it, and belong to it.
      const beside = object.kind === 'line' ? null : labelPoint(object.kind, points);
      if (beside) box = { ...box, top: Math.min(box.top, beside[1] - 26), right: Math.max(box.right, beside[0] + LABEL_WIDTH) };
    }
  }
  if (!box || box.right < 0 || box.bottom < 0 || box.left > size.width || box.top > size.height) return null;
  return box;
}

/**
 * Above the object if there is room in its own picture, otherwise below or beside it.
 * Never over the object itself; without any room it goes to the lower edge.
 * `box` and `pane` are in the coordinates of the stage.
 */
export function placeBar({ box, pane, stage, bar }) {
  const inX = (left) => Math.max(EDGE, Math.min(stage.width - bar.width - EDGE, left));
  const inY = (top) => Math.max(EDGE, Math.min(stage.height - bar.height - EDGE, top));
  const docked = { left: inX((stage.width - bar.width) / 2), top: inY(stage.height), docked: true };
  if (!box) return docked;
  const x = inX(((box.left + box.right) / 2) - (bar.width / 2));
  const y = inY(((box.top + box.bottom) / 2) - (bar.height / 2));
  const above = { left: x, top: box.top - GAP - bar.height };
  const below = { left: x, top: box.bottom + GAP };
  const within = ({ top }, { from, to }) => top >= from + EDGE && top + bar.height <= to - EDGE;
  const own = { from: pane.top, to: pane.bottom };
  const all = { from: 0, to: stage.height };
  if (within(above, own)) return above;
  if (within(below, own)) return below;
  if (box.right + GAP + bar.width <= stage.width - EDGE) return { left: box.right + GAP, top: y };
  if (box.left - GAP - bar.width >= EDGE) return { left: box.left - GAP - bar.width, top: y };
  if (within(above, all)) return above;
  return within(below, all) ? below : docked;
}
