import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { buildWindowPresets } from '../volume/windowing.mjs';
import { fromFlat } from '../volume/arch.mjs';
import { createWorkspaceState, lookOf, workspaceReducer } from './workspaceState.mjs';
import { activeArch, implantFrom } from './plan.mjs';
import { drawnOn, findingOf, openPoints, PAGE_WIDTH, planFigures } from './figures.mjs';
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
