import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyAnnotationDrag,
  computeAnnotationMeasurementMetrics,
  computePerioBoneLoss,
  computeThreePointAngle,
  createScopedHistory,
  getZoomInvariantHitRadiusPx,
  hitTestAnnotationAtPoint,
  normalizedToViewportPoint,
  resolveNonOverlappingLabelRects,
  viewportToNormalizedPoint,
} from './annotationGeometry.mjs';
import { buildProjectedImageBounds } from './annotationProjection.mjs';

const IMAGE_SIZE = { width: 1000, height: 1000 };

test('hitTestAnnotationAtPoint stays zoom-invariant at 0.25x, 1x, and 4x', () => {
  const arrow = {
    id: 'a1',
    type: 'arrow',
    coordinates: {
      start: { x: 0.2, y: 0.2 },
      end: { x: 0.5, y: 0.2 },
    },
  };
  const circle = {
    id: 'c1',
    type: 'circle',
    coordinates: {
      start: { x: 0.6, y: 0.6 },
      end: { x: 0.8, y: 0.8 },
    },
  };

  // At 0.25x zoom, 10 screen px == 40 image px (0.04 normalized on 1000px image)
  assert.equal(getZoomInvariantHitRadiusPx(12, 0.25), 48);
  const hitZoomedOut = hitTestAnnotationAtPoint({
    annotations: [arrow],
    point: { x: 0.2 + 0.038, y: 0.2 },
    imageSize: IMAGE_SIZE,
    displayScale: 0.25,
    screenHitPx: 12,
  });
  assert.equal(hitZoomedOut?.annotation?.id, 'a1');
  assert.equal(hitZoomedOut?.handle, 'start');

  // At 4x zoom, 12 screen px == 3 image px (0.003 normalized); 0.015 away must NOT hit endpoint
  assert.equal(getZoomInvariantHitRadiusPx(12, 4), 3);
  const missZoomedIn = hitTestAnnotationAtPoint({
    annotations: [arrow],
    point: { x: 0.2, y: 0.2 + 0.015 },
    imageSize: IMAGE_SIZE,
    displayScale: 4,
    screenHitPx: 12,
  });
  assert.equal(missZoomedIn, null);

  // At 4x zoom, within 2.5 image px (10 screen px) hits cleanly
  const hitZoomedIn = hitTestAnnotationAtPoint({
    annotations: [arrow],
    point: { x: 0.2, y: 0.2 + 0.0025 },
    imageSize: IMAGE_SIZE,
    displayScale: 4,
    screenHitPx: 12,
  });
  assert.equal(hitZoomedIn?.handle, 'start');

  // Circle rim hit test (rightmost rim of circle centered at 0.7, 0.7 with r=0.1 -> x=0.8, y=0.7)
  const rimHit = hitTestAnnotationAtPoint({
    annotations: [circle],
    point: { x: 0.802, y: 0.7 },
    imageSize: IMAGE_SIZE,
    displayScale: 1,
    screenHitPx: 12,
  });
  assert.equal(rimHit?.annotation?.id, 'c1');
  assert.equal(rimHit?.handle, 'move');
});

test('applyAnnotationDrag edits endpoints and translates bodies without squashing proportions at edges', () => {
  const arrow = {
    id: 'a1',
    type: 'arrow',
    coordinates: {
      start: { x: 0.2, y: 0.2 },
      end: { x: 0.4, y: 0.2 },
    },
  };

  // Endpoint drag updates end only
  const draggedEnd = applyAnnotationDrag({
    annotation: arrow,
    dragState: { handle: 'end', startPoint: { x: 0.4, y: 0.2 }, originalCoordinates: arrow.coordinates },
    point: { x: 0.6, y: 0.35 },
    imageSize: IMAGE_SIZE,
  });
  assert.deepEqual(draggedEnd.coordinates.start, { x: 0.2, y: 0.2 });
  assert.deepEqual(draggedEnd.coordinates.end, { x: 0.6, y: 0.35 });

  // Body translation pushed past right edge preserves exact arrow span (0.2)
  const translatedToEdge = applyAnnotationDrag({
    annotation: arrow,
    dragState: { handle: 'move', startPoint: { x: 0.3, y: 0.2 }, originalCoordinates: arrow.coordinates },
    point: { x: 1.5, y: 0.2 },
    imageSize: IMAGE_SIZE,
  });
  const span = Number((translatedToEdge.coordinates.end.x - translatedToEdge.coordinates.start.x).toFixed(4));
  assert.equal(span, 0.2);
  assert.equal(translatedToEdge.coordinates.end.x, 1);
  assert.equal(Number(translatedToEdge.coordinates.start.x.toFixed(4)), 0.8);
});

