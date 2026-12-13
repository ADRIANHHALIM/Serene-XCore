const HIST_BINS = 4096;
const COARSE_BINS = 256;
const TARGET_SAMPLES = 262_144;
const PADDING_CEILING_HU = -1150;
const PADDING_MIN_FRACTION = 0.01;
const DEFAULT_HU_MIN = -1000;
const DEFAULT_HU_MAX = 3000;

function clamp(value, lo, hi) {
  const minVal = lo <= hi ? lo : hi;
  const maxVal = lo <= hi ? hi : lo;
  return Math.min(maxVal, Math.max(minVal, value));
}

export function getSafeSpacing(imageData) {
  const raw = imageData?.getSpacing?.() || [1, 1, 1];
  return [0, 1, 2].map((index) => {
    const parsed = Number(raw[index]);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  });
}

export function getMinSpacing(imageData) {
  const [sx, sy, sz] = getSafeSpacing(imageData);
  return Math.min(sx, sy, sz);
}

export function computeSolidOpacityUnitDistance(imageData, multiplier = 1) {
  const minSpacing = getMinSpacing(imageData);
  const scale = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  return Math.max(minSpacing * 0.55 * scale, 0.09);
}

const QUALITY_STILL_MULTIPLIER = {
  fast: 1.45,
  eco: 1.45,
  standard: 1.0,
  high: 0.9,
  native: 0.8,
  ultra: 0.8,
};

export function computeAdaptiveSampleDistances(
  imageData,
  qualityKey = 'standard',
  presetName = 'solid_cortical_bone',
  devicePixelRatio = null
) {
  const spacing = getSafeSpacing(imageData);
  const minSpacing = Math.min(spacing[0], spacing[1], spacing[2]);
  const rawDpr = Number.isFinite(Number(devicePixelRatio))
    ? Number(devicePixelRatio)
    : (typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1);
  const dpr = clamp(rawDpr, 1, 2);

  const tierScale = QUALITY_STILL_MULTIPLIER[qualityKey] ?? 1.0;
  const baseStill = Math.max(minSpacing * 0.55 * tierScale, 0.20);
  const stillSampleDistance = (presetName === 'mip' || presetName === 'xray')
    ? Math.min(baseStill, Math.max(minSpacing * 0.55, 0.20))
    : baseStill;
  const stillImageSampleDistance = dpr >= 1.5 ? 1.25 : 1.0;

  const interactiveSampleDistance = Math.max(minSpacing * 1.8, 0.65);
  const interactiveImageSampleDistance = dpr >= 1.5 ? 2.5 : 1.75;
  const initialInteractionScale = dpr >= 1.5 ? 4.0 : 2.5;
  const stillMaxSamplesPerRay = (presetName === 'mip' || presetName === 'xray') ? 1800 : 1400;
  const interactiveMaxSamplesPerRay = 500;

  return {
    dpr,
    minSpacing,
    stillSampleDistance,
    stillImageSampleDistance,
    interactiveSampleDistance,
    interactiveImageSampleDistance,
    initialInteractionScale,
    stillMaxSamplesPerRay,
    interactiveMaxSamplesPerRay,
  };
}

function otsuSplit(hist, from) {
  let total = 0;
  let sumAll = 0;
  for (let i = from; i < hist.length; i += 1) {
    const c = hist[i];
    total += c;
    sumAll += (i - from) * c;
  }
  if (total <= 0) return from;

  let w0 = 0;
  let sum0 = 0;
  let bestVar = -1;
  let best = 0;
  for (let i = from; i < hist.length; i += 1) {
    const c = hist[i];
    w0 += c;
    if (w0 <= 0) continue;
    const w1 = total - w0;
    if (w1 <= 0) break;
    sum0 += (i - from) * c;
    const m0 = sum0 / w0;
    const m1 = (sumAll - sum0) / w1;
    const between = w0 * w1 * (m0 - m1) * (m0 - m1);
    if (between > bestVar) {
      bestVar = between;
      best = (i - from) + 1;
    }
  }
  return from + best;
}

/**
 * Deterministic strided client-side scalar calibration fallback for cached .vti
 * volumes whose backend `scalar_stats` have not been loaded yet.
 */
