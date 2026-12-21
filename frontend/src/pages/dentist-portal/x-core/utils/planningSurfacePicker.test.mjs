import test from 'node:test';
import assert from 'node:assert/strict';

import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData.js';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray.js';
import vtkRenderer from '@kitware/vtk.js/Rendering/Core/Renderer.js';
import vtkRenderWindowViewNode from '@kitware/vtk.js/Rendering/SceneGraph/RenderWindowViewNode.js';

import {
  computeImplantCenterFromCollarHit,
  computePointerWorldRay,
  invertRowMajorMat4,
  pickPlanningVolumeSurface,
  raycastVolumeSurfaceStrict,
} from './planningSurfacePicker.mjs';
import {
  computeImplantEndpoints,
  implantDirectionFromAngles,
  normalizeImplant,
} from './implantMprMath.mjs';
import { normalizeNerveCanals } from './nerveCanalGeometry.mjs';

function makeImageData({
  extent = [0, 20, 0, 20, 0, 20],
  spacing = [1, 1, 1],
  origin = [0, 0, 0],
  direction = null,
  ArrayType = Float32Array,
  components = 1,
  fillFn,
}) {
  const img = vtkImageData.newInstance();
  img.setExtent(...extent);
  img.setSpacing(...spacing);
  img.setOrigin(...origin);
  if (direction) {
    img.setDirection(direction);
  }
  const nx = extent[1] - extent[0] + 1;
  const ny = extent[3] - extent[2] + 1;
  const nz = extent[5] - extent[4] + 1;
  const total = nx * ny * nz * components;
  const raw = ArrayType === Array ? new Array(total).fill(0) : new ArrayType(total);

  for (let k = extent[4]; k <= extent[5]; k += 1) {
    for (let j = extent[2]; j <= extent[3]; j += 1) {
      for (let i = extent[0]; i <= extent[1]; i += 1) {
        const w = [0, 0, 0];
        img.indexToWorld([i, j, k], w);
        const flat = ((i - extent[0]) + (j - extent[2]) * nx + (k - extent[4]) * nx * ny) * components;
        const val = fillFn ? fillFn(i, j, k, w[0], w[1], w[2]) : 0;
        raw[flat] = val;
      }
    }
  }

  img.getPointData().setScalars(vtkDataArray.newInstance({
    name: 'Scalars',
    values: raw,
    numberOfComponents: components,
  }));
  return img;
}

function makeMockVtkViewAndRenderer({
  fbWidth = 1000,
  fbHeight = 500,
  cssWidth = 1000,
  cssHeight = 500,
  cssLeft = 0,
  cssTop = 0,
  cameraPosition = [10, 10, 60],
  focalPoint = [10, 10, 10],
  viewUp = [0, 1, 0],
  clippingRange = [1, 200],
  parallelProjection = false,
  parallelScale = 25,
  viewport = [0, 0, 1, 1],
} = {}) {
  const renderer = vtkRenderer.newInstance();
  renderer.setViewport(...viewport);
  const cam = renderer.getActiveCamera();
  cam.setPosition(...cameraPosition);
  cam.setFocalPoint(...focalPoint);
  cam.setViewUp(...viewUp);
  cam.setClippingRange(...clippingRange);
  cam.setParallelProjection(parallelProjection);
  if (parallelProjection) cam.setParallelScale(parallelScale);

  const view = {};
  const model = { size: [fbWidth, fbHeight] };
  vtkRenderWindowViewNode.extend(view, model, { size: [fbWidth, fbHeight] });
  view.getFramebufferSize = () => [fbWidth, fbHeight];
  view.getSize = () => [fbWidth, fbHeight];
  view.getCanvas = () => ({
    getBoundingClientRect: () => ({ left: cssLeft, top: cssTop, width: cssWidth, height: cssHeight }),
  });

  return { view, renderer };
}

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// 01. Background ray returns null.
test('01. background ray returns null', () => {
  const img = makeImageData({ fillFn: (i, j, k) => (i >= 8 && i <= 12 && j >= 8 && j <= 12 && k >= 8 && k <= 12 ? 0.9 : 0.0) });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [1, 1, 50],
    rayDirection: [0, 0, -1],
    tMaxMm: 100,
    imageData: img,
    threshold: 0.4,
  });
  assert.equal(hit, null);
});

// 02. Empty scalar volume returns null.
test('02. empty scalar volume returns null', () => {
  const img = makeImageData({ fillFn: () => 0.0 });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [10, 10, 50],
    rayDirection: [0, 0, -1],
    tMaxMm: 100,
    imageData: img,
    threshold: 0.4,
  });
  assert.equal(hit, null);
});

