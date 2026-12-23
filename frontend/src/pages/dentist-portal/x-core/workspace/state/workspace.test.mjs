import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { buildWindowPresets } from '../volume/windowing.mjs';
import { ellipseEnds, fromRecord, kindDrawn, measure, reshapeEllipse, thinned, toolFor, toRecord, variantByKey } from './measurements.mjs';
import { archPosition, clearable, createWorkspaceState, hiddenCount, lookOf, visiblePanes, workspaceReducer } from './workspaceState.mjs';
import { COMMANDS, commandForEvent, formatKey, TOOL_GROUPS } from '../toolRegistry.mjs';
import { formatMeasurement, t } from '../strings.id.mjs';
import { painted, unpack } from '../volume/mask.mjs';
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
const point = (point_, id = 'x') => ({ type: 'draftPoint', surfaceId: 'axial', planeId: 'axial', point: point_, id });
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
    { type: 'draftPoint', surfaceId: 'coronal', planeId: 'coronal', point: [1, 1, 1], id: 'y' });
  assert.equal(state.objects.length, 0);
  assert.equal(state.draft.planeId, 'coronal');
});

test('satu seretan adalah satu langkah urungkan', () => {
  let state = drawDistance(start());
  state = run(state, { type: 'dragStart', id: 'm1' },
    { type: 'dragPoint', id: 'm1', pointIndex: 1, delta: [3, 4, 0] },
    { type: 'dragPoint', id: 'm1', pointIndex: 1, delta: [6, 8, 0] });
  assert.equal(measure(state.objects[0]).value, 15);
  state = run(state, { type: 'undo' });
  assert.equal(measure(state.objects[0]).value, 5);
  state = run(state, { type: 'redo' });
  assert.equal(measure(state.objects[0]).value, 15);
});

test('objek terkunci tidak bisa diseret, diubah, atau dihapus', () => {
  let state = run(drawDistance(start()), { type: 'update', id: 'm1', patch: { locked: true } });
  const before = state.objects;
  state = run(state, { type: 'dragStart', id: 'm1' }, { type: 'dragPoint', id: 'm1', pointIndex: 0, delta: [9, 9, 9] },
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
    { id: 'd', kind: 'arrow', planeId: 'sections', points: [[-9, -19, 7], [-8, -18, 9]], label: 'lesi', locked: false, reviewStatus: 'draft' },
    { id: 'arch', kind: 'arch', planeId: 'axial', points: [[-9, -19, 7], [-8, -18, 7], [-7, -17, 7], [-6, -19, 7]], label: '', locked: false, reviewStatus: 'draft', midline: 31.5 },
    { id: 'k', kind: 'keyview', planeId: null, points: [[-9, -19, 7]], label: '', locked: false, reviewStatus: 'draft', look: { layout: 'arch' } },
    { id: 'c', kind: 'probe', planeId: 'coronal', points: [[-9, -19, 7]], label: '', locked: false, reviewStatus: 'draft' },
    { id: 'p', kind: 'path', planeId: 'sections', points: [[-9, -19, 7], [-8, -18, 9], [-8, -17, 9], [-7, -16, 8], [-7, -15, 7]], label: '', locked: false, reviewStatus: 'draft', tooth: '46' },
    { id: 'x', kind: 'axes', planeId: 'coronal', points: [[1, 2, 3], [4, 5, 6], [7, 8, 1], [2, 2, 2]], label: '', locked: false, reviewStatus: 'draft', tooth: '48' },
    { id: 't', kind: 'text', planeId: 'axial', points: [[-9, -19, 7]], label: '', locked: false, reviewStatus: 'draft', tooth: '36', condition: 'car' },
  ].map((object) => ({ tooth: '', condition: '', ...object }));
  objects.forEach((object) => {
    const wire = JSON.parse(JSON.stringify(toWireAnnotation(toRecord(object, volume))));
    assert.deepEqual(fromRecord(wire), object);
  });
  assert.equal(toRecord(objects[0], volume).slice_index, 4, '(7 - 5) / 0,5');
  assert.equal(fromRecord({ metadata: { measurement_kind: 'distance_slice' }, coordinates: {} }), null);
});

