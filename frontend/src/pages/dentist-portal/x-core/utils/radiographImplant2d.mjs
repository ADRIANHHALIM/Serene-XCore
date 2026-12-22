import { computeCalibratedPixelSpacing } from './calibrationPresets.mjs';
import {
  IMPLANT_BRANDS,
  IMPLANT_CATALOG_DIAMETERS,
  IMPLANT_CATALOG_LENGTHS,
  IMPLANT_GEOMETRY_TYPES,
  resolveImplantSpec,
  evaluateImplantProfileRadiusMm,
  MINI_CATALOG_DIAMETERS,
  MINI_CATALOG_LENGTHS,
  ZYGOMATIC_CATALOG_DIAMETERS,
  ZYGOMATIC_CATALOG_LENGTHS,
} from './implantGeometry.mjs';

export const COORDINATE_SPACE_IMAGE_2D = 'image-2d';
export const UNCALIBRATED_STATUS_LABEL = 'Belum dikalibrasi, hanya visual';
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
  safetyMarginMm = 1.5,
  attachments = {},
  abutmentAngleDeg = 0,
  abutmentHeightMm = 5.5,
  abutmentCuffMm = 2.0,
  abutmentRotationDeg = 0,
  healingHeightMm = 4.0,
  healingDiameterMm = null,
  scanBodyHeightMm = 8.0,
  scanBodyRotationDeg = 0,
  crownType = 'molar',
  crownHeightMm = null,
  crownWidthMm = null,
  sleeveOffsetMm = 3.0,
  sleeveHeightMm = 5.0,
  sleeveInnerDiameterMm = null,
  sleeveOuterDiameterMm = null,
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
    safetyMarginMm: Number.isFinite(Number(safetyMarginMm)) ? Number(safetyMarginMm) : 1.5,
    attachments: {
      abutment: Boolean(attachments?.abutment),
      crown: Boolean(attachments?.crown),
      healing_cap: Boolean(attachments?.healing_cap),
      scan_body: Boolean(attachments?.scan_body),
      guide_sleeve: Boolean(attachments?.guide_sleeve),
    },
    abutmentAngleDeg: Number.isFinite(Number(abutmentAngleDeg)) ? Number(abutmentAngleDeg) : 0,
    abutmentHeightMm: Number.isFinite(Number(abutmentHeightMm)) ? Number(abutmentHeightMm) : 5.5,
    abutmentCuffMm: Number.isFinite(Number(abutmentCuffMm)) ? Number(abutmentCuffMm) : 2.0,
    abutmentRotationDeg: Number.isFinite(Number(abutmentRotationDeg)) ? Number(abutmentRotationDeg) : 0,
    healingHeightMm: Number.isFinite(Number(healingHeightMm)) ? Number(healingHeightMm) : 4.0,
    healingDiameterMm: Number.isFinite(Number(healingDiameterMm)) && Number(healingDiameterMm) > 0 ? Number(healingDiameterMm) : Number((spec.diameter + 0.8).toFixed(1)),
    scanBodyHeightMm: Number.isFinite(Number(scanBodyHeightMm)) ? Number(scanBodyHeightMm) : 8.0,
    scanBodyRotationDeg: Number.isFinite(Number(scanBodyRotationDeg)) ? Number(scanBodyRotationDeg) : 0,
    crownType: String(crownType || 'molar'),
    crownHeightMm: Number.isFinite(Number(crownHeightMm)) && Number(crownHeightMm) > 0 ? Number(crownHeightMm) : 8.5,
    crownWidthMm: Number.isFinite(Number(crownWidthMm)) && Number(crownWidthMm) > 0 ? Number(crownWidthMm) : 9.0,
    sleeveOffsetMm: Number.isFinite(Number(sleeveOffsetMm)) ? Number(sleeveOffsetMm) : 3.0,
    sleeveHeightMm: Number.isFinite(Number(sleeveHeightMm)) ? Number(sleeveHeightMm) : 5.0,
    sleeveInnerDiameterMm: Number.isFinite(Number(sleeveInnerDiameterMm)) && Number(sleeveInnerDiameterMm) > 0 ? Number(sleeveInnerDiameterMm) : Number(Math.min(spec.diameter + 0.5, 5.2).toFixed(1)),
    sleeveOuterDiameterMm: Number.isFinite(Number(sleeveOuterDiameterMm)) && Number(sleeveOuterDiameterMm) > 0 ? Number(sleeveOuterDiameterMm) : Number(Math.min(spec.diameter + 1.7, 6.4).toFixed(1)),
  };
}

