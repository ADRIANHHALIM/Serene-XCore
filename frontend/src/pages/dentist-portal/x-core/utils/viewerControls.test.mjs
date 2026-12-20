import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clampSliceIndex,
  computePhysicalScaleBar,
  computeWheelSliceStep,
  computeWindowLevelDelta,
  computeZoomTowardCursor,
  createRafCoalescer,
  IMAGE_VIEWER_SHORTCUTS,
  isEditableEventTarget,
  MPR_VIEWER_SHORTCUTS,
  resolve2DCalibration,
  VOLUME_VIEWER_SHORTCUTS,
} from './viewerControls.mjs';
import {
  clampVolumeIndexPoint,
  computeCenteredSliceIndices,
  computeSyncedSliceIndices,
  toVec3Array,
} from './sliceSyncMath.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('isEditableEventTarget blocks inputs, textareas, selects, and contenteditable nodes', () => {
  assert.equal(isEditableEventTarget({ tagName: 'INPUT' }), true);
  assert.equal(isEditableEventTarget({ tagName: 'textarea' }), true);
  assert.equal(isEditableEventTarget({ tagName: 'SELECT' }), true);
  assert.equal(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(
    isEditableEventTarget({ tagName: 'DIV', getAttribute: (name) => (name === 'contenteditable' ? 'true' : null) }),
    true
  );
  assert.equal(
    isEditableEventTarget({ tagName: 'SPAN', closest: () => ({ tagName: 'DIV' }) }),
    true
  );
  assert.equal(
    isEditableEventTarget({ tagName: 'DIV', getAttribute: (name) => (name === 'role' ? 'textbox' : null) }),
    true
  );
  assert.equal(isEditableEventTarget(null, { tagName: 'INPUT' }), true);
  assert.equal(isEditableEventTarget({ tagName: 'CANVAS' }, { tagName: 'BODY' }), false);
  assert.equal(isEditableEventTarget({ tagName: 'DIV' }, { tagName: 'BUTTON' }), false);
});

test('computeZoomTowardCursor scales proportionally, anchors cursor, and clamps safely', () => {
  const zoomedIn = computeZoomTowardCursor({
    currentZoom: 1,
    currentPan: { x: 0, y: 0 },
    deltaY: -100,
    cursorOffsetX: 100,
    cursorOffsetY: -50,
  });
  assert.equal(zoomedIn.changed, true);
  assert.ok(zoomedIn.zoom > 1);
  // Point under cursor shifts pan opposite to cursor offset so image stays pinned under pointer
  assert.ok(zoomedIn.pan.x < 0);
  assert.ok(zoomedIn.pan.y > 0);

  const clampedMax = computeZoomTowardCursor({
    currentZoom: 10,
    currentPan: { x: 20, y: -10 },
    deltaY: -120,
    cursorOffsetX: 0,
    cursorOffsetY: 0,
  });
  assert.equal(clampedMax.changed, false);
  assert.equal(clampedMax.zoom, 10);

  const clampedMin = computeZoomTowardCursor({
    currentZoom: 0.1,
    currentPan: { x: 0, y: 0 },
    deltaY: 120,
  });
  assert.equal(clampedMin.changed, false);
  assert.equal(clampedMin.zoom, 0.1);
});

test('computeWindowLevelDelta clamps center and width smoothly', () => {
  const adjusted = computeWindowLevelDelta({
    startCenter: 0.5,
    startWidth: 1.0,
    dx: 40,
    dy: -20,
  });
  assert.ok(adjusted.width > 1.0);
  assert.ok(adjusted.center > 0.5);

  const clamped = computeWindowLevelDelta({
    startCenter: 0.5,
    startWidth: 0.2,
    dx: -1000,
    dy: 1000,
  });
  assert.equal(clamped.center, 0);
  assert.equal(clamped.width, 0.05);
});

