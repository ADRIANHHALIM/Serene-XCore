import test from 'node:test';
import assert from 'node:assert/strict';
import { createInteractionQualityController, resolveOrbitQuality } from './annotationPerformance.mjs';

const bounds = [-70.32443, 70.07429, -70.32443, 70.07429, -50.199203, 50.199109];

test('High and Native use fixed orbit sampling with endpoint coverage', () => {
  for (const tier of ['high', 'native']) {
    assert.deepEqual(resolveOrbitQuality({ tier, bounds }), {
      sampleDistance: 0.18, imageSampleDistance: 1.95, maxSamplesPerRay: 1400, autoAdjust: false,
    });
    const large = resolveOrbitQuality({ tier, bounds: [0, 300, 0, 400, 0, 0] });
    assert.ok(large.sampleDistance * (large.maxSamplesPerRay - 4) >= 500);
  }
});

test('recovery, other tiers, projections and invalid bounds retain their existing profile', () => {
  for (const options of [{ safeMode: true }, { tier: 'fast' }, { tier: 'eco' }, { tier: 'standard' },
    { preset: 'mip' }, { preset: 'xray' }, { bounds: null }, { bounds: [1, 0, 0, 1, 0, 1] }]) {
    assert.equal(resolveOrbitQuality({ tier: 'high', bounds, ...options }), null);
  }
});

test('controller applies fixed orbit quality and restores HQ on release', () => {
  const state = {};
  const controller = createInteractionQualityController({
    getMapper: () => ({
      setAutoAdjustSampleDistances: v => { state.auto = v; },
      setSampleDistance: v => { state.step = v; },
      setImageSampleDistance: v => { state.image = v; },
      setMaximumSamplesPerRay: v => { state.max = v; },
    }),
    getInteractiveProfile: () => resolveOrbitQuality({ tier: 'high', bounds }),
    applyBaseQuality: () => { state.idle = true; },
  });
  controller.begin();
  assert.deepEqual(state, { auto: false, step: 0.18, image: 1.95, max: 1400 });
  controller.settleNow();
  assert.equal(state.idle, true);
});
