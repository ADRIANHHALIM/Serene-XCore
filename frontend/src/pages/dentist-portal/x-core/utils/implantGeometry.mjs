import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData.js';
import vtkPoints from '@kitware/vtk.js/Common/Core/Points.js';
import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray.js';

export const IMPLANT_GEOMETRY_TYPES = Object.freeze([
  {
    id: 'tapered',
    label: 'Tapered',
    shortLabel: 'Tapered',
    description: 'Conical threaded body, apical self-tapping flutes, rounded apex',
  },
  {
    id: 'cylindrical',
    label: 'Cylindrical',
    shortLabel: 'Cylindrical',
    description: 'Parallel vertical walls, helical threads, rounded apex',
  },
  {
    id: 'tissue_level',
    label: 'Tissue-Level',
    shortLabel: 'Tissue-Level',
    description: 'Flared tulip collar, internal connection recess, threaded body, rounded apex',
  },
]);

export const IMPLANT_GEOMETRY_IDS = Object.freeze(IMPLANT_GEOMETRY_TYPES.map((item) => item.id));
export const DEFAULT_IMPLANT_GEOMETRY_TYPE = 'tapered';
export const DEFAULT_IMPLANT_SAFETY_MARGIN_MM = 1.5;

export const IMPLANT_BRANDS = Object.freeze(['Straumann', 'Nobel', 'Osstem']);
export const IMPLANT_CATALOG_DIAMETERS = Object.freeze([2.9, 3.3, 3.5, 3.75, 4.1, 4.3, 4.5, 4.8, 5.0, 5.5, 6.0]);
export const IMPLANT_CATALOG_LENGTHS = Object.freeze([5.0, 6.0, 8.0, 10.0, 11.5, 13.0, 14.0, 16.0]);

export const IMPLANT_DIAMETER_RANGE_MM = Object.freeze({ min: 2.9, max: 6.0 });
export const IMPLANT_LENGTH_RANGE_MM = Object.freeze({ min: 5.0, max: 16.0 });

export const ABUTMENT_ANGLES_DEG = Object.freeze([0, 15, 30]);
export const ABUTMENT_HEIGHT_RANGE_MM = Object.freeze({ min: 3.5, max: 8.0, default: 5.5 });
export const ABUTMENT_CUFF_RANGE_MM = Object.freeze({ min: 0.5, max: 4.5, default: 2.0 });
export const SLEEVE_OFFSET_RANGE_MM = Object.freeze({ min: 2.0, max: 4.0, default: 3.0 });
export const SLEEVE_HEIGHT_RANGE_MM = Object.freeze({ min: 3.0, max: 8.0, default: 5.0 });

export const CROWN_TYPE_CATALOG = Object.freeze([
  { id: 'incisor', label: 'Incisor', heightMm: 10.0, widthMm: 8.5, depthRatio: 0.58 },
  { id: 'canine', label: 'Canine', heightMm: 10.5, widthMm: 7.6, depthRatio: 0.80 },
  { id: 'premolar', label: 'Premolar', heightMm: 8.2, widthMm: 7.2, depthRatio: 1.15 },
  { id: 'molar', label: 'Molar', heightMm: 7.5, widthMm: 10.5, depthRatio: 0.94 },
]);
export const CROWN_TYPE_IDS = Object.freeze(CROWN_TYPE_CATALOG.map((item) => item.id));

export const normalizeCrownType = (rawType, fallback = 'molar') => {
  const key = String(rawType || '').trim().toLowerCase();
  if (CROWN_TYPE_IDS.includes(key)) return key;
  return fallback;
};

export const getCrownTypeMeta = (crownType) => {
  const id = normalizeCrownType(crownType, 'molar');
  return CROWN_TYPE_CATALOG.find((item) => item.id === id) || CROWN_TYPE_CATALOG[3];
};

export const normalizeAbutmentAngleDeg = (rawAngle) => {
  const num = Number(rawAngle);
  if (!Number.isFinite(num)) return 0;
  if (num >= 22.5) return 30;
  if (num >= 7.5) return 15;
  return 0;
};

/**
 * Resolves optional prosthetic & surgical attachment specs (all default OFF).
 */
export const resolveImplantAttachments = (implant = {}, specOverride = null) => {
  const spec = specOverride || resolveImplantSpec(implant, { fallbackGeometryType: DEFAULT_IMPLANT_GEOMETRY_TYPE });
  const crownType = normalizeCrownType(implant?.crownType, 'molar');
  const crownMeta = getCrownTypeMeta(crownType);

  const abutmentEnabled = Boolean(implant?.abutmentEnabled);
  const abutmentAngleDeg = normalizeAbutmentAngleDeg(implant?.abutmentAngleDeg);
  const rawAbutH = Number(implant?.abutmentHeightMm);
  const abutmentHeightMm = Number.isFinite(rawAbutH)
    ? Number(clamp(rawAbutH, ABUTMENT_HEIGHT_RANGE_MM.min, ABUTMENT_HEIGHT_RANGE_MM.max).toFixed(2))
    : ABUTMENT_HEIGHT_RANGE_MM.default;
  const rawCuff = Number(implant?.abutmentCuffMm);
  const abutmentCuffMm = Number.isFinite(rawCuff)
    ? Number(clamp(rawCuff, ABUTMENT_CUFF_RANGE_MM.min, ABUTMENT_CUFF_RANGE_MM.max).toFixed(2))
    : ABUTMENT_CUFF_RANGE_MM.default;
  const rawAbutRot = Number(implant?.abutmentRotationDeg);
  const abutmentRotationDeg = Number.isFinite(rawAbutRot)
    ? Number((((rawAbutRot % 360) + 360) % 360).toFixed(1))
    : 0;

  const crownEnabled = Boolean(implant?.crownEnabled);
  const rawCrownH = Number(implant?.crownHeightMm);
  const crownHeightMm = Number.isFinite(rawCrownH) && rawCrownH > 0
    ? Number(clamp(rawCrownH, 4.5, 14.0).toFixed(2))
    : crownMeta.heightMm;
  const rawCrownW = Number(implant?.crownWidthMm);
  const crownWidthMm = Number.isFinite(rawCrownW) && rawCrownW > 0
    ? Number(clamp(rawCrownW, 4.5, 14.0).toFixed(2))
    : crownMeta.widthMm;

  const sleeveEnabled = Boolean(implant?.sleeveEnabled);
  const rawSleeveOffset = Number(implant?.sleeveOffsetMm);
  const sleeveOffsetMm = Number.isFinite(rawSleeveOffset)
    ? Number(clamp(rawSleeveOffset, SLEEVE_OFFSET_RANGE_MM.min, SLEEVE_OFFSET_RANGE_MM.max).toFixed(2))
    : SLEEVE_OFFSET_RANGE_MM.default;
  const rawSleeveHeight = Number(implant?.sleeveHeightMm);
  const sleeveHeightMm = Number.isFinite(rawSleeveHeight) && rawSleeveHeight > 0
    ? Number(clamp(rawSleeveHeight, SLEEVE_HEIGHT_RANGE_MM.min, SLEEVE_HEIGHT_RANGE_MM.max).toFixed(2))
    : SLEEVE_HEIGHT_RANGE_MM.default;
  const defaultInnerD = Number(Math.min(spec.diameter + 0.5, 5.2).toFixed(2));
  const rawInnerD = Number(implant?.sleeveInnerDiameterMm);
  const sleeveInnerDiameterMm = Number.isFinite(rawInnerD) && rawInnerD > 0
    ? Number(clamp(rawInnerD, 2.0, 6.0).toFixed(2))
    : defaultInnerD;
  const rawOuterD = Number(implant?.sleeveOuterDiameterMm);
  const sleeveOuterDiameterMm = Number.isFinite(rawOuterD) && rawOuterD > sleeveInnerDiameterMm + 0.3
    ? Number(clamp(rawOuterD, sleeveInnerDiameterMm + 0.4, 8.5).toFixed(2))
    : Number((sleeveInnerDiameterMm + 1.2).toFixed(2));

  return {
    abutmentEnabled,
    abutmentAngleDeg,
    abutmentHeightMm,
    abutmentCuffMm,
    abutmentRotationDeg,
    crownEnabled,
    crownType,
    crownHeightMm,
    crownWidthMm,
    crownDepthMm: Number((crownWidthMm * crownMeta.depthRatio).toFixed(2)),
    sleeveEnabled,
    sleeveOffsetMm,
    sleeveHeightMm,
    sleeveInnerDiameterMm,
    sleeveOuterDiameterMm,
  };
};

