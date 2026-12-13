import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CLINICAL_2D_PRESETS,
  CLINICAL_2D_PRESET_LIST,
  applyTiledClahe,
  applyUnsharpMask,
  enhanceRadiographPixels,
  isIdentityEnhancement,
  resolveEnhancementConfig,
} from './radiographEnhancement.mjs';

function makeRgbaFromLuma(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const v = Math.max(0, Math.min(255, Math.round(fn(x, y))));
      const p = (y * width + x) * 4;
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  return data;
}

test('normal preset is a strict identity transform and all 4 clinical presets are valid', () => {
  assert.deepEqual(
    CLINICAL_2D_PRESET_LIST.map((p) => p.id),
    ['normal', 'caries', 'endo', 'perio'],
  );
  assert.equal(isIdentityEnhancement({ presetId: 'normal' }), true);
  for (const id of ['caries', 'endo', 'perio']) {
    const cfg = resolveEnhancementConfig({ presetId: id });
    assert.equal(isIdentityEnhancement(cfg), false);
    assert.ok(cfg.claheStrength > 0 && cfg.claheStrength <= 1);
    assert.ok(cfg.sharpenAmount > 0 && cfg.sharpenAmount <= 1.5);
  }

  const src = makeRgbaFromLuma(32, 32, (x, y) => (x * 4 + y * 3) % 255);
  const out = enhanceRadiographPixels(src, 32, 32, CLINICAL_2D_PRESETS.normal);
  assert.deepEqual(out, src);
});

test('CLAHE boosts local contrast on low-contrast radiographs without seams or NaN/overflow', () => {
  const w = 64;
  const h = 64;
  // Low-contrast phantom: values compressed into [100..136] (span 36)
  const luma = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const base = 100 + ((x + y) / (w + h)) * 24;
      const structure = ((x % 16) >= 6 && (x % 16) <= 10) ? 12 : 0;
      luma[y * w + x] = Math.round(base + structure);
    }
  }
  const origSpan = 36;

  const eq = applyTiledClahe(luma, w, h, { tilesX: 4, tilesY: 4, clipLimit: 3.0, strength: 0.75 });
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < eq.length; i += 1) {
    assert.ok(Number.isFinite(eq[i]) && eq[i] >= 0 && eq[i] <= 255);
    if (eq[i] < minVal) minVal = eq[i];
    if (eq[i] > maxVal) maxVal = eq[i];
  }
  const eqSpan = maxVal - minVal;
  assert.ok(eqSpan > origSpan * 1.4, `expected CLAHE span > ${(origSpan * 1.4).toFixed(1)}, got ${eqSpan.toFixed(1)}`);

  // Verify smooth transition across tile boundary (x = 15 -> 16) — no sharp seam jump
  const midRow = 32 * w;
  const seamJump = Math.abs(eq[midRow + 16] - eq[midRow + 15]);
  assert.ok(seamJump < 16, `tile boundary jump (${seamJump.toFixed(2)}) must be smooth`);
});

test('Unsharp mask increases step-edge contrast while keeping flat regions noise-free', () => {
  const w = 32;
  const h = 16;
  const luma = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      // Sharp vertical enamel/dentin edge at x = 16, flat air/bone away from edge
      luma[y * w + x] = x < 16 ? 80 : 160;
    }
  }

  const sharp = applyUnsharpMask(luma, w, h, { amount: 0.9, threshold: 4 });
  const row = 8 * w;
  const origEdge = luma[row + 16] - luma[row + 15];
  const sharpEdge = sharp[row + 16] - sharp[row + 15];
  assert.ok(sharpEdge > origEdge, `sharpened edge (${sharpEdge}) must exceed original (${origEdge})`);

  // Flat regions far from the edge remain untouched
  assert.equal(sharp[row + 2], 80);
  assert.equal(sharp[row + 28], 160);
});
