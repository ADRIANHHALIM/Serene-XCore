import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COORDINATE_SPACE_IMAGE_2D,
  UNCALIBRATED_STATUS_LABEL,
  CALIBRATED_STATUS_LABEL,
  createUncalibratedImage2DState,
  createImage2DCalibration,
  mmToImagePx,
  imagePxToMm,
  createImage2DImplantRecord,
  getSharedImplantCatalog2D,
  computeImplant2DOverlayGeometry,
} from './radiographImplant2d.mjs';

test('2-point image calibration computes exact mmPerPx and pxPerMm and round-trips mm <-> px', () => {
  const cal = createImage2DCalibration({
    imageId: 'pano_001',
    startPx: { x: 100, y: 200 },
    endPx: { x: 200, y: 200 },
    referenceLengthMm: 10,
    referenceLabel: '10 mm Implant Fixture',
  });
  assert.equal(cal.valid, true);
  assert.equal(cal.coordinateSpace, COORDINATE_SPACE_IMAGE_2D);
  assert.equal(cal.isCalibrated, true);
  assert.equal(cal.statusLabel, CALIBRATED_STATUS_LABEL);
  assert.equal(cal.mmPerPx, 0.1);
  assert.equal(cal.pxPerMm, 10);

  const px = mmToImagePx(12.5, cal);
  assert.equal(px, 125);
  const mmBack = imagePxToMm(px, cal);
  assert.ok(Math.abs(mmBack - 12.5) < 1e-6);
});

test('uncalibrated state enforces explicit visual-only label and blocks px -> mm conversion', () => {
  const uncal = createUncalibratedImage2DState('periapical_002');
  assert.equal(uncal.isCalibrated, false);
  assert.equal(uncal.statusLabel, UNCALIBRATED_STATUS_LABEL);
  assert.equal(imagePxToMm(100, uncal), null);

  const imp = createImage2DImplantRecord({
    imageId: 'periapical_002',
    positionPx: [320, 240],
    diameterMm: 4.1,
    lengthMm: 10,
    isCalibrated: false,
  });
  assert.equal(imp.coordinateSpace, COORDINATE_SPACE_IMAGE_2D);
  assert.equal(imp.statusLabel, UNCALIBRATED_STATUS_LABEL);

  const overlay = computeImplant2DOverlayGeometry(imp, uncal);
  assert.equal(overlay.isCalibrated, false);
  assert.equal(overlay.statusLabel, UNCALIBRATED_STATUS_LABEL);
  assert.equal(overlay.widthPx, 41);
  assert.equal(overlay.lengthPx, 100);
});

test('image-2d contract rejects world-3d coordinates and adapts shared implant catalog cleanly', () => {
  assert.throws(
    () => createImage2DImplantRecord({ coordinateSpace: 'world-3d', positionPx: [10, 20] }),
    /Invalid coordinateSpace/,
  );
  assert.throws(
    () => createImage2DImplantRecord({ positionPx: [10, 20, 30] }),
    /2D tuple/,
  );

  const catalog = getSharedImplantCatalog2D();
  assert.ok(catalog.brands.includes('Straumann'));
  assert.ok(catalog.diametersMm.includes(4.1));
  assert.ok(catalog.lengthsMm.includes(10));

  const cal = createImage2DCalibration({
    imageId: 'bitewing_003',
    startPx: { x: 0, y: 0 },
    endPx: { x: 0, y: 50 },
    referenceLengthMm: 5,
  });
  const imp = createImage2DImplantRecord({
    imageId: 'bitewing_003',
    positionPx: [400, 300],
    rotationDeg: 0,
    geometryType: 'tapered',
    diameterMm: 4.0,
    lengthMm: 10.0,
    calibrationId: cal.calibrationId,
    isCalibrated: true,
  });
  const overlay = computeImplant2DOverlayGeometry(imp, cal);
  assert.equal(overlay.isCalibrated, true);
  assert.equal(overlay.widthPx, 40);
  assert.equal(overlay.lengthPx, 100);
  assert.deepEqual(overlay.collarPx, [400, 250]);
  assert.deepEqual(overlay.apexPx, [400, 350]);
  assert.ok(overlay.outlinePolygonPx.length >= 20, "Threaded contour should have >= 20 vertices");
});

import {
  canMutateImage2DPlan,
  translateImage2DImplant,
  rotateImage2DImplant,
  resizeImage2DImplant,
  createImage2DNerveLine,
  computeImage2DNerveClearance,
  implant2DLabel,
  createImage2DHistory,
  pushImage2DSnapshot,
  undoImage2DHistory,
  redoImage2DHistory,
  buildImage2DExportSummary,
} from './radiographImplant2d.mjs';

test('2D read-only guard, translate, rotate, resize, and undo/redo work cleanly', () => {
  assert.equal(canMutateImage2DPlan({ readOnly: false }), true);
  assert.equal(canMutateImage2DPlan({ readOnly: true }), false);

  const base = createImage2DImplantRecord({ imageId: 'pano_1', positionPx: [200, 300], diameterMm: 4.1, lengthMm: 10 });
  const moved = translateImage2DImplant(base, [15, -10]);
  assert.deepEqual(moved.positionPx, [215, 290]);

  const rotated = rotateImage2DImplant(moved, 25);
  assert.equal(rotated.rotationDeg, 25);

  const resized = resizeImage2DImplant(rotated, { diameterMm: 4.8, lengthMm: 13 });
  assert.equal(resized.diameterMm, 4.8);
  assert.equal(resized.lengthMm, 13);

  let hist = createImage2DHistory('pano_1');
  hist = pushImage2DSnapshot(hist, { implants2d: [base], nerveLines2d: [] });
  const undone = undoImage2DHistory(hist, { implants2d: [resized], nerveLines2d: [] });
  assert.equal(undone.changed, true);
  assert.deepEqual(undone.state.implants2d[0].positionPx, [200, 300]);

  const redone = redoImage2DHistory(undone.history, undone.state);
  assert.equal(redone.changed, true);
  assert.equal(redone.state.implants2d[0].lengthMm, 13);
});