/**
 * Single authoritative local-space coordinates (relative to fixture center [0,0,0],
 * where platform sits at z = -length/2 and coronal direction is -Z) for abutment,
 * virtual crown, and surgical guide sleeve. Shared by 3D VTK meshes and 2D MPR math.
 */
export const computeAttachmentLocalFrames = (implant = {}, specOverride = null) => {
  const spec = specOverride || resolveImplantSpec(implant, { fallbackGeometryType: DEFAULT_IMPLANT_GEOMETRY_TYPE });
  const att = resolveImplantAttachments(implant, spec);
  const platformZ = -spec.length / 2;

  const theta = (att.abutmentAngleDeg * Math.PI) / 180;
  const phi = (att.abutmentRotationDeg * Math.PI) / 180;
  const prostheticAxisLocal = [
    Math.sin(theta) * Math.cos(phi),
    Math.sin(theta) * Math.sin(phi),
    -Math.cos(theta),
  ];

  const cuffBaseLocal = [0, 0, platformZ];
  const cuffTopLocal = [0, 0, platformZ - att.abutmentCuffMm];
  const postTopLocal = [
    cuffTopLocal[0] + prostheticAxisLocal[0] * att.abutmentHeightMm,
    cuffTopLocal[1] + prostheticAxisLocal[1] * att.abutmentHeightMm,
    cuffTopLocal[2] + prostheticAxisLocal[2] * att.abutmentHeightMm,
  ];
  const axisExtendMm = 4.0;
  const prostheticAxisTipLocal = [
    postTopLocal[0] + prostheticAxisLocal[0] * axisExtendMm,
    postTopLocal[1] + prostheticAxisLocal[1] * axisExtendMm,
    postTopLocal[2] + prostheticAxisLocal[2] * axisExtendMm,
  ];

  // Crown seats onto the abutment emergence margin when abutment is ON, or 1.4mm above platform when OFF.
  const crownAxisLocal = att.abutmentEnabled ? prostheticAxisLocal : [0, 0, -1];
  const crownBaseLocal = att.abutmentEnabled
    ? [
        cuffTopLocal[0] + prostheticAxisLocal[0] * 0.35,
        cuffTopLocal[1] + prostheticAxisLocal[1] * 0.35,
        cuffTopLocal[2] + prostheticAxisLocal[2] * 0.35,
      ]
    : [0, 0, platformZ - 1.4];
  const crownTopLocal = [
    crownBaseLocal[0] + crownAxisLocal[0] * att.crownHeightMm,
    crownBaseLocal[1] + crownAxisLocal[1] * att.crownHeightMm,
    crownBaseLocal[2] + crownAxisLocal[2] * att.crownHeightMm,
  ];

  // Surgical guide sleeve floats strictly parallel to fixture drill axis (-Z) by sleeveOffsetMm above platform.
  const sleeveBottomLocal = [0, 0, platformZ - att.sleeveOffsetMm];
  const sleeveTopLocal = [0, 0, platformZ - att.sleeveOffsetMm - att.sleeveHeightMm];

  return {
    spec,
    attachments: att,
    platformZ,
    cuffBaseLocal,
    cuffTopLocal,
    postTopLocal,
    prostheticAxisLocal,
    prostheticAxisTipLocal,
    crownBaseLocal,
    crownTopLocal,
    crownAxisLocal,
    sleeveBottomLocal,
    sleeveTopLocal,
    sleeveInnerRadius: att.sleeveInnerDiameterMm / 2,
    sleeveOuterRadius: att.sleeveOuterDiameterMm / 2,
  };
};

export const buildImplantAttachmentMeshKeys = (implant = {}) => {
  const spec = resolveImplantSpec(implant, { fallbackGeometryType: DEFAULT_IMPLANT_GEOMETRY_TYPE });
  const att = resolveImplantAttachments(implant, spec);
  const base = `${spec.geometryType}|${spec.diameter.toFixed(2)}|${spec.length.toFixed(2)}`;
  return {
    abutmentKey: att.abutmentEnabled
      ? `${base}|ab|${att.abutmentAngleDeg}|${att.abutmentHeightMm}|${att.abutmentCuffMm}|${att.abutmentRotationDeg}`
      : null,
    crownKey: att.crownEnabled
      ? `${base}|cr|${att.crownType}|${att.crownHeightMm}|${att.crownWidthMm}|${att.abutmentEnabled ? `${att.abutmentAngleDeg}|${att.abutmentCuffMm}|${att.abutmentRotationDeg}` : 'direct'}`
      : null,
    sleeveKey: att.sleeveEnabled
      ? `${base}|sl|${att.sleeveOffsetMm}|${att.sleeveHeightMm}|${att.sleeveInnerDiameterMm}|${att.sleeveOuterDiameterMm}`
      : null,
  };
};

