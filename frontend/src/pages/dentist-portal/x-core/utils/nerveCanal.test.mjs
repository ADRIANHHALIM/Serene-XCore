import { buildImplantMeshData, evaluateImplantProfileRadiusMm } from './implantGeometry.mjs';
import { computeImplantEndpoints } from './implantMprMath.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NERVE_CANAL_DEFAULT_DIAMETER_MM,
  buildNerveCanalMeshData,
  buildNerveCanalMeshKey,
  buildNerveCanalVtkPolyData,
  createDefaultNerveCanals,
  normalizeNerveCanal,
  normalizeNerveCanals,
  sampleNerveCanalCenterline,
  updateNerveCanalVtkPolyDataInPlace,
} from './nerveCanalGeometry.mjs';
import {
  NERVE_CLEARANCE_DANGER_MM,
  formatNerveClearanceMm,
  prepareClearanceCanals,
  computeImplantToNerveCanalClearance,
  evaluateAllImplantsNerveClearance,
  projectNerveCanalToSlice,
  scaleOpacityPointsForTranslucentBone,
} from './nerveClearanceMath.mjs';

function assertClosedWatertightManifold(mesh, label) {
  assert.ok(mesh, `${label}: mesh must be non-null`);
  const { points, polys, vertexCount, triangleCount } = mesh;
  assert.ok(vertexCount > 60, `${label}: expected > 60 vertices`);
  assert.ok(triangleCount > 100, `${label}: expected > 100 triangles`);
  assert.equal(points.length, vertexCount * 3);
  assert.equal(polys.length, triangleCount * 4);

  const edges = new Map();
  let signedVol6 = 0;
  for (let t = 0; t < triangleCount; t += 1) {
    const base = t * 4;
    assert.equal(polys[base], 3);
    const v0 = polys[base + 1];
    const v1 = polys[base + 2];
    const v2 = polys[base + 3];
    for (const [a, b] of [[v0, v1], [v1, v2], [v2, v0]]) {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
    const x0 = points[v0 * 3], y0 = points[v0 * 3 + 1], z0 = points[v0 * 3 + 2];
    const x1 = points[v1 * 3], y1 = points[v1 * 3 + 1], z1 = points[v1 * 3 + 2];
    const x2 = points[v2 * 3], y2 = points[v2 * 3 + 1], z2 = points[v2 * 3 + 2];
    signedVol6 += x0 * (y1 * z2 - z1 * y2) - y0 * (x1 * z2 - z1 * x2) + z0 * (x1 * y2 - y1 * x2);
  }
  let nonManifold = 0;
  for (const count of edges.values()) {
    if (count !== 2) nonManifold += 1;
  }
  assert.equal(nonManifold, 0, `${label}: tube mesh must be 100% closed watertight manifold`);
  assert.ok(signedVol6 / 6 > 0, `${label}: tube mesh must have positive outward signed volume`);
}

test('IAN spline tube generates watertight closed manifold mesh with accurate physical diameter (mm)', () => {
  const defaults = createDefaultNerveCanals();
  assert.equal(defaults.length, 2);
  assert.equal(defaults[0].id, 'ian_left');
  assert.equal(defaults[1].id, 'ian_right');
  assert.equal(defaults[0].diameterMm, NERVE_CANAL_DEFAULT_DIAMETER_MM);

  // Curved mandibular canal path in 3D world mm
  const canal = {
    id: 'ian_left',
    label: 'IAN Left',
    diameterMm: 2.6,
    visible: true,
    points: [
      [32, 20, 46],
      [34, 34, 38],
      [35, 50, 35],
      [31, 64, 37],
    ],
  };

  const sampled = sampleNerveCanalCenterline(canal.points, { samplesPerSegment: 10 });
  assert.ok(sampled.length >= 31, 'Centripetal Catmull-Rom should subdivide control segments smoothly');

  const mesh = buildNerveCanalMeshData(canal, { radialSegments: 20, samplesPerSegment: 10 });
  assertClosedWatertightManifold(mesh, 'ian_left');

  // Verify radial distance of mid-tube vertices matches physical radius (1.30 mm)
  const expectedRadius = 1.3;
  const midCenterIdx = Math.floor(mesh.centerline.length / 2);
  const midCenter = mesh.centerline[midCenterIdx];
  const midRingIdx = 4 + midCenterIdx; // 4 start-cap latitude rings precede body rings
  const ringVertexStart = 1 + midRingIdx * 20;
  for (let s = 0; s < 20; s += 1) {
    const vi = (ringVertexStart + s) * 3;
    const dist = Math.hypot(
      mesh.points[vi] - midCenter[0],
      mesh.points[vi + 1] - midCenter[1],
      mesh.points[vi + 2] - midCenter[2],
    );
    assert.ok(Math.abs(dist - expectedRadius) < 1e-3, `Tube radius ${dist}mm must equal ${expectedRadius}mm`);
  }

  // Verify VTK PolyData attaches smooth unit vertex normals and supports zero-alloc in-place updates
  const poly = buildNerveCanalVtkPolyData(canal, { radialSegments: 20 });
  const normals = poly.getPointData().getNormals();
  assert.ok(normals);
  assert.equal(normals.getNumberOfTuples(), mesh.vertexCount);
  assert.ok(buildNerveCanalMeshKey(canal)?.includes('ian_left|2.60|'));

  const movedCanal = {
    ...canal,
    points: canal.points.map((pt, idx) => (idx === 1 ? [pt[0] + 2, pt[1], pt[2] + 1.5] : pt)),
  };
  assert.equal(updateNerveCanalVtkPolyDataInPlace(poly, movedCanal, { radialSegments: 18, samplesPerSegment: 10 }), true);
  assert.ok(poly.getNumberOfPoints() > 100);
});

test('surface-to-surface implant-to-IAN clearance distinguishes safe (>2.0mm), danger (<2.0mm), and intersection (0.0mm)', () => {
  // Straight horizontal canal along Y at x = 50, z = 40, diameter = 2.5 mm (radius = 1.25 mm)
  const canals = normalizeNerveCanals([
    {
      id: 'ian_left',
      label: 'IAN Left',
      diameterMm: 2.5,
      visible: true,
      points: [
        [50, 20, 40],
        [50, 50, 40],
        [50, 80, 40],
      ],
    },
  ]);

  // Upright cylindrical implant: diameter = 4.0 mm (r = 2.0 mm), length = 10.0 mm.
  // Collar at z = pos.z + 5, apex at z = pos.z - 5 (axis = [0,0,-1]).
  // Note: apex hemisphere tip is at z = pos.z - 5 (evaluateImplantProfileRadiusMm(10) ~ 0.15 mm at tip).
  const baseImplant = {
    id: 'imp-1',
    geometryType: 'cylindrical',
    diameter: 4.0,
    length: 10.0,
    pitchDeg: 0,
    rollDeg: 0,
  };

  // Case 1: Safe (> 2.0 mm) — positioned laterally at x = 56.5, mid-body level z = 40 (center dist = 6.5, minus implant r 2.0 and nerve r 1.25 = 3.25 mm)
  const safeImplant = { ...baseImplant, position: [56.5, 50, 40] };
  const safeRes = computeImplantToNerveCanalClearance(safeImplant, canals);
  assert.ok(safeRes, 'Expected clearance result');
  assert.equal(safeRes.isDanger, false);
  assert.equal(safeRes.severity, 'safe');
  assert.ok(Math.abs(safeRes.clearanceMm - 3.25) < 0.08, `Expected ~3.25mm safe clearance, got ${safeRes.clearanceMm}`);

  // Case 2: Danger (< 2.0 mm) — lateral at x = 54.4, mid-body level z = 40 (center dist = 4.4, minus 2.0 - 1.25 = 1.15 mm)
  const dangerImplant = { ...baseImplant, position: [54.4, 50, 40] };
  const dangerRes = computeImplantToNerveCanalClearance(dangerImplant, canals);
  assert.equal(dangerRes.isDanger, true);
  assert.equal(dangerRes.severity, 'danger');
  assert.ok(dangerRes.clearanceMm > 0.9 && dangerRes.clearanceMm < NERVE_CLEARANCE_DANGER_MM, `Expected ~1.15mm danger clearance, got ${dangerRes.clearanceMm}`);
  assert.equal(dangerRes.canalId, 'ian_left');

  // Case 2b: Apical Danger (< 2.0 mm) — implant apex at z = 43.0 directly above canal at z = 40.0 (3.0 - nerve r 1.25 = 1.75 mm)
  const apicalDangerImplant = { ...baseImplant, position: [50, 50, 48.0] };
  const apicalRes = computeImplantToNerveCanalClearance(apicalDangerImplant, canals);
  assert.equal(apicalRes.isDanger, true);
  assert.ok(Math.abs(apicalRes.clearanceMm - 1.75) < 0.08, `Expected ~1.75mm apical clearance, got ${apicalRes.clearanceMm}`);

  // Case 3: Intersection (0.0 mm) — implant cuts straight through canal at x = 50, z = 43
  const hitImplant = { ...baseImplant, position: [50, 50, 43] };
  const hitRes = computeImplantToNerveCanalClearance(hitImplant, canals);
  assert.equal(hitRes.clearanceMm, 0);
  assert.equal(hitRes.isIntersecting, true);
  assert.equal(hitRes.isDanger, true);

  // Batch evaluation
  const batch = evaluateAllImplantsNerveClearance(
    [
      { ...safeImplant, id: 'safe-1' },
      { ...dangerImplant, id: 'danger-1' },
      { ...hitImplant, id: 'hit-1' },
    ],
    canals,
  );
  assert.deepEqual(batch.dangerIds.sort(), ['danger-1', 'hit-1']);
  assert.equal(batch.byId['safe-1'].isDanger, false);
});

test('projectNerveCanalToSlice projects exact 2D cross-section ellipses and near-slice path on MPR planes', () => {
  const dims = [100, 100, 100];
  const spacing = [1.0, 1.0, 1.0];
  const origin = [0, 0, 0];

  // Canal running anterior-posterior along Y (20 -> 80) at x = 40, z = 50, diameter = 2.6 mm (radius = 1.3 mm)
  const canal = {
    id: 'ian_right',
    label: 'IAN Right',
    diameterMm: 2.6,
    visible: true,
    points: [
      [40, 20, 50],
      [40, 50, 50],
      [40, 80, 50],
    ],
  };

  // Coronal plane at y = 50 (perpendicular to canal) must yield an exact circular cross-section r = 1.3 mm
  const coronal = projectNerveCanalToSlice(canal, 'coronal', 50, dims, spacing, origin);
  assert.equal(coronal.intersects, true);
  assert.equal(coronal.crossSections.length, 1);
  assert.ok(Math.abs(coronal.crossSections[0].centerWorld[0] - 40) < 0.05);
  assert.ok(Math.abs(coronal.crossSections[0].centerWorld[1] - 50) < 0.05);
  assert.ok(Math.abs(coronal.crossSections[0].centerWorld[2] - 50) < 0.05);
  assert.ok(Math.abs(coronal.crossSections[0].minorRadiusMm - 1.3) < 0.05);
  assert.ok(Math.abs(coronal.crossSections[0].majorRadiusMm - 1.3) < 0.05);
  assert.equal(coronal.crossSections[0].polygonWorld.length, 24);

  // Axial plane at z = 50 (parallel, containing canal) must emit a full near-slice polyline
  const axial = projectNerveCanalToSlice(canal, 'axial', 50, dims, spacing, origin);
  assert.equal(axial.intersects, true);
  assert.ok(axial.nearSlicePaths.length >= 1 && axial.nearSlicePaths[0].length > 10);

  // Far coronal slice y = 5 must not intersect
  const far = projectNerveCanalToSlice(canal, 'coronal', 5, dims, spacing, origin);
  assert.equal(far.intersects, false);
  assert.equal(far.crossSections.length, 0);
});

test('scaleOpacityPointsForTranslucentBone preserves baseline 100% when OFF and reduces bone opacity when ON', () => {
  const baseline = [
    [0.0, 0.0],
    [0.25, 0.0],
    [0.35, 0.45],
    [0.55, 0.92],
    [0.85, 0.98],
  ];

  const off = scaleOpacityPointsForTranslucentBone(baseline, false);
  assert.deepEqual(off, baseline);

  const on = scaleOpacityPointsForTranslucentBone(baseline, true);
  assert.equal(on[0][1], 0);
  assert.equal(on[1][1], 0);
  // Bone midpoint scaled to translucent (~0.24x)
  assert.ok(on[2][1] > 0.08 && on[2][1] < 0.16, `Expected translucent bone mid opacity, got ${on[2][1]}`);
  assert.ok(on[3][1] > 0.18 && on[3][1] < 0.30, `Expected translucent cortical opacity, got ${on[3][1]}`);
  // Dense enamel top keeps higher readability than mid-bone
  assert.ok(on[4][1] > on[3][1] * 1.5, 'Dense enamel peak should remain more readable than cortical bone');
});

const fixture = {
  id: 'fixture', geometryType: 'cylindrical', diameter: 4, length: 10,
  position: [0, 0, 0], pitchDeg: 0, rollDeg: 0,
};
const transverse = (x, z, id = 'ian_right') => ({
  id, diameterMm: 2.5, points: [[x, -3, z], [x, 3, z]],
});

for (const [x, z, intersects] of [[1.9, -7.65, false], [1.3, -5.95, true]]) {
  test('rounded apex detects ' + (intersects ? 'penetration' : 'previous false-safe'), () => {
    const result = computeImplantToNerveCanalClearance(fixture, [transverse(x, z)]);
    assert.equal(result.isDanger, true);
    assert.equal(result.isIntersecting, intersects);
    assert.equal(result.clearanceMm, Math.max(0, result.rawSurfaceDistanceMm));

    // Independent dense meridian scan for this transverse geometry.
    const { spec } = computeImplantEndpoints(fixture);
    let reference = Infinity;
    for (let i = 0; i <= 100000; i++) {
      const depth = i / 10000;
      const gap = Math.max(0, x - evaluateImplantProfileRadiusMm(depth, spec));
      reference = Math.min(reference, Math.hypot(gap, z - (5 - depth)) - 1.25);
    }
    assert.ok(Math.abs(reference - result.rawSurfaceDistanceMm) < 1e-6);

    // Each actual mesh vertex gives an upper bound on the minimum.
    const { points } = buildImplantMeshData(fixture, { axis: [0, 0, -1], radialSegments: 32 });
    let vertexGap = Infinity;
    for (let i = 0; i < points.length; i += 3) {
      vertexGap = Math.min(vertexGap, Math.hypot(points[i] - x,
        Math.max(0, Math.abs(points[i + 1]) - 3), points[i + 2] - z) - 1.25);
    }
    assert.ok(vertexGap < (intersects ? 0 : 2));
    assert.ok(result.rawSurfaceDistanceMm <= vertexGap + 1e-6);
  });
}

test('hidden nearest IAN remains active in direct, drag and batch clearance', () => {
  const near = transverse(4, 0);
  const far = transverse(8, 0, 'ian_left');
  const expected = computeImplantToNerveCanalClearance(fixture, [near, far]);
  const hidden = [{ ...near, visible: false }, far];
  assert.equal(normalizeNerveCanal(hidden[0]).side, 'right');
  assert.equal(expected.canalLabel, 'IAN Right');
  assert.equal(expected.isDanger, true);
  assert.deepEqual(computeImplantToNerveCanalClearance(fixture, hidden), expected);
  assert.deepEqual(computeImplantToNerveCanalClearance(fixture, prepareClearanceCanals(hidden)), expected);
  const batch = evaluateAllImplantsNerveClearance([fixture], hidden);
  assert.deepEqual(batch.byId.fixture, expected);
  assert.deepEqual(batch.dangerIds, ['fixture']);
  assert.equal(computeImplantToNerveCanalClearance(fixture, [{ points: [[0, 0, 0]] }]), null);
});

test('strict boundary and HUD preserve the difference between 1.999 and 2.000 mm', () => {
  for (const gap of [1.999, 1.99999, 2, 2.001]) {
    // Canal control points are stored to 0.001 mm. Shift the fixture for finer offsets.
    const shifted = { ...fixture, position: [2 - gap, 0, 0] };
    const result = computeImplantToNerveCanalClearance(shifted, [transverse(5.25, 0)]);
    assert.ok(Math.abs(result.clearanceMm - gap) < 1e-12);
    assert.equal(result.isDanger, gap < 2);
    assert.equal(formatNerveClearanceMm(result.clearanceMm),
      gap === 1.999 ? '1.999' : gap < 2 ? '<2.0' : '2.0');
  }
  const tangent = computeImplantToNerveCanalClearance(fixture, [transverse(0, -6.25)]);
  assert.equal(tangent.rawSurfaceDistanceMm, 0);
  assert.equal(tangent.isIntersecting, true);
});

test('oblique canal near a tapered thread stays within the production mesh upper bound', () => {
  const tapered = { ...fixture, geometryType: 'tapered' };
  const canal = { points: [[4.7, -3, -2], [4.4, 3, -4]], diameterMm: 2.5 };
  const result = computeImplantToNerveCanalClearance(tapered, [canal]);
  const { points } = buildImplantMeshData(tapered, { axis: [0, 0, -1], radialSegments: 64 });
  const [a, b] = canal.points;
  const v = b.map((coord, i) => coord - a[i]);
  const vv = v.reduce((sum, c) => sum + c * c, 0);
  let upper = Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const w = a.map((coord, j) => points[i + j] - coord);
    const t = Math.min(1, Math.max(0, w.reduce((sum, c, j) => sum + c * v[j], 0) / vv));
    upper = Math.min(upper, Math.hypot(...w.map((c, j) => c - t * v[j])) - 1.25);
  }
  assert.ok(upper < 2);
  assert.ok(result.rawSurfaceDistanceMm <= upper + 1e-6);
  assert.ok(upper - result.rawSurfaceDistanceMm < 0.1);
  assert.equal(result.isDanger, true);
});