test('registri alat: pintasan unik, semua punya teks, studi baca-saja aman', () => {
  ['scan', 'picture'].forEach((where) => {
    const keys = COMMANDS.filter(({ only }) => !only || only === where).map((command) => command.key);
    assert.equal(new Set(keys).size, keys.length);
  });
  assert.deepEqual([false, true].map((flat) => commandForEvent({ key: '[' }, { flat }).id), ['brushSmaller', 'rotateLeft']);
  COMMANDS.forEach(({ id }) => assert.ok(t.commands[id]?.[0], id));
  TOOL_GROUPS.forEach(({ id, families }) => {
    assert.ok(t.groups[id]);
    families.flat().forEach((kind) => {
      assert.ok(COMMANDS.some((command) => command.id === toolFor(kind).tool), kind);
      assert.ok(t.short[kind], kind);
    });
  });
  const onRail = TOOL_GROUPS.flatMap(({ families }) => families.flat()).map((kind) => toolFor(kind).tool);
  COMMANDS.filter(({ kind }) => kind === 'tool').forEach(({ id }) => assert.ok(onRail.includes(id), `${id} bisa dicapai dari rel`));
  assert.equal(commandForEvent({ key: 'd' }, {}).id, 'distance');
  assert.equal(commandForEvent({ key: 'd' }, { readOnly: true }), null);
  assert.equal(commandForEvent({ key: 'Z', ctrlKey: true, shiftKey: true }, {}).id, 'redo');
  assert.equal(formatKey('mod+shift+z'), 'Ctrl+Shift+Z');
});

test('klik saat diperbesar membawa semua bidang ke titiknya, menyeret tidak', () => {
  const zoomed = run(start(), { type: 'view', zoom: 4 });
  assert.deepEqual(run(zoomed, { type: 'crosshair', index: [3, 4, 5] }).view.centre, zoomed.view.centre);
  assert.deepEqual(run(zoomed, { type: 'crosshair', index: [3, 4, 5], settled: true }).view.centre, [3, 4, 5]);
  assert.deepEqual(run(start(), { type: 'crosshair', index: [3, 4, 5], settled: true }).view, start().view, 'tanpa zoom tidak ada yang bergeser');
});

test('satu tempat di rel mengingat alat terakhir di keluarganya', () => {
  const later = run(start(), { type: 'tool', tool: 'distance', variant: 'curve' }, { type: 'tool', tool: 'zoom' }, { type: 'tool', tool: 'arch' });
  assert.deepEqual(later.lastUsed, { distance: 'path', window: 'zoom' });
  assert.equal(run(later, { type: 'variant', tool: 'distance', variant: 'straight' }).lastUsed.distance, 'distance');
  const again = createWorkspaceState({ volume, presets: later.presets, prefs: { lastUsed: later.lastUsed } });
  assert.equal(again.lastUsed.window, 'zoom');
});

test('pintasan selalu mulai dengan cara yang sama; ditekan lagi, ganti cara', () => {
  let state = run(start(), { type: 'tool', tool: 'distance', variant: 'curve' }, { type: 'tool', tool: 'select' });
  const press = () => { state = run(state, { type: 'tool', tool: 'distance', variant: variantByKey(state, 'distance') }); return kindDrawn(state); };
  assert.deepEqual([press(), press(), press()], ['distance', 'path', 'distance']);
  assert.equal(variantByKey(state, 'arrow'), undefined);
  assert.deepEqual([toolFor('axes'), toolFor('arrow')], [{ tool: 'angle', variant: 'lines' }, { tool: 'arrow', variant: undefined }]);
});

test('memilih ukuran saat diperbesar membawa semua bidang ke sana', () => {
  const made = drawDistance(start());
  const target = [19, 19, 0]; // titik pertama (0, 0, 5) ada di luar volume dan dijepit ke tepinya
  assert.notDeepEqual(run(made, { type: 'focus', id: 'm1' }).view.centre, target, 'tanpa zoom, tampilan tidak melompat');
  const state = run(made, { type: 'view', zoom: 4 }, { type: 'focus', id: 'm1' });
  assert.deepEqual(state.crosshair, target);
  assert.deepEqual(state.view.centre, target);
  assert.equal(run(state, { type: 'view', zoom: 900 }).view.zoom, 20);
  assert.equal(run(state, { type: 'resetViews' }).view.zoom, 1);
});

