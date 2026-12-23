import { indexToPlane, planeToIndex } from './planes.mjs';
import { STORED_MAX, indexToWorld, storedPercentiles, worldToIndex } from './sourceVolume.mjs';

/**
 * The dental arch: one curve in the axial plane that panoramic and cross-sections follow.
 *
 * "Flat" coordinates are millimetres as the axial pane shows them: x to the patient's
 * left, y to the back, z up. Working in them keeps every formula free of scanner order.
 */

export function toFlat(volume, world) {
  const plane = volume.planes.axial;
  const index = worldToIndex(volume, world);
  const { u, v } = indexToPlane(plane, index);
  const w = plane.n.sign > 0 ? index[plane.n.axis] : plane.depth - 1 - index[plane.n.axis];
  return [u * plane.uSpacing, v * plane.vSpacing, w * plane.nSpacing];
}

export function fromFlat(volume, [x, y, z]) {
  const plane = volume.planes.axial;
  const w = z / plane.nSpacing;
  return indexToWorld(volume, planeToIndex(plane, x / plane.uSpacing, y / plane.vSpacing, plane.n.sign > 0 ? w : plane.depth - 1 - w));
}

/** Direction only: flat vector to the volume's millimetre frame. */
export function flatDirection(volume, vector) {
  const { u, v, n } = volume.planes.axial;
  const out = [0, 0, 0];
  [u, v, n].forEach(({ axis, sign }, i) => { out[axis] = vector[i] * sign; });
  return out;
}

export const flatHeight = (volume) => (volume.planes.axial.depth - 1) * volume.planes.axial.nSpacing;

