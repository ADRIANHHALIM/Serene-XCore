import test from 'node:test';
import assert from 'node:assert/strict';

import {
  IMPLANT_CATALOG_DIAMETERS,
  IMPLANT_CATALOG_LENGTHS,
  IMPLANT_GEOMETRY_IDS,
  buildImplantMeshData,
  buildImplantVtkPolyData,
  evaluateImplantProfileRadiusMm,
  exportImplantToStlBinary,
  resolveImplantSpec,
} from './implantGeometry.mjs';
import {
  computeImplantEndpoints,
  projectImplantToSlice,
} from './implantMprMath.mjs';

function assertClosedManifold(mesh, label) {
  const { points, polys, vertexCount, triangleCount } = mesh;
  assert.ok(vertexCount > 100, `${label}: expected > 100 vertices`);
  assert.ok(triangleCount > 200, `${label}: expected > 200 triangles`);
  assert.equal(points.length, vertexCount * 3);
  assert.equal(polys.length, triangleCount * 4);

  for (let i = 0; i < points.length; i += 1) {
    assert.ok(Number.isFinite(points[i]), `${label}: non-finite coordinate at ${i}`);
  }

  const edgeCounts = new Map();
  for (let t = 0; t < triangleCount; t += 1) {
    const base = t * 4;
    assert.equal(polys[base], 3);
    const v0 = polys[base + 1];
    const v1 = polys[base + 2];
    const v2 = polys[base + 3];
    for (const v of [v0, v1, v2]) {
      assert.ok(v >= 0 && v < vertexCount, `${label}: vertex index out of bounds`);
    }
    const edges = [[v0, v1], [v1, v2], [v2, v0]];
    for (const [a, b] of edges) {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
    }
  }

  let nonManifold = 0;
  for (const count of edgeCounts.values()) {
    if (count !== 2) nonManifold += 1;
  }
  assert.equal(nonManifold, 0, `${label}: mesh must be watertight manifold (every edge shared by 2 triangles)`);
}

test('catalog covers 2.9-6.0 mm diameters and 5.0-16.0 mm lengths with single-source specs', () => {
  assert.equal(IMPLANT_CATALOG_DIAMETERS[0], 2.9);
  assert.equal(IMPLANT_CATALOG_DIAMETERS[IMPLANT_CATALOG_DIAMETERS.length - 1], 6.0);
  assert.equal(IMPLANT_CATALOG_LENGTHS[0], 5.0);
  assert.equal(IMPLANT_CATALOG_LENGTHS[IMPLANT_CATALOG_LENGTHS.length - 1], 16.0);
  assert.deepEqual(IMPLANT_GEOMETRY_IDS, ['tapered', 'cylindrical', 'tissue_level', 'mini', 'zygomatic']);

  const tissueSpec = resolveImplantSpec({
    geometryType: 'tissue_level',
    diameter: 4.1,
    length: 10.0,
    threadPitch: 0.8,
    collarHeight: 2.2,
    safetyMarginMm: 1.5,
  });
  assert.equal(tissueSpec.geometryType, 'tissue_level');
  assert.equal(tissueSpec.threadPitch, 0.8);
  assert.equal(tissueSpec.collarHeight, 2.2);
  assert.equal(tissueSpec.safetyMarginMm, 1.5);
  assert.ok(tissueSpec.platformDiameter > tissueSpec.diameter, 'Tissue-Level platform must flare wider than threaded body');
});

test('all 5 fixture geometries generate closed watertight manifold VTK meshes matching physical dimensions', () => {
  const testCases = [
    { geometryType: 'tapered', diameter: 4.1, length: 11.5, exactAxial: true },
    { geometryType: 'cylindrical', diameter: 4.1, length: 11.5, exactAxial: true },
    { geometryType: 'tissue_level', diameter: 4.1, length: 11.5, exactAxial: true },
    { geometryType: 'mini', diameter: 2.4, length: 13.0, exactAxial: false },
    { geometryType: 'zygomatic', diameter: 4.2, length: 42.5, exactAxial: false },
  ];
  for (const tc of testCases) {
    const implant = {
      geometryType: tc.geometryType,
      diameter: tc.diameter,
      length: tc.length,
      threadPitch: 0.8,
      safetyMarginMm: 1.5,
    };
    const mesh = buildImplantMeshData(implant, { center: [50, 50, 50], axis: [0, 0, -1] });
    assertClosedManifold(mesh, tc.geometryType);

    const [minX, maxX, minY, maxY, minZ, maxZ] = mesh.bounds;
    const spanZ = maxZ - minZ;
    if (tc.exactAxial) {
      assert.ok(Math.abs(spanZ - tc.length) < 1e-3, `${tc.geometryType}: axial span ${spanZ} must equal length ${tc.length}mm`);
      const spanX = maxX - minX;
      const spanY = maxY - minY;
      const expectedMaxDiameter = mesh.spec.platformDiameter;
      assert.ok(Math.abs(spanX - expectedMaxDiameter) < 0.08, `${tc.geometryType}: X diameter ${spanX} should match ${expectedMaxDiameter}`);
      assert.ok(Math.abs(spanY - expectedMaxDiameter) < 0.08, `${tc.geometryType}: Y diameter ${spanY} should match ${expectedMaxDiameter}`);
    } else if (tc.geometryType === 'mini') {
      // One-piece mini adds integrated coronal neck + O-ball attachment (~3.5 mm above platform)
      assert.ok(spanZ > tc.length + 2.5 && spanZ < tc.length + 5.0, `mini axial span ${spanZ} should include integrated ball head`);
    } else if (tc.geometryType === 'zygomatic') {
      // Zygomatic adds seamless 45-deg angled head above platform
      assert.ok(spanZ > tc.length + 1.5 && spanZ < tc.length + 6.0, `zygomatic axial span ${spanZ} should include 45-deg angled head`);
      assert.ok(
        Math.max(maxX - minX, maxY - minY) > mesh.spec.platformDiameter + 1.2,
        'zygomatic 45-deg head must extend laterally beyond shaft diameter',
      );
    }

    const polyData = buildImplantVtkPolyData(implant, { center: [50, 50, 50], axis: [0, 0, -1] });
    assert.equal(polyData.getNumberOfPoints(), mesh.vertexCount);
    assert.equal(polyData.getNumberOfPolys(), mesh.triangleCount);
  }
});

