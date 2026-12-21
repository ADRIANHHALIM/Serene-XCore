import test from 'node:test';
import assert from 'node:assert/strict';

import {
  INTER_IMPLANT_WARNING_MM,
  NERVE_CLEARANCE_WARNING_MM,
  computeImplantEndpoints,
  computeImplantMprFocusSlices,
  evaluateImplantClinicalClearance,
  implantAnglesFromDirection,
  implantDirectionFromAngles,
  projectImplantToSlice,
  projectImplantToImageSlice,
  applyMprImplantTranslation,
  applyMprImplantRotation,
  computeImplantFocusWorldPoint,
  computeImplantAlignedPlaneBasis,
  applyMprImplantApexDrag,
  sampleObliqueSlicePlane,
} from './implantMprMath.mjs';

const DIMS = [256, 256, 256];
const SPACING = [0.4, 0.4, 0.4];
const ORIGIN = [0, 0, 0];
const BOUNDS = [0, 102, 0, 102, 0, 102];

test('computeImplantEndpoints handles upright and +/-30 deg angulated implants accurately', () => {
  const upright = computeImplantEndpoints({
    id: 'imp-1',
    position: [50, 50, 50],
    pitchDeg: 0,
    rollDeg: 0,
    diameter: 4.1,
    length: 10,
    safetyMargin: 1.5,
  });

  assert.deepEqual(upright.axis.map((v) => Number(v.toFixed(4))), [0, 0, -1]);
  assert.deepEqual(upright.collar.map((v) => Number(v.toFixed(3))), [50, 50, 55]);
  assert.deepEqual(upright.apex.map((v) => Number(v.toFixed(3))), [50, 50, 45]);
  assert.deepEqual(upright.safetyApex.map((v) => Number(v.toFixed(3))), [50, 50, 43.5]);
  assert.equal(upright.radius, 2.05);
  assert.equal(upright.safetyRadius, 3.55);

  const tiltedPitch = computeImplantEndpoints({
    id: 'imp-2',
    position: [50, 50, 50],
    pitchDeg: 30,
    rollDeg: 0,
    diameter: 4.0,
    length: 10,
  });
  assert.ok(Math.abs(tiltedPitch.axis[1] - 0.5) < 1e-4, 'pitch +30 deg should project sin(30)=0.5 onto Y');
  assert.ok(Math.abs(tiltedPitch.axis[2] + Math.sqrt(3) / 2) < 1e-4);
  const lenPitch = Math.hypot(
    tiltedPitch.apex[0] - tiltedPitch.collar[0],
    tiltedPitch.apex[1] - tiltedPitch.collar[1],
    tiltedPitch.apex[2] - tiltedPitch.collar[2],
  );
  assert.ok(Math.abs(lenPitch - 10) < 1e-4);

  const tiltedRoll = computeImplantEndpoints({
    id: 'imp-3',
    position: [50, 50, 50],
    pitchDeg: 0,
    rollDeg: -30,
    diameter: 4.0,
    length: 12,
  });
  assert.ok(Math.abs(tiltedRoll.axis[0] + 0.5) < 1e-4, 'roll -30 deg should project -0.5 onto X');
  const recovered = implantAnglesFromDirection(implantDirectionFromAngles(22, -18));
  assert.ok(Math.abs(recovered.pitchDeg - 22) < 0.2);
  assert.ok(Math.abs(recovered.rollDeg - (-18)) < 0.2);
});

test('computeImplantMprFocusSlices maps center/apex cleanly and clamps out-of-range coordinates', () => {
  const centered = computeImplantMprFocusSlices(
    { position: [50, 40, 60], diameter: 4.1, length: 10, pitchDeg: 0, rollDeg: 0 },
    DIMS,
    SPACING,
    ORIGIN,
  );
  assert.equal(centered.sagittal, 125);
  assert.equal(centered.coronal, 100);
  assert.equal(centered.axial, 150);

  const apexFocus = computeImplantMprFocusSlices(
    { position: [50, 40, 60], diameter: 4.1, length: 10, pitchDeg: 0, rollDeg: 0 },
    DIMS,
    SPACING,
    ORIGIN,
    'apex',
  );
  assert.equal(apexFocus.axial, Math.round(55 / 0.4));

  const clamped = computeImplantMprFocusSlices(
    { position: [-50, 999, 500], diameter: 4.1, length: 10, pitchDeg: 0, rollDeg: 0 },
    DIMS,
    SPACING,
    ORIGIN,
  );
  assert.equal(clamped.sagittal, 0);
  assert.equal(clamped.coronal, 255);
  assert.equal(clamped.axial, 255);
});

