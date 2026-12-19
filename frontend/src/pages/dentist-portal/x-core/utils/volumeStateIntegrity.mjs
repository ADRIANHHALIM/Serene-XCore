import {
  CROP_AXES,
  MIN_CROP_SPAN_PCT,
  buildActiveCropPlaneSpecs,
  createDefaultCropBounds,
  isCropBoundsActive,
} from './volumeClipping.mjs';
import {
  DEFAULT_VOLUME_PRESET_ID,
  normalizePresetId,
} from '../config/volumePresets.js';

export const DEFAULT_VOLUME_TIER = 'standard';

export const VOLUME_TIERS = {
  fast: {
    key: 'fast',
    label: 'Fast',
    icon: 'Leaf',
    sampleDist: 1.4,
    maxSamples: 900,
    maxDim: 160,
  },
  standard: {
    key: 'standard',
    label: 'Standard',
    icon: 'Monitor',
    sampleDist: 0.7,
    maxSamples: 1400,
    maxDim: 256,
  },
  high: {
    key: 'high',
    label: 'High',
    icon: 'Zap',
    sampleDist: 0.45,
    maxSamples: 1800,
    maxDim: 352,
  },
  native: {
    key: 'native',
    label: 'Native',
    icon: 'Star',
    sampleDist: 0.3,
    maxSamples: 2400,
    maxDim: null,
  },
};

export const VOLUME_TIER_KEYS = Object.keys(VOLUME_TIERS);

export function normalizeVolumeTier(rawTier) {
  const value = String(rawTier || '').trim().toLowerCase();
  if (value === 'fast' || value === 'eco') return 'fast';
  if (value === 'high') return 'high';
  if (value === 'native' || value === 'ultra') return 'native';
  return DEFAULT_VOLUME_TIER;
}

