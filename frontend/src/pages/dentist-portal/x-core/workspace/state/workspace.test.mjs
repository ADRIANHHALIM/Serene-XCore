import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { buildWindowPresets } from '../volume/windowing.mjs';
import { fromMeasurementRecord, isOnSlice, measure, toMeasurementRecord } from './measurements.mjs';
import { createWorkspaceState, hiddenCount, visiblePanes, workspaceReducer } from './workspaceState.mjs';
import { COMMANDS, commandForEvent, formatKey, TOOL_GROUPS } from '../toolRegistry.mjs';
import { formatMeasurement, t } from '../strings.id.mjs';
import { toWireAnnotation } from '../../utils/wireFormat.mjs';

const volume = createSourceVolume({
  seriesUid: 'seri',
  dimensions: [20, 20, 20],
  spacing: [0.25, 0.25, 0.5],
  origin: [-10, -20, 5],
  direction: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  valueRange: [-1000, 3000],
}, new Uint16Array(8000).fill(16384));

const start = () => createWorkspaceState({ volume, presets: buildWindowPresets(volume) });
const run = (state, ...actions) => actions.reduce(workspaceReducer, state);
const point = (point_, id = 'x') => ({ type: 'draftPoint', planeId: 'axial', point: point_, id });
const drawDistance = (state, id = 'm1') => run(state, { type: 'tool', tool: 'distance' }, point([0, 0, 5]), point([3, 4, 5], id));

test('jarak dan sudut dihitung dalam milimeter, bukan voxel', () => {
  assert.deepEqual(measure({ kind: 'distance', points: [[0, 0, 0], [3, 4, 0]] }), { value: 5, unit: 'mm' });
  const right = measure({ kind: 'angle', points: [[1, 0, 0], [0, 0, 0], [0, 2, 0]] });
  assert.ok(Math.abs(right.value - 90) < 1e-9);
  assert.equal(formatMeasurement({ value: 12.345, unit: 'mm' }), '12,3 mm');
});

test('alat kembali ke Pilih setelah satu ukuran, kecuali dikunci tetap aktif', () => {
  const once = drawDistance(start());
  assert.equal(once.objects.length, 1);
  assert.equal(once.tool, 'select');
  assert.equal(once.selectedId, 'm1');
  const kept = drawDistance(run(start(), { type: 'keepTool' }));
  assert.equal(kept.tool, 'distance');
});

test('Esc membatalkan satu lapis setiap kali', () => {
  let state = run(start(), { type: 'maximize', pane: 'axial' }, { type: 'tool', tool: 'angle' }, point([0, 0, 0]));
  state = run(state, { type: 'cancel' });
  assert.equal(state.draft, null);
  assert.equal(state.tool, 'angle');
  state = run(state, { type: 'cancel' });
  assert.equal(state.tool, 'select');
  state = run(state, { type: 'cancel' });
  assert.equal(state.maximized, null);
});

test('titik di bidang lain memulai ukuran baru, tidak menyambung antarbidang', () => {
  const state = run(start(), { type: 'tool', tool: 'distance' }, point([0, 0, 0]),
    { type: 'draftPoint', planeId: 'coronal', point: [1, 1, 1], id: 'y' });
  assert.equal(state.objects.length, 0);
  assert.equal(state.draft.planeId, 'coronal');
});

test('satu seretan adalah satu langkah urungkan', () => {
  let state = drawDistance(start());
  state = run(state, { type: 'dragStart', id: 'm1' },
    { type: 'dragPoint', id: 'm1', pointIndex: 1, point: [6, 8, 5] },
    { type: 'dragPoint', id: 'm1', pointIndex: 1, point: [9, 12, 5] });
  assert.equal(measure(state.objects[0]).value, 15);
  state = run(state, { type: 'undo' });
  assert.equal(measure(state.objects[0]).value, 5);
  state = run(state, { type: 'redo' });
  assert.equal(measure(state.objects[0]).value, 15);
});

test('objek terkunci tidak bisa diseret, diubah, atau dihapus', () => {
  let state = run(drawDistance(start()), { type: 'update', id: 'm1', patch: { locked: true } });
  const before = state.objects;
  state = run(state, { type: 'dragStart', id: 'm1' }, { type: 'dragPoint', id: 'm1', pointIndex: 0, point: [9, 9, 9] },
    { type: 'update', id: 'm1', patch: { label: 'ubah' } }, { type: 'delete', id: 'm1' });
  assert.equal(state.objects, before);
  state = run(state, { type: 'update', id: 'm1', patch: { locked: false } }, { type: 'delete', id: 'm1' });
  assert.equal(state.objects.length, 0);
});

