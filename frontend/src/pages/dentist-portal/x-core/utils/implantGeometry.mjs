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

  const center = Array.isArray(options.center) && options.center.length >= 3
    ? [Number(options.center[0]) || 0, Number(options.center[1]) || 0, Number(options.center[2]) || 0]
    : [0, 0, 0];
  const { u, v, w } = buildOrthonormalBasis(options.axis || [0, 0, -1], options.yawDeg ?? implant?.yawDeg ?? 0);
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
