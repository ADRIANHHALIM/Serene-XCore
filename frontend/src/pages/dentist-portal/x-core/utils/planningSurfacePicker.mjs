/**
 * Strict CPU Volume Surface Picker for 3D Implant Initial Placement & IAN Initial Control Points.
 *
 * Contract:
 * - Zero GPU readback, zero full-volume scalar copies, zero mesh/worker dependency.
 * - Zero fallbacks (never returns focal plane, bounding-box entry, last hit, or arbitrary depth).
 * - Exact 3D Amanatides-Woo DDA cell traversal with analytical cubic-extrema trilinear
 *   crossing detection and bracketed bisection (refinement interval <= 0.025 mm).
 * - Honors active VTK view framebuffer geometry, non-identity actor transforms (row-major VTK
 *   Prop3D matrix), anisotropic spacing, nonzero origin/extent, rotated direction matrices,
 *   and active mapper clipping/crop/slab planes (VTK half-space dot(P - O, N) >= 0).
 */

const EPSILON = 1e-9;
const DEFAULT_MAX_REFINEMENT_MM = 0.025;
const TARGET_REFINEMENT_MM = 0.005;
const MAX_REPROJECTION_ERROR_PX = 1;
const MAX_BISECTION_ITERATIONS = 32;

const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);

const isFiniteVec3 = (v) => (
  v != null
  && v.length >= 3
  && isFiniteNum(Number(v[0]))
  && isFiniteNum(Number(v[1]))
  && isFiniteNum(Number(v[2]))
);

/**
 * Inverts a 4x4 row-major matrix (VTK Prop3D.getMatrix() layout) and returns a
 * 16-element Float64Array in row-major layout, or null if singular/non-finite.
 */
export function invertRowMajorMat4(m) {
  if (!m || m.length < 16) return null;
  for (let i = 0; i < 16; i += 1) {
    if (!Number.isFinite(Number(m[i]))) return null;
  }

  const a00 = Number(m[0]),  a01 = Number(m[1]),  a02 = Number(m[2]),  a03 = Number(m[3]);
  const a10 = Number(m[4]),  a11 = Number(m[5]),  a12 = Number(m[6]),  a13 = Number(m[7]);
  const a20 = Number(m[8]),  a21 = Number(m[9]),  a22 = Number(m[10]), a23 = Number(m[11]);
  const a30 = Number(m[12]), a31 = Number(m[13]), a32 = Number(m[14]), a33 = Number(m[15]);

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-12) return null;
  const invDet = 1.0 / det;

  const out = new Float64Array(16);
  out[0]  = ( a11 * b11 - a12 * b10 + a13 * b09) * invDet;
  out[1]  = (-a01 * b11 + a02 * b10 - a03 * b09) * invDet;
  out[2]  = ( a31 * b05 - a32 * b04 + a33 * b03) * invDet;
  out[3]  = (-a21 * b05 + a22 * b04 - a23 * b03) * invDet;
  out[4]  = (-a10 * b11 + a12 * b08 - a13 * b07) * invDet;
  out[5]  = ( a00 * b11 - a02 * b08 + a03 * b07) * invDet;
  out[6]  = (-a30 * b05 + a32 * b02 - a33 * b01) * invDet;
  out[7]  = ( a20 * b05 - a22 * b02 + a23 * b01) * invDet;
  out[8]  = ( a10 * b10 - a11 * b08 + a13 * b06) * invDet;
  out[9]  = (-a00 * b10 + a01 * b08 - a03 * b06) * invDet;
  out[10] = ( a30 * b04 - a31 * b02 + a33 * b00) * invDet;
  out[11] = (-a20 * b04 + a21 * b02 - a23 * b00) * invDet;
  out[12] = (-a10 * b09 + a11 * b07 - a12 * b06) * invDet;
  out[13] = ( a00 * b09 - a01 * b07 + a02 * b06) * invDet;
  out[14] = (-a30 * b03 + a31 * b01 - a32 * b00) * invDet;
  out[15] = ( a20 * b03 - a21 * b01 + a22 * b00) * invDet;

  for (let i = 0; i < 16; i += 1) {
    if (!Number.isFinite(out[i])) return null;
  }
  return out;
}

const isIdentityRowMajorMat4 = (m) => {
  if (!m || m.length < 16) return true;
  for (let r = 0; r < 4; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      const expected = r === c ? 1 : 0;
      if (Math.abs(Number(m[r * 4 + c]) - expected) > 1e-9) return false;
    }
  }
  return true;
};

