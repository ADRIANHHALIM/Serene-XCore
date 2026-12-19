import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GIZMO_AXIS_ORDER,
  applyAxisRotationToImplant,
  applyAxisTranslation,
  applyLiftToImplant,
  buildGizmoArrow3D,
  buildGizmoRingPoints3D,
  computeAxisTranslationDeltaMm,
  computeGizmoArrowLengthMm,
  computeGizmoRingRadiusMm,
  computeImplantGizmoCenterMm,
  computeLiftDeltaMm,
  computeProportionalScaleDimensions,
  computeRingRotationDeltaDeg,
} from './implantGizmoMath.mjs';
import { computeImplantEndpoints } from './implantMprMath.mjs';
import { computeSafeCameraClippingRange } from './volumeStateIntegrity.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('buildGizmoRingPoints3D and buildGizmoArrow3D generate orthogonal X/Y/Z handles in mm', () => {
  const center = [50, 40, 60];
  for (const axisKey of GIZMO_AXIS_ORDER) {
    const ring = buildGizmoRingPoints3D(center, axisKey, 8.0, 36);
    assert.equal(ring.length, 37);
    for (const pt of ring) {
      const dist = Math.hypot(pt[0] - center[0], pt[1] - center[1], pt[2] - center[2]);
      assert.ok(Math.abs(dist - 8.0) < 1e-6, `${axisKey} ring point distance ${dist} must equal 8mm`);
    }
    const arrow = buildGizmoArrow3D(center, axisKey, 9.0);
    const arrowLen = Math.hypot(
      arrow.tip[0] - arrow.origin[0],
      arrow.tip[1] - arrow.origin[1],
      arrow.tip[2] - arrow.origin[2],
    );
    assert.ok(Math.abs(arrowLen - 9.0) < 1e-6);
  }
});

test('axis-locked translation moves strictly along the selected world axis in mm', () => {
  // 1 mm projects to 10 px along +X
  const deltaMm = computeAxisTranslationDeltaMm({
    screenDeltaPx: { x: 25, y: 100 }, // large perpendicular Y noise should be ignored
    screenOrigin: { x: 200, y: 200 },
    screenAxisUnitEnd: { x: 210, y: 200 },
    unitLengthMm: 1,
  });
  assert.ok(Math.abs(deltaMm - 2.5) < 1e-6);

  const posX = applyAxisTranslation([50, 40, 60], 'x', deltaMm);
  assert.deepEqual(posX, [52.5, 40, 60]);

  const posY = applyAxisTranslation([50, 40, 60], 'y', -1.2);
  assert.deepEqual(posY, [50, 38.8, 60]);

  const posZ = applyAxisTranslation([50, 40, 60], 'z', 3.4);
  assert.deepEqual(posZ, [50, 40, 63.4]);
});

test('3D rotation rings rotate implant direction cleanly around X/Y/Z and clamp tilt within +/-45 deg', () => {
  const base = {
    position: [50, 50, 50],
    pitchDeg: 0,
    rollDeg: 0,
    yawDeg: 0,
    diameter: 4.1,
    length: 10,
  };

  // Rotating around X tilts bucco-lingually (pitchDeg)
  const rotX = applyAxisRotationToImplant(base, 'x', 15);
  assert.ok(Math.abs(Math.abs(rotX.pitchDeg) - 15) < 0.3, `Expected ~15 deg pitch, got ${rotX.pitchDeg}`);
  assert.ok(Math.abs(rotX.rollDeg) < 0.3);

  // Rotating around Y tilts mesio-distally (rollDeg)
  const rotY = applyAxisRotationToImplant(base, 'y', 18);
  assert.ok(Math.abs(Math.abs(rotY.rollDeg) - 18) < 0.3, `Expected ~18 deg roll, got ${rotY.rollDeg}`);

  // Rotating around Z updates axial yawDeg on vertical implant
  const rotZ = applyAxisRotationToImplant(base, 'z', 25);
  assert.equal(rotZ.yawDeg, 25);

  // Extreme rotation clamps tilt safely at +/-45 deg
  const extreme = applyAxisRotationToImplant({ ...base, pitchDeg: 40 }, 'x', 30);
  assert.ok(Math.abs(extreme.pitchDeg) <= 45);

  const dragDeg = computeRingRotationDeltaDeg({
    centerScreen: { x: 100, y: 100 },
    prevPointer: { x: 150, y: 100 },
    currPointer: { x: 150, y: 90 },
    viewDotAxis: 1,
  });
  assert.ok(dragDeg > 0 && dragDeg < 20);
});

test('direct Drag to Lift moves implant coronally on upward drag and apically on downward drag', () => {
  const upDelta = computeLiftDeltaMm({ deltaYScreenPx: -12, mmPerPx: 0.1 });
  assert.equal(upDelta, 1.2);

  const downDelta = computeLiftDeltaMm({ deltaYScreenPx: 15, mmPerPx: 0.1 });
  assert.equal(downDelta, -1.5);

  const upright = { position: [50, 50, 50], pitchDeg: 0, rollDeg: 0, diameter: 4.1, length: 10 };
  const lifted = applyLiftToImplant(upright, upDelta);
  assert.deepEqual(lifted, [50, 50, 51.2]);
});

