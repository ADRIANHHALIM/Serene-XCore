import test from 'node:test';
import assert from 'node:assert/strict';
import { insideImage } from './mprPlanning.mjs';

test('rejects background, invalid transforms and nonfinite coordinates', () => {
  const image = { worldToIndex: p => p, getExtent: () => [1, 3, -3, 2, 10, 50] };
  assert.ok(insideImage(image, [1, -2, 30]));
  assert.equal(insideImage(image, [0, -2, 30]), false);
  assert.equal(insideImage(image, [1, NaN, 30]), false);
  assert.equal(insideImage(null, [1, -2, 30]), false);
});
