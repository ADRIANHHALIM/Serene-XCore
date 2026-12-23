import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData.js';
import vtkPoints from '@kitware/vtk.js/Common/Core/Points.js';
import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray.js';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray.js';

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
  {
    id: 'mini',
    label: 'Mini / One-Piece',
    shortLabel: 'Mini',
    description: 'Slim one-piece narrow fixture (2.0-2.9mm) with integrated hex neck and ball attachment',
  },
  {
    id: 'zygomatic',
    label: 'Zygomatic',
    shortLabel: 'Zygomatic',
    description: 'Extra-long fixture (30-55mm) with smooth sinus shaft, apical threads, and 45° angled head',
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

export const MINI_DIAMETER_RANGE_MM = Object.freeze({ min: 2.0, max: 2.9, default: 2.4 });
export const MINI_LENGTH_RANGE_MM = Object.freeze({ min: 10.0, max: 15.0, default: 13.0 });
export const MINI_CATALOG_DIAMETERS = Object.freeze([2.0, 2.2, 2.4, 2.5, 2.7, 2.9]);
export const MINI_CATALOG_LENGTHS = Object.freeze([10.0, 11.5, 13.0, 15.0]);

export const ZYGOMATIC_DIAMETER_RANGE_MM = Object.freeze({ min: 4.0, max: 4.5, default: 4.2 });
export const ZYGOMATIC_LENGTH_RANGE_MM = Object.freeze({ min: 30.0, max: 55.0, default: 42.5 });
export const ZYGOMATIC_CATALOG_DIAMETERS = Object.freeze([4.0, 4.2, 4.3, 4.5]);
export const ZYGOMATIC_CATALOG_LENGTHS = Object.freeze([30.0, 35.0, 37.5, 40.0, 42.5, 45.0, 47.5, 50.0, 52.5, 55.0]);

export const ABUTMENT_ANGLES_DEG = Object.freeze([0, 15, 30]);
export const ABUTMENT_HEIGHT_RANGE_MM = Object.freeze({ min: 3.5, max: 8.0, default: 5.5 });
export const ABUTMENT_CUFF_RANGE_MM = Object.freeze({ min: 0.5, max: 4.5, default: 2.0 });
export const HEALING_HEIGHT_RANGE_MM = Object.freeze({ min: 2.0, max: 6.0, default: 4.0 });
export const SCAN_BODY_HEIGHT_RANGE_MM = Object.freeze({ min: 6.0, max: 10.0, default: 8.0 });
export const SLEEVE_OFFSET_RANGE_MM = Object.freeze({ min: 2.0, max: 4.0, default: 3.0 });
export const SLEEVE_HEIGHT_RANGE_MM = Object.freeze({ min: 3.0, max: 8.0, default: 5.0 });

/**
 * Returns authoritative clinical diameter & length bounds/catalog for any fixture category.
 */
export const getImplantDimensionBounds = (geometryType) => {
  const type = normalizeImplantGeometryType(geometryType, DEFAULT_IMPLANT_GEOMETRY_TYPE);
  if (type === 'mini') {
    return {
      diameter: { min: MINI_DIAMETER_RANGE_MM.min, max: MINI_DIAMETER_RANGE_MM.max, default: MINI_DIAMETER_RANGE_MM.default, step: 0.1, catalog: MINI_CATALOG_DIAMETERS },
      length: { min: MINI_LENGTH_RANGE_MM.min, max: MINI_LENGTH_RANGE_MM.max, default: MINI_LENGTH_RANGE_MM.default, step: 0.5, catalog: MINI_CATALOG_LENGTHS },
    };
  }
  if (type === 'zygomatic') {
    return {
      diameter: { min: ZYGOMATIC_DIAMETER_RANGE_MM.min, max: ZYGOMATIC_DIAMETER_RANGE_MM.max, default: ZYGOMATIC_DIAMETER_RANGE_MM.default, step: 0.1, catalog: ZYGOMATIC_CATALOG_DIAMETERS },
      length: { min: ZYGOMATIC_LENGTH_RANGE_MM.min, max: ZYGOMATIC_LENGTH_RANGE_MM.max, default: ZYGOMATIC_LENGTH_RANGE_MM.default, step: 2.5, catalog: ZYGOMATIC_CATALOG_LENGTHS },
    };
  }
  return {
    diameter: { min: IMPLANT_DIAMETER_RANGE_MM.min, max: IMPLANT_DIAMETER_RANGE_MM.max, default: 4.1, step: 0.1, catalog: IMPLANT_CATALOG_DIAMETERS },
    length: { min: IMPLANT_LENGTH_RANGE_MM.min, max: IMPLANT_LENGTH_RANGE_MM.max, default: 10.0, step: 0.5, catalog: IMPLANT_CATALOG_LENGTHS },
  };
};

export const CROWN_TYPE_CATALOG = Object.freeze([
  { id: 'incisor', label: 'Incisor', heightMm: 10.2, widthMm: 8.5, depthRatio: 0.76 },
  { id: 'canine', label: 'Canine', heightMm: 10.6, widthMm: 7.6, depthRatio: 0.90 },
  { id: 'premolar', label: 'Premolar', heightMm: 8.4, widthMm: 7.2, depthRatio: 1.24 },
  { id: 'molar', label: 'Molar', heightMm: 7.8, widthMm: 10.6, depthRatio: 0.96 },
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

  // One-piece Mini implants carry an integrated ball head, so separate top prosthetic components are disabled.
  let abutmentEnabled = spec.isOnePiece ? false : Boolean(implant?.abutmentEnabled);
  let healingCapEnabled = spec.isOnePiece ? false : Boolean(implant?.healingCapEnabled);
  let scanBodyEnabled = spec.isOnePiece ? false : Boolean(implant?.scanBodyEnabled);
  // Keep top components mutually exclusive so they never overlap in 3D/MPR.
  if (scanBodyEnabled) {
    abutmentEnabled = false;
    healingCapEnabled = false;
  } else if (healingCapEnabled) {
    abutmentEnabled = false;
  }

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

  const rawHealH = Number(implant?.healingHeightMm);
  const healingHeightMm = Number.isFinite(rawHealH)
    ? Number(clamp(rawHealH, HEALING_HEIGHT_RANGE_MM.min, HEALING_HEIGHT_RANGE_MM.max).toFixed(2))
    : HEALING_HEIGHT_RANGE_MM.default;
  const defaultHealD = Number(Math.min(spec.platformDiameter + 0.8, spec.platformDiameter * 1.24).toFixed(2));
  const rawHealD = Number(implant?.healingDiameterMm);
  const healingDiameterMm = Number.isFinite(rawHealD) && rawHealD > 0
    ? Number(clamp(rawHealD, spec.platformDiameter, spec.platformDiameter + 2.0).toFixed(2))
    : defaultHealD;

  const rawScanH = Number(implant?.scanBodyHeightMm);
  const scanBodyHeightMm = Number.isFinite(rawScanH)
    ? Number(clamp(rawScanH, SCAN_BODY_HEIGHT_RANGE_MM.min, SCAN_BODY_HEIGHT_RANGE_MM.max).toFixed(2))
    : SCAN_BODY_HEIGHT_RANGE_MM.default;
  const rawScanRot = Number(implant?.scanBodyRotationDeg);
  const scanBodyRotationDeg = Number.isFinite(rawScanRot)
    ? Number((((rawScanRot % 360) + 360) % 360).toFixed(1))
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
    healingCapEnabled,
    healingHeightMm,
    healingDiameterMm,
    scanBodyEnabled,
    scanBodyHeightMm,
    scanBodyRotationDeg,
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
 * healing cap, scan body, virtual crown, surgical guide sleeve, and specialty heads.
 * Shared by 3D VTK meshes, Canvas 2D preview, and 2D MPR math.
 */
export const computeAttachmentLocalFrames = (implant = {}, specOverride = null) => {
  const spec = specOverride || resolveImplantSpec(implant, { fallbackGeometryType: DEFAULT_IMPLANT_GEOMETRY_TYPE });
  const att = resolveImplantAttachments(implant, spec);
  const platformZ = -spec.length / 2;

  // Specialty integrated coronal heads (Mini ball head & Zygomatic 45 deg angled head)
  const miniBallRadiusMm = spec.miniBallRadiusMm || 0.95;
  const miniNeckHeightMm = spec.miniNeckHeightMm || 2.1;
  const miniBallCenterLocal = [0, 0, platformZ - miniNeckHeightMm - miniBallRadiusMm];

  const zygoRad = ((spec.zygomaticHeadAngleDeg || 45) * Math.PI) / 180;
  const zygomaticHeadAxisLocal = [Math.sin(zygoRad), 0, -Math.cos(zygoRad)];
  const zygomaticHeadBaseLocal = [0, 0, platformZ];
  const zygoLen = spec.zygomaticHeadLengthMm || 4.0;
  const zygomaticHeadTopLocal = [
    zygomaticHeadBaseLocal[0] + zygomaticHeadAxisLocal[0] * zygoLen,
    zygomaticHeadBaseLocal[1] + zygomaticHeadAxisLocal[1] * zygoLen,
    zygomaticHeadBaseLocal[2] + zygomaticHeadAxisLocal[2] * zygoLen,
  ];

  // For Zygomatic fixtures, top attachments seat cleanly on the 45 deg angled head platform.
  const seatOriginLocal = spec.geometryType === 'zygomatic' ? zygomaticHeadTopLocal : [0, 0, platformZ];
  const seatAxisLocal = spec.geometryType === 'zygomatic' ? zygomaticHeadAxisLocal : [0, 0, -1];
  const { u: su, v: sv, w: sw } = buildOrthonormalBasis(seatAxisLocal, 0);

  const theta = (att.abutmentAngleDeg * Math.PI) / 180;
  const phi = (att.abutmentRotationDeg * Math.PI) / 180;
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const prostheticAxisLocal = normalizeVec3([
    su[0] * (sinT * Math.cos(phi)) + sv[0] * (sinT * Math.sin(phi)) + sw[0] * cosT,
    su[1] * (sinT * Math.cos(phi)) + sv[1] * (sinT * Math.sin(phi)) + sw[1] * cosT,
    su[2] * (sinT * Math.cos(phi)) + sv[2] * (sinT * Math.sin(phi)) + sw[2] * cosT,
  ], [0, 0, -1]);

  const cuffBaseLocal = [...seatOriginLocal];
  const cuffTopLocal = [
    seatOriginLocal[0] + sw[0] * att.abutmentCuffMm,
    seatOriginLocal[1] + sw[1] * att.abutmentCuffMm,
    seatOriginLocal[2] + sw[2] * att.abutmentCuffMm,
  ];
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

  // Healing Cap (smooth domed cylinder seated on platform)
  const healingBaseLocal = [...seatOriginLocal];
  const healingTopLocal = [
    seatOriginLocal[0] + sw[0] * att.healingHeightMm,
    seatOriginLocal[1] + sw[1] * att.healingHeightMm,
    seatOriginLocal[2] + sw[2] * att.healingHeightMm,
  ];
  const healingRadiusMm = att.healingDiameterMm * 0.5;

  // Intraoral Scan Body (PEEK cylindrical-hex post with flat angled bevel face oriented by scanBodyRotationDeg)
  const scanBodyBaseLocal = [...seatOriginLocal];
  const scanBodyTopLocal = [
    seatOriginLocal[0] + sw[0] * att.scanBodyHeightMm,
    seatOriginLocal[1] + sw[1] * att.scanBodyHeightMm,
    seatOriginLocal[2] + sw[2] * att.scanBodyHeightMm,
  ];
  const scanBodyRadiusMm = Math.max(1.25, spec.platformRadius * 0.96);
  const scanRotRad = (att.scanBodyRotationDeg * Math.PI) / 180;
  const scanBodyBevelDirLocal = normalizeVec3([
    su[0] * Math.cos(scanRotRad) + sv[0] * Math.sin(scanRotRad),
    su[1] * Math.cos(scanRotRad) + sv[1] * Math.sin(scanRotRad),
    su[2] * Math.cos(scanRotRad) + sv[2] * Math.sin(scanRotRad),
  ], [1, 0, 0]);

  // Crown seats onto abutment emergence margin, Mini ball head, or 1.4mm above platform.
  const crownAxisLocal = att.abutmentEnabled ? prostheticAxisLocal : seatAxisLocal;
  const crownBaseLocal = att.abutmentEnabled
    ? [
        cuffTopLocal[0] + prostheticAxisLocal[0] * 0.35,
        cuffTopLocal[1] + prostheticAxisLocal[1] * 0.35,
        cuffTopLocal[2] + prostheticAxisLocal[2] * 0.35,
      ]
    : (spec.isOnePiece
      ? [0, 0, platformZ - miniNeckHeightMm * 0.85]
      : [
          seatOriginLocal[0] + sw[0] * 1.4,
          seatOriginLocal[1] + sw[1] * 1.4,
          seatOriginLocal[2] + sw[2] * 1.4,
        ]);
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
    seatOriginLocal,
    seatAxisLocal,
    miniBallRadiusMm,
    miniNeckHeightMm,
    miniBallCenterLocal,
    zygomaticHeadBaseLocal,
    zygomaticHeadTopLocal,
    zygomaticHeadAxisLocal,
    cuffBaseLocal,
    cuffTopLocal,
    postTopLocal,
    prostheticAxisLocal,
    prostheticAxisTipLocal,
    healingBaseLocal,
    healingTopLocal,
    healingRadiusMm,
    scanBodyBaseLocal,
    scanBodyTopLocal,
    scanBodyRadiusMm,
    scanBodyBevelDirLocal,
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
    healingCapKey: att.healingCapEnabled
      ? `${base}|hc|${att.healingHeightMm}|${att.healingDiameterMm}`
      : null,
    scanBodyKey: att.scanBodyEnabled
      ? `${base}|sb|${att.scanBodyHeightMm}|${att.scanBodyRotationDeg}`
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
  if (key === 'mini' || key === 'one_piece' || key === 'onepiece' || key === 'mini_implant') return 'mini';
  if (key === 'zygomatic' || key === 'zygo' || key === 'zygoma') return 'zygomatic';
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
  const bounds = getImplantDimensionBounds(geometryType);

  const rawDiameter = Number(implant?.diameter);
  const diameter = geometryType === 'mini' || geometryType === 'zygomatic'
    ? Number((Number.isFinite(rawDiameter) ? clamp(rawDiameter, bounds.diameter.min, bounds.diameter.max) : bounds.diameter.default).toFixed(2))
    : (Number.isFinite(rawDiameter) ? clamp(rawDiameter, 1.5, 10.0) : 4.1);

  const rawLength = Number(implant?.length);
  const length = geometryType === 'mini' || geometryType === 'zygomatic'
    ? Number((Number.isFinite(rawLength) ? clamp(rawLength, bounds.length.min, bounds.length.max) : bounds.length.default).toFixed(2))
    : (Number.isFinite(rawLength) ? clamp(rawLength, 4.0, 24.0) : 10.0);

  const rawSafety = Number.isFinite(Number(implant?.safetyMarginMm))
    ? Number(implant.safetyMarginMm)
    : (Number.isFinite(Number(implant?.safetyMargin)) ? Number(implant.safetyMargin) : DEFAULT_IMPLANT_SAFETY_MARGIN_MM);
  const safetyMarginMm = clamp(rawSafety, 0, 5.0);

  const defaultThreadPitch = geometryType === 'mini' ? 0.6 : (geometryType === 'zygomatic' ? 0.9 : (diameter <= 3.3 ? 0.7 : 0.8));
  const rawPitch = Number(implant?.threadPitch);
  const threadPitch = Number.isFinite(rawPitch) && rawPitch > 0
    ? clamp(rawPitch, 0.4, 1.5)
    : defaultThreadPitch;

  const defaultCollarHeight = geometryType === 'tissue_level'
    ? clamp(length * 0.22, 1.6, 2.8)
    : (geometryType === 'zygomatic'
      ? clamp(length * 0.08, 2.2, 3.6)
      : (geometryType === 'mini' ? 1.1 : clamp(length * 0.12, 0.8, 1.4)));
  const rawCollar = Number(implant?.collarHeight);
  const maxCollar = Math.max(0.6, length * 0.36);
  const collarHeight = Number.isFinite(rawCollar) && rawCollar > 0
    ? clamp(rawCollar, 0.5, maxCollar)
    : Number(defaultCollarHeight.toFixed(2));

  const bodyRadius = diameter / 2;
  const platformDiameter = geometryType === 'tissue_level'
    ? Number(Math.min(diameter * 1.24, diameter + 1.15).toFixed(3))
    : (geometryType === 'zygomatic' ? Number((diameter + 0.35).toFixed(3)) : diameter);
  const platformRadius = platformDiameter / 2;

  const threadDepth = Number(Math.min(bodyRadius * (geometryType === 'mini' ? 0.14 : 0.16), threadPitch * 0.38).toFixed(3));
  const coreRadius = Math.max(bodyRadius - threadDepth, bodyRadius * 0.72);
  const apexCoreRadius = geometryType === 'tapered' || geometryType === 'mini'
    ? Math.max(coreRadius * 0.58, 0.48)
    : (geometryType === 'zygomatic' ? Math.max(coreRadius * 0.80, 1.1) : coreRadius * 0.96);

  // Rounded apical dome height scales cleanly with apical radius.
  const apexDomeHeight = Number(
    clamp(
      (geometryType === 'tapered' || geometryType === 'mini' ? apexCoreRadius * 0.78 : bodyRadius * 0.62),
      0.45,
      Math.max(0.6, (length - collarHeight) * 0.24),
    ).toFixed(3),
  );

  // Zygomatic implants keep a smooth machined sinus-traversing upper shaft (~42%) and deep apical zygomatic threads.
  const threadStartZ = geometryType === 'zygomatic'
    ? Number(Math.max(collarHeight, length * 0.42).toFixed(2))
    : collarHeight;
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

  const isOnePiece = geometryType === 'mini';
  const miniBallRadiusMm = isOnePiece ? Number(clamp(diameter * 0.41, 0.88, 1.12).toFixed(3)) : 0;
  const miniNeckHeightMm = isOnePiece ? 2.1 : 0;
  const zygomaticHeadAngleDeg = geometryType === 'zygomatic' ? 45 : 0;
  const zygomaticHeadLengthMm = geometryType === 'zygomatic' ? 4.0 : 0;

  return {
    geometryType,
    isOnePiece,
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
    miniBallRadiusMm,
    miniNeckHeightMm,
    zygomaticHeadAngleDeg,
    zygomaticHeadLengthMm,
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
    if (spec.geometryType === 'zygomatic') {
      return spec.platformRadius + (spec.bodyRadius - spec.platformRadius) * u;
    }
    // Straight collar transitioning smoothly into body
    return spec.bodyRadius;
  }

  // Smooth machined coronal sinus shaft on Zygomatic implants (between collar and apical threads)
  if (spec.geometryType === 'zygomatic' && z < spec.threadStartZ) {
    const u = (z - spec.collarHeight) / Math.max(spec.threadStartZ - spec.collarHeight, EPSILON);
    return spec.bodyRadius * (1.0 - 0.05 * u);
  }

  // Rounded apical dome
  if (z >= spec.threadEndZ) {
    const u = clamp((z - spec.threadEndZ) / Math.max(spec.length - spec.threadEndZ, EPSILON), 0, 1);
    const domeBaseRadius = spec.geometryType === 'tapered' || spec.geometryType === 'mini'
      ? spec.apexCoreRadius + spec.threadDepth * 0.25
      : spec.bodyRadius * 0.96;
    return domeBaseRadius * Math.sqrt(Math.max(0, 1 - u * u));
  }

  // Threaded body envelope
  const bodySpan = Math.max(spec.threadEndZ - spec.threadStartZ, EPSILON);
  const bodyU = clamp((z - spec.threadStartZ) / bodySpan, 0, 1);
  if (spec.geometryType === 'tapered' || spec.geometryType === 'mini') {
    const apicalOuter = spec.apexCoreRadius + spec.threadDepth * 0.55;
    return spec.bodyRadius + (apicalOuter - spec.bodyRadius) * bodyU;
  }
  if (spec.geometryType === 'zygomatic') {
    const apicalOuter = spec.apexCoreRadius + spec.threadDepth * 0.65;
    return spec.bodyRadius * 0.96 + (apicalOuter - spec.bodyRadius * 0.96) * bodyU;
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

export const evaluateSurfaceRadiusAt = (z, theta, spec) => {
  const bevel = Math.min(0.18, spec.collarHeight * 0.22);

  if (z <= spec.threadStartZ) {
    return evaluateImplantProfileRadiusMm(z, spec);
  }

  if (z >= spec.threadEndZ) {
    return evaluateImplantProfileRadiusMm(z, spec);
  }

  const bodySpan = Math.max(spec.threadEndZ - spec.threadStartZ, EPSILON);
  const bodyU = clamp((z - spec.threadStartZ) / bodySpan, 0, 1);

  const coreR = spec.geometryType === 'tapered' || spec.geometryType === 'mini' || spec.geometryType === 'zygomatic'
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
 * for all 5 dental implant fixture categories (`tapered`, `cylindrical`, `tissue_level`, `mini`, `zygomatic`).
 */
export const buildImplantMeshData = (implant = {}, options = {}) => {
  const spec = resolveImplantSpec(implant, { fallbackGeometryType: DEFAULT_IMPLANT_GEOMETRY_TYPE });
  const nTheta = clamp(Math.floor(Number(options.radialSegments) || 32), 16, 72);

  // Build ordered axial rings from coronal top -> collar -> body -> apex dome.
  // Optional ring fields: { cx, cz, tiltRad, polygonSides } support seamless integrated heads on mini & zygomatic.
  const bevel = Math.min(0.18, spec.collarHeight * 0.22);
  const rings = [];
  let topPoleLocal = [0, 0, spec.connectionDepth]; // [lx, ly, zFromCollar]

  if (spec.geometryType === 'mini') {
    // One-piece Mini Implant: integrated O-ball head -> narrow undercut -> square/hex driver neck -> platform shoulder
    const ballR = spec.miniBallRadiusMm;
    const neckH = spec.miniNeckHeightMm;
    const ballCenterZ = -(neckH + ballR); // negative zFromCollar = coronal above platform
    topPoleLocal = [0, 0, ballCenterZ - ballR];

    // Spherical O-ball head (7 latitude rings from top pole down to undercut junction)
    const ballAngles = [0.22, 0.52, 0.88, 1.28, 1.65, 2.02, 2.38];
    for (const phi of ballAngles) {
      rings.push({
        z: ballCenterZ - ballR * Math.cos(phi),
        radiusOverride: Math.max(0.22, ballR * Math.sin(phi)),
      });
    }
    // Narrow undercut groove below ball
    const undercutR = Math.max(0.50, ballR * 0.56);
    rings.push({ z: -neckH * 0.88, radiusOverride: undercutR });
    rings.push({ z: -neckH * 0.72, radiusOverride: undercutR });
    // Square/hexagonal driver collar (subtle faceted flats)
    const hexR = Math.max(spec.bodyRadius * 0.94, undercutR + 0.22);
    rings.push({ z: -neckH * 0.62, radiusOverride: hexR, polygonSides: 4 });
    rings.push({ z: -neckH * 0.16, radiusOverride: hexR, polygonSides: 4 });
    // Gingival shoulder transitioning smoothly onto threaded shaft
    rings.push({ z: 0.0, radiusOverride: spec.bodyRadius * 1.04 });
    rings.push({ z: spec.collarHeight * 0.5, radiusOverride: spec.bodyRadius });
    rings.push({ z: spec.collarHeight, radiusOverride: null });
  } else if (spec.geometryType === 'zygomatic') {
    // Zygomatic Implant: integrated 45 deg angled prosthetic head + internal connection recess
    const headAngleRad = (spec.zygomaticHeadAngleDeg * Math.PI) / 180; // 45 deg
    const headLen = spec.zygomaticHeadLengthMm; // ~4.0 mm
    const sinH = Math.sin(headAngleRad);
    const cosH = Math.cos(headAngleRad);
    const headTopX = sinH * headLen;
    const headTopZ = -cosH * headLen;
    const recessDepth = Math.min(1.6, headLen * 0.42);
    // Vertex 0: floor of 45 deg tilted internal screw recess
    topPoleLocal = [headTopX - sinH * recessDepth, 0, headTopZ + cosH * recessDepth];

    const pushTiltedRing = (distAlongHead, radius, tilt = headAngleRad) => {
      rings.push({
        z: -cosH * distAlongHead,
        cx: sinH * distAlongHead,
        tiltRad: tilt,
        radiusOverride: radius,
      });
    };
    // 1. Internal screw recess opening on 45 deg face
    pushTiltedRing(headLen - recessDepth, spec.connectionRadius * 0.82, headAngleRad);
    pushTiltedRing(headLen, spec.connectionRadius, headAngleRad);
    // 2. 45 deg platform rim & bevel
    pushTiltedRing(headLen, Math.max(spec.connectionRadius + 0.15, spec.platformRadius - 0.14), headAngleRad);
    pushTiltedRing(headLen - 0.22, spec.platformRadius, headAngleRad);
    // 3. Smooth elbow sweeping from 45 deg head back to straight sinus shaft at z = 0
    const elbowSteps = 5;
    for (let i = 1; i <= elbowSteps; i += 1) {
      const f = i / elbowSteps;
      const dist = headLen * (1 - f) * 0.88;
      const tilt = headAngleRad * (1 - f);
      const rad = spec.platformRadius + (spec.bodyRadius - spec.platformRadius) * f;
      rings.push({
        z: -cosH * dist,
        cx: sinH * dist,
        tiltRad: tilt,
        radiusOverride: rad,
      });
    }
    // 4. Smooth machined coronal sinus shaft (z = 0 .. threadStartZ)
    const shaftSteps = 8;
    for (let i = 1; i <= shaftSteps; i += 1) {
      const z = (spec.threadStartZ * i) / shaftSteps;
      rings.push({ z, radiusOverride: null });
    }
  } else {
    // Standard two-piece fixtures (Tapered, Cylindrical, Tissue-Level)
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
  }

  // 4. Helical threaded body (~5 axial rings per thread pitch for crisp thread crests)
  const bodySpan = Math.max(spec.threadEndZ - spec.threadStartZ, EPSILON);
  const threadTurns = bodySpan / spec.threadPitch;
  const maxBodyRings = spec.geometryType === 'zygomatic' ? 110 : 84;
  const bodyRings = clamp(Math.round(threadTurns * 5), 24, maxBodyRings);
  for (let i = 1; i <= bodyRings; i += 1) {
    const z = spec.threadStartZ + (bodySpan * i) / bodyRings;
    rings.push({ z, radiusOverride: null });
  }

  // 5. Rounded hemispherical apex (excluding final pole vertex)
  const apexSteps = 5;
  for (let i = 1; i < apexSteps; i += 1) {
    const frac = i / apexSteps;
    const z = spec.threadEndZ + (spec.length - spec.threadEndZ) * Math.sin(frac * Math.PI * 0.5);
    rings.push({ z, radiusOverride: null });
  }

  const numRings = rings.length;
  const totalVertices = 2 + numRings * nTheta; // index 0 = top pole / recess floor, last = apex pole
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

  // Vertex 0: top coronal pole (Mini ball crown) or internal connection recess floor
  writeVertex(0, topPoleLocal[0], topPoleLocal[1], topPoleLocal[2]);

  // Ring vertices
  for (let r = 0; r < numRings; r += 1) {
    const ring = rings[r];
    const rowStart = 1 + r * nTheta;
    const cx = ring.cx || 0;
    const tilt = ring.tiltRad || 0;
    const cosTilt = Math.cos(tilt);
    const sinTilt = Math.sin(tilt);
    const polySides = ring.polygonSides || 0;

    for (let t = 0; t < nTheta; t += 1) {
      const theta = (t / nTheta) * TWO_PI;
      let rad = ring.radiusOverride !== null
        ? ring.radiusOverride
        : evaluateSurfaceRadiusAt(ring.z, theta, spec);
      if (polySides > 0) {
        // Gentle crisp polygon facet modulation (e.g. square/hex driver neck on Mini implant)
        rad *= 1.0 + 0.085 * Math.cos(polySides * theta);
      }
      const rx = rad * Math.cos(theta);
      const ry = rad * Math.sin(theta);
      // Tilt plane around local Y axis when constructing Zygomatic 45 deg head
      const lx = cx + rx * cosTilt;
      const ly = ry;
      const zCollar = ring.z + rx * sinTilt;
      writeVertex(rowStart + t, lx, ly, zCollar);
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

const computeSmoothVertexNormals = (pointsArray, polysArray) => {
  const normals = new Float32Array(pointsArray.length);
  for (let p = 0; p < polysArray.length; p += 4) {
    const i0 = polysArray[p + 1] * 3;
    const i1 = polysArray[p + 2] * 3;
    const i2 = polysArray[p + 3] * 3;

    const ax = pointsArray[i1] - pointsArray[i0];
    const ay = pointsArray[i1 + 1] - pointsArray[i0 + 1];
    const az = pointsArray[i1 + 2] - pointsArray[i0 + 2];
    const bx = pointsArray[i2] - pointsArray[i0];
    const by = pointsArray[i2 + 1] - pointsArray[i0 + 1];
    const bz = pointsArray[i2 + 2] - pointsArray[i0 + 2];

    // Area-weighted face normal
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;

    normals[i0] += nx;
    normals[i0 + 1] += ny;
    normals[i0 + 2] += nz;
    normals[i1] += nx;
    normals[i1 + 1] += ny;
    normals[i1 + 2] += nz;
    normals[i2] += nx;
    normals[i2 + 1] += ny;
    normals[i2 + 2] += nz;
  }

  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (len > EPSILON) {
      normals[i] /= len;
      normals[i + 1] /= len;
      normals[i + 2] /= len;
    } else {
      normals[i + 2] = 1;
    }
  }
  return normals;
};

const packPolyDataFromIndexed = (pointsArray, polysArray, { smoothNormals = false } = {}) => {
  const polyData = vtkPolyData.newInstance();
  const vtkPts = vtkPoints.newInstance();
  vtkPts.setData(pointsArray, 3);
  polyData.setPoints(vtkPts);
  const vtkPolys = vtkCellArray.newInstance({ values: polysArray });
  polyData.setPolys(vtkPolys);
  if (smoothNormals) {
    const normals = computeSmoothVertexNormals(pointsArray, polysArray);
    polyData.getPointData().setNormals(
      vtkDataArray.newInstance({ name: 'Normals', values: normals, numberOfComponents: 3 }),
    );
  }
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
 * Builds raw localSpace Abutment mesh data ({ points, polys }) for both VTK PolyData and Canvas 2D preview.
 */
export const buildAbutmentMeshData = (implant = {}, options = {}) => {
  const frame = computeAttachmentLocalFrames(implant);
  const { spec, attachments, cuffBaseLocal, cuffTopLocal, postTopLocal, prostheticAxisLocal, prostheticAxisTipLocal } = frame;
  const nTheta = clamp(Math.floor(Number(options.radialSegments) || 28), 16, 48);

  const pts = [];
  const tris = [];

  // 1. Transmucosal gingival cuff emerging along seatAxisLocal (handles straight & Zygomatic 45 deg heads)
  const { u: cu, v: cv, w: cw } = buildOrthonormalBasis(frame.seatAxisLocal, 0);
  const rPlatform = spec.platformRadius * 0.88;
  const rCuffMid = spec.platformRadius * 1.04;
  const rCuffTop = spec.platformRadius * 1.08;
  const cuffRings = [];
  const cuffSteps = 5;
  for (let i = 0; i <= cuffSteps; i += 1) {
    const f = i / cuffSteps;
    const dist = f * attachments.abutmentCuffMm;
    const rad = rPlatform + (rCuffMid - rPlatform) * Math.sin(f * Math.PI * 0.5) + (rCuffTop - rCuffMid) * f * f;
    const cx = cuffBaseLocal[0] + cw[0] * dist;
    const cy = cuffBaseLocal[1] + cw[1] * dist;
    const cz = cuffBaseLocal[2] + cw[2] * dist;
    const ring = [];
    for (let t = 0; t < nTheta; t += 1) {
      const a = (t / nTheta) * TWO_PI;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ring.push([
        cx + (cu[0] * ca + cv[0] * sa) * rad,
        cy + (cu[1] * ca + cv[1] * sa) * rad,
        cz + (cu[2] * ca + cv[2] * sa) * rad,
      ]);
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

  return { points: new Float32Array(pts), polys: new Uint32Array(tris) };
};

/**
 * Builds localSpace Abutment VTK PolyData (gingival cuff + straight/15/30 deg post + prosthetic axis pin when angled).
 */
export const buildAbutmentVtkPolyData = (implant = {}, options = {}) => {
  const { points, polys } = buildAbutmentMeshData(implant, options);
  return packPolyDataFromIndexed(points, polys);
};

const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / Math.max(e1 - e0, EPSILON), 0, 1);
  return t * t * (3 - 2 * t);
};

const gauss1 = (x, c, s) => {
  const d = (x - c) / Math.max(s, EPSILON);
  return Math.exp(-0.5 * d * d);
};

const gauss2 = (x, y, cx, cy, sx, sy) => {
  const dx = (x - cx) / Math.max(sx, EPSILON);
  const dy = (y - cy) / Math.max(sy, EPSILON);
  return Math.exp(-0.5 * (dx * dx + dy * dy));
};

const superellipseScale = (ca, sa, p) => {
  const sum = Math.pow(Math.abs(ca), p) + Math.pow(Math.abs(sa), p);
  return sum > EPSILON ? Math.pow(sum, -1 / p) : 1.0;
};

/**
 * Right-handed crown anatomical frame where:
 * - cw = coronal (+height) along crownAxisLocal
 * - cv = labial/buccal (+Y in localSpace so ImplantPreview3D presents the labial/buccal face forward)
 * - cu = mesio-distal (-1 = mesial, +1 = distal), cu × cv = cw
 */
const buildCrownAnatomicalBasis = (crownAxisLocal) => {
  const cw = normalizeVec3(crownAxisLocal, [0, 0, -1]);
  const cvRef = Math.abs(cw[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const cu = normalizeVec3(crossVec3(cvRef, cw), [-1, 0, 0]);
  const cv = normalizeVec3(crossVec3(cw, cu), [0, 1, 0]);
  return { u: cu, v: cv, w: cw };
};

/**
 * Evaluates anatomical occlusal/incisal height (in mm) over normalized crown top coordinates
 * (xn in [-1, 1] mesio-distal, yn in [-1, 1] bucco-lingual) for each dental tooth morphology.
 */
const evaluateCrownOcclusalHeightMm = (crownType, xn, yn, height) => {
  if (crownType === 'incisor') {
    // Wide, gently rounded chisel incisal edge: crisp mesio-incisal angle (xn < 0),
    // smoothly rounded disto-incisal corner (xn > 0), and smooth convex dome across the thin blade
    const distalCornerDrop = smoothstep(0.56, 1.0, xn) * 0.055 * height;
    const mesialCornerEase = smoothstep(0.82, 1.0, -xn) * 0.014 * height;
    const bladeProfile = Math.sqrt(Math.max(0, 1.0 - clamp(yn * yn * 0.92, 0, 0.98)));
    const lingualSlope = yn < 0 ? -0.015 * height * (-yn) : 0;
    return height * 0.945 + 0.055 * height * bladeProfile + lingualSlope - distalCornerDrop - mesialCornerEase;
  }

  if (crownType === 'canine') {
    // Smooth pentagonal canine cusp peak slightly mesial (-0.06) and slightly labial (+0.08),
    // shorter mesial slope, longer steeper distal slope, zero hard cap seam
    const dx = xn + 0.06;
    const slopeScale = dx < 0 ? 0.16 : 0.24;
    const cuspSlope = slopeScale * Math.pow(Math.abs(dx), 1.32) * height;
    const blCurve = 0.085 * Math.pow(Math.abs(yn - 0.08), 1.6) * height;
    const peakDome = 0.045 * height * gauss2(xn, yn, -0.06, 0.08, 0.42, 0.42);
    return height * 0.955 + peakDome - cuspSlope - blCurve;
  }

  if (crownType === 'premolar') {
    // Classic maxillary bicuspid: taller buccal cusp (yn ~ +0.64), slightly shorter palatal cusp (yn ~ -0.60),
    // crisp triangular ridges, smooth mesio-distal central groove, and raised mesial/distal marginal ridges
    const baseTable = height * 0.805;
    const buccalCusp = 0.215 * height * gauss2(xn, yn, 0.0, 0.64, 0.46, 0.34);
    const palatalCusp = 0.150 * height * gauss2(xn, yn, -0.05, -0.60, 0.44, 0.34);
    const buccalTriRidge = 0.048 * height * gauss2(xn, yn, 0.0, 0.28, 0.22, 0.26);
    const palatalTriRidge = 0.036 * height * gauss2(xn, yn, -0.04, -0.28, 0.22, 0.25);
    const marginalRidges = 0.066 * height * (
      gauss2(xn, yn, -0.84, -0.02, 0.20, 0.54)
      + gauss2(xn, yn, 0.84, -0.02, 0.20, 0.54)
    );
    const centralGroove = 0.145 * height * gauss1(yn, -0.03, 0.22) * gauss1(xn, 0.0, 0.66);
    const mesialPit = 0.038 * height * gauss2(xn, yn, -0.54, -0.03, 0.18, 0.18);
    const distalPit = 0.038 * height * gauss2(xn, yn, 0.54, -0.03, 0.18, 0.18);
    // Gentle outer rim shoulder roll-off so axial wall blends seamlessly over the cusp ridges
    const r2 = xn * xn + yn * yn;
    const shoulderRoll = smoothstep(0.76, 1.06, r2) * 0.055 * height;
    return baseTable + buccalCusp + palatalCusp + buccalTriRidge + palatalTriRidge + marginalRidges - centralGroove - mesialPit - distalPit - shoulderRoll;
  }

  // Molar: 4 sculpted anatomical cusps (MB, DB, ML, DL), triangular ridges, central fossa,
  // cruciform (central + buccal + lingual) developmental grooves, and mesial/distal marginal ridges
  const baseTable = height * 0.81;
  const mbCusp = 0.215 * height * gauss2(xn, yn, -0.54, 0.54, 0.36, 0.36);
  const dbCusp = 0.185 * height * gauss2(xn, yn, 0.54, 0.52, 0.35, 0.35);
  const mlCusp = 0.205 * height * gauss2(xn, yn, -0.52, -0.54, 0.36, 0.36);
  const dlCusp = 0.170 * height * gauss2(xn, yn, 0.52, -0.52, 0.34, 0.35);
  const marginalRidges = 0.062 * height * (
    gauss2(xn, yn, -0.86, 0.0, 0.19, 0.46)
    + gauss2(xn, yn, 0.86, 0.0, 0.19, 0.46)
  );
  const centralFossa = 0.165 * height * gauss2(xn, yn, 0.0, 0.0, 0.36, 0.36);
  const mdGroove = 0.095 * height * gauss1(yn, 0.0, 0.16) * gauss1(xn, 0.0, 0.76);
  const blGroove = 0.090 * height * gauss1(xn, 0.03, 0.16) * gauss1(yn, 0.0, 0.88);
  const mesialFossa = 0.036 * height * gauss2(xn, yn, -0.62, 0.0, 0.17, 0.17);
  const distalFossa = 0.036 * height * gauss2(xn, yn, 0.62, 0.0, 0.17, 0.17);
  // Smooth outer shoulder roll-off into the axial enamel walls (eliminates hard rim crease)
  const r2 = xn * xn + yn * yn;
  const shoulderRoll = smoothstep(0.84, 1.18, r2) * 0.052 * height;
  return baseTable + mbCusp + dbCusp + mlCusp + dlCusp + marginalRidges - centralFossa - mdGroove - blGroove - mesialFossa - distalFossa - shoulderRoll;
};

/**
 * Evaluates a single axial cross-section point (lx, ly) and normalized (xn, yn) for a Virtual Crown
 * at fractional axial height f in [0, 1] and azimuth angle a in [0, 2*PI).
 */
const evaluateCrownAxialPoint = (crownType, f, a, { halfW, halfD, neckR }) => {
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  // Smooth S-curve emergence from circular implant collar into anatomical tooth outline
  const emergence = smoothstep(0.0, 0.34, f);
  const shapeBlend = smoothstep(0.08, 0.44, f);

  if (crownType === 'incisor') {
    // Broad rectangular-trapezoidal crown with organic palatal cingulum (f~0.28)
    // and scooped concave lingual fossa (f~0.48..1.0) tapering smoothly into a ~1.05mm chisel blade
    const pExp = 2.0 + 0.72 * shapeBlend;
    const sq = superellipseScale(ca, sa, pExp);
    const widthProfile = f < 0.72
      ? (0.64 + 0.36 * Math.sin((f / 0.72) * Math.PI * 0.5))
      : (1.0 - 0.065 * Math.pow((f - 0.72) / 0.28, 1.5));
    const distalTaper = ca > 0 ? 1.0 - 0.055 * smoothstep(0.74, 1.0, f) * ca : 1.0;
    const targetHalfW = halfW * widthProfile * distalTaper;
    const rx = (neckR + (targetHalfW - neckR) * emergence) * (1 + (sq - 1) * shapeBlend * 0.84);

    // Labial contour (+sa): graceful convex cervical-to-incisal arc rolling smoothly into the incisal edge
    const labialFull = halfD * (0.58 + 0.42 * Math.sin(Math.min(1, f / 0.42) * Math.PI * 0.5))
      * (1.0 - 0.38 * Math.pow(f, 1.85) - 0.16 * smoothstep(0.84, 1.0, f));
    // Lingual contour (-sa): smooth broad cingulum then concave scoop thinning into the incisal blade
    const cingulum = 0.16 * halfD * gauss1(f, 0.28, 0.19) * gauss1(ca, 0.0, 0.70);
    const bladeThinning = 1.0 - 0.80 * smoothstep(0.28, 1.0, f);
    const lingualBase = halfD * (0.56 + 0.34 * Math.sin(Math.min(1, f / 0.36) * Math.PI * 0.5)) * bladeThinning + cingulum;

    let ry = neckR + ((sa >= 0 ? labialFull : lingualBase) - neckR) * emergence;
    ry *= (1 + (sq - 1) * shapeBlend * 0.58);

    let lx = rx * ca;
    let ly = ry * sa;

    // Subtle labial developmental lobes (3 vertical lobes separated by 2 shallow depressions)
    if (sa > 0) {
      const lobeEnv = smoothstep(0.28, 0.62, f) * (1.0 - 0.45 * smoothstep(0.86, 1.0, f)) * sa;
      const grooveDip = 0.044 * halfD * (gauss1(ca, -0.36, 0.15) + gauss1(ca, 0.36, 0.15));
      ly -= grooveDip * lobeEnv;
    }

    // Concave lingual fossa flanked by mesial & distal marginal ridges
    if (sa < 0) {
      const fossaEnv = smoothstep(0.40, 0.76, f) * (-sa);
      const centerFossa = gauss1(ca, 0.0, 0.52);
      const marginalRidge = gauss1(Math.abs(ca), 0.84, 0.16);
      ly += (0.24 * halfD * centerFossa - 0.07 * halfD * marginalRidge) * fossaEnv;
    }

    // Gentle labial inclination toward the incisal edge (true anatomical side chisel)
    const labialShift = 0.20 * halfD * smoothstep(0.36, 1.0, f);
    ly += labialShift;

    return {
      lx,
      ly,
      xn: clamp(lx / Math.max(halfW, EPSILON), -1, 1),
      yn: clamp((ly - labialShift) / Math.max(halfD * 0.26, EPSILON), -1, 1),
    };
  }

  if (crownType === 'canine') {
    // Sleek pentagonal spearhead labial outline + strong central labial ridge + organic lingual cingulum
    const pExp = 2.0 + 0.36 * shapeBlend;
    const sq = superellipseScale(ca, sa, pExp);
    const contactPeakF = ca < 0 ? 0.62 : 0.54;
    const widthProfile = f < contactPeakF
      ? (0.64 + 0.36 * Math.sin((f / contactPeakF) * Math.PI * 0.5))
      : (1.0 - 0.62 * Math.pow((f - contactPeakF) / Math.max(1 - contactPeakF, 0.1), 1.38));
    const targetHalfW = halfW * widthProfile;
    const rx = (neckR + (targetHalfW - neckR) * emergence) * (1 + (sq - 1) * shapeBlend * 0.48);

    const blBulge = f < 0.38
      ? (0.62 + 0.38 * Math.sin((f / 0.38) * Math.PI * 0.5))
      : (1.0 - 0.74 * Math.pow((f - 0.38) / 0.62, 1.62));
    const cingulum = sa < 0 ? 0.14 * halfD * gauss1(f, 0.27, 0.18) * gauss1(ca, 0.0, 0.68) : 0;
    const targetHalfD = halfD * blBulge + cingulum;
    const ry = (neckR + (targetHalfD - neckR) * emergence) * (1 + (sq - 1) * shapeBlend * 0.40);

    let lx = rx * ca;
    let ly = ry * sa;

    // Shift cusp peak slightly mesial (-0.06 * halfW) and slightly labial (+0.09 * halfD)
    const tipEnv = smoothstep(0.45, 1.0, f);
    lx -= 0.06 * halfW * tipEnv;

    // Prominent vertical labial ridge tapering smoothly into the cusp peak
    if (sa > 0) {
      const ridgeEnv = smoothstep(0.18, 0.55, f) * (1.0 - 0.48 * smoothstep(0.80, 1.0, f)) * sa;
      ly += 0.14 * halfD * gauss1(ca, -0.04, 0.38) * ridgeEnv;
    } else {
      // Lingual ridge flanked by mesial & distal lingual fossae
      const fossaEnv = smoothstep(0.42, 0.78, f) * (1.0 - 0.35 * smoothstep(0.86, 1.0, f)) * (-sa);
      const dualFossae = gauss1(ca, -0.44, 0.22) + gauss1(ca, 0.44, 0.22);
      const lingualRidge = gauss1(ca, -0.02, 0.22);
      ly += (0.12 * halfD * dualFossae - 0.055 * halfD * lingualRidge) * fossaEnv;
    }

    const labialShift = 0.09 * halfD * tipEnv;
    ly += labialShift;

    return {
      lx,
      ly,
      xn: clamp(lx / Math.max(halfW * 0.78, EPSILON), -1, 1),
      yn: clamp((ly - labialShift) / Math.max(halfD * 0.60, EPSILON), -1, 1),
    };
  }

  if (crownType === 'premolar') {
    // Ovoid-hexagonal bicuspid with smooth bell-shaped emergence, palatal convergence, and rolled occlusal shoulder
    const pExp = 2.0 + 0.52 * shapeBlend;
    const sq = superellipseScale(ca, sa, pExp);
    const equatorF = 0.48;
    const bulge = f < equatorF
      ? Math.sin((f / equatorF) * Math.PI * 0.5)
      : (1.0 - 0.15 * Math.pow((f - equatorF) / (1 - equatorF), 1.45) - 0.055 * smoothstep(0.84, 1.0, f));
    const palatalTaper = sa < 0 ? 1.0 - 0.13 * (-sa) * shapeBlend : 1.0;
    const rx = (neckR + (halfW * palatalTaper - neckR) * bulge) * (1 + (sq - 1) * shapeBlend * 0.62);
    const ry = (neckR + (halfD - neckR) * bulge) * (1 + (sq - 1) * shapeBlend * 0.55);

    let lx = rx * ca;
    let ly = ry * sa;

    if (sa > 0) {
      ly += 0.06 * halfD * gauss1(ca, 0.0, 0.36) * smoothstep(0.22, 0.72, f) * sa;
    }

    return {
      lx,
      ly,
      xn: clamp(lx / Math.max(halfW * 0.84, EPSILON), -1, 1),
      yn: clamp(ly / Math.max(halfD * 0.84, EPSILON), -1, 1),
    };
  }

  // Molar: broad rounded-rectangular squircle with buccal & lingual developmental grooves
  // and rolled occlusal shoulder into the 4 cusps
  const pExp = 2.0 + 1.08 * shapeBlend;
  const sq = superellipseScale(ca, sa, pExp);
  const equatorF = 0.46;
  const bulge = f < equatorF
    ? Math.sin((f / equatorF) * Math.PI * 0.5)
    : (1.0 - 0.145 * Math.pow((f - equatorF) / (1 - equatorF), 1.45) - 0.055 * smoothstep(0.84, 1.0, f));
  const distalTaper = 1.0 - 0.045 * Math.max(0, ca) * shapeBlend;
  const lingualTaper = 1.0 - 0.04 * Math.max(0, -sa) * shapeBlend;
  const rx = (neckR + (halfW * distalTaper * lingualTaper - neckR) * bulge) * (1 + (sq - 1) * shapeBlend * 0.70);
  const ry = (neckR + (halfD * distalTaper - neckR) * bulge) * (1 + (sq - 1) * shapeBlend * 0.70);

  let lx = rx * ca;
  let ly = ry * sa;

  // Vertical buccal and lingual developmental grooves indenting mid-axial walls between mesial & distal cusps
  const grooveEnv = smoothstep(0.32, 0.86, f) * Math.abs(sa);
  const grooveDepth = 0.072 * halfD * gauss1(ca, 0.03, 0.16) * grooveEnv;
  ly -= Math.sign(sa) * grooveDepth;

  return {
    lx,
    ly,
    xn: clamp(lx / Math.max(halfW * 0.84, EPSILON), -1, 1),
    yn: clamp(ly / Math.max(halfD * 0.84, EPSILON), -1, 1),
  };
};

/**
 * Builds raw localSpace anatomical Virtual Crown mesh data ({ points, polys }) for VTK and Canvas 2D preview.
 * Uses multi-ring axial contouring + concentric occlusal/incisal heightfield rings so every tooth category
 * (`incisor`, `canine`, `premolar`, `molar`) forms a closed, watertight manifold with true dental anatomy.
 */
export const buildVirtualCrownMeshData = (implant = {}, options = {}) => {
  const frame = computeAttachmentLocalFrames(implant);
  const { spec, attachments, crownBaseLocal, crownAxisLocal } = frame;
  const nTheta = clamp(Math.floor(Number(options.radialSegments) || 40), 24, 64);
  const { u: cu, v: cv, w: cw } = buildCrownAnatomicalBasis(crownAxisLocal);

  const halfW = attachments.crownWidthMm * 0.5;
  const halfD = attachments.crownDepthMm * 0.5;
  const height = attachments.crownHeightMm;
  const neckR = Math.min(halfW * 0.58, halfD * 0.62, spec.platformRadius * 1.12);
  const crownType = attachments.crownType;
  const geomParams = { halfW, halfD, neckR };

  const toLocalPoint = (lx, ly, localH) => [
    crownBaseLocal[0] + cu[0] * lx + cv[0] * ly + cw[0] * localH,
    crownBaseLocal[1] + cu[1] * lx + cv[1] * ly + cw[1] * localH,
    crownBaseLocal[2] + cu[2] * lx + cv[2] * ly + cw[2] * localH,
  ];

  // 1. Axial wall rings (cervical margin f=0 -> occlusal/incisal shoulder f=1)
  const axialFractions = [0.0, 0.04, 0.10, 0.18, 0.27, 0.37, 0.47, 0.57, 0.66, 0.74, 0.81, 0.87, 0.92, 0.96, 0.985, 1.0];
  const rings = [];
  const rimProfile = new Array(nTheta);

  for (let t = 0; t < nTheta; t += 1) {
    const a = (t / nTheta) * TWO_PI;
    const rim = evaluateCrownAxialPoint(crownType, 1.0, a, geomParams);
    const rimH = evaluateCrownOcclusalHeightMm(crownType, rim.xn, rim.yn, height);
    rimProfile[t] = { ...rim, rimH };
  }

  for (let r = 0; r < axialFractions.length; r += 1) {
    const f = axialFractions[r];
    const rimWeight = smoothstep(0.54, 1.0, f);
    const ring = [];
    for (let t = 0; t < nTheta; t += 1) {
      const a = (t / nTheta) * TWO_PI;
      const pt = r === axialFractions.length - 1
        ? rimProfile[t]
        : evaluateCrownAxialPoint(crownType, f, a, geomParams);
      const targetRimH = rimProfile[t].rimH;
      const localH = f * (height + (targetRimH - height) * rimWeight);
      ring.push(toLocalPoint(pt.lx, pt.ly, localH));
    }
    rings.push(ring);
  }

  // 2. Concentric occlusal / incisal table rings (s = 0.95 -> 0.08) with fine shoulder fillet rings
  const topCenterX = crownType === 'canine' ? -0.06 * halfW : 0;
  const topCenterY = crownType === 'incisor'
    ? 0.20 * halfD
    : (crownType === 'canine' ? 0.09 * halfD : 0);
  const topRadii = [0.95, 0.88, 0.78, 0.65, 0.50, 0.34, 0.19, 0.08];

  for (let k = 0; k < topRadii.length; k += 1) {
    const s = topRadii[k];
    const ring = [];
    for (let t = 0; t < nTheta; t += 1) {
      const rim = rimProfile[t];
      // For incisors, keep wide mesio-distal incisal blade crisp while rounding labio-lingually
      const sx = crownType === 'incisor' ? Math.pow(s, 0.52) : s;
      const sy = s;
      const lx = topCenterX + (rim.lx - topCenterX) * sx;
      const ly = topCenterY + (rim.ly - topCenterY) * sy;
      const xn = rim.xn * sx;
      const yn = rim.yn * sy;
      const localH = evaluateCrownOcclusalHeightMm(crownType, xn, yn, height);
      ring.push(toLocalPoint(lx, ly, localH));
    }
    rings.push(ring);
  }

  // Smooth the shoulder transition band (last 3 axial rings -> first 3 occlusal rings) via 2 gentle
  // axial-neighbor averaging passes so the enamel curves continuously over every cusp & incisal ridge
  // with zero hard crease line while preserving the sharp cervical seat and cusp/fossa relief.
  const shoulderIdx = axialFractions.length - 1;
  for (let pass = 0; pass < 2; pass += 1) {
    const copy = rings.map((ring) => ring.map((p) => [p[0], p[1], p[2]]));
    for (let r = shoulderIdx - 2; r <= shoulderIdx + 2; r += 1) {
      const prevRing = copy[r - 1];
      const curRing = copy[r];
      const nextRing = copy[r + 1];
      const wCenter = r === shoulderIdx ? 0.44 : 0.60;
      const wSide = (1 - wCenter) * 0.5;
      for (let t = 0; t < nTheta; t += 1) {
        rings[r][t] = [
          curRing[t][0] * wCenter + (prevRing[t][0] + nextRing[t][0]) * wSide,
          curRing[t][1] * wCenter + (prevRing[t][1] + nextRing[t][1]) * wSide,
          curRing[t][2] * wCenter + (prevRing[t][2] + nextRing[t][2]) * wSide,
        ];
      }
    }
  }

  // Center cap at occlusal central fossa / canine cusp peak / incisal midpoint
  const centerH = evaluateCrownOcclusalHeightMm(crownType, 0, 0, height);
  const topCap = toLocalPoint(topCenterX, topCenterY, centerH);

  const pts = [];
  const tris = [];
  appendLoftedRings(pts, tris, rings, { capStart: crownBaseLocal, capEnd: topCap });
  return { points: new Float32Array(pts), polys: new Uint32Array(tris) };
};

/**
 * Builds localSpace anatomically-shaped Virtual Crown VTK PolyData (incisor/canine/premolar/molar)
 * with smooth area-weighted vertex normals seated directly above the abutment / fixture platform.
 */
export const buildVirtualCrownVtkPolyData = (implant = {}, options = {}) => {
  const { points, polys } = buildVirtualCrownMeshData(implant, options);
  return packPolyDataFromIndexed(points, polys, { smoothNormals: true });
};

/**
 * Builds raw localSpace Surgical Guide Sleeve mesh data ({ points, polys }) for VTK and Canvas 2D preview.
 */
export const buildSurgicalSleeveMeshData = (implant = {}, options = {}) => {
  const frame = computeAttachmentLocalFrames(implant);
  const { sleeveBottomLocal, sleeveTopLocal, sleeveInnerRadius, sleeveOuterRadius } = frame;
  const nTheta = clamp(Math.floor(Number(options.radialSegments) || 32), 18, 64);
  const zBot = sleeveBottomLocal[2];
  const zTop = sleeveTopLocal[2];
  const rOut = sleeveOuterRadius;
  const rIn = sleeveInnerRadius;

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

    pushQuad(ob0, ob1, ot1, ot0);
    pushQuad(ot0, ot1, it1, it0);
    pushQuad(it0, it1, ib1, ib0);
    pushQuad(ib0, ib1, ob1, ob0);
  }

  return { points, polys };
};

/**
 * Builds localSpace watertight hollow cylindrical Surgical Guide Sleeve VTK PolyData
 * floating `sleeveOffsetMm` above the fixture platform along the drill axis (-Z).
 */
export const buildSurgicalSleeveVtkPolyData = (implant = {}, options = {}) => {
  const { points, polys } = buildSurgicalSleeveMeshData(implant, options);
  return packPolyDataFromIndexed(points, polys);
};

/**
 * Builds raw localSpace Healing Cap / Healing Abutment mesh data ({ points, polys }):
 * smooth transmucosal emergence cylinder topped with a rounded hemispherical dome.
 */
export const buildHealingCapMeshData = (implant = {}, options = {}) => {
  const frame = computeAttachmentLocalFrames(implant);
  const { spec, attachments, healingBaseLocal, healingTopLocal, healingRadiusMm, seatAxisLocal } = frame;
  const nTheta = clamp(Math.floor(Number(options.radialSegments) || 28), 16, 48);
  const { u, v, w } = buildOrthonormalBasis(seatAxisLocal, 0);

  const totalH = attachments.healingHeightMm;
  const rBase = spec.platformRadius * 0.90;
  const rBody = healingRadiusMm;
  const domeH = Math.min(rBody * 0.48, totalH * 0.36);
  const cylH = Math.max(0.4, totalH - domeH);

  const rings = [];
  // Smooth emergence cylinder up to dome shoulder
  const cylSteps = 6;
  for (let i = 0; i <= cylSteps; i += 1) {
    const f = i / cylSteps;
    const dist = f * cylH;
    const rad = rBase + (rBody - rBase) * Math.sin(f * Math.PI * 0.5);
    const cx = healingBaseLocal[0] + w[0] * dist;
    const cy = healingBaseLocal[1] + w[1] * dist;
    const cz = healingBaseLocal[2] + w[2] * dist;
    const ring = [];
    for (let t = 0; t < nTheta; t += 1) {
      const a = (t / nTheta) * TWO_PI;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ring.push([
        cx + (u[0] * ca + v[0] * sa) * rad,
        cy + (u[1] * ca + v[1] * sa) * rad,
        cz + (u[2] * ca + v[2] * sa) * rad,
      ]);
    }
    rings.push(ring);
  }

  // Smooth rounded occlusal dome
  const domeSteps = 6;
  for (let i = 1; i < domeSteps; i += 1) {
    const phi = (i / domeSteps) * (Math.PI * 0.5);
    const dist = cylH + domeH * Math.sin(phi);
    const rad = Math.max(0.2, rBody * Math.cos(phi));
    const cx = healingBaseLocal[0] + w[0] * dist;
    const cy = healingBaseLocal[1] + w[1] * dist;
    const cz = healingBaseLocal[2] + w[2] * dist;
    const ring = [];
    for (let t = 0; t < nTheta; t += 1) {
      const a = (t / nTheta) * TWO_PI;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ring.push([
        cx + (u[0] * ca + v[0] * sa) * rad,
        cy + (u[1] * ca + v[1] * sa) * rad,
        cz + (u[2] * ca + v[2] * sa) * rad,
      ]);
    }
    rings.push(ring);
  }

  const pts = [];
  const tris = [];
  appendLoftedRings(pts, tris, rings, { capStart: healingBaseLocal, capEnd: healingTopLocal });
  return { points: new Float32Array(pts), polys: new Uint32Array(tris) };
};

export const buildHealingCapVtkPolyData = (implant = {}, options = {}) => {
  const { points, polys } = buildHealingCapMeshData(implant, options);
  return packPolyDataFromIndexed(points, polys);
};

/**
 * Builds raw localSpace Intraoral Scan Body mesh data ({ points, polys }):
 * cylindrical-polygonal PEEK post featuring a prominent asymmetric flat angled bevel face
 * on the coronal section oriented by `scanBodyRotationDeg` for optical scanner indexing.
 */
export const buildScanBodyMeshData = (implant = {}, options = {}) => {
  const frame = computeAttachmentLocalFrames(implant);
  const { spec, attachments, scanBodyBaseLocal, scanBodyRadiusMm, seatAxisLocal } = frame;
  const nTheta = clamp(Math.floor(Number(options.radialSegments) || 32), 18, 48);
  const { u, v, w } = buildOrthonormalBasis(seatAxisLocal, attachments.scanBodyRotationDeg);

  const totalH = attachments.scanBodyHeightMm;
  const baseR = spec.platformRadius * 0.90;
  const postR = scanBodyRadiusMm;
  const bevelStartH = totalH * 0.56; // Asymmetric flat bevel starts 56% up the post
  const steps = 14;
  const rings = [];

  for (let i = 0; i <= steps; i += 1) {
    const f = i / steps;
    const dist = f * totalH;
    const baseRad = f < 0.14 ? (baseR + (postR - baseR) * (f / 0.14)) : postR;
    // Flat indexing plane slices progressively inward along +u on the upper 44% of the post
    const bevelProgress = dist > bevelStartH
      ? clamp((dist - bevelStartH) / Math.max(totalH - bevelStartH, EPSILON), 0, 1)
      : 0;
    const xCut = postR * (1.0 - 0.88 * bevelProgress);

    const cx = scanBodyBaseLocal[0] + w[0] * dist;
    const cy = scanBodyBaseLocal[1] + w[1] * dist;
    const cz = scanBodyBaseLocal[2] + w[2] * dist;
    const ring = [];
    for (let t = 0; t < nTheta; t += 1) {
      const a = (t / nTheta) * TWO_PI;
      // Subtle 6-sided polygonal grip in the mid-section, clean circular base
      const polyFactor = f > 0.14 && f < 0.55 ? (1.0 + 0.03 * Math.cos(6 * a)) : 1.0;
      let lx = baseRad * polyFactor * Math.cos(a);
      const ly = baseRad * polyFactor * Math.sin(a);
      if (bevelProgress > 0 && lx > xCut) {
        lx = xCut;
      }
      ring.push([
        cx + u[0] * lx + v[0] * ly,
        cy + u[1] * lx + v[1] * ly,
        cz + u[2] * lx + v[2] * ly,
      ]);
    }
    rings.push(ring);
  }

  // Cap center shifted slightly toward -u to stay centered inside the beveled top face
  const topCapOffsetU = -postR * 0.32;
  const topCap = [
    scanBodyBaseLocal[0] + w[0] * totalH + u[0] * topCapOffsetU,
    scanBodyBaseLocal[1] + w[1] * totalH + u[1] * topCapOffsetU,
    scanBodyBaseLocal[2] + w[2] * totalH + u[2] * topCapOffsetU,
  ];

  const pts = [];
  const tris = [];
  appendLoftedRings(pts, tris, rings, { capStart: scanBodyBaseLocal, capEnd: topCap });
  return { points: new Float32Array(pts), polys: new Uint32Array(tris) };
};

export const buildScanBodyVtkPolyData = (implant = {}, options = {}) => {
  const { points, polys } = buildScanBodyMeshData(implant, options);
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
