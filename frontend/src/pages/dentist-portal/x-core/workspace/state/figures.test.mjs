import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { buildWindowPresets } from '../volume/windowing.mjs';
import { fromFlat } from '../volume/arch.mjs';
import { createWorkspaceState, lookOf, workspaceReducer } from './workspaceState.mjs';
import { activeArch, implantFrom } from './plan.mjs';
import { UNMOVED } from '../volume/align.mjs';
import { comparedNote, comparedOf, comparedRows } from './compared.mjs';
import { drawnOn, findingOf, openPoints, PAGE_WIDTH, planFigures, renumbered } from './figures.mjs';
import { itemOf } from '../officialItem.mjs';

const jaw = createSourceVolume({ seriesUid: 'r', dimensions: [160, 160, 80], spacing: [0.5, 0.5, 0.5], origin: [0, 0, 0], direction: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], valueRange: [0, 4000] }, new Uint16Array(160 * 160 * 80).fill(9000));
const proposal = Array.from({ length: 9 }, (_, i) => { const a = ((-90 + (i * 22.5)) * Math.PI) / 180; return [40 + (Math.sin(a) * 25), 40 - (Math.cos(a) * 28), 0]; });
const open = (objects = [], extra = {}) => ({ ...createWorkspaceState({ volume: jaw, presets: buildWindowPresets(jaw), proposal }), objects, ...extra });
const mark = (id, planeId, points, more = {}) => ({ id, kind: 'distance', planeId, points, label: '', tooth: '', locked: false, ...more });
const onSection = (state, s, across, z) => { const arch = activeArch(state); const { point, outward } = arch.at(s); return fromFlat(jaw, [point[0] + (outward[0] * across), point[1] + (outward[1] * across), z]); };

test('satu gambar per bidang, dan nomor berlanjut di seluruh laporan', () => {
  const state = open([
    mark('a', 'axial', [[20, 20, 10], [30, 20, 10]]), mark('b', 'coronal', [[20, 30, 10], [20, 30, 20]]),
    mark('c', 'axial', [[25, 40, 10], [25, 50, 10]]), mark('d', 'axial', [[25, 40, 15], [25, 50, 15]]),
  ]);
  const figures = planFigures(state);
  assert.deepEqual(figures.map(({ id }) => id), ['pano', 'a', 'b', 'd']);
  assert.deepEqual(figures.map(({ numbers }) => numbers), [{}, { a: 1, c: 2 }, { b: 3 }, { d: 4 }]);
  figures.forEach(({ size, parts }) => { assert.ok(size.width <= PAGE_WIDTH); parts.forEach(({ maximized }) => assert.ok(maximized)); });
});

test('gambar mendekat ke yang diukur, tanpa keluar dari pemindaian', () => {
  const [, small] = planFigures(open([mark('a', 'axial', [[2, 2, 10], [6, 2, 10]])]));
  const [part] = small.parts;
  assert.ok(part.view.zoom > 1);
  assert.equal(part.crosshair[2], 20);
  const [, across] = planFigures(open([mark('a', 'axial', [[1, 40, 10], [79, 40, 10]])]));
  assert.ok(across.parts[0].view.zoom < 1.2, 'ukuran selebar rahang tetap utuh');
  assert.ok(part.view.centre[0] > 12, 'tepi kosong tidak ikut dicetak');
});

test('ukuran di potongan yang sama jadi satu gambar; kalau kurvanya berubah, tetap disebut', () => {
  const state = open();
  const draw = (id, s) => mark(id, 'sections', [onSection(state, s, 0, 10), onSection(state, s, 0, 30)]);
  const figures = planFigures({ ...state, objects: [draw('a', 20), draw('b', 20.3), draw('c', 40)] });
  assert.deepEqual(figures.map(({ id, objects }) => [id, objects.length]), [['pano', 0], ['a', 2], ['c', 1]]);
  assert.equal(figures[1].clean, true, 'potongan dicetak bersama citra aslinya');
  const lost = planFigures({ ...state, objects: [mark('x', 'sections', [onSection(state, 20, 0, 10), onSection(state, 45, 0, 10)], { label: 'Lebar' })] });
  assert.equal(lost.length, 1);
  assert.match(lost[0].text, /tidak tergambar: Lebar: \d/);
});

test('implan: dua bidang sejajar sumbunya, dan yang belum dinilai disebut', () => {
  const implant = { id: 'i', kind: 'implant', tooth: '46', label: '', locked: false, boneChecked: false, ...implantFrom([20, 40, 30], [20, 40, 20]) };
  const state = open([implant]);
  const figure = planFigures(state).at(-1);
  assert.deepEqual(figure.parts.map(({ maximized }) => maximized), ['across', 'along']);
  assert.match(figure.text, /^Ø4,1 × 10 mm\. .*belum dinilai.*belum dilihat.*Simulasi/);
  assert.ok(openPoints(state).length > 0);
});