export function computeClientScalarStats(imageData, options = {}) {
  const scalars = imageData?.getPointData?.()?.getScalars?.();
  const values = scalars?.getData?.();
  if (!values || values.length === 0) return null;

  const spacing = getSafeSpacing(imageData);
  const stride = Math.max(1, Math.floor(values.length / TARGET_SAMPLES));

  let rawMin = Infinity;
  let rawMax = -Infinity;
  let validCount = 0;

  for (let i = 0; i < values.length; i += stride) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (v < rawMin) rawMin = v;
    if (v > rawMax) rawMax = v;
    validCount += 1;
  }

  if (validCount === 0 || !Number.isFinite(rawMin) || !Number.isFinite(rawMax)) {
    return null;
  }

  const isNormalizedVti = rawMin >= -0.05 && rawMax <= 1.05;
  const normLow = Number.isFinite(options.normLow)
    ? options.normLow
    : (isNormalizedVti ? DEFAULT_HU_MIN : rawMin);
  const normHigh = Number.isFinite(options.normHigh)
    ? options.normHigh
    : (isNormalizedVti ? DEFAULT_HU_MAX : rawMax);
  const normSpan = Math.max(Math.abs(normHigh - normLow), 1e-6);

  const toNative = (v) => (isNormalizedVti ? normLow + v * normSpan : v);
  const min = toNative(rawMin);
  const max = toNative(rawMax);
  const span = Math.max(max - min, 1e-6);
  const binWidth = span / (HIST_BINS - 1);
  const bins = new Uint32Array(HIST_BINS);
  let total = 0;

  for (let i = 0; i < values.length; i += stride) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    const native = toNative(v);
    const idx = Math.min(HIST_BINS - 1, Math.max(0, Math.floor((native - min) / binWidth)));
    bins[idx] += 1;
    total += 1;
  }

  if (total === 0) return null;

  const spike = bins[0];
  const spikeFraction = spike / total;
  const rawPadding = !isNormalizedVti && min < PADDING_CEILING_HU && spikeFraction >= PADDING_MIN_FRACTION;
  const zeroPadding = isNormalizedVti && rawMin <= 0.001 && spikeFraction >= PADDING_MIN_FRACTION;
  const padding = (rawPadding || zeroPadding) ? spike : 0;

  const percentileAt = (target) => {
    let cumulative = 0;
    for (let idx = 0; idx < HIST_BINS; idx += 1) {
      const count = bins[idx];
      const next = cumulative + count;
      if (next >= target && count > 0) {
        const frac = clamp((target - cumulative) / count, 0, 1);
        return min + (idx + frac) * binWidth;
      }
      cumulative = next;
    }
    return max;
  };

  const percentile = (p) => percentileAt((p / 100) * total);
  const fgPercentile = (p) => {
    const fg = Math.max(total - padding, 1);
    return percentileAt(padding + (p / 100) * fg);
  };

  const p05 = percentile(5);
  const p10 = percentile(10);
  const p25 = percentile(25);
  const p50 = percentile(50);
  const p75 = percentile(75);
  const p85 = percentile(85);
  const p90 = percentile(90);
  const p95 = percentile(95);
  const p98 = percentile(98);
  const p99 = percentile(99);
  const p995 = percentile(99.5);

  const loEdge = fgPercentile(0);
  const hiEdge = Math.max(fgPercentile(99.5), p99);
  const coarse = new Float64Array(COARSE_BINS);
  const coarseSpan = Math.max(hiEdge + binWidth - loEdge, 1e-6);
  const coarseStep = coarseSpan / COARSE_BINS;

  for (let idx = 0; idx < HIST_BINS; idx += 1) {
    const count = bins[idx];
    if (count === 0 || (idx === 0 && padding > 0)) continue;
    const center = min + (idx + 0.5) * binWidth;
    if (center < loEdge || center >= hiEdge + binWidth) continue;
    const slot = Math.min(COARSE_BINS - 1, Math.max(0, Math.floor((center - loEdge) / coarseStep)));
    coarse[slot] += count;
  }

  let modeBin = 0;
  let modeVal = -1;
  for (let i = 0; i < COARSE_BINS; i += 1) {
    if (coarse[i] > modeVal) {
      modeVal = coarse[i];
      modeBin = i;
    }
  }
  const modeCenter = loEdge + (modeBin + 0.5) * coarseStep;
  const isTrueHu = isNormalizedVti
    ? ((modeCenter >= -1150 && modeCenter <= -800) || (zeroPadding && p25 <= -600 && p99 >= 1100))
    : (modeCenter >= -1150 && modeCenter <= -800);

  let bone;
  let enamel;
  if (isTrueHu) {
    bone = clamp(400, p50, p95);
    enamel = clamp(1600, p95, p995);
  } else {
    const softEnd = Math.min(modeBin + 1, COARSE_BINS - 2);
    const level1 = otsuSplit(coarse, softEnd);
    const level2 = otsuSplit(coarse, Math.min(level1, COARSE_BINS - 2));
    const at = (bin) => loEdge + bin * coarseStep;
    const rawBone = at(level1) + 0.3 * (at(level2) - at(level1));
    bone = clamp(rawBone, p75, p95);
    enamel = clamp(
      Math.max(at(level2), bone) + 0.5 * (hiEdge - Math.max(at(level2), bone)),
      Math.max(p98, bone),
      Math.max(hiEdge, bone)
    );
  }

  const toNorm = (v) => clamp((v - normLow) / normSpan, 0, 1);

  return {
    scalar_min: min,
    scalar_max: max,
    p05,
    p10,
    p25,
    p50,
    p75,
    p85,
    p90,
    p95,
    p98,
    p99,
    p995,
    spacing,
    dicom_window_center: null,
    dicom_window_width: null,
    is_true_hu: isTrueHu,
    suggested_bone_threshold: bone,
    suggested_enamel_threshold: enamel,
    norm_low: normLow,
    norm_high: normHigh,
    suggested_bone_threshold_norm: toNorm(bone),
    suggested_enamel_threshold_norm: toNorm(enamel),
    source: 'client',
  };
}

