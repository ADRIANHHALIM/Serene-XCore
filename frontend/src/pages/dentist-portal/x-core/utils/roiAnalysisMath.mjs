import { computeImplantEndpoints } from './implantMprMath.mjs';

export const MIN_ROI_SPAN = 0.05;

export const ROI_PRESETS = {
  full_volume: {
    id: 'full_volume',
    label: 'Full Volume',
    roi: { xMin: 0, xMax: 1, yMin: 0, yMax: 1, zMin: 0, zMax: 1 },
  },
  full_maxilla: {
    id: 'full_maxilla',
    label: 'Full Maxilla',
    roi: { xMin: 0.14, xMax: 0.86, yMin: 0.14, yMax: 0.84, zMin: 0.48, zMax: 0.92 },
  },
  right_sinus: {
    id: 'right_sinus',
    label: 'Right Sinus',
    roi: { xMin: 0.12, xMax: 0.48, yMin: 0.16, yMax: 0.80, zMin: 0.50, zMax: 0.90 },
  },
  left_sinus: {
    id: 'left_sinus',
    label: 'Left Sinus',
    roi: { xMin: 0.52, xMax: 0.88, yMin: 0.16, yMax: 0.80, zMin: 0.50, zMax: 0.90 },
  },
};

const clamp01 = (v, fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
};

const sanitizeAxisPair = (rawMin, rawMax, minSpan = MIN_ROI_SPAN) => {
  let lo = clamp01(rawMin, 0);
  let hi = clamp01(rawMax, 1);
  if (lo > hi) {
    const tmp = lo;
    lo = hi;
    hi = tmp;
  }
  if (hi - lo < minSpan) {
    const mid = (lo + hi) * 0.5;
    lo = Math.max(0, mid - minSpan * 0.5);
    hi = Math.min(1, lo + minSpan);
    if (hi - lo < minSpan) {
      lo = Math.max(0, hi - minSpan);
    }
  }
  return [Number(lo.toFixed(4)), Number(hi.toFixed(4))];
};

export const sanitizeNormalizedRoi = (roi, minSpan = MIN_ROI_SPAN) => {
  const src = roi || ROI_PRESETS.full_volume.roi;
  const [xMin, xMax] = sanitizeAxisPair(src.xMin ?? src.x_min ?? 0, src.xMax ?? src.x_max ?? 1, minSpan);
  const [yMin, yMax] = sanitizeAxisPair(src.yMin ?? src.y_min ?? 0, src.yMax ?? src.y_max ?? 1, minSpan);
  const [zMin, zMax] = sanitizeAxisPair(src.zMin ?? src.z_min ?? 0, src.zMax ?? src.z_max ?? 1, minSpan);
  return { xMin, xMax, yMin, yMax, zMin, zMax };
};

export const roiToQueryParams = (roi) => {
  const safe = sanitizeNormalizedRoi(roi);
  return {
    roi_x_min: safe.xMin.toFixed(4),
    roi_x_max: safe.xMax.toFixed(4),
    roi_y_min: safe.yMin.toFixed(4),
    roi_y_max: safe.yMax.toFixed(4),
    roi_z_min: safe.zMin.toFixed(4),
    roi_z_max: safe.zMax.toFixed(4),
  };
};

export const roiToWorldBounds = (roi, dims, spacing, origin = [0, 0, 0]) => {
  const safe = sanitizeNormalizedRoi(roi);
  const nx = Math.max(1, Math.floor(Number(dims?.[0]) || 1));
  const ny = Math.max(1, Math.floor(Number(dims?.[1]) || 1));
  const nz = Math.max(1, Math.floor(Number(dims?.[2]) || 1));
  const sx = Number(spacing?.[0]) > 0 ? Number(spacing[0]) : 1;
  const sy = Number(spacing?.[1]) > 0 ? Number(spacing[1]) : 1;
  const sz = Number(spacing?.[2]) > 0 ? Number(spacing[2]) : 1;
  const ox = Number.isFinite(Number(origin?.[0])) ? Number(origin[0]) : 0;
  const oy = Number.isFinite(Number(origin?.[1])) ? Number(origin[1]) : 0;
  const oz = Number.isFinite(Number(origin?.[2])) ? Number(origin[2]) : 0;

  const extentX = Math.max((nx - 1) * sx, sx);
  const extentY = Math.max((ny - 1) * sy, sy);
  const extentZ = Math.max((nz - 1) * sz, sz);

  const wx0 = ox + safe.xMin * extentX;
  const wx1 = ox + safe.xMax * extentX;
  const wy0 = oy + safe.yMin * extentY;
  const wy1 = oy + safe.yMax * extentY;
  const wz0 = oz + safe.zMin * extentZ;
  const wz1 = oz + safe.zMax * extentZ;

  const dx = Math.max(wx1 - wx0, sx);
  const dy = Math.max(wy1 - wy0, sy);
  const dz = Math.max(wz1 - wz0, sz);

  const vx0 = Math.min(nx - 1, Math.max(0, Math.floor(safe.xMin * nx)));
  const vx1 = Math.min(nx - 1, Math.max(vx0, Math.ceil(safe.xMax * nx) - 1));
  const vy0 = Math.min(ny - 1, Math.max(0, Math.floor(safe.yMin * ny)));
  const vy1 = Math.min(ny - 1, Math.max(vy0, Math.ceil(safe.yMax * ny) - 1));
  const vz0 = Math.min(nz - 1, Math.max(0, Math.floor(safe.zMin * nz)));
  const vz1 = Math.min(nz - 1, Math.max(vz0, Math.ceil(safe.zMax * nz) - 1));

  return {
    roi: safe,
    bounds: [wx0, wx1, wy0, wy1, wz0, wz1],
    center: [(wx0 + wx1) * 0.5, (wy0 + wy1) * 0.5, (wz0 + wz1) * 0.5],
    dimensionsMm: [Number(dx.toFixed(1)), Number(dy.toFixed(1)), Number(dz.toFixed(1))],
    volumeMl: Number(((dx * dy * dz) / 1000).toFixed(2)),
    voxelBounds: { x0: vx0, x1: vx1, y0: vy0, y1: vy1, z0: vz0, z1: vz1 },
  };
};