// 03 & 04. CPU miss never returns focal plane and never returns bounding-box entry.
test('03 & 04. CPU miss never falls back to focal plane or bounding-box entry', () => {
  const img = makeImageData({ fillFn: () => 0.05 });
  const { view, renderer } = makeMockVtkViewAndRenderer({
    cameraPosition: [10, 10, 60],
    focalPoint: [10, 10, 10],
  });
  const hit = pickPlanningVolumeSurface({
    clientX: 500,
    clientY: 250,
    view,
    renderer,
    mapper: { getInputData: () => img, getClippingPlanes: () => [] },
    threshold: 0.4,
  });
  assert.equal(hit, null, 'Miss must return strictly null (never focal plane or AABB entry)');
});

// 05. Planar analytical threshold crossing.
test('05. planar analytical threshold crossing (<= 0.05 mm analytical error, <= 0.025 mm interval)', () => {
  // Linear ramp in Z: s(z) = (15 - z) / 10 -> crosses B = 0.4 at exact z = 11.0 mm
  const img = makeImageData({
    extent: [0, 20, 0, 20, 0, 20],
    spacing: [1, 1, 1],
    fillFn: (_i, _j, _k, _x, _y, z) => (15 - z) / 10,
  });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [10, 10, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.4,
  });
  assert.ok(hit);
  assert.ok(Math.abs(hit.world[2] - 11.0) <= 0.05, `Expected z=11.0, got ${hit.world[2]}`);
  assert.ok(hit.refinementIntervalMm <= 0.025);
});

// 06. Oblique planar threshold crossing.
test('06. oblique planar threshold crossing', () => {
  // Linear plane f(x,y,z) = 0.2*x + 0.3*y - 0.5*z + 5.0; crosses B = 0.4 along oblique ray
  const origin = [2, 3, 25];
  const rawDir = [0.35, 0.25, -0.9];
  const dLen = Math.hypot(...rawDir);
  const dir = rawDir.map((v) => v / dLen);
  const f = (x, y, z) => 0.2 * x + 0.3 * y - 0.5 * z + 5.0;
  // Analytical t: f(origin + t*dir) = 0.4
  const f0 = f(...origin);
  const df = 0.2 * dir[0] + 0.3 * dir[1] - 0.5 * dir[2];
  const expectedT = (0.4 - f0) / df;
  const expectedWorld = origin.map((v, idx) => v + dir[idx] * expectedT);

  const img = makeImageData({
    extent: [0, 24, 0, 24, 0, 24],
    fillFn: (_i, _j, _k, x, y, z) => f(x, y, z),
  });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: origin,
    rayDirection: dir,
    tMaxMm: 60,
    imageData: img,
    threshold: 0.4,
  });
  assert.ok(hit);
  assert.ok(dist3(hit.world, expectedWorld) <= 0.05, `Analytical error ${dist3(hit.world, expectedWorld)}mm`);
  assert.ok(hit.refinementIntervalMm <= 0.025);
});

// 07. Sphere surface intersection.
test('07. sphere surface intersection', () => {
  // Smooth signed-distance sphere centered at (12, 12, 12), radius = 5.0 mm:
  // s(r) = 0.4 + (5.0 - r) * 0.2 -> crosses B = 0.4 at exact r = 5.0 mm (z = 17.0 mm along center ray)
  const img = makeImageData({
    extent: [0, 24, 0, 24, 0, 24],
    spacing: [0.5, 0.5, 0.5],
    origin: [6, 6, 6],
    fillFn: (_i, _j, _k, x, y, z) => 0.4 + (5.0 - Math.hypot(x - 12, y - 12, z - 12)) * 0.2,
  });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [12, 12, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 50,
    imageData: img,
    threshold: 0.4,
  });
  assert.ok(hit);
  assert.ok(Math.abs(hit.world[2] - 17.0) <= 0.05, `Sphere hit z=${hit.world[2]} expected ~17.0`);
});

// 08. Thin cortical shell (1-voxel thick shell).
test('08. thin cortical shell (1 voxel thick) is detected accurately', () => {
  const img = makeImageData({
    extent: [0, 20, 0, 20, 0, 20],
    spacing: [0.5, 0.5, 0.5],
    fillFn: (_i, _j, k) => (k === 14 ? 0.85 : 0.05),
  });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [5, 5, 20],
    rayDirection: [0, 0, -1],
    tMaxMm: 40,
    imageData: img,
    threshold: 0.45,
  });
  assert.ok(hit);
  // Between k=15 (z=7.5, s=0.05) and k=14 (z=7.0, s=0.85), crossing 0.45 is at exact z = 7.25 mm
  assert.ok(Math.abs(hit.world[2] - 7.25) <= 0.01, `Expected thin shell z=7.25, got ${hit.world[2]}`);
});