test('projectImplantToSlice intersects axial cross-section and coronal/sagittal longitudinal planes and misses far slices', () => {
  const implant = {
    id: 'imp-a',
    position: [50, 50, 50],
    diameter: 4.0,
    length: 10,
    pitchDeg: 0,
    rollDeg: 0,
    safetyMargin: 1.5,
  };

  // Axial slice right through center (z = 50mm -> slice 125)
  const axialHit = projectImplantToSlice(implant, 'axial', 125, DIMS, SPACING, ORIGIN);
  assert.equal(axialHit.intersects, true);
  assert.equal(axialHit.bodyIntersects, true);
  assert.equal(axialHit.mode, 'cross_section');
  assert.ok(Math.abs(axialHit.rxMm - 2.0) < 1e-3);
  assert.ok(Math.abs(axialHit.ryMm - 2.0) < 1e-3);
  assert.equal(axialHit.bodyPolygonWorld.length, 24);
  assert.equal(axialHit.safetyPolygonWorld.length, 24);

  // Axial slice 1mm below apex (z = 44mm -> slice 110): outside body (45..55), inside apical safety zone (43.5..55)
  const axialSafetyOnly = projectImplantToSlice(implant, 'axial', 110, DIMS, SPACING, ORIGIN);
  assert.equal(axialSafetyOnly.intersects, true);
  assert.equal(axialSafetyOnly.bodyIntersects, false);
  assert.equal(axialSafetyOnly.safetyIntersects, true);

  // Far axial slice (z = 10mm -> slice 25): clean miss
  const axialMiss = projectImplantToSlice(implant, 'axial', 25, DIMS, SPACING, ORIGIN);
  assert.equal(axialMiss.intersects, false);

  // Coronal slice through center (y = 50mm -> slice 125): longitudinal capsule + axis line
  const coronalHit = projectImplantToSlice(implant, 'coronal', 125, DIMS, SPACING, ORIGIN);
  assert.equal(coronalHit.intersects, true);
  assert.equal(coronalHit.bodyIntersects, true);
  assert.equal(coronalHit.mode, 'longitudinal');
  assert.ok(coronalHit.axisSegmentWorld.length === 2);
  assert.ok(Math.abs(coronalHit.axisSegmentWorld[0][2] - 55) < 1e-3);
  assert.ok(Math.abs(coronalHit.axisSegmentWorld[1][2] - 45) < 1e-3);

  // Sagittal slice through center (x = 50mm -> slice 125): longitudinal
  const sagittalHit = projectImplantToSlice(implant, 'sagittal', 125, DIMS, SPACING, ORIGIN);
  assert.equal(sagittalHit.intersects, true);
  assert.equal(sagittalHit.mode, 'longitudinal');

  // Far sagittal slice (x = 80mm -> slice 200): miss
  const sagittalMiss = projectImplantToSlice(implant, 'sagittal', 200, DIMS, SPACING, ORIGIN);
  assert.equal(sagittalMiss.intersects, false);
});

