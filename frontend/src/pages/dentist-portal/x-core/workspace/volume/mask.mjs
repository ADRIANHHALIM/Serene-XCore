import { between } from './between.mjs';
import { indexToWorld, worldToIndex } from './sourceVolume.mjs';

/**
 * The voxels of one segment. Kept as run lengths in a box around it: a few dozen kilobytes
 * for a whole sinus, small enough to store with the study and to keep every step of the
 * undo history. Work is done on plain bytes, unpacked when needed.
 *
 *   { origin: [i, j, k], size: [w, h, d], runs: Uint8Array, count }
 *
 * `runs` are lengths of nothing and something in turn, x fastest, seven bits per byte.
 */
export function pack({ mask, origin, size }) {
  const [w, h, d] = size;
  let [x0, y0, z0, x1, y1, z1, count] = [w, h, d, -1, -1, -1, 0];
  for (let z = 0, o = 0; z < d; z += 1) for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, o += 1) {
    if (!mask[o]) continue;
    count += 1;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  if (!count) return null;
  const inner = [x1 - x0 + 1, y1 - y0 + 1, z1 - z0 + 1];
  let bytes = new Uint8Array(1024);
  let n = 0;
  const write = (value) => {
    if (n + 5 > bytes.length) { const larger = new Uint8Array(bytes.length * 2); larger.set(bytes); bytes = larger; }
    let rest = value;
    while (rest > 127) { bytes[n] = (rest & 127) | 128; n += 1; rest = Math.floor(rest / 128); }
    bytes[n] = rest;
    n += 1;
  };
  let [now, length] = [0, 0];
  for (let z = z0; z <= z1; z += 1) for (let y = y0; y <= y1; y += 1) for (let x = x0, o = x0 + (y * w) + (z * w * h); x <= x1; x += 1, o += 1) {
    const value = mask[o] ? 1 : 0;
    if (value !== now) { write(length); [now, length] = [value, 0]; }
    length += 1;
  }
  write(length);
  return { origin: [origin[0] + x0, origin[1] + y0, origin[2] + z0], size: inner, runs: bytes.slice(0, n), count };
}

// The last few that were unpacked; a history full of unpacked masks would not fit.
const recent = [];
export function unpack(packed) {
  const known = recent.find(([of]) => of === packed.runs);
  if (known) return known[1];
  const [w, h, d] = packed.size;
  const bytes = new Uint8Array(w * h * d);
  let [o, value, i] = [0, 0, 0];
  while (i < packed.runs.length && o < bytes.length) {
    let [length, unit] = [0, 1];
    for (;;) { const byte = packed.runs[i]; i += 1; length += (byte & 127) * unit; if (byte < 128 || i >= packed.runs.length) break; unit *= 128; }
    if (value) bytes.fill(1, o, o + length);
    o += length;
    value ^= 1;
  }
  recent.unshift([packed.runs, bytes]);
  if (recent.length > 6) recent.pop();
  return bytes;
}

export const toText = (runs) => { let text = ''; for (let i = 0; i < runs.length; i += 0x8000) text += String.fromCharCode(...runs.subarray(i, i + 0x8000)); return btoa(text); };
export const fromText = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** A stored mask, or null when it does not add up. */
export function readMask(stored, volume) {
  const { origin, size, runs, count } = stored || {};
  const whole = (list) => Array.isArray(list) && list.length === 3 && list.every(Number.isInteger);
  if (!whole(origin) || !whole(size) || typeof runs !== 'string') return null;
  if (volume && origin.some((value, axis) => value < 0 || size[axis] < 1 || value + size[axis] > volume.dimensions[axis])) return null;
  try {
    const packed = { origin, size, runs: fromText(runs), count: 0 };
    packed.count = unpack(packed).reduce((sum, value) => sum + value, 0);
    return packed.count > 0 && packed.count === count ? packed : null;
  } catch { return null; }
}

export const volumeOf = ({ count }, { spacing }) => count * spacing[0] * spacing[1] * spacing[2];
export const extentOfMask = ({ size }, { spacing }) => size.map((n, axis) => n * spacing[axis]);

