import { STORED_MAX, nativeToStored, storedHistogram, storedPercentiles, storedToNative } from './sourceVolume.mjs';

/**
 * Window presets. Scans on a true Hounsfield scale use the usual CT windows. Dental
 * CBCT grey values are relative, so there the presets follow this scan's own histogram.
 */
export function buildWindowPresets(volume) {
  const fromStored = (low, high) => {
    const a = storedToNative(volume, low);
    const b = storedToNative(volume, Math.max(high, low + 1));
    return { center: (a + b) / 2, width: b - a };
  };
  const [p1, p10, p60, p90, p998] = storedPercentiles(volume, [0.01, 0.1, 0.6, 0.9, 0.998]);
  const auto = fromStored(p1, p998);
  const full = { center: (volume.valueRange[0] + volume.valueRange[1]) / 2, width: volume.valueRange[1] - volume.valueRange[0] };

  if (volume.flat) {
    const [low, high] = volume.openingWindow;
    const opening = high > low ? { center: (low + high) / 2, width: high - low } : full;
    return { auto: opening, contrast: fromStored(p10, Math.max(p90, p10 + 256)), full };
  }
  if (volume.scalarStats?.is_true_hu) {
    return {
      auto,
      bone: { center: 600, width: 2800 },
      teeth: { center: 1500, width: 3000 },
      soft: { center: 60, width: 450 },
      full,
    };
  }
  return {
    auto,
    bone: fromStored(p10, p998),
    teeth: fromStored(p60, Math.min(STORED_MAX, p998 * 1.05)),
    soft: fromStored(p10, p90),
    full,
  };
}

/**
 * The same look on another examination. A ready-made window is that one's own; one set by
 * hand is carried over by where it lies in the greys of both, because the numbers of two
 * CBCT scans do not mean the same. Radiographs always go by their greys: one was exposed
 * longer than the other, and that is not a change in the patient.
 */
export function windowAcross(window, from, to) {
  if (window.preset && to[window.preset] && !to.contrast) return { ...window, ...to[window.preset] };
  const [a, b] = [from, to].map(({ contrast, auto }) => contrast || auto);
  const by = b.width / a.width;
  return {
    ...window,
    ...('width' in window ? { width: window.width * by } : {}),
    ...('center' in window ? { center: ((window.center - a.center) * by) + b.center } : {}),
  };
}

/** 65,536-entry table from stored value to opaque grey, as little-endian RGBA. */
export function buildWindowLut(volume, { center, width, invert = false }, out = new Uint32Array(STORED_MAX + 1)) {
  const low = nativeToStored(volume, center - (width / 2));
  const high = nativeToStored(volume, center + (width / 2));
  const scale = 255 / Math.max(high - low, 1e-6);
  for (let stored = 0; stored <= STORED_MAX; stored += 1) {
    const level = (stored - low) * scale;
    let grey = level <= 0 ? 0 : level >= 255 ? 255 : Math.round(level);
    if (invert) grey = 255 - grey;
    out[stored] = 0xff000000 | (grey << 16) | (grey << 8) | grey;
  }
  return out;
}

export function applyLut(slice, lut, rgba) {
  for (let i = 0; i < slice.length; i += 1) rgba[i] = lut[slice[i]];
  return rgba;
}

/** Two pictures in one: `lut` in green, the other in magenta. Where they agree it is grey. */
export function applyTint(slice, lut, { image, lut: other }, rgba) {
  for (let i = 0; i < slice.length; i += 1) rgba[i] = (lut[slice[i]] & 0xff00ff00) | (other[image.data[i]] & 0x00ff00ff);
  return rgba;
}

/**
 * Histogram for the window control, in the scan's own values. The domain leaves out the
 * empty tails; heights are logarithmic because soft tissue outnumbers enamel by far.
 */
export function buildWindowScale(volume, columns = 256) {
  const bins = storedHistogram(volume);
  const [low, high] = storedPercentiles(volume, [0.0005, 0.9998], bins);
  const span = Math.max(1, high - low);
  const counts = new Float32Array(columns);
  bins.forEach((count, bin) => {
    const column = Math.floor((((bin * 16) + 8 - low) / span) * columns);
    if (column >= 0 && column < columns) counts[column] += count;
  });
  const logs = counts.map((count) => Math.log1p(count));
  const most = logs.reduce((a, b) => Math.max(a, b), 0) || 1;
  return { domain: [storedToNative(volume, low), storedToNative(volume, high)], heights: logs.map((value) => value / most) };
}
