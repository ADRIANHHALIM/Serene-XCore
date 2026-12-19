import {
  MAX_IMPLANT_TILT_DEG,
  clampValue,
  computeImplantEndpoints,
  implantAnglesFromDirection,
  implantDirectionFromAngles,
  normalizeVector3,
} from './implantMprMath.mjs';
import {
  IMPLANT_DIAMETER_RANGE_MM,
  IMPLANT_LENGTH_RANGE_MM,
  resolveImplantSpec,
} from './implantGeometry.mjs';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EPSILON = 1e-6;

export const GIZMO_AXES = Object.freeze({
  x: Object.freeze({
    id: 'x',
    label: 'X',
    vector: [1, 0, 0],
    color: '#ef4444',
    hoverColor: '#f87171',
    ringBasis: [[0, 1, 0], [0, 0, 1]],
  }),
  y: Object.freeze({
    id: 'y',
    label: 'Y',
    vector: [0, 1, 0],
    color: '#22c55e',
    hoverColor: '#4ade80',
    ringBasis: [[0, 0, 1], [1, 0, 0]],
  }),
  z: Object.freeze({
    id: 'z',
    label: 'Z',
    vector: [0, 0, 1],
    color: '#38bdf8',
    hoverColor: '#7dd3fc',
    ringBasis: [[1, 0, 0], [0, 1, 0]],
  }),
});

export const GIZMO_AXIS_ORDER = Object.freeze(['x', 'y', 'z']);

/**
 * Computes the geometric midpoint of an implant in world mm:
 * centerMm = collar + axis * (length * 0.5) (identical to `endpoints.center`).
 */
export const computeImplantGizmoCenterMm = (implant) => {
  const ep = computeImplantEndpoints(implant);
  const halfLen = ep.length * 0.5;
  return [
    ep.collar[0] + ep.axis[0] * halfLen,
    ep.collar[1] + ep.axis[1] * halfLen,
    ep.collar[2] + ep.axis[2] * halfLen,
  ];
};

/**
 * Physical rotation ring radius in world mm tightly proportional to implant size.
 */
export const computeGizmoRingRadiusMm = (implant) => {
  const ep = computeImplantEndpoints(implant);
  const diameterMm = ep.spec?.platformDiameter ?? (ep.radius * 2);
  return Number(Math.max(ep.length * 0.58, diameterMm * 1.35).toFixed(3));
};

/**
 * Physical translation arrow length in world mm tightly proportional to implant size.
 */
export const computeGizmoArrowLengthMm = (implant) => {
  const ep = computeImplantEndpoints(implant);
  return Number(Math.max(ep.length * 0.65, 6.0).toFixed(3));
};

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/**
 * Rodrigues' rotation of a 3D vector `vec` around unit axis `axis` by `angleRad`.
 */
export const rotateVectorAroundAxis = (vec, axis, angleRad) => {
  const k = normalizeVector3(axis, [0, 0, 1]);
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const kCrossV = cross3(k, vec);
  const kDotV = dot3(k, vec);
  return [
    vec[0] * cosA + kCrossV[0] * sinA + k[0] * kDotV * (1 - cosA),
    vec[1] * cosA + kCrossV[1] * sinA + k[1] * kDotV * (1 - cosA),
    vec[2] * cosA + kCrossV[2] * sinA + k[2] * kDotV * (1 - cosA),
  ];
};

/**
 * Generates 3D world-space circle points around `center` lying in the plane
 * perpendicular to `axisKey` ('x' | 'y' | 'z').
 */
export const buildGizmoRingPoints3D = (center, axisKey, radiusMm, segments = 48) => {
  const axisDef = GIZMO_AXES[axisKey];
  if (!axisDef || !Array.isArray(center) || center.length < 3) return [];
  const r = Math.max(1, Number(radiusMm) || 6);
  const count = Math.max(16, Math.floor(Number(segments) || 48));
  const [b0, b1] = axisDef.ringBasis;
  const pts = [];
  for (let i = 0; i <= count; i += 1) {
    const phi = (i / count) * Math.PI * 2;
    const cosP = Math.cos(phi) * r;
    const sinP = Math.sin(phi) * r;
    pts.push([
      center[0] + b0[0] * cosP + b1[0] * sinP,
      center[1] + b0[1] * cosP + b1[1] * sinP,
      center[2] + b0[2] * cosP + b1[2] * sinP,
    ]);
  }
  return pts;
};

/**
 * Generates 3D world-space arrow origin and tip along +axis from `center`.
 */
