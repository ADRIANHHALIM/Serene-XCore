import test from 'node:test';
import assert from 'node:assert/strict';
import { canMutatePlanningState } from './planningPermissions.mjs';

test('canMutatePlanningState blocks implant and IAN writes in readOnly or read-only embed mode', () => {
  assert.equal(canMutatePlanningState({ readOnly: false }), true);
  assert.equal(canMutatePlanningState({ readOnly: true }), false);
  assert.equal(canMutatePlanningState({ readOnly: false, embedPermissions: { canAnnotate: false } }), false);
  assert.equal(canMutatePlanningState({ readOnly: false, embedPermissions: { canAnnotate: true } }), true);
});

test('read-only study overrides writable embed permissions', () => {
  assert.equal(canMutatePlanningState({ readOnly: true, embedPermissions: { canAnnotate: true } }), false);
});
