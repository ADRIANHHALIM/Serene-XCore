import { computeCalibratedPixelSpacing } from './calibrationPresets.mjs';
import {
  IMPLANT_BRANDS,
  IMPLANT_CATALOG_DIAMETERS,
  IMPLANT_CATALOG_LENGTHS,
  IMPLANT_GEOMETRY_TYPES,
  resolveImplantSpec,
} from './implantGeometry.mjs';

export const COORDINATE_SPACE_IMAGE_2D = 'image-2d';
export const UNCALIBRATED_STATUS_LABEL = 'Uncalibrated (visual only)';
export const CALIBRATED_STATUS_LABEL = 'Calibrated';
export const DEFAULT_VISUAL_PX_PER_MM = 10.0;

export function createUncalibratedImage2DState(imageId = '') {
  return {
    calibrationId: null,
    imageId: String(imageId || ''),
    coordinateSpace: COORDINATE_SPACE_IMAGE_2D,
    isCalibrated: false,
    mmPerPx: null,
    pxPerMm: null,
    pixelLength: null,
    referenceLengthMm: null,
    referenceLabel: null,
    statusLabel: UNCALIBRATED_STATUS_LABEL,
  };
}

export function createImage2DCalibration({
  imageId = '',
  startPx,
  endPx,
  referenceLengthMm,
  referenceLabel = null,
  calibrationId = null,
} = {}) {
  const result = computeCalibratedPixelSpacing({
    start: startPx,
    end: endPx,
    referenceLengthMm,
  });
  if (!result.valid || !Number.isFinite(result.mmPerPixel) || result.mmPerPixel <= 0) {
    return {
      ...createUncalibratedImage2DState(imageId),
      valid: false,
      error: result.error || 'Invalid 2-point calibration.',
    };
  }

  const mmPerPx = result.mmPerPixel;
  const pxPerMm = Number((1 / mmPerPx).toFixed(6));
  return {
    valid: true,
    error: '',
    calibrationId: calibrationId || `cal2d_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
    imageId: String(imageId || ''),
    coordinateSpace: COORDINATE_SPACE_IMAGE_2D,
    isCalibrated: true,
    mmPerPx,
    pxPerMm,
    pixelLength: result.pixelLength,
    referenceLengthMm: Number(referenceLengthMm),
    referenceLabel: referenceLabel ? String(referenceLabel).trim() : null,
    statusLabel: CALIBRATED_STATUS_LABEL,
  };
}

export function mmToImagePx(mm, calibration, { visualFallbackPxPerMm = DEFAULT_VISUAL_PX_PER_MM } = {}) {
  const valMm = Number(mm);
  if (!Number.isFinite(valMm)) return null;
  if (calibration?.isCalibrated && Number.isFinite(calibration.pxPerMm) && calibration.pxPerMm > 0) {
    return valMm * calibration.pxPerMm;
  }
  return valMm * Math.max(1, Number(visualFallbackPxPerMm) || DEFAULT_VISUAL_PX_PER_MM);
}

export function imagePxToMm(px, calibration) {
  const valPx = Number(px);
  if (!Number.isFinite(valPx)) return null;
  if (!calibration?.isCalibrated || !Number.isFinite(calibration.mmPerPx) || calibration.mmPerPx <= 0) {
    return null;
  }
  return valPx * calibration.mmPerPx;
}

export function createImage2DImplantRecord({
  id = null,
  imageId = '',
  positionPx,
  rotationDeg = 0,
  calibrationId = null,
  isCalibrated = false,
  brand = IMPLANT_BRANDS[0],
  geometryType = 'tapered',
  diameterMm = 4.1,
  lengthMm = 10.0,
  coordinateSpace = COORDINATE_SPACE_IMAGE_2D,
} = {}) {
  if (coordinateSpace !== COORDINATE_SPACE_IMAGE_2D) {
    throw new Error(`Invalid coordinateSpace "${coordinateSpace}": expected "${COORDINATE_SPACE_IMAGE_2D}"`);
  }
  if (
    !Array.isArray(positionPx)
    || positionPx.length !== 2
    || !Number.isFinite(Number(positionPx[0]))
    || !Number.isFinite(Number(positionPx[1]))
  ) {
    throw new Error('positionPx must be a finite 2D tuple [x, y] in image pixel space');
  }

  const spec = resolveImplantSpec({
    geometryType,
    diameter: Number(diameterMm),
    length: Number(lengthMm),
  });

  return {
    id: id || `imp2d_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
    imageId: String(imageId || ''),
    coordinateSpace: COORDINATE_SPACE_IMAGE_2D,
    positionPx: [Number(positionPx[0]), Number(positionPx[1])],
    rotationDeg: Number.isFinite(Number(rotationDeg)) ? Number(rotationDeg) : 0,
    calibrationId: isCalibrated ? (calibrationId || null) : null,
    isCalibrated: Boolean(isCalibrated),
    statusLabel: isCalibrated ? CALIBRATED_STATUS_LABEL : UNCALIBRATED_STATUS_LABEL,
    brand: String(brand || IMPLANT_BRANDS[0]),
    geometryType: spec.geometryType,
    diameterMm: spec.diameter,
    lengthMm: spec.length,
  };
}

