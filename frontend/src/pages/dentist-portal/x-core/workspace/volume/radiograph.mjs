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
    scaleInfo: info,
    scale: scaleFrom(info),
  };
}

const SENSIBLE = [0.005, 5]; // mm per pixel, the range the server accepts
const isSensible = (value) => Number.isFinite(value) && value >= SENSIBLE[0] && value <= SENSIBLE[1];

/** Only a picture wide enough to be a panoramic shows both sides of the jaw. */
export const showsBothSides = ({ dimensions: [width, height] }) => width > height * 1.5;
export const isPanoramic = ({ modality = '', width = 0, height = 1 }) => /^(PX|OPG|PAN)/i.test(modality) || showsBothSides({ dimensions: [width, height] });

/**
 * The most trustworthy size that is known, and how far it can be trusted:
 *
 *   source   manual    measured on this very picture by a person
 *            object    measured on this very picture by the machine (fiducial)
 *            device    remembered from another picture of the same machine
 *            borrowed  taken over from another picture of the same size, by choice
 *            corrected, detector, unstated   what the file says; see SpacingSource
 *   exact    only what was measured on this picture; everything else is "about"
 *   upright  a panoramic stretches sideways by an amount that changes along the jaw, so a
 *            size from elsewhere holds for lines that run up and down, and for no others
 */
export function scaleFrom(info) {
  const { spacing = null, spacingSource = null, manualCalibration = null, deviceScale = null, borrowedScale = null } = info;
  const panoramic = isPanoramic(info);
  const made = (mm, source, label = '', lengthMm = null) => {
    const measuredHere = source === 'manual' || source === 'object';
    return { mm, source, label: label || '', lengthMm, exact: measuredHere && !panoramic, upright: panoramic && !measuredHere };
  };
  const one = (entry, source, label) => {
    const mm = Number(entry?.mm_per_pixel);
    return isSensible(mm) ? made([mm, mm], source, label ?? entry.reference_label, entry.reference_length_mm || null) : null;
  };
  const inFile = spacingSource && spacing?.every(isSensible) ? made(spacing, spacingSource) : null;
  return one(manualCalibration, 'manual')
    || (inFile?.source === 'object' ? inFile : null)
    || (deviceScale?.offered === false ? one(deviceScale, 'device', deviceScale.device_label) : null)
    || one(borrowedScale, 'borrowed')
    || inFile;
}

/** A scale from another picture of exactly this size: worth offering, never applied by itself. */
export function offeredScale({ scale, scaleInfo }) {
  const mm = Number(scaleInfo?.deviceScale?.mm_per_pixel);
  return !scale && scaleInfo?.deviceScale?.offered && isSensible(mm) ? { mm, label: scaleInfo.deviceScale.reference_label || '' } : null;
}

const UPRIGHT_LIMIT = Math.tan(Math.PI / 6);
/** Within 30 degrees of straight up and down on the picture as it was made. */
export const isUprightLine = ([a, b]) => Math.abs(b[0] - a[0]) <= Math.abs(b[1] - a[1]) * UPRIGHT_LIMIT;

/** Whether a line on this picture may be given in millimetres at all. */
export const knowsLength = (volume, line) => !volume?.flat || Boolean(volume.scale && (!volume.scale.upright || isUprightLine(line)));
/** Lengths on this picture are close, not measured: shown with a sign that says so. */
export const isAbout = (volume) => Boolean(volume?.flat && volume.scale && !volume.scale.exact);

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

/** The scale to save once a line on a picture is known to be `lengthMm` long, or the reason it cannot be right. */
export function scaleOf(volume, line, lengthMm, label) {
  const { mm, problem } = calibrate(line, lengthMm);
  if (problem) return { problem };
  // One calibration serves every picture of the machine, without a question about it. Not on
  // a panoramic along a level line: it stretches sideways differently at every tooth.
  const holdsElsewhere = !isPanoramic(volume.scaleInfo) || isUprightLine(line);
  return { mm, label, lengthMm, remember: Boolean(volume.scaleInfo?.mayRemember && holdsElsewhere) };
}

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
