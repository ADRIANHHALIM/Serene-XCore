import {
  DEFAULT_IMPLANT_SAFETY_MARGIN_MM as GEOM_DEFAULT_SAFETY_MARGIN_MM,
  buildImplantActorUserMatrix,
  computeAttachmentLocalFrames,
  evaluateImplantProfileRadiusMm,
  resolveImplantAttachments,
  resolveImplantSpec,
} from './implantGeometry.mjs';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EPSILON = 1e-6;

export const DEFAULT_IMPLANT_SAFETY_MARGIN_MM = GEOM_DEFAULT_SAFETY_MARGIN_MM;
export const INTER_IMPLANT_WARNING_MM = 3.0;
export const NERVE_CLEARANCE_WARNING_MM = 2.0;
export const MAX_IMPLANT_TILT_DEG = 45;

export const clampValue = (value, min, max) => Math.max(min, Math.min(max, value));

const vecSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vecScale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const vecDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vecCross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vecLen = (a) => Math.hypot(a[0], a[1], a[2]);

export const normalizeVector3 = (vec, fallback = [0, 0, -1]) => {
  if (!Array.isArray(vec) || vec.length < 3) return [...fallback];
  const x = Number(vec[0]);
  const y = Number(vec[1]);
  const z = Number(vec[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return [...fallback];
  }
  const len = Math.hypot(x, y, z);
  if (len <= EPSILON) return [...fallback];
  return [x / len, y / len, z / len];
};

/**
 * Converts dental implant angulation into a unit direction vector pointing collar -> apex.
 * Anatomical CBCT LPS basis: X = Right->Left (mesio-distal tilt via rollDeg),
 * Y = Anterior->Posterior (bucco-lingual tilt via pitchDeg), Z = Inferior->Superior.
 * At (0, 0), axis points straight apically along [0, 0, -1].
 */
export const implantDirectionFromAngles = (pitchDeg = 0, rollDeg = 0) => {
  const safePitch = clampValue(Number(pitchDeg) || 0, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
  const safeRoll = clampValue(Number(rollDeg) || 0, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
  const p = safePitch * DEG_TO_RAD;
  const r = safeRoll * DEG_TO_RAD;
  const cosP = Math.cos(p);
  return normalizeVector3([
    Math.sin(r) * cosP,
    Math.sin(p),
    -Math.cos(r) * cosP,
  ]);
};

export const implantAnglesFromDirection = (direction) => {
  const unit = normalizeVector3(direction, [0, 0, -1]);
  // Align sign so vertical implants map near 0 deg rather than 180 deg.
  const aligned = unit[2] > 0 ? [-unit[0], -unit[1], -unit[2]] : unit;
  const pitchDeg = clampValue(Math.asin(clampValue(aligned[1], -1, 1)) * RAD_TO_DEG, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
  const rollDeg = clampValue(Math.atan2(aligned[0], Math.max(-aligned[2], EPSILON)) * RAD_TO_DEG, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
  return {
    pitchDeg: Number(pitchDeg.toFixed(1)),
    rollDeg: Number(rollDeg.toFixed(1)),
  };
};

export const normalizeImplant = (implant) => {
  const rawPos = Array.isArray(implant?.position) && implant.position.length >= 3
    ? implant.position.slice(0, 3).map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0))
    : [0, 0, 0];

  const hasExplicitAngles = Number.isFinite(Number(implant?.pitchDeg)) || Number.isFinite(Number(implant?.rollDeg));
  let pitchDeg;
  let rollDeg;
  let direction;

  if (hasExplicitAngles) {
    pitchDeg = clampValue(Number(implant?.pitchDeg) || 0, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
    rollDeg = clampValue(Number(implant?.rollDeg) || 0, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
    direction = implantDirectionFromAngles(pitchDeg, rollDeg);
  } else if (Array.isArray(implant?.direction) && implant.direction.length >= 3) {
    direction = normalizeVector3(implant.direction, [0, 0, -1]);
    const derived = implantAnglesFromDirection(direction);
    pitchDeg = derived.pitchDeg;
    rollDeg = derived.rollDeg;
  } else {
    pitchDeg = 0;
    rollDeg = 0;
    direction = [0, 0, -1];
  }

  const spec = resolveImplantSpec(implant, { fallbackGeometryType: 'cylindrical' });
  const attachments = resolveImplantAttachments(implant, spec);

  return {
    ...implant,
    position: rawPos,
    pitchDeg: Number(pitchDeg.toFixed(1)),
    rollDeg: Number(rollDeg.toFixed(1)),
    direction,
    geometryType: spec.geometryType,
    diameter: spec.diameter,
    length: spec.length,
    threadPitch: spec.threadPitch,
    collarHeight: spec.collarHeight,
    safetyMargin: spec.safetyMarginMm,
    safetyMarginMm: spec.safetyMarginMm,
    ...attachments,
  };
};

export const computeImplantEndpoints = (implant) => {
  const normalized = normalizeImplant(implant);
  const spec = resolveImplantSpec(normalized, { fallbackGeometryType: 'cylindrical' });
  const halfLen = spec.length / 2;
  const radius = spec.bodyRadius;
  const maxOuterRadius = spec.maxOuterRadius;
  const safetyRadius = maxOuterRadius + spec.safetyMarginMm;
  const axis = normalized.direction;
  const center = normalized.position;

  const collar = vecAdd(center, vecScale(axis, -halfLen));
  const apex = vecAdd(center, vecScale(axis, halfLen));
  const safetyCollar = collar;
  const safetyApex = vecAdd(center, vecScale(axis, halfLen + spec.safetyMarginMm));
  const safetyCenter = vecAdd(center, vecScale(axis, spec.safetyMarginMm / 2));
  const safetyLength = spec.length + spec.safetyMarginMm;

  return {
    center,
    collar,
    apex,
    axis,
    radius,
    platformRadius: spec.platformRadius,
    maxOuterRadius,
    length: spec.length,
    geometryType: spec.geometryType,
    threadPitch: spec.threadPitch,
    collarHeight: spec.collarHeight,
    safetyMargin: spec.safetyMarginMm,
    safetyMarginMm: spec.safetyMarginMm,
    safetyRadius,
    safetyCollar,
    safetyApex,
    safetyCenter,
    safetyLength,
    spec,
  };
};

const safeDims = (dims) => {
  if (!Array.isArray(dims) || dims.length < 3) return [1, 1, 1];
  return [
    Math.max(1, Math.floor(Number(dims[0]) || 1)),
    Math.max(1, Math.floor(Number(dims[1]) || 1)),
    Math.max(1, Math.floor(Number(dims[2]) || 1)),
  ];
};

const safeSpacing = (spacing) => {
  if (!Array.isArray(spacing) || spacing.length < 3) return [1, 1, 1];
  return [
    Number(spacing[0]) > 0 ? Number(spacing[0]) : 1,
    Number(spacing[1]) > 0 ? Number(spacing[1]) : 1,
    Number(spacing[2]) > 0 ? Number(spacing[2]) : 1,
  ];
};

const safeOrigin = (origin) => {
  if (!Array.isArray(origin) || origin.length < 3) return [0, 0, 0];
  return [
    Number.isFinite(Number(origin[0])) ? Number(origin[0]) : 0,
    Number.isFinite(Number(origin[1])) ? Number(origin[1]) : 0,
    Number.isFinite(Number(origin[2])) ? Number(origin[2]) : 0,
  ];
};

export const computeImplantMprFocusSlices = (
  implant,
  dims,
  spacing,
  origin = [0, 0, 0],
  focusTarget = 'center',
) => {
  const endpoints = computeImplantEndpoints(implant);
  const d = safeDims(dims);
  const s = safeSpacing(spacing);
  const o = safeOrigin(origin);

  const targetPoint = focusTarget === 'apex'
    ? endpoints.apex
    : focusTarget === 'collar'
      ? endpoints.collar
      : endpoints.center;

  const sagittal = clampValue(Math.round((targetPoint[0] - o[0]) / s[0]), 0, d[0] - 1);
  const coronal = clampValue(Math.round((targetPoint[1] - o[1]) / s[1]), 0, d[1] - 1);
  const axial = clampValue(Math.round((targetPoint[2] - o[2]) / s[2]), 0, d[2] - 1);

  const worldPoint = [
    o[0] + sagittal * s[0],
    o[1] + coronal * s[1],
    o[2] + axial * s[2],
  ];

  return {
    axial,
    coronal,
    sagittal,
    indexPoint: [sagittal, coronal, axial],
    worldPoint,
    rawWorldPoint: targetPoint,
  };
};

const AXIS_SPEC = {
  axial: { fixedIdx: 2, uIdx: 0, vIdx: 1, normal: [0, 0, 1] },
  coronal: { fixedIdx: 1, uIdx: 0, vIdx: 2, normal: [0, 1, 0] },
  sagittal: { fixedIdx: 0, uIdx: 1, vIdx: 2, normal: [1, 0, 0] },
};

const projectWorldPointToSliceCoords = (point, spec, dims, spacing, origin) => {
  const uPx = (point[spec.uIdx] - origin[spec.uIdx]) / spacing[spec.uIdx];
  const vPx = (point[spec.vIdx] - origin[spec.vIdx]) / spacing[spec.vIdx];
  const maxU = Math.max(dims[spec.uIdx] - 1, 1);
  const maxV = Math.max(dims[spec.vIdx] - 1, 1);
  return {
    px: [uPx, vPx],
    norm: [uPx / maxU, vPx / maxV],
  };
};

// Clip an ordered section polygon to a half space using its signed distance.
function clipSectionPolygon(polygon, signedDistance) {
  const clipped = [];
  for (let i = 0; i < polygon.length; i += 1) {
    const from = polygon[i];
    const to = polygon[(i + 1) % polygon.length];
    const fromDistance = signedDistance(from);
    const toDistance = signedDistance(to);
    if (fromDistance >= 0) clipped.push(from);
    if ((fromDistance < 0 && toDistance > 0) || (fromDistance > 0 && toDistance < 0)) {
      const fraction = fromDistance / (fromDistance - toDistance);
      clipped.push(vecAdd(from, vecScale(vecSub(to, from), fraction)));
    }
  }
  return clipped;
}

const intersectCylinderWithPlane = ({
  center,
  axis,
  tMin,
  tMax,
  radius,
  radiusAtT = null,
  bevelSpec = null,
  spec,
  planeCoord,
}) => {
  const fixedIdx = spec.fixedIdx;
  const cN = center[fixedIdx];
  const dN = axis[fixedIdx];
  const absDN = Math.abs(dN);
  const sinTheta = Math.sqrt(Math.max(0, 1 - dN * dN));
  const diskReachN = radius * sinTheta;

  const sAtMin = (cN + tMin * dN) - planeCoord;
  const sAtMax = (cN + tMax * dN) - planeCoord;
  const sLo = Math.min(sAtMin, sAtMax);
  const sHi = Math.max(sAtMin, sAtMax);

  const minSignedDist = sLo > 0 ? sLo : (sHi < 0 ? -sHi : 0);
  if (minSignedDist > diskReachN + EPSILON) {
    return null;
  }

  // Cross-sectional mode when implant axis is mostly perpendicular to slice plane (> 45 deg).
  if (absDN > Math.SQRT1_2) {
    const tRaw = (planeCoord - cN) / dN;
    const tClamped = clampValue(tRaw, tMin, tMax);
    const localRadius = typeof radiusAtT === 'function' ? Math.max(0.1, radiusAtT(tClamped)) : radius;
    const centerOnPlane = vecAdd(center, vecScale(axis, tRaw));
    centerOnPlane[fixedIdx] = planeCoord;

    const inPlaneDir = [axis[0], axis[1], axis[2]];
    inPlaneDir[fixedIdx] = 0;
    const inPlaneLen = vecLen(inPlaneDir);

    let eMajor;
    let eMinor;
    if (inPlaneLen > 1e-4) {
      eMajor = vecScale(inPlaneDir, 1 / inPlaneLen);
      eMinor = normalizeVector3(vecCross(spec.normal, eMajor));
    } else {
      eMajor = [0, 0, 0];
      eMajor[spec.uIdx] = 1;
      eMinor = [0, 0, 0];
      eMinor[spec.vIdx] = 1;
    }

    const rMajorMm = localRadius / Math.max(absDN, 0.35);
    const rMinorMm = localRadius;
    const totalSpan = Math.max(tMax - tMin, EPSILON);
    const fracT = clampValue((tClamped - tMin) / totalSpan, 0, 1);
    let bevelFlatLimit = null;
    let bevelDirPlane = null;
    if (bevelSpec && fracT > bevelSpec.startFrac) {
      const bf = clampValue((fracT - bevelSpec.startFrac) / Math.max(1 - bevelSpec.startFrac, EPSILON), 0, 1);
      const flatPlaneVec = [...bevelSpec.dirWorld];
      flatPlaneVec[fixedIdx] = 0;
      const flatLen = vecLen(flatPlaneVec);
      if (flatLen > 1e-4) {
        bevelDirPlane = vecScale(flatPlaneVec, 1 / flatLen);
        bevelFlatLimit = localRadius * (1.0 - bevelSpec.cutDepthRatio * bf);
      }
    }

    const segments = 24;
    const polygonWorld = [];
    for (let k = 0; k < segments; k += 1) {
      const phi = (k / segments) * Math.PI * 2;
      let offset = vecAdd(
        vecScale(eMajor, Math.cos(phi) * rMajorMm),
        vecScale(eMinor, Math.sin(phi) * rMinorMm),
      );
      if (bevelDirPlane && bevelFlatLimit !== null) {
        const proj = vecDot(offset, bevelDirPlane);
        if (proj > bevelFlatLimit) {
          offset = vecSub(offset, vecScale(bevelDirPlane, proj - bevelFlatLimit));
        }
      }
      const pt = vecAdd(centerOnPlane, offset);
      pt[fixedIdx] = planeCoord;
      polygonWorld.push(pt);
    }

    const station = (point) => vecDot(vecSub(point, center), axis);
    const afterCollar = clipSectionPolygon(polygonWorld, (point) => station(point) - tMin);
    const finiteSection = clipSectionPolygon(afterCollar, (point) => tMax - station(point));
    if (finiteSection.length < 3) return null;
    const sectionCenter = vecScale(finiteSection.reduce(vecAdd, [0, 0, 0]), 1 / finiteSection.length);

    return {
      mode: 'cross_section',
      centerWorld: sectionCenter,
      rMajorMm,
      rMinorMm,
      angleRad: Math.atan2(eMajor[spec.vIdx], eMajor[spec.uIdx]),
      polygonWorld: finiteSection,
      axisSegmentWorld: null,
    };
  }

  // Longitudinal mode: determine exact sub-interval [t0, t1] intersecting the slice plane.
  let t0 = tMin;
  let t1 = tMax;
  if (absDN > EPSILON) {
    const boundA = (planeCoord - cN - diskReachN) / dN;
    const boundB = (planeCoord - cN + diskReachN) / dN;
    t0 = clampValue(Math.min(boundA, boundB), tMin, tMax);
    t1 = clampValue(Math.max(boundA, boundB), tMin, tMax);
  }
  if (t1 < t0 - EPSILON) return null;

  const inPlaneDir = [axis[0], axis[1], axis[2]];
  inPlaneDir[fixedIdx] = 0;
  const eAlong = normalizeVector3(inPlaneDir, [spec.uIdx === 0 ? 1 : 0, spec.uIdx === 1 ? 1 : 0, spec.uIdx === 2 ? 1 : 0]);
  const ePerp = normalizeVector3(vecCross(spec.normal, eAlong));
  const bevelPerpDot = bevelSpec ? vecDot(bevelSpec.dirWorld, ePerp) : 0;
  const totalSpan = Math.max(tMax - tMin, EPSILON);

  const sampleCount = typeof radiusAtT === 'function' || bevelSpec ? 24 : 12;
  const leftSide = [];
  const rightSide = [];
  for (let i = 0; i <= sampleCount; i += 1) {
    const frac = i / sampleCount;
    const t = t0 + (t1 - t0) * frac;
    const localRadius = typeof radiusAtT === 'function' ? Math.max(0.05, radiusAtT(t)) : radius;
    const s = (cN + t * dN) - planeCoord;
    const effectiveRatio = sinTheta > EPSILON ? clampValue(Math.abs(s) / (localRadius * sinTheta), 0, 1) : 0;
    const halfWidth = localRadius * Math.sqrt(Math.max(0, 1 - effectiveRatio * effectiveRatio));

    let halfWidthL = halfWidth;
    let halfWidthR = halfWidth;
    if (bevelSpec) {
      const fracT = clampValue((t - tMin) / totalSpan, 0, 1);
      if (fracT > bevelSpec.startFrac) {
        const bf = clampValue((fracT - bevelSpec.startFrac) / Math.max(1 - bevelSpec.startFrac, EPSILON), 0, 1);
        const cutScale = 1.0 - bevelSpec.cutDepthRatio * bf * Math.abs(bevelPerpDot);
        if (bevelPerpDot >= 0) {
          halfWidthL = Math.max(0.15, halfWidth * cutScale);
        } else {
          halfWidthR = Math.max(0.15, halfWidth * cutScale);
        }
      }
    }

    const spinePt = vecAdd(center, vecScale(axis, t));
    spinePt[fixedIdx] = planeCoord;

    const ptL = vecAdd(spinePt, vecScale(ePerp, halfWidthL));
    const ptR = vecAdd(spinePt, vecScale(ePerp, -halfWidthR));
    ptL[fixedIdx] = planeCoord;
    ptR[fixedIdx] = planeCoord;
    leftSide.push(ptL);
    rightSide.push(ptR);
  }

  const polygonWorld = [...leftSide, ...rightSide.reverse()];
  const startAxisPt = vecAdd(center, vecScale(axis, t0));
  const endAxisPt = vecAdd(center, vecScale(axis, t1));
  startAxisPt[fixedIdx] = planeCoord;
  endAxisPt[fixedIdx] = planeCoord;

  const midT = (t0 + t1) * 0.5;
  const midPt = vecAdd(center, vecScale(axis, midT));
  midPt[fixedIdx] = planeCoord;

  return {
    mode: 'longitudinal',
    centerWorld: midPt,
    rMajorMm: (t1 - t0) * 0.5,
    rMinorMm: radius,
    angleRad: Math.atan2(eAlong[spec.vIdx], eAlong[spec.uIdx]),
    polygonWorld,
    axisSegmentWorld: [startAxisPt, endAxisPt],
  };
};

export const projectImplantToSlice = (
  implant,
  axis,
  sliceIndex,
  dims,
  spacing,
  origin = [0, 0, 0],
) => {
  const spec = AXIS_SPEC[axis];
  if (!spec) {
    return { intersects: false, bodyIntersects: false, safetyIntersects: false };
  }

  const d = safeDims(dims);
  const s = safeSpacing(spacing);
  const o = safeOrigin(origin);
  const maxSlice = Math.max(d[spec.fixedIdx] - 1, 0);
  const clampedSlice = clampValue(Math.round(Number(sliceIndex) || 0), 0, maxSlice);
  const planeCoord = o[spec.fixedIdx] + clampedSlice * s[spec.fixedIdx];

  const ep = computeImplantEndpoints(implant);
  const halfLen = ep.length / 2;
  const attFrame = computeAttachmentLocalFrames(implant, ep.spec);
  const att = attFrame.attachments;
  const actorMatrix = buildImplantActorUserMatrix({
    center: ep.center,
    axis: ep.axis,
    yawDeg: Number(implant?.yawDeg) || 0,
  });
  const localToWorldPt = (p) => [
    actorMatrix[0] * p[0] + actorMatrix[4] * p[1] + actorMatrix[8] * p[2] + actorMatrix[12],
    actorMatrix[1] * p[0] + actorMatrix[5] * p[1] + actorMatrix[9] * p[2] + actorMatrix[13],
    actorMatrix[2] * p[0] + actorMatrix[6] * p[1] + actorMatrix[10] * p[2] + actorMatrix[14],
  ];
  const localToWorldDir = (d) => normalizeVector3([
    actorMatrix[0] * d[0] + actorMatrix[4] * d[1] + actorMatrix[8] * d[2],
    actorMatrix[1] * d[0] + actorMatrix[5] * d[1] + actorMatrix[9] * d[2],
    actorMatrix[2] * d[0] + actorMatrix[6] * d[1] + actorMatrix[10] * d[2],
  ]);

  const bodyHit = intersectCylinderWithPlane({
    center: ep.center,
    axis: ep.axis,
    tMin: -halfLen,
    tMax: halfLen,
    radius: ep.maxOuterRadius,
    radiusAtT: (t) => evaluateImplantProfileRadiusMm(t + halfLen, ep.spec),
    spec,
    planeCoord,
  });

  const safetyHit = intersectCylinderWithPlane({
    center: ep.center,
    axis: ep.axis,
    tMin: -halfLen,
    tMax: halfLen + ep.safetyMargin,
    radius: ep.safetyRadius,
    spec,
    planeCoord,
  });

  const coronalDirWorld = localToWorldDir([0, 0, -1]);
  const seatAxisWorld = localToWorldDir(attFrame.seatAxisLocal);

  let specialtyHeadHit = null;
  let specialtyHeadAxisWorld = null;
  if (ep.spec.geometryType === 'mini') {
    const neckH = attFrame.miniNeckHeightMm;
    const ballR = attFrame.miniBallRadiusMm;
    const totalH = neckH + ballR * 2;
    const baseW = localToWorldPt([0, 0, attFrame.platformZ]);
    specialtyHeadHit = intersectCylinderWithPlane({
      center: baseW,
      axis: coronalDirWorld,
      tMin: 0,
      tMax: totalH,
      radius: Math.max(ballR, ep.platformRadius * 0.85),
      radiusAtT: (t) => {
        if (t < neckH) {
          const nf = t / Math.max(neckH, EPSILON);
          return ep.platformRadius * (0.78 - 0.24 * nf);
        }
        const u = clampValue(((t - neckH) - ballR) / Math.max(ballR, EPSILON), -0.995, 0.995);
        return Math.max(0.18, ballR * Math.sqrt(Math.max(0, 1 - u * u)));
      },
      spec,
      planeCoord,
    });
  } else if (ep.spec.geometryType === 'zygomatic') {
    const headBaseW = localToWorldPt(attFrame.zygomaticHeadBaseLocal);
    const headTopW = localToWorldPt(attFrame.zygomaticHeadTopLocal);
    const headAxisW = localToWorldDir(attFrame.zygomaticHeadAxisLocal);
    const headLen = ep.spec.zygomaticHeadLengthMm || 4.0;
    specialtyHeadHit = intersectCylinderWithPlane({
      center: headBaseW,
      axis: headAxisW,
      tMin: 0,
      tMax: headLen,
      radius: ep.platformRadius * 0.96,
      spec,
      planeCoord,
    });
    if (specialtyHeadHit) {
      const p0 = [...headBaseW];
      const p1 = [...headTopW];
      p0[spec.fixedIdx] = planeCoord;
      p1[spec.fixedIdx] = planeCoord;
      specialtyHeadAxisWorld = [p0, p1];
    }
  }

  let abutmentCuffHit = null;
  let abutmentPostHit = null;
  let prostheticAxisWorld = null;
  if (att.abutmentEnabled) {
    const cuffBaseW = localToWorldPt(attFrame.cuffBaseLocal);
    const cuffTopW = localToWorldPt(attFrame.cuffTopLocal);
    const prosDirW = localToWorldDir(attFrame.prostheticAxisLocal);
    abutmentCuffHit = intersectCylinderWithPlane({
      center: cuffBaseW,
      axis: seatAxisWorld,
      tMin: 0,
      tMax: att.abutmentCuffMm,
      radius: ep.platformRadius * 1.06,
      spec,
      planeCoord,
    });
    const rPostBase = ep.platformRadius * 0.90;
    const rPostTop = Math.max(0.85, ep.platformRadius * 0.62);
    abutmentPostHit = intersectCylinderWithPlane({
      center: cuffTopW,
      axis: prosDirW,
      tMin: 0,
      tMax: att.abutmentHeightMm,
      radius: rPostBase,
      radiusAtT: (t) => rPostBase + (rPostTop - rPostBase) * clampValue(t / Math.max(att.abutmentHeightMm, EPSILON), 0, 1),
      spec,
      planeCoord,
    });
    if (abutmentCuffHit || abutmentPostHit) {
      const tipW = localToWorldPt(attFrame.prostheticAxisTipLocal);
      const p0 = [...cuffTopW];
      const p1 = [...tipW];
      p0[spec.fixedIdx] = planeCoord;
      p1[spec.fixedIdx] = planeCoord;
      prostheticAxisWorld = [p0, p1];
    }
  }

  let healingCapHit = null;
  if (att.healingCapEnabled) {
    const healingBaseW = localToWorldPt(attFrame.healingBaseLocal);
    const healH = att.healingHeightMm;
    const healR = attFrame.healingRadiusMm;
    const rPlat = ep.platformRadius * 0.96;
    healingCapHit = intersectCylinderWithPlane({
      center: healingBaseW,
      axis: seatAxisWorld,
      tMin: 0,
      tMax: healH,
      radius: healR,
      radiusAtT: (t) => {
        const f = clampValue(t / Math.max(healH, EPSILON), 0, 1);
        if (f < 0.25) {
          return rPlat + (healR - rPlat) * (f / 0.25);
        }
        if (f <= 0.72) {
          return healR;
        }
        const df = clampValue((f - 0.72) / 0.28, 0, 0.995);
        return Math.max(0.2, healR * Math.sqrt(Math.max(0, 1 - df * df)));
      },
      spec,
      planeCoord,
    });
  }

  let scanBodyHit = null;
  if (att.scanBodyEnabled) {
    const scanBaseW = localToWorldPt(attFrame.scanBodyBaseLocal);
    const scanBevelDirW = localToWorldDir(attFrame.scanBodyBevelDirLocal);
    const scanH = att.scanBodyHeightMm;
    const scanR = attFrame.scanBodyRadiusMm;
    scanBodyHit = intersectCylinderWithPlane({
      center: scanBaseW,
      axis: seatAxisWorld,
      tMin: 0,
      tMax: scanH,
      radius: scanR,
      radiusAtT: (t) => {
        const f = clampValue(t / Math.max(scanH, EPSILON), 0, 1);
        return f < 0.14 ? ep.platformRadius * 0.95 + (scanR - ep.platformRadius * 0.95) * (f / 0.14) : scanR;
      },
      bevelSpec: {
        dirWorld: scanBevelDirW,
        startFrac: 0.56,
        cutDepthRatio: 0.62,
      },
      spec,
      planeCoord,
    });
  }

  let crownHit = null;
  if (att.crownEnabled) {
    const crownBaseW = localToWorldPt(attFrame.crownBaseLocal);
    const crownDirW = localToWorldDir(attFrame.crownAxisLocal);
    const crownHalfW = att.crownWidthMm * 0.5;
    const neckR = Math.min(crownHalfW * 0.62, ep.platformRadius * 1.12);
    crownHit = intersectCylinderWithPlane({
      center: crownBaseW,
      axis: crownDirW,
      tMin: 0,
      tMax: att.crownHeightMm,
      radius: crownHalfW,
      radiusAtT: (t) => {
        const f = clampValue(t / Math.max(att.crownHeightMm, EPSILON), 0, 1);
        const bulge = f < 0.55
          ? Math.sin((f / 0.55) * Math.PI * 0.5)
          : 1.0 - 0.14 * Math.pow((f - 0.55) / 0.45, 1.5);
        let r = neckR + (crownHalfW - neckR) * bulge;
        if (att.crownType === 'canine' && f > 0.65) {
          r *= 1.0 - 0.45 * ((f - 0.65) / 0.35);
        }
        return Math.max(0.4, r);
      },
      spec,
      planeCoord,
    });
  }

  let sleeveOuterHit = null;
  let sleeveInnerHit = null;
  if (att.sleeveEnabled) {
    const sleeveBotW = localToWorldPt(attFrame.sleeveBottomLocal);
    sleeveOuterHit = intersectCylinderWithPlane({
      center: sleeveBotW,
      axis: coronalDirWorld,
      tMin: 0,
      tMax: att.sleeveHeightMm,
      radius: attFrame.sleeveOuterRadius,
      spec,
      planeCoord,
    });
    sleeveInnerHit = intersectCylinderWithPlane({
      center: sleeveBotW,
      axis: coronalDirWorld,
      tMin: 0,
      tMax: att.sleeveHeightMm,
      radius: attFrame.sleeveInnerRadius,
      spec,
      planeCoord,
    });
  }

  const anyAttachmentHit = specialtyHeadHit
    || abutmentCuffHit
    || abutmentPostHit
    || healingCapHit
    || scanBodyHit
    || crownHit
    || sleeveOuterHit;
  if (!bodyHit && !safetyHit && !anyAttachmentHit) {
    return {
      intersects: false,
      bodyIntersects: false,
      safetyIntersects: false,
      axis,
      sliceIndex: clampedSlice,
      planeCoord,
    };
  }

  const primary = bodyHit || specialtyHeadHit || safetyHit || anyAttachmentHit;
  const centerProj = projectWorldPointToSliceCoords(primary.centerWorld, spec, d, s, o);
  const collarProj = projectWorldPointToSliceCoords(ep.collar, spec, d, s, o);
  const apexProj = projectWorldPointToSliceCoords(ep.apex, spec, d, s, o);

  const mapPolygon = (pts) => (pts ? pts.map((pt) => projectWorldPointToSliceCoords(pt, spec, d, s, o)) : null);
  const bodyMapped = mapPolygon(bodyHit?.polygonWorld);
  const safetyMapped = mapPolygon(safetyHit?.polygonWorld);

  return {
    intersects: true,
    bodyIntersects: Boolean(bodyHit),
    safetyIntersects: Boolean(safetyHit),
    specialtyHeadIntersects: Boolean(specialtyHeadHit),
    abutmentIntersects: Boolean(abutmentCuffHit || abutmentPostHit),
    healingCapIntersects: Boolean(healingCapHit),
    scanBodyIntersects: Boolean(scanBodyHit),
    crownIntersects: Boolean(crownHit),
    sleeveIntersects: Boolean(sleeveOuterHit),
    mode: primary.mode,
    axis,
    sliceIndex: clampedSlice,
    planeCoord,
    centerWorld: primary.centerWorld,
    centerPx: centerProj.px,
    centerNorm: centerProj.norm,
    collarPx: collarProj.px,
    collarNorm: collarProj.norm,
    apexPx: apexProj.px,
    apexNorm: apexProj.norm,
    rxMm: primary.rMajorMm,
    ryMm: primary.rMinorMm,
    specialtyHeadPolygonWorld: specialtyHeadHit?.polygonWorld || null,
    specialtyHeadAxisSegmentWorld: specialtyHeadAxisWorld,
    abutmentCuffPolygonWorld: abutmentCuffHit?.polygonWorld || null,
    abutmentPostPolygonWorld: abutmentPostHit?.polygonWorld || null,
    prostheticAxisSegmentWorld: prostheticAxisWorld,
    healingCapPolygonWorld: healingCapHit?.polygonWorld || null,
    scanBodyPolygonWorld: scanBodyHit?.polygonWorld || null,
    crownPolygonWorld: crownHit?.polygonWorld || null,
    sleeveOuterPolygonWorld: sleeveOuterHit?.polygonWorld || null,
    sleeveInnerPolygonWorld: sleeveInnerHit?.polygonWorld || null,
    rxPx: primary.rMajorMm / s[spec.uIdx],
    ryPx: primary.rMinorMm / s[spec.vIdx],
    angleRad: primary.angleRad,
    bodyPolygonWorld: bodyHit?.polygonWorld || null,
    bodyPolygonPx: bodyMapped ? bodyMapped.map((p) => p.px) : null,
    bodyPolygonNorm: bodyMapped ? bodyMapped.map((p) => p.norm) : null,
    safetyPolygonWorld: safetyHit?.polygonWorld || null,
    safetyPolygonPx: safetyMapped ? safetyMapped.map((p) => p.px) : null,
    safetyPolygonNorm: safetyMapped ? safetyMapped.map((p) => p.norm) : null,
    axisSegmentWorld: bodyHit?.axisSegmentWorld || safetyHit?.axisSegmentWorld || null,
    axisSegmentPx: (bodyHit?.axisSegmentWorld || safetyHit?.axisSegmentWorld)
      ? (bodyHit?.axisSegmentWorld || safetyHit?.axisSegmentWorld).map((pt) => projectWorldPointToSliceCoords(pt, spec, d, s, o).px)
      : null,
  };
};

// Convert the physical image basis to the existing orthogonal section frame.
export function projectImplantToImageSlice(implant, axis, sliceIndex, imageData) {
  const dimensions = Array.from(imageData.getDimensions());
  const spacing = Array.from(imageData.getSpacing());
  const extent = imageData.getExtent();
  const start = extent ? [extent[0], extent[2], extent[4]] : [0, 0, 0];
  const origin = Array.from(imageData.indexToWorld(start));
  const basis = [0, 1, 2].map((dimension) => {
    const next = [...start];
    next[dimension] += 1;
    return vecScale(vecSub(Array.from(imageData.indexToWorld(next)), origin), 1 / spacing[dimension]);
  });
  if (basis.some((v, i) => !v.every(Number.isFinite) || Math.abs(vecLen(v) - 1) > 1e-6
    || basis.slice(0, i).some((other) => Math.abs(vecDot(v, other)) > 1e-6))) {
    return { intersects: false, bodyIntersects: false };
  }
  const axisSpec = AXIS_SPEC[axis];
  if (!axisSpec) return { intersects: false, bodyIntersects: false };
  const localIndex = sliceIndex - start[axisSpec.fixedIdx];
  const toLocalVector = (vector) => basis.map((unit) => vecDot(vector, unit));
  const toWorldPoint = (point) => basis.reduce(
    (world, unit, index) => vecAdd(world, vecScale(unit, point[index])), origin,
  );
  const endpoints = computeImplantEndpoints(implant);
  const direction = toLocalVector(endpoints.axis);
  const worldMatrix = buildImplantActorUserMatrix({
    center: endpoints.center, axis: endpoints.axis, yawDeg: implant.yawDeg,
  });
  const localMatrix = buildImplantActorUserMatrix({ center: [0, 0, 0], axis: direction });
  const fixtureRight = toLocalVector(Array.from(worldMatrix).slice(0, 3));
  const yawDeg = Math.atan2(
    vecDot(fixtureRight, Array.from(localMatrix).slice(4, 7)),
    vecDot(fixtureRight, Array.from(localMatrix).slice(0, 3)),
  ) * 180 / Math.PI;

  const result = projectImplantToSlice({
    ...implant,
    position: toLocalVector(vecSub(endpoints.center, origin)),
    pitchDeg: undefined,
    rollDeg: undefined,
    direction,
    yawDeg,
  }, axis, localIndex, dimensions, spacing);
  for (const [key, value] of Object.entries(result)) {
    if (!value || !key.endsWith('World')) continue;
    result[key] = key === 'centerWorld' ? toWorldPoint(value) : value.map(toWorldPoint);
  }
  return result;
}

export const distanceBetweenSegments3D = (p1, q1, p2, q2) => {
  const d1 = vecSub(q1, p1);
  const d2 = vecSub(q2, p2);
  const r = vecSub(p1, p2);
  const a = vecDot(d1, d1);
  const e = vecDot(d2, d2);
  const f = vecDot(d2, r);
  let s = 0;
  let t = 0;

  if (a <= EPSILON && e <= EPSILON) {
    return vecLen(r);
  }
  if (a <= EPSILON) {
    t = clampValue(f / e, 0, 1);
  } else {
    const c = vecDot(d1, r);
    if (e <= EPSILON) {
      s = clampValue(-c / a, 0, 1);
    } else {
      const b = vecDot(d1, d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? clampValue((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clampValue(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clampValue((b - c) / a, 0, 1);
      }
    }
  }

  const c1 = vecAdd(p1, vecScale(d1, s));
  const c2 = vecAdd(p2, vecScale(d2, t));
  return vecLen(vecSub(c1, c2));
};

export const distancePointToFiniteCylinder = (point, endpoints) => {
  const rel = vecSub(point, endpoints.center);
  const axial = vecDot(rel, endpoints.axis);
  const halfLen = endpoints.length / 2;
  const dz = Math.max(0, Math.abs(axial) - halfLen);
  const radialVec = vecSub(rel, vecScale(endpoints.axis, axial));
  const radialDist = vecLen(radialVec);
  const dr = Math.max(0, radialDist - endpoints.radius);
  return Math.hypot(dz, dr);
};

const minDistancePolylineToCylinder = (points, endpoints) => {
  if (!Array.isArray(points) || points.length === 0) return null;
  const validPoints = points.filter((p) => Array.isArray(p) && p.length >= 3 && p.slice(0, 3).every(Number.isFinite));
  if (validPoints.length === 0) return null;

  let minDist = Infinity;
  for (let i = 0; i < validPoints.length; i += 1) {
    const d = distancePointToFiniteCylinder(validPoints[i], endpoints);
    if (d < minDist) minDist = d;
    if (i + 1 < validPoints.length) {
      const a = validPoints[i];
      const b = validPoints[i + 1];
      const segLen = vecLen(vecSub(b, a));
      const steps = Math.max(1, Math.min(32, Math.ceil(segLen / 0.25)));
      for (let step = 1; step < steps; step += 1) {
        const t = step / steps;
        const sample = [
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
        ];
        const sd = distancePointToFiniteCylinder(sample, endpoints);
        if (sd < minDist) minDist = sd;
      }
    }
  }
  return Number.isFinite(minDist) ? minDist : null;
};

export const evaluateImplantClinicalClearance = (
  implant,
  allImplants = [],
  nervePoints = [],
  bounds = null,
) => {
  const ep = computeImplantEndpoints(implant);

  let minInterImplantClearanceMm = null;
  let nearestImplantId = null;
  for (const other of Array.isArray(allImplants) ? allImplants : []) {
    if (!other || (implant?.id != null && other.id === implant.id)) continue;
    const otherEp = computeImplantEndpoints(other);
    const axisDist = distanceBetweenSegments3D(ep.collar, ep.apex, otherEp.collar, otherEp.apex);
    const surfaceGap = Math.max(0, axisDist - (ep.radius + otherEp.radius));
    if (minInterImplantClearanceMm === null || surfaceGap < minInterImplantClearanceMm) {
      minInterImplantClearanceMm = surfaceGap;
      nearestImplantId = other.id ?? null;
    }
  }

  const minNerveClearanceMm = minDistancePolylineToCylinder(nervePoints, ep);

  let outOfBounds = false;
  if (Array.isArray(bounds) && bounds.length >= 6 && bounds.slice(0, 6).every(Number.isFinite)) {
    const margin = 0.5;
    for (let k = 0; k < 3; k += 1) {
      const diskExtent = ep.safetyRadius * Math.sqrt(Math.max(0, 1 - ep.axis[k] * ep.axis[k]));
      const lo = Math.min(ep.safetyCollar[k], ep.safetyApex[k]) - diskExtent;
      const hi = Math.max(ep.safetyCollar[k], ep.safetyApex[k]) + diskExtent;
      if (lo < bounds[k * 2] + margin || hi > bounds[k * 2 + 1] - margin) {
        outOfBounds = true;
        break;
      }
    }
  }

  const hasInterImplantWarning = minInterImplantClearanceMm !== null
    && minInterImplantClearanceMm < INTER_IMPLANT_WARNING_MM;
  const hasNerveWarning = minNerveClearanceMm !== null
    && minNerveClearanceMm < NERVE_CLEARANCE_WARNING_MM;
  const hasCollision = minInterImplantClearanceMm !== null && minInterImplantClearanceMm <= 0.05;
  const hasAnyWarning = hasInterImplantWarning || hasNerveWarning || outOfBounds;

  const severity = (hasCollision || hasNerveWarning)
    ? 'danger'
    : (hasInterImplantWarning || outOfBounds ? 'warning' : 'safe');

  return {
    implantId: implant?.id ?? null,
    minInterImplantClearanceMm: minInterImplantClearanceMm === null
      ? null
      : Number(minInterImplantClearanceMm.toFixed(2)),
    nearestImplantId,
    hasInterImplantWarning,
    hasCollision,
    minNerveClearanceMm: minNerveClearanceMm === null
      ? null
      : Number(minNerveClearanceMm.toFixed(2)),
    hasNerveWarning,
    outOfBounds,
    hasAnyWarning,
    severity,
  };
};

export const applyMprImplantTranslation = (implant, deltaWorld = [0, 0, 0]) => {
  const normalized = normalizeImplant(implant);
  const dx = Number(deltaWorld?.[0]) || 0;
  const dy = Number(deltaWorld?.[1]) || 0;
  const dz = Number(deltaWorld?.[2]) || 0;
  return normalizeImplant({
    ...normalized,
    position: [
      normalized.position[0] + dx,
      normalized.position[1] + dy,
      normalized.position[2] + dz,
    ],
  });
};

export const applyMprImplantRotation = (implant, axisKey, deltaDeg = 0) => {
  const normalized = normalizeImplant(implant);
  const epBefore = computeImplantEndpoints(normalized);
  const collarPivot = epBefore.collar;
  const halfLen = normalized.length / 2;
  const step = Number(deltaDeg) || 0;
  const key = String(axisKey || '').toLowerCase();

  let nextPitch = normalized.pitchDeg || 0;
  let nextRoll = normalized.rollDeg || 0;
  if (key === 'coronal') {
    nextRoll = clampValue(nextRoll + step, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
  } else if (key === 'sagittal') {
    nextPitch = clampValue(nextPitch + step, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
  } else {
    return normalized;
  }

  const nextAxis = implantDirectionFromAngles(nextPitch, nextRoll);
  const nextCenter = [
    collarPivot[0] + nextAxis[0] * halfLen,
    collarPivot[1] + nextAxis[1] * halfLen,
    collarPivot[2] + nextAxis[2] * halfLen,
  ];
  return normalizeImplant({
    ...normalized,
    position: nextCenter,
    pitchDeg: nextPitch,
    rollDeg: nextRoll,
    direction: nextAxis,
  });
};

export const applyMprImplantApexDrag = (implant, targetApexWorld) => {
  const normalized = normalizeImplant(implant);
  if (!Array.isArray(targetApexWorld) || targetApexWorld.length < 3 || !targetApexWorld.every(Number.isFinite)) {
    return normalized;
  }
  const epBefore = computeImplantEndpoints(normalized);
  const collarPivot = epBefore.collar;
  const dx = targetApexWorld[0] - collarPivot[0];
  const dy = targetApexWorld[1] - collarPivot[1];
  const dz = targetApexWorld[2] - collarPivot[2];
  if (Math.hypot(dx, dy, dz) < 1e-4) return normalized;

  const rawAxis = normalizeVector3([dx, dy, dz], epBefore.axis);
  const derived = implantAnglesFromDirection(rawAxis);
  const nextPitch = clampValue(derived.pitchDeg, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
  const nextRoll = clampValue(derived.rollDeg, -MAX_IMPLANT_TILT_DEG, MAX_IMPLANT_TILT_DEG);
  const nextAxis = implantDirectionFromAngles(nextPitch, nextRoll);
  const halfLen = normalized.length / 2;
  return normalizeImplant({
    ...normalized,
    position: [
      collarPivot[0] + nextAxis[0] * halfLen,
      collarPivot[1] + nextAxis[1] * halfLen,
      collarPivot[2] + nextAxis[2] * halfLen,
    ],
    pitchDeg: nextPitch,
    rollDeg: nextRoll,
    direction: nextAxis,
  });
};

export const computeImplantFocusWorldPoint = (implant, target = 'center') => {
  const ep = computeImplantEndpoints(implant);
  const mode = String(target || 'center').toLowerCase();
  if (mode === 'collar') return ep.collar;
  if (mode === 'apex') return ep.apex;
  return ep.center;
};

export const computeImplantAlignedPlaneBasis = (implant, planeMode = 'longitudinal_x') => {
  const ep = computeImplantEndpoints(implant);
  const axis = normalizeVector3(ep.axis, [0, 0, -1]);
  const ref = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const t1 = normalizeVector3(cross(axis, ref), [1, 0, 0]);
  const t2 = normalizeVector3(cross(axis, t1), [0, 1, 0]);
  const mode = String(planeMode || 'longitudinal_x').toLowerCase();
  if (mode === 'cross_section') {
    return { origin: ep.center, uAxis: t1, vAxis: t2, normal: axis };
  }
  if (mode === 'longitudinal_y') {
    return { origin: ep.center, uAxis: t2, vAxis: axis, normal: t1 };
  }
  return { origin: ep.center, uAxis: t1, vAxis: axis, normal: t2 };
};

export const sampleObliqueSlicePlane = (
  imageData,
  planeBasis,
  { widthPx = 180, heightPx = 180, fovMm = 36, offsetAlongNormalMm = 0 } = {},
) => {
  if (!imageData || !planeBasis?.origin || !planeBasis?.uAxis || !planeBasis?.vAxis || !planeBasis?.normal) {
    return null;
  }
  const scalarsObj = imageData.getPointData?.()?.getScalars?.();
  const data = scalarsObj?.getData?.();
  const dims = imageData.getDimensions?.();
  const extent = imageData.getExtent?.() || [0, (dims?.[0] || 1) - 1, 0, (dims?.[1] || 1) - 1, 0, (dims?.[2] || 1) - 1];
  if (!data || !dims || dims[0] < 2 || dims[1] < 2 || dims[2] < 2) return null;

  const nx = dims[0];
  const ny = dims[1];
  const nxy = nx * ny;
  const ex0 = extent[0];
  const ex1 = extent[1];
  const ey0 = extent[2];
  const ey1 = extent[3];
  const ez0 = extent[4];
  const ez1 = extent[5];

  const w = Math.max(16, Math.round(widthPx));
  const h = Math.max(16, Math.round(heightPx));
  const out = new Float32Array(w * h);
  const { origin, uAxis, vAxis, normal } = planeBasis;
  const planeOrigin = [
    origin[0] + normal[0] * offsetAlongNormalMm,
    origin[1] + normal[1] * offsetAlongNormalMm,
    origin[2] + normal[2] * offsetAlongNormalMm,
  ];
  const halfFov = fovMm / 2;
  const worldPt = [0, 0, 0];
  let minVal = Infinity;
  let maxVal = -Infinity;

  for (let py = 0; py < h; py += 1) {
    const v = ((py / (h - 1)) * 2 - 1) * halfFov;
    for (let px = 0; px < w; px += 1) {
      const u = ((px / (w - 1)) * 2 - 1) * halfFov;
      worldPt[0] = planeOrigin[0] + uAxis[0] * u + vAxis[0] * v;
      worldPt[1] = planeOrigin[1] + uAxis[1] * u + vAxis[1] * v;
      worldPt[2] = planeOrigin[2] + uAxis[2] * u + vAxis[2] * v;

      const idx = imageData.worldToIndex(worldPt);
      const ix = idx[0];
      const iy = idx[1];
      const iz = idx[2];
      let val = 0;
      if (ix >= ex0 && ix <= ex1 && iy >= ey0 && iy <= ey1 && iz >= ez0 && iz <= ez1) {
        const lx = ix - ex0;
        const ly = iy - ey0;
        const lz = iz - ez0;
        const x0 = Math.min(Math.floor(lx), nx - 2);
        const y0 = Math.min(Math.floor(ly), ny - 2);
        const z0 = Math.min(Math.floor(lz), dims[2] - 2);
        const fx = lx - x0;
        const fy = ly - y0;
        const fz = lz - z0;
        const base = z0 * nxy + y0 * nx + x0;
        const c000 = data[base];
        const c100 = data[base + 1];
        const c010 = data[base + nx];
        const c110 = data[base + nx + 1];
        const c001 = data[base + nxy];
        const c101 = data[base + nxy + 1];
        const c011 = data[base + nxy + nx];
        const c111 = data[base + nxy + nx + 1];
        const c00 = c000 + (c100 - c000) * fx;
        const c10 = c010 + (c110 - c010) * fx;
        const c01 = c001 + (c101 - c001) * fx;
        const c11 = c011 + (c111 - c011) * fx;
        const c0 = c00 + (c10 - c00) * fy;
        const c1 = c01 + (c11 - c01) * fy;
        val = c0 + (c1 - c0) * fz;
      }
      out[py * w + px] = val;
      if (val < minVal) minVal = val;
      if (val > maxVal) maxVal = val;
    }
  }

  return { widthPx: w, heightPx: h, scalars: out, min: minVal, max: maxVal, planeOrigin, fovMm };
};
