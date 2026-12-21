import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData.js';
import vtkPoints from '@kitware/vtk.js/Common/Core/Points.js';
import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray.js';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray.js';

export const NERVE_CANAL_DEFAULT_DIAMETER_MM = 2.5;
export const NERVE_CANAL_DIAMETER_RANGE_MM = Object.freeze({
  min: 1.5,
  max: 4.0,
  step: 0.1,
  default: NERVE_CANAL_DEFAULT_DIAMETER_MM,
});

export const NERVE_CANAL_COLOR_HEX = '#FF4D6D';
export const NERVE_CANAL_COLOR_RGB = Object.freeze([1.0, 0.30, 0.43]);
export const NERVE_CANAL_OPACITY = 0.92;

export const DEFAULT_NERVE_CANAL_TEMPLATES = Object.freeze([
  {
    id: 'ian_left',
    label: 'IAN Left',
    side: 'left',
    diameterMm: NERVE_CANAL_DEFAULT_DIAMETER_MM,
    color: NERVE_CANAL_COLOR_HEX,
    visible: true,
    points: [],
  },
  {
    id: 'ian_right',
    label: 'IAN Right',
    side: 'right',
    diameterMm: NERVE_CANAL_DEFAULT_DIAMETER_MM,
    color: NERVE_CANAL_COLOR_HEX,
    visible: true,
    points: [],
  },
]);

const EPSILON = 1e-6;
const TWO_PI = Math.PI * 2;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const isValidPoint3 = (pt) => (
  Array.isArray(pt)
  && pt.length >= 3
  && Number.isFinite(Number(pt[0]))
  && Number.isFinite(Number(pt[1]))
  && Number.isFinite(Number(pt[2]))
);

const toPoint3 = (pt) => [
  Number(Number(pt[0]).toFixed(3)),
  Number(Number(pt[1]).toFixed(3)),
  Number(Number(pt[2]).toFixed(3)),
];

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (v, s) => [v[0] * s, v[1] * s, v[2] * s];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len3 = (v) => Math.hypot(v[0], v[1], v[2]);
const normalize3 = (v, fallback = [0, 0, 1]) => {
  const l = len3(v);
  if (l <= EPSILON) return [...fallback];
  return [v[0] / l, v[1] / l, v[2] / l];
};

export const createDefaultNerveCanals = () => DEFAULT_NERVE_CANAL_TEMPLATES.map((item) => ({
  ...item,
  points: [],
}));

export const normalizeNerveCanal = (raw = {}, fallbackIndex = 0) => {
  const template = DEFAULT_NERVE_CANAL_TEMPLATES.find(t => t.id === String(raw?.id).trim())
    || DEFAULT_NERVE_CANAL_TEMPLATES.find(t => t.side === raw?.side)
    || DEFAULT_NERVE_CANAL_TEMPLATES[fallbackIndex] || {
    id: `ian_${fallbackIndex + 1}`,
    label: `IAN ${fallbackIndex + 1}`,
    side: fallbackIndex === 0 ? 'left' : (fallbackIndex === 1 ? 'right' : 'custom'),
    diameterMm: NERVE_CANAL_DEFAULT_DIAMETER_MM,
    color: NERVE_CANAL_COLOR_HEX,
    visible: true,
    points: [],
  };

  const id = typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : template.id;
  const label = typeof raw?.label === 'string' && raw.label.trim() ? raw.label.trim() : template.label;
  const side = raw?.side === 'left' || raw?.side === 'right' ? raw.side : template.side;
  const rawDiam = Number(raw?.diameterMm ?? raw?.diameter_mm ?? raw?.diameter);
  const diameterMm = Number.isFinite(rawDiam)
    ? Number(clamp(rawDiam, NERVE_CANAL_DIAMETER_RANGE_MM.min, NERVE_CANAL_DIAMETER_RANGE_MM.max).toFixed(2))
    : NERVE_CANAL_DEFAULT_DIAMETER_MM;
  const color = typeof raw?.color === 'string' && raw.color.trim() ? raw.color.trim() : NERVE_CANAL_COLOR_HEX;
  const visible = raw?.visible === undefined ? true : Boolean(raw.visible);

  const rawPoints = Array.isArray(raw?.points) ? raw.points : [];
  const points = [];
  for (const pt of rawPoints) {
    if (!isValidPoint3(pt)) continue;
    const clean = toPoint3(pt);
    if (points.length > 0 && len3(sub3(clean, points[points.length - 1])) < 0.05) {
      continue;
    }
    points.push(clean);
  }

  return {
    id,
    label,
    side,
    diameterMm,
    color,
    visible,
    points,
  };
};

