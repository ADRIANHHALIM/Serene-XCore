import { computeImplantEndpoints } from './implantMprMath.mjs';
import { evaluateImplantProfileRadiusMm } from './implantGeometry.mjs';
import {
  normalizeNerveCanal,
  sampleNerveCanalCenterline,
} from './nerveCanalGeometry.mjs';

export const NERVE_CLEARANCE_DANGER_MM = 2.0;

const EPSILON = 1e-6;
const TWO_PI = Math.PI * 2;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (v, s) => [v[0] * s, v[1] * s, v[2] * s];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len3 = (v) => Math.hypot(v[0], v[1], v[2]);

/**
 * Analytical closest points between 3D line segments [a0, a1] and [b0, b1].
 * Returns { pointA, pointB, s, t, distance }.
 */
export const closestPointsBetweenSegments3D = (a0, a1, b0, b1) => {
  const d1 = sub3(a1, a0);
  const d2 = sub3(b1, b0);
  const r = sub3(a0, b0);
  const a = dot3(d1, d1);
  const e = dot3(d2, d2);
  const f = dot3(d2, r);

  let s = 0;
  let t = 0;

  if (a <= EPSILON && e <= EPSILON) {
    return {
      pointA: [...a0],
      pointB: [...b0],
      s: 0,
      t: 0,
      distance: len3(sub3(a0, b0)),
    };
  }
  if (a <= EPSILON) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = dot3(d1, r);
    if (e <= EPSILON) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = dot3(d1, d2);
      const denom = a * e - b * b;
      s = denom > EPSILON ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  const pointA = add3(a0, scale3(d1, s));
  const pointB = add3(b0, scale3(d2, t));
  return {
    pointA,
    pointB,
    s,
    t,
    distance: len3(sub3(pointA, pointB)),
  };
};

/**
 * Computes exact surface-to-surface minimum distance (mm) from an implant fixture
 * (entire body + rounded apex) to all active 3D mandibular nerve canals (IAN).
 *
 * Surface distance = max(0, centerlineDistance - implantRadiusAtPoint - nerveRadius).
 * Also returns the exact world-space nearest points on the implant surface and nerve surface
 * for real-time 3D/HUD dimension lines and `< 2.0 mm` danger alerts.
 */