/* ---- alur rencana pada rahang sintetis ---- */

const jaw = createSourceVolume({ seriesUid: 'r', dimensions: [160, 160, 80], spacing: [0.5, 0.5, 0.5], origin: [0, 0, 0], direction: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], valueRange: [0, 4000] }, new Uint16Array(160 * 160 * 80).fill(9000));
const proposal = Array.from({ length: 9 }, (_, i) => { const a = ((-90 + (i * 22.5)) * Math.PI) / 180; return [40 + (Math.sin(a) * 25), 40 - (Math.cos(a) * 28), 0]; });
const open = (extra) => createWorkspaceState({ volume: jaw, presets: buildWindowPresets(jaw), proposal, ...extra });

test('memilih alat rencana membawa tata letak yang diperlukan, alat lain tidak memindahkan apa pun', () => {
  assert.equal(run(open(), { type: 'tool', tool: 'nerve' }).layout, 'arch');
  assert.equal(run(open(), { type: 'tool', tool: 'distance' }).layout, 'mpr');
  assert.equal(run(open(), { type: 'layout', layout: 'implant' }, { type: 'tool', tool: 'implant' }).layout, 'implant');
});

test('kembalikan tampilan membawa pulang dari mana pun, di setiap tata letak, tanpa menyentuh coretan', () => {
  const mark = (kind, id, points, more = {}) => ({ type: 'add', object: { id, kind, planeId: null, points, label: '', locked: false, ...more } });
  const lost = [
    { type: 'crosshair', index: [3, 150, 2] }, { type: 'view', zoom: 9, centre: [0, 0, 0] }, { type: 'maximize', pane: 'axial' }, { type: 'split', split: { x: 0.9 } },
    { type: 'window', patch: { width: 3, center: 9 } }, { type: 'invert' }, { type: 'slab', patch: { thicknessMm: 20 } }, ...['pano', 'sections', 'aligned', 'joint'].map((frame) => ({ type: 'frame', frame, view: { zoom: 7, x: 90, y: -90 } })),
  ];
  for (const layout of ['mpr', 'arch', 'implant', 'volume', 'tmj']) {
    const fresh = run(open(), { type: 'layout', layout });
    const back = run(fresh, ...lost, { type: 'resetViews' });
    assert.deepEqual(lookOf(back), lookOf(fresh), layout);
    assert.deepEqual([back.splits[layout], back.resets], [undefined, 1], 'juga ukuran bidang, dan arah 3D diberi tahu');
  }
  // What a layout is about is where it begins, however far away that is.
  const near = (state, place) => Math.hypot(...state.crosshair.map((at, axis) => (at / 2) - place[axis])) < 0.5;
  const planned = run(open(), mark('implant', 'i', [[16, 34, 30], [16, 34, 20]], { diameter: 4, length: 10, tooth: '46' }), mark('implant', 'j', [[64, 34, 30], [64, 34, 20]], { diameter: 4, length: 10, tooth: '36' }), { type: 'layout', layout: 'implant' }, { type: 'select', id: 'i' });
  assert.ok(near(run(planned, ...lost, { type: 'resetViews' }), [16, 34, 25]), 'implan yang dipilih');
  assert.ok(near(run(planned, { type: 'select', id: null }, ...lost, { type: 'resetViews' }), [64, 34, 25]), 'atau yang terakhir');
  const reset = run(planned, ...lost, { type: 'resetViews' });
  assert.deepEqual([reset.objects, reset.selectedId, reset.past.length], [planned.objects, 'i', planned.past.length], 'coretan dan pilihan tetap');
});

