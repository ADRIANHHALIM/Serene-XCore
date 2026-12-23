import assert from 'node:assert/strict';
import test from 'node:test';
import { clearClinicalClientCache, isClinicalStorageKey } from './clearClinicalCache.mjs';

function makeMemoryStorage(initial) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key(index) { return Array.from(map.keys())[index] ?? null; },
    getItem(k) { return map.get(k) ?? null; },
    removeItem(k) { map.delete(k); },
    keys() { return Array.from(map.keys()).sort(); },
  };
}

test('clearClinicalClientCache removes patient/study keys and preserves UI prefs', () => {
  const storage = makeMemoryStorage({
    'xcore.annotationDraft.12.s1.slice.': '{"a":1}',
    'xcore.annotations.12.s1.slice.': '{"a":1}',
    'xcore.workspace.look.12.k1': '{"zoom":2}',
    'xcore.plan2d.img1': '{"implants":[]}',
    'xcore.localPlan.12': '[]',
    'xcore.workspace.prefs': '{"railNames":true}',
    'theme': 'dark',
  });
  let memoryCleared = false;
  let volumeCleared = false;

  const removed = clearClinicalClientCache({
    storage,
    volumeCache: { clear() { volumeCleared = true; } },
    onClearMemory() { memoryCleared = true; },
  });

  assert.equal(removed, 5);
  assert.equal(memoryCleared, true);
  assert.equal(volumeCleared, true);
  assert.deepEqual(storage.keys(), ['theme', 'xcore.workspace.prefs']);
  assert.equal(isClinicalStorageKey('xcore.workspace.prefs'), false);
  assert.equal(isClinicalStorageKey('xcore.annotationDraft.foo'), true);
});