export const computeImplantToNerveCanalClearance = (implant, nerveCanals = [], options = {}) => {
  if (!implant || !Array.isArray(nerveCanals) || nerveCanals.length === 0) {
    return null;
  }

  const dangerThresholdMm = Number.isFinite(Number(options.dangerThresholdMm))
    ? Number(options.dangerThresholdMm)
    : NERVE_CLEARANCE_DANGER_MM;

  const ep = computeImplantEndpoints(implant);
  const spec = ep.spec;
  const collar = ep.collar;
  const apex = ep.apex;
  const axis = ep.axis;
  const lengthMm = Math.max(ep.length, EPSILON);
  const threadEndFrac = clamp((spec.threadEndZ ?? lengthMm * 0.9) / lengthMm, 0.5, 0.98);
  const threadEndPt = add3(collar, scale3(axis, lengthMm * threadEndFrac));

  // Precompute sample rings along collar -> rounded apex so lateral, oblique, and apical clearances
  // are evaluated against the true outer surface of tapered, cylindrical, tissue-level, mini, and zygomatic fixtures.
  const axialSamples = [0, 0.12, 0.25, 0.4, 0.55, 0.7, 0.82, threadEndFrac, (threadEndFrac + 1) * 0.5, 1.0];

  const evaluateRingAtFraction = (frac, segA, segB, canal, nerveRadius) => {
    const zFromCollar = clamp(frac, 0, 1) * lengthMm;
    const axisPt = add3(collar, scale3(axis, zFromCollar));
    const implantRadius = zFromCollar >= lengthMm - 1e-4 ? 0 : evaluateImplantProfileRadiusMm(zFromCollar, spec);

    const hit = closestPointsBetweenSegments3D(axisPt, axisPt, segA, segB);
    const nerveCenter = hit.pointB;
    const delta = sub3(nerveCenter, axisPt);
    const axialComp = dot3(delta, axis);
    const radialVec = sub3(delta, scale3(axis, axialComp));
    const radialLen = len3(radialVec);

    // Closest point on the implant outer circumference disk at height zFromCollar
    const radialStep = implantRadius > EPSILON && radialLen > EPSILON
      ? Math.min(implantRadius, radialLen)
      : 0;
    const implantSurfacePoint = radialStep > 0
      ? add3(axisPt, scale3(radialVec, radialStep / radialLen))
      : [...axisPt];

    const surfToCenterVec = sub3(nerveCenter, implantSurfacePoint);
    const surfToCenterDist = len3(surfToCenterVec);
    const rawSurfaceDistance = surfToCenterDist - nerveRadius;
    const surfaceDistanceMm = Math.max(0, rawSurfaceDistance);

    const nerveSurfacePoint = surfToCenterDist > EPSILON
      ? sub3(nerveCenter, scale3(surfToCenterVec, Math.min(nerveRadius, surfToCenterDist) / surfToCenterDist))
      : [...nerveCenter];

    return {
      canalId: canal.id,
      canalLabel: canal.label,
      clearanceMm: Number(surfaceDistanceMm.toFixed(2)),
      rawSurfaceDistanceMm: rawSurfaceDistance,
      centerlineDistanceMm: Number(hit.distance.toFixed(2)),
      nerveRadiusMm: nerveRadius,
      implantRadiusMm: Number(implantRadius.toFixed(2)),
      implantAxisPoint: axisPt,
      nerveCenterPoint: nerveCenter,
      implantSurfacePoint,
      nerveSurfacePoint,
      isIntersecting: rawSurfaceDistance <= 0,
      isDanger: surfaceDistanceMm < dangerThresholdMm,
      severity: surfaceDistanceMm < dangerThresholdMm ? 'danger' : 'safe',
    };
  };

  let best = null;
  const consider = (candidate) => {
    if (!best || candidate.rawSurfaceDistanceMm < best.rawSurfaceDistanceMm) {
      best = candidate;
    }
  };

  for (const rawCanal of nerveCanals) {
    const canal = normalizeNerveCanal(rawCanal);
    if (!canal.visible || canal.points.length < 2) continue;

    const nerveRadius = canal.diameterMm * 0.5;
    const centerline = Array.isArray(rawCanal?.sampledCenterline) && rawCanal.sampledCenterline.length >= 2
      ? rawCanal.sampledCenterline
      : sampleNerveCanalCenterline(canal.points, { samplesPerSegment: 8 });

    if (centerline.length < 2) continue;

    for (let i = 0; i < centerline.length - 1; i += 1) {
      const segA = centerline[i];
      const segB = centerline[i + 1];

      // Continuous closest fraction along cylindrical/threaded body [collar -> threadEnd]
      const bodyHit = closestPointsBetweenSegments3D(collar, threadEndPt, segA, segB);
      consider(evaluateRingAtFraction(bodyHit.s * threadEndFrac, segA, segB, canal, nerveRadius));

      // Evaluate discrete axial rings including collar flare and hemispherical apex tip
      for (let k = 0; k < axialSamples.length; k += 1) {
        consider(evaluateRingAtFraction(axialSamples[k], segA, segB, canal, nerveRadius));
      }
    }
  }

  return best;
};

/**
 * Computes live nerve clearance map for all placed implants (fast enough for 60 FPS drag).
 */
export const evaluateAllImplantsNerveClearance = (implants = [], nerveCanals = [], options = {}) => {
  const byId = {};
  const dangerIds = [];
  if (!Array.isArray(implants) || implants.length === 0) {
    return { byId, dangerIds };
  }

  // Pre-sample visible canal centerlines once per frame so N implants x M segments stays < 0.1 ms
  const preSampledCanals = (Array.isArray(nerveCanals) ? nerveCanals : [])
    .map((c) => {
      const norm = normalizeNerveCanal(c);
      if (!norm.visible || norm.points.length < 2) return null;
      return {
        ...norm,
        sampledCenterline: sampleNerveCanalCenterline(norm.points, { samplesPerSegment: 8 }),
      };
    })
    .filter(Boolean);

  if (preSampledCanals.length === 0) {
    return { byId, dangerIds };
  }

  for (const implant of implants) {
    if (!implant?.id) continue;
    const res = computeImplantToNerveCanalClearance(implant, preSampledCanals, options);
    if (res) {
      byId[implant.id] = res;
      if (res.isDanger) dangerIds.push(implant.id);
    }
  }

  return { byId, dangerIds };
};

const AXIS_SPEC = Object.freeze({
  axial: { planeDim: 2, uDim: 0, vDim: 1, normal: [0, 0, 1] },
  coronal: { planeDim: 1, uDim: 0, vDim: 2, normal: [0, 1, 0] },
  sagittal: { planeDim: 0, uDim: 1, vDim: 2, normal: [1, 0, 0] },
});

