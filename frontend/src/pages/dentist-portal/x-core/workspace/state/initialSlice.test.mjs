import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceState, workspaceReducer } from './workspaceState.mjs';

const metadata = {
  dimensions: [10, 7, 9],
  missingSlices: 3,
  planes: { coronal: { n: { axis: 2, sign: 1 }, depth: 9 } },
};
const open = (options = {}) => createWorkspaceState({
  volume: metadata, presets: {}, initialSliceIndex: 2, ...options,
});

test('a gapped stack opens on an acquired slice without moving the field of view', () => {
  const state = open();
  assert.deepEqual(state.crosshair, [5, 3, 2]);
  assert.deepEqual(state.view.centre, [4.5, 3, 4]);
  assert.equal(state.volume, metadata);
  const moved = workspaceReducer(state, { type: 'scroll', planeId: 'coronal', step: 1 });
  assert.deepEqual(moved.crosshair, [5, 3, 3]);
  assert.deepEqual(workspaceReducer(moved, { type: 'resetViews' }).crosshair, state.crosshair);
});

test('the opening position never overrides an explicit or resumed position in a gap', () => {
  const resume = { crosshair: [3, 2, 4] };
  assert.deepEqual(open({ resume }).crosshair, resume.crosshair);
  assert.deepEqual(workspaceReducer(open(), { type: 'crosshair', index: resume.crosshair }).crosshair, resume.crosshair);
});

test('ordinary volumes and invalid or absent acquisition hints keep the geometric centre', () => {
  for (const initialSliceIndex of [null, -1, 1.5, 9, '2']) {
    assert.deepEqual(open({ initialSliceIndex }).crosshair, [5, 3, 4]);
  }
  assert.deepEqual(open({ volume: { ...metadata, missingSlices: 0 } }).crosshair, [5, 3, 4]);
  assert.deepEqual(open({ volume: { dimensions: [9, 6, 1], flat: true } }).crosshair, [4, 3, 0]);
  assert.deepEqual(open({ initialSliceIndex: 0 }).crosshair, [5, 3, 0]);
});