export function isValidScalarStats(stats) {
  return Boolean(
    stats
    && Number.isFinite(Number(stats.scalar_min))
    && Number.isFinite(Number(stats.scalar_max))
    && Number.isFinite(Number(stats.suggested_bone_threshold))
  );
}

export function resolveVolumeScalarStats(backendStats, clientStats) {
  if (isValidScalarStats(backendStats)) {
    return { ...backendStats, source: 'backend' };
  }
  if (isValidScalarStats(clientStats)) {
    return clientStats;
  }
  return null;
}

export function isNormalizedVtkRange(dataRange) {
  if (!Array.isArray(dataRange) || dataRange.length < 2) return true;
  return dataRange[0] >= -0.05 && dataRange[1] <= 1.05;
}

export function nativeToVtkScalar(nativeValue, stats, dataRange = [0, 1]) {
  const val = Number(nativeValue);
  if (!Number.isFinite(val)) return 0.4;
  if (!isNormalizedVtkRange(dataRange)) {
    return val;
  }
  const normLow = Number.isFinite(Number(stats?.norm_low)) ? Number(stats.norm_low) : DEFAULT_HU_MIN;
  const normHigh = Number.isFinite(Number(stats?.norm_high)) ? Number(stats.norm_high) : DEFAULT_HU_MAX;
  const span = Math.max(Math.abs(normHigh - normLow), 1e-6);
  return clamp((val - normLow) / span, 0, 1);
}

export function vtkToNativeScalar(vtkValue, stats, dataRange = [0, 1]) {
  const val = Number(vtkValue);
  if (!Number.isFinite(val)) return 400;
  if (!isNormalizedVtkRange(dataRange)) {
    return val;
  }
  const normLow = Number.isFinite(Number(stats?.norm_low)) ? Number(stats.norm_low) : DEFAULT_HU_MIN;
  const normHigh = Number.isFinite(Number(stats?.norm_high)) ? Number(stats.norm_high) : DEFAULT_HU_MAX;
  return normLow + val * (normHigh - normLow);
}
