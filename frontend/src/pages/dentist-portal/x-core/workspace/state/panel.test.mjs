import test from 'node:test';
import assert from 'node:assert/strict';
import { extentOf, keepInside, labelAt, placeBar, placeLabels, surfaceOrder, wrapped } from './barPlace.mjs';
import { createWorkspaceState, workspaceReducer } from './workspaceState.mjs';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { buildWindowPresets } from '../volume/windowing.mjs';
import { COPILOT_WIDTH, PANEL_WIDTH, PANELS, panelFromPrefs } from '../panelRegistry.mjs';
import { COMMANDS } from '../toolRegistry.mjs';
import { nameOf } from '../describe.mjs';
import { mainAction, openMatters } from './guidance.mjs';
import { causeOf } from './problem.mjs';
import { matterText } from '../describe.mjs';
import { t } from '../strings.id.mjs';

const volume = createSourceVolume({
  seriesUid: 'seri', dimensions: [40, 40, 40], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], valueRange: [0, 1000],
}, new Uint16Array(64000).fill(20000));
const start = (prefs) => createWorkspaceState({ volume, presets: buildWindowPresets(volume), prefs });
const run = (state, ...actions) => actions.reduce(workspaceReducer, state);
const implant = (id, x) => ({ id, kind: 'implant', tooth: '', points: [[x, 20, 30], [x, 20, 20]], diameter: 4, length: 10, label: '', locked: false, boneChecked: true });

test('satu panel terbuka pada satu waktu; tombol yang sama menutupnya', () => {
  const open = start();
  assert.equal(open.panel, 'case');
  const view = run(open, { type: 'panel', panel: 'view' });
  assert.equal(view.panel, 'view');
  const closed = run(view, { type: 'panel', panel: 'view' });
  assert.equal(closed.panel, null);
  assert.equal(run(closed, { type: 'panel' }).panel, 'view', 'pintasan membuka yang terakhir dipakai');
  assert.equal(run(view, { type: 'panel' }).panel, null);
});

test('panel yang ditutup tidak dibuka paksa oleh apa pun', () => {
  const closed = start({ panel: null, lastPanel: 'info' });
  const objects = [implant('a', 20)];
  const later = run({ ...closed, objects }, { type: 'select', id: 'a', on: 'axial' }, { type: 'focus', id: 'a' }, { type: 'layout', layout: 'arch' });
  assert.equal(later.panel, null);
  assert.equal(run(later, { type: 'panel' }).panel, 'info');
});

test('pilihan panel yang tersimpan, juga dari versi sebelumnya', () => {
  const read = (prefs) => { const { panel, lastPanel, panelWidth } = panelFromPrefs(prefs); return [panel, lastPanel, panelWidth]; };
  assert.deepEqual(read({}), ['case', 'case', 280]);
  assert.deepEqual(read({ inspectorOpen: false }), [null, 'case', 280]);
  assert.deepEqual(read({ inspectorOpen: false, panel: 'info', lastPanel: 'info' }), ['info', 'info', 280]);
  assert.deepEqual(read({ panel: 'assistant', lastPanel: 'assistant' }), [null, 'case', 280], 'panel yang sudah pindah tidak meninggalkan rel kosong');
});

test('copilot berdiri sendiri: tidak menutup panel, dan punya batas lebarnya sendiri', () => {
  const open = run(start(), { type: 'copilot' });
  assert.deepEqual([open.panel, open.copilot, open.copilotWidth], ['case', true, COPILOT_WIDTH.start]);
  assert.equal(run(open, { type: 'copilotWidth', width: 9000 }).copilotWidth, COPILOT_WIDTH.most);
  assert.equal(run(open, { type: 'copilotWidth', width: 300 }).copilotWidth, COPILOT_WIDTH.least);
  assert.equal(run(open, { type: 'copilotWidth', width: 90 }).copilot, false, 'diseret sampai habis: tertutup');
  const wide = run(open, { type: 'copilotWide' });
  assert.deepEqual([wide.copilotWide, run(wide, { type: 'copilot' }, { type: 'copilot' }).copilotWide], [true, false]);
  assert.equal(start({ copilot: true, copilotWidth: 500 }).copilotWidth, 500);
  assert.equal(start({ copilotWidth: 420 }).copilotWidth, null, 'lebar bawaan lama bukan pilihan siapa pun');
  assert.equal(run(start({ copilotWidth: 500 }), { type: 'copilotWidth', width: COPILOT_WIDTH.start }).copilotWidth, null);
  const chosen = run(open, { type: 'copilotModel', model: 'm' }, { type: 'copilotEffort', effort: 'low' });
  assert.deepEqual([open.copilotModel, chosen.copilotModel, start(chosen).copilotEffort], [null, 'm', 'low']);
});

