import assert from 'node:assert/strict';
import test from 'node:test';
import { availableOptions, optionFor } from './commandOptions.mjs';
import { TOOL_GROUPS, commandForEvent } from './toolRegistry.mjs';
import { kindDrawn, measure, toRecord, variantByKey } from './state/measurements.mjs';
import { createSourceVolume } from './volume/sourceVolume.mjs';
import { formatMeasurement } from './strings.id.mjs';

test('all rail labels and key sequences select their actual variants', () => {
  for (const id of TOOL_GROUPS.flatMap(({ families }) => families.flat())) {
    const { name, hint, keys, command } = optionFor(id);
    assert.ok(name && hint && keys, id);
    let state = { tool: 'select', variants: {} };
    for (const key of keys.split(' ')) {
      const { id: tool } = commandForEvent({ key }, { flat: command.only === 'picture' });
      state = { tool, variants: { [tool]: variantByKey(state, tool) } };
    }
    assert.equal(kindDrawn(state), id);
  }
});

test('variants inherit modality and permissions in search and help', () => {
  const ids = (context) => availableOptions(context).map(({ id }) => id);
  assert.ok(!ids({ flat: true }).includes('segmentOutline'));
  assert.ok(!ids({ flat: false }).includes('perio'));
  assert.ok(!ids({ canPlan: false }).includes('nerve'));
  assert.ok(!ids({ readOnly: true }).includes('segmentPaint'));
  assert.ok(!ids({ readOnly: true }).includes('regionCapture'));
  assert.equal(optionFor('regionCapture').keys, undefined);
});

test('the voxel probe shows GV even when the histogram suggests HU and preserves the record unit', () => {
  const volume = createSourceVolume({
    dimensions: [2, 2, 2], spacing: [1, 1, 1], origin: [0, 0, 0], valueRange: [-1000, 2000],
    scalarStats: { is_true_hu: true },
  }, new Uint16Array(8));
  const probe = { kind: 'probe', id: 'p', points: [[0, 0, 0]], planeId: 'axial' };
  assert.match(formatMeasurement(measure(probe, volume)), / GV$/);
  const { metadata } = toRecord(probe, volume);
  assert.equal(metadata.unit, 'grey_value');
  assert.equal(metadata.grey_value, -1000);
});

test('Indonesian and legacy English queries match the same tool and variant', () => {
  for (const [id, local, english] of [
    ['distance', 'ukur jarak', 'distance'],
    ['path', 'panjang jalur', 'polyline'],
    ['implant', 'tempatkan implan', 'place implant'],
    ['segmentPaint', 'kuas 3d', '3d paint'],
    ['regionCapture', 'ambil cuplikan', 'capture 2d region'],
    ['report', 'buat laporan', 'create report'],
  ]) {
    const { terms } = optionFor(id);
    assert.ok(terms.includes(local), local);
    assert.ok(terms.includes(english), english);
  }
});
