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
 * the side where the thing that was measured is not. `size` is that of the words.
 */
export function labelAt(kind, points, { width, height } = LABEL) {
  const [a, b, c] = points;
  const [halfX, halfY] = [width / 2, height / 2];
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
  if (kind === 'ellipse') return [points[3][0], Math.max(...points.map(([, y]) => y)) + halfY + 6];
  if (kind === 'region' || kind === 'brush' || kind === 'shape') {
    const [xs, ys] = [0, 1].map((axis) => points.map((point) => point[axis]));
    return [(Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...ys) - halfY - 6];
  }
  if (kind === 'arrow') {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const back = [((b[0] - a[0]) / long) * (halfX + 16), ((b[1] - a[1]) / long) * (halfY + 8)];
    // Words of several lines are taller, and still have to end where the arrow begins.
    const clear = Math.max(1, 1 / Math.max(Math.abs(back[0]) / halfX, Math.abs(back[1]) / halfY));
    return [a[0] - (back[0] * clear), a[1] - (back[1] * clear)];
  }
  if (kind === 'text') return [a[0], a[1] - halfY - 8];
  return [last[0] + 46, last[1] - 12];
}

/** Words over as many lines as they need, none cut off and none left alone on the last. `widthOf` measures a line. */
export function wrapped(text, most, widthOf) {
  const words = text.split(/\s+/);
  const within = (limit) => words.slice(1).reduce((lines, word) => {
    const longer = `${lines.at(-1)} ${word}`;
    return widthOf(longer) <= limit ? [...lines.slice(0, -1), longer] : [...lines, word];
  }, [words[0]]);
  let lines = within(most);
  // The narrowest that takes no more lines has them about equally long.
  for (let limit = most - 8; limit > 40; limit -= 8) { const next = within(limit); if (next.length > lines.length) break; lines = next; }
  return lines;
}

const overlap = (a, b, gap = 0) => Math.max(0, Math.min(a.right, b.right) + gap - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) + gap - Math.max(a.top, b.top));
const boxAt = ([x, y], { width, height }) => ({ left: x - (width / 2), right: x + (width / 2), top: y - (height / 2), bottom: y + (height / 2) });
/** How much of a line lies under a box, in steps along it. */
const under = (box, points) => points.slice(1).reduce((sum, [x, y], i) => {
  const [u, v] = points[i];
  return sum + [0, 0.25, 0.5, 0.75, 1].filter((f) => { const [p, q] = [u + ((x - u) * f), v + ((y - v) * f)]; return p > box.left && p < box.right && q > box.top && q < box.bottom; }).length;
}, 0);

const NEAR = 12;
const STEPS = Array.from({ length: 25 * 7 }, (_, i) => [(i % 7) - 3, Math.floor(i / 7) - 12]).sort((a, b) => Math.hypot(a[0] * 4, a[1]) - Math.hypot(b[0] * 4, b[1]));
/**
 * Where the words of every drawing stand: whole, inside `room`, close to what they belong to,
 * and off each other, the other drawings and `taken`. Words without such a place are left out,
 * so a picture full of drawings stays a picture. They come when they are `asked` for, by
 * pointing at the drawing or selecting it: then any free place will do, and `away` is the
 * point a line leads back to. `marks` are { id, points, lines, wanted, width, height }.
 */
export function placeLabels(marks, room, taken = [], asked = []) {
  const runs = marks.map((mark) => mark.lines.map((run) => run.filter((_, i) => i === run.length - 1 || i % Math.ceil(run.length / 24) === 0)));
  const placed = {};
  const full = [...taken];
  const place = (mark, reach) => {
    const own = marks.indexOf(mark);
    const [halfX, halfY] = [mark.width / 2, mark.height / 2];
    let best = null;
    STEPS.forEach(([along, down]) => {
      const x = Math.max(room.left + halfX, Math.min(room.right - halfX, mark.wanted[0] + (along * (halfX + 8))));
      const y = Math.max(room.top + halfY, Math.min(room.bottom - halfY, mark.wanted[1] + (down * 14)));
      const far = Math.hypot(x - mark.wanted[0], y - mark.wanted[1]);
      if (best && far >= best.cost) return;
      const gapTo = ([u, v]) => Math.hypot(Math.max(0, Math.abs(u - x) - halfX), Math.max(0, Math.abs(v - y) - halfY));
      const near = mark.points.reduce((a, b) => (gapTo(b) < gapTo(a) ? b : a));
      const box = boxAt([x, y], mark);
      if (gapTo(near) > reach || full.some((other) => overlap(box, other, 3)) || runs.some((lines, i) => i !== own && lines.some((run) => under(box, run)))) return;
      const cost = far + (runs[own].reduce((sum, run) => sum + under(box, run), 0) * 30);
      if (!best || cost < best.cost) best = { cost, box, at: [x, y], away: gapTo(near) > NEAR + mark.height ? near : null };
    });
    if (!best) return;
    full.push(best.box);
    placed[mark.id] = { at: best.at, away: best.away };
  };
  marks.forEach((mark) => place(mark, NEAR + mark.height)); // one other label may stand between them
  marks.filter(({ id }) => !placed[id] && asked.includes(id)).forEach((mark) => place(mark, Infinity));
  return placed;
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