/** The corners of the box around it, in millimetres. */
export const cornersOf = ({ origin, size }, volume) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => indexToWorld(volume, origin.map((value, axis) => value + ((i >> axis) & 1 ? size[axis] - 1 : 0))));

/** Its middle, moved to the nearest voxel that belongs to it: a bent thing can be hollow there. */
export function centreOf(packed, volume) {
  const bytes = unpack(packed);
  const [w, h, d] = packed.size;
  const sum = [0, 0, 0];
  for (let z = 0, o = 0; z < d; z += 1) for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, o += 1) if (bytes[o]) { sum[0] += x; sum[1] += y; sum[2] += z; }
  const middle = sum.map((value) => value / packed.count);
  let [best, least] = [null, Infinity];
  for (let z = 0, o = 0; z < d; z += 1) for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, o += 1) {
    if (!bytes[o]) continue;
    const far = ((x - middle[0]) ** 2) + ((y - middle[1]) ** 2) + ((z - middle[2]) ** 2);
    if (far < least) [best, least] = [[x, y, z], far];
  }
  return indexToWorld(volume, best.map((value, axis) => value + packed.origin[axis]));
}

/** Name of the plane through the middle that shows most of it. */
export function widestPlane(packed, volume, centre) {
  const bytes = unpack(packed);
  const at = worldToIndex(volume, centre).map((value, axis) => Math.round(value) - packed.origin[axis]);
  const seen = [0, 0, 0];
  const [w, h, d] = packed.size;
  for (let z = 0, o = 0; z < d; z += 1) for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, o += 1) if (bytes[o]) { if (x === at[0]) seen[0] += 1; if (y === at[1]) seen[1] += 1; if (z === at[2]) seen[2] += 1; }
  const { spacing } = volume;
  const area = seen.map((n, axis) => (n * spacing[0] * spacing[1] * spacing[2]) / spacing[axis]);
  const of = (id) => area[volume.planes[id].n.axis];
  return ['axial', 'coronal', 'sagittal'].reduce((a, b) => (of(b) > of(a) ? b : a));
}

/** The same mask in a box that also holds `lo` to `hi`, as bytes to work on. */
function widened(packed, lo, hi, { dimensions }) {
  const from = lo.map((value, axis) => Math.max(0, Math.min(value, packed ? packed.origin[axis] : value)));
  const to = hi.map((value, axis) => Math.min(dimensions[axis] - 1, Math.max(value, packed ? packed.origin[axis] + packed.size[axis] - 1 : value)));
  const size = from.map((value, axis) => to[axis] - value + 1);
  const mask = new Uint8Array(size[0] * size[1] * size[2]);
  if (packed) {
    const bytes = unpack(packed);
    const [w, h, d] = packed.size;
    const shift = packed.origin.map((value, axis) => value - from[axis]);
    for (let z = 0; z < d; z += 1) for (let y = 0; y < h; y += 1) mask.set(bytes.subarray((y * w) + (z * w * h), ((y + 1) * w) + (z * w * h)), shift[0] + ((shift[1] + y) * size[0]) + ((shift[2] + z) * size[0] * size[1]));
  }
  return { mask, origin: from, size };
}

/** Two masks as one. */
export function joined(one, other, volume) {
  const box = widened(one, other.origin, other.origin.map((value, axis) => value + other.size[axis] - 1), volume);
  const bytes = unpack(other);
  const [w, h] = other.size;
  const shift = other.origin.map((value, axis) => value - box.origin[axis]);
  for (let o = 0; o < bytes.length; o += 1) if (bytes[o]) box.mask[(o % w) + shift[0] + (((Math.floor(o / w) % h) + shift[1]) * box.size[0]) + ((Math.floor(o / (w * h)) + shift[2]) * box.size[0] * box.size[1])] = 1;
  return pack(box);
}