/**
 * Projects a 3D mandibular nerve canal (IAN) onto an MPR slice plane (`axial`, `coronal`, `sagittal`).
 * Produces:
 * - `crossSections`: exact elliptical cross-section polygons (world mm) where the tube pierces the plane
 * - `nearSlicePaths`: thin centerline guide polylines within `±nearToleranceMm` of the slice
 * - `controlPoints`: user control points with distance to the slice plane for interactive MPR dragging
 */
export const projectNerveCanalToSlice = (
  canal,
  axis,
  sliceIndex,
  dims,
  spacing,
  origin,
  options = {},
) => {
  const norm = normalizeNerveCanal(canal);
  const spec = AXIS_SPEC[axis] || AXIS_SPEC.axial;
  if (!norm.visible || !dims || !spacing || !origin || norm.points.length === 0) {
    return {
      canalId: norm.id,
      label: norm.label,
      color: norm.color,
      diameterMm: norm.diameterMm,
      crossSections: [],
      nearSlicePaths: [],
      controlPoints: [],
      intersects: false,
    };
  }

  const maxIdx = Math.max((Number(dims[spec.planeDim]) || 1) - 1, 0);
  const clampedIdx = clamp(Math.round(Number(sliceIndex) || 0), 0, maxIdx);
  const planeCoord = (Number(origin[spec.planeDim]) || 0) + clampedIdx * (Number(spacing[spec.planeDim]) || 1);
  const radius = norm.diameterMm * 0.5;
  const nearToleranceMm = Number.isFinite(Number(options.nearToleranceMm))
    ? Number(options.nearToleranceMm)
    : Math.max(radius + 3.5, 5.0);

  const controlPoints = norm.points.map((pt, index) => {
    const distMm = Math.abs(pt[spec.planeDim] - planeCoord);
    return {
      index,
      worldPoint: pt,
      distanceToPlaneMm: Number(distMm.toFixed(2)),
      isNearSlice: distMm <= Math.max(radius + 2.5, 4.0),
    };
  });

  if (norm.points.length < 2) {
    return {
      canalId: norm.id,
      label: norm.label,
      color: norm.color,
      diameterMm: norm.diameterMm,
      crossSections: [],
      nearSlicePaths: [],
      controlPoints,
      intersects: controlPoints.some((cp) => cp.isNearSlice),
    };
  }

  const centerline = sampleNerveCanalCenterline(norm.points, { samplesPerSegment: 10 });
  const crossSections = [];
  const nearSlicePaths = [];

  // 1. Collect contiguous near-slice projection polylines
  let currentRun = [];
  for (let i = 0; i < centerline.length; i += 1) {
    const pt = centerline[i];
    const d = Math.abs(pt[spec.planeDim] - planeCoord);
    if (d <= nearToleranceMm) {
      const projected = [...pt];
      projected[spec.planeDim] = planeCoord;
      currentRun.push(projected);
    } else if (currentRun.length >= 2) {
      nearSlicePaths.push(currentRun);
      currentRun = [];
    } else {
      currentRun = [];
    }
  }
  if (currentRun.length >= 2) {
    nearSlicePaths.push(currentRun);
  }

  // 2. Find exact tube-plane intersections (and grazing intersections within radius)
  const buildEllipsePolygonOnPlane = (centerPt, tangent, effectiveRadius) => {
    const tNorm = len3(tangent) > EPSILON ? scale3(tangent, 1 / len3(tangent)) : [0, 0, 1];
    const cosAlpha = Math.abs(dot3(tNorm, spec.normal));
    const minorR = effectiveRadius;
    const majorR = Math.min(effectiveRadius / Math.max(cosAlpha, 0.28), effectiveRadius * 3.0);

    // Major axis direction lies along tangent projected onto the slice plane
    let majorU = tNorm[spec.uDim];
    let majorV = tNorm[spec.vDim];
    const projLen = Math.hypot(majorU, majorV);
    if (projLen > 1e-4) {
      majorU /= projLen;
      majorV /= projLen;
    } else {
      majorU = 1;
      majorV = 0;
    }
    const minorU = -majorV;
    const minorV = majorU;

    const segments = 24;
    const polygonWorld = [];
    for (let k = 0; k < segments; k += 1) {
      const theta = (k / segments) * TWO_PI;
      const du = Math.cos(theta) * majorR * majorU + Math.sin(theta) * minorR * minorU;
      const dv = Math.cos(theta) * majorR * majorV + Math.sin(theta) * minorR * minorV;
      const worldPt = [0, 0, 0];
      worldPt[spec.planeDim] = planeCoord;
      worldPt[spec.uDim] = centerPt[spec.uDim] + du;
      worldPt[spec.vDim] = centerPt[spec.vDim] + dv;
      polygonWorld.push(worldPt);
    }
    return {
      centerWorld: centerPt,
      minorRadiusMm: Number(minorR.toFixed(2)),
      majorRadiusMm: Number(majorR.toFixed(2)),
      polygonWorld,
    };
  };

  for (let i = 0; i < centerline.length - 1; i += 1) {
    const p0 = centerline[i];
    const p1 = centerline[i + 1];
    const d0 = p0[spec.planeDim] - planeCoord;
    const d1 = p1[spec.planeDim] - planeCoord;

    if ((d0 <= 0 && d1 >= 0) || (d0 >= 0 && d1 <= 0)) {
      const denom = d1 - d0;
      const t = Math.abs(denom) > EPSILON ? clamp(-d0 / denom, 0, 1) : 0.5;
      const hitCenter = [
        p0[0] + (p1[0] - p0[0]) * t,
        p0[1] + (p1[1] - p0[1]) * t,
        p0[2] + (p1[2] - p0[2]) * t,
      ];
      hitCenter[spec.planeDim] = planeCoord;
      // Avoid duplicate cross-sections when centerline lies almost inside the slice plane
      const lastHit = crossSections[crossSections.length - 1];
      if (!lastHit || len3(sub3(hitCenter, lastHit.centerWorld)) > radius * 0.8) {
        crossSections.push(buildEllipsePolygonOnPlane(hitCenter, sub3(p1, p0), radius));
      }
    }
  }

  // If the canal runs nearly parallel inside the slice within ±radius without crossing sign,
  // place cross-section markers at local closest points so the tube remains visibly demarcated.
  if (crossSections.length === 0) {
    let bestDist = Infinity;
    let bestIdx = -1;
    for (let i = 0; i < centerline.length; i += 1) {
      const d = Math.abs(centerline[i][spec.planeDim] - planeCoord);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestDist < radius) {
      const chordRadius = Math.sqrt(Math.max(radius * radius - bestDist * bestDist, 0.04));
      const pPrev = centerline[Math.max(0, bestIdx - 1)];
      const pNext = centerline[Math.min(centerline.length - 1, bestIdx + 1)];
      const hitCenter = [...centerline[bestIdx]];
      hitCenter[spec.planeDim] = planeCoord;
      crossSections.push(buildEllipsePolygonOnPlane(hitCenter, sub3(pNext, pPrev), chordRadius));
    }
  }

  return {
    canalId: norm.id,
    label: norm.label,
    color: norm.color,
    diameterMm: norm.diameterMm,
    crossSections,
    nearSlicePaths,
    controlPoints,
    intersects: crossSections.length > 0 || nearSlicePaths.length > 0 || controlPoints.some((cp) => cp.isNearSlice),
  };
};