export function getSharedImplantCatalog2D(geometryType = 'tapered') {
  const gt = String(geometryType || 'tapered').toLowerCase();
  const diametersMm = gt === 'mini'
    ? MINI_CATALOG_DIAMETERS
    : gt === 'zygomatic'
      ? ZYGOMATIC_CATALOG_DIAMETERS
      : IMPLANT_CATALOG_DIAMETERS;
  const lengthsMm = gt === 'mini'
    ? MINI_CATALOG_LENGTHS
    : gt === 'zygomatic'
      ? ZYGOMATIC_CATALOG_LENGTHS
      : IMPLANT_CATALOG_LENGTHS;
  return {
    brands: IMPLANT_BRANDS,
    geometryTypes: IMPLANT_GEOMETRY_TYPES,
    diametersMm,
    lengthsMm,
  };
}

export function computeImplant2DOverlayGeometry(implant2d, calibration = null, options = {}) {
  if (!implant2d || implant2d.coordinateSpace !== COORDINATE_SPACE_IMAGE_2D) {
    return null;
  }
  const [cx, cy] = implant2d.positionPx;
  const isCalibrated = Boolean(calibration?.isCalibrated && Number.isFinite(calibration?.pxPerMm) && calibration.pxPerMm > 0);
  const spec = resolveImplantSpec({
    geometryType: implant2d.geometryType,
    diameter: implant2d.diameterMm,
    length: implant2d.lengthMm,
  });
  const widthPx = mmToImagePx(spec.diameter, calibration, options);
  const lengthPx = mmToImagePx(spec.length, calibration, options);
  if (!Number.isFinite(widthPx) || !Number.isFinite(lengthPx)) return null;

  const pxPerMm = lengthPx / Math.max(spec.length, 1e-4);
  const rad = ((Number(implant2d.rotationDeg) || 0) * Math.PI) / 180;
  const axisX = -Math.sin(rad);
  const axisY = Math.cos(rad);
  const rightX = Math.cos(rad);
  const rightY = Math.sin(rad);

  const halfLenMm = spec.length / 2;
  const toWorldPx = (rMm, zFromCollarMm) => {
    const alongMm = zFromCollarMm - halfLenMm;
    return [
      cx + axisX * alongMm * pxPerMm + rightX * rMm * pxPerMm,
      cy + axisY * alongMm * pxPerMm + rightY * rMm * pxPerMm,
    ];
  };

  // Sample symmetric left/right contour using 3D evaluateImplantProfileRadiusMm + thread notches
  const samples = 28;
  const pitch = Math.max(spec.threadPitch || 0.8, 0.4);
  const collarH = Math.max(spec.collarHeight || 1.2, 0.5);
  const rightSide = [];
  const leftSide = [];
  for (let i = 0; i <= samples; i += 1) {
    const zMm = (i / samples) * spec.length;
    let rMm = evaluateImplantProfileRadiusMm(zMm, spec);
    // Add crisp thread sawtooth notches along threaded body below collar and above rounded apex
    if (zMm > collarH && zMm < spec.length - 0.8) {
      const phase = ((zMm - collarH) / pitch) % 1;
      const notch = phase < 0.5 ? 0.16 : -0.14;
      rMm = Math.max(0.25, rMm + notch);
    }
    rightSide.push(toWorldPx(rMm, zMm));
    leftSide.push(toWorldPx(-rMm, zMm));
  }
  const outlinePolygonPx = [...rightSide, ...leftSide.reverse()];

  const marginMm = Math.max(0.5, Number(implant2d.safetyMarginMm ?? 1.5));
  const safeHalfW = (spec.diameter / 2) + marginMm;
  const safetyEnvelopePolygonPx = [
    toWorldPx(-safeHalfW, 0),
    toWorldPx(safeHalfW, 0),
    toWorldPx(safeHalfW, spec.length + marginMm),
    toWorldPx(-safeHalfW, spec.length + marginMm),
  ];

  const collarPx = toWorldPx(0, 0);
  const apexPx = toWorldPx(0, spec.length);
  const baseR = spec.diameter / 2;
  const att = implant2d.attachments || {};
  const attachmentsPx = {};

  if (att.abutment) {
    const abH = Math.max(2.0, Number(implant2d.abutmentHeightMm) || 5.5);
    const abCuff = Math.max(0.5, Number(implant2d.abutmentCuffMm) || 2.0);
    const tiltRad = ((Number(implant2d.abutmentAngleDeg) || 0) * Math.PI) / 180;
    const tipShift = Math.sin(tiltRad) * abH;
    const tipZ = -(abCuff + Math.cos(tiltRad) * abH);
    attachmentsPx.abutment = [
      toWorldPx(-baseR * 0.82, 0),
      toWorldPx(baseR * 0.82, 0),
      toWorldPx(tipShift + baseR * 0.58, tipZ),
      toWorldPx(tipShift - baseR * 0.58, tipZ),
    ];
  }
  if (att.crown) {
    const crH = Math.max(4.5, Number(implant2d.crownHeightMm) || 8.5);
    const crR = Math.max(baseR * 1.1, (Number(implant2d.crownWidthMm) || 9.0) / 2);
    attachmentsPx.crown = [
      toWorldPx(-baseR * 0.88, -1.2),
      toWorldPx(-crR, -(1.2 + crH * 0.52)),
      toWorldPx(-crR * 0.86, -(1.2 + crH)),
      toWorldPx(crR * 0.86, -(1.2 + crH)),
      toWorldPx(crR, -(1.2 + crH * 0.52)),
      toWorldPx(baseR * 0.88, -1.2),
    ];
  }
  if (att.healing_cap) {
    const hH = Math.max(1.5, Number(implant2d.healingHeightMm) || 4.0);
    const hR = Math.max(baseR, (Number(implant2d.healingDiameterMm) || (spec.diameter + 0.8)) / 2);
    attachmentsPx.healingCap = [
      toWorldPx(-baseR * 0.96, 0),
      toWorldPx(baseR * 0.96, 0),
      toWorldPx(hR, -hH * 0.8),
      toWorldPx(hR * 0.72, -hH),
      toWorldPx(-hR * 0.72, -hH),
      toWorldPx(-hR, -hH * 0.8),
    ];
  }
  if (att.scan_body) {
    const sbH = Math.max(4.0, Number(implant2d.scanBodyHeightMm) || 8.0);
    attachmentsPx.scanBody = [
      toWorldPx(-baseR * 0.88, 0),
      toWorldPx(baseR * 0.88, 0),
      toWorldPx(baseR * 0.88, -sbH * 0.8),
      toWorldPx(baseR * 0.42, -sbH),
      toWorldPx(-baseR * 0.88, -sbH),
    ];
  }
  if (att.guide_sleeve) {
    const slOff = Math.max(1.5, Number(implant2d.sleeveOffsetMm) || 3.0);
    const slH = Math.max(3.0, Number(implant2d.sleeveHeightMm) || 5.0);
    const outerR = Math.max(baseR + 0.8, (Number(implant2d.sleeveOuterDiameterMm) || (spec.diameter + 1.7)) / 2);
    attachmentsPx.guideSleeve = [
      toWorldPx(-outerR, -slOff),
      toWorldPx(outerR, -slOff),
      toWorldPx(outerR, -(slOff + slH)),
      toWorldPx(-outerR, -(slOff + slH)),
    ];
  }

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
    safetyEnvelopePolygonPx,
    attachmentsPx,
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

/**
 * Label drawn next to a 2D implant. Millimetres appear only on a calibrated image:
 * without a scale the drawn size is an assumption and must not read as a measurement.
 */
export function implant2DLabel(implant2d, index, calibration = null, clearance = null) {
  const name = `#${index + 1} Ø${implant2d.diameterMm}×${implant2d.lengthMm}`;
  if (!calibration?.isCalibrated) return `${name} · ${UNCALIBRATED_STATUS_LABEL}`;
  return `${name} mm${clearance?.label ? ` · Saraf ${clearance.label}` : ''}`;
}

const tracePolygon = (ctx, points) => {
  ctx.beginPath();
  points.forEach(([x, y], index) => (index === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
};

/** Draws the implant and nerve plan in image pixel space, for screenshots and reports. */
export function drawImage2DPlan(ctx, { implants2d = [], nerveLines2d = [], calibration = null, imageWidth = 1000 } = {}) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  nerveLines2d.forEach((line) => {
    if ((line.pointsPx || []).length < 2) return;
    ctx.beginPath();
    line.pointsPx.forEach(([x, y], index) => (index === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.strokeStyle = '#FF4D6D';
    ctx.lineWidth = Math.max(2, imageWidth * 0.0025);
    ctx.stroke();
  });
  implants2d.forEach((implant, index) => {
    const geometry = computeImplant2DOverlayGeometry(implant, calibration);
    if (!geometry) return;
    const clearance = computeImage2DNerveClearance(implant, nerveLines2d, calibration);
    ctx.lineWidth = Math.max(1.5, imageWidth * 0.002);
    ctx.strokeStyle = clearance.hasWarning ? '#f87171' : '#38bdf8';
    ctx.fillStyle = clearance.hasWarning ? 'rgba(239,68,68,0.28)' : 'rgba(56,189,248,0.24)';
    tracePolygon(ctx, geometry.outlinePolygonPx);
    ctx.fill();
    ctx.stroke();
    Object.values(geometry.attachmentsPx || {}).forEach((polygon) => {
      tracePolygon(ctx, polygon);
      ctx.strokeStyle = '#facc15';
      ctx.stroke();
    });
    ctx.fillStyle = clearance.hasWarning ? '#fecaca' : '#e0f2fe';
    ctx.font = `700 ${Math.max(10, imageWidth * 0.011)}px ui-monospace, monospace`;
    ctx.fillText(implant2DLabel(implant, index, calibration, clearance), geometry.collarPx[0] + 6, geometry.collarPx[1] - 6);
  });
  ctx.restore();
}