export function getSharedImplantCatalog2D() {
  return {
    brands: IMPLANT_BRANDS,
    geometryTypes: IMPLANT_GEOMETRY_TYPES,
    diametersMm: IMPLANT_CATALOG_DIAMETERS,
    lengthsMm: IMPLANT_CATALOG_LENGTHS,
  };
}

export function computeImplant2DOverlayGeometry(implant2d, calibration = null, options = {}) {
  if (!implant2d || implant2d.coordinateSpace !== COORDINATE_SPACE_IMAGE_2D) {
    return null;
  }
  const [cx, cy] = implant2d.positionPx;
  const isCalibrated = Boolean(calibration?.isCalibrated && Number.isFinite(calibration?.pxPerMm) && calibration.pxPerMm > 0);
  const widthPx = mmToImagePx(implant2d.diameterMm, calibration, options);
  const lengthPx = mmToImagePx(implant2d.lengthMm, calibration, options);
  if (!Number.isFinite(widthPx) || !Number.isFinite(lengthPx)) return null;

  const rad = ((Number(implant2d.rotationDeg) || 0) * Math.PI) / 180;
  // Local +Y points collar -> apex (downward in 2D radiograph image space at 0 deg)
  const axisX = -Math.sin(rad);
  const axisY = Math.cos(rad);
  const rightX = Math.cos(rad);
  const rightY = Math.sin(rad);

  const halfLen = lengthPx / 2;
  const halfW = widthPx / 2;
  const apexHalfW = implant2d.geometryType === 'tapered' ? halfW * 0.62 : halfW;

  const collarPx = [cx - axisX * halfLen, cy - axisY * halfLen];
  const apexPx = [cx + axisX * halfLen, cy + axisY * halfLen];

  const outlinePolygonPx = [
    [collarPx[0] - rightX * halfW, collarPx[1] - rightY * halfW],
    [collarPx[0] + rightX * halfW, collarPx[1] + rightY * halfW],
    [apexPx[0] + rightX * apexHalfW, apexPx[1] + rightY * apexHalfW],
    [apexPx[0] - rightX * apexHalfW, apexPx[1] - rightY * apexHalfW],
  ];

  return {
    coordinateSpace: COORDINATE_SPACE_IMAGE_2D,
    isCalibrated,
    statusLabel: isCalibrated ? CALIBRATED_STATUS_LABEL : UNCALIBRATED_STATUS_LABEL,
    widthPx,
    lengthPx,
    centerPx: [cx, cy],
    collarPx,
    apexPx,
    outlinePolygonPx,
  };
}