test('lebar panel punya batas, dan panel yang diseret terlalu sempit menutup', () => {
  const open = start({ panelWidth: 320 });
  assert.equal(open.panelWidth, 320);
  assert.equal(start({ panelWidth: 'lebar' }).panelWidth, PANEL_WIDTH.start);
  assert.equal(run(open, { type: 'panelWidth', width: 9000 }).panelWidth, PANEL_WIDTH.most);
  assert.equal(run(open, { type: 'panelWidth', width: 200 }).panelWidth, PANEL_WIDTH.least);
  const closed = run(open, { type: 'panelWidth', width: 200, from: 320 }, { type: 'panelWidth', width: 90, from: 320 });
  assert.deepEqual([closed.panel, closed.panelWidth], [null, 320], 'dibuka lagi dengan lebar semula');
});

test('lencana: angka untuk batas yang dilanggar, titik untuk yang belum dinilai, hilang kalau tidak ada', () => {
  const { badge } = PANELS.find(({ id }) => id === 'case');
  const upper = (object) => ({ ...object, points: [object.points[1], object.points[0]] }); // no nerve to assess in the upper jaw
  assert.equal(badge(start()), null);
  assert.equal(badge({ ...start(), layout: 'mpr', proposal: null, objects: [upper(implant('a', 10))] }), null);
  assert.equal(badge({ ...start(), proposal: null, objects: [{ ...upper(implant('a', 10)), boneChecked: false }] }), 0);
  assert.equal(badge({ ...start(), proposal: null, objects: [upper(implant('a', 10)), upper(implant('b', 15))] }), 2);
});

test('setiap panel dan perintah punya nama', () => {
  PANELS.forEach(({ id }) => assert.ok(t.panels[id], id));
  COMMANDS.forEach(({ id }) => assert.ok(t.commands[id]?.[0], id));
  ['scan', 'picture'].forEach((where) => {
    const keys = COMMANDS.filter(({ only }) => !only || only === where).map(({ key }) => key);
    assert.equal(new Set(keys).size, keys.length, 'satu tombol, satu arti di satu jenis citra');
  });
});

test('nama objek tidak bergantung pada salinan mana yang ditanyakan', () => {
  const objects = [{ id: '1', kind: 'distance' }, { id: '2', kind: 'distance' }];
  assert.equal(nameOf({ ...objects[1] }, objects), 'Jarak 2');
});

/* ---- where the bar goes ---- */

const stage = { width: 1000, height: 600 };
const bar = { width: 300, height: 60 };
const overlaps = (at, box) => at.left < box.right && at.left + bar.width > box.left && at.top < box.bottom && at.top + bar.height > box.top;
const inside = (at) => at.left >= 0 && at.top >= 0 && at.left + bar.width <= stage.width && at.top + bar.height <= stage.height;

test('bar tidak pernah menutupi objeknya dan tidak keluar dari citra', () => {
  for (let x = 0; x <= 1000; x += 50) {
    for (let y = 0; y <= 600; y += 50) {
      for (const [w, h] of [[10, 10], [60, 200], [400, 20]]) {
        const box = { left: x, top: y, right: x + w, bottom: y + h };
        const at = placeBar({ box, pane: { top: 0, bottom: 600 }, stage, bar });
        assert.ok(inside(at), `${x},${y}`);
        assert.ok(at.docked || !overlaps(at, box), `${x},${y} ${w}x${h}`);
      }
    }
  }
});