test('objek tersembunyi selalu terhitung', () => {
  const state = run(drawDistance(start()), { type: 'toggleHidden', id: 'm1' });
  assert.equal(hiddenCount(state), 1);
  assert.equal(hiddenCount(run(state, { type: 'delete', id: 'm1' })), 0);
  assert.equal(hiddenCount(run(state, { type: 'showAll' })), 0);
});

test('garis bidik tidak bisa keluar volume dan panel mengikuti tata letak', () => {
  const state = run(start(), { type: 'crosshair', index: [-5, 99, 3] });
  assert.deepEqual(state.crosshair, [0, 19, 3]);
  assert.deepEqual(visiblePanes(start()), ['axial', 'volume', 'coronal', 'sagittal']);
  assert.deepEqual(visiblePanes(run(start(), { type: 'maximize', pane: 'coronal' })), ['coronal']);
});

test('ukuran bertahan utuh lewat format simpan server', () => {
  const objects = [
    { id: 'a', kind: 'distance', planeId: 'axial', points: [[-9, -19, 7], [-6, -15, 7]], label: 'tinggi tulang', locked: true, reviewStatus: 'draft' },
    { id: 'b', kind: 'angle', planeId: 'sagittal', points: [[1, 2, 3], [4, 5, 6], [7, 8, 1]], label: '', locked: false, reviewStatus: 'draft' },
    { id: 'c', kind: 'probe', planeId: 'coronal', points: [[-9, -19, 7]], label: '', locked: false, reviewStatus: 'draft' },
  ];
  objects.forEach((object) => {
    const wire = JSON.parse(JSON.stringify(toWireAnnotation(toMeasurementRecord(object, volume))));
    assert.deepEqual(fromMeasurementRecord(wire), object);
  });
  assert.equal(toMeasurementRecord(objects[0], volume).slice_index, 4, '(7 - 5) / 0,5');
  assert.equal(fromMeasurementRecord({ metadata: { measurement_kind: 'distance_slice' }, coordinates: {} }), null);
});

test('objek hanya tampil di irisannya sendiri', () => {
  const object = { kind: 'distance', planeId: 'axial', points: [[0, 0, 7], [1, 1, 7]] };
  assert.equal(isOnSlice(object, volume, volume.planes.axial, 4), true);
  assert.equal(isOnSlice(object, volume, volume.planes.axial, 5), false);
  assert.equal(isOnSlice(object, volume, volume.planes.coronal, 4), false);
});

test('registri alat: pintasan unik, semua punya teks, studi baca-saja aman', () => {
  const keys = COMMANDS.map((command) => command.key);
  assert.equal(new Set(keys).size, keys.length);
  COMMANDS.forEach(({ id }) => assert.ok(t.commands[id]?.[0], id));
  TOOL_GROUPS.forEach(({ id, tools }) => {
    assert.ok(t.groups[id]);
    tools.forEach((tool) => assert.ok(COMMANDS.some((command) => command.id === tool), tool));
  });
  assert.equal(commandForEvent({ key: 'd' }, {}).id, 'distance');
  assert.equal(commandForEvent({ key: 'd' }, { readOnly: true }), null);
  assert.equal(commandForEvent({ key: 'Z', ctrlKey: true, shiftKey: true }, {}).id, 'redo');
  assert.equal(commandForEvent({ key: 'n' }, {}), null, 'alat yang belum ada tidak punya pintasan');
  assert.equal(formatKey('mod+shift+z'), 'Ctrl+Shift+Z');
});

test('memilih ukuran saat diperbesar membawa semua bidang ke sana', () => {
  const far = [18, 2, 15];
  let state = run(drawDistance(start()), { type: 'focus', id: 'm1', index: far });
  assert.notDeepEqual(state.view.centre, far, 'tanpa zoom, tampilan tidak melompat');
  state = run(state, { type: 'view', zoom: 4 }, { type: 'focus', id: 'm1', index: far });
  assert.deepEqual(state.view.centre, far);
  assert.equal(run(state, { type: 'view', zoom: 900 }).view.zoom, 20);
  assert.equal(run(state, { type: 'resetViews' }).view.zoom, 1);
});