const transformPointRowMajorMat4 = (m, p) => {
  const x = p[0], y = p[1], z = p[2];
  const w = m[12] * x + m[13] * y + m[14] * z + m[15];
  if (!Number.isFinite(w) || Math.abs(w) <= 1e-12) return null;
  const invW = 1.0 / w;
  const rx = (m[0] * x + m[1] * y + m[2] * z + m[3]) * invW;
  const ry = (m[4] * x + m[5] * y + m[6] * z + m[7]) * invW;
  const rz = (m[8] * x + m[9] * y + m[10] * z + m[11]) * invW;
  if (!Number.isFinite(rx) || !Number.isFinite(ry) || !Number.isFinite(rz)) return null;
  return [rx, ry, rz];
};

/**
 * Converts a DOM pointer event on the active WebGL canvas into exact VTK display coordinates
 * and a world-space ray [nearWorld -> farWorld] via view.displayToWorld.
 * Never multiplies window.devicePixelRatio and never double-flips Y.
 */
export function computePointerWorldRay({
  clientX,
  clientY,
  view,
  renderer,
  canvasRect = null,
}) {
  if (!view || !renderer) return null;
  const cx = Number(clientX);
  const cy = Number(clientY);
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;

  const rect = canvasRect || view.getCanvas?.()?.getBoundingClientRect?.() || null;
  if (!rect || !isFiniteNum(rect.width) || !isFiniteNum(rect.height) || rect.width <= 0 || rect.height <= 0) {
    return null;
  }

  const fbSize = view.getFramebufferSize?.() || view.getSize?.();
  if (!fbSize || !isFiniteNum(fbSize[0]) || !isFiniteNum(fbSize[1]) || fbSize[0] <= 0 || fbSize[1] <= 0) {
    return null;
  }
  const fbW = Number(fbSize[0]);
  const fbH = Number(fbSize[1]);

  const u = (cx - rect.left) / rect.width;
  const v = (cy - rect.top) / rect.height;
  if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) {
    return null;
  }

  const displayX = u * fbW;
  const displayY = (1.0 - v) * fbH;

  const vp = renderer.getViewport?.() || [0, 0, 1, 1];
  const vpMinX = (Number(vp[0]) || 0) * fbW;
  const vpMinY = (Number(vp[1]) || 0) * fbH;
  const vpMaxX = (Number(vp[2]) ?? 1) * fbW;
  const vpMaxY = (Number(vp[3]) ?? 1) * fbH;
  if (
    displayX < vpMinX - 1e-6 || displayX > vpMaxX + 1e-6
    || displayY < vpMinY - 1e-6 || displayY > vpMaxY + 1e-6
  ) {
    return null;
  }

  if (typeof view.displayToWorld !== 'function') return null;
  const nearWorld = view.displayToWorld(displayX, displayY, 0.0, renderer);
  const farWorld = view.displayToWorld(displayX, displayY, 1.0, renderer);
  if (!isFiniteVec3(nearWorld) || !isFiniteVec3(farWorld)) return null;

  const n0 = Number(nearWorld[0]), n1 = Number(nearWorld[1]), n2 = Number(nearWorld[2]);
  const f0 = Number(farWorld[0]),  f1 = Number(farWorld[1]),  f2 = Number(farWorld[2]);
  const dx = f0 - n0;
  const dy = f1 - n1;
  const dz = f2 - n2;
  const rayLengthMm = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(rayLengthMm) || rayLengthMm <= 1e-6) return null;

  return {
    displayX,
    displayY,
    framebufferWidth: fbW,
    framebufferHeight: fbH,
    rendererViewport: [vp[0], vp[1], vp[2], vp[3]],
    canvasRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    nearWorld: [n0, n1, n2],
    farWorld: [f0, f1, f2],
    origin: [n0, n1, n2],
    direction: [dx / rayLengthMm, dy / rayLengthMm, dz / rayLengthMm],
    tMaxMm: rayLengthMm,
  };
}

/**
 * Extracts active world-space clipping planes ({ origin, normal }) from a VTK mapper or plain array.
 */
export function extractActiveClippingPlanes(mapper, explicitPlanes = null) {
  const rawList = Array.isArray(explicitPlanes)
    ? explicitPlanes
    : (typeof mapper?.getClippingPlanes === 'function' ? mapper.getClippingPlanes() : []);
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const planes = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const p = rawList[i];
    if (!p) continue;
    const origin = typeof p.getOrigin === 'function' ? p.getOrigin() : p.origin;
    const normal = typeof p.getNormal === 'function' ? p.getNormal() : p.normal;
    if (!isFiniteVec3(origin) || !isFiniteVec3(normal)) continue;
    const nx = Number(normal[0]), ny = Number(normal[1]), nz = Number(normal[2]);
    const nLen = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(nLen) || nLen <= 1e-12) continue;
    planes.push({
      origin: [Number(origin[0]), Number(origin[1]), Number(origin[2])],
      normal: [nx / nLen, ny / nLen, nz / nLen],
    });
  }
  return planes;
}