test('tampilan tersimpan memberi nama pada gambar bidangnya, atau menjadi gambar sendiri', () => {
  const state = open([mark('a', 'axial', [[20, 20, 10], [30, 20, 10]])]);
  const seen = workspaceReducer(state, { type: 'crosshair', index: [50, 50, 20] });
  const view = (id, look) => ({ id, kind: 'keyview', planeId: null, points: [[1, 1, 1]], label: 'Regio 46', look: { ...lookOf(seen), ...look } });
  const named = planFigures({ ...state, objects: [...state.objects, view('k', { layout: 'mpr' })] });
  assert.equal(named.length, 2);
  assert.match(named[1].title, /^Regio 46\. Aksial/);
  const apart = planFigures({ ...state, objects: [...state.objects, view('k', { layout: 'mpr', crosshair: [50, 50, 60] })] });
  assert.deepEqual(apart.map(({ id }) => id), ['pano', 'a', 'k']);
  const jawView = planFigures({ ...state, objects: [...state.objects, { ...view('k', { layout: 'arch', crosshair: [50, 50, 60] }), label: 'Gambaran umum' }] });
  assert.deepEqual(jawView.map(({ id, title }) => [id, title.split('.')[0]]).slice(0, 1), [['pano', 'Gambaran umum']]);
  assert.equal(jawView.length, 2, 'rahang seutuhnya tidak digambar dua kali');
});

test('gambar ukuran tidak tertutup implan; gambar implan tidak dipenuhi ukuran lain', () => {
  const implant = { id: 'i', kind: 'implant', tooth: '46', label: '', boneChecked: true, ...implantFrom([20, 40, 30], [20, 40, 20]) };
  const state = open([mark('a', 'axial', [[20, 20, 10], [30, 20, 10]]), implant]);
  const [pano, plane, plan] = planFigures(state).map((figure) => drawnOn(figure, state.objects).map(({ id }) => id));
  assert.deepEqual([pano, plane, plan], [['i'], ['a'], ['i']]);
});

test('temuan ditulis dengan nama dan hasilnya, dan tidak pernah kosong', () => {
  const at = [[0, 0, 0], [10, 0, 0]];
  assert.deepEqual(findingOf(mark('a', 'axial', at, { label: 'Tinggi tulang', tooth: '46' }), jaw), { teeth: ['46'], title: 'Tinggi tulang', text: '10,0 mm' });
  assert.deepEqual(findingOf({ kind: 'text', points: [at[0]], label: '', condition: 'car', tooth: '36' }, jaw), { teeth: ['36'], title: '', text: 'Karies' }, 'tidak disebut dua kali');
  assert.deepEqual(findingOf({ kind: 'text', points: [at[0]], label: 'Lamina dura utuh' }, jaw), { teeth: [], title: '', text: 'Lamina dura utuh' });
  assert.ok(findingOf({ kind: 'brush', points: at, label: '' }, jaw).text);
});

test('yang dikirim ke server: nomor gambar, rekaman, dan tempatnya di laporan', () => {
  const [, figure] = planFigures(open([mark('a', 'axial', [[20, 20, 10], [30, 20, 10]])]));
  const item = itemOf({ ...figure, findings: figure.findings.map((finding) => ({ ...finding, recordId: 'rekaman-a' })) }, 1, { study: { id: '7' }, volume: jaw });
  assert.deepEqual([item.study_id, item.image_index, item.viewer_type, item.display_order], [7, 1, 'slice', 1]);
  assert.deepEqual(item.structured_findings.map((f) => [f.marker_number, f.annotation_id, f.title, f.description]), [[1, 'rekaman-a', 'Jarak', '10,0 mm']]);
});

test('ukuran yang dibuat saat membandingkan agak miring, dan tetap tergambar di irisan terdekatnya', () => {
  const figures = planFigures(open([mark('a', 'oblique', [[20, 20, 10], [30, 20, 11]]), mark('b', 'oblique', [[20, 20, 10], [30, 30, 20]])]));
  const found = figures.find(({ id }) => id === 'a');
  assert.equal(found.parts[0].maximized, 'coronal');
  assert.ok(!figures.some(({ id }) => id === 'b'), 'terlalu miring untuk satu irisan');
});

/** The same jaw three months earlier, lying 4 mm further to the left. */
const earlier = (state, theirs, more = {}) => comparedOf(state, { state: { objects: theirs, volume: jaw } }, {
  attached: { id: '7|r', study: { id: 7 } }, fit: { turn: UNMOVED.turn, shift: [4, 0, 0] }, back: { turn: UNMOVED.turn, shift: [-4, 0, 0] },
  date: '15 Jul 2025', hereDate: '15 Okt 2025', olderFirst: true, like: 0.9, left: Array.from({ length: 9 }, () => ({ at: [25, 20, 10], mm: 0.2 })), by: 'whole', ...more,
});

