import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_IMAGE_ORIENTATION,
  buildCounterOrientationSvgTransform,
  buildOrientationCssTransform,
  computeLoupeSourceRect,
  displayToImageNormalized,
  getOrientedDimensions,
  imageToDisplayNormalized,
  isIdentityOrientation,
  rotateOrientationCCW,
  rotateOrientationCW,
  toggleOrientationFlipH,
  toggleOrientationFlipV,
} from './imageOrientation.mjs';

test('imageToDisplayNormalized and displayToImageNormalized round-trip < 1e-9 across all 16 orientations', () => {
  const rotations = [0, 90, 180, 270];
  const samplePoints = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: 1, y: 1 },
    { x: 0.5, y: 0.5 },
    { x: 0.23, y: 0.71 },
    { x: 0.84, y: 0.19 },
  ];

  let count = 0;
  for (const rotation of rotations) {
    for (const flipH of [false, true]) {
      for (const flipV of [false, true]) {
        const orientation = { rotation, flipH, flipV };
        count += 1;
        for (const pt of samplePoints) {
          const disp = imageToDisplayNormalized(pt, orientation);
          assert.ok(disp.x >= -1e-9 && disp.x <= 1 + 1e-9);
          assert.ok(disp.y >= -1e-9 && disp.y <= 1 + 1e-9);
          const back = displayToImageNormalized(disp, orientation);
          assert.ok(Math.abs(back.x - pt.x) < 1e-9, `x mismatch for ${JSON.stringify(orientation)}`);
          assert.ok(Math.abs(back.y - pt.y) < 1e-9, `y mismatch for ${JSON.stringify(orientation)}`);
        }
      }
    }
  }
  assert.equal(count, 16);
});

test('orientation helpers rotate, flip, swap dimensions, and build transforms cleanly', () => {
  assert.equal(isIdentityOrientation(DEFAULT_IMAGE_ORIENTATION), true);
  const cw = rotateOrientationCW(DEFAULT_IMAGE_ORIENTATION);
  assert.equal(cw.rotation, 90);
  assert.deepEqual(getOrientedDimensions(1200, 800, cw), { width: 800, height: 1200 });
  assert.equal(rotateOrientationCCW(cw).rotation, 0);

  const flipped = toggleOrientationFlipV(toggleOrientationFlipH(cw));
  assert.equal(flipped.flipH, true);
  assert.equal(flipped.flipV, true);
  assert.equal(buildOrientationCssTransform(flipped), 'rotate(90deg) scale(-1, -1)');
  assert.ok(buildCounterOrientationSvgTransform(flipped, 100, 50).includes('rotate(-90)'));
});

test('computeLoupeSourceRect returns centered full-res patch and rejects out-of-bounds cursors', () => {
  assert.equal(
    computeLoupeSourceRect({ cursorNorm: { x: -0.05, y: 0.5 }, imageWidth: 1000, imageHeight: 500 }),
    null,
  );
  const rect = computeLoupeSourceRect({
    cursorNorm: { x: 0.5, y: 0.25 },
    imageWidth: 1000,
    imageHeight: 800,
    zoom: 1,
    loupeDiameterPx: 180,
    magnification: 3,
  });
  assert.ok(rect);
  assert.equal(rect.centerX, 500);
  assert.equal(rect.centerY, 200);
  assert.ok(Math.abs(rect.sw - 60) < 1e-9);
  assert.ok(Math.abs(rect.sx - 470) < 1e-9);
  assert.ok(Math.abs(rect.sy - 170) < 1e-9);
});