// 09. Concave surface first intersection.
test('09. concave bowl surface hits first near rim wall, not back wall', () => {
  // C-shaped concave shell open toward +Z: front lip at z in [13,15] for x<=9, deep cavity at x=10..14 (floor z=6)
  const img = makeImageData({
    extent: [0, 20, 0, 20, 0, 20],
    fillFn: (i, _j, k) => {
      if (k <= 6) return 0.9; // floor of concavity
      if (i <= 9 && k >= 13 && k <= 15) return 0.9; // near overhanging lip
      return 0.0;
    },
  });
  const hitLip = raycastVolumeSurfaceStrict({
    rayOrigin: [8, 10, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.45,
  });
  const hitCavity = raycastVolumeSurfaceStrict({
    rayOrigin: [12, 10, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.45,
  });
  assert.ok(hitLip && hitCavity);
  assert.ok(hitLip.world[2] > 15.0 && hitLip.world[2] < 16.0);
  assert.ok(hitCavity.world[2] > 6.0 && hitCavity.world[2] < 7.0);
});

// 10. Multiple separated surfaces -> nearest valid hit.
test('10. multiple separated surfaces return nearest valid entering hit', () => {
  const img = makeImageData({
    extent: [0, 10, 0, 10, 0, 30],
    fillFn: (_i, _j, k) => ((k >= 22 && k <= 24) || (k >= 6 && k <= 10) ? 0.9 : 0.0),
  });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [5, 5, 40],
    rayDirection: [0, 0, -1],
    tMaxMm: 80,
    imageData: img,
    threshold: 0.45,
  });
  assert.ok(hit);
  assert.ok(hit.world[2] > 24.0 && hit.world[2] < 25.0, `Expected near wall ~24.5, got ${hit.world[2]}`);
});

// 11 & 12. Low-density foreground below threshold + Scalar range [0, 0.8], B=0.4, foreground=0.31.
test('11 & 12. scalar range [0, 0.8], B=0.4, foreground=0.31 returns null (no double-normalization or 0.92 lowering)', () => {
  // Put a single voxel at 0.8 far away so scalar range is [0, 0.8], and foreground along ray is 0.31 (< 0.4).
  // Old buggy picker did 0.4 * 0.92 * 0.8 = 0.2944 -> FALSE HIT on 0.31!
  const img = makeImageData({
    extent: [0, 16, 0, 16, 0, 16],
    fillFn: (i, j, k) => {
      if (i === 0 && j === 0 && k === 0) return 0.8;
      if (i >= 6 && i <= 10 && j >= 6 && j <= 10 && k >= 6 && k <= 10) return 0.31;
      return 0.0;
    },
  });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [8, 8, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.4,
  });
  assert.equal(hit, null, 'Foreground 0.31 must NOT hit threshold 0.4 even when volume max is 0.8');
});

// 13. Negative scalar range (e.g. true Hounsfield Units [-1000, 2000]).
test('13. negative scalar range (true HU [-1000, 2000], B = 300 HU)', () => {
  // Ramp: s(z) = -1000 + (20 - z) * 150 -> crosses 300 at z = 20 - 1300/150 = 11.3333 mm
  const img = makeImageData({
    extent: [0, 12, 0, 12, 0, 20],
    fillFn: (_i, _j, _k, _x, _y, z) => -1000 + (20 - z) * 150,
  });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [6, 6, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 300,
  });
  assert.ok(hit);
  assert.ok(Math.abs(hit.world[2] - (20 - 1300 / 150)) <= 0.05);
});

// 14. Threshold changes take effect immediately without any mesh rebuild.
test('14. threshold change immediately shifts hit position without mesh rebuild', () => {
  const img = makeImageData({
    extent: [0, 10, 0, 10, 0, 20],
    fillFn: (_i, _j, _k, _x, _y, z) => (20 - z) / 20,
  });
  const hitLow = raycastVolumeSurfaceStrict({
    rayOrigin: [5, 5, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.25, // z = 15
  });
  const hitHigh = raycastVolumeSurfaceStrict({
    rayOrigin: [5, 5, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.75, // z = 5
  });
  assert.ok(hitLow && hitHigh);
  assert.ok(Math.abs(hitLow.world[2] - 15.0) <= 0.02);
  assert.ok(Math.abs(hitHigh.world[2] - 5.0) <= 0.02);
});

// 15. Anisotropic spacing.
test('15. anisotropic spacing [0.3, 0.5, 1.25]', () => {
  const img = makeImageData({
    extent: [0, 10, 0, 10, 0, 10],
    spacing: [0.3, 0.5, 1.25],
    fillFn: (_i, _j, _k, _x, _y, z) => (10.0 - z) / 10.0, // crosses 0.4 at z = 6.0 mm
  });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [1.5, 2.5, 20],
    rayDirection: [0, 0, -1],
    tMaxMm: 40,
    imageData: img,
    threshold: 0.4,
  });
  assert.ok(hit);
  assert.ok(Math.abs(hit.world[2] - 6.0) <= 0.05);
  assert.ok(Math.abs(hit.ijk[2] - 6.0 / 1.25) <= 0.05);
});

