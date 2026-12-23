import { flatDirection, flatHeight, fromFlat, SECTION_WIDTH_MM, toFlat } from './arch.mjs';
import { indexToPlane, planeToIndex } from './planes.mjs';
import { indexToWorld, STORED_MAX, worldToIndex } from './sourceVolume.mjs';

/**
 * Flat pictures through the scan at any angle. A frame has a centre and three unit
 * directions in the volume's millimetre frame: `u` to screen right, `v` down, `n` away.
 */

const dot = (a, b) => (a[0] * b[0]) + (a[1] * b[1]) + (a[2] * b[2]);
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [(a[1] * b[2]) - (a[2] * b[1]), (a[2] * b[0]) - (a[0] * b[2]), (a[0] * b[1]) - (a[1] * b[0])];
const unit = (a) => { const size = Math.hypot(...a) || 1; return a.map((value) => value / size); };
export const move = (a, direction, by) => a.map((value, axis) => value + (direction[axis] * by));

/** Position of a world point in a frame: millimetres right, down and off the plane. */
export const intoFrame = (frame, world) => {
  const d = minus(world, frame.centre);
  return [dot(d, frame.u), dot(d, frame.v), dot(d, frame.n)];
};
export const outOfFrame = (frame, [x, y]) => move(move(frame.centre, frame.u, x), frame.v, y);

/** The plane of a jaw section, matching `extractSection` pixel for pixel. */
export function sectionFrame(volume, arch, s) {
  const { point, tangent, outward } = arch.at(s);
  return {
    centre: fromFlat(volume, [...point, flatHeight(volume) / 2]),
    u: flatDirection(volume, [-outward[0], -outward[1], 0]),
    v: flatDirection(volume, [0, 0, -1]),
    n: flatDirection(volume, [...tangent, 0]),
    widthMm: SECTION_WIDTH_MM,
    heightMm: flatHeight(volume),
  };
}

/**
 * Two planes that contain the implant's axis: one across the jaw, one along it. The
 * implant stands upright in both, crown side towards its own jaw's teeth.
 */
export function implantFrames(volume, arch, implant, sizeMm = 34) {
  const axis = unit(minus(implant.apex, implant.collar));
  const centre = implant.collar.map((value, i) => (value + implant.apex[i]) / 2);
  const flat = toFlat(volume, centre);
  const outward = arch ? arch.at(arch.locate(flat).s).outward : [0, -1];
  const towardsTongue = flatDirection(volume, [-outward[0], -outward[1], 0]);
  const across = unit(minus(towardsTongue, axis.map((value) => value * dot(towardsTongue, axis))));
  const up = flatDirection(volume, [0, 0, 1]);
  const down = dot(axis, up) > 0 ? axis.map((value) => -value) : axis; // keep superior at the top
  const along = unit(cross(down, across));
  // Screen right in the lengthwise view should run towards the patient's left, as in a panoramic.
  const tangent = flatDirection(volume, [-outward[1], outward[0], 0]);
  const right = dot(along, tangent) >= 0 ? along : along.map((value) => -value);
  const size = { widthMm: sizeMm, heightMm: sizeMm };
  return {
    across: { centre, u: across, v: down, n: right, ...size },
    along: { centre, u: right, v: down, n: across, ...size },
  };
}

/**
 * The plane through the line `a`-`b` that stands upright on the picture it was drawn in;
 * `right` and `down` are the directions of that picture. What runs most up and down in the
 * patient is upright in it.
 */
export function cutFrame(volume, [a, b], [right, down], offsetMm = 0) {
  const up = flatDirection(volume, [0, 0, 1]);
  const line = unit(minus(b, a));
  const into = unit(cross(right, down));
  const [wide, tall] = Math.abs(dot(line, up)) > Math.abs(dot(into, up)) ? [into, line] : [line, into];
  const v = dot(tall, up) > 0 ? tall.map((value) => -value) : tall;
  const n = unit(cross(wide, v));
  const side = Math.max(24, Math.min(90, Math.hypot(...minus(b, a)) * 1.6));
  return { centre: move(a.map((value, axis) => (value + b[axis]) / 2), n, offsetMm), u: wide, v, n, widthMm: side, heightMm: side };
}