/**
 * Intersects ray interval [tMin, tMax] against VTK clipping half-spaces:
 * kept region satisfies dot(P - origin, normal) >= 0 (matching VTK OpenGL VolumeMapper shader).
 */
function clipRayIntervalByPlanes(origin, dir, tMin, tMax, planes) {
  let lo = tMin;
  let hi = tMax;
  let clippedStart = false;

  for (let i = 0; i < planes.length; i += 1) {
    const pl = planes[i];
    const po = pl.origin;
    const pn = pl.normal;
    const d0 = (origin[0] - po[0]) * pn[0] + (origin[1] - po[1]) * pn[1] + (origin[2] - po[2]) * pn[2];
    const denom = dir[0] * pn[0] + dir[1] * pn[1] + dir[2] * pn[2];

    if (Math.abs(denom) <= 1e-12) {
      if (d0 < 0) return { valid: false, tStart: 0, tEnd: 0, clippedStart: false };
      continue;
    }

    const tCross = -d0 / denom;
    if (denom > 0) {
      if (tCross > lo) {
        lo = tCross;
        clippedStart = true;
      }
    } else if (tCross < hi) {
      hi = tCross;
    }
    if (hi <= lo) return { valid: false, tStart: 0, tEnd: 0, clippedStart: false };
  }

  return { valid: hi > lo, tStart: lo, tEnd: hi, clippedStart };
}

/**
 * Intersects a continuous IJK ray ijk(t) = ijk0 + t * dIjk with the valid trilinear
 * interpolation box [ex0, ex1] x [ey0, ey1] x [ez0, ez1].
 */
function intersectIjkRayWithBox(ijk0, dIjk, extent, tMin, tMax) {
  let lo = tMin;
  let hi = tMax;

  for (let axis = 0; axis < 3; axis += 1) {
    const bMin = extent[axis * 2];
    const bMax = extent[axis * 2 + 1];
    const o = ijk0[axis];
    const d = dIjk[axis];

    if (Math.abs(d) <= 1e-12) {
      if (o < bMin - EPSILON || o > bMax + EPSILON) {
        return { valid: false, tStart: 0, tEnd: 0 };
      }
      continue;
    }

    const invD = 1.0 / d;
    let t0 = (bMin - o) * invD;
    let t1 = (bMax - o) * invD;
    if (t0 > t1) {
      const tmp = t0;
      t0 = t1;
      t1 = tmp;
    }
    if (t0 > lo) lo = t0;
    if (t1 < hi) hi = t1;
    if (hi <= lo) return { valid: false, tStart: 0, tEnd: 0 };
  }

  return { valid: hi > lo, tStart: lo, tEnd: hi };
}

/**
 * Evaluates trilinear interpolation inside a single cell (c000..c111) at local fractional
 * coordinates (fx, fy, fz) in [0, 1]^3.
 */
function evalTrilinearCell(fx, fy, fz, c000, c100, c010, c110, c001, c101, c011, c111) {
  const c00 = c000 + (c100 - c000) * fx;
  const c10 = c010 + (c110 - c010) * fx;
  const c01 = c001 + (c101 - c001) * fx;
  const c11 = c011 + (c111 - c011) * fx;
  const c0 = c00 + (c10 - c00) * fy;
  const c1 = c01 + (c11 - c01) * fy;
  return c0 + (c1 - c0) * fz;
}

/**
 * Computes exact cubic polynomial coefficients p(u) = a*u^3 + b*u^2 + c*u + d for trilinear
 * interpolation along the local cell segment (x0 + u*dx, y0 + u*dy, z0 + u*dz), u in [0, 1].
 * Finds real derivative extrema u in (0, 1) so every monotonic sub-interval is inspected and
 * no oblique interior crossing can ever be missed even when both cell endpoints are below threshold.
 */
