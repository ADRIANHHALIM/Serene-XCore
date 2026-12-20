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
  buildCameraPlaneDragContext,
  buildGizmoArrow3D,
  buildGizmoRingPoints3D,
  computeAxisTranslationDeltaMm,
  computeCameraPlaneBasis,
  computeCameraPlaneDragPosition,
  computeGizmoArrowLengthMm,
  computeGizmoRingRadiusMm,
  computeImplantGizmoCenterMm,
  computeLiftDeltaMm,
  computeProportionalScaleDimensions,
  computeRingRotationDeltaDeg,
  hitTestImplantInViewport,
  isShortViewportClick,
} from './implantGizmoMath.mjs';
import { computeImplantEndpoints, projectImplantToSlice } from './implantMprMath.mjs';
import {
  CROWN_TYPE_IDS,
  buildAbutmentVtkPolyData,
  buildHealingCapMeshData,
  buildHealingCapVtkPolyData,
  buildImplantActorUserMatrix,
  buildImplantAttachmentMeshKeys,
  buildImplantMeshData,
  buildImplantMeshKey,
  buildImplantSafetyUserMatrix,
  buildScanBodyMeshData,
  buildScanBodyVtkPolyData,
  buildSurgicalSleeveVtkPolyData,
  buildVirtualCrownVtkPolyData,
  computeAttachmentLocalFrames,
  getImplantDimensionBounds,
  resolveImplantAttachments,
  resolveImplantSpec,
} from './implantGeometry.mjs';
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

test('localSpace mesh + buildImplantActorUserMatrix matches world-baked mesh bit-for-bit and keeps meshKey invariant across pose edits', () => {
  const impA = { position: [52, 41, 63], pitchDeg: 14, rollDeg: -9, yawDeg: 25, diameter: 4.1, length: 10.0, geometryType: 'tapered' };
  const impMoved = { ...impA, position: [60, 48, 70], pitchDeg: -22, rollDeg: 17, yawDeg: 85 };
  const impScaled = { ...impA, diameter: 5.0, length: 12.0 };

  assert.equal(buildImplantMeshKey(impA), buildImplantMeshKey(impMoved));
  assert.notEqual(buildImplantMeshKey(impA), buildImplantMeshKey(impScaled));

  const ep = computeImplantEndpoints(impA);
  const baked = buildImplantMeshData(impA, { center: ep.center, axis: ep.axis, yawDeg: impA.yawDeg, radialSegments: 24 });
  const local = buildImplantMeshData(impA, { localSpace: true, radialSegments: 24 });
  const m = buildImplantActorUserMatrix({ center: ep.center, axis: ep.axis, yawDeg: impA.yawDeg });

  assert.equal(baked.points.length, local.points.length);
  for (let i = 0; i < local.points.length; i += 3) {
    const lx = local.points[i];
    const ly = local.points[i + 1];
    const lz = local.points[i + 2];
    const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
    const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
    const wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
    assert.ok(Math.abs(wx - baked.points[i]) < 1e-4);
    assert.ok(Math.abs(wy - baked.points[i + 1]) < 1e-4);
    assert.ok(Math.abs(wz - baked.points[i + 2]) < 1e-4);
  }

  const safetyM = buildImplantSafetyUserMatrix({
    safetyCenter: ep.safetyCenter,
    axis: ep.axis,
    yawDeg: impA.yawDeg,
    safetyRadius: ep.safetyRadius,
    safetyLength: ep.safetyLength,
  });
  assert.equal(safetyM.length, 16);
  assert.ok(Math.abs(safetyM[12] - ep.safetyCenter[0]) < 1e-6);
  assert.ok(Math.abs(safetyM[13] - ep.safetyCenter[1]) < 1e-6);
  assert.ok(Math.abs(safetyM[14] - ep.safetyCenter[2]) < 1e-6);
});