/** How the pixels of slice `n` relate to the scan. Shared with the other examination. */
export function sliceGeometry(volume, plane, n) {
  const [cu, cv] = [(plane.width - 1) / 2, (plane.height - 1) / 2];
  const toWorld = (x, y) => indexToWorld(volume, planeToIndex(plane, (x / plane.uSpacing) + cu, (y / plane.vSpacing) + cv, n));
  return {
    pixel: [plane.uSpacing, plane.vSpacing],
    toWorld,
    geometry: toWorld, // the same for whatever else is shown on these pixels
    project: (point) => {
      const index = worldToIndex(volume, point);
      const { u, v } = indexToPlane(plane, index);
      return [(u - cu) * plane.uSpacing, (v - cv) * plane.vSpacing, (index[plane.n.axis] - n) * plane.nSpacing];
    },
  };
}

/** The same for the panoramic: along the arch, and down from the middle of its height. */
export function panoramicGeometry(volume, arch) {
  const middle = flatHeight(volume) / 2;
  return {
    toWorld: (x, y) => fromFlat(volume, [...arch.at(x + (arch.length / 2)).point, middle - y]),
    project: (point) => {
      const flat = toFlat(volume, point);
      const { s, outside } = arch.locate(flat);
      return [s - (arch.length / 2), middle - flat[2], outside];
    },
  };
}

/** Trilinear picture of a frame, averaged or maximised over a slab along its normal. */
export function extractFrame(volume, frame, { thicknessMm = 0, mode = 'mean' } = {}) {
  const { data, dimensions: [nx, ny, nz], spacing } = volume;
  const step = Math.min(...spacing);
  const width = Math.max(2, Math.round(frame.widthMm / step) + 1);
  const height = Math.max(2, Math.round(frame.heightMm / step) + 1);
  const depth = Math.max(1, Math.round(thicknessMm / step));
  const out = new Uint16Array(width * height);
  const origin = worldToIndex(volume, frame.centre);
  const [du, dv, dn] = [frame.u, frame.v, frame.n].map((direction) => direction.map((value, axis) => (value * step) / spacing[axis]));
  const nxy = nx * ny;
  const useMax = mode === 'max';
  for (let r = 0, p = 0; r < height; r += 1) {
    const b = r - ((height - 1) / 2);
    for (let c = 0; c < width; c += 1, p += 1) {
      const a = c - ((width - 1) / 2);
      let sum = 0;
      let used = 0;
      for (let k = 0; k < depth; k += 1) {
        const d = k - ((depth - 1) / 2);
        const x = origin[0] + (du[0] * a) + (dv[0] * b) + (dn[0] * d);
        const y = origin[1] + (du[1] * a) + (dv[1] * b) + (dn[1] * d);
        const z = origin[2] + (du[2] * a) + (dv[2] * b) + (dn[2] * d);
        if (!(x >= 0 && y >= 0 && z >= 0 && x <= nx - 1 && y <= ny - 1 && z <= nz - 1)) continue;
        const x0 = Math.min(nx - 2, Math.floor(x));
        const y0 = Math.min(ny - 2, Math.floor(y));
        const z0 = Math.min(nz - 2, Math.floor(z));
        const fx = x - x0;
        const fy = y - y0;
        const fz = z - z0;
        const o = x0 + (y0 * nx) + (z0 * nxy);
        const low = ((data[o] * (1 - fx)) + (data[o + 1] * fx)) * (1 - fy) + (((data[o + nx] * (1 - fx)) + (data[o + nx + 1] * fx)) * fy);
        const t = o + nxy;
        const high = ((data[t] * (1 - fx)) + (data[t + 1] * fx)) * (1 - fy) + (((data[t + nx] * (1 - fx)) + (data[t + nx + 1] * fx)) * fy);
        const value = low + ((high - low) * fz);
        if (useMax) sum = Math.max(sum, value);
        else sum += value;
        used += 1;
      }
      out[p] = used ? Math.min(STORED_MAX, Math.round(useMax ? sum : sum / used)) : 0;
    }
  }
  return { width, height, uSpacing: step, vSpacing: step, data: out };
}