test('computeAnnotationMeasurementMetrics returns calibrated mm/mm2 and uncalibrated px/px2 accurately', () => {
  const segment = {
    type: 'arrow',
    coordinates: { start: { x: 0.1, y: 0.5 }, end: { x: 0.2, y: 0.5 } }, // 100 px
  };
  const mmMetrics = computeAnnotationMeasurementMetrics({
    annotation: segment,
    imageSize: IMAGE_SIZE,
    pixelSpacing: 0.25,
  });
  assert.equal(mmMetrics.unit, 'mm');
  assert.equal(mmMetrics.text, '25.00 mm');

  const pxMetrics = computeAnnotationMeasurementMetrics({
    annotation: segment,
    imageSize: IMAGE_SIZE,
    pixelSpacing: null,
  });
  assert.equal(pxMetrics.unit, 'px');
  assert.equal(pxMetrics.text, '100.0 px');

  const polyline = {
    type: 'freehand',
    coordinates: { path: [{ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 0.1, y: 0.1 }] }, // 200 px
  };
  const polyMm = computeAnnotationMeasurementMetrics({
    annotation: polyline,
    imageSize: IMAGE_SIZE,
    pixelSpacing: 0.1,
  });
  assert.equal(polyMm.text, '20.00 mm');

  const region = {
    type: 'region',
    coordinates: {
      path: [
        { x: 0.1, y: 0.1 },
        { x: 0.2, y: 0.1 },
        { x: 0.2, y: 0.2 },
        { x: 0.1, y: 0.2 },
      ], // 100 x 100 = 10,000 px^2
    },
  };
  const regionMm = computeAnnotationMeasurementMetrics({
    annotation: region,
    imageSize: IMAGE_SIZE,
    pixelSpacing: 0.1, // 10mm x 10mm = 100 mm^2
  });
  assert.equal(regionMm.unit, 'mm²');
  assert.equal(regionMm.text, '100.0 mm²');
});

test('resolveNonOverlappingLabelRects resolves 6 stacked labels with 0 overlaps deterministically', () => {
  const stacked = Array.from({ length: 6 }, (_, i) => ({
    id: `lbl-${i}`,
    anchorX: 300,
    anchorY: 240,
    width: 78,
    height: 22,
  }));

  const firstRun = resolveNonOverlappingLabelRects(stacked, {
    padding: 4,
    bounds: { minX: 0, minY: 0, maxX: 800, maxY: 600 },
  });
  const secondRun = resolveNonOverlappingLabelRects(stacked, {
    padding: 4,
    bounds: { minX: 0, minY: 0, maxX: 800, maxY: 600 },
  });

  assert.deepEqual(firstRun, secondRun, 'layout must be 100% deterministic');
  assert.equal(firstRun.length, 6);

  for (let i = 0; i < firstRun.length; i += 1) {
    const a = firstRun[i];
    for (let j = i + 1; j < firstRun.length; j += 1) {
      const b = firstRun[j];
      const overlaps = !(
        a.x + a.width <= b.x
        || b.x + b.width <= a.x
        || a.y + a.height <= b.y
        || b.y + b.height <= a.y
      );
      assert.equal(overlaps, false, `labels ${a.id} and ${b.id} must not overlap`);
    }
  }
  assert.ok(firstRun.some((rect) => rect.displaced), 'stacked labels must displace cleanly');
});

test('createScopedHistory strictly isolates undo/redo across instances and slices', () => {
  const history = createScopedHistory(20);
  const scopeA = 'study1::series1::slice::axial::120';
  const scopeB = 'study1::series1::slice::axial::140';

  history.push(scopeA, []);
  history.push(scopeA, [{ id: 'ann-1' }]);
  history.push(scopeB, []);

  assert.deepEqual(history.getCounts(scopeA), { undoCount: 2, redoCount: 0 });
  assert.deepEqual(history.getCounts(scopeB), { undoCount: 1, redoCount: 0 });

  // Undoing in scopeB must NOT touch scopeA
  const undoB = history.undo(scopeB, [{ id: 'ann-b1' }]);
  assert.deepEqual(undoB.state, []);
  assert.deepEqual(history.getCounts(scopeA), { undoCount: 2, redoCount: 0 });
  assert.deepEqual(history.getCounts(scopeB), { undoCount: 0, redoCount: 1 });

  // Redo in scopeB restores scopeB cleanly
  const redoB = history.redo(scopeB, []);
  assert.deepEqual(redoB.state, [{ id: 'ann-b1' }]);

  // Undo in scopeA steps back scopeA independently
  const undoA = history.undo(scopeA, [{ id: 'ann-1' }, { id: 'ann-2' }]);
  assert.deepEqual(undoA.state, [{ id: 'ann-1' }]);
  assert.deepEqual(history.getCounts(scopeB), { undoCount: 1, redoCount: 0 });
});