/** A ball along a line of points in millimetres: `value` 1 adds, 0 takes away. */
export function painted(packed, volume, points, radiusMm, value) {
  if (!packed && !value) return null;
  const { spacing } = volume;
  const spots = points.map((point) => worldToIndex(volume, point));
  const reach = spacing.map((mm) => radiusMm / mm);
  const ends = [0, 1, 2].map((axis) => { const all = spots.map((spot) => spot[axis]); return [Math.ceil(Math.min(...all) - reach[axis]), Math.floor(Math.max(...all) + reach[axis])]; });
  const box = widened(packed, ends.map(([lo]) => lo), ends.map(([, hi]) => hi), volume);
  const { mask, origin, size } = box;
  const ball = ([cx, cy, cz]) => {
    const range = (c, axis) => [Math.max(0, Math.ceil(c - reach[axis]) - origin[axis]), Math.min(size[axis] - 1, Math.floor(c + reach[axis]) - origin[axis])];
    const [[x0, x1], [y0, y1], [z0, z1]] = [range(cx, 0), range(cy, 1), range(cz, 2)];
    for (let z = z0; z <= z1; z += 1) for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
      const far = (((x + origin[0] - cx) * spacing[0]) ** 2) + (((y + origin[1] - cy) * spacing[1]) ** 2) + (((z + origin[2] - cz) * spacing[2]) ** 2);
      if (far <= radiusMm * radiusMm) mask[x + (y * size[0]) + (z * size[0] * size[1])] = value;
    }
  };
  spots.forEach((spot, i) => {
    const before = spots[Math.max(0, i - 1)];
    const long = Math.hypot(...spot.map((c, axis) => (c - before[axis]) * spacing[axis]));
    const steps = Math.max(1, Math.ceil(long / (radiusMm / 2)));
    for (let k = i ? 1 : steps; k <= steps; k += 1) ball(spot.map((c, axis) => before[axis] + (((c - before[axis]) * k) / steps)));
  });
  return pack(box);
}

/**
 * An outline drawn in one of the three planes. The slice becomes what was drawn, and the
 * slices between it and the nearest outlined ones on either side are filled in.
 * `keys` are the slices that were outlined, all in the plane of `axis`.
 */
export function outlined(packed, volume, { axis, n, polygon }, keys = []) {
  const [a, b] = [0, 1, 2].filter((other) => other !== axis);
  const spots = polygon.map((point) => worldToIndex(volume, point));
  const lo = [0, 0, 0];
  const hi = [0, 0, 0];
  [a, b].forEach((other) => { const all = spots.map((spot) => spot[other]); lo[other] = Math.floor(Math.min(...all)); hi[other] = Math.ceil(Math.max(...all)); });
  lo[axis] = n;
  hi[axis] = n;
  const box = widened(packed, lo, hi, volume);
  const { mask, origin, size } = box;
  const strides = [1, size[0], size[0] * size[1]];
  const [w, h] = [size[a], size[b]];
  const readSlice = (at) => { const out = new Uint8Array(w * h); for (let v = 0, o = 0; v < h; v += 1) for (let u = 0; u < w; u += 1, o += 1) out[o] = mask[(u * strides[a]) + (v * strides[b]) + ((at - origin[axis]) * strides[axis])]; return out; };
  const writeSlice = (at, slice) => { for (let v = 0, o = 0; v < h; v += 1) for (let u = 0; u < w; u += 1, o += 1) mask[(u * strides[a]) + (v * strides[b]) + ((at - origin[axis]) * strides[axis])] = slice[o]; };

  const drawn = new Uint8Array(w * h);
  const line = spots.map((spot) => [spot[a] - origin[a], spot[b] - origin[b]]);
  for (let v = 0; v < h; v += 1) {
    const crossings = [];
    line.forEach(([x0, y0], i) => { const [x1, y1] = line[(i + 1) % line.length]; if ((y0 <= v) !== (y1 <= v)) crossings.push(x0 + (((v - y0) / (y1 - y0)) * (x1 - x0))); });
    crossings.sort((p, q) => p - q);
    for (let i = 0; i + 1 < crossings.length; i += 2) for (let u = Math.max(0, Math.ceil(crossings[i])); u <= Math.min(w - 1, Math.floor(crossings[i + 1])); u += 1) drawn[u + (v * w)] = 1;
  }
  writeSlice(n, drawn);
  const all = [...new Set([...keys, n])].sort((p, q) => p - q);
  const spacing = [volume.spacing[a], volume.spacing[b]];
  const place = all.indexOf(n);
  [[all[place - 1], n], [n, all[place + 1]]].forEach(([from, to]) => {
    if (from === undefined || to === undefined || to - from < 2) return;
    between(readSlice(from), readSlice(to), to - from, { width: w, height: h, spacing }).forEach((slice, i) => writeSlice(from + 1 + i, slice));
  });
  return { mask: pack(box), keys: all };
}