test('evaluateImplantClinicalClearance flags nerve < 2mm, inter-implant < 3mm, and FOV boundary accurately', () => {
  const imp1 = {
    id: 'imp-1',
    position: [50, 50, 50], // collar z=55, apex z=45, radius=2.0
    diameter: 4.0,
    length: 10,
    pitchDeg: 0,
    rollDeg: 0,
    safetyMargin: 1.5,
  };
  const imp2Close = {
    id: 'imp-2',
    position: [56.5, 50, 50], // center dist 6.5mm -> surface gap = 6.5 - (2+2) = 2.5mm (< 3.0mm)
    diameter: 4.0,
    length: 10,
    pitchDeg: 0,
    rollDeg: 0,
    safetyMargin: 1.5,
  };
  const imp3Safe = {
    id: 'imp-3',
    position: [60, 50, 50], // center dist 10mm -> surface gap = 6.0mm (>= 3.0mm)
    diameter: 4.0,
    length: 10,
    pitchDeg: 0,
    rollDeg: 0,
    safetyMargin: 1.5,
  };

  // Nerve canal passing 1.4mm beneath imp1 apex (z = 43.6)
  const closeNerve = [
    [40, 50, 43.6],
    [60, 50, 43.6],
  ];

  const dangerEval = evaluateImplantClinicalClearance(imp1, [imp1, imp2Close], closeNerve, BOUNDS);
  assert.equal(dangerEval.hasInterImplantWarning, true);
  assert.ok(dangerEval.minInterImplantClearanceMm < INTER_IMPLANT_WARNING_MM);
  assert.ok(Math.abs(dangerEval.minInterImplantClearanceMm - 2.5) < 0.05);
  assert.equal(dangerEval.hasNerveWarning, true);
  assert.ok(dangerEval.minNerveClearanceMm < NERVE_CLEARANCE_WARNING_MM);
  assert.ok(Math.abs(dangerEval.minNerveClearanceMm - 1.4) < 0.05);
  assert.equal(dangerEval.outOfBounds, false);
  assert.equal(dangerEval.severity, 'danger');

  // Safe spacing & safe nerve (4.5mm beneath apex)
  const safeNerve = [
    [40, 50, 40.5],
    [60, 50, 40.5],
  ];
  const safeEval = evaluateImplantClinicalClearance(imp1, [imp1, imp3Safe], safeNerve, BOUNDS);
  assert.equal(safeEval.hasInterImplantWarning, false);
  assert.equal(safeEval.hasNerveWarning, false);
  assert.equal(safeEval.outOfBounds, false);
  assert.equal(safeEval.severity, 'safe');

  // Out of FOV boundary
  const edgeImplant = {
    id: 'imp-edge',
    position: [2, 50, 50],
    diameter: 4.0,
    length: 10,
    pitchDeg: 0,
    rollDeg: 0,
    safetyMargin: 1.5,
  };
  const edgeEval = evaluateImplantClinicalClearance(edgeImplant, [edgeImplant], [], BOUNDS);
  assert.equal(edgeEval.outOfBounds, true);
  assert.equal(edgeEval.severity, 'warning');
});

test('oblique section clips fixture polygon to the finite collar and apex', () => {
  const implant = { position: [50, 50, 50], diameter: 4, length: 10,
    pitchDeg: 30, rollDeg: 0, geometryType: 'cylindrical' };
  const { center, axis, length } = computeImplantEndpoints(implant);
  const section = projectImplantToSlice(implant, 'axial', 54, [100, 100, 100], [1, 1, 1]);
  assert.equal(section.bodyIntersects, true);
  assert.ok(section.bodyPolygonWorld.length >= 3);
  for (const point of section.bodyPolygonWorld) {
    const station = point.reduce((sum, value, i) => sum + (value - center[i]) * axis[i], 0);
    assert.ok(Math.abs(station) <= length / 2 + 1e-9);
    assert.ok(Math.abs(point[2] - 54) < 1e-9);
  }
});

test('rotated anisotropic image with nonzero extent defines the section in world coordinates', () => {
  const imageData = {
    getDimensions: () => [15, 17, 20],
    getSpacing: () => [0.5, 0.8, 1.2],
    getExtent: () => [4, 18, -6, 10, 10, 29],
    indexToWorld: ([i, j, k]) => [12 + 1.2 * k, -3 + 0.5 * i, 20 + 0.8 * j],
  };
  const implant = {
    position: imageData.indexToWorld([8, 0, 16]), direction: [-1, 0, 0],
    geometryType: 'cylindrical', length: 10, diameter: 4,
  };
  const section = projectImplantToImageSlice(implant, 'axial', 16, imageData);
  assert.ok(section.bodyIntersects);
  for (const vertex of section.bodyPolygonWorld) {
    assert.ok(Math.abs(vertex[0] - implant.position[0]) < 1e-10);
    assert.ok(Math.abs(Math.hypot(vertex[1] - implant.position[1], vertex[2] - implant.position[2]) - 2) < 1e-10);
  }
  assert.equal(projectImplantToImageSlice(implant, 'axial', 27, imageData).bodyIntersects, false);
});

test('MPR implant translation and rotation helpers update world position and clamp tilt', () => {
  const base = { id: 'imp-mpr-1', position: [10, 20, 30], diameter: 4.1, length: 10, pitchDeg: 0, rollDeg: 0 };
  const moved = applyMprImplantTranslation(base, [2.5, -1.5, 4.0]);
  assert.deepEqual(moved.position, [12.5, 18.5, 34.0]);

  const tiltedCoronal = applyMprImplantRotation(moved, 'coronal', 15);
  assert.equal(tiltedCoronal.rollDeg, 15);

  const clampedSagittal = applyMprImplantRotation(tiltedCoronal, 'sagittal', 90);
  assert.equal(clampedSagittal.pitchDeg, 45);
});

