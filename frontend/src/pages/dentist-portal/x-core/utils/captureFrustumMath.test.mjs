import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CAPTURE_PHYSICAL_PRESETS,
  applyAspectRatioToRect,
  capturePixelToWorldXyz,
  clampSelectionRect,
  computeMprCaptureProvenance,
  computeOrthoSubFrustumCamera,
  computePresetSelectionRect,
  moveSelectionRect,
  resizeSelectionRectByCorner,
  worldXyzToCapturePixel,
} from './captureFrustumMath.mjs';
import { displayToImageNormalized, imageToDisplayNormalized } from './imageOrientation.mjs';

test('computeOrthoSubFrustumCamera converts perspective to crisp 1440px sub-frustum with exact mm/px', () => {
  const cameraState = {
    position: [0, -200, 0],
    focalPoint: [0, 0, 0],
    viewUp: [0, 0, 1],
    parallelProjection: false,
    viewAngle: 30,
  };
  const viewport = { width: 1200, height: 800 };
  // Small 10% selection in the upper-right quadrant
  const selection = { x: 700, y: 120, width: 120, height: 90 };

  const res = computeOrthoSubFrustumCamera(cameraState, selection, viewport, 1440);
  assert.equal(res.camera.parallelProjection, true);
  assert.equal(res.outputWidth, 1440);
  assert.equal(res.outputHeight, 1080);
  assert.ok(res.pixelSpacingMm > 0.001 && res.pixelSpacingMm < 0.2);
  assert.ok(Math.abs((2 * res.camera.parallelScale) / res.outputHeight - res.pixelSpacingMm) < 1e-12);
  assert.ok(res.physicalWidthMm > res.physicalHeightMm);
  // Selection was to the right & above center -> focalPoint X > 0, Z > 0
  assert.ok(res.camera.focalPoint[0] > 0);
  assert.ok(res.camera.focalPoint[2] > 0);
});

test('capturePixelToWorldXyz and worldXyzToCapturePixel round-trip < 1e-6 mm on oblique camera + rotated view', () => {
  const obliqueCam = {
    position: [120, -160, 85],
    focalPoint: [12, -5, 22],
    viewUp: [0.15, 0.2, 0.968],
    parallelProjection: true,
    parallelScale: 48,
  };
  const res = computeOrthoSubFrustumCamera(
    obliqueCam,
    { x: 200, y: 150, width: 320, height: 240 },
    { width: 1000, height: 750 },
    1200,
  );

  const samplePixels = [
    [0, 0],
    [res.outputWidth / 2, res.outputHeight / 2],
    [res.outputWidth * 0.27, res.outputHeight * 0.81],
    [res.outputWidth - 1, res.outputHeight - 1],
  ];
  for (const [u, v] of samplePixels) {
    const xyz = capturePixelToWorldXyz(u, v, res.outputWidth, res.outputHeight, res.provenance);
    assert.ok(Array.isArray(xyz) && xyz.length === 3);
    const back = worldXyzToCapturePixel(xyz, res.outputWidth, res.outputHeight, res.provenance);
    assert.ok(Math.abs(back.u - u) < 1e-6, `u mismatch: ${back.u} vs ${u}`);
    assert.ok(Math.abs(back.v - v) < 1e-6, `v mismatch: ${back.v} vs ${v}`);
  }

  // Verify orientation round-trip -> capturePixelToWorldXyz remains exact under 90° CW + FlipH
  const orientation = { rotation: 90, flipH: true, flipV: false };
  const origNorm = { x: 0.35, y: 0.62 };
  const dispNorm = imageToDisplayNormalized(origNorm, orientation);
  const unoriented = displayToImageNormalized(dispNorm, orientation);
  const xyzDirect = capturePixelToWorldXyz(
    origNorm.x * res.outputWidth,
    origNorm.y * res.outputHeight,
    res.outputWidth,
    res.outputHeight,
    res.provenance,
  );
  const xyzViaOrientation = capturePixelToWorldXyz(
    unoriented.x * res.outputWidth,
    unoriented.y * res.outputHeight,
    res.outputWidth,
    res.outputHeight,
    res.provenance,
  );
  for (let i = 0; i < 3; i += 1) {
    assert.ok(Math.abs(xyzDirect[i] - xyzViaOrientation[i]) < 1e-6);
  }
});