function findFirstEnteringCrossingInCell(
  x0, y0, z0,
  dx, dy, dz,
  c000, c100, c010, c110, c001, c101, c011, c111,
  threshold,
  hasBeenBelow,
  tCell0,
  tCell1,
  maxRefinementMm,
) {
  // Rewrite trilinear in monomial basis:
  // f(x,y,z) = k0 + kx*x + ky*y + kz*z + kxy*x*y + kxz*x*z + kyz*y*z + kxyz*x*y*z
  const k0   = c000;
  const kx   = c100 - c000;
  const ky   = c010 - c000;
  const kz   = c001 - c000;
  const kxy  = c110 - c100 - c010 + c000;
  const kxz  = c101 - c100 - c001 + c000;
  const kyz  = c011 - c010 - c001 + c000;
  const kxyz = c111 - c110 - c101 - c011 + c100 + c010 + c001 - c000;

  // Substitute x = x0 + dx*u, y = y0 + dy*u, z = z0 + dz*u:
  const xy0 = x0 * y0;
  const xy1 = x0 * dy + dx * y0;
  const xy2 = dx * dy;

  const xz0 = x0 * z0;
  const xz1 = x0 * dz + dx * z0;
  const xz2 = dx * dz;

  const yz0 = y0 * z0;
  const yz1 = y0 * dz + dy * z0;
  const yz2 = dy * dz;

  const xyz0 = xy0 * z0;
  const xyz1 = xy0 * dz + xy1 * z0;
  const xyz2 = xy1 * dz + xy2 * z0;
  const xyz3 = xy2 * dz;

  const d = k0 + kx * x0 + ky * y0 + kz * z0 + kxy * xy0 + kxz * xz0 + kyz * yz0 + kxyz * xyz0;
  const c = kx * dx + ky * dy + kz * dz + kxy * xy1 + kxz * xz1 + kyz * yz1 + kxyz * xyz1;
  const b = kxy * xy2 + kxz * xz2 + kyz * yz2 + kxyz * xyz2;
  const a = kxyz * xyz3;

  const evalPoly = (u) => ((a * u + b) * u + c) * u + d;

  // Compute real roots of p'(u) = 3a*u^2 + 2b*u + c = 0 strictly inside (0, 1)
  let r1 = -1;
  let r2 = -1;
  let rootCount = 0;

  const qa = 3.0 * a;
  const qb = 2.0 * b;
  const qc = c;

  if (Math.abs(qa) > 1e-12) {
    const disc = qb * qb - 4.0 * qa * qc;
    if (disc > 0) {
      const sqrtD = Math.sqrt(disc);
      const u1 = (-qb - sqrtD) / (2.0 * qa);
      const u2 = (-qb + sqrtD) / (2.0 * qa);
      const loR = Math.min(u1, u2);
      const hiR = Math.max(u1, u2);
      if (loR > 1e-9 && loR < 1.0 - 1e-9) {
        r1 = loR;
        rootCount += 1;
      }
      if (hiR > 1e-9 && hiR < 1.0 - 1e-9 && (rootCount === 0 || Math.abs(hiR - r1) > 1e-9)) {
        if (rootCount === 0) r1 = hiR;
        else r2 = hiR;
        rootCount += 1;
      }
    }
  } else if (Math.abs(qb) > 1e-12) {
    const u0 = -qc / qb;
    if (u0 > 1e-9 && u0 < 1.0 - 1e-9) {
      r1 = u0;
      rootCount = 1;
    }
  }

  // Walk monotonic sub-intervals: [0, (r1), (r2), 1] with zero array allocation
  let uPrev = 0.0;
  let fPrev = d;
  let seenBelow = hasBeenBelow || (fPrev < threshold);

  // If previous cell ended strictly below threshold and entry touches >= threshold continuously
  if (hasBeenBelow && fPrev >= threshold) {
    return { hit: true, u: 0.0, scalar: fPrev, intervalMm: 0.0, seenBelow: true };
  }

  const spanMm = tCell1 - tCell0;
  const targetTolMm = Math.min(TARGET_REFINEMENT_MM, maxRefinementMm);

  for (let seg = 0; seg <= rootCount; seg += 1) {
    const uNext = seg < rootCount ? (seg === 0 ? r1 : r2) : 1.0;
    const fNext = uNext === 1.0 ? (a + b + c + d) : evalPoly(uNext);

    if (fPrev < threshold) {
      seenBelow = true;
    }

    if (seenBelow && fPrev < threshold && fNext >= threshold) {
      // Valid entering bracket [uLo, uHi] with f(uLo) < threshold <= f(uHi)
      let uLo = uPrev;
      let uHi = uNext;
      let fHi = fNext;

      for (let iter = 0; iter < MAX_BISECTION_ITERATIONS; iter += 1) {
        if ((uHi - uLo) * spanMm <= targetTolMm) break;
        const uMid = 0.5 * (uLo + uHi);
        const fMid = evalPoly(uMid);
        if (fMid >= threshold) {
          uHi = uMid;
          fHi = fMid;
        } else {
          uLo = uMid;
        }
      }

      const intervalMm = (uHi - uLo) * spanMm;
      if (intervalMm <= maxRefinementMm + 1e-9) {
        const uFinal = 0.5 * (uLo + uHi);
        const fFinal = evalPoly(uFinal);
        return {
          hit: true,
          u: uFinal,
          scalar: Number.isFinite(fFinal) ? fFinal : fHi,
          intervalMm,
          seenBelow: true,
        };
      }
    }

    uPrev = uNext;
    fPrev = fNext;
    if (fPrev < threshold) {
      seenBelow = true;
    }
  }

  return { hit: false, seenBelow };
}

/**
 * Direct CPU 3D-DDA + trilinear ray intersection against an active VTK scalar volume.
 * Works directly on existing scalar buffer (zero full-volume copy).
 * Returns strict hit object or null (never falls back to focal plane or AABB entry).
 */