export const buildGizmoArrow3D = (center, axisKey, arrowLengthMm) => {
  const axisDef = GIZMO_AXES[axisKey];
  if (!axisDef || !Array.isArray(center) || center.length < 3) return null;
  const len = Math.max(2, Number(arrowLengthMm) || 8);
  const v = axisDef.vector;
  return {
    axisKey,
    origin: [center[0], center[1], center[2]],
    unitEnd: [center[0] + v[0], center[1] + v[1], center[2] + v[2]],
    tip: [center[0] + v[0] * len, center[1] + v[1] * len, center[2] + v[2] * len],
    lengthMm: len,
  };
};

/**
 * Computes signed translation delta in mm along a single 3D axis from a screen-space pointer delta.
 */
export const computeAxisTranslationDeltaMm = ({
  screenDeltaPx,
  screenOrigin,
  screenAxisUnitEnd,
  unitLengthMm = 1,
}) => {
  if (!screenDeltaPx || !screenOrigin || !screenAxisUnitEnd) return 0;
  const ax = screenAxisUnitEnd.x - screenOrigin.x;
  const ay = screenAxisUnitEnd.y - screenOrigin.y;
  const pxPerUnit = Math.hypot(ax, ay);
  // Guard against near-collinear view direction (viewing axis straight head-on)
  if (!Number.isFinite(pxPerUnit) || pxPerUnit < 0.75) return 0;
  const ux = ax / pxPerUnit;
  const uy = ay / pxPerUnit;
  const projectedPx = screenDeltaPx.x * ux + screenDeltaPx.y * uy;
  const mmPerPx = unitLengthMm / pxPerUnit;
  const rawMm = projectedPx * mmPerPx;
  return Number.isFinite(rawMm) ? clampValue(rawMm, -40, 40) : 0;
};

/**
 * Translates a 3D world position strictly along one world axis ('x' | 'y' | 'z') in mm.
 */
export const applyAxisTranslation = (position, axisKey, deltaMm) => {
  const base = Array.isArray(position) && position.length >= 3
    ? [Number(position[0]) || 0, Number(position[1]) || 0, Number(position[2]) || 0]
    : [0, 0, 0];
  const axisDef = GIZMO_AXES[axisKey];
  const d = Number(deltaMm) || 0;
  if (!axisDef || !Number.isFinite(d)) return base;
  const v = axisDef.vector;
  return [
    Number((base[0] + v[0] * d).toFixed(2)),
    Number((base[1] + v[1] * d).toFixed(2)),
    Number((base[2] + v[2] * d).toFixed(2)),
  ];
};

/**
 * Computes signed rotation angle delta (degrees) from dragging a point around a projected 3D ring center.
 * `viewDotAxis` is dot(cameraPos - implantCenter, axisVector); flipping sign when negative ensures
 * screen drag direction matches visual rotation direction from both sides of the ring.
 */
export const computeRingRotationDeltaDeg = ({
  centerScreen,
  prevPointer,
  currPointer,
  viewDotAxis = 1,
}) => {
  if (!centerScreen || !prevPointer || !currPointer) return 0;
  const vx0 = prevPointer.x - centerScreen.x;
  const vy0 = prevPointer.y - centerScreen.y;
  const vx1 = currPointer.x - centerScreen.x;
  const vy1 = currPointer.y - centerScreen.y;
  if (Math.hypot(vx0, vy0) < 4 || Math.hypot(vx1, vy1) < 4) return 0;

  let deltaRad = Math.atan2(vy1, vx1) - Math.atan2(vy0, vx0);
  if (deltaRad > Math.PI) deltaRad -= Math.PI * 2;
  if (deltaRad < -Math.PI) deltaRad += Math.PI * 2;

  // Screen Y points downward, so positive screen-space CCW corresponds to negative screen atan2.
  const sign = viewDotAxis >= 0 ? -1 : 1;
  return clampValue(deltaRad * RAD_TO_DEG * sign, -30, 30);
};

/**
 * Rotates an implant around world axis X, Y, or Z by `deltaDeg` and returns
 * synchronized `{ pitchDeg, rollDeg, yawDeg, direction }`.
 */