test('bar tetap di citra objeknya selama muat, baru pindah ke samping', () => {
  const lower = { top: 300, bottom: 600 };
  const box = { left: 500, top: 320, right: 520, bottom: 380 };
  assert.ok(placeBar({ box, pane: lower, stage, bar }).top >= 380, 'di bawah objek, bukan di citra atasnya');
  const tall = { left: 500, top: 310, right: 540, bottom: 590 };
  assert.ok(placeBar({ box: tall, pane: lower, stage, bar }).left >= 540);
  assert.equal(placeBar({ box: null, stage, bar }).docked, true);
});

test('bar yang diseret tetap utuh di dalam citra', () => {
  assert.deepEqual(keepInside({ left: 200, top: 100 }, { stage, bar }), { left: 200, top: 100 });
  for (const at of [{ left: -500, top: -500 }, { left: 5000, top: 5000 }]) assert.ok(inside(keepInside(at, { stage, bar })));
});

test('tempat bar diingat, dan yang tidak masuk akal diabaikan', () => {
  assert.deepEqual(start({ barAt: { x: 0.2, y: 0.9 } }).barAt, { x: 0.2, y: 0.9 });
  for (const barAt of [undefined, 'kiri', { x: 2, y: 0 }, { x: 0.5 }, { x: null, y: 0 }]) assert.equal(start({ barAt }).barAt, null);
  const put = run(start(), { type: 'barAt', at: { x: 0.5, y: 0.1 } });
  assert.deepEqual(put.barAt, { x: 0.5, y: 0.1 });
  assert.equal(run(put, { type: 'barAt', at: null }).barAt, null);
});

test('citra tempat objek diklik didahulukan', () => {
  assert.deepEqual(surfaceOrder(['axial', 'pano', 'section0'], 'pano'), ['pano', 'section0', 'axial']);
  assert.deepEqual(surfaceOrder(['axial', 'pano', 'section-1', 'section0'], null)[0], 'section0');
});

test('luas objek di citra: hanya kalau memang ada di irisan itu', () => {
  const view = { surface: { near: 0.5 }, toScreen: ([x, y, z]) => [x * 10, y * 10, z], size: { width: 400, height: 400 } };
  const line = { kind: 'distance', points: [[2, 3, 0], [6, 9, 0]] };
  assert.deepEqual(extentOf({ ...line, kind: 'line' }, view), { left: 20 - Math.hypot(40, 60) / 2, top: 30 - Math.hypot(40, 60) / 2, right: 60 + Math.hypot(40, 60) / 2, bottom: 90 + Math.hypot(40, 60) / 2 }, 'acuan kalibrasi sering berupa bola');
  const measured = extentOf(line, view);
  assert.deepEqual([measured.left, measured.top, measured.bottom], [20, 30, 90]);
  assert.ok(measured.right > 100 && measured.right < 120, 'angkanya ikut dihitung');
  assert.equal(extentOf({ ...line, points: [[2, 3, 4], [6, 9, 4]] }, view), null, 'irisan lain');
  assert.equal(extentOf({ ...line, points: [[52, 3, 0], [56, 9, 0]] }, view), null, 'di luar layar');
  assert.equal(extentOf(line, { ...view, surface: { curved: true } }), null, 'panoramik tidak menampilkan ukuran');
  const across = extentOf({ kind: 'implant', diameter: 4, points: [[20, 20, 5], [20, 20, -5]] }, view);
  assert.ok(Math.abs(across.right - across.left - 40) < 1, 'potongan melintang implan 4 mm');
  const upright = { kind: 'implant', diameter: 4, points: [[20, 20, 0], [20, 30, 0]] };
  const crown = [[16, 12, -1], [24, 12, 1], [20, 20, 0]];
  assert.equal(Math.round(extentOf({ ...upright, tops: [crown] }, view).top), 120, 'mahkotanya ikut dihindari');
  assert.equal(extentOf({ ...upright, tops: [crown.map(([x, y]) => [x, y, 9])] }, view).top, extentOf(upright, view).top, 'yang tidak tampak di irisan ini tidak');
  const nerve = { kind: 'nerve', points: [[5, 5, 0], [30, 30, 0], [35, 5, 9]] };
  const seen = extentOf(nerve, { ...view, here: [31, 31, 0] });
  assert.ok(seen.left < 300 && seen.right > 300 && seen.right - seen.left < 60, 'hanya titik yang sedang dilihat');
});

