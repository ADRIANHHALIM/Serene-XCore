import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createImplantHistory,
  pushImplantSnapshot,
  undoImplantHistory,
  redoImplantHistory,
  canUndoImplant,
  canRedoImplant,
} from './implantHistory.mjs';
import { normalizeImplant } from './implantMprMath.mjs';

test('scoped implant undo/redo restores exact world coordinates without drift', () => {
  const imp1 = normalizeImplant({ id: 'i1', position: [-13.653412, -43.253418, -13.986321], diameter: 4.1, length: 10 });
  const imp2 = normalizeImplant({ id: 'i1', position: [-12.153412, -43.253418, -13.986321], diameter: 4.1, length: 10 });

  let hist = createImplantHistory('study_1__series_1');
  assert.equal(canUndoImplant(hist), false);

  hist = pushImplantSnapshot(hist, [imp1]);
  assert.equal(canUndoImplant(hist), true);

  const undone = undoImplantHistory(hist, [imp2]);
  assert.equal(undone.changed, true);
  assert.deepEqual(undone.placements[0].position, imp1.position);
  assert.equal(canRedoImplant(undone.history), true);

  const redone = redoImplantHistory(undone.history, undone.placements);
  assert.equal(redone.changed, true);
  assert.deepEqual(redone.placements[0].position, imp2.position);
});
