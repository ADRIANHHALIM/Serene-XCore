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

// Keep comparisons in mm at full precision. Avoid rounding across either HUD boundary.
export function formatNerveClearanceMm(mm) {
  if (mm > 0 && mm < 0.05) return '<0.05';
  const rounded = mm.toFixed(1);
  if (mm < NERVE_CLEARANCE_DANGER_MM && Number(rounded) >= NERVE_CLEARANCE_DANGER_MM) {
    return Number(mm.toFixed(3)) >= NERVE_CLEARANCE_DANGER_MM ? '<2.0' : mm.toFixed(3);
  }
  return rounded;
}

export function prepareClearanceCanals(canals) {
  return (Array.isArray(canals) ? canals : [])
    .map(normalizeNerveCanal)
    .filter(c => c.points.length >= 2)
    .map(c => ({ ...c, sampledCenterline: sampleNerveCanalCenterline(c.points, { samplesPerSegment: 18 }) }));
}

// Split at profile transitions. Include the limiting radius on both sides of
// shoulders (notably the narrower dome at threadEndZ).
function profileIntervals(spec) {
  const { collarHeight, threadStartZ, threadEndZ, length, geometryType } = spec;
  const bevel = Math.min(0.18, collarHeight * 0.22);
  const knots = [0, bevel, collarHeight, threadStartZ, threadEndZ, length];
  // Subdivide the non-linear tulip flare before local minimization.
  if (geometryType === 'tissue_level') {
    for (let i = 1; i < 16; i++) knots.push(bevel + (collarHeight - bevel) * i / 16);
  }
  knots.sort((a, b) => a - b);
  const intervals = [];
  const profile = z => evaluateImplantProfileRadiusMm(z, spec);
  for (let i = 1; i < knots.length; i++) {
    const lo = knots[i - 1], hi = knots[i];
    if (hi <= lo) continue;
    const radius = z => z === threadEndZ && hi === threadEndZ
      ? Math.max(profile(z), profile(z - 1e-10)) : profile(z);
    intervals.push({ lo, hi, radius });
  }
  // The production helical crest can extend beyond the smooth taper.
  // Bound every azimuth with a linear core + full crest, fading at the tip.
  if (['tapered', 'mini', 'zygomatic'].includes(geometryType)) {
    const fade = spec.threadPitch * 0.65;
    const split = Math.max(threadStartZ, threadEndZ - fade);
    const radius = z => spec.coreRadius + (spec.apexCoreRadius - spec.coreRadius)
      * ((z - threadStartZ) / (threadEndZ - threadStartZ))
      + spec.threadDepth * Math.min(1, (threadEndZ - z) / fade);
    intervals.push({ lo: threadStartZ, hi: split, radius }, { lo: split, hi: threadEndZ, radius });
  }
  return intervals.map(part => ({
    ...part, maxRadius: Math.max(part.radius(part.lo), part.radius(part.hi)),
  }));
}

// Minimize distance from a canal segment to the union of implant cross-section
// disks. For fixed z, squared distance to a disk is convex along the segment.
function closestProfileHit(a, b, collar, axis, intervals, limit) {
  const offset = sub3(a, collar), direction = sub3(b, a);
  const z0 = dot3(offset, axis), dz = dot3(direction, axis);
  const radial = sub3(offset, scale3(axis, z0));
  const delta = sub3(direction, scale3(axis, dz));
  const rr = dot3(radial, radial), rd = dot3(radial, delta), dd = dot3(delta, delta);
  const rho = t => Math.sqrt(Math.max(0, rr + t * (2 * rd + t * dd)));
  const minR = rho(dd ? clamp(-rd / dd, 0, 1) : 0);
  const minZ = Math.min(z0, z0 + dz), maxZ = Math.max(z0, z0 + dz);
  let best = null;
  for (const { lo, hi, radius, maxRadius } of intervals) {
    const lower = Math.hypot(Math.max(0, minR - maxRadius), Math.max(0, lo - maxZ, minZ - hi));
    if (lower > limit + 1e-10) continue;
    function distance(z) {
      const r = radius(z);
      function slope(t) {
        const d = rho(t);
        return (z0 + t * dz - z) * dz + (d > r ? (1 - r / d) * (rd + t * dd) : 0);
      }
      let t = 0;
      if (slope(0) < 0) {
        t = 1;
        if (slope(1) > 0) {
          let left = 0, right = 1;
          for (let i = 0; i < 40; i++) {
            t = (left + right) / 2;
            if (slope(t) < 0) left = t;
            else right = t;
          }
        }
      }
      const d = Math.hypot(z0 + t * dz - z, Math.max(0, rho(t) - r));
      if (d < limit) {
        best = { z, r, t, d };
        limit = d;
      }
      return d;
    }
    distance(lo);
    distance(hi);
    // Golden-section search on each smooth span, including the elliptical apex.
    let left = lo, right = hi;
    const ratio = (Math.sqrt(5) - 1) / 2;
    let x = right - ratio * (right - left), y = left + ratio * (right - left);
    let dx = distance(x), dy = distance(y);
    while (right - left > 1e-10 && limit > 0) {
      if (dx <= dy) {
        right = y; y = x; dy = dx;
        x = right - ratio * (right - left);
        dx = distance(x);
      } else {
        left = x; x = y; dx = dy;
        y = left + ratio * (right - left);
        dy = distance(y);
      }
    }
  }
  if (!best) return null;
  const { z, r, t, d } = best;
  const implantAxisPoint = add3(collar, scale3(axis, z));
  const nerveCenterPoint = add3(a, scale3(direction, t));
  const v = add3(radial, scale3(delta, t));
  const implantSurfacePoint = add3(implantAxisPoint, scale3(v, Math.min(1, r / (len3(v) || 1))));
  return { implantAxisPoint, nerveCenterPoint, implantSurfacePoint, implantRadiusMm: r, d };
}