export const normalizeNerveCanals = (list) => {
  const base = createDefaultNerveCanals();
  if (!Array.isArray(list) || list.length === 0) return base;

  const byId = new Map();
  list.forEach((item, idx) => {
    const norm = normalizeNerveCanal(item, idx);
    byId.set(norm.id, norm);
  });

  const merged = base.map((tpl) => byId.get(tpl.id) || tpl);
  for (const [id, canal] of byId.entries()) {
    if (!merged.some((item) => item.id === id)) {
      merged.push(canal);
    }
  }
  return merged;
};

/**
 * Centripetal Catmull-Rom spline interpolation (alpha = 0.5) producing a smooth,
 * overshoot-free 3D centerline through all control points in world mm coordinates.
 */
export const sampleNerveCanalCenterline = (controlPoints = [], options = {}) => {
  const pts = [];
  for (const pt of controlPoints) {
    if (!isValidPoint3(pt)) continue;
    const next = [Number(pt[0]), Number(pt[1]), Number(pt[2])];
    if (pts.length > 0 && len3(sub3(next, pts[pts.length - 1])) < 1e-4) continue;
    pts.push(next);
  }
  if (pts.length < 2) return pts;

  const samplesPerSegment = clamp(Math.floor(Number(options.samplesPerSegment) || 18), 4, 40);
  if (pts.length === 2) {
    const out = [];
    for (let i = 0; i <= samplesPerSegment; i += 1) {
      const t = i / samplesPerSegment;
      out.push([
        pts[0][0] + (pts[1][0] - pts[0][0]) * t,
        pts[0][1] + (pts[1][1] - pts[0][1]) * t,
        pts[0][2] + (pts[1][2] - pts[0][2]) * t,
      ]);
    }
    return out;
  }

  // Extrapolate phantom start/end points to preserve natural endpoint tangents
  const pStart = sub3(scale3(pts[0], 2), pts[1]);
  const pEnd = sub3(scale3(pts[pts.length - 1], 2), pts[pts.length - 2]);
  const ext = [pStart, ...pts, pEnd];

  const evalCatmullRom = (p0, p1, p2, p3, u) => {
    const alpha = 0.5; // centripetal
    const d01 = Math.max(len3(sub3(p1, p0)), 1e-4);
    const d12 = Math.max(len3(sub3(p2, p1)), 1e-4);
    const d23 = Math.max(len3(sub3(p3, p2)), 1e-4);

    const t0 = 0;
    const t1 = t0 + Math.pow(d01, alpha);
    const t2 = t1 + Math.pow(d12, alpha);
    const t3 = t2 + Math.pow(d23, alpha);
    const t = t1 + (t2 - t1) * u;

    const lerpPt = (a, b, ta, tb) => {
      const denom = Math.max(tb - ta, EPSILON);
      const wA = (tb - t) / denom;
      const wB = (t - ta) / denom;
      return [
        a[0] * wA + b[0] * wB,
        a[1] * wA + b[1] * wB,
        a[2] * wA + b[2] * wB,
      ];
    };

    const A1 = lerpPt(p0, p1, t0, t1);
    const A2 = lerpPt(p1, p2, t1, t2);
    const A3 = lerpPt(p2, p3, t2, t3);
    const B1 = lerpPt(A1, A2, t0, t2);
    const B2 = lerpPt(A2, A3, t1, t3);
    return lerpPt(B1, B2, t1, t2);
  };

  const dense = [];
  for (let seg = 0; seg < pts.length - 1; seg += 1) {
    const p0 = ext[seg];
    const p1 = ext[seg + 1];
    const p2 = ext[seg + 2];
    const p3 = ext[seg + 3];
    const startIdx = seg === 0 ? 0 : 1;
    for (let s = startIdx; s <= samplesPerSegment; s += 1) {
      const u = s / samplesPerSegment;
      dense.push(evalCatmullRom(p0, p1, p2, p3, u));
    }
  }

  // Uniform arc-length resampling eliminates uneven chord facets across tight vs wide control spans
  if (options.uniformArcLength === false || dense.length < 3) {
    return dense;
  }
  const cumLen = new Float64Array(dense.length);
  for (let i = 1; i < dense.length; i += 1) {
    cumLen[i] = cumLen[i - 1] + len3(sub3(dense[i], dense[i - 1]));
  }
  const totalLen = cumLen[dense.length - 1];
  if (totalLen <= 1e-4) return dense;

  const targetCount = clamp(Math.max(dense.length, Math.round(totalLen / 0.75) + 1), dense.length, 160);
  const resampled = new Array(targetCount);
  resampled[0] = dense[0];
  resampled[targetCount - 1] = dense[dense.length - 1];
  let cursor = 0;
  for (let i = 1; i < targetCount - 1; i += 1) {
    const targetDist = (i / (targetCount - 1)) * totalLen;
    while (cursor < dense.length - 2 && cumLen[cursor + 1] < targetDist) {
      cursor += 1;
    }
    const segLen = Math.max(cumLen[cursor + 1] - cumLen[cursor], EPSILON);
    const frac = clamp((targetDist - cumLen[cursor]) / segLen, 0, 1);
    const a = dense[cursor];
    const b = dense[cursor + 1];
    resampled[i] = [
      a[0] + (b[0] - a[0]) * frac,
      a[1] + (b[1] - a[1]) * frac,
      a[2] + (b[2] - a[2]) * frac,
    ];
  }
  return resampled;
};

