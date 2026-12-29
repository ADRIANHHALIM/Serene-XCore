import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlanes } from '../volume/planes.mjs';
import { cutFrame, intoFrame, outOfFrame } from '../volume/frames.mjs';
import { chosenImplant, createWorkspaceState, visiblePanes, workspaceReducer } from './workspaceState.mjs';
import { fromRecord, toRecord } from './measurements.mjs';
import { placeBar } from './barPlace.mjs';

const volume = { dimensions: [100, 100, 80], origin: [0, 0, 0], spacing: [0.5, 0.5, 0.5] };
volume.planes = buildPlanes(volume);
const state = createWorkspaceState({ volume, presets: {} });
const focus = (object, overrides) => workspaceReducer({ ...state, ...overrides, objects: [object] }, { type: 'focus', id: object.id });

test('oblique results retain their plane after saving, including a single point', () => {
  const frame = cutFrame(volume, [[10, 9, 20], [24, 25, 20]], [[1, 0, 0], [0, 1, 0]], 2);
  const object = { id: 'note', kind: 'text', planeId: 'oblique', label: 'A', points: [outOfFrame(frame, [2, -3])], sliceAxes: [frame.u, frame.v] };
  const restored = fromRecord(JSON.parse(JSON.stringify(toRecord(object, volume))), volume);
  const next = focus(restored);
  assert.deepEqual(visiblePanes(next), ['axial', 'oblique', 'coronal', 'sagittal']);
  assert.deepEqual(next.inspection.frame.u, frame.u);
  assert.ok(next.inspection.frame.v.every((value, axis) => value === frame.v[axis]));
  assert.deepEqual(next.inspection.frame.centre, object.points[0]);
  assert.equal(next.inspection.frame.original, true);
  assert.deepEqual(next.objects[0].points, object.points);
});

test('an older tilted line gets a reconstructed section through both original endpoints', () => {
  const object = { id: 'line', kind: 'distance', planeId: 'oblique', points: [[12, 1, 4], [23, 13, 25]] };
  const next = focus(object);
  assert.equal(next.inspection.frame.original, false);
  assert.ok(object.points.every((point) => Math.abs(intoFrame(next.inspection.frame, point)[2]) < 1e-6));
  const enlarged = workspaceReducer(next, { type: 'maximize', pane: 'oblique' });
  const cancelled = workspaceReducer(enlarged, { type: 'cancel' });
  assert.deepEqual(visiblePanes(cancelled), ['axial', 'volume', 'coronal', 'sagittal']);
});

test('leaving result inspection does not hide, edit or delete a finding', () => {
  const mark = { id: 'line', kind: 'distance', planeId: 'oblique', points: [[12, 1, 4], [23, 13, 25]] };
  const inspecting = focus(mark, { hiddenIds: ['other'] });
  for (const action of [{ type: 'select', id: null }, { type: 'layout', layout: 'volume' }, { type: 'resetViews' }, { type: 'cancel' }]) {
    const next = workspaceReducer(inspecting, action);
    assert.equal(next.selectedId, null);
    assert.equal(next.selectedOn, null);
    assert.equal(next.inspection, null);
    assert.equal(next.objects, inspecting.objects);
    assert.equal(next.hiddenIds, inspecting.hiddenIds);
    assert.equal(next.past, inspecting.past);
    assert.equal(next.future, inspecting.future);
  }
});

test('closing the implant editor keeps the same aligned slices', () => {
  const first = { id: 'first', kind: 'implant', points: [[10, 10, 8], [10, 10, 18]] };
  const other = { ...first, id: 'second' };
  const inspecting = workspaceReducer({ ...state, objects: [first, other] }, { type: 'focus', id: first.id });
  const closed = workspaceReducer(inspecting, { type: 'select', id: null });
  assert.equal(closed.selectedId, null);
  assert.equal(chosenImplant(closed), first);
  assert.equal(chosenImplant(workspaceReducer(closed, { type: 'select', id: other.id })), other);
});

test('focus reveals only the requested annotation, resets stale pan and fits the full measurement', () => {
  const mark = { id: 'long', kind: 'distance', planeId: 'sagittal', points: [[15, 2, 5], [15, 47, 30]] };
  for (const zoom of [1, 18]) {
    const next = focus(mark, { hiddenIds: ['other', 'long'], view: { zoom, centre: [0, 0, 0] }, layout: 'volume' });
    assert.deepEqual(next.hiddenIds, ['other']);
    assert.equal(next.layout, 'mpr');
    assert.equal(next.crosshair[0], 30);
    assert.equal(next.view.zoom, 1);
    assert.deepEqual(next.view.centre, [49.5, 49.5, 39.5]);
    assert.equal(next.past.length, 0);
  }
});

test('the toolbar temporarily avoids a second projection under its preferred position', () => {
  const options = { stage: { width: 680, height: 520 }, bar: { width: 460, height: 40 }, preferred: { left: 100, top: 360 }, reviewing: true };
  const first = { left: 110, right: 210, top: 98, bottom: 150 };
  const second = { ...first, top: 355, bottom: 402 };
  const moved = placeBar({ ...options, boxes: [first, second] });
  assert.ok(moved.top > second.bottom || moved.top + options.bar.height < second.top);
  assert.deepEqual(placeBar({ ...options, boxes: [first] }), options.preferred);
});