test('saraf yang baru satu titik disebut dengan sisinya', () => {
  const nerve = { id: 'n', kind: 'nerve', side: 'left', points: [[1, 2, 3]], unchecked: [], diameter: 3 };
  const state = { objects: [nerve], volume: { flat: false }, proposal: null, localPlan: null, layout: 'arch', limits: {} };
  assert.deepEqual(openMatters(state).map((matter) => matterText(matter, state)), ['Saraf kiri baru satu titik.']);
});

test('one screen has one main action: what is still missing there, else the report', () => {
  const at = (layout, kinds = [], more = {}) => ({ objects: kinds.map((kind, i) => ({ id: `o${i}`, kind })), selectedId: null, layout, volume: { flat: false }, ...more });
  assert.equal(mainAction(at('mpr')), 'report');
  assert.equal(mainAction(at('arch')), 'implant');
  assert.equal(mainAction(at('implant', ['implant'])), 'report');
  assert.equal(mainAction(at('tmj')), 'joint');
  assert.equal(mainAction(at('tmj', ['joint'])), 'report');
  assert.equal(mainAction(at('arch'), { readOnly: true }), 'report');
  assert.equal(mainAction(at('mpr', [], { calibrating: {} })), 'scale');
  const review = (role, status) => mainAction(at('mpr', [], { panel: 'approval' }), { readOnly: role === 'supervisor', approval: { role, submission: status && { status } } });
  assert.equal(review('supervisor', 'pending'), 'approval');
  assert.equal(review('supervisor', 'approved'), 'report');
  assert.equal(review('student', null), 'approval');
  assert.equal(review('student', 'pending'), 'report');
});

test('a failure is told in words to act on, never as a raw error', () => {
  assert.match(causeOf(new Error('Network Error')), /koneksi internet/);
  assert.match(causeOf(Object.assign(new Error('x'), { status: 500 })), /kode 500/);
  assert.match(causeOf({ response: { status: 401 } }), /Masuk lagi/);
  assert.match(causeOf({ response: { status: 403 } }), /izin/);
  assert.match(causeOf({ response: { status: 404 } }), /tidak ditemukan/);
});

test('kata di samping gambar utuh, di dalam citra, dan tidak saling menutupi', () => {
  const widthOf = (text) => text.length * 7;
  assert.deepEqual(wrapped('Gigi 26, Ujung akar menempel di dasar sinus', 170, widthOf), ['Gigi 26, Ujung akar', 'menempel di dasar sinus']);
  assert.equal(wrapped('satu kata yang sangatpanjangsekalitanpaspasi', 60, widthOf).join(' '), 'satu kata yang sangatpanjangsekalitanpaspasi');
  const size = { width: 160, height: 37 };
  const arrow = (id, x) => { const points = [[x, 100], [x, 150]]; return { id, points, lines: [points], wanted: labelAt('arrow', points, size), ...size }; };
  const room = { left: 4, top: 4, right: 300, bottom: 400 };
  const marks = [arrow('a', 90), arrow('b', 110), arrow('c', 250)];
  const places = Object.values(placeLabels(marks, room)).map(({ at: [x, y] }) => ({ left: x - 80, right: x + 80, top: y - 18.5, bottom: y + 18.5 }));
  assert.equal(places.length, 3);
  places.forEach((one, i) => {
    assert.ok(one.left >= room.left && one.right <= room.right && one.top >= room.top && one.bottom <= room.bottom);
    places.slice(i + 1).forEach((other) => assert.ok(one.right <= other.left || other.right <= one.left || one.bottom <= other.top || other.bottom <= one.top));
  });
  const crowd = Array.from({ length: 12 }, (_, i) => arrow(`k${i}`, 90 + (i * 9)));
  const calm = placeLabels(crowd, room);
  assert.ok(Object.keys(calm).length < 12, 'yang tidak muat di dekat gambarnya tidak tampil');
  const hidden = crowd.find(({ id }) => !calm[id]);
  assert.ok(placeLabels(crowd, room, [], [hidden.id])[hidden.id], 'tetapi tampil saat ditunjuk');
  const [tail] = marks[0].points;
  const [, y] = labelAt('arrow', marks[0].points, { width: 160, height: 80 });
  assert.ok(y + 40 <= tail[1], 'kata yang tinggi berhenti sebelum pangkal panah');
});