test('profile radii distinguish Tapered conical body, Cylindrical parallel walls, and Tissue-Level tulip collar', () => {
  const tapered = resolveImplantSpec({ geometryType: 'tapered', diameter: 4.5, length: 12.0 });
  const cylindrical = resolveImplantSpec({ geometryType: 'cylindrical', diameter: 4.5, length: 12.0 });
  const tissue = resolveImplantSpec({ geometryType: 'tissue_level', diameter: 4.5, length: 12.0 });

  // Tapered narrows from upper body to apical body
  const taperedUpper = evaluateImplantProfileRadiusMm(3.0, tapered);
  const taperedApical = evaluateImplantProfileRadiusMm(9.0, tapered);
  assert.ok(taperedUpper > taperedApical + 0.35, 'Tapered must narrow significantly toward apex');

  // Cylindrical keeps parallel walls across body
  const cylUpper = evaluateImplantProfileRadiusMm(3.0, cylindrical);
  const cylApical = evaluateImplantProfileRadiusMm(9.0, cylindrical);
  assert.ok(Math.abs(cylUpper - cylApical) < 1e-6, 'Cylindrical must maintain parallel walls');

  // Tissue-Level flares wider at top collar than threaded body
  const tissueCollarTop = evaluateImplantProfileRadiusMm(0.25, tissue);
  const tissueBody = evaluateImplantProfileRadiusMm(6.0, tissue);
  assert.ok(tissueCollarTop > tissueBody + 0.3, 'Tissue-Level collar must flare wider than threaded body');

  // Tapered mesh has apical flutes that vary radius azimuthally near apex
  const taperedMesh = buildImplantMeshData(tapered, { radialSegments: 36 });
  const apicalRadii = [];
  for (let i = 0; i < taperedMesh.points.length; i += 3) {
    const zLocal = taperedMesh.points[i + 2]; // axis=[0,0,-1] -> zFromCollar = halfLen - zLocal
    const zFromCollar = tapered.length / 2 - zLocal;
    if (zFromCollar > 8.2 && zFromCollar < 9.6) {
      apicalRadii.push(Math.hypot(taperedMesh.points[i], taperedMesh.points[i + 1]));
    }
  }
  const radialSpread = Math.max(...apicalRadii) - Math.min(...apicalRadii);
  assert.ok(radialSpread > 0.25, `Tapered apical flutes should create measurable radial relief (${radialSpread.toFixed(3)} mm)`);
});

test('binary STL export produces valid 84 + 50*N byte payload', () => {
  const stl = exportImplantToStlBinary({
    geometryType: 'tissue_level',
    diameter: 4.8,
    length: 10.0,
  });
  const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
  const triCount = view.getUint32(80, true);
  assert.ok(triCount > 500);
  assert.equal(stl.byteLength, 84 + triCount * 50);
});

test('MPR slice projection stays synchronized with single-source implant geometry profiles', () => {
  const dims = [256, 256, 256];
  const spacing = [0.4, 0.4, 0.4];
  const origin = [0, 0, 0];

  const tissueImplant = {
    id: 'tl-1',
    position: [50, 50, 50], // collar z=55, apex z=45
    geometryType: 'tissue_level',
    diameter: 4.1,
    length: 10.0,
    pitchDeg: 0,
    rollDeg: 0,
    safetyMarginMm: 1.5,
  };
  const ep = computeImplantEndpoints(tissueImplant);
  assert.ok(ep.platformRadius > ep.radius);
  assert.ok(ep.safetyRadius > ep.radius + 1.5, 'Tissue-Level safety zone must enclose flared collar');

  // Axial slice near top collar (z = 54.4 -> slice 136) must be wider than mid-body (z = 50 -> slice 125)
  const collarSlice = projectImplantToSlice(tissueImplant, 'axial', 136, dims, spacing, origin);
  const midSlice = projectImplantToSlice(tissueImplant, 'axial', 125, dims, spacing, origin);
  assert.ok(collarSlice.rxMm > midSlice.rxMm + 0.2, 'Tissue-Level MPR axial collar slice must be wider than body');

  // Tapered implant: axial slice near collar wider than near apex
  const taperedImplant = {
    ...tissueImplant,
    id: 'tp-1',
    geometryType: 'tapered',
  };
  const taperedCollar = projectImplantToSlice(taperedImplant, 'axial', 134, dims, spacing, origin);
  const taperedApex = projectImplantToSlice(taperedImplant, 'axial', 118, dims, spacing, origin);
  assert.ok(taperedCollar.rxMm > taperedApex.rxMm + 0.2, 'Tapered MPR axial slice must narrow toward apex');
});
