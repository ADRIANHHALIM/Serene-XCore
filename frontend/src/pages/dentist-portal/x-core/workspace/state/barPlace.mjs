import { cylinderOutline } from '../volume/outline.mjs';
import { jointPane } from './joints.mjs';

/** Where the bar of the selected object goes. Pure geometry, so it can be checked without a browser. */

const GAP = 14; // between the bar and what it belongs to
const EDGE = 8; // kept free along the border of the pictures
// Where an object is judged best, when nobody clicked it in a particular picture.
const PREFERRED = ['jointRight', 'jointLeft', 'section0', 'along', 'across', 'image', 'coronal', 'sagittal', 'axial', 'pano'];

export const surfaceOrder = (ids, chosen) => {
  const rank = (id) => { if (id === chosen) return -1; const at = PREFERRED.indexOf(id); return at < 0 ? PREFERRED.length : at; };
  return [...ids].sort((a, b) => rank(a) - rank(b));
};

const LABEL = { width: 72, height: 20 };
/**
 * Middle of the words that belong to an object: beside it, clear of its own lines, and on
 * the side where the thing that was measured is not.
 */
export function labelAt(kind, points) {
  const [a, b, c] = points;
  const last = points.at(-1);
  const middle = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  if (kind === 'distance') {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    // Across the line, always toward the upper right so two lines side by side read alike.
    let [nx, ny] = [(b[1] - a[1]) / long, -(b[0] - a[0]) / long];
    if (nx < -0.2 || (Math.abs(nx) <= 0.2 && ny > 0)) [nx, ny] = [-nx, -ny];
    const [x, y] = middle(a, b);
    return [x + (nx * (16 + (Math.abs(nx) * 28))), y + (ny * 18)];
  }
  if (kind === 'angle') {
    const unit = (p) => { const long = Math.hypot(p[0] - b[0], p[1] - b[1]) || 1; return [(p[0] - b[0]) / long, (p[1] - b[1]) / long]; };
    const [u, w] = [unit(a), unit(c)];
    const open = Math.hypot(u[0] + w[0], u[1] + w[1]);
    const way = open > 0.05 ? [(u[0] + w[0]) / open, (u[1] + w[1]) / open] : [-u[1], u[0]];
    return [b[0] + (way[0] * 62), b[1] + (way[1] * 46)];
  }
  if (kind === 'axes') return middle(middle(a, b), middle(c, points[3]));
  if (kind === 'perio') return [b[0] + 44, b[1]];
  if (kind === 'ellipse') return [points[3][0], Math.max(...points.map(([, y]) => y)) + 16];
  if (kind === 'region' || kind === 'brush' || kind === 'shape') {
    const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]));
    return [(Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...ys) - 16];
  }
  if (kind === 'arrow') {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [a[0] - (((b[0] - a[0]) / long) * 52), a[1] - (((b[1] - a[1]) / long) * 18)];
  }
  if (kind === 'text') return [a[0], a[1] - 18];
  return [last[0] + 46, last[1] - 12];
}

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
    if (outline.length) {
      // What stands on it belongs to it, where this picture cuts it or shows its shadow.
      const tops = (object.tops || []).map((points) => points.map(toScreen)).filter((spots) => surface.shadow || surface.curved || (spots.some(([, , off]) => off >= 0) && spots.some(([, , off]) => off <= 0)));
      box = around([...outline, ...tops.flat()]);
    }
  } else if (object.kind === 'nerve') {
    const seen = object.points.map(toScreen).filter(([, , off]) => surface.curved || Math.abs(off) < 0.75);
    if (seen.length) {
      const [x, y] = here ? toScreen(here) : [size.width / 2, size.height / 2];
      box = around([seen.reduce((best, point) => (Math.hypot(point[0] - x, point[1] - y) < Math.hypot(best[0] - x, best[1] - y) ? point : best))], 22);
    }
  } else if (object.kind === 'segment') {
    // Where the box around it is on this picture, if the picture passes through it.
    const spots = surface.curved ? [] : object.corners.map(toScreen);
    if (spots.some(([, , off]) => off >= 0) && spots.some(([, , off]) => off <= 0)) box = around(spots);
  } else if (object.kind === 'joint') {
    // Across the head its spaces, elsewhere its axis. The bar stays off all of what is measured.
    const across = jointPane(surface.planeId)?.cut === 'across';
    const spots = surface.curved ? [] : (across ? object.points.slice(2) : object.points.slice(0, 2)).map(toScreen);
    if (spots.length && (surface.planeId === 'axial' || spots.every(([, , off]) => Math.abs(off) <= surface.near))) box = around(spots, across ? 40 : 16);
  } else if (!surface.curved && object.kind !== 'keyview' && object.kind !== 'arch') {
    const points = object.points.map(toScreen);
    // The reference of a calibration is often a ball: its size matters in every direction.
    const room = object.kind === 'line' ? Math.min(80, Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]) / 2) : 0;
    if (points.every(([, , off]) => Math.abs(off) <= surface.near)) {
      box = around(points, room);
      // Its value or words stand beside it, and belong to it.
      const words = object.kind === 'line' ? null : labelAt(object.kind, points);
      if (words) {
        const [x, y] = words;
        const own = around([[x - (LABEL.width / 2), y - (LABEL.height / 2)], [x + (LABEL.width / 2), y + (LABEL.height / 2)]]);
        box = { left: Math.min(box.left, own.left), top: Math.min(box.top, own.top), right: Math.max(box.right, own.right), bottom: Math.max(box.bottom, own.bottom) };
      }
    }
  }
  if (!box || box.right < 0 || box.bottom < 0 || box.left > size.width || box.top > size.height) return null;
  return box;
}

/** Whatever is asked for, the bar stays whole and on the pictures. */
export const keepInside = ({ left, top }, { stage, bar }) => ({
  left: Math.max(EDGE, Math.min(stage.width - bar.width - EDGE, left)),
  top: Math.max(EDGE, Math.min(stage.height - bar.height - EDGE, top)),
});

/**
 * Above the object if there is room in its own picture, otherwise below or beside it.
 * Never over the object itself; without any room it goes to the lower edge.
 * `box` and `pane` are in the coordinates of the stage.
 */
export function placeBar({ box, pane, stage, bar }) {
  const inside = (at) => keepInside(at, { stage, bar });
  const docked = { ...inside({ left: (stage.width - bar.width) / 2, top: stage.height }), docked: true };
  if (!box) return docked;
  const { left: x, top: y } = inside({ left: ((box.left + box.right) / 2) - (bar.width / 2), top: ((box.top + box.bottom) / 2) - (bar.height / 2) });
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