/**
 * Scales bone-range opacity control points for Translucent Bone mode without mutating
 * baseline transfer function points, color LUT, lighting, or volumeMapperQuality.
 * When `enabled === false`, returns the baseline points unchanged.
 */
export const scaleOpacityPointsForTranslucentBone = (opacityPoints = [], enabled = false) => {
  if (!Array.isArray(opacityPoints) || opacityPoints.length === 0) return [];
  if (!enabled) {
    return opacityPoints.map(([v, a]) => [v, a]);
  }

  // Identify scalar range of non-zero opacity points so cortical bone scales to ~0.25
  // while dense enamel at the top of the curve remains slightly more legible (~0.52).
  const activeValues = opacityPoints.filter(([, a]) => Number(a) > 0.01).map(([v]) => Number(v));
  const minActive = activeValues.length > 0 ? Math.min(...activeValues) : 0;
  const maxActive = activeValues.length > 0 ? Math.max(...activeValues) : 1;
  const span = Math.max(maxActive - minActive, EPSILON);

  return opacityPoints.map(([v, a]) => {
    const val = Number(v);
    const alpha = Number(a);
    if (!Number.isFinite(alpha) || alpha <= 0.001) return [val, alpha];
    const u = clamp((val - minActive) / span, 0, 1);
    // Smooth ramp: 0.24 across cortical/trabecular bone -> up to 0.50 at high-density enamel peak
    const enamelBoost = u > 0.65 ? Math.pow((u - 0.65) / 0.35, 1.5) * 0.26 : 0;
    const factor = 0.24 + enamelBoost;
    return [val, Number(clamp(alpha * factor, 0, 1).toFixed(4))];
  });
};