export function canMutateImage2DPlan({ readOnly = false } = {}) {
  return !readOnly;
}

export function translateImage2DImplant(implant, deltaPx = [0, 0]) {
  if (!implant || implant.coordinateSpace !== COORDINATE_SPACE_IMAGE_2D) return implant;
  const dx = Number(deltaPx?.[0]) || 0;
  const dy = Number(deltaPx?.[1]) || 0;
  return {
    ...implant,
    positionPx: [implant.positionPx[0] + dx, implant.positionPx[1] + dy],
  };
}

export function rotateImage2DImplant(implant, nextRotationDeg = 0) {
  if (!implant || implant.coordinateSpace !== COORDINATE_SPACE_IMAGE_2D) return implant;
  const deg = Number.isFinite(Number(nextRotationDeg)) ? Number(nextRotationDeg) : implant.rotationDeg;
  return {
    ...implant,
    rotationDeg: Number((((deg % 360) + 540) % 360 - 180).toFixed(1)),
  };
}

export function resizeImage2DImplant(implant, { diameterMm, lengthMm } = {}) {
  if (!implant || implant.coordinateSpace !== COORDINATE_SPACE_IMAGE_2D) return implant;
  const spec = resolveImplantSpec({
    geometryType: implant.geometryType,
    diameter: Number.isFinite(Number(diameterMm)) ? Number(diameterMm) : implant.diameterMm,
    length: Number.isFinite(Number(lengthMm)) ? Number(lengthMm) : implant.lengthMm,
  });
  return {
    ...implant,
    diameterMm: spec.diameter,
    lengthMm: spec.length,
  };
}