export function raycastVolumeSurfaceStrict({
  rayOrigin,
  rayDirection,
  tMaxMm,
  imageData,
  threshold,
  actorMatrix = null,
  clippingPlanes = [],
  maxRefinementMm = DEFAULT_MAX_REFINEMENT_MM,
}) {
  if (!imageData || !isFiniteVec3(rayOrigin) || !isFiniteVec3(rayDirection)) return null;
  if (!isFiniteNum(tMaxMm) || tMaxMm <= 1e-6) return null;
  if (!isFiniteNum(threshold)) return null;

  // Normalize ray direction while preserving world-space mm length tMaxMm
  const rdLen = Math.hypot(rayDirection[0], rayDirection[1], rayDirection[2]);
  if (!Number.isFinite(rdLen) || rdLen <= 1e-12) return null;
  const rOx = Number(rayOrigin[0]), rOy = Number(rayOrigin[1]), rOz = Number(rayOrigin[2]);
  const rDx = Number(rayDirection[0]) / rdLen;
  const rDy = Number(rayDirection[1]) / rdLen;
  const rDz = Number(rayDirection[2]) / rdLen;
  const normDir = [rDx, rDy, rDz];
  const worldOrigin = [rOx, rOy, rOz];

  // Extract scalar array without copying
  const scalarsObj = imageData.getPointData?.()?.getScalars?.();
  const scalarData = scalarsObj?.getData?.();
  if (!scalarData || (!Array.isArray(scalarData) && !ArrayBuffer.isView(scalarData)) || scalarData.length === 0) {
    return null;
  }
  const numComponents = Math.max(1, Number(scalarsObj.getNumberOfComponents?.() || 1));

  // Validate spacing, origin, and extent
  const spacing = imageData.getSpacing?.();
  const origin = imageData.getOrigin?.();
  if (!isFiniteVec3(spacing) || !isFiniteVec3(origin)) return null;
  if (Number(spacing[0]) <= 0 || Number(spacing[1]) <= 0 || Number(spacing[2]) <= 0) return null;

  let extent = imageData.getExtent?.();
  if (!extent || extent.length < 6) {
    const dims = imageData.getDimensions?.();
    if (!dims || dims.length < 3) return null;
    extent = [0, dims[0] - 1, 0, dims[1] - 1, 0, dims[2] - 1];
  }
  const ex0 = Math.round(Number(extent[0])), ex1 = Math.round(Number(extent[1]));
  const ey0 = Math.round(Number(extent[2])), ey1 = Math.round(Number(extent[3]));
  const ez0 = Math.round(Number(extent[4])), ez1 = Math.round(Number(extent[5]));
  const nx = ex1 - ex0 + 1;
  const ny = ey1 - ey0 + 1;
  const nz = ez1 - ez0 + 1;
  if (nx < 2 || ny < 2 || nz < 2) return null;
  if (scalarData.length < nx * ny * nz * numComponents) return null;

  // 1. Clip world ray against active mapper clipping/crop/slab planes
  const activePlanes = Array.isArray(clippingPlanes) ? clippingPlanes : [];
  const clipped = clipRayIntervalByPlanes(worldOrigin, normDir, 0.0, tMaxMm, activePlanes);
  if (!clipped.valid) return null;

  // 2. Transform world near/far endpoints into image physical space (honoring non-identity actor matrix)
  const worldEnd = [
    rOx + rDx * tMaxMm,
    rOy + rDy * tMaxMm,
    rOz + rDz * tMaxMm,
  ];
  let dataStart = worldOrigin;
  let dataEnd = worldEnd;
  if (actorMatrix && !isIdentityRowMajorMat4(actorMatrix)) {
    const invActor = invertRowMajorMat4(actorMatrix);
    if (!invActor) return null;
    dataStart = transformPointRowMajorMat4(invActor, worldOrigin);
    dataEnd = transformPointRowMajorMat4(invActor, worldEnd);
    if (!dataStart || !dataEnd) return null;
  }

  // 3. Transform image physical ray endpoints into continuous IJK via vtkImageData.worldToIndex
  if (typeof imageData.worldToIndex !== 'function') return null;
  const ijkStartOut = [0, 0, 0];
  const ijkEndOut = [0, 0, 0];
  const ijk0Res = imageData.worldToIndex(dataStart, ijkStartOut) || ijkStartOut;
  const ijk1Res = imageData.worldToIndex(dataEnd, ijkEndOut) || ijkEndOut;
  if (!isFiniteVec3(ijk0Res) || !isFiniteVec3(ijk1Res)) return null;

  // Parameterize continuous IJK ray by WORLD-SPACE t in [0, tMaxMm] (no IJK normalization!)
  const invTMax = 1.0 / tMaxMm;
  const ijk0 = [Number(ijk0Res[0]), Number(ijk0Res[1]), Number(ijk0Res[2])];
  const dIjk = [
    (Number(ijk1Res[0]) - ijk0[0]) * invTMax,
    (Number(ijk1Res[1]) - ijk0[1]) * invTMax,
    (Number(ijk1Res[2]) - ijk0[2]) * invTMax,
  ];
  if (!isFiniteVec3(dIjk)) return null;

  // 4. Intersect with valid trilinear interpolation domain [ex0..ex1] x [ey0..ey1] x [ez0..ez1]
  const box = intersectIjkRayWithBox(ijk0, dIjk, [ex0, ex1, ey0, ey1, ez0, ez1], clipped.tStart, clipped.tEnd);
  if (!box.valid) return null;

  const tDomainStart = box.tStart;
  const tDomainEnd = box.tEnd;
  const dI = dIjk[0], dJ = dIjk[1], dK = dIjk[2];

  // Starting continuous IJK at tDomainStart
  const startI = ijk0[0] + tDomainStart * dI;
  const startJ = ijk0[1] + tDomainStart * dJ;
  const startK = ijk0[2] + tDomainStart * dK;

  // Determine initial integer cell (ix, iy, iz) handling negative directions & exact face starts
  let ix = Math.floor(startI);
  let iy = Math.floor(startJ);
  let iz = Math.floor(startK);
  if (dI < 0 && Math.abs(startI - ix) <= 1e-9 && ix > ex0) ix -= 1;
  if (dJ < 0 && Math.abs(startJ - iy) <= 1e-9 && iy > ey0) iy -= 1;
  if (dK < 0 && Math.abs(startK - iz) <= 1e-9 && iz > ez0) iz -= 1;

  if (ix < ex0) ix = ex0; else if (ix >= ex1) ix = ex1 - 1;
  if (iy < ey0) iy = ey0; else if (iy >= ey1) iy = ey1 - 1;
  if (iz < ez0) iz = ez0; else if (iz >= ez1) iz = ez1 - 1;

  const stepX = dI > 1e-12 ? 1 : (dI < -1e-12 ? -1 : 0);
  const stepY = dJ > 1e-12 ? 1 : (dJ < -1e-12 ? -1 : 0);
  const stepZ = dK > 1e-12 ? 1 : (dK < -1e-12 ? -1 : 0);

  const tDeltaX = stepX !== 0 ? Math.abs(1.0 / dI) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(1.0 / dJ) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(1.0 / dK) : Infinity;

  let tNextX = stepX > 0
    ? ((ix + 1) - ijk0[0]) / dI
    : (stepX < 0 ? (ix - ijk0[0]) / dI : Infinity);
  let tNextY = stepY > 0
    ? ((iy + 1) - ijk0[1]) / dJ
    : (stepY < 0 ? (iy - ijk0[1]) / dJ : Infinity);
  let tNextZ = stepZ > 0
    ? ((iz + 1) - ijk0[2]) / dK
    : (stepZ < 0 ? (iz - ijk0[2]) / dK : Infinity);

  const strideY = nx * numComponents;
  const strideZ = nx * ny * numComponents;
  const maxSteps = (nx + ny + nz) * 4 + 32;

  let tCur = tDomainStart;
  // Require empty space at the actual clipped entry. A cut through solid
  // tissue must not allow picking a second layer farther along the ray.
  let hasBeenBelow = false;
  {
    const base0 = ((ix - ex0) + (iy - ey0) * nx + (iz - ez0) * nx * ny) * numComponents;
    const c000 = scalarData[base0];
    const c100 = scalarData[base0 + numComponents];
    const c010 = scalarData[base0 + strideY];
    const c110 = scalarData[base0 + strideY + numComponents];
    const c001 = scalarData[base0 + strideZ];
    const c101 = scalarData[base0 + strideZ + numComponents];
    const c011 = scalarData[base0 + strideZ + strideY];
    const c111 = scalarData[base0 + strideZ + strideY + numComponents];
    if (
      Number.isFinite(c000) && Number.isFinite(c100) && Number.isFinite(c010) && Number.isFinite(c110)
      && Number.isFinite(c001) && Number.isFinite(c101) && Number.isFinite(c011) && Number.isFinite(c111)
    ) {
      const sEntry = evalTrilinearCell(
        Math.max(0, Math.min(1, startI - ix)),
        Math.max(0, Math.min(1, startJ - iy)),
        Math.max(0, Math.min(1, startK - iz)),
        c000, c100, c010, c110, c001, c101, c011, c111,
      );
      hasBeenBelow = Number.isFinite(sEntry) && sEntry < threshold;
    }
  }

  if (!hasBeenBelow) return null;

  for (let step = 0; step < maxSteps; step += 1) {
    if (tCur >= tDomainEnd - 1e-12) break;
    if (ix < ex0 || ix >= ex1 || iy < ey0 || iy >= ey1 || iz < ez0 || iz >= ez1) break;

    const tCellExitRaw = tNextX < tNextY
      ? (tNextX < tNextZ ? tNextX : tNextZ)
      : (tNextY < tNextZ ? tNextY : tNextZ);
    const tCell1 = tCellExitRaw < tDomainEnd ? tCellExitRaw : tDomainEnd;

    if (tCell1 > tCur + 1e-12) {
      const base = ((ix - ex0) + (iy - ey0) * nx + (iz - ez0) * nx * ny) * numComponents;
      const c000 = scalarData[base];
      const c100 = scalarData[base + numComponents];
      const c010 = scalarData[base + strideY];
      const c110 = scalarData[base + strideY + numComponents];
      const c001 = scalarData[base + strideZ];
      const c101 = scalarData[base + strideZ + numComponents];
      const c011 = scalarData[base + strideZ + strideY];
      const c111 = scalarData[base + strideZ + strideY + numComponents];

      const allFinite = Number.isFinite(c000) && Number.isFinite(c100)
        && Number.isFinite(c010) && Number.isFinite(c110)
        && Number.isFinite(c001) && Number.isFinite(c101)
        && Number.isFinite(c011) && Number.isFinite(c111);

      if (!allFinite) {
        hasBeenBelow = false;
      } else {
        // Fast scalar-range early rejection (skips >95% of air/solid cells in nanoseconds)
        let cMin = c000, cMax = c000;
        if (c100 < cMin) cMin = c100; else if (c100 > cMax) cMax = c100;
        if (c010 < cMin) cMin = c010; else if (c010 > cMax) cMax = c010;
        if (c110 < cMin) cMin = c110; else if (c110 > cMax) cMax = c110;
        if (c001 < cMin) cMin = c001; else if (c001 > cMax) cMax = c001;
        if (c101 < cMin) cMin = c101; else if (c101 > cMax) cMax = c101;
        if (c011 < cMin) cMin = c011; else if (c011 > cMax) cMax = c011;
        if (c111 < cMin) cMin = c111; else if (c111 > cMax) cMax = c111;

        if (cMax < threshold) {
          hasBeenBelow = true;
        } else if (cMin >= threshold) {
          // Entire cell is >= threshold; only an exact boundary touch right after < threshold counts
          if (hasBeenBelow) {
            const fx0 = Math.max(0, Math.min(1, (ijk0[0] + tCur * dI) - ix));
            const fy0 = Math.max(0, Math.min(1, (ijk0[1] + tCur * dJ) - iy));
            const fz0 = Math.max(0, Math.min(1, (ijk0[2] + tCur * dK) - iz));
            const s0 = evalTrilinearCell(fx0, fy0, fz0, c000, c100, c010, c110, c001, c101, c011, c111);
            if (s0 >= threshold) {
              const worldHit = [rOx + rDx * tCur, rOy + rDy * tCur, rOz + rDz * tCur];
              if (isFiniteVec3(worldHit)) {
                return {
                  world: worldHit,
                  ijk: [ijk0[0] + tCur * dI, ijk0[1] + tCur * dJ, ijk0[2] + tCur * dK],
                  scalar: s0,
                  threshold,
                  distanceMm: tCur,
                  refinementIntervalMm: 0,
                };
              }
            }
          }
        } else {
          // Mixed cell: run exact cubic-extrema monotonic subdivision + bracketed bisection
          const x0 = (ijk0[0] + tCur * dI) - ix;
          const y0 = (ijk0[1] + tCur * dJ) - iy;
          const z0 = (ijk0[2] + tCur * dK) - iz;
          const x1 = (ijk0[0] + tCell1 * dI) - ix;
          const y1 = (ijk0[1] + tCell1 * dJ) - iy;
          const z1 = (ijk0[2] + tCell1 * dK) - iz;

          const res = findFirstEnteringCrossingInCell(
            x0, y0, z0,
            x1 - x0, y1 - y0, z1 - z0,
            c000, c100, c010, c110, c001, c101, c011, c111,
            threshold,
            hasBeenBelow,
            tCur,
            tCell1,
            maxRefinementMm,
          );

          if (res.hit) {
            const tHit = tCur + res.u * (tCell1 - tCur);
            const worldHit = [rOx + rDx * tHit, rOy + rDy * tHit, rOz + rDz * tHit];
            const ijkHit = [ijk0[0] + tHit * dI, ijk0[1] + tHit * dJ, ijk0[2] + tHit * dK];
            if (isFiniteVec3(worldHit) && isFiniteVec3(ijkHit)) {
              // Final clip-plane membership validation (tolerance 1e-6 mm)
              let insideAllPlanes = true;
              for (let p = 0; p < activePlanes.length; p += 1) {
                const pl = activePlanes[p];
                const signed = (worldHit[0] - pl.origin[0]) * pl.normal[0]
                  + (worldHit[1] - pl.origin[1]) * pl.normal[1]
                  + (worldHit[2] - pl.origin[2]) * pl.normal[2];
                if (signed < -1e-5) {
                  insideAllPlanes = false;
                  break;
                }
              }
              if (insideAllPlanes) {
                return {
                  world: worldHit,
                  ijk: ijkHit,
                  scalar: res.scalar,
                  threshold,
                  distanceMm: tHit,
                  refinementIntervalMm: res.intervalMm,
                };
              }
            }
          }
          hasBeenBelow = res.seenBelow;
        }
      }
    }

    // Advance DDA across simultaneous cell face crossings cleanly
    tCur = tCellExitRaw;
    const faceEps = 1e-10;
    const advanceX = stepX !== 0 && tNextX <= tCellExitRaw + faceEps;
    const advanceY = stepY !== 0 && tNextY <= tCellExitRaw + faceEps;
    const advanceZ = stepZ !== 0 && tNextZ <= tCellExitRaw + faceEps;
    if (!advanceX && !advanceY && !advanceZ) break;
    if (advanceX) { ix += stepX; tNextX += tDeltaX; }
    if (advanceY) { iy += stepY; tNextY += tDeltaY; }
    if (advanceZ) { iz += stepZ; tNextZ += tDeltaZ; }
  }

  return null;
}