export const computeRoiAroundImplant = (implant, dims, spacing, origin = [0, 0, 0], marginMm = 8) => {
  if (!implant) return sanitizeNormalizedRoi(ROI_PRESETS.full_volume.roi);
  const ep = computeImplantEndpoints(implant);
  const nx = Math.max(1, Math.floor(Number(dims?.[0]) || 1));
  const ny = Math.max(1, Math.floor(Number(dims?.[1]) || 1));
  const nz = Math.max(1, Math.floor(Number(dims?.[2]) || 1));
  const sx = Number(spacing?.[0]) > 0 ? Number(spacing[0]) : 1;
  const sy = Number(spacing?.[1]) > 0 ? Number(spacing[1]) : 1;
  const sz = Number(spacing?.[2]) > 0 ? Number(spacing[2]) : 1;
  const ox = Number.isFinite(Number(origin?.[0])) ? Number(origin[0]) : 0;
  const oy = Number.isFinite(Number(origin?.[1])) ? Number(origin[1]) : 0;
  const oz = Number.isFinite(Number(origin?.[2])) ? Number(origin[2]) : 0;

  const extentX = Math.max((nx - 1) * sx, sx);
  const extentY = Math.max((ny - 1) * sy, sy);
  const extentZ = Math.max((nz - 1) * sz, sz);
  const pad = Math.max(2, Number(marginMm) || 8);

  const axisExtent = (k) => {
    const radial = ep.radius * Math.sqrt(Math.max(0, 1 - ep.axis[k] * ep.axis[k]));
    const lo = Math.min(ep.collar[k], ep.apex[k]) - radial - pad;
    const hi = Math.max(ep.collar[k], ep.apex[k]) + radial + pad;
    return [lo, hi];
  };

  const [xLo, xHi] = axisExtent(0);
  const [yLo, yHi] = axisExtent(1);
  const [zLo, zHi] = axisExtent(2);

  return sanitizeNormalizedRoi({
    xMin: (xLo - ox) / extentX,
    xMax: (xHi - ox) / extentX,
    yMin: (yLo - oy) / extentY,
    yMax: (yHi - oy) / extentY,
    zMin: (zLo - oz) / extentZ,
    zMax: (zHi - oz) / extentZ,
  });
};

const getScalarNormDomain = (scalarStats) => {
  const low = Number.isFinite(scalarStats?.norm_low)
    ? scalarStats.norm_low
    : (scalarStats?.is_true_hu === false ? (Number(scalarStats?.scalar_min) || 0) : -1000);
  const high = Number.isFinite(scalarStats?.norm_high)
    ? scalarStats.norm_high
    : (scalarStats?.is_true_hu === false ? (Number(scalarStats?.scalar_max) || 3000) : 3000);
  const span = Math.abs(high - low) > 1e-6 ? (high - low) : 4000;
  return { low, high, span };
};

export const normToNativeScalar = (normVal, scalarStats) => {
  const { low, span } = getScalarNormDomain(scalarStats);
  return low + clamp01(normVal, 0) * span;
};

export const nativeToNormScalar = (nativeVal, scalarStats) => {
  const { low, span } = getScalarNormDomain(scalarStats);
  return clamp01((Number(nativeVal) - low) / span, 0);
};