const computeParallelTransportFrames = (centerline) => {
  const n = centerline.length;
  const tangents = new Array(n);
  for (let i = 0; i < n; i += 1) {
    if (i === 0) {
      tangents[i] = normalize3(sub3(centerline[1], centerline[0]), [1, 0, 0]);
    } else if (i === n - 1) {
      tangents[i] = normalize3(sub3(centerline[n - 1], centerline[n - 2]), [1, 0, 0]);
    } else {
      tangents[i] = normalize3(sub3(centerline[i + 1], centerline[i - 1]), [1, 0, 0]);
    }
  }

  const normals = new Array(n);
  const binormals = new Array(n);

  const t0 = tangents[0];
  const ref = Math.abs(t0[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  normals[0] = normalize3(cross3(ref, t0), [0, 1, 0]);
  binormals[0] = normalize3(cross3(t0, normals[0]), [0, 0, 1]);

  for (let i = 1; i < n; i += 1) {
    const prevT = tangents[i - 1];
    const curT = tangents[i];
    const prevN = normals[i - 1];
    // Parallel transport: project previous normal onto plane perpendicular to curT
    const dotVal = dot3(prevN, curT);
    const projected = sub3(prevN, scale3(curT, dotVal));
    if (len3(projected) > 1e-4) {
      normals[i] = normalize3(projected, prevN);
    } else {
      const altRef = Math.abs(curT[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      normals[i] = normalize3(cross3(altRef, curT), [0, 1, 0]);
    }
    binormals[i] = normalize3(cross3(curT, normals[i]), binormals[i - 1]);
  }

  return { tangents, normals, binormals };
};

const computeSmoothVertexNormals = (points, polys) => {
  const normals = new Float32Array(points.length);
  for (let p = 0; p < polys.length; p += 4) {
    const i0 = polys[p + 1] * 3;
    const i1 = polys[p + 2] * 3;
    const i2 = polys[p + 3] * 3;

    const ax = points[i1] - points[i0];
    const ay = points[i1 + 1] - points[i0 + 1];
    const az = points[i1 + 2] - points[i0 + 2];
    const bx = points[i2] - points[i0];
    const by = points[i2 + 1] - points[i0 + 1];
    const bz = points[i2 + 2] - points[i0 + 2];

    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;

    normals[i0] += nx; normals[i0 + 1] += ny; normals[i0 + 2] += nz;
    normals[i1] += nx; normals[i1 + 1] += ny; normals[i1 + 2] += nz;
    normals[i2] += nx; normals[i2 + 1] += ny; normals[i2 + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (l > EPSILON) {
      normals[i] /= l;
      normals[i + 1] /= l;
      normals[i + 2] /= l;
    } else {
      normals[i + 2] = 1;
    }
  }
  return normals;
};

/**
 * Generates a closed, watertight, manifold 3D spline tube mesh in world mm coordinates
 * with hemispherical end-caps and exact physical radius = diameterMm / 2.
 */
export const buildNerveCanalMeshData = (canal = {}, options = {}) => {
  const normalized = normalizeNerveCanal(canal);
  const centerline = sampleNerveCanalCenterline(normalized.points, {
    samplesPerSegment: options.samplesPerSegment ?? 18,
  });
  if (centerline.length < 2) {
    return null;
  }

  const radius = normalized.diameterMm * 0.5;
  const nSides = clamp(Math.floor(Number(options.radialSegments) || 28), 12, 48);
  const { tangents, normals, binormals } = computeParallelTransportFrames(centerline);

  // Build ordered rings: start hemispherical cap rings -> spline body rings -> end hemispherical cap rings
  const rings = [];
  const capLatAngles = [0.38, 0.78, 1.16, 1.42]; // 0 = pole, PI/2 = tube rim

  // Start cap pole and latitude rings (pointing along -tangents[0])
  const startCenter = centerline[0];
  const startT = tangents[0];
  const startN = normals[0];
  const startB = binormals[0];
  const startPole = sub3(startCenter, scale3(startT, radius));

  const pushCircleRing = (center, nVec, bVec, ringRadius) => {
    const ring = new Array(nSides);
    for (let s = 0; s < nSides; s += 1) {
      const a = (s / nSides) * TWO_PI;
      const ca = Math.cos(a) * ringRadius;
      const sa = Math.sin(a) * ringRadius;
      ring[s] = [
        center[0] + nVec[0] * ca + bVec[0] * sa,
        center[1] + nVec[1] * ca + bVec[1] * sa,
        center[2] + nVec[2] * ca + bVec[2] * sa,
      ];
    }
    rings.push(ring);
  };

  for (const phi of capLatAngles) {
    const axialOffset = -Math.cos(phi) * radius;
    const ringR = Math.sin(phi) * radius;
    pushCircleRing(add3(startCenter, scale3(startT, axialOffset)), startN, startB, ringR);
  }

  // Spline body rings
  for (let i = 0; i < centerline.length; i += 1) {
    pushCircleRing(centerline[i], normals[i], binormals[i], radius);
  }

  // End hemispherical cap latitude rings and pole (pointing along +tangents[last])
  const last = centerline.length - 1;
  const endCenter = centerline[last];
  const endT = tangents[last];
  const endN = normals[last];
  const endB = binormals[last];
  const endPole = add3(endCenter, scale3(endT, radius));

  for (let k = capLatAngles.length - 1; k >= 0; k -= 1) {
    const phi = capLatAngles[k];
    const axialOffset = Math.cos(phi) * radius;
    const ringR = Math.sin(phi) * radius;
    pushCircleRing(add3(endCenter, scale3(endT, axialOffset)), endN, endB, ringR);
  }

  const numRings = rings.length;
  const vertexCount = 2 + numRings * nSides;
  const points = new Float32Array(vertexCount * 3);

  const writePt = (idx, pt) => {
    points[idx * 3] = pt[0];
    points[idx * 3 + 1] = pt[1];
    points[idx * 3 + 2] = pt[2];
  };

  writePt(0, startPole);
  for (let r = 0; r < numRings; r += 1) {
    const rowStart = 1 + r * nSides;
    for (let s = 0; s < nSides; s += 1) {
      writePt(rowStart + s, rings[r][s]);
    }
  }
  const endPoleIdx = vertexCount - 1;
  writePt(endPoleIdx, endPole);

  // Build strictly outward-facing triangles (note: cross(N, B) = +T, so (rowA[s+1]-rowA[s]) x (rowB[s]-rowA[s]) points outward)
  const triangleCount = nSides + (numRings - 1) * nSides * 2 + nSides;
  const polys = new Uint32Array(triangleCount * 4);
  let ptr = 0;
  const pushTri = (a, b, c) => {
    polys[ptr] = 3;
    polys[ptr + 1] = a;
    polys[ptr + 2] = b;
    polys[ptr + 3] = c;
    ptr += 4;
  };

  // Start pole fan (outward normal = -T since cross(N, B) = +T when B = cross(T, N))
  for (let s = 0; s < nSides; s += 1) {
    const sNext = (s + 1) % nSides;
    pushTri(0, 1 + sNext, 1 + s);
  }

  // Tube body & cap quads (outward radial normals)
  for (let r = 0; r < numRings - 1; r += 1) {
    const rowA = 1 + r * nSides;
    const rowB = 1 + (r + 1) * nSides;
    for (let s = 0; s < nSides; s += 1) {
      const sNext = (s + 1) % nSides;
      const a0 = rowA + s;
      const a1 = rowA + sNext;
      const b0 = rowB + s;
      const b1 = rowB + sNext;
      pushTri(a0, a1, b1);
      pushTri(a0, b1, b0);
    }
  }

  // End pole fan (outward normal = +T)
  const lastRow = 1 + (numRings - 1) * nSides;
  for (let s = 0; s < nSides; s += 1) {
    const sNext = (s + 1) % nSides;
    pushTri(lastRow + s, lastRow + sNext, endPoleIdx);
  }

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i], y = points[i + 1], z = points[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  return {
    points,
    polys,
    vertexCount,
    triangleCount,
    centerline,
    radiusMm: radius,
    diameterMm: normalized.diameterMm,
    bounds: [minX, maxX, minY, maxY, minZ, maxZ],
  };
};

export const buildNerveCanalVtkPolyData = (canal = {}, options = {}) => {
  const mesh = buildNerveCanalMeshData(canal, options);
  if (!mesh) return null;
  const polyData = vtkPolyData.newInstance();
  const vtkPts = vtkPoints.newInstance();
  vtkPts.setData(mesh.points, 3);
  polyData.setPoints(vtkPts);
  const vtkPolys = vtkCellArray.newInstance({ values: mesh.polys });
  polyData.setPolys(vtkPolys);
  const normals = computeSmoothVertexNormals(mesh.points, mesh.polys);
  polyData.getPointData().setNormals(
    vtkDataArray.newInstance({ name: 'Normals', values: normals, numberOfComponents: 3 }),
  );
  return polyData;
};

export const updateNerveCanalVtkPolyDataInPlace = (polyData, canal = {}, options = {}) => {
  if (!polyData) return false;
  const mesh = buildNerveCanalMeshData(canal, options);
  if (!mesh) return false;
  polyData.getPoints().setData(mesh.points, 3);
  polyData.getPolys().setData(mesh.polys);
  const normals = computeSmoothVertexNormals(mesh.points, mesh.polys);
  const existingNormals = polyData.getPointData().getNormals();
  if (existingNormals) {
    existingNormals.setData(normals, 3);
    existingNormals.modified();
  } else {
    polyData.getPointData().setNormals(
      vtkDataArray.newInstance({ name: 'Normals', values: normals, numberOfComponents: 3 }),
    );
  }
  polyData.modified();
  return true;
};

export const buildNerveCanalMeshKey = (canal = {}) => {
  const norm = normalizeNerveCanal(canal);
  if (norm.points.length < 2) return null;
  const ptsKey = norm.points.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)},${p[2].toFixed(2)}`).join(';');
  return `${norm.id}|${norm.diameterMm.toFixed(2)}|${ptsKey}`;
};
