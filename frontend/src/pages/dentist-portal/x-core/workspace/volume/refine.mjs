import { following, through } from './align.mjs';

/**
 * Two spots clicked by hand are a few pixels off, which over a whole radiograph is more
 * than the change people look for. From there the greys find the exact place themselves.
 */

const smaller = ({ data, dimensions: [width, height] }, side) => {
  const by = Math.max(1, Math.round(Math.max(width, height) / side));
  const [w, h] = [Math.floor(width / by), Math.floor(height / by)];
  const out = new Float32Array(w * h);
  for (let y = 0; y < h * by; y += 1) for (let x = 0; x < w * by; x += 1) out[(Math.floor(y / by) * w) + Math.floor(x / by)] += data[(y * width) + x];
  const all = by * by;
  for (let i = 0; i < out.length; i += 1) out[i] /= all;
  return { data: out, w, h, by, first: (by - 1) / 2 };
};

/** Places where the grey changes, spread over the picture. */
function edges({ data, w, h, by, first }, most) {
  const strength = new Float32Array(w * h);
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) { const at = (y * w) + x; strength[at] = Math.abs(data[at + 1] - data[at - 1]) + Math.abs(data[at + w] - data[at - w]); }
  const enough = Float32Array.from(strength).sort()[Math.floor(strength.length * 0.6)];
  const strong = [];
  strength.forEach((value, at) => { if (value > enough) strong.push(at); });
  const every = Math.max(1, strong.length / most);
  const points = [];
  for (let i = 0; i < strong.length; i += every) { const at = strong[Math.floor(i)]; points.push([first + ((at % w) * by), first + (Math.floor(at / w) * by), data[at]]); }
  return points;
}

function likeness(points, { data, w, h, by, first }, fit) {
  let [n, sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0, 0];
  const { turn: r, shift: t } = fit;
  for (let i = 0; i < points.length; i += 1) {
    const [x, y, a] = points[i];
    const u = (((r[0] * x) + (r[1] * y) + t[0]) - first) / by;
    const v = (((r[3] * x) + (r[4] * y) + t[1]) - first) / by;
    if (!(u >= 0 && v >= 0 && u < w - 1 && v < h - 1)) continue;
    const [i0, j0] = [u | 0, v | 0];
    const [fx, fy] = [u - i0, v - j0];
    const at = (j0 * w) + i0;
    const b = (((data[at] * (1 - fx)) + (data[at + 1] * fx)) * (1 - fy)) + (((data[at + w] * (1 - fx)) + (data[at + w + 1] * fx)) * fy);
    n += 1; sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b;
  }
  const spread = ((n * saa) - (sa * sa)) * ((n * sbb) - (sb * sb));
  return n > points.length * 0.3 && spread > 0 ? ((n * sab) - (sa * sb)) / Math.sqrt(spread) : -1;
}

/** Shifted, turned and enlarged a little about `centre`, on top of a fit that is there. */
function nudged(fit, [cx, cy], [x, y, angle, size]) {
  const by = Math.exp(size);
  const [a, b] = [by * Math.cos(angle), by * Math.sin(angle)];
  return following({ turn: [a, -b, 0, b, a, 0, 0, 0, by], shift: [cx + x - ((a * cx) - (b * cy)), cy + y - ((b * cx) + (a * cy)), 0] }, fit);
}

/**
 * The fit moved to where both pictures go together best, or the same fit when that place
 * is far from where the person pointed: then the person is right and the greys are not.
 */
export function refinePicture(here, there, start) {
  const [long, far] = [here, there].map(({ dimensions }) => Math.max(...dimensions));
  const middle = [(here.dimensions[0] - 1) / 2, (here.dimensions[1] - 1) / 2, 0];
  let best = start;
  [[260, 6000, 8], [900, 16000, 2]].forEach(([side, most, first]) => {
    const [one, two] = [smaller(here, side), smaller(there, side)];
    const points = edges(one, most);
    const reach = Math.hypot(...here.dimensions) / 2;
    let steps = [first * (far / 900), first * (far / 900), first / 900 * (long / reach), first / 900 * (long / reach)];
    let top = likeness(points, two, best);
    for (let round = 0; round < 60 && steps[0] > far / 9000; round += 1) {
      let found = null;
      const centre = through(best, middle);
      for (let axis = 0; axis < 4; axis += 1) for (const sign of [1, -1]) {
        const by = [0, 0, 0, 0];
        by[axis] = sign * steps[axis];
        const fit = nudged(best, centre, by);
        const like = likeness(points, two, fit);
        if (like > (found?.like ?? top) + 1e-7) found = { fit, like };
      }
      if (found) { best = found.fit; top = found.like; } else steps = steps.map((step) => step / 2);
    }
  });
  const moved = [[0, 0, 0], [here.dimensions[0], 0, 0], [0, here.dimensions[1], 0], [here.dimensions[0], here.dimensions[1], 0]]
    .map((corner) => { const [a, b] = [through(start, corner), through(best, corner)]; return Math.hypot(a[0] - b[0], a[1] - b[1]); });
  return Math.max(...moved) <= far * 0.06 ? best : start;
}