test('hapus sekaligus: jumlahnya disebut per jenis, yang dikunci tetap, dan sekali urung mengembalikan semuanya', () => {
  const kinds = { d: 'distance', a: 'arrow', s: 'segment', b: 'shape', i: 'implant', n: 'nerve', k: 'implant', arch: 'arch', v: 'keyview' };
  const objects = Object.entries(kinds).map(([id, kind]) => ({ id, kind, planeId: null, points: [[16, 34, 30], [16, 34, 20]], diameter: 4, length: 10, locked: id === 'k', label: '', unchecked: [] }));
  const proposals = ['p', 'q'].map((id) => ({ id, kind: 'distance', planeId: 'axial', points: [[1, 1, 1], [5, 5, 1]], label: '', locked: false }));
  const state = { ...open(), objects, proposals, selectedId: 'd' };
  const { groups, locked } = clearable(state, true);
  assert.deepEqual(groups, [{ id: 'marks', ids: ['d', 'a', 's', 'b'] }, { id: 'implant', ids: ['i'] }, { id: 'nerve', ids: ['n'] }, { id: 'drafts', ids: ['p', 'q'] }]);
  assert.equal(locked, 1);
  assert.deepEqual(clearable(state, false), { groups: [groups[0], groups[3]], locked: 0 }, 'tanpa izin mengubah rencana, implan dan saraf tidak ditawarkan');
  assert.deepEqual(clearable(open(), true), { groups: [], locked: 0 });

  const cleared = run(state, { type: 'clear', ids: [...groups.flatMap(({ ids }) => ids), 'k'] });
  assert.deepEqual([cleared.objects.map(({ id }) => id), cleared.proposals, cleared.selectedId, cleared.past.length], [['k', 'arch', 'v'], [], null, 1]);
  const back = run(cleared, { type: 'undo' });
  assert.deepEqual([back.objects, back.proposals], [objects, proposals]);
  const again = run(back, { type: 'redo' });
  assert.deepEqual([again.objects.length, again.proposals.length], [3, 0]);
  const some = run(state, { type: 'clear', ids: ['p'] });
  assert.deepEqual([some.objects, some.proposals.length, some.selectedId], [objects, 1, 'd'], 'yang lain tidak tersentuh, juga pilihannya');
  assert.equal(run(state, { type: 'clear', ids: ['k', 'tidak ada'] }), state, 'tidak ada yang terhapus, tidak ada langkah urung yang kosong');
});

test('usulan kurva tidak menjadi data sebelum diterima atau diubah', () => {
  const seen = run(open(), { type: 'layout', layout: 'arch' }, { type: 'archTo', s: 20 });
  assert.equal(seen.objects.length, 0);
  assert.equal(run(seen, { type: 'acceptArch' }).objects[0].kind, 'arch');
  const corrected = run(seen, { type: 'dragStart', id: 'arch' }, { type: 'dragPoint', id: 'arch', pointIndex: 4, delta: [0, 2, 0] }, { type: 'dragEnd' });
  assert.equal(corrected.objects[0].points[4][1], proposal[4][1] + 2);
  assert.equal(run(corrected, { type: 'undo' }).objects.length, 0, 'satu langkah mengembalikan semuanya');
});

test('satu titik bersama: bergerak di lengkung memindahkan garis bidik ke kurva', () => {
  const state = run(open(), { type: 'archTo', s: 30, keepDepth: false });
  assert.ok(Math.abs(archPosition(state).s - 30) < 0.05);
  assert.ok(Math.abs(archPosition(run(state, { type: 'archStep', mm: 1 })).s - 31) < 0.05);
});

test('dua klik menaruh implan dengan panjang yang ada, nomor regio, dan rahang yang benar', () => {
  const state = run(open(), { type: 'tool', tool: 'implant' },
    { type: 'draftPoint', surfaceId: 'section0', planeId: 'sections', point: [16, 34, 30], id: 'i' },
    { type: 'draftPoint', surfaceId: 'section0', planeId: 'sections', point: [16, 34, 19.7], id: 'i' });
  const [implant] = state.objects;
  assert.equal(implant.length, 10);
  assert.match(implant.tooth, /^4[1-8]$/);
  assert.equal(state.tool, 'select');
  const dragged = run(state, { type: 'dragStart', id: 'i' }, { type: 'dragPoint', id: 'i', pointIndex: 1, delta: [4, 0, 0] });
  const [a, b] = dragged.objects[0].points;
  assert.deepEqual(a, [16, 34, 30], 'leher diam saat ujung diputar');
  assert.ok(Math.abs(Math.hypot(...b.map((value, axis) => value - a[axis])) - 10) < 1e-9);
});

