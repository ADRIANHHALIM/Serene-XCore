import { through, UNMOVED } from './align.mjs';
import { planeToIndex } from './planes.mjs';
import { indexToWorld, worldToIndex } from './sourceVolume.mjs';

/** Another examination, seen on exactly the pixels of a picture of this one. */

const minus = (a, b) => a.map((value, axis) => value - b[axis]);

/**
 * Slice `n` of a plane of `volume`, filled from `other`. Works on the other scan's own
 * voxels, so nothing is resampled twice. What lies outside it stays 0.
 */
export function sliceThrough(other, volume, plane, n, fit, { thickness = 1, mode = 'mean' } = {}) {
  const at = (u, v, k) => worldToIndex(other, through(fit, indexToWorld(volume, planeToIndex(plane, u, v, k))));
  const start = at(0, 0, n);
  const [right, down, away] = [minus(at(1, 0, n), start), minus(at(0, 1, n), start), minus(at(0, 0, n + 1), start)];
  const { data, dimensions: [nx, ny, nz] } = other;
  const layer = nx * ny;
  const { width, height } = plane;
  const out = new Uint16Array(width * height);
  const [low, high] = [-Math.floor((thickness - 1) / 2), Math.floor(thickness / 2)];
  for (let v = 0, p = 0; v < height; v += 1) {
    for (let u = 0; u < width; u += 1, p += 1) {
      let [sum, most, count] = [0, 0, 0];
      for (let k = low; k <= high; k += 1) {
        const x = start[0] + (u * right[0]) + (v * down[0]) + (k * away[0]);
        const y = start[1] + (u * right[1]) + (v * down[1]) + (k * away[1]);
        const z = start[2] + (u * right[2]) + (v * down[2]) + (k * away[2]);
        if (!(x >= -0.5 && y >= -0.5 && z >= -0.5 && x <= nx - 0.5 && y <= ny - 0.5 && z <= nz - 0.5)) continue;
        const [i, j, l] = [Math.max(0, Math.min(nx - 2, x | 0)), Math.max(0, Math.min(ny - 2, y | 0)), Math.max(0, Math.min(nz - 2, z | 0))];
        const [fx, fy, fz] = [Math.max(0, Math.min(1, x - i)), Math.max(0, Math.min(1, y - j)), Math.max(0, Math.min(1, z - l))];
        const q = i + (nx * j) + (layer * l);
        const near = ((data[q] * (1 - fx)) + (data[q + 1] * fx)) * (1 - fy) + (((data[q + nx] * (1 - fx)) + (data[q + nx + 1] * fx)) * fy);
        const r = q + layer;
        const far = ((data[r] * (1 - fx)) + (data[r + 1] * fx)) * (1 - fy) + (((data[r + nx] * (1 - fx)) + (data[r + nx + 1] * fx)) * fy);
        const value = (near * (1 - fz)) + (far * fz);
        sum += value;
        if (value > most) most = value;
        count += 1;
      }
      if (count) out[p] = Math.round(mode === 'max' ? most : sum / count);
    }
  }
  return { width, height, data: out };
}

/** The same for a radiograph. `finer`: pixels of the result per pixel of this picture. */
export function pictureThrough({ width: w, height: h, data }, [width, height], fit, finer = 1) {
  const [cols, rows] = [Math.round(width * finer), Math.round(height * finer)];
  const out = new Uint16Array(cols * rows);
  const spot = (c, r) => through(fit, [((c + 0.5) / finer) - 0.5, ((r + 0.5) / finer) - 0.5, 0]);
  const start = spot(0, 0);
  const [right, down] = [minus(spot(1, 0), start), minus(spot(0, 1), start)];
  for (let r = 0, p = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1, p += 1) {
      const x = start[0] + (c * right[0]) + (r * down[0]);
      const y = start[1] + (c * right[1]) + (r * down[1]);
      if (!(x >= -0.5 && y >= -0.5 && x <= w - 0.5 && y <= h - 0.5)) continue;
      const [i, j] = [Math.max(0, Math.min(w - 2, x | 0)), Math.max(0, Math.min(h - 2, y | 0))];
      const [fx, fy] = [Math.max(0, Math.min(1, x - i)), Math.max(0, Math.min(1, y - j))];
      const q = i + (w * j);
      out[p] = Math.round((((data[q] * (1 - fx)) + (data[q + 1] * fx)) * (1 - fy)) + (((data[q + w] * (1 - fx)) + (data[q + w + 1] * fx)) * fy));
    }
  }
  return { width: cols, height: rows, data: out };
}

/* ---- laying two radiographs over each other ---- */

const picture = (a, b, x, y) => ({ turn: [a, -b, 0, b, a, 0, 0, 0, Math.hypot(a, b)], shift: [x, y, 0] });

/**
 * Two radiographs before anybody has pointed at anything: middle on middle, in the same
 * size if both know their scale, or else filling the same frame.
 */
export function firstGuess(volume, other) {
  const [here, there] = [volume, other].map(({ scale }) => scale?.mm[0]);
  const by = here && there ? here / there : other.dimensions[0] / volume.dimensions[0];
  const [a, b] = [volume, other].map(({ dimensions }) => dimensions.map((n) => (n - 1) / 2));
  return picture(by, 0, b[0] - (a[0] * by), b[1] - (a[1] * by));
}

/**
 * From spots that are the same in both: turned, shifted and enlarged so that they meet as
 * well as they can. `null` when they are too close together to say how much to turn.
 */
export function fitSpots(here, there) {
  const n = Math.min(here.length, there.length);
  if (n < 2) return null;
  const mean = (points) => [0, 1].map((axis) => points.slice(0, n).reduce((sum, point) => sum + point[axis], 0) / n);
  const [p, q] = [mean(here), mean(there)];
  let [a, b, all] = [0, 0, 0];
  for (let i = 0; i < n; i += 1) {
    const [x, y] = [here[i][0] - p[0], here[i][1] - p[1]];
    const [u, v] = [there[i][0] - q[0], there[i][1] - q[1]];
    a += (x * u) + (y * v);
    b += (x * v) - (y * u);
    all += (x * x) + (y * y);
  }
  if (Math.sqrt(all / n) < 8) return null;
  [a, b] = [a / all, b / all];
  if (!(Math.hypot(a, b) > 0.05)) return null;
  return picture(a, b, q[0] - ((a * p[0]) - (b * p[1])), q[1] - ((b * p[0]) + (a * p[1])));
}

/** Moves the other examination by hand: what lay at `from` in it now lies where `to` was. */
export const dragged = (fit, from, to) => ({ turn: fit.turn, shift: fit.shift.map((mm, axis) => mm + from[axis] - to[axis]) });

export const isFit = (value) => Array.isArray(value?.turn) && value.turn.length === 9 && value.turn.every(Number.isFinite) && Array.isArray(value.shift) && value.shift.length === 3 && value.shift.every(Number.isFinite);
export { UNMOVED };
