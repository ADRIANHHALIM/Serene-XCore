import { buildPlanes } from './planes.mjs';

export const STORED_MAX = 65535;

/**
 * The scan as acquired: unsigned 16-bit voxels, x fastest, from `/volume-source`.
 * All slices, reformats and measurements read this object. The smoothed `.vti`
 * volume exists only for 3D rendering.
 */
export function createSourceVolume(info, data) {
  const [nx, ny, nz] = info.dimensions;
  if (data.length !== nx * ny * nz) {
    throw new Error(`Data volume tidak lengkap: ${data.length} dari ${nx * ny * nz} voxel diterima.`);
  }
  return {
    seriesUid: info.seriesUid,
    dimensions: info.dimensions,
    spacing: info.spacing,
    origin: info.origin,
    direction: info.direction || null,
    orientationKnown: Array.isArray(info.direction),
    uniformSliceSpacing: info.uniformSliceSpacing !== false,
    missingSlices: info.missingSlices || 0,
    spacingKnown: info.spacingKnown !== false,
    valueRange: info.valueRange,
    scalarStats: info.scalarStats || null,
    strides: [1, nx, nx * ny],
    data,
    planes: buildPlanes(info),
  };
}

export const storedToNative = ({ valueRange: [low, high] }, stored) => low + ((high - low) * stored) / STORED_MAX;
export const nativeToStored = ({ valueRange: [low, high] }, native) => ((native - low) / (high - low)) * STORED_MAX;

/** Millimetre position in the volume's own frame, shared with stored measurements. */
export const indexToWorld = ({ origin, spacing }, index) => index.map((value, axis) => origin[axis] + (value * spacing[axis]));
export const worldToIndex = ({ origin, spacing }, world) => world.map((value, axis) => (value - origin[axis]) / spacing[axis]);

export const isInside = ({ dimensions }, index) => index.every((value, axis) => value >= -0.5 && value <= dimensions[axis] - 0.5);

export const clampIndex = ({ dimensions }, index) => index.map((value, axis) => Math.max(0, Math.min(dimensions[axis] - 1, value)));

/** Stored value at the nearest voxel, or `null` outside the scan. */
export function sampleNearest(volume, index) {
  if (!isInside(volume, index)) return null;
  const [i, j, k] = clampIndex(volume, index.map(Math.round));
  const [, sy, sz] = volume.strides;
  return volume.data[i + (j * sy) + (k * sz)];
}

/**
 * Copies one plane into `out` (row-major, `plane.width` x `plane.height`). With
 * `thickness` > 1 the slab centred on `n` is averaged (`mean`) or reduced to its
 * brightest voxel (`max`).
 */
export function extractSlice(volume, plane, n, { thickness = 1, mode = 'mean', out = null } = {}) {
  const { data, strides, dimensions } = volume;
  const { width, height } = plane;
  const target = out && out.length === width * height ? out : new Uint16Array(width * height);
  const uStep = strides[plane.u.axis] * plane.u.sign;
  const vStep = strides[plane.v.axis] * plane.v.sign;
  const start = (plane.u.sign > 0 ? 0 : (width - 1) * strides[plane.u.axis])
    + (plane.v.sign > 0 ? 0 : (height - 1) * strides[plane.v.axis]);
  const nStride = strides[plane.n.axis];
  const depth = dimensions[plane.n.axis];
  const centre = Math.max(0, Math.min(depth - 1, Math.round(n)));

  const count = Math.max(1, Math.min(depth, Math.round(thickness)));
  const first = Math.max(0, Math.min(depth - count, centre - Math.floor((count - 1) / 2)));

  if (count === 1) {
    const base = start + (centre * nStride);
    for (let v = 0, p = 0; v < height; v += 1) {
      let offset = base + (v * vStep);
      for (let u = 0; u < width; u += 1, p += 1, offset += uStep) target[p] = data[offset];
    }
    return target;
  }

  const useMax = mode === 'max';
  for (let v = 0, p = 0; v < height; v += 1) {
    let offset = start + (first * nStride) + (v * vStep);
    for (let u = 0; u < width; u += 1, p += 1, offset += uStep) {
      let accumulated = 0;
      for (let s = 0, o = offset; s < count; s += 1, o += nStride) {
        if (useMax) accumulated = data[o] > accumulated ? data[o] : accumulated;
        else accumulated += data[o];
      }
      target[p] = useMax ? accumulated : Math.round(accumulated / count);
    }
  }
  return target;
}

const HISTOGRAM_BINS = 4096;

/** Counts of stored values from an even sample; ignores padding at exactly 0. */
export function storedHistogram({ data }, maxSamples = 400000) {
  const bins = new Uint32Array(HISTOGRAM_BINS);
  const stride = Math.max(1, Math.floor(data.length / maxSamples));
  for (let i = 0; i < data.length; i += stride) if (data[i] !== 0) bins[data[i] >> 4] += 1;
  return bins;
}

export function storedPercentiles(volume, fractions, bins = storedHistogram(volume)) {
  const total = bins.reduce((sum, count) => sum + count, 0);
  if (total === 0) return fractions.map((fraction) => fraction * STORED_MAX);
  return fractions.map((fraction) => {
    let remaining = fraction * total;
    for (let bin = 0; bin < bins.length; bin += 1) {
      remaining -= bins[bin];
      if (remaining <= 0) return (bin * 16) + 8;
    }
    return STORED_MAX;
  });
}

/**
 * Which slices of a plane hold the most dense material: 0 for the emptiest slice, 1 for
 * the fullest. Index 0 is slice number 1. A guide for finding teeth, not a measurement.
 */
export function denseProfile(volume, plane, threshold, step = 4) {
  const { data, strides } = volume;
  const [su, sv, sn] = [plane.u, plane.v, plane.n].map(({ axis }) => strides[axis]);
  const counts = new Float32Array(plane.depth);
  let most = 0;
  let least = Infinity;
  for (let n = 0; n < plane.depth; n += 1) {
    let count = 0;
    for (let v = 0; v < plane.height; v += step) {
      for (let u = 0, o = (n * sn) + (v * sv); u < plane.width; u += step, o += su * step) if (data[o] >= threshold) count += 1;
    }
    counts[plane.n.sign > 0 ? n : plane.depth - 1 - n] = count;
    most = Math.max(most, count);
    least = Math.min(least, count);
  }
  return most > least ? counts.map((count) => (count - least) / (most - least)) : counts.fill(0);
}