test('computeWheelSliceStep handles +/-1, Shift +/-5, and Ctrl/Cmd zoom', () => {
  assert.deepEqual(computeWheelSliceStep({ deltaY: 120 }), { action: 'slice', direction: 1, step: 1 });
  assert.deepEqual(computeWheelSliceStep({ deltaY: -120 }), { action: 'slice', direction: -1, step: -1 });
  assert.deepEqual(computeWheelSliceStep({ deltaY: 120, shiftKey: true }), { action: 'slice', direction: 1, step: 5 });
  assert.deepEqual(computeWheelSliceStep({ deltaY: -120, shiftKey: true }), { action: 'slice', direction: -1, step: -5 });
  assert.deepEqual(computeWheelSliceStep({ deltaY: -120, ctrlKey: true }), { action: 'zoom', direction: 1, step: 0 });
  assert.deepEqual(computeWheelSliceStep({ deltaY: 120, metaKey: true }), { action: 'zoom', direction: -1, step: 0 });
  assert.equal(clampSliceIndex(-4, 200), 0);
  assert.equal(clampSliceIndex(999, 200), 200);
  assert.equal(clampSliceIndex(Number.NaN, 200), 0);
});

test('resolve2DCalibration and computePhysicalScaleBar separate calibrated mm from static px honestly', () => {
  const uncalibratedStatic = resolve2DCalibration({
    pixelSpacing: 1,
    seriesUid: 'static_2d_0_Panoramic-P0193',
  });
  assert.equal(uncalibratedStatic.isCalibrated, false);
  assert.equal(uncalibratedStatic.mmPerPixel, null);

  const uncalBar = computePhysicalScaleBar({
    mmPerScreenPx: null,
    isCalibrated: false,
  });
  assert.equal(uncalBar.calibrated, false);
  assert.equal(uncalBar.badgeLabel, 'Uncalibrated (px)');
  assert.equal(uncalBar.lengthPx, 0);

  const dicomCal = resolve2DCalibration({
    pixelSpacing: 0.15,
    seriesUid: '1.2.392.200036.1',
  });
  assert.equal(dicomCal.isCalibrated, true);
  assert.equal(dicomCal.method, 'dicom_header');

  const bar1x = computePhysicalScaleBar({ mmPerScreenPx: 0.15, isCalibrated: true });
  const bar2x = computePhysicalScaleBar({ mmPerScreenPx: 0.075, isCalibrated: true });
  assert.equal(bar1x.calibrated, true);
  assert.ok(bar1x.label.endsWith(' mm'));
  assert.ok(bar1x.lengthPx >= 44 && bar1x.lengthPx <= 160);
  assert.equal(bar2x.calibrated, true);
  assert.ok(bar2x.valueMm <= bar1x.valueMm);

  const manualCal = resolve2DCalibration({
    calibrationFactor: 0.2,
    pixelSpacing: 1,
    seriesUid: 'static_2d_0_Panoramic-P0193',
  });
  assert.equal(manualCal.isCalibrated, true);
  assert.equal(manualCal.method, 'manual');
  assert.equal(manualCal.mmPerPixel, 0.2);
});

test('createRafCoalescer batches burst updates and flush guarantees final drop point', () => {
  const delivered = [];
  let queuedFn = null;
  const coalescer = createRafCoalescer(
    (payload) => delivered.push(payload),
    (fn) => {
      queuedFn = fn;
      return 1;
    },
    () => {
      queuedFn = null;
    }
  );

  coalescer.schedule({ x: 10 });
  coalescer.schedule({ x: 20 });
  coalescer.schedule({ x: 30 });
  assert.equal(delivered.length, 0);
  queuedFn();
  assert.deepEqual(delivered, [{ x: 30 }]);

  // Pointer-up flush delivers synchronously without waiting for next frame
  coalescer.schedule({ x: 99 });
  coalescer.flush();
  assert.deepEqual(delivered, [{ x: 30 }, { x: 99 }]);
});

