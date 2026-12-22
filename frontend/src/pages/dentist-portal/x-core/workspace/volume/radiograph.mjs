import { enhanceRadiographPixels } from '../../utils/radiographEnhancement.mjs';
import { buildPlanes } from './planes.mjs';
import { nativeToStored } from './sourceVolume.mjs';

/**
 * A single radiograph in the shape the workspace already works with: a scan one slice
 * thick, whose unit of length is the pixel. Millimetres are never stored with anything
 * drawn; they follow from `scale`, so a new calibration corrects every length at once.
 */
export function createRadiograph(info, bytes) {
  const { width, height, bytesPerPixel } = info;
  if (bytes.byteLength !== width * height * bytesPerPixel) throw new Error('Data citra tidak lengkap.');
  const data = bytesPerPixel === 2 ? new Uint16Array(bytes) : Uint16Array.from(new Uint8Array(bytes), (value) => value * 257);
  const geometry = { dimensions: [width, height, 1], spacing: [1, 1, 1], direction: null };
  return {
    ...geometry,
    flat: true,
    seriesUid: info.seriesUid,
    modality: info.modality || '',
    origin: [0, 0, 0],
    orientationKnown: false,
    uniformSliceSpacing: true,
    spacingKnown: true,
    valueRange: info.valueRange[1] > info.valueRange[0] ? info.valueRange : [info.valueRange[0], info.valueRange[0] + 1],
    openingWindow: info.window,
    scalarStats: null,
    strides: [1, width, width * height],
    data,
    planes: buildPlanes(geometry),
    scale: scaleFrom(info),
  };
}

const SENSIBLE = [0.005, 5]; // mm per pixel, the range the server accepts
const isSensible = (value) => Number.isFinite(value) && value >= SENSIBLE[0] && value <= SENSIBLE[1];

/** A person's calibration wins over the file; the file only counts when it names a size. */
export function scaleFrom({ spacing = null, spacingSource = null, manualCalibration = null }) {
  const manual = Number(manualCalibration?.mm_per_pixel);
  if (isSensible(manual)) {
    return { mm: [manual, manual], source: 'manual', label: manualCalibration.reference_label || '', lengthMm: manualCalibration.reference_length_mm || null };
  }
  return spacingSource && spacing?.every(isSensible) ? { mm: spacing, source: spacingSource, label: '', lengthMm: null } : null;
}

/** Millimetres per unit of length: 1 in a scan, unknown (`null`) in an uncalibrated picture. */
export const mmPerUnit = (volume) => (volume.flat ? volume.scale?.mm[0] ?? null : 1);

/** Scale that follows from a line of known length, or the reason it cannot be right. */
export function calibrate([a, b], lengthMm) {
  const pixels = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!(lengthMm > 0)) return { problem: 'length' };
  if (pixels < 10) return { problem: 'short' };
  const mm = lengthMm / pixels;
  return isSensible(mm) ? { mm: Number(mm.toFixed(6)) } : { problem: 'range' };
}

/** Only a picture wide enough to be a panoramic shows both sides of the jaw. */
export const showsBothSides = ({ dimensions: [width, height] }) => width > height * 1.5;

/* ---- turning the picture ---- */

export const UPRIGHT = Object.freeze({ rotation: 0, mirrored: false });
export const isUpright = ({ rotation, mirrored }) => rotation === 0 && !mirrored;

/** Mirror first, then turn clockwise. Works on offsets from the middle of the picture. */
export function turn([x, y], { rotation, mirrored }) {
  const u = mirrored ? -x : x;
  return { 0: [u, y], 90: [-y, u], 180: [-u, -y], 270: [y, -u] }[rotation];
}
export function unturn([x, y], { rotation, mirrored }) {
  const [u, v] = { 0: [x, y], 90: [y, -x], 180: [-x, -y], 270: [-y, x] }[rotation];
  return [mirrored ? -u : u, v];
}

export function turnedImage({ width, height, data }, orientation) {
  if (isUpright(orientation)) return { width, height, data };
  const sideways = orientation.rotation % 180 !== 0;
  const [w, h] = sideways ? [height, width] : [width, height];
  const out = new Uint16Array(data.length);
  // Both steps are the same along a row, so one lookup per row and a stride are enough.
  const at = (c, r) => {
    const [x, y] = unturn([c - ((w - 1) / 2), r - ((h - 1) / 2)], orientation);
    return Math.round(x + ((width - 1) / 2)) + (Math.round(y + ((height - 1) / 2)) * width);
  };
  for (let r = 0, p = 0; r < h; r += 1) {
    let from = at(0, r);
    const stride = w > 1 ? at(1, r) - from : 0;
    for (let c = 0; c < w; c += 1, p += 1, from += stride) out[p] = data[from];
  }
  return { width: w, height: h, data: out };
}

/* ---- filters ---- */

export const FILTERS = Object.freeze(['none', 'caries', 'endo', 'perio']);

/**
 * Local contrast and sharpening for looking, never for reading values. The result is put
 * back on the picture's own value scale, so the window keeps meaning what it says.
 */
export function filteredImage(volume, filter) {
  const [width, height] = volume.dimensions;
  if (filter === 'none') return { width, height, data: volume.data };
  const [low, high] = volume.openingWindow.map((value) => nativeToStored(volume, value));
  const span = Math.max(1, high - low);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, p = 0; i < volume.data.length; i += 1, p += 4) {
    const grey = ((volume.data[i] - low) / span) * 255;
    rgba[p] = grey;
    rgba[p + 1] = grey;
    rgba[p + 2] = grey;
    rgba[p + 3] = 255;
  }
  const done = enhanceRadiographPixels(rgba, width, height, { presetId: filter });
  const data = new Uint16Array(volume.data.length);
  for (let i = 0, p = 0; i < data.length; i += 1, p += 4) data[i] = Math.max(0, Math.min(65535, Math.round(low + ((done[p] / 255) * span))));
  return { width, height, data };
}