export function createImage2DNerveLine({ id = null, imageId = '', pointsPx = [], label = 'IAN 2D' } = {}) {
  const validPts = (Array.isArray(pointsPx) ? pointsPx : [])
    .filter((p) => Array.isArray(p) && p.length === 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    .map((p) => [Number(p[0]), Number(p[1])]);
  return {
    id: id || `nerve2d_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`,
    imageId: String(imageId || ''),
    coordinateSpace: COORDINATE_SPACE_IMAGE_2D,
    label: String(label || 'IAN 2D'),
    pointsPx: validPts,
  };
}

const pointToSegmentDist2D = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

export function computeImage2DNerveClearance(implant2d, nerveLines2d = [], calibration = null) {
  const overlay = computeImplant2DOverlayGeometry(implant2d, calibration);
  if (!overlay || !Array.isArray(nerveLines2d) || nerveLines2d.length === 0) {
    return { distancePx: null, distanceMm: null, isCalibrated: Boolean(calibration?.isCalibrated), hasWarning: false, label: null };
  }

  const testPts = [overlay.apexPx, overlay.centerPx, overlay.collarPx, ...overlay.outlinePolygonPx];
  let minPx = Infinity;
  for (const line of nerveLines2d) {
    const pts = Array.isArray(line?.pointsPx) ? line.pointsPx : [];
    if (pts.length < 2) continue;
    for (let i = 1; i < pts.length; i += 1) {
      const [ax, ay] = pts[i - 1];
      const [bx, by] = pts[i];
      for (const [tx, ty] of testPts) {
        const d = pointToSegmentDist2D(tx, ty, ax, ay, bx, by);
        if (d < minPx) minPx = d;
      }
    }
  }

  if (!Number.isFinite(minPx)) {
    return { distancePx: null, distanceMm: null, isCalibrated: Boolean(calibration?.isCalibrated), hasWarning: false, label: null };
  }

  const distancePx = Number(minPx.toFixed(2));
  const isCalibrated = Boolean(calibration?.isCalibrated && Number.isFinite(calibration?.mmPerPx) && calibration.mmPerPx > 0);
  if (!isCalibrated) {
    return {
      distancePx,
      distanceMm: null,
      isCalibrated: false,
      hasWarning: false,
      label: `${distancePx.toFixed(1)} px / uncalibrated`,
    };
  }

  const distanceMm = Number((minPx * calibration.mmPerPx).toFixed(2));
  return {
    distancePx,
    distanceMm,
    isCalibrated: true,
    hasWarning: distanceMm < 2.0,
    label: `${distanceMm.toFixed(2)} mm`,
  };
}

const clone2DState = (state) => JSON.parse(JSON.stringify({
  implants2d: Array.isArray(state?.implants2d) ? state.implants2d : [],
  nerveLines2d: Array.isArray(state?.nerveLines2d) ? state.nerveLines2d : [],
}));

export function createImage2DHistory(imageId = '', maxEntries = 40) {
  return {
    imageId: String(imageId || ''),
    maxEntries: Math.max(1, Number(maxEntries) || 40),
    past: [],
    future: [],
  };
}

export function pushImage2DSnapshot(history, previousState) {
  const past = [...(history?.past || []), clone2DState(previousState)];
  const maxEntries = history?.maxEntries || 40;
  return {
    ...history,
    past: past.length > maxEntries ? past.slice(past.length - maxEntries) : past,
    future: [],
  };
}

export function undoImage2DHistory(history, currentState) {
  if (!Array.isArray(history?.past) || history.past.length === 0) {
    return { history, state: currentState, changed: false };
  }
  const previous = history.past[history.past.length - 1];
  return {
    history: {
      ...history,
      past: history.past.slice(0, -1),
      future: [clone2DState(currentState), ...(history.future || [])],
    },
    state: clone2DState(previous),
    changed: true,
  };
}

export function redoImage2DHistory(history, currentState) {
  if (!Array.isArray(history?.future) || history.future.length === 0) {
    return { history, state: currentState, changed: false };
  }
  const [next, ...rest] = history.future;
  return {
    history: {
      ...history,
      past: [...(history.past || []), clone2DState(currentState)],
      future: rest,
    },
    state: clone2DState(next),
    changed: true,
  };
}

export function getImage2DStorageKey(imageId) {
  return `xcore.plan2d.${String(imageId || 'default')}`;
}

export function saveImage2DPlanToStorage(imageId, payload) {
  if (typeof localStorage === 'undefined' || !imageId) return false;
  try {
    localStorage.setItem(getImage2DStorageKey(imageId), JSON.stringify({
      coordinateSpace: COORDINATE_SPACE_IMAGE_2D,
      imageId: String(imageId),
      ...clone2DState(payload),
    }));
    return true;
  } catch {
    return false;
  }
}

export function loadImage2DPlanFromStorage(imageId) {
  if (typeof localStorage === 'undefined' || !imageId) {
    return { implants2d: [], nerveLines2d: [] };
  }
  try {
    const raw = localStorage.getItem(getImage2DStorageKey(imageId));
    if (!raw) return { implants2d: [], nerveLines2d: [] };
    const parsed = JSON.parse(raw);
    if (parsed?.coordinateSpace !== COORDINATE_SPACE_IMAGE_2D) {
      return { implants2d: [], nerveLines2d: [] };
    }
    return clone2DState(parsed);
  } catch {
    return { implants2d: [], nerveLines2d: [] };
  }
}

export function buildImage2DExportSummary({ imageId = '', calibration = null, implants2d = [], nerveLines2d = [] } = {}) {
  const isCalibrated = Boolean(calibration?.isCalibrated);
  return {
    coordinateSpace: COORDINATE_SPACE_IMAGE_2D,
    imageId: String(imageId || ''),
    calibrationStatus: isCalibrated ? CALIBRATED_STATUS_LABEL : UNCALIBRATED_STATUS_LABEL,
    mmPerPx: isCalibrated ? calibration.mmPerPx : null,
    implantCount: Array.isArray(implants2d) ? implants2d.length : 0,
    nerveLineCount: Array.isArray(nerveLines2d) ? nerveLines2d.length : 0,
  };
}
