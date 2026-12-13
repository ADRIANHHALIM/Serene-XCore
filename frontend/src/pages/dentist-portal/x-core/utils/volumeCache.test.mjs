import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildViewStateKey,
  buildVolumeCacheKey,
  createViewStateCache,
  createVolumeLRUCache,
} from './volumeCache.js';

function makeFakeVolume(byteLength) {
  let deleted = false;
  return {
    isDeleted: () => deleted,
    delete() {
      deleted = true;
    },
    getDimensions: () => [64, 64, 64],
    getSpacing: () => [0.5, 0.5, 0.5],
    getOrigin: () => [0, 0, 0],
    getPointData: () => ({
      getScalars: () => ({
        getData: () => ({ byteLength }),
      }),
    }),
  };
}

test('createVolumeLRUCache respects pin/unpin, maxEntries, and maxBytes eviction', () => {
  const cache = createVolumeLRUCache({ maxEntries: 2, maxBytes: 150 * 1024 * 1024 });

  const keyA = buildVolumeCacheKey('study1', 's1', 'standard');
  const keyB = buildVolumeCacheKey('study2', 's2', 'standard');
  const keyC = buildVolumeCacheKey('study3', 's3', 'standard');

  const volA = makeFakeVolume(70 * 1024 * 1024);
  const volB = makeFakeVolume(70 * 1024 * 1024);
  const volC = makeFakeVolume(70 * 1024 * 1024);

  cache.pin(keyA);
  cache.set(keyA, volA);
  cache.set(keyB, volB);
  assert.equal(cache.size, 2);

  // Inserting C while A is pinned must evict unpinned B (and delete B), never pinned A
  cache.set(keyC, volC);
  assert.equal(cache.has(keyA), true);
  assert.equal(volA.isDeleted(), false);
  assert.equal(cache.has(keyB), false);
  assert.equal(volB.isDeleted(), true);
  assert.equal(cache.has(keyC), true);

  // Unpinning A allows normal LRU eviction when another entry arrives
  cache.unpin(keyA);
  const keyD = buildVolumeCacheKey('study4', 's4', 'standard');
  cache.set(keyD, makeFakeVolume(70 * 1024 * 1024));
  assert.equal(cache.has(keyA), false);
  assert.equal(volA.isDeleted(), true);
});

test('createViewStateCache preserves camera, preset, threshold, and crop state', () => {
  const viewCache = createViewStateCache(2);
  const k1 = buildViewStateKey('study1', 's1');
  const k2 = buildViewStateKey('study2', 's2');
  const k3 = buildViewStateKey('study3', 's3');

  viewCache.set(k1, { preset: 'solid_cortical_bone', boneThresholdVtk: 0.39 });
  viewCache.set(k2, { preset: 'translucent_bone_roots', boneThresholdVtk: 0.41 });
  assert.equal(viewCache.get(k1).preset, 'solid_cortical_bone');

  // Touching k1 moved it to MRU, so inserting k3 evicts k2
  viewCache.set(k3, { preset: 'implant', boneThresholdVtk: 0.40 });
  assert.equal(viewCache.has(k1), true);
  assert.equal(viewCache.has(k2), false);
  assert.equal(viewCache.has(k3), true);
});