export const computeImplantToNerveCanalClearance = (implant, nerveCanals = [], options = {}) => {
  if (!implant || !Array.isArray(nerveCanals) || !nerveCanals.length) return null;
  const threshold = Number.isFinite(Number(options.dangerThresholdMm))
    ? Number(options.dangerThresholdMm) : NERVE_CLEARANCE_DANGER_MM;
  const { spec, collar, axis } = computeImplantEndpoints(implant);
  const intervals = profileIntervals(spec);
  let best = null;
  for (const [index, raw] of nerveCanals.entries()) {
    const canal = normalizeNerveCanal(raw, index);
    if (canal.points.length < 2) continue;
    const line = Array.isArray(raw.sampledCenterline) && raw.sampledCenterline.length >= 2
      ? raw.sampledCenterline : sampleNerveCanalCenterline(canal.points, { samplesPerSegment: 18 });
    const radius = canal.diameterMm / 2;
    for (let i = 1; i < line.length; i++) {
      const limit = best ? best.rawSurfaceDistanceMm + radius : Infinity;
      if (limit <= 0) break;
      const hit = closestProfileHit(line[i - 1], line[i], collar, axis, intervals, limit);
      if (!hit) continue;
      const { d, nerveCenterPoint, implantSurfacePoint, implantAxisPoint, implantRadiusMm } = hit;
      const rawSurfaceDistanceMm = d - radius;
      const isDanger = rawSurfaceDistanceMm < threshold;
      best = {
        canalId: canal.id, canalLabel: canal.label,
        rawSurfaceDistanceMm, clearanceMm: Math.max(0, rawSurfaceDistanceMm),
        centerlineDistanceMm: len3(sub3(nerveCenterPoint, implantAxisPoint)),
        nerveRadiusMm: radius, implantRadiusMm, implantAxisPoint, nerveCenterPoint, implantSurfacePoint,
        nerveSurfacePoint: d <= radius ? [...implantSurfacePoint]
          : add3(nerveCenterPoint, scale3(sub3(implantSurfacePoint, nerveCenterPoint), radius / d)),
        isIntersecting: rawSurfaceDistanceMm <= 0,
        isDanger, severity: isDanger ? 'danger' : 'safe',
      };
    }
  }
  return best;
};

export const evaluateAllImplantsNerveClearance = (implants = [], nerveCanals = [], options = {}) => {
  const byId = {};
  const dangerIds = [];
  if (!Array.isArray(implants) || implants.length === 0) {
    return { byId, dangerIds };
  }

  const preSampledCanals = prepareClearanceCanals(nerveCanals);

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

export const auditTracedCanalVerification = (canal) => {
  const pts = Array.isArray(canal?.points) ? canal.points : [];
  if (pts.length === 0) {
    return { status: 'UNKNOWN', pointCount: 0, lengthMm: 0, clearanceReliable: false };
  }
  const hasInvalidPoint = pts.some(
    (p) => !Array.isArray(p) || p.length < 3 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2]),
  );
  if (pts.length < 2 || hasInvalidPoint) {
    return { status: 'INVALID', pointCount: pts.length, lengthMm: 0, clearanceReliable: false };
  }
  let lengthMm = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    lengthMm += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  if (!Number.isFinite(lengthMm) || lengthMm < 1.0) {
    return { status: 'INVALID', pointCount: pts.length, lengthMm: Number((lengthMm || 0).toFixed(2)), clearanceReliable: false };
  }
  const verified = Boolean(canal?.verified);
  return {
    status: verified ? 'VERIFIED' : 'UNVERIFIED',
    pointCount: pts.length,
    lengthMm: Number(lengthMm.toFixed(2)),
    clearanceReliable: verified,
  };
};
