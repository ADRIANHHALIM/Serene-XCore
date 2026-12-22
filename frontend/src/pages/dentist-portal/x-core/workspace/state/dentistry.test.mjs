import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { codesFor, CONDITIONS, isTooth, TOOTH_CODES } from './dentalCodes.mjs';
import { measure } from './measurements.mjs';
import { assessImplant, implantFrom, LIMITS } from './plan.mjs';
import { createWorkspaceState, workspaceReducer } from './workspaceState.mjs';
import { fromPictureRecord, toPictureRecord } from './pictureRecords.mjs';
import { nameOf } from '../describe.mjs';
import { newId } from '../ids.mjs';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { createRadiograph } from '../volume/radiograph.mjs';
import { buildWindowPresets } from '../volume/windowing.mjs';
import { t } from '../strings.id.mjs';

const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} ≠ ${b}`);
const volume = createSourceVolume({ seriesUid: 'seri', dimensions: [60, 60, 60], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], valueRange: [0, 1000] }, new Uint16Array(216000).fill(20000));
const picture = (extra = {}) => createRadiograph({ seriesUid: 'foto', width: 300, height: 400, bytesPerPixel: 1, valueRange: [0, 255], window: [0, 255], ...extra }, new Uint8Array(120000).buffer);
const start = (scan = volume) => createWorkspaceState({ volume: scan, presets: buildWindowPresets(scan) });
const run = (state, ...actions) => actions.reduce(workspaceReducer, state);
const click = (point, id = 'x') => ({ type: 'draftPoint', surfaceId: 'axial', planeId: 'axial', point, id });

test('sudut dua garis: yang diminta Winter dan Schneider, bukan sudut dalam', () => {
  const lines = (a, b, c, d) => measure({ kind: 'axes', points: [a, b, c, d] }).value;
  near(lines([0, 0, 0], [0, 10, 0], [20, 0, 0], [20, 10, 0]), 0);
  near(lines([0, 0, 0], [0, 10, 0], [20, 0, 0], [30, 0, 0]), 90);
  // A canal that bends by 25 degrees: the corner tool would read 155.
  const bend = [Math.sin((25 * Math.PI) / 180) * 8, 10 + (Math.cos((25 * Math.PI) / 180) * 8), 0];
  near(lines([0, 0, 0], [0, 10, 0], [0, 10, 0], bend), 25, 1e-4);
  near(measure({ kind: 'angle', points: [[0, 0, 0], [0, 10, 0], bend] }).value, 155, 1e-4);
});

test('panjang lengkung menjumlahkan ruasnya, dan selesai saat orangnya bilang selesai', () => {
  let state = run(start(), { type: 'tool', tool: 'distance' }, { type: 'variant', tool: 'distance', variant: 'curve' }, click([0, 0, 0]));
  assert.equal(run(state, { type: 'finishDraft', id: 'p' }).objects.length, 0, 'satu titik belum punya panjang');
  state = run(state, click([3, 4, 0]), click([3, 10, 0]), click([11, 16, 0]));
  assert.equal(state.objects.length, 0);
  state = run(state, { type: 'finishDraft', id: 'p' });
  assert.deepEqual([state.objects[0].kind, state.objects[0].points.length, state.tool, state.selectedId], ['path', 4, 'select', 'p']);
  near(measure(state.objects[0], volume).value, 21);
});

test('empat klik membuat dua garis; mengganti cara menggambar membuang yang belum selesai', () => {
  const lines = { type: 'variant', tool: 'angle', variant: 'lines' };
  const half = run(start(), { type: 'tool', tool: 'angle' }, lines, click([0, 0, 0]), click([0, 9, 0]), click([9, 0, 0]));
  assert.equal(half.draft.kind, 'axes');
  assert.equal(run(half, { type: 'variant', tool: 'angle', variant: 'corner' }).draft, null);
  assert.deepEqual(run(half, click([9, 9, 0], 's')).objects.map(({ kind, points }) => [kind, points.length]), [['axes', 4]]);
  assert.equal(run(half, { type: 'variant', tool: 'angle', variant: 'lain' }), half);
});

test('ruang bor: 2 mm di samping tetap cukup, 3 mm di bawah ujung', () => {
  const implant = { id: 'i', kind: 'implant', tooth: '46', boneChecked: true, ...implantFrom([20, 30, 40], [20, 30, 30], { length: 10 }) };
  const radius = 1.25;
  const nerve = (points) => ({ id: 'n', kind: 'nerve', side: 'right', diameter: radius * 2, unchecked: [], points });
  const below = (gap) => nerve([10, 30, 50].map((y) => [20, y, 30 - gap - radius]));
  const beside = (gap) => nerve([10, 30, 50].map((y) => [20 + (implant.diameter / 2) + gap + radius, y, 35]));
  const check = (object) => assessImplant({ volume, objects: [implant, object], proposal: null, layout: 'arch', limits: LIMITS }, implant).checks.find(({ id }) => id === 'nerve');
  assert.equal(check(below(1.8)).verdict, 'fail');
  assert.deepEqual([check(below(2.5)).verdict, check(below(2.5)).reason], ['review', 'drillRoom']);
  near(check(below(2.5)).value, 2.5, 0.05);
  assert.equal(check(below(3.2)).verdict, 'pass');
  assert.equal(check(beside(2.3)).verdict, 'pass', 'di samping, 2 mm sudah batasnya');
  assert.equal(check(beside(1.8)).verdict, 'fail');
});

test('kode gigi dan kondisi sama dengan kontrak yang juga diuji server', () => {
  const contract = JSON.parse(fs.readFileSync(new URL('../../../../../../../contracts/dental-codes.json', import.meta.url), 'utf8'));
  assert.deepEqual({ ...TOOTH_CODES }, contract.teeth);
  assert.deepEqual(CONDITIONS.map((c) => ({ ...c })), contract.conditions);
  assert.ok(isTooth('48') && isTooth('85') && !isTooth('19') && !isTooth('56') && !isTooth('') && !isTooth('toString'));
  assert.deepEqual(codesFor({ tooth: '36', condition: 'car' }), { tooth_number: '36', tooth_code: { system: 'http://snomed.info/sct', code: '866006002' }, condition_code: 'car', condition: { system: 'http://snomed.info/sct', code: '80967001' } });
  assert.deepEqual(codesFor({}), { tooth_number: null, tooth_code: null, condition_code: null, condition: null });
  assert.ok(!CONDITIONS.some(({ code }) => code === 'rct'));
});

test('di foto: gigi dan kondisi ikut tersimpan, tulisan gigi lama tidak terhapus, stadium tidak ditulis', () => {
  const scan = picture({ manualCalibration: { mm_per_pixel: 0.1 } });
  const again = (object) => { const record = toPictureRecord(object, scan); return [record, fromPictureRecord(record, scan)]; };
  const [note, back] = again({ id: 'a', kind: 'text', planeId: 'image', points: [[30, 40, 0]], label: '', tooth: '36', condition: 'imv' });
  assert.deepEqual([note.metadata.tooth_number, note.metadata.condition_code, back.tooth, back.condition], ['36', 'imv', '36', 'imv']);
  const [bone, root] = again({ id: 'b', kind: 'perio', planeId: 'image', points: [[10, 10, 0], [14, 35, 0], [10, 110, 0]], label: '', tooth: '11' });
  assert.deepEqual([bone.metadata.tooth_number, root.tooth, bone.metadata.perio_stage, /Stage/.test(bone.label)], ['11', '11', undefined, false]);
  const old = { id: 'l', type: 'arrow', viewer_type: '2d', label: 'x', coordinates: { start: { x: 0.1, y: 0.2 }, end: { x: 0.3, y: 0.4 } }, metadata: { tooth_number: 'UR6' } };
  assert.equal(toPictureRecord(fromPictureRecord(old, scan), scan).metadata.tooth_number, 'UR6');
  const cleared = toPictureRecord({ ...fromPictureRecord({ ...old, metadata: { tooth_number: '16' } }, scan), tooth: '' }, scan);
  assert.equal(cleared.metadata.tooth_number, null, 'yang dihapus orangnya memang hilang');
});

test('dua alat baru di foto memakai rekaman workspace, supaya penampil lama tidak salah membacanya', () => {
  const scan = picture({ manualCalibration: { mm_per_pixel: 0.1 } });
  const record = toPictureRecord({ id: 'p', kind: 'path', planeId: 'image', points: [[0, 0, 0], [30, 40, 0], [30, 140, 0]], label: '', locked: false }, scan);
  assert.deepEqual([record.viewer_type, record.metadata.record_schema, record.metadata.measurement_kind], ['2d', 'workspace/1', 'path_slice']);
  near(record.metadata.distance_mm, 15);
  assert.equal(fromPictureRecord(record, scan), null, 'dibaca lewat jalur workspace');
});

test('nama objek menyebut kondisi dan giginya', () => {
  const named = (object) => nameOf({ id: '1', ...object }, [{ id: '1', ...object }]);
  assert.equal(named({ kind: 'text', label: '', tooth: '36', condition: 'car' }), 'Karies 36');
  assert.equal(named({ kind: 'text', label: 'distal', tooth: '36', condition: 'car' }), 'Gigi 36, distal (Karies)');
  assert.equal(named({ kind: 'path', label: '', tooth: '46' }), 'Gigi 46, panjang lengkung 1');
  assert.equal(named({ kind: 'distance', label: '' }), 'Jarak 1');
  ['path', 'axes'].forEach((kind) => assert.ok(t.kinds[kind] && t.status.hints[kind]));
});

test('objek yang disimpan bersamaan kembali dalam urutan dibuatnya', () => {
  const made = [1e12, 1e12 + 1, 1.7e12, 1.7e12 + 255, 1.7e12 + 256, 2e12].map((now) => newId(now));
  assert.deepEqual([...made].sort(), made);
  made.forEach((id) => assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/));
  assert.notEqual(newId(1e12), newId(1e12));
});
