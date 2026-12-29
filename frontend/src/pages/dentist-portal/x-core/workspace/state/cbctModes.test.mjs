import test from 'node:test';
import assert from 'node:assert/strict';
import { openMatters } from './guidance.mjs';
import { workspaceReducer } from './workspaceState.mjs';

test('accepting an automatic arch requires the axial overlay to be in view', () => {
  const state = { volume: { flat: false }, objects: [], proposal: [[0, 1, 2]], layout: 'implant' };
  const actions = (patch, options) => openMatters({ ...state, ...patch }, options)[0].actions;
  assert.deepEqual(actions({}), ['acceptArch']);
  assert.deepEqual(actions({ layout: 'arch', maximized: 'axial' }), ['acceptArch']);
  assert.deepEqual(actions({ layout: 'volume' }), ['reviewArch']);
  assert.deepEqual(actions({ maximized: 'pano' }), ['reviewArch']);
  assert.deepEqual(actions({}, { comparing: true }), ['reviewArch']);
  assert.deepEqual(actions({}, { bare: true }), []);
});

test('automatic TMJ detection distinguishes an empty result from a worker error and clears on retry', () => {
  const begin = (state, id) => workspaceReducer(state, { type: 'jointSeek', id });
  const finish = (state, id, failed) => workspaceReducer(state, { type: 'jointsFound', id, joints: [], failed });
  const empty = finish(begin({}, 1), 1, false);
  assert.equal(empty.jointSearchIssue, 'nothing');
  const retry = begin(empty, 2);
  assert.equal(retry.jointSearchIssue, null);
  assert.equal(finish(retry, 1, false), retry);
  assert.equal(finish(retry, 2, true).jointSearchIssue, 'failed');
  const manual = workspaceReducer(empty, { type: 'jointSeek', id: 3, point: [1, 1, 1] });
  assert.equal(finish(manual, 3, false).jointSearchIssue, null);
});