/* ---- on a picture ---- */

/**
 * The edge of a mask on a picture, as closed lines in the picture's own millimetres. Works
 * for any flat plane through the scan, and for the panoramic as the shadow it casts there.
 */
export function edgesOn(packed, volume, surface, { slabMm = 10, arch = null, toWorld = null } = {}) {
  const bytes = unpack(packed);
  const { origin, size } = packed;
  const { width, height } = surface.image;
  // Not finer than the voxels, or the steps between them show; not coarser than half a millimetre.
  const fine = Math.min(...volume.spacing);
  const [stepX, stepY] = surface.pixel.map((mm) => Math.max(1, Math.round((surface.curved ? 0.5 : fine) / mm)));
  const [halfX, halfY] = [((width - 1) / 2) * surface.pixel[0], ((height - 1) / 2) * surface.pixel[1]];
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => surface.project(indexToWorld(volume, origin.map((value, axis) => value - 1 + ((i >> axis) & 1 ? size[axis] + 1 : 0)))));
  const span = (axis, half, pixel, step) => {
    const all = corners.map((corner) => corner[axis]);
    // Along the jaw the corners of a box say little about where its shadow ends.
    const [lo, hi] = surface.curved && axis === 0 ? [-half, half] : [Math.min(...all), Math.max(...all)];
    const first = Math.max(0, Math.floor((lo + half) / pixel / step) - 1);
    const last = Math.min(Math.floor((2 * half) / pixel / step), Math.ceil((hi + half) / pixel / step) + 1);
    return [first, last];
  };
  if (!surface.curved && (Math.min(...corners.map((c) => c[2])) > 0.01 + fine || Math.max(...corners.map((c) => c[2])) < -0.01 - fine)) return [];
  const [[x0, x1], [y0, y1]] = [span(0, halfX, surface.pixel[0], stepX), span(1, halfY, surface.pixel[1], stepY)];
  if (x1 < x0 || y1 < y0) return [];
  // One more on every side, so a shape at the border of the picture is closed as well.
  const [w, h] = [x1 - x0 + 3, y1 - y0 + 3];
  const grid = new Float32Array(w * h);
  const mm = (i, j) => [((x0 + i - 1) * stepX * surface.pixel[0]) - halfX, ((y0 + j - 1) * stepY * surface.pixel[1]) - halfY];
  const [sy, sz] = [size[0], size[0] * size[1]];
  const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= size[0] || y >= size[1] || z >= size[2] ? 0 : bytes[x + (y * sy) + (z * sz)]);
  const soft = (x, y, z) => {
    const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
    const [fx, fy, fz] = [x - i, y - j, z - k];
    let sum = 0;
    for (let c = 0; c < 8; c += 1) {
      const [dx, dy, dz] = [c & 1, (c >> 1) & 1, c >> 2];
      const weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
      if (weight > 0) sum += weight * at(i + dx, j + dy, k + dz);
    }
    return sum;
  };
  const index = (point) => worldToIndex(volume, point).map((value, axis) => value - origin[axis]);
  if (surface.curved) {
    const depths = Math.max(1, Math.round(slabMm / 0.75));
    const tall = (height - 1) * surface.pixel[1];
    for (let i = 1; i < w - 1; i += 1) {
      const [s] = mm(i, 0);
      const { point, outward } = arch.at(s + (arch.length / 2));
      for (let j = 1; j < h - 1; j += 1) {
        const [, y] = mm(i, j);
        for (let k = 0; k < depths; k += 1) {
          const by = ((k / Math.max(1, depths - 1)) - 0.5) * slabMm;
          const spot = index(toWorld([point[0] + (outward[0] * by), point[1] + (outward[1] * by), (tall / 2) - y])).map(Math.round);
          if (at(...spot)) { grid[i + (j * w)] = 1; break; }
        }
      }
    }
  } else {
    // A flat plane runs straight through the voxels: three points say it all.
    const [o, u, v] = [mm(1, 1), mm(2, 1), mm(1, 2)].map((spot) => index(surface.toWorld(...spot)));
    const [du, dv] = [u, v].map((spot) => spot.map((value, axis) => value - o[axis]));
    for (let j = 1; j < h - 1; j += 1) for (let i = 1; i < w - 1; i += 1) grid[i + (j * w)] = soft(o[0] + (du[0] * (i - 1)) + (dv[0] * (j - 1)), o[1] + (du[1] * (i - 1)) + (dv[1] * (j - 1)), o[2] + (du[2] * (i - 1)) + (dv[2] * (j - 1)));
  }
  return loops(grid, w, h).map((loop) => loop.map(([i, j]) => mm(i, j)));
}