test('2D IAN projected clearance warns < 2.0 mm only when calibrated and labels uncalibrated otherwise', () => {
  const cal = createImage2DCalibration({ imageId: 'pano_1', startPx: { x: 0, y: 0 }, endPx: { x: 100, y: 0 }, referenceLengthMm: 10 });
  const uncal = createUncalibratedImage2DState('pano_1');
  const imp = createImage2DImplantRecord({ imageId: 'pano_1', positionPx: [200, 200], diameterMm: 4.0, lengthMm: 10.0, isCalibrated: true });
  // Apex is at y = 250; nerve line at y = 262 -> 12 px = 1.2 mm (< 2.0 mm warning!)
  const nerve = createImage2DNerveLine({ imageId: 'pano_1', pointsPx: [[100, 262], [300, 262]] });

  const calRes = computeImage2DNerveClearance(imp, [nerve], cal);
  assert.equal(calRes.isCalibrated, true);
  assert.equal(calRes.distanceMm, 1.2);
  assert.equal(calRes.hasWarning, true);

  const uncalRes = computeImage2DNerveClearance(imp, [nerve], uncal);
  assert.equal(uncalRes.isCalibrated, false);
  assert.equal(uncalRes.distanceMm, null);
  assert.equal(uncalRes.hasWarning, false);
  assert.match(uncalRes.label, /px \/ uncalibrated/);

  const summary = buildImage2DExportSummary({ imageId: 'pano_1', calibration: cal, implants2d: [imp], nerveLines2d: [nerve] });
  assert.equal(summary.coordinateSpace, COORDINATE_SPACE_IMAGE_2D);
  assert.equal(summary.calibrationStatus, CALIBRATED_STATUS_LABEL);
  assert.equal(summary.implantCount, 1);
  assert.equal(summary.nerveLineCount, 1);
});

test('tapered vs cylindrical 2D contours, 5 attachments, and fixture dimension bounds match 3D catalog', () => {
  const cal = createImage2DCalibration({ imageId: 'pano_3', startPx: { x: 0, y: 0 }, endPx: { x: 100, y: 0 }, referenceLengthMm: 10 });
  const tapered = createImage2DImplantRecord({
    imageId: 'pano_3',
    positionPx: [200, 200],
    geometryType: 'tapered',
    diameterMm: 4.1,
    lengthMm: 10,
    attachments: { abutment: true, crown: true, healing_cap: true, scan_body: true, guide_sleeve: true },
    isCalibrated: true,
    calibrationId: cal.calibrationId,
  });
  const cylindrical = createImage2DImplantRecord({
    imageId: 'pano_3',
    positionPx: [200, 200],
    geometryType: 'cylindrical',
    diameterMm: 4.1,
    lengthMm: 10,
    isCalibrated: true,
    calibrationId: cal.calibrationId,
  });

  const gTap = computeImplant2DOverlayGeometry(tapered, cal);
  const gCyl = computeImplant2DOverlayGeometry(cylindrical, cal);
  assert.ok(gTap.outlinePolygonPx.length > 40);
  assert.ok(gCyl.outlinePolygonPx.length > 40);
  assert.ok(gTap.safetyEnvelopePolygonPx.length === 4);
  assert.ok(gTap.attachmentsPx.abutment?.length === 4);
  assert.ok(gTap.attachmentsPx.crown?.length === 6);
  assert.ok(gTap.attachmentsPx.healingCap?.length === 6);
  assert.ok(gTap.attachmentsPx.scanBody?.length === 5);
  assert.ok(gTap.attachmentsPx.guideSleeve?.length === 4);

  // Fixture dimension bounds: mini (2.0-2.9mm) and zygomatic (30-55mm)
  const mini = createImage2DImplantRecord({ imageId: 'pano_3', positionPx: [100, 100], geometryType: 'mini', diameterMm: 5.0, lengthMm: 20 });
  assert.ok(mini.diameterMm <= 2.9);
  assert.ok(mini.lengthMm <= 15.0);

  const zygo = createImage2DImplantRecord({ imageId: 'pano_3', positionPx: [100, 100], geometryType: 'zygomatic', diameterMm: 4.2, lengthMm: 10 });
  assert.ok(zygo.lengthMm >= 30.0);
});

test('2D implant label never shows millimetres on an uncalibrated image', () => {
  const implant = { diameterMm: 4.1, lengthMm: 10 };
  const uncalibrated = implant2DLabel(implant, 0, { isCalibrated: false });
  assert.match(uncalibrated, /Belum dikalibrasi/);
  assert.doesNotMatch(uncalibrated, /\bmm\b/);
  assert.equal(implant2DLabel(implant, 0, { isCalibrated: true }), '#1 Ø4.1×10 mm');
});
