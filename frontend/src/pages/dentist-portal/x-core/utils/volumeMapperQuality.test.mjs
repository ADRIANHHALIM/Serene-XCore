import assert from 'node:assert/strict';
import test from 'node:test';
import vtkBoundingBox from '@kitware/vtk.js/Common/DataModel/BoundingBox.js';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData.js';
import { DEFAULT_VOLUME_PRESET_ID } from '../config/volumePresets.js';
import { createInteractionQualityController } from './annotationPerformance.mjs';
import { resolveMapperQualityParams } from './volumeMapperQuality.mjs';
import { computeAdaptiveSampleDistances } from './volumeScalarStats.mjs';

const image = vtkImageData.newInstance();
image.setDimensions(352, 352, 252);
image.setSpacing(0.398860, 0.398860, 0.398406);
image.setOrigin(-70.125, -70.125, -50);
const highBounds = image.getBounds();
const dense = { step: 0.12, maxSamples: 1900, imageStep: 1.25 };

function resolve({ qualityKey = 'high', presetName = DEFAULT_VOLUME_PRESET_ID,
  bounds = highBounds, safeMode = false, dpr = 2 } = {}) {
  const adaptive = computeAdaptiveSampleDistances(image, qualityKey, presetName, dpr);
  return resolveMapperQualityParams({ adaptive, qualityKey, presetName, safeMode, bounds });
}

test('High bone covers the full 352 × 352 × 252 grid at both DPRs', () => {
  assert.deepEqual(resolve(), dense);
  assert.deepEqual(resolve({ dpr: 1 }), { ...dense, imageStep: 1 });
  const diagonal = vtkBoundingBox.getDiagonalLength(highBounds);
  assert.ok(Math.abs(diagonal - 222.49364532) < 1e-6);
  assert.ok(Math.ceil(diagonal / dense.step) <= dense.maxSamples - 4);
});

test('last covered diagonal is inclusive and larger grids keep endpoint headroom', () => {
  const at = (mm) => resolve({ bounds: [0, mm, 0, 0, 0, 0] });
  assert.deepEqual(at(1896 * 0.12), dense);
  for (const mm of [227.521, 500]) {
    const { step, maxSamples } = at(mm);
    assert.equal(maxSamples, 1400);
    assert.ok(step * 1396 >= mm - 1e-9);
  }
});

test('invalid, degenerate and missing bounds cannot enable dense sampling', () => {
  for (const bounds of [null, [], [0, 0, 0, 0, 0, 0], [0, NaN, 0, 1, 0, 1],
    [0, Infinity, 0, 1, 0, 1], [1, -1, 1, -1, 1, -1]]) {
    assert.equal(resolve({ bounds }).maxSamples, 1400);
  }
});

test('safe mode, light tiers and projections retain adaptive sampling', () => {
  for (const [qualityKey, presetName, safeMode] of [
    ['high', DEFAULT_VOLUME_PRESET_ID, true], ['standard', DEFAULT_VOLUME_PRESET_ID, true],
    ['fast', DEFAULT_VOLUME_PRESET_ID], ['eco', DEFAULT_VOLUME_PRESET_ID],
    ['high', 'mip'], ['high', 'xray'],
  ]) {
    const adaptive = computeAdaptiveSampleDistances(image, qualityKey, presetName, 2);
    assert.deepEqual(resolve({ qualityKey, presetName, safeMode }), {
      step: adaptive.stillSampleDistance, maxSamples: adaptive.stillMaxSamplesPerRay,
      imageStep: adaptive.stillImageSampleDistance,
    });
  }
});

test('Native, Standard and other presets preserve the previous bone step and limits', () => {
  for (const [qualityKey, presetName, maxSamples] of [
    ['native', DEFAULT_VOLUME_PRESET_ID, 2400], ['standard', DEFAULT_VOLUME_PRESET_ID, 1400],
    ['high', 'bone_enamel_contrast', 1400], ['native', 'dental_surface_matte', 1400],
  ]) {
    const result = resolve({ qualityKey, presetName });
    assert.equal(result.maxSamples, maxSamples);
    const previousStep = maxSamples === 2400 ? 0.1593624 : 0.1593794021;
    assert.ok(Math.abs(result.step - previousStep) < 1e-8);
  }
});

test('the production interaction controller returns High bone to HQ after settling', () => {
  let params = resolve();
  let settle;
  const controller = createInteractionQualityController({
    getMapper: () => ({
      setSampleDistance: (step) => { params.step = step; },
      setMaximumSamplesPerRay: (limit) => { params.maxSamples = limit; },
      setImageSampleDistance: (step) => { params.imageStep = step; },
    }),
    applyBaseQuality: () => { params = resolve(); },
    scheduleTimeout: (fn) => { settle = fn; return 1; },
  });
  controller.begin();
  controller.end({ delayMs: 220 });
  assert.notDeepEqual(params, dense);
  settle();
  assert.deepEqual(params, dense);
  assert.equal(controller.isActive(), false);
});
