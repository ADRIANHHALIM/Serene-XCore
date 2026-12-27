import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceState, workspaceReducer } from './workspaceState.mjs';

const other = { id: 'other', kind: 'text', label: 'Original', collaboration: { createdById: 1 } };
const mine = { id: 'mine', kind: 'text', label: 'Note', collaboration: { createdById: '2' } };
const implant = { id: 'implant', kind: 'implant', label: 'Implant', collaboration: { createdById: 1 } };
const fixture = peerEditorId => ({
  ...createWorkspaceState({ volume: { flat: true, dimensions: [10, 10, 1] }, presets: {}, peerEditorId }),
  objects: [other, mine, implant],
});

test('shared editors can clear their own annotations while other authors’ annotations are preserved', () => {
  const state = fixture(2);
  for (const action of [
    { type: 'update', id: other.id, patch: { label: 'Changed' } },
    { type: 'delete', id: other.id },
    { type: 'dragStart', id: other.id },
  ]) {
    assert.equal(workspaceReducer(state, action), state);
  }
  const cleared = workspaceReducer(state, { type: 'clear', ids: [other.id, mine.id] });
  assert.deepEqual(cleared.objects, [other, implant]);
  assert.equal(workspaceReducer(state, { type: 'update', id: mine.id, patch: { label: 'Changed' } }).objects[1].label, 'Changed');
  assert.equal(workspaceReducer(state, { type: 'update', id: implant.id, patch: { label: 'Changed' } }).objects[2].label, 'Changed');
});

test('the study owner can update annotations created by a collaborator', () => {
  const state = fixture(null);
  assert.equal(workspaceReducer(state, { type: 'update', id: other.id, patch: { label: 'Changed' } }).objects[0].label, 'Changed');
});