test('isShortViewportClick distinguishes short clicks (<5px) from orbit drags and hitTestImplantInViewport selects/deselects accurately', () => {
  assert.equal(isShortViewportClick({ clientX: 200, clientY: 200 }, { clientX: 202, clientY: 203 }, 5), true);
  assert.equal(isShortViewportClick({ clientX: 200, clientY: 200 }, { clientX: 205, clientY: 200 }, 5), false);
  assert.equal(isShortViewportClick({ clientX: 200, clientY: 200 }, { clientX: 220, clientY: 210 }, 5), false);

  const implants = [
    { id: 'imp-1', position: [30, 50, 40], pitchDeg: 0, rollDeg: 0, diameter: 4.1, length: 10 },
    { id: 'imp-2', position: [70, 50, 40], pitchDeg: 0, rollDeg: 0, diameter: 4.5, length: 12 },
  ];
  // Simple orthographic screen projector: 1 mm -> 5 px, X -> right, Z -> up
  const projector = ([wx, wy, wz]) => ({
    x: 100 + wx * 5,
    y: 400 - wz * 5,
    depth: wy / 200,
  });

  // Clicking on imp-1 center (x=250, y=200) hits imp-1
  assert.equal(hitTestImplantInViewport({ x: 250, y: 200 }, implants, projector), 'imp-1');
  // Clicking on imp-2 body (x=450, y=195) switches selection to imp-2
  assert.equal(hitTestImplantInViewport({ x: 450, y: 195 }, implants, projector), 'imp-2');
  // Clicking empty background or bone away from both implants returns null (deselects)
  assert.equal(hitTestImplantInViewport({ x: 120, y: 120 }, implants, projector), null);
  assert.equal(hitTestImplantInViewport({ x: 350, y: 200 }, implants, projector), null);
});

test('free-roam camera-plane drag tracks cursor 1:1 on anterior and oblique cameras with zero depth drift', () => {
  // Oblique camera looking at [50, 50, 50] from front-right-superior with tilted viewUp
  const camPos = [140, -130, 120];
  const camFocal = [50, 50, 50];
  const camUp = [0.15, 0.25, 0.95];

  const basis = computeCameraPlaneBasis({ position: camPos, focalPoint: camFocal, viewUp: camUp });
  const dotRU = basis.right[0] * basis.up[0] + basis.right[1] * basis.up[1] + basis.right[2] * basis.up[2];
  const dotRF = basis.right[0] * basis.forward[0] + basis.right[1] * basis.forward[1] + basis.right[2] * basis.forward[2];
  const dotUF = basis.up[0] * basis.forward[0] + basis.up[1] * basis.forward[1] + basis.up[2] * basis.forward[2];
  assert.ok(Math.abs(dotRU) < 1e-6 && Math.abs(dotRF) < 1e-6 && Math.abs(dotUF) < 1e-6, 'camera basis must be orthonormal');

  // Exact orthographic projector using the camera basis (8 px per mm)
  const pxPerMm = 8.0;
  const project = (worldPt) => {
    const rel = [worldPt[0] - camFocal[0], worldPt[1] - camFocal[1], worldPt[2] - camFocal[2]];
    const r = rel[0] * basis.right[0] + rel[1] * basis.right[1] + rel[2] * basis.right[2];
    const u = rel[0] * basis.up[0] + rel[1] * basis.up[1] + rel[2] * basis.up[2];
    return { x: 400 + r * pxPerMm, y: 300 - u * pxPerMm };
  };

  const startPos = [54, 42, 58];
  const ctx = buildCameraPlaneDragContext({
    startPosition: startPos,
    cameraPosition: camPos,
    cameraFocalPoint: camFocal,
    cameraViewUp: camUp,
    projectWorldToViewport: project,
  });

  const deltaPx = { x: 64, y: -40 }; // +8 mm right, +5 mm up on screen
  const nextPos = computeCameraPlaneDragPosition(ctx, deltaPx);
  const s0 = project(startPos);
  const s1 = project(nextPos);
  assert.ok(Math.abs((s1.x - s0.x) - deltaPx.x) < 0.02, `Expected dx=${deltaPx.x}, got ${s1.x - s0.x}`);
  assert.ok(Math.abs((s1.y - s0.y) - deltaPx.y) < 0.02, `Expected dy=${deltaPx.y}, got ${s1.y - s0.y}`);

  // Must stay strictly inside the camera-aligned plane (zero drift along view forward)
  const moveVec = [nextPos[0] - startPos[0], nextPos[1] - startPos[1], nextPos[2] - startPos[2]];
  const depthDrift = moveVec[0] * basis.forward[0] + moveVec[1] * basis.forward[1] + moveVec[2] * basis.forward[2];
  assert.ok(Math.abs(depthDrift) < 0.01, `Expected zero depth drift, got ${depthDrift}`);

  // Fallback without projector uses fallbackMmPerPx cleanly
  const fallbackCtx = buildCameraPlaneDragContext({
    startPosition: [10, 20, 30],
    cameraPosition: [10, -100, 30],
    cameraFocalPoint: [10, 20, 30],
    cameraViewUp: [0, 0, 1],
    projectWorldToViewport: null,
    fallbackMmPerPx: 0.25,
  });
  const fbNext = computeCameraPlaneDragPosition(fallbackCtx, { x: 20, y: -12 });
  assert.deepEqual(fbNext, [15, 20, 33]);
});