test('saraf kanan dan kiri terpisah sendiri, titik baru di panoramik menunggu dicek', () => {
  const add = (p, checked) => ({ type: 'nervePoint', point: p, checked, id: `n${p.join()}` });
  let state = run(open(), { type: 'tool', tool: 'nerve' }, add([16, 45, 10], true), add([16, 30, 10], false), add([64, 40, 10], true));
  const nerves = state.objects.filter((o) => o.kind === 'nerve');
  assert.deepEqual(nerves.map(({ side, points, unchecked }) => [side, points.length, unchecked.length]), [['right', 2, 1], ['left', 1, 0]]);
  const index = nerves[0].unchecked[0];
  assert.deepEqual(nerves[0].points[index], [16, 30, 10]);
  state = run(state, { type: 'dragStart', id: nerves[0].id }, { type: 'dragPoint', id: nerves[0].id, pointIndex: index, delta: [1, 0, 0], checked: true });
  assert.deepEqual(state.objects.find((o) => o.id === nerves[0].id).unchecked, [], 'menggeser di potongan sama dengan mengecek');
});

test('tampilan tersimpan membuka persis seperti saat disimpan, isi rusak diabaikan', () => {
  const state = run(open(), { type: 'layout', layout: 'arch' }, { type: 'archTo', s: 22 }, { type: 'pano', patch: { thicknessMm: 20 } });
  const look = JSON.parse(JSON.stringify(lookOf(state)));
  assert.deepEqual(lookOf(open({ resume: look })), look);
  const broken = open({ resume: { layout: 'entah', crosshair: [1, null], window: { width: -4 }, frames: {} } });
  assert.equal(broken.layout, 'mpr');
  assert.deepEqual(broken.crosshair, [80, 80, 40]);
});

test('kurva tiap studi punya rekaman sendiri, juga kalau pemindaiannya sama', () => {
  const arch = { id: 'arch', kind: 'arch', planeId: 'axial', points: [[1, 2, 3], [4, 2, 3], [4, 6, 3]], label: '', locked: false, midline: 4, tooth: '', condition: '' };
  const [here, there] = [7, 8].map((studyId) => toRecord(arch, jaw, studyId));
  assert.notEqual(here.id, there.id);
  assert.equal(fromRecord(JSON.parse(JSON.stringify(toWireAnnotation(there)))).id, 'arch', 'di workspace namanya tetap satu');
  // A curve saved before this under the shared name is read and gets its own record.
  assert.equal(fromRecord({ ...toWireAnnotation(there), id: 'measurement-slice-arch' }).kind, 'arch');
});

test('rekaman workspace sesuai kontrak yang juga diuji server', () => {
  const at = [[1, 2, 3], [4, 2, 3], [4, 6, 3], [1, 6, 4], [2, 5, 4], [2, 6, 4]];
  const made = [
    ['distance', 'axial', 2], ['angle', 'coronal', 3], ['probe', 'sagittal', 1], ['distance', 'sections', 2],
    ['arrow', 'across', 2], ['text', 'sections', 1], ['arch', 'axial', 3], ['keyview', null, 1],
    ['path', 'sections', 4], ['axes', 'coronal', 4], ['ellipse', 'axial', 4], ['region', 'coronal', 4], ['brush', 'sections', 3], ['segment', null, 1], ['joint', null, 6],
  ].map(([kind, planeId, count], i) => toWireAnnotation(toRecord({
    id: `c${i}`, kind, planeId, points: at.slice(0, count), label: kind === 'text' ? 'catatan' : '', locked: false, ...(kind === 'keyview' ? { look: { layout: 'arch' } } : {}), ...(kind === 'text' ? { tooth: '36', condition: 'car' } : {}), ...(kind === 'brush' ? { width: 1.5 } : {}), ...(kind === 'joint' ? { side: 'right', spaces: ['front', 'back'], checked: true } : {}), ...(kind === 'segment' ? { colour: 1, checked: true, keys: { axis: 2, at: [4, 9] }, mask: painted(null, jaw, [[20, 20, 20], [24, 20, 20]], 3, 1) } : {}),
  }, jaw)));
  const url = new URL('../../../../../../../contracts/workspace-records.json', import.meta.url);
  if (process.env.WRITE_CONTRACTS) fs.writeFileSync(url, `${JSON.stringify(made, null, 2)}\n`);
  assert.deepEqual(JSON.parse(JSON.stringify(made)), JSON.parse(fs.readFileSync(url, 'utf8')));
});