test('sliceSyncMath never produces NaN or out-of-bounds indices and centers consistently', () => {
  const centered = computeCenteredSliceIndices([401, 401, 401]);
  assert.deepEqual(centered, { axial: 200, coronal: 200, sagittal: 200 });

  assert.deepEqual(clampVolumeIndexPoint([-5, 500, 12.4], [256, 256, 256]), [0, 255, 12.4]);
  assert.equal(clampVolumeIndexPoint([Number.NaN, 10, 10], [256, 256, 256]), null);

  const synced = computeSyncedSliceIndices({
    sourceAxis: 'axial',
    currentIndices: { axial: 120, coronal: 100, sagittal: 100 },
    worldIndexPoint: [-10, 420, 50],
    dimensions: [256, 256, 256],
  });
  assert.deepEqual(synced, { axial: 120, coronal: 255, sagittal: 0 });

  const nanSafe = computeSyncedSliceIndices({
    sourceAxis: 'coronal',
    currentIndices: { axial: 10, coronal: 20, sagittal: 30 },
    worldIndexPoint: [10, Number.NaN, 40],
    dimensions: [256, 256, 256],
  });
  assert.deepEqual(nanSafe, { axial: 10, coronal: 20, sagittal: 30 });

  // VTK.js displayToWorld/viewToWorld returns Float64Array where Array.isArray is false
  const f64 = new Float64Array([142.5, 88.25, 64.0]);
  assert.deepEqual(toVec3Array(f64), [142.5, 88.25, 64.0]);
  assert.equal(toVec3Array(new Float64Array([1, Number.NaN, 3])), null);
  assert.deepEqual(clampVolumeIndexPoint(new Float64Array([40.2, 120.5, 90.1]), [256, 256, 183]), [40.2, 120.5, 90.1]);
  assert.deepEqual(
    computeSyncedSliceIndices({
      sourceAxis: 'axial',
      currentIndices: { axial: 91, coronal: 128, sagittal: 128 },
      worldIndexPoint: new Float64Array([62.4, 74.6, 10.0]),
      dimensions: [256, 256, 183],
    }),
    { axial: 91, coronal: 75, sagittal: 62 },
  );
});

test('Quad View regression guards: TypedArray displayToWorld, non-passive wheel, pointer-events-none overlay, and live 3D implant sync', () => {
  const sliceSrc = fs.readFileSync(path.resolve(__dirname, '../components/SliceViewer.jsx'), 'utf8');
  assert.ok(sliceSrc.includes('return toVec3Array(worldPoint);'), 'SliceViewer projectQuadPointerToWorld must accept Float64Array');
  assert.ok(sliceSrc.includes("if (detail.source === 'slice_viewer') return;"), 'SliceViewer must ignore self-echoed crosshair sync');
  assert.ok(sliceSrc.includes('buildImplantVtkPolyData') && sliceSrc.includes('buildAbutmentVtkPolyData') && sliceSrc.includes('buildHealingCapVtkPolyData') && sliceSrc.includes('buildScanBodyVtkPolyData') && sliceSrc.includes('buildVirtualCrownVtkPolyData') && sliceSrc.includes('buildSurgicalSleeveVtkPolyData'));
  assert.ok(sliceSrc.includes('volumeViewStateCache.get(viewStateKey)'));

  const miniSrc = fs.readFileSync(path.resolve(__dirname, '../components/SliceViewerMini.jsx'), 'utf8');
  assert.ok(miniSrc.includes('toVec3Array(view.displayToWorld('), 'SliceViewerMini must accept Float64Array from displayToWorld');
  assert.ok(miniSrc.includes("addEventListener('wheel', onNativeWheel, { passive: false, capture: true })"), 'SliceViewerMini must use non-passive capture wheel listener');

  const overlaySrc = fs.readFileSync(path.resolve(__dirname, '../components/ImplantSliceOverlay.jsx'), 'utf8');
  assert.ok(overlaySrc.includes('pointer-events-none'), 'ImplantSliceOverlay SVG must stay pointer-events-none');
});

test('shortcut help definitions stay populated and unique', () => {
  for (const list of [IMAGE_VIEWER_SHORTCUTS, MPR_VIEWER_SHORTCUTS, VOLUME_VIEWER_SHORTCUTS]) {
    assert.ok(list.length >= 8);
    assert.ok(list.every((item) => typeof item.key === 'string' && item.key.length > 0 && item.label.length > 0));
  }
});