export const applyAxisRotationToImplant = (implant, axisKey, deltaDeg) => {
  const axisDef = GIZMO_AXES[axisKey];
  const d = Number(deltaDeg) || 0;
  const ep = computeImplantEndpoints(implant);
  const currentYaw = Number.isFinite(Number(implant?.yawDeg)) ? Number(implant.yawDeg) : 0;
  if (!axisDef || !Number.isFinite(d) || Math.abs(d) < EPSILON) {
    return {
      pitchDeg: Number((implant?.pitchDeg ?? 0).toFixed(1)),
      rollDeg: Number((implant?.rollDeg ?? 0).toFixed(1)),
      yawDeg: Number(currentYaw.toFixed(1)),
      direction: ep.axis,
    };
  }

  const rotatedDir = normalizeVector3(
    rotateVectorAroundAxis(ep.axis, axisDef.vector, d * DEG_TO_RAD),
    ep.axis,
  );
  const nextAngles = implantAnglesFromDirection(rotatedDir);
  const clampedPitch = clampValue(nextAngles.pitchDeg, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
  const clampedRoll = clampValue(nextAngles.rollDeg, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
  let nextYaw = currentYaw;
  if (axisKey === 'z') {
    nextYaw = ((currentYaw + d + 180) % 360 + 360) % 360 - 180;
  }

  return {
    pitchDeg: Number(clampedPitch.toFixed(1)),
    rollDeg: Number(clampedRoll.toFixed(1)),
    yawDeg: Number(nextYaw.toFixed(1)),
    direction: implantDirectionFromAngles(clampedPitch, clampedRoll),
  };
};

/**
 * Direct "Drag to Lift" solver: upward mouse drag (negative screen dY) lifts the implant
 * coronally (positive mm along `-axis`, which equals +Z superior when upright).
 */
export const computeLiftDeltaMm = ({ deltaYScreenPx, mmPerPx = 0.12 }) => {
  const dy = Number(deltaYScreenPx) || 0;
  const scale = Number.isFinite(Number(mmPerPx)) && Number(mmPerPx) > 0 ? Number(mmPerPx) : 0.12;
  const rawMm = -dy * scale;
  const snapped = Math.round(rawMm * 10) / 10;
  return clampValue(Number(snapped.toFixed(1)), -30, 30);
};

export const applyLiftToImplant = (implant, deltaMm) => {
  const ep = computeImplantEndpoints(implant);
  const d = Number(deltaMm) || 0;
  // ep.axis points collar -> apex (downward when upright); lifting moves toward collar (-ep.axis).
  return [
    Number((ep.center[0] - ep.axis[0] * d).toFixed(2)),
    Number((ep.center[1] - ep.axis[1] * d).toFixed(2)),
    Number((ep.center[2] - ep.axis[2] * d).toFixed(2)),
  ];
};

/**
 * Direct "Drag to Scale" solver: proportionally scales real parametric clinical dimensions
 * (`diameter` 2.9–6.0 mm @ 0.1 mm step, `length` 5.0–16.0 mm @ 0.5 mm step) and resolves
 * synchronized `threadPitch` and `collarHeight` from the single source of truth.
 */
export const computeProportionalScaleDimensions = ({
  startDiameter,
  startLength,
  geometryType,
  safetyMarginMm,
  dragDeltaPx,
  sensitivityPx = 150,
}) => {
  const baseD = clampValue(Number(startDiameter) || 4.1, IMPLANT_DIAMETER_RANGE_MM.min, IMPLANT_DIAMETER_RANGE_MM.max);
  const baseL = clampValue(Number(startLength) || 10.0, IMPLANT_LENGTH_RANGE_MM.min, IMPLANT_LENGTH_RANGE_MM.max);
  const delta = Number(dragDeltaPx) || 0;
  const factor = clampValue(1 + delta / Math.max(40, sensitivityPx), 0.45, 2.25);

  const rawD = clampValue(baseD * factor, IMPLANT_DIAMETER_RANGE_MM.min, IMPLANT_DIAMETER_RANGE_MM.max);
  const rawL = clampValue(baseL * factor, IMPLANT_LENGTH_RANGE_MM.min, IMPLANT_LENGTH_RANGE_MM.max);

  const diameter = Number((Math.round(rawD * 10) / 10).toFixed(1));
  const length = Number((Math.round(rawL * 2) / 2).toFixed(1));

  const spec = resolveImplantSpec({
    geometryType,
    diameter,
    length,
    safetyMarginMm,
  }, { fallbackGeometryType: geometryType || 'tapered' });

  return {
    diameter: spec.diameter,
    length: spec.length,
    threadPitch: spec.threadPitch,
    collarHeight: spec.collarHeight,
    geometryType: spec.geometryType,
    safetyMarginMm: spec.safetyMarginMm,
  };
};