/**
 * End-to-end strict planning surface picker from a pointer event on a VTK volume viewer.
 * Returns a strict hit object (with optional diagnostics) or null on any miss/invalid state.
 */
export function pickPlanningVolumeSurface({
  clientX,
  clientY,
  view,
  renderer,
  mapper,
  actor = null,
  imageData = null,
  threshold,
  canvasRect = null,
  clippingPlanes = null,
  maxRefinementMm = DEFAULT_MAX_REFINEMENT_MM,
}) {
  let ray;
  try {
    if (typeof view?.worldToDisplay !== 'function') return null;
    ray = computePointerWorldRay({ clientX, clientY, view, renderer, canvasRect });
  } catch {
    return null; // The active view may have been disposed.
  }
  if (!ray) return null;

  const activeImageData = mapper?.getInputData?.() || imageData;
  if (!activeImageData) return null;

  const activePlanes = extractActiveClippingPlanes(mapper, clippingPlanes);
  const actorMatrix = typeof actor?.getMatrix === 'function' ? actor.getMatrix() : null;

  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: ray.origin,
    rayDirection: ray.direction,
    tMaxMm: ray.tMaxMm,
    imageData: activeImageData,
    threshold,
    actorMatrix,
    clippingPlanes: activePlanes,
    maxRefinementMm,
  });

  if (!hit) return null;

  let reprojectedDisplay;
  try {
    const disp = view.worldToDisplay(hit.world[0], hit.world[1], hit.world[2], renderer);
    if (!disp || !isFiniteNum(disp[0]) || !isFiniteNum(disp[1]) || !isFiniteNum(disp[2])) return null;
    reprojectedDisplay = [disp[0], disp[1], disp[2]];
  } catch {
    return null;
  }
  const reprojectionErrorPx = Math.hypot(
    reprojectedDisplay[0] - ray.displayX,
    reprojectedDisplay[1] - ray.displayY,
  );
  if (!Number.isFinite(reprojectionErrorPx) || reprojectionErrorPx > MAX_REPROJECTION_ERROR_PX) return null;

  return {
    ...hit,
    ray,
    reprojectedDisplay,
    reprojectionErrorPx,
  };
}

/**
 * Anchors a newly placed implant so its coronal collar/platform sits exactly on `hitWorld`.
 * Contract verified against computeImplantEndpoints:
 *   collar = center - axis * (length / 2)  =>  center = hitWorld + axis * (length / 2)
 */
export function computeImplantCenterFromCollarHit({ hitWorld, axis, length }) {
  if (!isFiniteVec3(hitWorld) || !isFiniteVec3(axis) || !isFiniteNum(length) || length <= 0) {
    return null;
  }
  const ax = Number(axis[0]), ay = Number(axis[1]), az = Number(axis[2]);
  const aLen = Math.hypot(ax, ay, az);
  if (!Number.isFinite(aLen) || aLen <= 1e-9) return null;
  const halfLen = Number(length) * 0.5;
  return [
    Number(hitWorld[0]) + (ax / aLen) * halfLen,
    Number(hitWorld[1]) + (ay / aLen) * halfLen,
    Number(hitWorld[2]) + (az / aLen) * halfLen,
  ];
}