export const computeDefaultSinusAirThreshold = (scalarStats = null, dataRange = [0, 1]) => {
  const rangeLo = Number.isFinite(dataRange?.[0]) ? dataRange[0] : 0;
  const rangeHi = Number.isFinite(dataRange?.[1]) && dataRange[1] > rangeLo ? dataRange[1] : 1;

  if (!scalarStats) {
    return {
      calibrationMode: 'true_hu',
      unitLabel: 'HU',
      thresholdNorm: 0.09,
      thresholdNative: -640,
      minNorm: 0.01,
      maxNorm: 0.28,
      minNative: -960,
      maxNative: 120,
      minAirFloorNorm: 0.0,
    };
  }

  if (scalarStats.is_true_hu) {
    const thresholdNative = -640;
    const minNative = -980;
    const maxNative = -100;
    return {
      calibrationMode: 'true_hu',
      unitLabel: 'HU',
      thresholdNorm: Number(nativeToNormScalar(thresholdNative, scalarStats).toFixed(4)),
      thresholdNative,
      minNorm: Number(nativeToNormScalar(minNative, scalarStats).toFixed(4)),
      maxNorm: Number(nativeToNormScalar(maxNative, scalarStats).toFixed(4)),
      minNative,
      maxNative,
      // Exclude DICOM FOV padding below -1150 HU if present
      minAirFloorNorm: Number(nativeToNormScalar(-1120, scalarStats).toFixed(4)),
    };
  }

  // Pseudo-HU / shifted CBCT (e.g., J. Morita RSGM_P0193 where air sits near scalar_min/p10 and soft tissue near p50)
  const scalarMin = Number.isFinite(scalarStats.scalar_min) ? scalarStats.scalar_min : 0;
  const scalarMax = Number.isFinite(scalarStats.scalar_max) ? scalarStats.scalar_max : 2500;
  const bone = Number.isFinite(scalarStats.suggested_bone_threshold)
    ? scalarStats.suggested_bone_threshold
    : scalarMin + (scalarMax - scalarMin) * 0.25;
  const p10 = Number.isFinite(scalarStats.p10) ? scalarStats.p10 : scalarMin;
  const p50 = Number.isFinite(scalarStats.p50) ? scalarStats.p50 : (p10 + (bone - p10) * 0.35);

  const softGap = Math.max(p50 - p10, (bone - p10) * 0.25, 10);
  const rawAirNative = p10 + 0.45 * softGap;
  const minNative = scalarMin + Math.max((scalarMax - scalarMin) * 0.005, 1);
  const maxNative = Math.max(minNative + 20, bone * 0.85);
  const thresholdNative = Math.max(minNative, Math.min(maxNative, rawAirNative));

  const thresholdNorm = Math.max(rangeLo, Math.min(rangeHi, nativeToNormScalar(thresholdNative, scalarStats)));
  const minNorm = Math.max(rangeLo, Math.min(rangeHi, nativeToNormScalar(minNative, scalarStats)));
  const maxNorm = Math.max(minNorm + 0.01, Math.min(rangeHi, nativeToNormScalar(maxNative, scalarStats)));

  return {
    calibrationMode: 'cbct_relative',
    unitLabel: 'CBCT',
    thresholdNorm: Number(thresholdNorm.toFixed(4)),
    thresholdNative: Math.round(thresholdNative),
    minNorm: Number(minNorm.toFixed(4)),
    maxNorm: Number(maxNorm.toFixed(4)),
    minNative: Math.round(minNative),
    maxNative: Math.round(maxNative),
    // Exclude exact 0.0 FOV-trim exterior padding voxels
    minAirFloorNorm: Number(Math.max(rangeLo + 1e-4, minNorm * 0.2).toFixed(5)),
  };
};

export const computeSinusAirVolumeInRoi = ({
  values,
  dims,
  spacing,
  origin = [0, 0, 0],
  roi,
  airThresholdNorm,
  minAirFloorNorm = 0,
}) => {
  if (!values || !dims || dims.length < 3) return null;
  const world = roiToWorldBounds(roi, dims, spacing, origin);
  const [nx, ny] = dims;
  const { x0, x1, y0, y1, z0, z1 } = world.voxelBounds;
  let airVoxels = 0;
  let totalVoxels = 0;

  for (let z = z0; z <= z1; z += 1) {
    const zOffset = nx * ny * z;
    for (let y = y0; y <= y1; y += 1) {
      const rowOffset = zOffset + nx * y;
      for (let x = x0; x <= x1; x += 1) {
        const v = values[rowOffset + x];
        totalVoxels += 1;
        if (v >= minAirFloorNorm && v <= airThresholdNorm) {
          airVoxels += 1;
        }
      }
    }
  }

  const voxelVolMm3 = (Number(spacing?.[0]) || 1) * (Number(spacing?.[1]) || 1) * (Number(spacing?.[2]) || 1);
  const airVolumeMl = (airVoxels * voxelVolMm3) / 1000;
  const airFractionPct = totalVoxels > 0 ? (airVoxels / totalVoxels) * 100 : 0;

  return {
    airVoxels,
    totalVoxels,
    airVolumeMl: Number(airVolumeMl.toFixed(2)),
    airFractionPct: Number(airFractionPct.toFixed(1)),
    roiDimensionsMm: world.dimensionsMm,
    roiVolumeMl: world.volumeMl,
  };
};