test('direct Drag to Scale proportionally scales real parametric diameter (2.9-6.0 @ 0.1) and length (5.0-16.0 @ 0.5)', () => {
  const grown = computeProportionalScaleDimensions({
    startDiameter: 4.0,
    startLength: 10.0,
    geometryType: 'tissue_level',
    safetyMarginMm: 1.5,
    dragDeltaPx: 30,
    sensitivityPx: 150, // factor = 1.2 -> D=4.8, L=12.0
  });
  assert.equal(grown.diameter, 4.8);
  assert.equal(grown.length, 12.0);
  assert.equal(grown.geometryType, 'tissue_level');
  assert.ok(grown.threadPitch > 0 && grown.collarHeight > 0);

  // Lower clamp
  const minScaled = computeProportionalScaleDimensions({
    startDiameter: 3.3,
    startLength: 6.0,
    geometryType: 'tapered',
    dragDeltaPx: -300,
    sensitivityPx: 150,
  });
  assert.equal(minScaled.diameter, 2.9);
  assert.equal(minScaled.length, 5.0);

  // Upper clamp
  const maxScaled = computeProportionalScaleDimensions({
    startDiameter: 5.5,
    startLength: 14.0,
    geometryType: 'cylindrical',
    dragDeltaPx: 300,
    sensitivityPx: 150,
  });
  assert.equal(maxScaled.diameter, 6.0);
  assert.equal(maxScaled.length, 16.0);
});

test('Safety Zone wireframe defaults to OFF (false) in VolumeViewer3D, LinkedViewer, SliceViewer, and ImplantPlanner', () => {
  const viewerSrc = fs.readFileSync(path.resolve(__dirname, '../components/VolumeViewer3D.jsx'), 'utf8');
  assert.ok(viewerSrc.includes('useState(false);') && viewerSrc.includes('const [implantSafetyZonesVisible, setImplantSafetyZonesVisible] = useState(false);'));
  assert.ok(!viewerSrc.includes('setImplantSafetyZonesVisible(true)'));

  const linkedSrc = fs.readFileSync(path.resolve(__dirname, '../components/LinkedViewer.jsx'), 'utf8');
  assert.ok(linkedSrc.includes('safetyZonesVisible: false'));

  const sliceSrc = fs.readFileSync(path.resolve(__dirname, '../components/SliceViewer.jsx'), 'utf8');
  assert.ok(!sliceSrc.includes('safetyZonesVisible: true'));

  const plannerSrc = fs.readFileSync(path.resolve(__dirname, '../components/ImplantPlanner.jsx'), 'utf8');
  assert.ok(plannerSrc.includes('safetyZonesVisible = false'));
});

test('gizmo center, ring radius, and arrow length match physical implant geometry in mm', () => {
  const upright = { position: [52, 41, 63], pitchDeg: 0, rollDeg: 0, diameter: 4.1, length: 10.0, geometryType: 'tapered' };
  const tilted = { position: [52, 41, 63], pitchDeg: 18, rollDeg: -12, diameter: 6.0, length: 16.0, geometryType: 'tissue_level' };

  for (const imp of [upright, tilted]) {
    const ep = computeImplantEndpoints(imp);
    const center = computeImplantGizmoCenterMm(imp);
    for (let i = 0; i < 3; i += 1) {
      const expected = ep.collar[i] + ep.axis[i] * (ep.length * 0.5);
      assert.ok(Math.abs(center[i] - expected) < 1e-6);
      assert.ok(Math.abs(center[i] - ep.center[i]) < 1e-6);
    }
  }

  const smallRing = computeGizmoRingRadiusMm(upright);
  const largeRing = computeGizmoRingRadiusMm(tilted);
  assert.equal(smallRing, 5.8); // max(10 * 0.58, 4.1 * 1.35) = 5.8 mm
  assert.ok(largeRing > smallRing && largeRing < 12, `Expected tight world-mm ring radius, got ${largeRing}`);

  const smallArrow = computeGizmoArrowLengthMm(upright);
  const largeArrow = computeGizmoArrowLengthMm(tilted);
  assert.equal(smallArrow, 6.5); // max(10 * 0.65, 6.0)
  assert.equal(largeArrow, 10.4); // max(16 * 0.65, 6.0)
});

test('computeSafeCameraClippingRange keeps far/near <= 50 so VTK zBufferPass background never clips volume at close zoom', () => {
  const volumeBounds = [0, 140, 0, 140, 0, 100];
  // Simulate zoomed-in camera near anterior teeth while placing an implant
  const [near, far] = computeSafeCameraClippingRange(
    {
      position: [70, -10, 50],
      focalPoint: [70, 70, 50],
    },
    volumeBounds,
  );
  assert.ok(far / near <= 50.001, `Expected far/near <= 50 to prevent zBuffer background clipping, got ${(far / near).toFixed(1)}`);

  // Verify VTK ForwardPass empty zBuffer clear color (1.0, 0.0) -> z_ndc = 256/257 decodes behind volume maxProj
  const zNdc = 256 / 257;
  const decodedBgEyeDepth = (near * far) / (far - zNdc * (far - near));
  const maxVolumeDepthFromCam = 150; // y=140 minus camY=-10
  assert.ok(
    decodedBgEyeDepth > maxVolumeDepthFromCam,
    `Decoded zBuffer background depth (${decodedBgEyeDepth.toFixed(1)}mm) must stay behind volume (${maxVolumeDepthFromCam}mm)`,
  );
});