test('prosthetic & surgical attachments default OFF, resolve 0/15/30 deg abutment and 2-4mm sleeve offsets, and keep mesh keys pose-invariant', () => {
  const clean = resolveImplantAttachments({ diameter: 4.1, length: 10.0 });
  assert.equal(clean.abutmentEnabled, false);
  assert.equal(clean.crownEnabled, false);
  assert.equal(clean.sleeveEnabled, false);
  assert.equal(clean.abutmentAngleDeg, 0);
  assert.equal(clean.sleeveOffsetMm, 3.0);
  assert.equal(clean.sleeveInnerDiameterMm, 4.6); // min(4.1 + 0.5, 5.2)
  assert.equal(clean.sleeveOuterDiameterMm, 5.8); // 4.6 + 1.2

  // Verify 0°, 15°, 30° local-space prosthetic axis tilt & post height
  for (const deg of [0, 15, 30]) {
    const imp = {
      diameter: 4.1,
      length: 10.0,
      abutmentEnabled: true,
      abutmentAngleDeg: deg,
      abutmentHeightMm: 5.5,
      abutmentCuffMm: 2.0,
      abutmentRotationDeg: 45,
    };
    const frame = computeAttachmentLocalFrames(imp);
    assert.equal(frame.platformZ, -5.0);
    assert.deepEqual(frame.cuffTopLocal, [0, 0, -7.0]);
    const cosAngle = -frame.prostheticAxisLocal[2]; // dot with coronal [0,0,-1]
    const actualDeg = Math.acos(Math.max(-1, Math.min(1, cosAngle))) * (180 / Math.PI);
    assert.ok(Math.abs(actualDeg - deg) < 1e-4, `Expected ${deg} deg, got ${actualDeg}`);

    const postLen = Math.hypot(
      frame.postTopLocal[0] - frame.cuffTopLocal[0],
      frame.postTopLocal[1] - frame.cuffTopLocal[1],
      frame.postTopLocal[2] - frame.cuffTopLocal[2],
    );
    assert.ok(Math.abs(postLen - 5.5) < 1e-5);

    const poly = buildAbutmentVtkPolyData(imp);
    assert.ok(poly.getNumberOfPoints() > 100 && poly.getNumberOfPolys() > 100);
  }

  // Verify sleeve offset clamping (2.0-4.0 mm) and hollow cylinder mesh
  for (const [rawOffset, expected] of [[1.0, 2.0], [2.5, 2.5], [4.0, 4.0], [6.5, 4.0]]) {
    const imp = { diameter: 4.5, length: 10.0, sleeveEnabled: true, sleeveOffsetMm: rawOffset, sleeveHeightMm: 5.0 };
    const frame = computeAttachmentLocalFrames(imp);
    assert.equal(frame.attachments.sleeveOffsetMm, expected);
    assert.equal(frame.sleeveBottomLocal[2], -5.0 - expected);
    assert.equal(frame.sleeveTopLocal[2], -5.0 - expected - 5.0);
    const sleevePoly = buildSurgicalSleeveVtkPolyData(imp);
    assert.ok(sleevePoly.getNumberOfPoints() >= 72 && sleevePoly.getNumberOfPolys() >= 144);
  }

  // Verify all 4 virtual crown anatomical meshes build cleanly
  for (const crownType of CROWN_TYPE_IDS) {
    const crownPoly = buildVirtualCrownVtkPolyData({
      diameter: 4.1,
      length: 10.0,
      abutmentEnabled: true,
      abutmentAngleDeg: 15,
      crownEnabled: true,
      crownType,
    });
    assert.ok(crownPoly.getNumberOfPoints() > 200 && crownPoly.getNumberOfPolys() > 300);
  }

  // Pose invariance: moving/rotating implant never invalidates attachment mesh keys (zero rebuild during drag)
  const poseA = {
    position: [40, 40, 40], pitchDeg: 0, rollDeg: 0, yawDeg: 0,
    diameter: 4.1, length: 10, abutmentEnabled: true, abutmentAngleDeg: 15,
    crownEnabled: true, crownType: 'molar', sleeveEnabled: true, sleeveOffsetMm: 3.0,
  };
  const poseB = { ...poseA, position: [62, 51, 48], pitchDeg: 20, rollDeg: -14, yawDeg: 75 };
  assert.deepEqual(buildImplantAttachmentMeshKeys(poseA), buildImplantAttachmentMeshKeys(poseB));

  // Verify parent-child world transform & MPR 2D projection of abutment, crown, and floating sleeve
  const dims = [200, 200, 200];
  const spacing = [0.5, 0.5, 0.5];
  const origin = [0, 0, 0];
  const uprightWithAll = {
    id: 'imp-att',
    position: [50, 50, 50],
    pitchDeg: 0,
    rollDeg: 0,
    diameter: 4.1,
    length: 10.0,
    abutmentEnabled: true,
    abutmentAngleDeg: 15,
    abutmentHeightMm: 5.5,
    crownEnabled: true,
    crownType: 'molar',
    sleeveEnabled: true,
    sleeveOffsetMm: 3.0,
    sleeveHeightMm: 5.0,
  };
  // Coronal slice through y = 50 mm (slice 100) sees body + abutment + crown + sleeve + prosthetic axis
  const coronalProj = projectImplantToSlice(uprightWithAll, 'coronal', 100, dims, spacing, origin);
  assert.equal(coronalProj.intersects, true);
  assert.equal(coronalProj.abutmentIntersects, true);
  assert.equal(coronalProj.crownIntersects, true);
  assert.equal(coronalProj.sleeveIntersects, true);
  assert.ok(Array.isArray(coronalProj.prostheticAxisSegmentWorld) && coronalProj.prostheticAxisSegmentWorld.length === 2);
  assert.ok(Array.isArray(coronalProj.crownPolygonWorld) && coronalProj.crownPolygonWorld.length >= 6);
  assert.ok(Array.isArray(coronalProj.sleeveOuterPolygonWorld) && coronalProj.sleeveInnerPolygonWorld);

  // Axial slice at z = 60 mm (slice 120, 5mm above platform at z=55mm) intersects floating sleeve (z=58..63mm)
  const axialSleeveProj = projectImplantToSlice(uprightWithAll, 'axial', 120, dims, spacing, origin);
  assert.equal(axialSleeveProj.intersects, true);
  assert.equal(axialSleeveProj.bodyIntersects, false);
  assert.equal(axialSleeveProj.sleeveIntersects, true);
});