test('buildProjectedImageBounds preserves unclipped zoomed-in and panned bounds so SliceViewer annotations never drift', () => {
  const viewportWidth = 800;
  const viewportHeight = 600;
  const imageSize = { width: 256, height: 256 };

  // Simulate 3x zoom-in where the slice corners extend well outside the 800x600 viewport
  const zoomedInCorners = [
    { x: -350, y: -450, frameCurrent: true },
    { x: 1150, y: -450, frameCurrent: true },
    { x: 1150, y: 1050, frameCurrent: true },
    { x: -350, y: 1050, frameCurrent: true },
  ];
  const bounds = buildProjectedImageBounds({
    projectedCorners: zoomedInCorners,
    viewportWidth,
    viewportHeight,
  });
  assert.ok(bounds);
  assert.equal(bounds.x, -350);
  assert.equal(bounds.y, -450);
  assert.equal(bounds.width, 1500);
  assert.equal(bounds.height, 1500);

  // Normalized point (0.7, 0.4) must project to exact zoomed anatomy coordinate: (-350 + 0.7*1500, -450 + 0.4*1500) = (700, 150)
  const projected = normalizedToViewportPoint(
    { x: 0.7, y: 0.4 },
    { viewportSize: { width: viewportWidth, height: viewportHeight }, imageSize, imageBounds: bounds },
  );
  assert.ok(Math.abs(projected.x - 700) < 1e-6);
  assert.ok(Math.abs(projected.y - 150) < 1e-6);

  // Clicking at that screen position while zoomed in must round-trip back to exact (0.7, 0.4)
  const roundTripped = viewportToNormalizedPoint({
    point: projected,
    viewportSize: { width: viewportWidth, height: viewportHeight },
    imageSize,
    imageBounds: bounds,
  });
  assert.ok(Math.abs(roundTripped.x - 0.7) < 1e-6);
  assert.ok(Math.abs(roundTripped.y - 0.4) < 1e-6);

  // Zoomed out + panned off-center
  const zoomedOutPanned = [
    { x: 420, y: 120, frameCurrent: true },
    { x: 676, y: 120, frameCurrent: true },
    { x: 676, y: 376, frameCurrent: true },
    { x: 420, y: 376, frameCurrent: true },
  ];
  const outBounds = buildProjectedImageBounds({
    projectedCorners: zoomedOutPanned,
    viewportWidth,
    viewportHeight,
  });
  assert.deepEqual(outBounds, { x: 420, y: 120, width: 256, height: 256 });
});

test('computeThreePointAngle accurately measures 0, 45, 90, and 180 deg angles', () => {
  const right = computeThreePointAngle({ x: 10, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 10 });
  assert.equal(right.valid, true);
  assert.ok(Math.abs(right.degrees - 90) < 1e-6);
  assert.equal(right.label, '90.0°');

  const acute = computeThreePointAngle({ x: 10, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 10 });
  assert.ok(Math.abs(acute.degrees - 45) < 1e-6);

  const straight = computeThreePointAngle({ x: -10, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 });
  assert.ok(Math.abs(straight.degrees - 180) < 1e-6);

  const degenerate = computeThreePointAngle({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 });
  assert.equal(degenerate.valid, false);
});

test('computePerioBoneLoss computes percentage along CEJ-Apex axis and AAP/EFP 2017 stages', () => {
  // Root length = 100px vertical from (50, 100) to (50, 200)
  const stage1 = computePerioBoneLoss({ x: 50, y: 100 }, { x: 54, y: 110 }, { x: 50, y: 200 }, 0.15);
  assert.equal(stage1.valid, true);
  assert.ok(Math.abs(stage1.percentage - 10) < 1e-6);
  assert.equal(stage1.stage, 'Stage I');
  assert.ok(Math.abs(stage1.lossMm - 1.5) < 1e-6);
  assert.equal(stage1.label, '10.0% • Stage I (1.5 mm)');

  const stage2 = computePerioBoneLoss({ x: 50, y: 100 }, { x: 50, y: 125 }, { x: 50, y: 200 }, null);
  assert.ok(Math.abs(stage2.percentage - 25) < 1e-6);
  assert.equal(stage2.stage, 'Stage II');
  assert.equal(stage2.label, '25.0% • Stage II');

  const stage3 = computePerioBoneLoss({ x: 50, y: 100 }, { x: 50, y: 155 }, { x: 50, y: 200 }, 0.1);
  assert.ok(Math.abs(stage3.percentage - 55) < 1e-6);
  assert.equal(stage3.stage, 'Stage III/IV');
  assert.equal(stage3.severity, 'severe');
});