test('computeMprCaptureProvenance computes exact physical spacing and XYZ on axial, coronal, sagittal', () => {
  for (const axis of ['axial', 'coronal', 'sagittal']) {
    const prov = computeMprCaptureProvenance({
      axis,
      sliceIndex: 120,
      cropRectImg: { x: 40, y: 50, width: 100, height: 80 },
      dims: [256, 256, 256],
      spacing: [0.25, 0.25, 0.25],
      origin: [0, 0, 0],
      cropWidthPx: 100,
      cropHeightPx: 80,
    });
    assert.equal(prov.capture_mode, 'mpr_native');
    assert.equal(prov.slice_axis, axis);
    assert.ok(Math.abs(prov.pixel_spacing_mm - 0.25) < 1e-9);
    assert.ok(Math.abs(prov.physical_width_mm - 25.0) < 1e-9);
    assert.ok(Math.abs(prov.physical_height_mm - 20.0) < 1e-9);
    const center = capturePixelToWorldXyz(50, 40, 100, 80, prov);
    assert.deepEqual(center, prov.focal_point_mm);
  }
});

test('physical sensor presets compute exact mm dimensions, move-by-drag, and corner resize bounds', () => {
  assert.deepEqual(
    CAPTURE_PHYSICAL_PRESETS.map((p) => p.id),
    ['bitewing', 'periapical', 'anterior_pa', 'single_tooth', 'free'],
  );

  const viewport = { width: 1200, height: 800 };
  const mmPerPx = 0.1;
  for (const preset of CAPTURE_PHYSICAL_PRESETS.filter((p) => p.widthMm)) {
    const rect = computePresetSelectionRect(preset.id, viewport, mmPerPx);
    assert.ok(rect);
    const actualWidthMm = rect.width * mmPerPx;
    const actualHeightMm = rect.height * mmPerPx;
    assert.ok(Math.abs(actualWidthMm - preset.widthMm) < 0.1);
    assert.ok(Math.abs(actualHeightMm - preset.heightMm) < 0.1);
    assert.ok(Math.abs((rect.width / rect.height) - preset.ratio) < 1e-6);

    // Extreme zoom where preset exceeds viewport -> shrinks safely while preserving ratio
    const zoomedRect = computePresetSelectionRect(preset.id, viewport, 0.01);
    assert.ok(zoomedRect.width <= viewport.width * 0.88 + 1e-6);
    assert.ok(zoomedRect.height <= viewport.height * 0.88 + 1e-6);
    assert.ok(Math.abs((zoomedRect.width / zoomedRect.height) - preset.ratio) < 1e-6);
  }

  const moved = moveSelectionRect({ x: 100, y: 100, width: 200, height: 150 }, 5000, -5000, 1200, 800);
  assert.equal(moved.x, 1000);
  assert.equal(moved.y, 0);

  const resized = resizeSelectionRectByCorner(
    { x: 100, y: 100, width: 200, height: 150 },
    'se',
    { x: 500, y: 380 },
    41 / 31,
    1200,
    800,
  );
  assert.ok(Math.abs((resized.width / resized.height) - (41 / 31)) < 1e-6);

  const clamped = clampSelectionRect({ x: -20, y: 790, width: 10, height: 50 }, 800, 800, 24);
  assert.ok(clamped.x >= 0 && clamped.y >= 0);
  assert.ok(clamped.width >= 24 && clamped.height >= 24);
  assert.ok(clamped.x + clamped.width <= 800 && clamped.y + clamped.height <= 800);

  const bw = applyAspectRatioToRect({ x: 100, y: 100 }, { x: 300, y: 200 }, 4 / 3, 800, 600);
  assert.ok(Math.abs((bw.width / bw.height) - (4 / 3)) < 1e-6);
});