/** Centripetal Catmull-Rom through the points: smooth, and never loops between them. */
function spline(points, perSegment = 24) {
  if (points.length < 3) return points;
  const gap = (a, b) => Math.max(1e-4, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
  const mirror = (a, b) => [(2 * a[0]) - b[0], (2 * a[1]) - b[1]];
  const all = [mirror(points[0], points[1]), ...points, mirror(points.at(-1), points.at(-2))];
  const mix = (a, b, ta, tb, t) => [0, 1].map((i) => ((a[i] * (tb - t)) + (b[i] * (t - ta))) / (tb - ta));
  const out = [];
  for (let i = 1; i < all.length - 2; i += 1) {
    const [p0, p1, p2, p3] = all.slice(i - 1, i + 3);
    const t0 = 0;
    const t1 = t0 + gap(p0, p1);
    const t2 = t1 + gap(p1, p2);
    const t3 = t2 + gap(p2, p3);
    for (let k = 0; k < perSegment; k += 1) {
      const t = t1 + (((t2 - t1) * k) / perSegment);
      const a1 = mix(p0, p1, t0, t1, t);
      const a2 = mix(p1, p2, t1, t2, t);
      const a3 = mix(p2, p3, t2, t3, t);
      out.push(mix(mix(a1, a2, t0, t2, t), mix(a2, a3, t1, t3, t), t1, t2, t));
    }
  }
  out.push(points.at(-1));
  return out;
}

const SAMPLE_MM = 0.2;

/** Curve through flat [x, y] points, measured along its length from the patient's right. */
export function buildArch(points) {
  if (!points || points.length < 3) return null;
  const ordered = points[0][0] <= points.at(-1)[0] ? points : [...points].reverse();
  const dense = spline(ordered.map(([x, y]) => [x, y]));
  const along = [0];
  for (let i = 1; i < dense.length; i += 1) along.push(along[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const length = along.at(-1);
  if (!(length > 5)) return null;
  const count = Math.max(8, Math.round(length / SAMPLE_MM) + 1);
  const step = length / (count - 1);
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  for (let i = 0, j = 0; i < count; i += 1) {
    const s = i * step;
    while (j < dense.length - 2 && along[j + 1] < s) j += 1;
    const f = (s - along[j]) / Math.max(1e-9, along[j + 1] - along[j]);
    xs[i] = dense[j][0] + ((dense[j + 1][0] - dense[j][0]) * f);
    ys[i] = dense[j][1] + ((dense[j + 1][1] - dense[j][1]) * f);
  }
  const reach = Math.max(1, Math.round(1.5 / step)); // tangents over 3 mm, so sections do not flicker

  /** Point, direction of travel and the way out towards cheek and lips at length `s`. */
  const at = (s) => {
    const position = Math.max(0, Math.min(count - 1, s / step));
    const i = Math.min(count - 2, Math.floor(position));
    const f = position - i;
    const a = Math.max(0, Math.round(position) - reach);
    const b = Math.min(count - 1, Math.round(position) + reach);
    const [dx, dy] = [xs[b] - xs[a], ys[b] - ys[a]];
    const size = Math.hypot(dx, dy) || 1;
    const tangent = [dx / size, dy / size];
    return { point: [xs[i] + ((xs[i + 1] - xs[i]) * f), ys[i] + ((ys[i + 1] - ys[i]) * f)], tangent, outward: [tangent[1], -tangent[0]] };
  };

  /** Where along the curve a flat position belongs, and how far outside it lies. */
  const locate = ([x, y]) => {
    let best = 0;
    let least = Infinity;
    for (let i = 0; i < count; i += 1) {
      const d = ((xs[i] - x) ** 2) + ((ys[i] - y) ** 2);
      if (d < least) { least = d; best = i; }
    }
    // Refine against the section normal, so a point on a section returns that section.
    let s = best * step;
    for (let k = 0; k < 6; k += 1) {
      const { point, tangent } = at(s);
      s = Math.max(0, Math.min(length, s + (((x - point[0]) * tangent[0]) + ((y - point[1]) * tangent[1]))));
    }
    const { point, outward } = at(s);
    return { s, outside: ((x - point[0]) * outward[0]) + ((y - point[1]) * outward[1]) };
  };

  let front = 0;
  for (let i = 1; i < count; i += 1) if (ys[i] < ys[front]) front = i;
  return { points: ordered, length, step, count, xs, ys, at, locate, frontS: front * step };
}

/**
 * Averages or takes the brightest of `depth` samples for every column, over all slices.
 * Rows run from the top of the scan down. Heights sit on the voxel grid, so only the
 * axial plane needs interpolating, and the volume is read slice by slice.
 */
function sampleColumns(volume, columns, depth, us, vs, mode) {
  const { data, strides, planes: { axial: plane } } = volume;
  const total = columns * depth;
  const base = new Int32Array(total);
  const fu = new Float32Array(total);
  const fv = new Float32Array(total);
  const uStep = strides[plane.u.axis] * plane.u.sign;
  const vStep = strides[plane.v.axis] * plane.v.sign;
  const start = (plane.u.sign > 0 ? 0 : (plane.width - 1) * strides[plane.u.axis]) + (plane.v.sign > 0 ? 0 : (plane.height - 1) * strides[plane.v.axis]);
  for (let i = 0; i < total; i += 1) {
    const u = us[i];
    const v = vs[i];
    if (!(u >= 0 && v >= 0 && u <= plane.width - 1 && v <= plane.height - 1)) { base[i] = -1; continue; }
    const u0 = Math.min(plane.width - 2, Math.floor(u));
    const v0 = Math.min(plane.height - 2, Math.floor(v));
    base[i] = start + (u0 * uStep) + (v0 * vStep);
    fu[i] = u - u0;
    fv[i] = v - v0;
  }
  const out = new Uint16Array(columns * plane.depth);
  const nStride = strides[plane.n.axis];
  const useMax = mode === 'max';
  for (let row = 0; row < plane.depth; row += 1) {
    const slice = (plane.n.sign > 0 ? plane.depth - 1 - row : row) * nStride;
    for (let c = 0, i = 0; c < columns; c += 1) {
      let sum = 0;
      let used = 0;
      for (let k = 0; k < depth; k += 1, i += 1) {
        if (base[i] < 0) continue;
        const o = base[i] + slice;
        const a = data[o] + ((data[o + uStep] - data[o]) * fu[i]);
        const b = data[o + vStep] + ((data[o + vStep + uStep] - data[o + vStep]) * fu[i]);
        const value = a + ((b - a) * fv[i]);
        if (useMax) sum = Math.max(sum, value);
        else sum += value;
        used += 1;
      }
      out[(row * columns) + c] = used ? Math.min(STORED_MAX, Math.round(useMax ? sum : sum / used)) : 0;
    }
  }
  return out;
}

const finest = (volume) => Math.min(volume.planes.axial.uSpacing, volume.planes.axial.vSpacing);

/** The jaw unrolled along the curve: columns follow its length, rows are slices. */
export function extractPanoramic(volume, arch, { thicknessMm = 10, mode = 'mean', coarse = 1 } = {}) {
  const { axial } = volume.planes;
  const uSpacing = Math.max(finest(volume), 0.2) * coarse;
  const width = Math.max(2, Math.round(arch.length / uSpacing) + 1);
  const gap = Math.max(finest(volume), 0.25) * coarse;
  const depth = Math.max(1, Math.round(thicknessMm / gap));
  const us = new Float32Array(width * depth);
  const vs = new Float32Array(width * depth);
  for (let c = 0, i = 0; c < width; c += 1) {
    const { point, outward } = arch.at((c / (width - 1)) * arch.length);
    for (let k = 0; k < depth; k += 1, i += 1) {
      const offset = (k - ((depth - 1) / 2)) * gap;
      us[i] = (point[0] + (outward[0] * offset)) / axial.uSpacing;
      vs[i] = (point[1] + (outward[1] * offset)) / axial.vSpacing;
    }
  }
  return { width, height: axial.depth, uSpacing: arch.length / (width - 1), vSpacing: axial.nSpacing, data: sampleColumns(volume, width, depth, us, vs, mode) };
}

export const SECTION_WIDTH_MM = 32;

/** Slice across the jaw at length `s`; cheek side on the left, tongue side on the right. */
export function extractSection(volume, arch, s, { thicknessMm = 1, mode = 'mean', widthMm = SECTION_WIDTH_MM } = {}) {
  const { axial } = volume.planes;
  const uSpacing = finest(volume);
  const width = Math.round(widthMm / uSpacing) + 1;
  const depth = Math.max(1, Math.round(thicknessMm / uSpacing));
  const { point, tangent, outward } = arch.at(s);
  const us = new Float32Array(width * depth);
  const vs = new Float32Array(width * depth);
  for (let c = 0, i = 0; c < width; c += 1) {
    const out = (((width - 1) / 2) - c) * uSpacing;
    for (let k = 0; k < depth; k += 1, i += 1) {
      const shift = (k - ((depth - 1) / 2)) * uSpacing;
      us[i] = (point[0] + (outward[0] * out) + (tangent[0] * shift)) / axial.uSpacing;
      vs[i] = (point[1] + (outward[1] * out) + (tangent[1] * shift)) / axial.vSpacing;
    }
  }
  return { width, height: axial.depth, uSpacing, vSpacing: axial.nSpacing, data: sampleColumns(volume, width, depth, us, vs, mode) };
}

/**
 * A first guess at the arch from where dense material piles up. It only saves drawing:
 * the caller must show it as a proposal until a person accepts or corrects it.
 */
export function proposeArch(volume) {
  const { data, strides, planes: { axial: plane } } = volume;
  const threshold = storedPercentiles(volume, [0.975])[0] - 16; // one histogram bin, so equal values count
  const cell = 1; // mm
  const columns = Math.floor((plane.width * plane.uSpacing) / cell);
  const rows = Math.floor((plane.height * plane.vSpacing) / cell);
  const map = new Float32Array(columns * rows);
  const nStep = Math.max(1, Math.round(0.5 / plane.nSpacing));
  let sum = 0;
  let sumX = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < columns; c += 1) {
      const index = planeToIndex(plane, Math.round(((c + 0.5) * cell) / plane.uSpacing), Math.round(((r + 0.5) * cell) / plane.vSpacing), 0);
      const base = (index[plane.u.axis] * strides[plane.u.axis]) + (index[plane.v.axis] * strides[plane.v.axis]);
      if (index[plane.u.axis] < 0 || index[plane.v.axis] < 0 || index[plane.u.axis] >= plane.width || index[plane.v.axis] >= plane.height) continue;
      let hits = 0;
      for (let n = 0; n < plane.depth; n += nStep) if (data[base + (n * strides[plane.n.axis])] >= threshold) hits += 1;
      map[(r * columns) + c] = hits;
      sum += hits;
      sumX += hits * c;
    }
  }
  if (!sum) return null;
  const middle = sumX / sum;
  // Front of the arch: the first rows near the midline that hold a fair share of density.
  const nearMiddle = (r) => { let total = 0; for (let c = Math.max(0, Math.round(middle) - 12); c <= Math.min(columns - 1, Math.round(middle) + 12); c += 1) total += map[(r * columns) + c]; return total; };
  const profile = Array.from({ length: Math.floor(rows * 0.6) }, (_, r) => nearMiddle(r));
  const peak = Math.max(...profile);
  if (!(peak > 0)) return null;
  const front = profile.findIndex((value) => value > peak * 0.35);
  const centre = [middle, Math.min(rows - 1, front + 42)];

  const ANGLES = Array.from({ length: 29 }, (_, i) => -98 + (i * 7));
  const radii = ANGLES.map((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    let weight = 0;
    let total = 0;
    for (let radius = 14; radius < 62; radius += 0.5) {
      for (let spread = -2; spread <= 2; spread += 1) {
        const a = angle + ((spread * 1.4 * Math.PI) / 180);
        const c = Math.round(centre[0] + (Math.sin(a) * radius));
        const r = Math.round(centre[1] - (Math.cos(a) * radius));
        if (c < 0 || r < 0 || c >= columns || r >= rows) continue;
        const value = map[(r * columns) + c] ** 2;
        weight += value;
        total += value * radius;
      }
    }
    return weight > 0 ? { radius: total / weight, weight } : null;
  });
  const known = radii.map((entry, i) => (entry ? i : -1)).filter((i) => i >= 0);
  if (known.length < 12) return null;
  const strongest = Math.max(...known.map((i) => radii[i].weight));
  // Neighbours vote, stronger evidence counts more: bridges gaps between teeth.
  const smooth = (i) => {
    let weight = 0;
    let total = 0;
    known.forEach((j) => {
      const w = Math.exp(-((i - j) ** 2) / 8) * ((radii[j].weight / strongest) + 0.02);
      weight += w;
      total += w * radii[j].radius;
    });
    return total / weight;
  };
  const inside = ([x, y]) => [Math.max(0, Math.min((plane.width - 1) * plane.uSpacing, x)), Math.max(0, Math.min((plane.height - 1) * plane.vSpacing, y))];
  const points = [0, 4, 8, 11, 14, 17, 20, 24, 28].map((i) => {
    const angle = (ANGLES[i] * Math.PI) / 180;
    const radius = smooth(i);
    const x = ((centre[0] + (Math.sin(angle) * radius)) + 0.5) * cell;
    const y = ((centre[1] - (Math.cos(angle) * radius)) + 0.5) * cell;
    return [x, y];
  });
  // The last molars lie beyond the ends of the fit: carry on straight for 9 mm.
  const beyond = (end, before) => {
    const size = Math.hypot(end[0] - before[0], end[1] - before[1]) || 1;
    return end.map((value, i) => value + (((value - before[i]) / size) * 9));
  };
  points[0] = beyond(points[0], points[1]);
  points[8] = beyond(points[8], points[7]);
  return points.map(inside);
}
