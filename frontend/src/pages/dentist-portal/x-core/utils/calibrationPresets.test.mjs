import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CALIBRATION_REFERENCE_PRESETS,
  computeCalibratedPixelSpacing,
  extractSeriesManualCalibration,
} from './calibrationPresets.mjs';

test('CALIBRATION_REFERENCE_PRESETS exposes clinical dental presets and custom option', () => {
  const ids = CALIBRATION_REFERENCE_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, ['ball_5mm', 'implant_10mm', 'implant_11_5mm', 'implant_13mm', 'custom']);
  assert.equal(CALIBRATION_REFERENCE_PRESETS[0].lengthMm, 5.0);
  assert.equal(CALIBRATION_REFERENCE_PRESETS[2].lengthMm, 11.5);
});

test('computeCalibratedPixelSpacing computes accurate mm/px and rejects out-of-range inputs', () => {
  const ok = computeCalibratedPixelSpacing({
    start: { x: 100, y: 100 },
    end: { x: 200, y: 100 },
    referenceLengthMm: 10,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.mmPerPixel, 0.1);
  assert.equal(ok.pixelLength, 100);

  const tooShort = computeCalibratedPixelSpacing({
    start: { x: 10, y: 10 },
    end: { x: 11, y: 10 },
    referenceLengthMm: 10,
  });
  assert.equal(tooShort.valid, false);

  const outOfRange = computeCalibratedPixelSpacing({
    start: { x: 0, y: 0 },
    end: { x: 10, y: 0 },
    referenceLengthMm: 100,
  });
  assert.equal(outOfRange.valid, false);
});

test('extractSeriesManualCalibration hydrates from metadata or study.metadata cleanly', () => {
  const fromMeta = extractSeriesManualCalibration(null, 's1', {
    manual_calibration: { mm_per_pixel: 0.125, reference_label: '5 mm Ball', reference_length_mm: 5 },
  });
  assert.deepEqual(fromMeta, {
    mmPerPixel: 0.125,
    referenceLabel: '5 mm Ball',
    referenceLengthMm: 5,
  });

  const fromStudy = extractSeriesManualCalibration(
    { metadata: { manual_calibrations: { static_2d_1: { mm_per_pixel: 0.08, reference_label: '10 mm Implant' } } } },
    'static_2d_1',
    null,
  );
  assert.equal(fromStudy.mmPerPixel, 0.08);
  assert.equal(fromStudy.referenceLabel, '10 mm Implant');

  assert.equal(extractSeriesManualCalibration(null, 's1', { manual_calibration: { mm_per_pixel: 50 } }), null);
});