test('ukuran yang ada di kedua pemeriksaan tampil berdampingan, yang lama di kiri, dengan satu nomor', () => {
  const state = open([mark('a', 'axial', [[20, 20, 10], [30, 20, 10]], { label: 'Lebar' }), mark('b', 'axial', [[25, 60, 10], [25, 66, 10]])]);
  const compared = earlier(state, [mark('x', 'axial', [[24, 20, 10], [31, 20, 10]])]);
  const figures = planFigures(state, compared);
  assert.deepEqual(figures.map(({ id }) => id), ['pano', 'pair-a', 'b'], 'yang berpasangan tidak diulang sendirian');
  const [, pair] = figures;
  assert.deepEqual(pair.parts.map(({ side, maximized }) => `${side} ${maximized}`), ['there axial', 'here axial']);
  assert.deepEqual([pair.numbers, pair.numbersThere], [{ a: 1 }, { x: 1 }]);
  assert.match(pair.title, /15 Jul 2025 \(kiri\) dan 15 Okt 2025 \(kanan\)/);
  const [row] = comparedRows(compared, jaw, { nameOf: (o) => findingOf(o, jaw), numberOf: () => 1, figureOf: () => 2 });
  assert.deepEqual([row.name, row.older, row.newer, row.change, row.same], ['Lebar', '7,0 mm', '10,0 mm', '+3,0 mm', false]);
  assert.match(comparedNote(compared, jaw), /paling banyak 0,2 mm/);
  assert.match(comparedNote(earlier(state, [mark('x', 'axial', [[24, 20, 10], [31, 20, 10]])], { left: [], like: 0.5 }), jaw), /perlu dilihat sendiri/);
});

test('gambar pasangan yang dilepas tidak meninggalkan nomor, dan tanpa pembanding tidak ada yang berubah', () => {
  const objects = [mark('a', 'axial', [[20, 20, 10], [30, 20, 10]]), mark('b', 'coronal', [[20, 30, 10], [20, 30, 20]])];
  const state = open(objects);
  const figures = planFigures(state, earlier(state, [mark('x', 'axial', [[24, 20, 10], [31, 20, 10]])]));
  assert.deepEqual(renumbered(figures.filter(({ id }) => id !== 'pair-a')).map(({ numbers }) => numbers), [{}, { b: 1 }]);
  assert.deepEqual(planFigures(state, null).map(({ id }) => id), ['pano', 'a', 'b']);
});

test('tampilan banding yang disimpan masuk laporan hanya bersama pembandingnya', () => {
  const look = (stacked) => ({ layout: 'mpr', maximized: null, crosshair: [40, 40, 20], view: { zoom: 1, centre: [80, 80, 40] }, slab: { thicknessMm: 0, mode: 'mean' }, compare: { exam: '7|r', stacked } });
  const view = (id, stacked) => ({ id, kind: 'keyview', planeId: null, points: [[20, 20, 10]], label: 'Implan baru', locked: false, look: look(stacked) });
  const state = open([view('k', true), view('m', false)]);
  assert.deepEqual(planFigures(state).map(({ id }) => id), ['pano']);
  const [, over, both] = planFigures(state, earlier(state, []));
  assert.deepEqual(over.parts.map(({ side, maximized }) => `${side} ${maximized}`), ['over axial', 'over coronal', 'over sagittal']);
  assert.match(over.title, /^Implan baru\. Aksial, Koronal, Sagital\. Ditumpuk\. Hijau: hanya pada 15 Okt 2025/);
  assert.deepEqual([both.parts.length, both.rows, both.parts[0].side, both.parts[3].side], [6, 2, 'there', 'here']);
});

test('sendi rahang: keduanya dalam satu gambar, ukurannya di tabel, dan yang diukur di sampingnya punya gambar sendiri', () => {
  const [w, h] = [80, 80];
  const joint = (id, x, side) => { const at = (dx, dy, dz) => fromFlat(jaw, [(w * x) + dx, (h * 0.6) + dy, 20 + dz]); return { id, kind: 'joint', planeId: null, side, label: '', checked: true, spaces: ['front', 'top', 'back'], points: [at(-6, 0, 0), at(6, 0, 0), at(0, -3, 3), at(0, -4, 4), at(0, 0, 5), at(0, 0, 7), at(0, 3, 3), at(0, 5, 3)] }; };
  const right = joint('r', 0.25, 'right');
  const ruler = (id, off) => ({ id, kind: 'distance', planeId: 'jointRight', label: '', points: [[-2, 1], [3, 1]].map(([dy, dz]) => fromFlat(jaw, [(w * 0.25) + off, (h * 0.6) + dy, 20 + dz])) });
  const figures = planFigures(open([joint('l', 0.75, 'left'), right, ruler('tengah', 0), ruler('samping', 3)]));
  const both = figures.find(({ id }) => id === 'joints');
  assert.deepEqual(both.parts.map(({ maximized }) => maximized), ['jointRight', 'jointLeft', 'poleRight', 'poleLeft']);
  assert.deepEqual(both.findings.map(({ object }) => object.id), ['r', 'l', 'tengah'], 'kanan lebih dulu');
  assert.match(both.findings[0].text, /^Celah depan 1,4 mm, atas 2,0 mm, belakang 2,0 mm; kepala sendi lebih ke depan \(\+17%\); sumbu 0°, lebar 12,0 mm$/);
  assert.equal(figures.find(({ id }) => id === 'samping').parts[0].jointShift, 3);
  assert.match(planFigures(open([{ ...right, checked: false, spaces: [], points: right.points.slice(0, 2) }])).find(({ id }) => id === 'joints').text, /belum semuanya dicek/);
});