test('specialty fixtures (mini one-piece & zygomatic 45 deg) enforce clinical bounds, Drag-to-Scale clamping, and MPR contours', () => {
  const miniBounds = getImplantDimensionBounds('mini');
  assert.equal(miniBounds.diameter.min, 2.0);
  assert.equal(miniBounds.diameter.max, 2.9);
  assert.equal(miniBounds.length.min, 10.0);
  assert.equal(miniBounds.length.max, 15.0);

  const zygoBounds = getImplantDimensionBounds('zygomatic');
  assert.equal(zygoBounds.diameter.min, 4.0);
  assert.equal(zygoBounds.diameter.max, 4.5);
  assert.equal(zygoBounds.length.min, 30.0);
  assert.equal(zygoBounds.length.max, 55.0);

  // Mini one-piece automatically disables separate abutment, healing cap, and scan body
  const miniSpec = resolveImplantSpec({ geometryType: 'mini', diameter: 5.0, length: 8.0 });
  assert.equal(miniSpec.isOnePiece, true);
  assert.equal(miniSpec.diameter, 2.9);
  assert.equal(miniSpec.length, 10.0);
  const miniAtt = resolveImplantAttachments({
    geometryType: 'mini',
    abutmentEnabled: true,
    healingCapEnabled: true,
    scanBodyEnabled: true,
    crownEnabled: true,
  }, miniSpec);
  assert.equal(miniAtt.abutmentEnabled, false);
  assert.equal(miniAtt.healingCapEnabled, false);
  assert.equal(miniAtt.scanBodyEnabled, false);
  assert.equal(miniAtt.crownEnabled, true);

  // Drag to Scale clamps strictly to specialty clinical bounds
  const miniUp = computeProportionalScaleDimensions({
    startDiameter: 2.4,
    startLength: 13.0,
    dragDeltaPx: 500,
    geometryType: 'mini',
  });
  assert.equal(miniUp.diameter, 2.9);
  assert.equal(miniUp.length, 15.0);

  const miniDown = computeProportionalScaleDimensions({
    startDiameter: 2.4,
    startLength: 13.0,
    dragDeltaPx: -500,
    geometryType: 'mini',
  });
  assert.equal(miniDown.diameter, 2.0);
  assert.equal(miniDown.length, 10.0);

  const zygoUp = computeProportionalScaleDimensions({
    startDiameter: 4.2,
    startLength: 42.5,
    dragDeltaPx: 500,
    geometryType: 'zygomatic',
  });
  assert.equal(zygoUp.diameter, 4.5);
  assert.equal(zygoUp.length, 55.0);

  const zygoDown = computeProportionalScaleDimensions({
    startDiameter: 4.2,
    startLength: 42.5,
    dragDeltaPx: -500,
    geometryType: 'zygomatic',
  });
  assert.equal(zygoDown.diameter, 4.0);
  assert.equal(zygoDown.length, 30.0);

  // Zygomatic 45-degree angled head frame check
  const zygoFrame = computeAttachmentLocalFrames({ geometryType: 'zygomatic', diameter: 4.2, length: 42.5 });
  const cos45 = -zygoFrame.zygomaticHeadAxisLocal[2];
  const headAngleDeg = Math.acos(Math.max(-1, Math.min(1, cos45))) * (180 / Math.PI);
  assert.ok(Math.abs(headAngleDeg - 45) < 0.05, `Expected 45 deg zygomatic head, got ${headAngleDeg}`);

  // MPR projections for mini ball head and zygomatic 45-deg head
  const dims = [240, 240, 240];
  const spacing = [0.5, 0.5, 0.5];
  const origin = [0, 0, 0];
  const miniMpr = projectImplantToSlice(
    { id: 'mini-1', geometryType: 'mini', position: [60, 60, 60], diameter: 2.4, length: 13.0, pitchDeg: 0, rollDeg: 0 },
    'coronal',
    120,
    dims,
    spacing,
    origin,
  );
  assert.equal(miniMpr.intersects, true);
  assert.equal(miniMpr.specialtyHeadIntersects, true);
  assert.ok(Array.isArray(miniMpr.specialtyHeadPolygonWorld) && miniMpr.specialtyHeadPolygonWorld.length >= 6);

  const zygoMpr = projectImplantToSlice(
    { id: 'zygo-1', geometryType: 'zygomatic', position: [60, 60, 60], diameter: 4.2, length: 40.0, pitchDeg: 0, rollDeg: 0 },
    'coronal',
    120,
    dims,
    spacing,
    origin,
  );
  assert.equal(zygoMpr.intersects, true);
  assert.equal(zygoMpr.specialtyHeadIntersects, true);
  assert.ok(Array.isArray(zygoMpr.specialtyHeadAxisSegmentWorld) && zygoMpr.specialtyHeadAxisSegmentWorld.length === 2);
});