test('lingkaran: dua sudut kotaknya, luasnya dihitung, dan menarik satu sisi menjaga bentuknya', () => {
  const flat = ellipseEnds([10, 10], [30, 20]);
  assert.deepEqual(flat, [[10, 15], [30, 15], [20, 10], [20, 20]]);
  const corners = flat.map((point_) => [...point_, 5]);
  const { value, unit } = measure({ kind: 'ellipse', planeId: 'axial', points: corners }, jaw);
  assert.equal(unit, 'mm²');
  assert.ok(Math.abs(value - (Math.PI * 10 * 5)) < 0.01, String(value));
  const [left, right, top, bottom] = reshapeEllipse(corners, 1, [10, 0, 0]);
  assert.deepEqual([left, right], [[10, 15, 5], [40, 15, 5]]);
  assert.deepEqual([top[0], bottom[0]], [25, 25], 'sumbu lainnya tetap di tengah');
});

test('batas lesi: luas daerah tertutup, dan titik yang rapat dijarangkan tanpa mengubah bentuk', () => {
  const square = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]];
  assert.ok(Math.abs(measure({ kind: 'region', planeId: 'axial', points: square }, jaw).value - 100) < 1e-9);
  const dense = Array.from({ length: 101 }, (_, i) => [i / 10, i % 2 ? 0.001 : 0, 0]);
  const few = thinned(dense, 0.05);
  assert.ok(few.length < 5);
  assert.deepEqual([few[0], few.at(-1)], [dense[0], dense.at(-1)]);
});

test('klik kanan membuang gambar yang belum selesai dan melepas alatnya; yang sudah jadi tidak tersentuh', () => {
  const state = run(drawDistance(start()), { type: 'tool', tool: 'region' }, point([0, 0, 5]), point([3, 0, 5]));
  assert.equal(state.draft.points.length, 2);
  const stopped = run(state, { type: 'stopDrawing' });
  assert.deepEqual([stopped.draft, stopped.tool, stopped.objects.length], [null, 'select', 1]);
  assert.equal(stopped.objects, state.objects);
});

test('segmentasi: dari klik, koreksi, dan batas per irisan; semuanya bisa diurungkan', () => {
  const at = [40, 30, 20];
  const mask = painted(null, jaw, [at], 4, 1);
  const asked = run(open(), { type: 'tool', tool: 'segment', variant: 'click' }, { type: 'segmentSeed', id: 's1', point: at });
  assert.deepEqual([asked.seeding.id, asked.objects.length], ['s1', 0], 'menunggu jawaban, belum ada objek');
  assert.equal(run(asked, { type: 'segmentFound', id: 'lama', mask }).objects.length, 0, 'jawaban untuk klik lama diabaikan');
  const found = run(asked, { type: 'segmentFound', id: 's1', mask, tolerance: { level: 9, first: 3, last: 20, sure: true } });
  assert.deepEqual([found.objects[0].kind, found.selectedId, found.tool, found.objects[0].checked], ['segment', 's1', 'select', false]);
  const { value, unit } = measure(found.objects[0], jaw);
  assert.ok(unit === 'mm³' && Math.abs((value / ((4 / 3) * Math.PI * 64)) - 1) < 0.05);

  // Sliding the tolerance is one step back, however many answers came in between.
  const slid = [12, 15].reduce((state, level) => run(state, { type: 'segmentTune', id: 's1', level }, { type: 'segmentShape', id: 's1', level, mask: painted(null, jaw, [at], level / 3, 1) }), found);
  const undone = run(slid, { type: 'segmentTuned' }, { type: 'undo' });
  assert.equal(undone.objects[0].mask, mask);
  assert.equal(run(slid, { type: 'segmentTuned' }, { type: 'update', id: 's1', patch: { checked: true } }, { type: 'segmentPaint', value: 1, points: [[45, 30, 20]], id: 'x' }).objects[0].checked, false, 'yang diubah harus dilihat lagi');

  const erased = run(found, { type: 'segmentPaint', value: 0, points: [at], id: 'x' }, { type: 'brushSize', by: 1 });
  assert.ok(erased.objects[0].mask.count < mask.count);
  assert.deepEqual([erased.tunable, erased.brushMm], [null, 2.5]);
  assert.equal(run(found, { type: 'update', id: 's1', patch: { locked: true } }, { type: 'segmentPaint', value: 0, points: [at], id: 'x' }).objects[0].mask, mask, 'yang dikunci tidak berubah');

  const other = painted(null, jaw, [[52, 30, 20]], 4, 1);
  const both = run(found, { type: 'tool', tool: 'segment', variant: 'click' }, { type: 'segmentSeed', id: 's2', point: [52, 30, 20], add: true }, { type: 'segmentFound', id: 's2', mask: other, tolerance: {} });
  assert.deepEqual([both.objects.length, both.objects[0].id, both.objects[0].mask.count, both.selectedId], [1, 's1', mask.count + other.count, 's1'], 'Shift+klik menggabungkan');

  const ring = (z) => [[30, 30, z], [40, 30, z], [40, 40, z], [30, 40, z]];
  const drawing = run(open(), { type: 'tool', tool: 'segment', variant: 'outline' }, { type: 'drawn', kind: 'segmentOutline', planeId: 'axial', surfaceId: 'axial', id: 'g', points: ring(10) }, { type: 'drawn', kind: 'segmentOutline', planeId: 'axial', surfaceId: 'axial', id: 'h', points: ring(15) });
  assert.deepEqual([drawing.objects.length, drawing.objects[0].keys, drawing.objects[0].mask.size[2], drawing.tool], [1, { axis: 2, at: [20, 30] }, 11, 'select']);
});

