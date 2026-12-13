export const MIN_CROP_SPAN_PCT = 5;
export const MAX_VTK_CLIPPING_PLANES = 6;

export const DEFAULT_CROP_BOUNDS = Object.freeze({
  axial: [0, 100],
  coronal: [0, 100],
  sagittal: [0, 100],
});

export const CROP_AXES = [
  {
    key: 'axial',
    label: 'Axial',
    rangeLabel: 'Inf – Sup',
    boundsIndex: 4, // zmin, zmax
    minNormal: [0, 0, 1],
    maxNormal: [0, 0, -1],
  },
  {
    key: 'coronal',
    label: 'Coronal',
    rangeLabel: 'Ant – Post',
    boundsIndex: 2, // ymin, ymax
    minNormal: [0, 1, 0],
    maxNormal: [0, -1, 0],
  },
  {
    key: 'sagittal',
    label: 'Sagittal',
    rangeLabel: 'Right – Left',
    boundsIndex: 0, // xmin, xmax
    minNormal: [1, 0, 0],
    maxNormal: [-1, 0, 0],
  },
];

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

export function createDefaultCropBounds() {
  return {
    axial: [0, 100],
    coronal: [0, 100],
    sagittal: [0, 100],
  };
}

export function updateAxisCropBounds(currentBounds, axisKey, edge, rawPercent) {
  const safe = currentBounds || createDefaultCropBounds();
  const [curMin, curMax] = safe[axisKey] || [0, 100];
  const pct = Math.round(clamp(Number(rawPercent) || 0, 0, 100));

  let nextMin = curMin;
  let nextMax = curMax;
  if (edge === 'min') {
    nextMin = Math.min(pct, curMax - MIN_CROP_SPAN_PCT);
  } else {
    nextMax = Math.max(pct, curMin + MIN_CROP_SPAN_PCT);
  }

  return {
    ...safe,
    [axisKey]: [clamp(nextMin, 0, 100 - MIN_CROP_SPAN_PCT), clamp(nextMax, MIN_CROP_SPAN_PCT, 100)],
  };
}

export function isCropBoundsActive(cropBounds) {
  if (!cropBounds) return false;
  return CROP_AXES.some(({ key }) => {
    const [minPct, maxPct] = cropBounds[key] || [0, 100];
    return minPct > 0 || maxPct < 100;
  });
}

/**
 * Computes active VTK clipping plane descriptors `{ origin, normal }` strictly
 * for axes whose percentages are cropped (`min > 0` or `max < 100`).
 * VTK keeps the half-space `dot(pos - origin, normal) >= 0`.
 */
export function buildActiveCropPlaneSpecs(bounds, cropBounds) {
  if (!Array.isArray(bounds) || bounds.length < 6 || !cropBounds) {
    return [];
  }
  const [xmin, xmax, ymin, ymax, zmin, zmax] = bounds;
  const cx = (xmin + xmax) / 2;
  const cy = (ymin + ymax) / 2;
  const cz = (zmin + zmax) / 2;
  const specs = [];

  for (const axis of CROP_AXES) {
    const [rawMin, rawMax] = cropBounds[axis.key] || [0, 100];
    const minPct = clamp(rawMin, 0, 100 - MIN_CROP_SPAN_PCT);
    const maxPct = clamp(rawMax, minPct + MIN_CROP_SPAN_PCT, 100);
    const bMin = bounds[axis.boundsIndex];
    const bMax = bounds[axis.boundsIndex + 1];
    const span = bMax - bMin;
    if (!Number.isFinite(span) || span <= 0) continue;

    if (minPct > 0) {
      const coord = bMin + (minPct / 100) * span;
      const origin = [cx, cy, cz];
      origin[axis.boundsIndex / 2] = coord;
      specs.push({ origin, normal: axis.minNormal });
    }
    if (maxPct < 100) {
      const coord = bMin + (maxPct / 100) * span;
      const origin = [cx, cy, cz];
      origin[axis.boundsIndex / 2] = coord;
      specs.push({ origin, normal: axis.maxNormal });
    }
  }

  return specs;
}