// 16. Nonzero origin.
test('16. nonzero origin [-50, -30, 100]', () => {
  const img = makeImageData({
    extent: [0, 10, 0, 10, 0, 10],
    spacing: [1, 1, 1],
    origin: [-50, -30, 100],
    fillFn: (_i, _j, _k, _x, _y, z) => (108 - z) / 10, // crosses 0.4 at z = 104
  });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [-45, -25, 130],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.4,
  });
  assert.ok(hit);
  assert.ok(Math.abs(hit.world[0] - (-45)) < 1e-6);
  assert.ok(Math.abs(hit.world[1] - (-25)) < 1e-6);
  assert.ok(Math.abs(hit.world[2] - 104.0) <= 0.05);
});

// 17. Nonzero extent [5..15, -4..6, 10..20].
test('17. nonzero extent [5..15, -4..6, 10..20]', () => {
  const img = makeImageData({
    extent: [5, 15, -4, 6, 10, 20],
    spacing: [1, 1, 1],
    origin: [0, 0, 0],
    fillFn: (_i, _j, _k, _x, _y, z) => (18 - z) / 10, // crosses 0.4 at z = 14
  });
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [10, 1, 35],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.4,
  });
  assert.ok(hit);
  assert.ok(Math.abs(hit.world[2] - 14.0) <= 0.05);
  assert.ok(Math.abs(hit.ijk[0] - 10) < 1e-5);
  assert.ok(Math.abs(hit.ijk[1] - 1) < 1e-5);
  assert.ok(Math.abs(hit.ijk[2] - 14) <= 0.05);
});

// 18. Rotated image direction matrix (45 deg rotation around Z).
test('18. rotated image direction matrix', () => {
  const c = Math.SQRT1_2;
  const s = Math.SQRT1_2;
  const direction = [
    c, -s, 0,
    s,  c, 0,
    0,  0, 1,
  ];
  // Ramp along image I axis (i = 0..16): crosses 0.5 at i = 8 -> world x = 8*c - 8*s = 0, y = 8*s + 8*c = 11.3137
  const img = makeImageData({
    extent: [0, 16, 0, 16, 0, 16],
    spacing: [1, 1, 1],
    origin: [0, 0, 0],
    direction,
    fillFn: (i) => (16 - i) / 16, // crosses 0.5 at i = 8
  });
  // Shoot ray from high I toward low I along rotated +I axis (-c, -s, 0) passing through i=8,j=8,k=8
  const pAt16 = [0, 0, 0];
  const pAt8 = [0, 0, 0];
  img.indexToWorld([16, 8, 8], pAt16);
  img.indexToWorld([8, 8, 8], pAt8);
  const rayDir = [pAt8[0] - pAt16[0], pAt8[1] - pAt16[1], pAt8[2] - pAt16[2]];
  const rayOrigin = [pAt16[0] - rayDir[0], pAt16[1] - rayDir[1], pAt16[2] - rayDir[2]];

  const hit = raycastVolumeSurfaceStrict({
    rayOrigin,
    rayDirection: rayDir,
    tMaxMm: 50,
    imageData: img,
    threshold: 0.5,
  });
  assert.ok(hit);
  assert.ok(dist3(hit.world, pAt8) <= 0.05, `Rotated direction hit error ${dist3(hit.world, pAt8)}mm`);
});

// 19. Non-identity actor transform (VTK row-major translation + 90 deg rotation around Z).
test('19. non-identity actor transform (row-major VTK Prop3D matrix)', () => {
  // Image has plane crossing at data z = 6.0 mm. Actor translates by (+100, -40, +25) and rotates 90 deg around Z.
  const img = makeImageData({
    extent: [0, 12, 0, 12, 0, 12],
    fillFn: (_i, _j, _k, _x, _y, z) => (10 - z) / 10, // crosses 0.4 at data z = 6.0
  });
  // Row-major 4x4: Rz(90) + T(100, -40, 25):
  // worldX = -dataY + 100, worldY = dataX - 40, worldZ = dataZ + 25
  const actorMatrix = new Float64Array([
    0, -1, 0, 100,
    1,  0, 0, -40,
    0,  0, 1,  25,
    0,  0, 0,   1,
  ]);
  // Data point (6, 6, 6) maps to world (94, -34, 31)
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [94, -34, 60],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.4,
    actorMatrix,
  });
  assert.ok(hit);
  assert.ok(dist3(hit.world, [94, -34, 31]) <= 0.05, `Actor transform hit=${hit.world}`);
});

// 20. Ray parallel to X, Y, Z axes (both positive and negative directions).
test('20. rays parallel to X/Y/Z axes (positive and negative)', () => {
  const img = makeImageData({
    extent: [0, 12, 0, 12, 0, 12],
    fillFn: (i, j, k) => (i >= 4 && i <= 8 && j >= 4 && j <= 8 && k >= 4 && k <= 8 ? 0.9 : 0.0),
  });
  const cases = [
    { o: [-5, 6, 6], d: [1, 0, 0], axis: 0, expect: 3.5 },
    { o: [20, 6, 6], d: [-1, 0, 0], axis: 0, expect: 8.5 },
    { o: [6, -5, 6], d: [0, 1, 0], axis: 1, expect: 3.5 },
    { o: [6, 20, 6], d: [0, -1, 0], axis: 1, expect: 8.5 },
  ];
  for (const tc of cases) {
    const hit = raycastVolumeSurfaceStrict({
      rayOrigin: tc.o,
      rayDirection: tc.d,
      tMaxMm: 50,
      imageData: img,
      threshold: 0.45,
    });
    assert.ok(hit, `Axis ${tc.axis} dir ${tc.d} should hit`);
    assert.ok(Math.abs(hit.world[tc.axis] - tc.expect) <= 0.02);
  }
});