/** Marching squares at one half: closed lines around everything above it. */
function loops(grid, w, h) {
  const LEVEL = 0.499;
  const next = new Map();
  const cross = (a, b) => { const [p, q] = [grid[a], grid[b]]; return (LEVEL - p) / (q - p || 1); };
  const add = (from, to) => { const list = next.get(from.key); if (list) list.push(to); else next.set(from.key, [to]); };
  for (let j = 0; j < h - 1; j += 1) for (let i = 0; i < w - 1; i += 1) {
    const [a, b, c, d] = [i + (j * w), i + 1 + (j * w), i + 1 + ((j + 1) * w), i + ((j + 1) * w)];
    const shape = (grid[a] > LEVEL ? 1 : 0) + (grid[b] > LEVEL ? 2 : 0) + (grid[c] > LEVEL ? 4 : 0) + (grid[d] > LEVEL ? 8 : 0);
    if (shape === 0 || shape === 15) continue;
    // Edges are named after the grid point they start from, so neighbours find each other.
    const top = () => ({ key: a * 2, at: [i + cross(a, b), j] });
    const right = () => ({ key: (b * 2) + 1, at: [i + 1, j + cross(b, c)] });
    const bottom = () => ({ key: d * 2, at: [i + cross(d, c), j + 1] });
    const left = () => ({ key: (a * 2) + 1, at: [i, j + cross(a, d)] });
    // Inside always on the same hand, so lines join end to start.
    const pairs = {
      1: [[left, top]], 2: [[top, right]], 3: [[left, right]], 4: [[right, bottom]], 5: [[left, top], [right, bottom]], 6: [[top, bottom]], 7: [[left, bottom]],
      8: [[bottom, left]], 9: [[bottom, top]], 10: [[top, right], [bottom, left]], 11: [[bottom, right]], 12: [[right, left]], 13: [[right, top]], 14: [[top, left]],
    }[shape];
    pairs.forEach(([from, to]) => add(from(), to()));
  }
  const out = [];
  for (const [start, list] of next) {
    while (list.length) {
      const loop = [];
      let step = list.pop();
      while (step) {
        loop.push(step.at);
        if (step.key === start) break;
        step = next.get(step.key)?.pop();
      }
      if (loop.length > 2) out.push(loop);
    }
  }
  return out;
}

/**
 * The mask as soft values for a smooth surface: one voxel of room around it, averaged with
 * its neighbours, and every other voxel only when there are too many to draw.
 */
export function softened(packed, mostVoxels = 1.2e6) {
  const bytes = unpack(packed);
  const [w, h, d] = packed.size;
  const step = Math.max(1, Math.ceil(Math.cbrt((w * h * d) / mostVoxels)));
  const size = [w, h, d].map((n) => Math.ceil(n / step) + 4);
  let values = new Float32Array(size[0] * size[1] * size[2]);
  for (let z = 0; z < d; z += step) for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) values[(x / step) + 2 + (((y / step) + 2) * size[0]) + (((z / step) + 2) * size[0] * size[1])] = bytes[x + (y * w) + (z * w * h)];
  for (let n = 0; n < 2; n += 1) {
    [1, size[0], size[0] * size[1]].forEach((stride) => {
      const next = new Float32Array(values.length);
      for (let o = stride; o < values.length - stride; o += 1) next[o] = (values[o - stride] + (2 * values[o]) + values[o + stride]) / 4;
      values = next;
    });
  }
  return { values, size, step, origin: packed.origin.map((value) => value - (2 * step)) };
}