test('setiap alat lepas setelah sekali pakai, kecuali dibuat tetap aktif', () => {
  const at = [40, 30, 20];
  const found = run(open(), { type: 'segmentSeed', id: 's1', point: at }, { type: 'segmentFound', id: 's1', mask: painted(null, jaw, [at], 4, 1), tolerance: {} });
  const uses = {
    paint: [{ type: 'tool', tool: 'segment', variant: 'paint' }, { type: 'segmentPaint', value: 1, points: [[45, 30, 20]], id: 'x' }],
    erase: [{ type: 'tool', tool: 'segment', variant: 'erase' }, { type: 'segmentPaint', value: 0, points: [at], id: 'x' }],
    outline: [{ type: 'tool', tool: 'segment', variant: 'outline' }, { type: 'drawn', kind: 'segmentOutline', planeId: 'axial', surfaceId: 'axial', id: 'g', points: [[30, 30, 10], [40, 30, 10], [40, 40, 10]] }],
    window: [{ type: 'tool', tool: 'window' }, { type: 'handled' }],
    pan: [{ type: 'tool', tool: 'pan' }, { type: 'handled' }],
    zoom: [{ type: 'tool', tool: 'zoom' }, { type: 'handled' }],
  };
  for (const [name, actions] of Object.entries(uses)) {
    const once = run(found, ...actions);
    assert.deepEqual([once.tool, once.selectedId], ['select', 's1'], `${name}: tangan bebas, areanya tetap terpilih`);
    assert.equal(run(found, { type: 'keepTool' }, ...actions).tool, actions[0].tool, `${name}: tetap aktif bila diminta`);
  }
  assert.equal(run(open(), ...uses.erase).tool, 'select', 'menghapus tanpa area pun melepas alatnya');
});

test('segmentasi disimpan dan dibuka lagi dengan voxel yang sama', () => {
  const mask = painted(null, jaw, [[40, 30, 20]], 5, 1);
  const object = { id: 'seg', kind: 'segment', planeId: null, points: [[40, 30, 20]], mask, keys: null, colour: 2, checked: true, label: 'Kista', tooth: '36', locked: false };
  const wire = JSON.parse(JSON.stringify(toWireAnnotation(toRecord(object, jaw))));
  const back = fromRecord(wire, jaw);
  assert.deepEqual([back.id, back.label, back.tooth, back.checked, back.colour, back.mask.count], ['seg', 'Kista', '36', true, 2, mask.count]);
  assert.deepEqual(unpack(back.mask), unpack(mask));
  assert.equal(wire.coordinates.world_points.length, 1);
  wire.coordinates.mask.count += 5;
  assert.equal(fromRecord(wire, jaw), null, 'yang rusak tidak ditampilkan, tetapi tetap dibawa');
});