// 21. Crop excludes foreground (and artificial cut face through solid bone returns null!).
test('21. crop plane excludes foreground and never falsely picks solid clip boundary', () => {
  // Solid block z in [4, 14]
  const img = makeImageData({
    extent: [0, 12, 0, 12, 0, 18],
    fillFn: (_i, _j, k) => (k >= 4 && k <= 14 ? 0.9 : 0.0),
  });
  // Case A: Crop plane keeps z <= 3 (excludes entire block)
  const hitExcluded = raycastVolumeSurfaceStrict({
    rayOrigin: [6, 6, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.45,
    clippingPlanes: [{ origin: [0, 0, 3], normal: [0, 0, -1] }],
  });
  assert.equal(hitExcluded, null);

  // Case B: Crop plane cuts directly through solid interior at z = 10 (keeps z <= 10).
  // Ray enters kept half-space at z = 10 already INSIDE bone (scalar 0.9 >= 0.45) and stays inside until exit -> must return NULL!
  const hitCutFace = raycastVolumeSurfaceStrict({
    rayOrigin: [6, 6, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.45,
    clippingPlanes: [{ origin: [0, 0, 10], normal: [0, 0, -1] }],
  });
  assert.equal(hitCutFace, null, 'Artificial crop boundary cutting through solid tissue must not register as anatomical cortex');
});

// 22. Slab planes exclude foreground outside slab and allow anatomical entering crossing inside slab.
test('22. slab clipping excludes foreground outside slab and hits anatomical surface inside slab', () => {
  // Front wall at z=16, back wall at z=8
  const img = makeImageData({
    extent: [0, 12, 0, 12, 0, 20],
    fillFn: (_i, _j, k) => ((k >= 15 && k <= 17) || (k >= 7 && k <= 9) ? 0.9 : 0.0),
  });
  // Slab keeps z in [4, 12]: hides front wall at z=16, reveals anatomical entering crossing at z=9.5!
  const slabPlanes = [
    { origin: [0, 0, 12], normal: [0, 0, -1] }, // z <= 12
    { origin: [0, 0, 4],  normal: [0, 0, 1] },  // z >= 4
  ];
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin: [6, 6, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.45,
    clippingPlanes: slabPlanes,
  });
  assert.ok(hit);
  assert.ok(hit.world[2] > 9.0 && hit.world[2] < 10.0, `Expected back wall inside slab (~9.5), got ${hit.world[2]}`);
});

// 23. Camera near/far clipping excludes geometry beyond far or behind near.
test('23. near/far clipping bounds ray segment strictly', () => {
  const img = makeImageData({
    extent: [0, 10, 0, 10, 0, 10],
    fillFn: (_i, _j, k) => (k <= 6 ? 0.9 : 0.0),
  });
  // Far clip stops at tMaxMm = 5 before reaching z = 6.5 from z = 20
  const hitTooFar = raycastVolumeSurfaceStrict({
    rayOrigin: [5, 5, 20],
    rayDirection: [0, 0, -1],
    tMaxMm: 5,
    imageData: img,
    threshold: 0.45,
  });
  assert.equal(hitTooFar, null);
});

// 24. Invalid matrix and missing scalars fail closed (return null).
test('24. singular/NaN actor matrix and missing scalars return null', () => {
  const img = makeImageData({ fillFn: (_i, _j, k) => (k <= 8 ? 0.9 : 0.0) });
  assert.equal(invertRowMajorMat4(new Float64Array(16)), null);
  const hitSingular = raycastVolumeSurfaceStrict({
    rayOrigin: [5, 5, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: img,
    threshold: 0.45,
    actorMatrix: new Float64Array(16), // all zeros -> singular
  });
  assert.equal(hitSingular, null);

  const emptyImg = vtkImageData.newInstance();
  emptyImg.setDimensions(10, 10, 10);
  const hitNoScalars = raycastVolumeSurfaceStrict({
    rayOrigin: [5, 5, 30],
    rayDirection: [0, 0, -1],
    tMaxMm: 60,
    imageData: emptyImg,
    threshold: 0.45,
  });
  assert.equal(hitNoScalars, null);
});

// 25. Typed-array support (JS Array, Float32Array, Float64Array).
test('25. supports JS Array, Float32Array, and Float64Array without full copy', () => {
  for (const ArrayType of [Array, Float32Array, Float64Array]) {
    const img = makeImageData({
      extent: [0, 10, 0, 10, 0, 10],
      ArrayType,
      fillFn: (_i, _j, _k, _x, _y, z) => (8 - z) / 8, // crosses 0.5 at z = 4.0
    });
    const hit = raycastVolumeSurfaceStrict({
      rayOrigin: [5, 5, 20],
      rayDirection: [0, 0, -1],
      tMaxMm: 40,
      imageData: img,
      threshold: 0.5,
    });
    assert.ok(hit, `${ArrayType.name} should succeed`);
    assert.ok(Math.abs(hit.world[2] - 4.0) <= 0.02);
  }
});

// 26 & 27. DPR 1 / 1.5 / 2 AND CSS 1052x448 with framebuffer 1569x668 (reprojection error <= 1 physical px).
test('26 & 27. DPR 1/1.5/2 and CSS 1052x448 -> FB 1569x668 reproject within <= 1 physical pixel', () => {
  const img = makeImageData({
    extent: [0, 20, 0, 20, 0, 20],
    fillFn: (_i, _j, _k, _x, _y, z) => (15 - z) / 10, // crosses 0.4 at z = 11.0
  });

  const configs = [
    { cssW: 1000, cssH: 500, fbW: 1000, fbH: 500, label: 'DPR 1.0' },
    { cssW: 1000, cssH: 500, fbW: 1500, fbH: 750, label: 'DPR 1.5' },
    { cssW: 1000, cssH: 500, fbW: 2000, fbH: 1000, label: 'DPR 2.0' },
    { cssW: 1052, cssH: 448, fbW: 1569, fbH: 668, label: 'CSS 1052x448 / FB 1569x668' },
    { cssW: 1052, cssH: 448, fbW: 1569, fbH: 668, parallel: true, label: 'Parallel Projection CSS 1052x448 / FB 1569x668' },
  ];

  for (const cfg of configs) {
    const { view, renderer } = makeMockVtkViewAndRenderer({
      cssWidth: cfg.cssW,
      cssHeight: cfg.cssH,
      fbWidth: cfg.fbW,
      fbHeight: cfg.fbH,
      cssLeft: 120,
      cssTop: 64,
      cameraPosition: [14, 6, 58],
      focalPoint: [10, 10, 10],
      parallelProjection: Boolean(cfg.parallel),
    });
    // Verify ray mapping does NOT multiply window.devicePixelRatio
    const ray = computePointerWorldRay({
      clientX: 120 + cfg.cssW * 0.5,
      clientY: 64 + cfg.cssH * 0.5,
      view,
      renderer,
    });
    assert.ok(ray, `${cfg.label}: expected valid ray`);
    assert.ok(Math.abs(ray.displayX - cfg.fbW * 0.5) < 1e-6);
    assert.ok(Math.abs(ray.displayY - cfg.fbH * 0.5) < 1e-6);

    const hit = pickPlanningVolumeSurface({
      clientX: 120 + cfg.cssW * 0.5,
      clientY: 64 + cfg.cssH * 0.5,
      view,
      renderer,
      mapper: { getInputData: () => img, getClippingPlanes: () => [] },
      threshold: 0.4,
    });
    assert.ok(hit, `${cfg.label}: expected valid surface hit`);
    assert.ok(hit.reprojectionErrorPx <= 1.0, `${cfg.label}: reprojection error ${hit.reprojectionErrorPx}px > 1px`);
    assert.ok(Math.abs(hit.world[2] - 11.0) <= 0.05);
  }
});

// 28 & 29. Implant collar coincides with hit (<= 0.001 mm) across lengths 8 / 10 / 12 / 14 mm.
test('28 & 29. implant collar coincides with surface hit (<= 0.001 mm) for lengths 8 / 10 / 12 / 14 mm', () => {
  const hitWorld = [42.317845, -18.642911, 29.104522];
  const axis = implantDirectionFromAngles(0, 0); // [0, 0, -1]
  for (const length of [8, 10, 12, 14]) {
    const center = computeImplantCenterFromCollarHit({ hitWorld, axis, length });
    assert.ok(center);
    const placed = normalizeImplant({
      id: `imp-${length}`,
      position: center,
      pitchDeg: 0,
      rollDeg: 0,
      direction: axis,
      geometryType: 'tapered',
      diameter: 4.1,
      length,
    });
    const ep = computeImplantEndpoints(placed);
    const errMm = dist3(ep.collar, hitWorld);
    assert.ok(errMm <= 0.001, `Length ${length}mm: collar-to-hit error ${errMm}mm exceeds 0.001mm`);
  }
});

// 30. IAN initial control point coordinates remain unchanged (no focal-plane offset or drift).
test('30. IAN control point preserves exact hit.world coordinates', () => {
  const hitWorld = [38.412, -21.755, 19.883];
  const canals = normalizeNerveCanals([{ id: 'ian_left', points: [hitWorld] }]);
  assert.deepEqual(canals[0].points[0], hitWorld);
});

// 31. Works completely without surfacePickActor mesh or Web Worker.
test('31. strict picker succeeds with no surface mesh and no Worker global', () => {
  const img = makeImageData({
    extent: [0, 12, 0, 12, 0, 12],
    fillFn: (_i, _j, _k, _x, _y, z) => (9 - z) / 6,
  });
  const { view, renderer } = makeMockVtkViewAndRenderer({
    cameraPosition: [6, 6, 40],
    focalPoint: [6, 6, 6],
  });
  const hit = pickPlanningVolumeSurface({
    clientX: 500,
    clientY: 250,
    view,
    renderer,
    mapper: { getInputData: () => img, getClippingPlanes: () => [] },
    threshold: 0.5,
  });
  assert.ok(hit);
  assert.ok(Math.abs(hit.world[2] - 6.0) <= 0.02);
});

// 32. Oblique cell with interior cubic crossing despite BOTH cell endpoints < threshold!
test('32. oblique cell detects interior trilinear cubic peak crossing even when both endpoints are below threshold', () => {
  // Single voxel cell [0,1]^3 with saddle/diagonal corner scalars:
  // Set c110 = 1.0, c001 = 1.0 (or c110=1, c101=1, c011=1? Let's craft a clean exact interior peak):
  // Take diagonal ray inside cell from (0.05, 0.95, 0.05) -> (0.95, 0.05, 0.95).
  // Wait: at u=0.5, point is (0.5, 0.5, 0.5). Let c000=c111=c100=c010=c001=0, c110=1.2, c101=1.2, c011=1.2:
  // No, simpler! Put high values on corners (1,1,0) and (0,0,1)? Check:
  // Along (0, 0, 0.5) -> (1, 1, 0.5) on z=0.5? Wait: on z=0, (x, 1-x) has x*(1-x) peaking at 0.25 at u=0.5!
  // Set c100 = 0, c010 = 0, c000 = 0, c110 = 0... wait:
  // f(x, y, z) = 4 * (c100 * x(1-y) + c010 * (1-x)y) on z=0:
  // Let ray go from (0, 0, 0.5) -> (1, 1, 0.5): x(u)=u, y(u)=u.
  // If c100 = c101 = 2.0 and c010 = c011 = 2.0, and c000 = c001 = c110 = c111 = 0.0:
  // Then f(u, u, 0.5) = 2 * u(1-u) + 2 * (1-u)u = 4 * u * (1 - u)!
  // At u = 0: f = 0.0 (< 0.5)
  // At u = 1: f = 0.0 (< 0.5)
  // At u = 0.5: f = 1.0 (> 0.5)!
  // First exact entering crossing of B = 0.5 is 4u(1-u) = 0.5 -> u = (1 - sqrt(0.5)) / 2 = 0.1464466!
  const img = makeImageData({
    extent: [0, 1, 0, 1, 0, 1],
    spacing: [1, 1, 1],
    fillFn: (i, j) => ((i === 1 && j === 0) || (i === 0 && j === 1) ? 2.0 : 0.0),
  });
  const rayOrigin = [-0.5, -0.5, 0.5];
  const rayDir = [Math.SQRT1_2, Math.SQRT1_2, 0];
  const hit = raycastVolumeSurfaceStrict({
    rayOrigin,
    rayDirection: rayDir,
    tMaxMm: 5.0,
    imageData: img,
    threshold: 0.5,
  });
  const expectedCoord = (1.0 - Math.SQRT1_2) * 0.5; // 0.1464466
  assert.ok(hit, 'Must detect interior crossing inside cell even when both cell endpoints are 0.0 < 0.5');
  assert.ok(Math.abs(hit.world[0] - expectedCoord) <= 0.005, `Expected x=${expectedCoord}, got ${hit.world[0]}`);
  assert.ok(Math.abs(hit.world[1] - expectedCoord) <= 0.005, `Expected y=${expectedCoord}, got ${hit.world[1]}`);
  assert.ok(hit.refinementIntervalMm <= 0.025);
});

const entryPlane = z => ({ origin: [0, 0, z], normal: [0, 0, 1] });
const exitPlane = z => ({ origin: [0, 0, z], normal: [0, 0, -1] });

function pickLayers({ invalid = false, ...options } = {}) {
  const layers = [invalid ? NaN : 0, 1, 1, 0, 0, 1, 1, 0];
  return raycastVolumeSurfaceStrict({
    imageData: makeImageData({ extent: [0, 3, 0, 3, 0, 7], fillFn: (i, j, k) => layers[k] }),
    rayOrigin: [1, 1, -1], rayDirection: [0, 0, 1], tMaxMm: 12, threshold: 0.5,
    ...options,
  });
}

for (const [name, options, expectedZ] of [
  ['T01 first surface', {}, 0.5],
  ['T02 crop starts inside solid', { clippingPlanes: [entryPlane(1)] }],
  ['T03 crop starts at threshold', { clippingPlanes: [entryPlane(0.5)] }],
  ['T04 crop removes first layer', { clippingPlanes: [entryPlane(3)] }, 4.5],
  ['T05 reverse ray', { rayOrigin: [1, 1, 8], rayDirection: [0, 0, -1], clippingPlanes: [exitPlane(6)] }],
  ['T06 oblique ray', { rayDirection: [0.1, 0.1, 1], clippingPlanes: [entryPlane(1.5)] }],
  ['T07 slab starts in solid', { clippingPlanes: [entryPlane(1), exitPlane(6)] }],
  ['T08 near plane inside solid', { rayOrigin: [1, 1, 1.5] }],
  ['T09 nonfinite entry', { invalid: true }],
  ['T10 unclipped reverse surface', { rayOrigin: [1, 1, 8], rayDirection: [0, 0, -1] }, 6.5],
]) {
  test(name, () => {
    const hit = pickLayers(options);
    if (expectedZ === undefined) return assert.equal(hit, null);
    assert.ok(Math.abs(hit.world[2] - expectedZ) <= 0.005);
    assert.ok(hit.refinementIntervalMm <= 0.005);
  });
}

function pickDisplay(project) {
  const { view, renderer } = makeMockVtkViewAndRenderer({
    cssWidth: 1052, cssHeight: 448, fbWidth: 1569, fbHeight: 668,
  });
  if (project !== undefined) view.worldToDisplay = project;
  return pickPlanningVolumeSurface({
    view, renderer, clientX: 526, clientY: 224, threshold: 0.5,
    imageData: makeImageData({ fillFn: (i, j, k) => k < 12 ? 1 : 0 }),
  });
}

for (const [id, dx, dy, accept] of [
  ['T11', 0, 0, true], ['T12', 0.999, 0, true], ['T13', 1, 0, true],
  ['T14', 1.01, 0, false], ['T15', 2, 0, false], ['T16', 0.8, 0.8, false],
]) {
  test(`${id} physical pixel offset (${dx}, ${dy})`, () => {
    const hit = pickDisplay(() => [784.5 + dx, 334 + dy, 0.5]);
    if (!accept) return assert.equal(hit, null);
    assert.ok(Math.abs(hit.reprojectionErrorPx - dx) < 1e-10);
    assert.deepEqual(hit.reprojectedDisplay, [784.5 + dx, 334 + dy, 0.5]);
  });
}

test('T17 missing projection', () => assert.equal(pickDisplay(null), null));
test('T18 invalid display coordinates', () => {
  for (const xyz of [[NaN, 334, 0], [784.5, Infinity, 0], [784.5, 334, -Infinity], [784.5, 334, null]]) {
    assert.equal(pickDisplay(() => xyz), null);
  }
});
test('T19 disposed view', () => {
  assert.equal(pickDisplay(() => { throw new Error('disposed'); }), null);
});
test('T20 capped framebuffer at DPR 2 uses physical coordinates once', (t) => {
  globalThis.devicePixelRatio = 2;
  t.after(() => { delete globalThis.devicePixelRatio; });
  const hit = pickDisplay();
  assert.equal(hit.ray.displayX, 784.5);
  assert.equal(hit.ray.displayY, 334);
  assert.ok(hit.reprojectionErrorPx <= 1);
});

test('mixed ray batch preserves strict entry and records hit and miss timings', (t) => {
  const imageData = makeImageData({
    extent: [0, 15, 0, 15, 0, 15],
    fillFn: (_i, _j, k) => Number((k >= 2 && k <= 3) || (k >= 8 && k <= 9)),
  });
  const hitTimes = [];
  const missTimes = [];
  for (let i = 0; i < 240; i += 1) {
    const mode = i % 4;
    const x = 1 + (i % 13);
    const y = 1 + (Math.floor(i / 4) % 13);
    const start = performance.now();
    const hit = raycastVolumeSurfaceStrict({
      imageData,
      rayOrigin: [mode === 3 ? -1 : x, y, -1],
      rayDirection: [0, 0, 1],
      tMaxMm: 20,
      threshold: 0.5,
      clippingPlanes: mode === 1 ? [entryPlane(5)] : mode === 2 ? [entryPlane(2)] : [],
    });
    const duration = performance.now() - start;
    if (mode >= 2) {
      assert.equal(hit, null);
      missTimes.push(duration);
    } else {
      assert.ok(hit);
      assert.ok(Math.abs(hit.world[2] - (mode === 0 ? 1.5 : 7.5)) <= 0.005);
      assert.ok(hit.refinementIntervalMm <= 0.005);
      hitTimes.push(duration);
    }
  }
  for (const [label, durations] of [['hit', hitTimes], ['miss', missTimes]]) {
    durations.sort((a, b) => a - b);
    const percentile = (fraction) => durations[Math.ceil(durations.length * fraction) - 1];
    t.diagnostic(`synthetic solver ${label} (${durations.length}) median ${percentile(0.5).toFixed(4)} ms, p95 ${percentile(0.95).toFixed(4)} ms`);
  }
});