const PRESET_BADGE_MAP = {
  solid_cortical_bone: {
    label: 'Solid Bone',
    toneClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  bone_enamel_contrast: {
    label: 'Bone & Enamel',
    toneClass: 'bg-yellow-500/15 text-yellow-200 border-yellow-500/30',
  },
  dental_surface_matte: {
    label: 'Surface Matte',
    toneClass: 'bg-stone-500/20 text-stone-200 border-stone-400/30',
  },
  translucent_bone_roots: {
    label: 'Bone + Roots',
    toneClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
  implant: {
    label: 'Implant Planning',
    toneClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  nerve_canal: {
    label: 'Nerve Canal',
    toneClass: 'bg-amber-500/15 text-amber-200 border-amber-400/35',
  },
  sinus: {
    label: 'Sinus — Air Cavities',
    toneClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  },
  soft_tissue: {
    label: 'Soft Tissue',
    toneClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
  bone_density: {
    label: 'Density — D1/D4',
    toneClass: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  },
  mip: {
    label: 'MIP — Projection',
    toneClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
  xray: {
    label: 'X-Ray — Panoramic',
    toneClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
};

export function getPresetBadgeInfo(presetId, inverted = false) {
  const normalized = normalizePresetId(presetId || DEFAULT_VOLUME_PRESET_ID);
  const entry = PRESET_BADGE_MAP[normalized] || PRESET_BADGE_MAP[DEFAULT_VOLUME_PRESET_ID];
  const isProjection = normalized === 'mip' || normalized === 'xray';
  return {
    id: normalized,
    label: `${entry.label}${inverted && isProjection ? ' (Inv)' : ''}`,
    toneClass: entry.toneClass,
    isProjection,
  };
}

export function isValidBounds(bounds) {
  if (!Array.isArray(bounds) || bounds.length < 6) return false;
  for (let i = 0; i < 6; i += 1) {
    if (!Number.isFinite(bounds[i])) return false;
  }
  return bounds[1] > bounds[0] && bounds[3] > bounds[2] && bounds[5] > bounds[4];
}

/**
 * Computes a guaranteed-safe camera [near, far] clipping range that strictly
 * encloses the full 3D volume bounding box so small/flat overlay actors (such as
 * 3D measurement lines, nerve tubes, or implants) can never collapse near/far
 * planes and slice the bone out of view.
 */
export function computeSafeCameraClippingRange(cameraState, volumeBounds) {
  if (!cameraState || !isValidBounds(volumeBounds)) {
    return [0.1, 1000.0];
  }
  const pos = cameraState.position;
  const fp = cameraState.focalPoint;
  if (
    !Array.isArray(pos) || pos.length < 3 || !pos.every(Number.isFinite)
    || !Array.isArray(fp) || fp.length < 3 || !fp.every(Number.isFinite)
  ) {
    return [0.1, 1000.0];
  }

  let dx = fp[0] - pos[0];
  let dy = fp[1] - pos[1];
  let dz = fp[2] - pos[2];
  const dist = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(dist) || dist < 1e-6) {
    return [0.1, 1000.0];
  }
  dx /= dist;
  dy /= dist;
  dz /= dist;

  const [xmin, xmax, ymin, ymax, zmin, zmax] = volumeBounds;
  const diag = Math.hypot(xmax - xmin, ymax - ymin, zmax - zmin);
  const margin = Math.max(diag * 0.2, 5.0);

  let minProj = Infinity;
  let maxProj = -Infinity;
  const xs = [xmin, xmax];
  const ys = [ymin, ymax];
  const zs = [zmin, zmax];
  for (let ix = 0; ix < 2; ix += 1) {
    for (let iy = 0; iy < 2; iy += 1) {
      for (let iz = 0; iz < 2; iz += 1) {
        const proj = (xs[ix] - pos[0]) * dx + (ys[iy] - pos[1]) * dy + (zs[iz] - pos[2]) * dz;
        if (proj < minProj) minProj = proj;
        if (proj > maxProj) maxProj = proj;
      }
    }
  }

  const far = Math.max(maxProj + margin, maxProj * 1.25 + 5.0, dist + diag * 0.75, 10.0);
  // Keep far/near <= 50 so VTK ForwardPass zBufferPass clearColor (1.0, 0.0) always
  // decodes strictly behind maxProj (> 0.837 * far > maxProj) and never erases the volume.
  const minNearFloor = Math.max(0.5, far * 0.02);
  const near = Math.min(
    Math.max(minNearFloor, minProj - margin),
    Math.max(minNearFloor, far * 0.25)
  );

  return [Number(near.toFixed(4)), Number(Math.max(far, near + 1.0).toFixed(4))];
}

export function applySafeCameraClippingRange(renderer, imageData, extraBounds = null) {
  if (!renderer) return null;
  const camera = renderer.getActiveCamera?.();
  const baseBounds = imageData?.getBounds?.();
  if (!camera || !isValidBounds(baseBounds)) {
    renderer.resetCameraClippingRange?.();
    return camera?.getClippingRange?.() || null;
  }

  const bounds = isValidBounds(extraBounds)
    ? [
        Math.min(baseBounds[0], extraBounds[0]),
        Math.max(baseBounds[1], extraBounds[1]),
        Math.min(baseBounds[2], extraBounds[2]),
        Math.max(baseBounds[3], extraBounds[3]),
        Math.min(baseBounds[4], extraBounds[4]),
        Math.max(baseBounds[5], extraBounds[5]),
      ]
    : baseBounds;

  const [near, far] = computeSafeCameraClippingRange(
    {
      position: camera.getPosition?.(),
      focalPoint: camera.getFocalPoint?.(),
    },
    bounds
  );
  camera.setClippingRange?.(near, far);
  return [near, far];
}

export function isValidPlaneSpec(origin, normal) {
  if (
    !Array.isArray(origin) || origin.length < 3 || !origin.every(Number.isFinite)
    || !Array.isArray(normal) || normal.length < 3 || !normal.every(Number.isFinite)
  ) {
    return false;
  }
  const len = Math.hypot(normal[0], normal[1], normal[2]);
  return Number.isFinite(len) && len > 1e-6;
}

export function sanitizeCropBounds(rawBounds) {
  const defaults = createDefaultCropBounds();
  if (!rawBounds || typeof rawBounds !== 'object') return defaults;
  const safe = {};
  for (const axis of CROP_AXES) {
    const pair = rawBounds[axis.key];
    const rawMin = Number(pair?.[0]);
    const rawMax = Number(pair?.[1]);
    const minVal = Number.isFinite(rawMin) ? Math.min(100 - MIN_CROP_SPAN_PCT, Math.max(0, Math.round(rawMin))) : 0;
    const maxVal = Number.isFinite(rawMax) ? Math.min(100, Math.max(minVal + MIN_CROP_SPAN_PCT, Math.round(rawMax))) : 100;
    safe[axis.key] = [minVal, maxVal];
  }
  return safe;
}

export function resolveSafeClippingSpecs({
  volumeBounds,
  cropBounds,
  clipPlaneSpec = null,
  slabEnabled = false,
  presetId = DEFAULT_VOLUME_PRESET_ID,
  slabPlanes = null,
}) {
  const normalizedPreset = normalizePresetId(presetId);
  const isProjection = normalizedPreset === 'mip' || normalizedPreset === 'xray';
  const safeCrop = sanitizeCropBounds(cropBounds);
  const allowSlab = Boolean(slabEnabled && isProjection && Array.isArray(slabPlanes) && slabPlanes.length === 2);

  const validClipPlane = clipPlaneSpec && isValidPlaneSpec(clipPlaneSpec.origin, clipPlaneSpec.normal)
    ? clipPlaneSpec
    : null;

  const cropSpecs = isValidBounds(volumeBounds) && isCropBoundsActive(safeCrop)
    ? buildActiveCropPlaneSpecs(volumeBounds, safeCrop)
    : [];

  return {
    cropBounds: safeCrop,
    cropSpecs,
    allowSlab,
    validClipPlane,
  };
}

export function sanitizeTransferFunctionPoints(points, expectedLen) {
  if (!Array.isArray(points) || points.length === 0) return [];
  return points.filter((tuple) => (
    Array.isArray(tuple)
    && tuple.length === expectedLen
    && tuple.every((v) => Number.isFinite(v))
  ));
}

export const EXCLUSIVE_TOOL_KEYS = [
  'clip',
  'measure3d',
  'polyline',
  'annotate',
  'implantPlace',
  'mprSync',
];

/**
 * Deterministic mutual exclusion across interactive 3D viewport tools.
 * Turning any tool ON deactivates conflicting pointer/focus modes cleanly;
 * turning the active tool OFF returns all modes to neutral orbit/zoom.
 */
export function resolveExclusiveToolState(currentState = {}, targetTool = 'none', forceActive = null) {
  const current = {
    clippingMode: Boolean(currentState.clippingMode),
    measureMode3D: Boolean(currentState.measureMode3D),
    polylineMeasureMode: Boolean(currentState.polylineMeasureMode),
    annotateMode: Boolean(currentState.annotateMode),
    implantPlaceMode: Boolean(currentState.implantPlaceMode),
    mprSyncEnabled: Boolean(currentState.mprSyncEnabled),
  };

  const propByTool = {
    clip: 'clippingMode',
    measure3d: 'measureMode3D',
    polyline: 'polylineMeasureMode',
    annotate: 'annotateMode',
    implantPlace: 'implantPlaceMode',
    mprSync: 'mprSyncEnabled',
  };

  const next = {
    clippingMode: false,
    measureMode3D: false,
    polylineMeasureMode: false,
    annotateMode: false,
    implantPlaceMode: false,
    mprSyncEnabled: false,
  };

  const key = propByTool[targetTool];
  if (key) {
    const nextValue = forceActive === null ? !current[key] : Boolean(forceActive);
    next[key] = nextValue;
  }

  return {
    ...next,
    clearMeasureDraft: !next.measureMode3D,
    clearPolylineDraft: !next.polylineMeasureMode,
    clearAnnotateDraft: !next.annotateMode,
  };
}