const EPSILON = 1e-6;
const TWO_PI = Math.PI * 2;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export const normalizeImplantGeometryType = (rawType, fallback = 'cylindrical') => {
  const key = String(rawType || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (key === 'tapered' || key === 'conical') return 'tapered';
  if (key === 'tissue_level' || key === 'tissuelevel' || key === 'tulip') return 'tissue_level';
  if (key === 'cylindrical' || key === 'parallel' || key === 'straight') return 'cylindrical';
  return fallback;
};

export const getImplantGeometryMeta = (geometryType) => {
  const id = normalizeImplantGeometryType(geometryType, DEFAULT_IMPLANT_GEOMETRY_TYPE);
  return IMPLANT_GEOMETRY_TYPES.find((item) => item.id === id) || IMPLANT_GEOMETRY_TYPES[0];
};

/**
 * Single authoritative dimensional specification (mm) shared by 3D VTK mesh generation,
 * MPR slice projection/overlay, clinical clearance math, and binary STL export.
 */
export const resolveImplantSpec = (implant = {}, options = {}) => {
  const fallbackType = options.fallbackGeometryType || 'cylindrical';
  const geometryType = normalizeImplantGeometryType(implant?.geometryType, fallbackType);

  const rawDiameter = Number(implant?.diameter);
  const diameter = Number.isFinite(rawDiameter)
    ? clamp(rawDiameter, 1.5, 10.0)
    : 4.1;

  const rawLength = Number(implant?.length);
  const length = Number.isFinite(rawLength)
    ? clamp(rawLength, 4.0, 24.0)
    : 10.0;

  const rawSafety = Number.isFinite(Number(implant?.safetyMarginMm))
    ? Number(implant.safetyMarginMm)
    : (Number.isFinite(Number(implant?.safetyMargin)) ? Number(implant.safetyMargin) : DEFAULT_IMPLANT_SAFETY_MARGIN_MM);
  const safetyMarginMm = clamp(rawSafety, 0, 5.0);

  const defaultThreadPitch = diameter <= 3.3 ? 0.7 : 0.8;
  const rawPitch = Number(implant?.threadPitch);
  const threadPitch = Number.isFinite(rawPitch) && rawPitch > 0
    ? clamp(rawPitch, 0.4, 1.5)
    : defaultThreadPitch;

  const defaultCollarHeight = geometryType === 'tissue_level'
    ? clamp(length * 0.22, 1.6, 2.8)
    : clamp(length * 0.12, 0.8, 1.4);
  const rawCollar = Number(implant?.collarHeight);
  const maxCollar = Math.max(0.6, length * 0.36);
  const collarHeight = Number.isFinite(rawCollar) && rawCollar > 0
    ? clamp(rawCollar, 0.5, maxCollar)
    : Number(defaultCollarHeight.toFixed(2));

  const bodyRadius = diameter / 2;
  const platformDiameter = geometryType === 'tissue_level'
    ? Number(Math.min(diameter * 1.24, diameter + 1.15).toFixed(3))
    : diameter;
  const platformRadius = platformDiameter / 2;

  const threadDepth = Number(Math.min(bodyRadius * 0.16, threadPitch * 0.38).toFixed(3));
  const coreRadius = Math.max(bodyRadius - threadDepth, bodyRadius * 0.72);
  const apexCoreRadius = geometryType === 'tapered'
    ? Math.max(coreRadius * 0.56, 0.55)
    : coreRadius * 0.96;

  // Rounded apical dome height scales cleanly with apical radius.
  const apexDomeHeight = Number(
    clamp(
      (geometryType === 'tapered' ? apexCoreRadius * 0.78 : bodyRadius * 0.62),
      0.5,
      Math.max(0.6, (length - collarHeight) * 0.24),
    ).toFixed(3),
  );

  const threadStartZ = collarHeight;
  const threadEndZ = Math.max(threadStartZ + threadPitch * 0.5, length - apexDomeHeight);
  const maxOuterRadius = Math.max(bodyRadius, platformRadius);

  const connectionRadius = Number(clamp(bodyRadius * 0.54, 0.55, platformRadius * 0.68).toFixed(3));
  const connectionDepth = Number(
    clamp(
      geometryType === 'tissue_level' ? collarHeight * 0.78 : collarHeight * 0.95,
      0.7,
      Math.min(2.2, length * 0.26),
    ).toFixed(3),
  );

  return {
    geometryType,
    diameter,
    length,
    threadPitch,
    collarHeight,
    safetyMarginMm,
    bodyRadius,
    platformDiameter,
    platformRadius,
    maxOuterRadius,
    threadDepth,
    coreRadius,
    apexCoreRadius,
    apexDomeHeight,
    threadStartZ,
    threadEndZ,
    connectionRadius,
    connectionDepth,
    fluteCount: geometryType === 'tapered' ? 3 : 0,
  };
};

/**
 * Evaluates the smooth outer envelope radius (mm) at axial distance `zFromCollar` in [0, length]
 * (0 = coronal platform top, length = rounded apex tip).
 * Shared by both 3D mesh generation and MPR slice projection.
 */
export const evaluateImplantProfileRadiusMm = (zFromCollar, spec) => {
  const z = clamp(Number(zFromCollar) || 0, 0, spec.length);
  const bevel = Math.min(0.18, spec.collarHeight * 0.22);

  // Top coronal bevel
  if (z <= bevel && bevel > EPSILON) {
    const u = z / bevel;
    return spec.platformRadius - bevel * 0.55 * (1 - u);
  }

  // Collar zone
  if (z <= spec.collarHeight) {
    const u = (z - bevel) / Math.max(spec.collarHeight - bevel, EPSILON);
    if (spec.geometryType === 'tissue_level') {
      // Smooth tulip-shaped flare sweeping inward from wide top platform to threaded neck
      const tulipEase = Math.pow(Math.sin(u * Math.PI * 0.5), 1.35);
      return spec.platformRadius + (spec.bodyRadius - spec.platformRadius) * tulipEase;
    }
    // Straight collar transitioning smoothly into body
    return spec.bodyRadius;
  }

  // Rounded apical dome
  if (z >= spec.threadEndZ) {
    const u = clamp((z - spec.threadEndZ) / Math.max(spec.length - spec.threadEndZ, EPSILON), 0, 1);
    const domeBaseRadius = spec.geometryType === 'tapered'
      ? spec.apexCoreRadius + spec.threadDepth * 0.25
      : spec.bodyRadius * 0.96;
    return domeBaseRadius * Math.sqrt(Math.max(0, 1 - u * u));
  }

  // Threaded body envelope
  const bodySpan = Math.max(spec.threadEndZ - spec.threadStartZ, EPSILON);
  const bodyU = clamp((z - spec.threadStartZ) / bodySpan, 0, 1);
  if (spec.geometryType === 'tapered') {
    const apicalOuter = spec.apexCoreRadius + spec.threadDepth * 0.55;
    return spec.bodyRadius + (apicalOuter - spec.bodyRadius) * bodyU;
  }
  return spec.bodyRadius;
};

const evaluateThreadCrestFactor = (phase) => {
  // Asymmetric dental V-thread with narrow flat crest (0.14) and smooth root valley
  const p = ((phase % 1) + 1) % 1;
  if (p < 0.14) return 1.0;
  if (p < 0.48) {
    const t = (p - 0.14) / 0.34;
    return 1.0 - t;
  }
  if (p < 0.66) return 0.0;
  const t = (p - 0.66) / 0.34;
  return t;
};

const evaluateSurfaceRadiusAt = (z, theta, spec) => {
  const bevel = Math.min(0.18, spec.collarHeight * 0.22);

  if (z <= spec.collarHeight) {
    return evaluateImplantProfileRadiusMm(z, spec);
  }

  if (z >= spec.threadEndZ) {
    return evaluateImplantProfileRadiusMm(z, spec);
  }

  const bodySpan = Math.max(spec.threadEndZ - spec.threadStartZ, EPSILON);
  const bodyU = clamp((z - spec.threadStartZ) / bodySpan, 0, 1);

  const coreR = spec.geometryType === 'tapered'
    ? spec.coreRadius + (spec.apexCoreRadius - spec.coreRadius) * bodyU
    : spec.coreRadius;

  // Smooth fade-in at coronal thread start and fade-out into rounded apex
  const leadIn = clamp((z - spec.threadStartZ) / (spec.threadPitch * 0.55), 0, 1);
  const leadOut = clamp((spec.threadEndZ - z) / (spec.threadPitch * 0.65), 0, 1);
  const threadEnv = leadIn * leadOut;

  // Right-handed helical thread
  const helixPhase = (z - spec.threadStartZ) / spec.threadPitch - theta / TWO_PI;
  const threadBump = evaluateThreadCrestFactor(helixPhase) * spec.threadDepth * threadEnv;

  let radius = coreR + threadBump;

  // Apical self-tapping flutes for Tapered implants (3 channels on apical 38% of body)
  if (spec.fluteCount > 0 && bodyU > 0.60) {
    const fluteAxial = clamp((bodyU - 0.60) / 0.12, 0, 1) * clamp((1.0 - bodyU) / 0.08, 0.25, 1);
    const twistAngle = theta + (bodyU - 0.60) * 0.85;
    const sector = ((((twistAngle / TWO_PI) * spec.fluteCount) % 1) + 1) % 1;
    const distFromCenter = Math.abs(sector - 0.5);
    const fluteHalfWidth = 0.17;
    if (distFromCenter < fluteHalfWidth) {
      const fluteShape = Math.cos((distFromCenter / fluteHalfWidth) * (Math.PI * 0.5));
      const cutDepth = spec.threadDepth * 1.35 * fluteAxial * fluteShape * fluteShape;
      radius = Math.max(coreR * 0.72, radius - cutDepth);
    }
  }

  return Math.max(0.15, radius);
};

const normalizeVec3 = (v, fallback = [0, 0, -1]) => {
  const x = Number(v?.[0]);
  const y = Number(v?.[1]);
  const z = Number(v?.[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return [...fallback];
  const len = Math.hypot(x, y, z);
  if (len <= EPSILON) return [...fallback];
  return [x / len, y / len, z / len];
};

const crossVec3 = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

const buildOrthonormalBasis = (axis, yawDeg = 0) => {
  const w = normalizeVec3(axis, [0, 0, -1]);
  const ref = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u0 = normalizeVec3(crossVec3(ref, w), [1, 0, 0]);
  const v0 = normalizeVec3(crossVec3(w, u0), [0, 1, 0]);
  const yawRad = (Number(yawDeg) || 0) * (Math.PI / 180);
  if (Math.abs(yawRad) <= EPSILON) {
    return { u: u0, v: v0, w };
  }
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);
  const u = [
    u0[0] * cosY + v0[0] * sinY,
    u0[1] * cosY + v0[1] * sinY,
    u0[2] * cosY + v0[2] * sinY,
  ];
  const v = [
    -u0[0] * sinY + v0[0] * cosY,
    -u0[1] * sinY + v0[1] * cosY,
    -u0[2] * sinY + v0[2] * cosY,
  ];
  return { u, v, w };
};

/**
 * Generates a closed, watertight, manifold triangle mesh in local or world mm coordinates
 * for any of the 3 dental implant fixture categories (`tapered`, `cylindrical`, `tissue_level`).
 */
export const buildImplantMeshData = (implant = {}, options = {}) => {
  const spec = resolveImplantSpec(implant, { fallbackGeometryType: DEFAULT_IMPLANT_GEOMETRY_TYPE });
  const nTheta = clamp(Math.floor(Number(options.radialSegments) || 32), 16, 72);

  // Build ordered axial rings from internal connection recess -> top platform -> collar -> helical threads -> apex dome.
  // Each ring entry is either { z, radiusOverride } (axisymmetric) or { z } (evaluated per-theta).
  const bevel = Math.min(0.18, spec.collarHeight * 0.22);
  const rings = [];

  // 1. Internal connection recess (coronal top opening)
  rings.push({ z: spec.connectionDepth, radiusOverride: spec.connectionRadius * 0.82 });
  rings.push({ z: 0.0, radiusOverride: spec.connectionRadius });

  // 2. Top coronal platform & outer bevel
  rings.push({ z: 0.0, radiusOverride: Math.max(spec.connectionRadius + 0.1, spec.platformRadius - bevel * 0.55) });
  rings.push({ z: bevel, radiusOverride: spec.platformRadius });

  // 3. Collar (6 steps for flared tulip collar, 2 steps for straight collar)
  const collarSteps = spec.geometryType === 'tissue_level' ? 6 : 2;
  for (let i = 1; i <= collarSteps; i += 1) {
    const z = bevel + ((spec.collarHeight - bevel) * i) / collarSteps;
    rings.push({ z, radiusOverride: null });
  }

  // 4. Helical threaded body (~5 axial rings per thread pitch for crisp thread crests)
  const bodySpan = Math.max(spec.threadEndZ - spec.threadStartZ, EPSILON);
  const threadTurns = bodySpan / spec.threadPitch;
  const bodyRings = clamp(Math.round(threadTurns * 5), 24, 84);
  for (let i = 1; i <= bodyRings; i += 1) {
    const z = spec.threadStartZ + (bodySpan * i) / bodyRings;
    rings.push({ z, radiusOverride: null });
  }

  // 5. Rounded hemispherical apex (excluding final pole vertex)
  const apexSteps = 5;
  for (let i = 1; i < apexSteps; i += 1) {
    const frac = i / apexSteps;
    // Cosine spacing gives smoother curvature near the pole
    const z = spec.threadEndZ + (spec.length - spec.threadEndZ) * Math.sin(frac * Math.PI * 0.5);
    rings.push({ z, radiusOverride: null });
  }

  const numRings = rings.length;
  const totalVertices = 2 + numRings * nTheta; // index 0 = recess floor center, last = apex pole
  const points = new Float32Array(totalVertices * 3);

  const useLocalSpace = Boolean(options.localSpace);
  const center = useLocalSpace
    ? [0, 0, 0]
    : (Array.isArray(options.center) && options.center.length >= 3
      ? [Number(options.center[0]) || 0, Number(options.center[1]) || 0, Number(options.center[2]) || 0]
      : [0, 0, 0]);
  const { u, v, w } = useLocalSpace
    ? { u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1] }
    : buildOrthonormalBasis(options.axis || [0, 0, -1], options.yawDeg ?? implant?.yawDeg ?? 0);
  const halfLen = spec.length / 2;

  const writeVertex = (idx, lx, ly, zFromCollar) => {
    const lz = zFromCollar - halfLen;
    const base = idx * 3;
    points[base] = center[0] + u[0] * lx + v[0] * ly + w[0] * lz;
    points[base + 1] = center[1] + u[1] * lx + v[1] * ly + w[1] * lz;
    points[base + 2] = center[2] + u[2] * lx + v[2] * ly + w[2] * lz;
  };

  // Vertex 0: center of internal connection recess floor
  writeVertex(0, 0, 0, spec.connectionDepth);

  // Ring vertices
  for (let r = 0; r < numRings; r += 1) {
    const ring = rings[r];
    const rowStart = 1 + r * nTheta;
    for (let t = 0; t < nTheta; t += 1) {
      const theta = (t / nTheta) * TWO_PI;
      const rad = ring.radiusOverride !== null
        ? ring.radiusOverride
        : evaluateSurfaceRadiusAt(ring.z, theta, spec);
      writeVertex(rowStart + t, rad * Math.cos(theta), rad * Math.sin(theta), ring.z);
    }
  }

  // Last vertex: apex pole
  const apexPoleIdx = totalVertices - 1;
  writeVertex(apexPoleIdx, 0, 0, spec.length);

  // Build outward-facing triangles in VTK cell array format [3, i0, i1, i2, ...]
  const triangleCount = nTheta + (numRings - 1) * nTheta * 2 + nTheta;
  const polys = new Uint32Array(triangleCount * 4);
  let ptr = 0;

  const pushTri = (a, b, c) => {
    polys[ptr] = 3;
    polys[ptr + 1] = a;
    polys[ptr + 2] = b;
    polys[ptr + 3] = c;
    ptr += 4;
  };

  // Top recess center fan (outward normal points toward -w / coronal opening)
  for (let t = 0; t < nTheta; t += 1) {
    const tNext = (t + 1) % nTheta;
    pushTri(0, 1 + tNext, 1 + t);
  }

  // Cylindrical/helical body quads
  for (let r = 0; r < numRings - 1; r += 1) {
    const rowA = 1 + r * nTheta;
    const rowB = 1 + (r + 1) * nTheta;
    for (let t = 0; t < nTheta; t += 1) {
      const tNext = (t + 1) % nTheta;
      const a0 = rowA + t;
      const a1 = rowA + tNext;
      const b0 = rowB + t;
      const b1 = rowB + tNext;
      pushTri(a0, a1, b1);
      pushTri(a0, b1, b0);
    }
  }

  // Apex pole fan (outward normal points toward +w / apical tip)
  const lastRow = 1 + (numRings - 1) * nTheta;
  for (let t = 0; t < nTheta; t += 1) {
    const tNext = (t + 1) % nTheta;
    pushTri(lastRow + t, lastRow + tNext, apexPoleIdx);
  }

  // Compute bounding box
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i];
    const y = points[i + 1];
    const z = points[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  return {
    points,
    polys,
    vertexCount: totalVertices,
    triangleCount,
    bounds: [minX, maxX, minY, maxY, minZ, maxZ],
    spec,
  };
};

/**
 * Builds a ready-to-render VTK.js PolyData for a placed dental implant in world mm coordinates.
 */
export const buildImplantVtkPolyData = (implant = {}, options = {}) => {
  const mesh = buildImplantMeshData(implant, options);
  const polyData = vtkPolyData.newInstance();
  const vtkPts = vtkPoints.newInstance();
  vtkPts.setData(mesh.points, 3);
  polyData.setPoints(vtkPts);
  const vtkPolys = vtkCellArray.newInstance({ values: mesh.polys });
  polyData.setPolys(vtkPolys);
  return polyData;
};

/**
 * Stable geometry signature that excludes world pose (position, pitch, roll, yaw).
 * Actors with an unchanged key can update via setUserMatrix without rebuilding PolyData.
 */
export const buildImplantMeshKey = (implant = {}) => {
  const spec = resolveImplantSpec(implant, { fallbackGeometryType: DEFAULT_IMPLANT_GEOMETRY_TYPE });
  return `${spec.geometryType}|${spec.diameter.toFixed(2)}|${spec.length.toFixed(2)}|${spec.threadPitch.toFixed(3)}|${spec.collarHeight.toFixed(3)}`;
};

/**
 * Column-major 4x4 VTK Prop3D userMatrix transforming a localSpace implant mesh
 * (center [0,0,0], axis [0,0,1]) into world mm space with optional real-time scale preview.
 */
export const buildImplantActorUserMatrix = ({
  center = [0, 0, 0],
  axis = [0, 0, -1],
  yawDeg = 0,
  scaleRadial = 1,
  scaleAxial = 1,
} = {}) => {
  const { u, v, w } = buildOrthonormalBasis(axis, yawDeg);
  const sr = Number.isFinite(Number(scaleRadial)) && Number(scaleRadial) > 0 ? Number(scaleRadial) : 1;
  const sa = Number.isFinite(Number(scaleAxial)) && Number(scaleAxial) > 0 ? Number(scaleAxial) : 1;
  const cx = Number(center?.[0]) || 0;
  const cy = Number(center?.[1]) || 0;
  const cz = Number(center?.[2]) || 0;
  return new Float64Array([
    u[0] * sr, u[1] * sr, u[2] * sr, 0,
    v[0] * sr, v[1] * sr, v[2] * sr, 0,
    w[0] * sa, w[1] * sa, w[2] * sa, 0,
    cx, cy, cz, 1,
  ]);
};

/**
 * Column-major 4x4 VTK Prop3D userMatrix transforming a unit Y-aligned cylinder
 * (radius=1, height=1, center=[0,0,0]) into a world mm implant safety zone cage.
 */
export const buildImplantSafetyUserMatrix = ({
  safetyCenter = [0, 0, 0],
  axis = [0, 0, -1],
  yawDeg = 0,
  safetyRadius = 3.5,
  safetyLength = 11.5,
} = {}) => {
  const { u, v, w } = buildOrthonormalBasis(axis, yawDeg);
  const r = Number.isFinite(Number(safetyRadius)) && Number(safetyRadius) > 0 ? Number(safetyRadius) : 3.5;
  const h = Number.isFinite(Number(safetyLength)) && Number(safetyLength) > 0 ? Number(safetyLength) : 11.5;
  const cx = Number(safetyCenter?.[0]) || 0;
  const cy = Number(safetyCenter?.[1]) || 0;
  const cz = Number(safetyCenter?.[2]) || 0;
  // vtkCylinderSource default cylinder axis is local +Y, mapped onto world implant axis w.
  return new Float64Array([
    u[0] * r, u[1] * r, u[2] * r, 0,
    w[0] * h, w[1] * h, w[2] * h, 0,
    v[0] * r, v[1] * r, v[2] * r, 0,
    cx, cy, cz, 1,
  ]);
};

const packPolyDataFromIndexed = (pointsArray, polysArray) => {
  const polyData = vtkPolyData.newInstance();
  const vtkPts = vtkPoints.newInstance();
  vtkPts.setData(pointsArray, 3);
  polyData.setPoints(vtkPts);
  const vtkPolys = vtkCellArray.newInstance({ values: polysArray });
  polyData.setPolys(vtkPolys);
  return polyData;
};

/**
 * Helper to append a lofted ring tube (with optional end caps) into mutable point/tri arrays.
 * Each ring is an array of [x, y, z] points of length nTheta.
 */
const appendLoftedRings = (ptsOut, trisOut, rings, { capStart = null, capEnd = null } = {}) => {
  if (!rings.length) return;
  const nTheta = rings[0].length;
  const baseIdx = ptsOut.length / 3;

  for (let r = 0; r < rings.length; r += 1) {
    const ring = rings[r];
    for (let t = 0; t < nTheta; t += 1) {
      ptsOut.push(ring[t][0], ring[t][1], ring[t][2]);
    }
  }

  for (let r = 0; r < rings.length - 1; r += 1) {
    const rowA = baseIdx + r * nTheta;
    const rowB = baseIdx + (r + 1) * nTheta;
    for (let t = 0; t < nTheta; t += 1) {
      const tNext = (t + 1) % nTheta;
      trisOut.push(3, rowA + t, rowA + tNext, rowB + tNext);
      trisOut.push(3, rowA + t, rowB + tNext, rowB + t);
    }
  }

  if (capStart) {
    const capIdx = ptsOut.length / 3;
    ptsOut.push(capStart[0], capStart[1], capStart[2]);
    for (let t = 0; t < nTheta; t += 1) {
      const tNext = (t + 1) % nTheta;
      trisOut.push(3, capIdx, baseIdx + tNext, baseIdx + t);
    }
  }

  if (capEnd) {
    const capIdx = ptsOut.length / 3;
    ptsOut.push(capEnd[0], capEnd[1], capEnd[2]);
    const lastRow = baseIdx + (rings.length - 1) * nTheta;
    for (let t = 0; t < nTheta; t += 1) {
      const tNext = (t + 1) % nTheta;
      trisOut.push(3, lastRow + t, lastRow + tNext, capIdx);
    }
  }
};

/**
 * Builds localSpace Abutment VTK PolyData (gingival cuff + straight/15/30 deg post + prosthetic axis pin when angled).
 */
export const buildAbutmentVtkPolyData = (implant = {}, options = {}) => {
  const frame = computeAttachmentLocalFrames(implant);
  const { spec, attachments, cuffBaseLocal, cuffTopLocal, postTopLocal, prostheticAxisLocal, prostheticAxisTipLocal } = frame;
  const nTheta = clamp(Math.floor(Number(options.radialSegments) || 28), 16, 48);

  const pts = [];
  const tris = [];

  // 1. Transmucosal gingival cuff emerging from fixture platform (-Z is coronal)
  const rPlatform = spec.platformRadius * 0.88;
  const rCuffMid = spec.platformRadius * 1.04;
  const rCuffTop = spec.platformRadius * 1.08;
  const cuffRings = [];
  const cuffSteps = 5;
  for (let i = 0; i <= cuffSteps; i += 1) {
    const f = i / cuffSteps;
    const z = cuffBaseLocal[2] + (cuffTopLocal[2] - cuffBaseLocal[2]) * f;
    const rad = rPlatform + (rCuffMid - rPlatform) * Math.sin(f * Math.PI * 0.5) + (rCuffTop - rCuffMid) * f * f;
    const ring = [];
    for (let t = 0; t < nTheta; t += 1) {
      const a = (t / nTheta) * TWO_PI;
      ring.push([rad * Math.cos(a), rad * Math.sin(a), z]);
    }
    cuffRings.push(ring);
  }
  appendLoftedRings(pts, tris, cuffRings, {
    capStart: cuffBaseLocal,
    capEnd: cuffTopLocal,
  });

  // 2. Prosthetic abutment post tilted by abutmentAngleDeg along prostheticAxisLocal
  const { u: pu, v: pv, w: pw } = buildOrthonormalBasis(prostheticAxisLocal, 0);
  const rPostBase = spec.platformRadius * 0.90;
  const rPostTop = Math.max(0.85, spec.platformRadius * 0.62);
  const postRings = [];
  const postSteps = 6;
  for (let i = 0; i <= postSteps; i += 1) {
    const f = i / postSteps;
    const dist = f * attachments.abutmentHeightMm;
    const chamfer = f > 0.92 ? (1 - (f - 0.92) / 0.08 * 0.14) : 1;
    const rad = (rPostBase + (rPostTop - rPostBase) * f) * chamfer;
    const cx = cuffTopLocal[0] + pw[0] * dist;
    const cy = cuffTopLocal[1] + pw[1] * dist;
    const cz = cuffTopLocal[2] + pw[2] * dist;
    const ring = [];
    for (let t = 0; t < nTheta; t += 1) {
      const a = (t / nTheta) * TWO_PI;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ring.push([
        cx + (pu[0] * ca + pv[0] * sa) * rad,
        cy + (pu[1] * ca + pv[1] * sa) * rad,
        cz + (pu[2] * ca + pv[2] * sa) * rad,
      ]);
    }
    postRings.push(ring);
  }
  appendLoftedRings(pts, tris, postRings, {
    capStart: cuffTopLocal,
    capEnd: postTopLocal,
  });

  // 3. Prosthetic screw-channel axis rod when angled (15° / 30°) so trajectory is unmistakably clear in 3D
  if (attachments.abutmentAngleDeg > 0) {
    const rodR = 0.28;
    const rodRings = [postTopLocal, prostheticAxisTipLocal].map((centerPt) => {
      const ring = [];
      for (let t = 0; t < 12; t += 1) {
        const a = (t / 12) * TWO_PI;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        ring.push([
          centerPt[0] + (pu[0] * ca + pv[0] * sa) * rodR,
          centerPt[1] + (pu[1] * ca + pv[1] * sa) * rodR,
          centerPt[2] + (pu[2] * ca + pv[2] * sa) * rodR,
        ]);
      }
      return ring;
    });
    appendLoftedRings(pts, tris, rodRings, { capEnd: prostheticAxisTipLocal });
  }

  return packPolyDataFromIndexed(new Float32Array(pts), new Uint32Array(tris));
};

/**
 * Builds localSpace anatomically-shaped Virtual Crown VTK PolyData (incisor/canine/premolar/molar)
 * seated directly above the abutment / fixture platform.
 */
export const buildVirtualCrownVtkPolyData = (implant = {}, options = {}) => {
  const frame = computeAttachmentLocalFrames(implant);
  const { spec, attachments, crownBaseLocal, crownAxisLocal } = frame;
  const nTheta = clamp(Math.floor(Number(options.radialSegments) || 32), 20, 48);
  const { u: cu, v: cv, w: cw } = buildOrthonormalBasis(crownAxisLocal, 0);

  const halfW = attachments.crownWidthMm * 0.5;
  const halfD = attachments.crownDepthMm * 0.5;
  const height = attachments.crownHeightMm;
  const neckR = Math.min(halfW * 0.62, spec.platformRadius * 1.12);
  const crownType = attachments.crownType;

  const rings = [];
  const axialSteps = 12;
  for (let i = 0; i <= axialSteps; i += 1) {
    const f = i / axialSteps; // 0 = cervical margin, 1 = occlusal / incisal surface
    // Bulge smoothly from cervical margin to height-of-contour (~0.55) then converge slightly toward occlusal table
    const bulge = f < 0.55
      ? Math.sin((f / 0.55) * Math.PI * 0.5)
      : 1.0 - 0.14 * Math.pow((f - 0.55) / 0.45, 1.5);
    const ring = [];
    for (let t = 0; t < nTheta; t += 1) {
      const a = (t / nTheta) * TWO_PI;
      const ca = Math.cos(a);
      const sa = Math.sin(a);

      let rx = neckR + (halfW - neckR) * bulge;
      let ry = neckR + (halfD - neckR) * bulge;
      let localH = f * height;

      if (crownType === 'incisor') {
        // Taper labio-lingually into a crisp incisal wedge toward f -> 1
        ry *= (1.0 - 0.58 * Math.pow(f, 1.6));
        // Slight rounded rectangle contour
        const sq = 1.0 + 0.06 * Math.cos(4 * a);
        rx *= sq;
        if (f > 0.85) {
          localH += (f - 0.85) * 0.8 * Math.abs(ca);
        }
      } else if (crownType === 'canine') {
        // Pointed single central cusp tapering toward the tip
        const tipTaper = f > 0.65 ? 1.0 - 0.45 * ((f - 0.65) / 0.35) : 1.0;
        rx *= tipTaper;
        ry *= tipTaper * (1.0 - 0.25 * Math.pow(f, 2));
        if (f > 0.72) {
          localH += ((f - 0.72) / 0.28) * 1.1 * (1.0 - 0.5 * Math.abs(ca));
        }
      } else if (crownType === 'premolar') {
        // Two buccal/lingual cusps with central mesio-distal developmental groove
        const oval = 1.0 + 0.05 * Math.cos(4 * a);
        rx *= oval;
        ry *= oval;
        if (f > 0.75) {
          const occlusalWeight = (f - 0.75) / 0.25;
          localH += occlusalWeight * (0.75 * Math.abs(sa) - 0.35 * (1 - Math.abs(sa)));
        }
      } else {
        // Molar: rounded-square broad occlusal table with 4 corner cusps + central fossa
        const sq = 1.0 + 0.09 * Math.cos(4 * a);
        rx *= sq;
        ry *= sq;
        if (f > 0.75) {
          const occlusalWeight = (f - 0.75) / 0.25;
          const fourCusp = Math.abs(Math.sin(2 * a));
          localH += occlusalWeight * (0.85 * fourCusp - 0.35);
        }
      }

      const lx = rx * ca;
      const ly = ry * sa;
      ring.push([
        crownBaseLocal[0] + cu[0] * lx + cv[0] * ly + cw[0] * localH,
        crownBaseLocal[1] + cu[1] * lx + cv[1] * ly + cw[1] * localH,
        crownBaseLocal[2] + cu[2] * lx + cv[2] * ly + cw[2] * localH,
      ]);
    }
    rings.push(ring);
  }

  // Occlusal fossa / incisal cap center slightly recessed on molars/premolars, peaked on canines
  const topCapOffset = crownType === 'canine'
    ? height + 0.9
    : (crownType === 'incisor' ? height : height - 0.55);
  const topCap = [
    crownBaseLocal[0] + cw[0] * topCapOffset,
    crownBaseLocal[1] + cw[1] * topCapOffset,
    crownBaseLocal[2] + cw[2] * topCapOffset,
  ];

  const pts = [];
  const tris = [];
  appendLoftedRings(pts, tris, rings, { capStart: crownBaseLocal, capEnd: topCap });
  return packPolyDataFromIndexed(new Float32Array(pts), new Uint32Array(tris));
};

/**
 * Builds localSpace watertight hollow cylindrical Surgical Guide Sleeve VTK PolyData
 * floating `sleeveOffsetMm` above the fixture platform along the drill axis (-Z).
 */
export const buildSurgicalSleeveVtkPolyData = (implant = {}, options = {}) => {
  const frame = computeAttachmentLocalFrames(implant);
  const { sleeveBottomLocal, sleeveTopLocal, sleeveInnerRadius, sleeveOuterRadius } = frame;
  const nTheta = clamp(Math.floor(Number(options.radialSegments) || 32), 18, 64);
  const zBot = sleeveBottomLocal[2];
  const zTop = sleeveTopLocal[2];
  const rOut = sleeveOuterRadius;
  const rIn = sleeveInnerRadius;

  // 4 rings of nTheta vertices: 0=outerBottom, 1=outerTop, 2=innerTop, 3=innerBottom
  const points = new Float32Array(4 * nTheta * 3);
  const writePt = (idx, x, y, z) => {
    points[idx * 3] = x;
    points[idx * 3 + 1] = y;
    points[idx * 3 + 2] = z;
  };

  for (let t = 0; t < nTheta; t += 1) {
    const a = (t / nTheta) * TWO_PI;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    writePt(t, rOut * ca, rOut * sa, zBot);
    writePt(nTheta + t, rOut * ca, rOut * sa, zTop);
    writePt(2 * nTheta + t, rIn * ca, rIn * sa, zTop);
    writePt(3 * nTheta + t, rIn * ca, rIn * sa, zBot);
  }

  // 4 quad strips (outer wall, top rim, inner bore, bottom rim) = 8 triangles per radial slice
  const polys = new Uint32Array(nTheta * 8 * 4);
  let ptr = 0;
  const pushTri = (a, b, c) => {
    polys[ptr] = 3;
    polys[ptr + 1] = a;
    polys[ptr + 2] = b;
    polys[ptr + 3] = c;
    ptr += 4;
  };
  const pushQuad = (a0, a1, b1, b0) => {
    pushTri(a0, a1, b1);
    pushTri(a0, b1, b0);
  };

  for (let t = 0; t < nTheta; t += 1) {
    const tn = (t + 1) % nTheta;
    const ob0 = t;
    const ob1 = tn;
    const ot0 = nTheta + t;
    const ot1 = nTheta + tn;
    const it0 = 2 * nTheta + t;
    const it1 = 2 * nTheta + tn;
    const ib0 = 3 * nTheta + t;
    const ib1 = 3 * nTheta + tn;

    // Outer wall (normal outward)
    pushQuad(ob0, ob1, ot1, ot0);
    // Top annular flange (normal coronal -Z)
    pushQuad(ot0, ot1, it1, it0);
    // Inner drill bore wall (normal inward toward axis)
    pushQuad(it0, it1, ib1, ib0);
    // Bottom annular flange (normal apical +Z)
    pushQuad(ib0, ib1, ob1, ob0);
  }

  return packPolyDataFromIndexed(points, polys);
};

/**
 * Serializes a parametric dental implant mesh into a standard Binary STL Uint8Array (mm units).
 */
export const exportImplantToStlBinary = (implant = {}, options = {}) => {
  const mesh = buildImplantMeshData(implant, {
    radialSegments: options.radialSegments || 48,
    center: options.center || [0, 0, 0],
    axis: options.axis || [0, 0, -1],
  });
  const { points, polys, triangleCount, spec } = mesh;
  const buffer = new ArrayBuffer(84 + triangleCount * 50);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const headerText = `Serene-XCore Implant ${spec.geometryType} D${spec.diameter}xL${spec.length}mm`;
  for (let i = 0; i < Math.min(headerText.length, 80); i += 1) {
    bytes[i] = headerText.charCodeAt(i);
  }
  view.setUint32(80, triangleCount, true);

  let offset = 84;
  for (let tri = 0; tri < triangleCount; tri += 1) {
    const base = tri * 4;
    const i0 = polys[base + 1] * 3;
    const i1 = polys[base + 2] * 3;
    const i2 = polys[base + 3] * 3;

    const ax = points[i0];
    const ay = points[i0 + 1];
    const az = points[i0 + 2];
    const bx = points[i1];
    const by = points[i1 + 1];
    const bz = points[i1 + 2];
    const cx = points[i2];
    const cy = points[i2 + 1];
    const cz = points[i2 + 2];

    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;

    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > EPSILON) {
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
    } else {
      nx = 0;
      ny = 0;
      nz = 0;
    }

    view.setFloat32(offset, nx, true);
    view.setFloat32(offset + 4, ny, true);
    view.setFloat32(offset + 8, nz, true);
    view.setFloat32(offset + 12, ax, true);
    view.setFloat32(offset + 16, ay, true);
    view.setFloat32(offset + 20, az, true);
    view.setFloat32(offset + 24, bx, true);
    view.setFloat32(offset + 28, by, true);
    view.setFloat32(offset + 32, bz, true);
    view.setFloat32(offset + 36, cx, true);
    view.setFloat32(offset + 40, cy, true);
    view.setFloat32(offset + 44, cz, true);
    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return bytes;
};