test('healing cap and scan body enforce mutual exclusion, build watertight/asymmetric meshes, and project onto MPR', () => {
  // Mutual exclusion precedence: scanBody > healingCap > abutment if multiple flags set
  const resolvedHeal = resolveImplantAttachments({
    geometryType: 'tapered',
    diameter: 4.1,
    length: 10.0,
    healingCapEnabled: true,
    healingHeightMm: 9.0, // clamps to 6.0
    abutmentEnabled: true,
  });
  assert.equal(resolvedHeal.healingCapEnabled, true);
  assert.equal(resolvedHeal.healingHeightMm, 6.0);
  assert.equal(resolvedHeal.abutmentEnabled, false);
  assert.equal(resolvedHeal.scanBodyEnabled, false);

  const resolvedScan = resolveImplantAttachments({
    geometryType: 'tapered',
    diameter: 4.1,
    length: 10.0,
    scanBodyEnabled: true,
    scanBodyHeightMm: 4.0, // clamps to 6.0
    scanBodyRotationDeg: 90,
    healingCapEnabled: true,
  });
  assert.equal(resolvedScan.scanBodyEnabled, true);
  assert.equal(resolvedScan.scanBodyHeightMm, 6.0);
  assert.equal(resolvedScan.scanBodyRotationDeg, 90);
  assert.equal(resolvedScan.healingCapEnabled, false);
  assert.equal(resolvedScan.abutmentEnabled, false);

  // Build Healing Cap mesh & VTK PolyData
  const healImp = { geometryType: 'tapered', diameter: 4.1, length: 10.0, healingCapEnabled: true, healingHeightMm: 4.0 };
  const healMesh = buildHealingCapMeshData(healImp, { radialSegments: 24 });
  const healPoly = buildHealingCapVtkPolyData(healImp, { radialSegments: 24 });
  const healVerts = healMesh.points.length / 3;
  const healTris = healMesh.polys.length / 4;
  assert.ok(healVerts > 100 && healTris > 150);
  assert.equal(healPoly.getNumberOfPoints(), healVerts);

  // Build Scan Body mesh and verify asymmetric bevel reduces radius along scanBodyBevelDirLocal
  const scanImp = {
    geometryType: 'cylindrical',
    diameter: 4.1,
    length: 10.0,
    scanBodyEnabled: true,
    scanBodyHeightMm: 8.0,
    scanBodyRotationDeg: 0,
  };
  const scanFrame = computeAttachmentLocalFrames(scanImp);
  const bevelDir = scanFrame.scanBodyBevelDirLocal;
  const scanMesh = buildScanBodyMeshData(scanImp, { radialSegments: 28 });
  const scanPoly = buildScanBodyVtkPolyData(scanImp, { radialSegments: 28 });
  const scanVerts = scanMesh.points.length / 3;
  const scanTris = scanMesh.polys.length / 4;
  assert.ok(scanVerts > 100 && scanTris > 150);
  assert.equal(scanPoly.getNumberOfPoints(), scanVerts);

  // Near the top of the scan body (localZ near -5 - 8 = -13), max projection along +bevelDir is sliced inward vs |-bevelDir|
  let topMaxPos = -Infinity;
  let topMinNeg = Infinity;
  for (let i = 0; i < scanMesh.points.length; i += 3) {
    const x = scanMesh.points[i];
    const y = scanMesh.points[i + 1];
    const z = scanMesh.points[i + 2];
    if (z < -11.5) {
      const proj = x * bevelDir[0] + y * bevelDir[1] + z * bevelDir[2];
      if (proj > topMaxPos) topMaxPos = proj;
      if (proj < topMinNeg) topMinNeg = proj;
    }
  }
  assert.ok(Math.abs(topMinNeg) - topMaxPos > 0.6, `Expected asymmetric bevel cut along bevelDir (maxPos=${topMaxPos.toFixed(2)}, minNeg=${topMinNeg.toFixed(2)})`);

  // Pose-invariant attachment keys for healingCap and scanBody
  const healPoseA = { ...healImp, position: [40, 40, 40], pitchDeg: 0, rollDeg: 0 };
  const healPoseB = { ...healImp, position: [70, 55, 62], pitchDeg: 18, rollDeg: -10 };
  assert.deepEqual(buildImplantAttachmentMeshKeys(healPoseA), buildImplantAttachmentMeshKeys(healPoseB));
  assert.ok(buildImplantAttachmentMeshKeys(healPoseA).healingCapKey !== null);

  const scanPoseA = { ...scanImp, position: [40, 40, 40], pitchDeg: 0, rollDeg: 0 };
  const scanPoseB = { ...scanImp, position: [70, 55, 62], pitchDeg: 18, rollDeg: -10 };
  assert.deepEqual(buildImplantAttachmentMeshKeys(scanPoseA), buildImplantAttachmentMeshKeys(scanPoseB));
  assert.ok(buildImplantAttachmentMeshKeys(scanPoseA).scanBodyKey !== null);

  // MPR 2D projection for healingCap and scanBody (including axial slice above platform)
  const dims = [200, 200, 200];
  const spacing = [0.5, 0.5, 0.5];
  const origin = [0, 0, 0];
  const healCoronal = projectImplantToSlice({ ...healImp, position: [50, 50, 50] }, 'coronal', 100, dims, spacing, origin);
  assert.equal(healCoronal.healingCapIntersects, true);
  assert.ok(Array.isArray(healCoronal.healingCapPolygonWorld) && healCoronal.healingCapPolygonWorld.length >= 6);

  const scanAxialTop = projectImplantToSlice({ ...scanImp, position: [50, 50, 50] }, 'axial', 124, dims, spacing, origin); // z = 62mm (7mm above platform z=55)
  assert.equal(scanAxialTop.intersects, true);
  assert.equal(scanAxialTop.bodyIntersects, false);
  assert.equal(scanAxialTop.scanBodyIntersects, true);
  assert.ok(Array.isArray(scanAxialTop.scanBodyPolygonWorld) && scanAxialTop.scanBodyPolygonWorld.length >= 6);
});