test('computeImplantFocusWorldPoint resolves collar, center, and apex world coordinates', () => {
  const imp = { position: [0, 0, 0], diameter: 4.1, length: 10, pitchDeg: 0, rollDeg: 0 };
  assert.deepEqual(computeImplantFocusWorldPoint(imp, 'collar'), [0, 0, 5]);
  assert.deepEqual(computeImplantFocusWorldPoint(imp, 'center'), [0, 0, 0]);
  assert.deepEqual(computeImplantFocusWorldPoint(imp, 'apex'), [0, 0, -5]);
});

test('computeImplantAlignedPlaneBasis builds orthonormal cross-section and longitudinal planes for angulated implants', () => {
  const imp = { position: [5, -10, 15], diameter: 4.1, length: 12, pitchDeg: 20, rollDeg: -15 };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const mode of ['cross_section', 'longitudinal_x', 'longitudinal_y']) {
    const basis = computeImplantAlignedPlaneBasis(imp, mode);
    assert.deepEqual(basis.origin, [5, -10, 15]);
    assert.ok(Math.abs(dot(basis.uAxis, basis.vAxis)) < 1e-6);
    assert.ok(Math.abs(dot(basis.uAxis, basis.normal)) < 1e-6);
    assert.ok(Math.abs(dot(basis.vAxis, basis.normal)) < 1e-6);
  }
});

test('collar-fixed rotation keeps collar drift <= 0.001 mm across coronal, sagittal, and apex-drag rotations', () => {
  const base = { id: 'imp-pivot', position: [10, 20, 30], diameter: 4.1, length: 10, pitchDeg: 0, rollDeg: 0 };
  const collarBefore = computeImplantEndpoints(base).collar;

  const rotCoronal = applyMprImplantRotation(base, 'coronal', 15);
  const collarCoronal = computeImplantEndpoints(rotCoronal).collar;
  const driftCoronal = Math.hypot(
    collarCoronal[0] - collarBefore[0],
    collarCoronal[1] - collarBefore[1],
    collarCoronal[2] - collarBefore[2],
  );
  assert.equal(rotCoronal.rollDeg, 15);
  assert.ok(driftCoronal <= 0.001, `Expected collar drift <= 0.001mm, got ${driftCoronal}`);

  const rotSagittal = applyMprImplantRotation(rotCoronal, 'sagittal', -25);
  const collarSagittal = computeImplantEndpoints(rotSagittal).collar;
  const driftSagittal = Math.hypot(
    collarSagittal[0] - collarBefore[0],
    collarSagittal[1] - collarBefore[1],
    collarSagittal[2] - collarBefore[2],
  );
  assert.equal(rotSagittal.pitchDeg, -25);
  assert.ok(driftSagittal <= 0.001, `Expected collar drift <= 0.001mm, got ${driftSagittal}`);

  const apexDragged = applyMprImplantApexDrag(base, [13, 22, 26]);
  const collarDragged = computeImplantEndpoints(apexDragged).collar;
  const driftDragged = Math.hypot(
    collarDragged[0] - collarBefore[0],
    collarDragged[1] - collarBefore[1],
    collarDragged[2] - collarBefore[2],
  );
  assert.ok(driftDragged <= 0.001, `Expected apex-drag collar drift <= 0.001mm, got ${driftDragged}`);
});

test('sampleObliqueSlicePlane resamples scalar values trilinearly along an implant-aligned plane', () => {
  const dims = [16, 16, 16];
  const data = new Float32Array(16 * 16 * 16);
  for (let z = 0; z < 16; z += 1) {
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        data[z * 256 + y * 16 + x] = x + y * 0.5 + z * 0.25;
      }
    }
  }
  const fakeImage = {
    getDimensions: () => dims,
    getExtent: () => [0, 15, 0, 15, 0, 15],
    worldToIndex: (pt) => [pt[0], pt[1], pt[2]],
    getPointData: () => ({ getScalars: () => ({ getData: () => data }) }),
  };
  const imp = { position: [8, 8, 8], diameter: 4.1, length: 10, pitchDeg: 15, rollDeg: 0 };
  const basis = computeImplantAlignedPlaneBasis(imp, 'cross_section');
  const slice = sampleObliqueSlicePlane(fakeImage, basis, { widthPx: 17, heightPx: 17, fovMm: 8, offsetAlongNormalMm: 0 });
  assert.ok(slice);
  assert.equal(slice.scalars.length, 17 * 17);
  const centerVal = slice.scalars[8 * 17 + 8];
  assert.ok(Math.abs(centerVal - (8 + 8 * 0.5 + 8 * 0.25)) < 1e-4);
});
