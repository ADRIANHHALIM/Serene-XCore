import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MIN_ROI_SPAN,
  ROI_PRESETS,
  computeDefaultSinusAirThreshold,
  computeRoiAroundImplant,
  computeSinusAirVolumeInRoi,
  roiToQueryParams,
  roiToWorldBounds,
  sanitizeNormalizedRoi,
} from './roiAnalysisMath.mjs';

const RSGM_P0193_STATS = {
  is_true_hu: false,
  scalar_min: 0,
  scalar_max: 2475,
  p10: 0,
  p50: 155,
  p85: 551,
  p95: 896,
  p99: 1559,
  suggested_bone_threshold: 551,
  suggested_enamel_threshold: 1559,
  norm_low: 0,
  norm_high: 2475,
};

const TRUE_HU_STATS = {
  is_true_hu: true,
  scalar_min: -1000,
  scalar_max: 3000,
  p10: -990,
  p50: -100,
  p85: 420,
  p95: 1050,
  p99: 1750,
  suggested_bone_threshold: 400,
  suggested_enamel_threshold: 1600,
  norm_low: -1000,
  norm_high: 3000,
};

test('sanitizeNormalizedRoi clamps invalid/inverted inputs and enforces minimum span', () => {
  const clean = sanitizeNormalizedRoi({
    xMin: 0.9,
    xMax: 0.2,
    yMin: -0.5,
    yMax: 1.5,
    zMin: 0.5,
    zMax: 0.51,
  });
  assert.ok(clean.xMax - clean.xMin >= MIN_ROI_SPAN);
  assert.deepEqual([clean.yMin, clean.yMax], [0, 1]);
  assert.ok(clean.zMax - clean.zMin >= MIN_ROI_SPAN);

  const nanSafe = sanitizeNormalizedRoi({ xMin: NaN, xMax: undefined });
  assert.equal(nanSafe.xMin, 0);
  assert.equal(nanSafe.xMax, 1);

  const q = roiToQueryParams(ROI_PRESETS.right_sinus.roi);
  assert.equal(q.roi_x_min, '0.1200');
  assert.equal(q.roi_x_max, '0.4800');
});

test('roiToWorldBounds computes exact physical mm dimensions and volume mL', () => {
  const wb = roiToWorldBounds(
    { xMin: 0.25, xMax: 0.75, yMin: 0.0, yMax: 0.5, zMin: 0.5, zMax: 1.0 },
    [101, 101, 101],
    [1.0, 1.0, 1.0],
    [0, 0, 0],
  );
  assert.deepEqual(wb.dimensionsMm, [50, 50, 50]);
  assert.equal(wb.volumeMl, 125);
  assert.deepEqual(wb.center, [50, 25, 75]);
});

test('computeRoiAroundImplant tightly wraps implant body +/- marginMm inside volume', () => {
  const implant = {
    position: [50, 50, 50],
    diameter: 4.0, // radius 2mm
    length: 10.0,  // half-len 5mm -> z: 45..55
    pitchDeg: 0,
    rollDeg: 0,
  };
  const roi = computeRoiAroundImplant(implant, [101, 101, 101], [1.0, 1.0, 1.0], [0, 0, 0], 8);
  // x: 50 +/- (2+8) = 40..60 -> 0.4..0.6
  // z: 50 +/- (5+8) = 37..63 -> 0.37..0.63
  assert.ok(Math.abs(roi.xMin - 0.4) < 1e-3);
  assert.ok(Math.abs(roi.xMax - 0.6) < 1e-3);
  assert.ok(Math.abs(roi.zMin - 0.37) < 1e-3);
  assert.ok(Math.abs(roi.zMax - 0.63) < 1e-3);
});

test('computeDefaultSinusAirThreshold calibrates True-HU CT (-640 HU) and pseudo-HU CBCT (RSGM_P0193)', () => {
  const ct = computeDefaultSinusAirThreshold(TRUE_HU_STATS);
  assert.equal(ct.calibrationMode, 'true_hu');
  assert.equal(ct.unitLabel, 'HU');
  assert.equal(ct.thresholdNative, -640);
  assert.ok(Math.abs(ct.thresholdNorm - 0.09) < 1e-3);

  const cbct = computeDefaultSinusAirThreshold(RSGM_P0193_STATS);
  assert.equal(cbct.calibrationMode, 'cbct_relative');
  assert.equal(cbct.unitLabel, 'CBCT');
  assert.ok(cbct.thresholdNative > 10 && cbct.thresholdNative < RSGM_P0193_STATS.suggested_bone_threshold);
  assert.ok(cbct.thresholdNorm > cbct.minNorm && cbct.thresholdNorm < cbct.maxNorm);
});

test('computeSinusAirVolumeInRoi measures only air voxels inside ROI and excludes exterior 0.0 padding', () => {
  const dims = [10, 10, 10]; // 1000 voxels at 1mm -> 1.0 mL total
  const values = new Float32Array(1000).fill(0.5); // bone/soft tissue
  // Fill upper-right octant (x=0..4, y=0..4, z=5..9 = 125 voxels) with sinus air = 0.03
  for (let z = 5; z < 10; z += 1) {
    for (let y = 0; y < 5; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        values[x + 10 * (y + 10 * z)] = 0.03;
      }
    }
  }
  // Fill lower corner with exact 0.0 FOV padding
  values[0] = 0.0;

  const rightRoi = { xMin: 0, xMax: 0.5, yMin: 0, yMax: 0.5, zMin: 0.5, zMax: 1.0 };
  const res = computeSinusAirVolumeInRoi({
    values,
    dims,
    spacing: [1, 1, 1],
    roi: rightRoi,
    airThresholdNorm: 0.08,
    minAirFloorNorm: 0.001,
  });
  assert.equal(res.airVoxels, 125);
  assert.equal(res.airVolumeMl, 0.13); // 125/1000 rounded to 2 decimals
  assert.equal(res.airFractionPct, 100);
});
