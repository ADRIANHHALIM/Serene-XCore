import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { createRadiograph } from '../volume/radiograph.mjs';
import { painted } from '../volume/mask.mjs';
import { buildWindowPresets } from '../volume/windowing.mjs';
import { createWorkspaceState, workspaceReducer } from '../state/workspaceState.mjs';
import { createHands } from './hands.mjs';

const size = [80, 80, 60];
const scan = createSourceVolume({ seriesUid: '1.2.840.99999.7', dimensions: size, spacing: [0.5, 0.5, 0.5], origin: [0, 0, 0], direction: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], valueRange: [0, 65535] }, Uint16Array.from({ length: 80 * 80 * 60 }, (_, i) => (i * 37) % 65536));
// An arch around the middle of the scan, open to the back.
const arch = [[6, 34], [9, 18], [20, 8], [31, 18], [34, 34]].map(([x, y]) => [x, y, 15]);
const mine = { id: 'milik-dokter', kind: 'distance', planeId: 'axial', points: [[10, 10, 15], [15, 10, 15]], label: 'Budi Santoso', locked: false };

const ballAt = (volume, point) => painted(null, volume, [point], 3, 1);

/** Stands in for what takes a worker or a graphics card: a ball for an edge, and two joints where the scan has none. */
const joint = (x) => ({ points: [[x - 4, 20, 25], [x + 4, 20, 25], [x, 18, 28], [x, 16, 29], [x, 22, 28], [x, 25, 29]], spaces: ['front', 'back'] });
const enginesFor = (volume) => ({
  segmenter: () => ({ find: async (point) => ({ sure: true, level: 3, first: 1, last: 6, mask: ballAt(volume, point) }), shape: async (level) => painted(null, volume, [[20, 20, 15]], level, 1) }),
  finder: () => ({ at: async ([x]) => (x < 38 ? joint(x) : null), spaces: async ([a, b]) => ({ ...joint((a[0] + b[0]) / 2), points: [a, b], spaces: [] }), both: async () => [joint(8), joint(32)] }),
  solid: () => ({ take: () => ({ url: 'data:image/jpeg;base64,M0Q=', width: 900, height: 900 }) }),
});

function workspace(volume = scan, extra = { proposal: arch }, seen = {}, around = () => ({})) {
  let state = createWorkspaceState({ volume, presets: buildWindowPresets(volume), ...extra });
  const dispatch = (action) => { state = workspaceReducer(state, action); };
  if (!volume.flat) dispatch({ type: 'add', object: mine });
  const act = createHands({ desk: () => ({ state, dispatch, ...around(state) }), engines: enginesFor(volume), paint: () => 'QUJD', ...seen });
  const call = async (name, args = {}, signal = null) => { const { sent, about } = await act(name, args, signal); return { ...sent, about, value: sent.error ? null : JSON.parse(sent.text) }; };
  return { call, dispatch, get state() { return state; } };
}

test('draf diukur aplikasi di tempat yang dilihat, dan belum menjadi milik kasus', async () => {
  const work = workspace();
  const seen = await work.call('look', { view: 'axial' });
  assert.equal(seen.image, 'QUJD');
  const { widthPx } = seen.value;
  // The whole slice is 40 mm wide, so a quarter of the picture is 10 mm.
  const { value, about, image } = await work.call('draw', { picture: seen.value.picture, kind: 'distance', points: [[widthPx / 4, 300], [widthPx / 2, 300]] });
  assert.equal(value.value, '10,0 mm');
  assert.ok(Math.abs((seen.value.mmPerPx * widthPx) - 40) < 0.1);
  assert.deepEqual(work.state.objects.map(({ id }) => id), [mine.id]);
  assert.equal(work.state.proposals[0].id, about);
  assert.equal(image, 'QUJD', 'agent melihat hasil gambarnya');
  assert.equal(work.state.past.length, 1, 'mengurungkan tidak menyentuh draf');
});

test('gambar yang diperbesar dan digeser tetap kembali ke tempat yang sama', async () => {
  const work = workspace();
  const { value: near } = await work.call('look', { view: 'coronal', zoom: 4 });
  const { value } = await work.call('draw', { picture: near.picture, kind: 'distance', points: [[0, 100], [near.widthPx, 100]] });
  assert.equal(value.value, '10,0 mm');
  const { value: next } = await work.call('look', { view: 'coronal', offsetMm: 2 });
  assert.notEqual(next.slice, near.slice);
});

test('draf diterima menjadi objek biasa yang terpilih, atau dibuang tanpa bekas', async () => {
  const work = workspace();
  const { value: { picture } } = await work.call('look', { view: 'axial' });
  const first = await work.call('draw', { picture, kind: 'ellipse', points: [[100, 100], [200, 180]], finding: 'Karies', tooth: '36' });
  const second = await work.call('draw', { picture, kind: 'arrow', points: [[100, 100], [200, 180]] });
  assert.equal(work.state.proposals[0].condition, 'car');
  work.dispatch({ type: 'adopt', ids: [first.about] });
  assert.equal(work.state.objects.at(-1).id, first.about);
  assert.equal(work.state.selectedId, first.about);
  work.dispatch({ type: 'discard', id: second.about });
  assert.deepEqual(work.state.proposals, []);
  work.dispatch({ type: 'undo' });
  assert.deepEqual(work.state.objects.map(({ id }) => id), [mine.id]);
});

test('objek dokter hanya bisa diusulkan untuk dihapus, dan pengenalnya tidak pernah keluar', async () => {
  const work = workspace();
  const { text, value } = await work.call('read_case');
  assert.ok(!/milik-dokter|1\.2\.840/.test(text));
  assert.ok(value.items.some(({ name }) => name === mine.label), 'catatan dokter ikut dibaca');
  const { ref } = value.items.find(({ name }) => name === mine.label);
  const { value: gone } = await work.call('erase', { ref });
  assert.deepEqual([gone.draft, gone.removes, gone.name], [true, ref, `Hapus ${mine.label}`]);
  assert.equal(work.state.objects.length, 1, 'baru usulan');
  assert.equal((await work.call('erase', { ref })).value.ref, gone.ref, 'usulan yang sama, bukan yang kedua');
  assert.deepEqual((await work.call('erase', { ref: gone.ref })).value, { erased: gone.ref });
  const { value: { picture } } = await work.call('look', { view: 'axial' });
  const drawn = await work.call('draw', { picture, kind: 'arrow', points: [[1, 1], [90, 90]] });
  assert.deepEqual((await work.call('erase', { ref: drawn.value.ref })).value, { erased: drawn.value.ref });
  assert.deepEqual(work.state.proposals, []);
});

test('implan dari potongan melintang memakai ukuran yang ada dan langsung diperiksa', async () => {
  const work = workspace();
  const { value: seen } = await work.call('look', { view: 'section', tooth: '44' });
  assert.equal(seen.toothLower, '44');
  const [x, y] = [seen.widthPx / 2, seen.heightPx / 2];
  const { value } = await work.call('draw', { picture: seen.picture, kind: 'implant', points: [[x, y - 100], [x, y + 150]], length: 8 });
  assert.equal(value.tooth, '44');
  assert.match(value.value, /8/);
  assert.equal(value.verdict, 'belum dinilai', 'tanpa saraf yang dilacak belum bisa dinilai');
  assert.equal((await work.call('draw', { picture: seen.picture, kind: 'implant', points: [[x, y - 100], [x, y + 150]], length: 8.7 })).error, true);
});

test('panoramik hanya untuk melihat, dan titik di sana membawa ke potongan melintangnya', async () => {
  const work = workspace();
  const { value: seen } = await work.call('look', { view: 'panoramic' });
  const { upper, lower } = seen.teethAboutAtX;
  assert.ok(lower['44'] < lower['41'] && lower['41'] < lower['31'] && lower['31'] < lower['34'], 'kanan pasien di kiri citra');
  assert.ok(upper['14'] < upper['24']);
  const { value: there } = await work.call('look', { view: 'section', point: { picture: seen.picture, x: lower['34'], y: seen.heightPx / 2 } });
  assert.equal(there.toothLower, '34', 'letak yang disebut membawa ke gigi itu');
  const { value: close } = await work.call('look', { view: 'panoramic', tooth: '34', zoom: 3 });
  assert.ok(Math.abs(close.teethAboutAtX.lower['34'] - (close.widthPx / 2)) * close.mmPerPx < 0.5, 'juga saat diperbesar');
  assert.match((await work.call('draw', { picture: seen.picture, kind: 'distance', points: [[10, 10], [50, 10]] })).text, /section/);
  const { value } = await work.call('look', { view: 'section', point: { picture: seen.picture, x: seen.widthPx / 4, y: seen.heightPx / 2 } });
  assert.ok(value.toothLower.startsWith('4'), value.toothLower);
});

test('permintaan yang keliru dijelaskan, bukan menggagalkan percakapan', async () => {
  const work = workspace(scan, {});
  assert.match((await work.call('look', { view: 'section' })).text, /Garis rahang/);
  assert.match((await work.call('look', { view: 'photo' })).text, /axial/);
  assert.match((await work.call('draw', { picture: 'p9', kind: 'arrow', points: [[1, 1], [2, 2]] })).text, /look/);
  const { value: { picture } } = await work.call('look', { view: 'axial' });
  assert.match((await work.call('draw', { picture, kind: 'angle', points: [[1, 1], [2, 2]] })).text, /3 titik/);
  assert.match((await work.call('draw', { picture, kind: 'arrow', points: [[1, 1], [9000, 2]] })).text, /di luar/);
  assert.equal(work.state.proposals.length, 0);
});

test('di foto, ukuran mengikuti skala, dan implan menunggu fotonya dikalibrasi', async () => {
  const info = { width: 400, height: 300, bytesPerPixel: 1, seriesUid: '1.2.3', modality: 'IO', valueRange: [0, 255], window: [0, 65535] };
  const work = workspace(createRadiograph(info, new Uint8Array(400 * 300)), {});
  const { value: { picture, widthPx } } = await work.call('look', { view: 'photo', brightness: 'caries' });
  const half = [[0, 50], [widthPx / 2, 50]];
  assert.equal((await work.call('draw', { picture, kind: 'distance', points: half })).value.value, '200 px');
  assert.match((await work.call('draw', { picture, kind: 'implant', points: half })).text, /skala/);
  assert.match((await work.call('look', { view: 'photo', tooth: '36' })).text, /tidak diketahui/);
});

test('buatan dokter hanya berganti saat penggantinya diterima, dalam satu langkah yang bisa diurungkan', async () => {
  const work = workspace();
  const { ref } = (await work.call('read_case')).value.items.find(({ name }) => name === mine.label);
  const { value: { picture } } = await work.call('look', { view: 'axial' });
  assert.equal((await work.call('draw', { picture, kind: 'arrow', ref, points: [[1, 1], [90, 90]] })).error, true, 'jenis lain bukan pengganti');
  const { value, about } = await work.call('draw', { picture, kind: 'distance', ref, points: [[300, 300], [900, 300]] });
  assert.equal(value.replaces, ref);
  assert.deepEqual(work.state.objects, [mine]);
  work.dispatch({ type: 'adopt', ids: [about] });
  const [now, ...others] = work.state.objects;
  assert.deepEqual([now.id, now.label, others.length, 'replaces' in now], [mine.id, mine.label, 0, false]);
  assert.notDeepEqual(now.points, mine.points);
  work.dispatch({ type: 'undo' });
  assert.deepEqual(work.state.objects, [mine]);

  work.dispatch({ type: 'update', id: mine.id, patch: { locked: true } });
  assert.match((await work.call('draw', { picture, kind: 'distance', ref, points: [[1, 1], [90, 90]] })).text, /dikunci/);
});

test('draf yang digambar ulang tetap satu draf dengan nama yang sama', async () => {
  const work = workspace();
  const { value: { picture } } = await work.call('look', { view: 'coronal' });
  const first = await work.call('draw', { picture, kind: 'distance', points: [[300, 300], [600, 300]], note: 'Lebar tulang' });
  const again = await work.call('draw', { picture, kind: 'distance', ref: first.value.ref, points: [[300, 300], [900, 300]] });
  assert.equal(again.value.ref, first.value.ref);
  assert.equal(work.state.proposals.length, 1);
  assert.equal(work.state.proposals[0].label, 'Lebar tulang');
  assert.notEqual(again.value.value, first.value.value);
});

test('saraf dilacak dari beberapa potongan, belum dianggap diperiksa, dan ikut menilai draf implan', async () => {
  const work = workspace();
  const trace = [];
  for (const tooth of ['44', '42', '43']) {
    const { value: seen } = await work.call('look', { view: 'section', tooth }); // eslint-disable-line no-await-in-loop
    trace.push({ picture: seen.picture, x: seen.widthPx / 2, y: seen.heightPx * 0.8 });
  }
  const { value, about } = await work.call('draw', { kind: 'nerve', trace });
  const nerve = work.state.proposals.find(({ id }) => id === about);
  assert.equal(value.draft, true);
  assert.deepEqual(nerve.unchecked, [0, 1, 2]);
  const { value: seen } = await work.call('look', { view: 'section', tooth: '43' });
  const at = [seen.widthPx / 2, seen.heightPx * 0.8];
  const implant = await work.call('draw', { picture: seen.picture, kind: 'implant', points: [[at[0], at[1] - 250], at], length: 8 });
  assert.ok(implant.value.checks.some(({ what, value: mm }) => /saraf/.test(what) && mm), JSON.stringify(implant.value.checks));
  // The other canal is another proposal; the same side is the same one again.
  await work.call('draw', { kind: 'nerve', trace: trace.slice(0, 2) });
  assert.equal(work.state.proposals.filter(({ kind }) => kind === 'nerve').length, 1);
});

test('volume ditandai dari satu titik atau batas per irisan, dan bisa ditambah', async () => {
  const work = workspace();
  const { value: seen } = await work.call('look', { view: 'axial' });
  const middle = [seen.widthPx / 2, seen.heightPx / 2];
  const { value, about } = await work.call('segment', { picture: seen.picture, points: [middle], note: 'Kista' });
  assert.match(value.value, /cm³|mm³/);
  assert.equal(value.edgeClear, true);
  const before = work.state.proposals[0].mask.count;
  await work.call('segment', { picture: seen.picture, points: [[middle[0] + 200, middle[1]]], ref: value.ref });
  assert.equal(work.state.proposals.length, 1);
  assert.ok(work.state.proposals[0].mask.count > before);
  work.dispatch({ type: 'adopt', ids: [about] });
  assert.equal(work.state.objects.at(-1).label, 'Kista');
  const outline = await work.call('segment', { picture: seen.picture, points: [[200, 200], [500, 200], [500, 500], [200, 500]] });
  assert.equal(outline.error, undefined);
  assert.equal(work.state.proposals[0].keys.at.length, 1);
});

test('potongan bebas melewati garis yang ditunjuk, dan ukurannya tetap benar', async () => {
  const work = workspace();
  const { value: flat } = await work.call('look', { view: 'axial' });
  const line = { picture: flat.picture, from: [300, 300], to: [900, 900] };
  const { value: cut } = await work.call('look', { view: 'cut', line });
  const { value: along } = await work.call('draw', { picture: flat.picture, kind: 'distance', points: [line.from, line.to] });
  const { points: [a, b] } = work.state.proposals[0];
  const { value: across } = await work.call('draw', { picture: cut.picture, kind: 'distance', points: [[0, cut.heightPx / 2], [cut.widthPx, cut.heightPx / 2]] });
  const drawn = work.state.proposals[1];
  assert.equal(drawn.planeId, 'oblique');
  // The middle row of the cut lies on the line itself.
  const off = (p) => Math.abs(((b[0] - a[0]) * (p[1] - a[1])) - ((b[1] - a[1]) * (p[0] - a[0]))) / Math.hypot(b[0] - a[0], b[1] - a[1]);
  drawn.points.forEach((p) => { assert.ok(off(p) < 0.1, String(off(p))); assert.ok(Math.abs(p[2] - a[2]) < 0.1); });
  assert.ok(along.value && across.value);
  assert.match((await work.call('look', { view: 'cut' })).text, /line/);
});

test('nilai abu dibaca dari pemindaian, di titik atau sepanjang garis', async () => {
  const work = workspace();
  const { value: { picture } } = await work.call('look', { view: 'axial' });
  assert.equal((await work.call('probe', { picture, points: [[300, 300]] })).value.values.length, 1);
  const { values } = (await work.call('probe', { picture, points: [[300, 300], [600, 300]], along: true })).value;
  assert.equal(values.length, 40);
  assert.ok(values.every(Number.isFinite));
});

test('gambar diperlihatkan titik demi titik sebelum drafnya ada, dan berhenti berarti tidak jadi', async () => {
  const shown = [];
  const control = new AbortController();
  const work = workspace(scan, { proposal: arch }, { perform: async (what) => { shown.push({ ...what, before: work.state.proposals.length }); }, follow: (what) => shown.push(what) });
  const { value: { picture } } = await work.call('look', { view: 'axial' });
  assert.equal(shown[0].planeId, 'axial');
  await work.call('draw', { picture, kind: 'distance', points: [[300, 300], [600, 300]] });
  const [, line] = shown;
  assert.equal(line.before, 0, 'draf baru ada sesudah diperlihatkan');
  assert.deepEqual(line.points, work.state.proposals[0].points);
  assert.equal(line.look.window, undefined, 'kecerahan layar tetap milik dokter');
  control.abort();
  assert.equal((await work.call('draw', { picture, kind: 'distance', points: [[300, 300], [600, 300]] }, control.signal)).error, true);
  assert.equal(work.state.proposals.length, 1);
});

test('draf yang diterima atau dibuang saat sedang digambar ulang tidak menjadi dua objek', async () => {
  let meanwhile = () => {};
  const work = workspace(scan, { proposal: arch }, { perform: async () => meanwhile() });
  const { value: { picture } } = await work.call('look', { view: 'axial' });
  const { value: { ref } } = await work.call('draw', { picture, kind: 'distance', points: [[300, 300], [600, 300]] });
  const { id } = work.state.proposals[0];
  meanwhile = () => work.dispatch({ type: 'adopt', ids: [id] });
  await work.call('draw', { picture, kind: 'distance', ref, points: [[300, 300], [700, 300]] });
  const [again] = work.state.proposals;
  assert.notEqual(again.id, id);
  assert.equal(again.replaces, id);
  meanwhile = () => {};
  work.dispatch({ type: 'adopt', ids: [again.id] });
  assert.equal(work.state.objects.filter((object) => object.id === id).length, 1);
  assert.equal(work.state.objects.length, 2, 'milik dokter dan satu garis');

  const { value: { ref: other } } = await work.call('draw', { picture, kind: 'distance', points: [[300, 500], [600, 500]] });
  meanwhile = () => work.dispatch({ type: 'discard' });
  await work.call('draw', { picture, kind: 'distance', ref: other, points: [[300, 500], [650, 500]] });
  assert.equal(work.state.proposals.length, 1);
  assert.equal(work.state.proposals[0].replaces, undefined);
});

test('banyak draf diterima atau ditolak sekaligus, dan satu kali urung mengembalikannya', async () => {
  const work = workspace();
  const { value: { picture } } = await work.call('look', { view: 'axial' });
  for (const y of [300, 400, 500]) await work.call('draw', { picture, kind: 'distance', points: [[300, y], [600, y]] });
  const drafts = work.state.proposals;
  const ids = drafts.map(({ id }) => id);
  const before = work.state.objects;
  const { crosshair } = work.state;
  work.dispatch({ type: 'adopt', ids });
  assert.deepEqual([work.state.objects.length - before.length, work.state.proposals.length, work.state.past.length], [3, 0, 2]);
  assert.deepEqual(work.state.crosshair, crosshair, 'layar tidak dibawa ke mana-mana');
  work.dispatch({ type: 'undo' });
  assert.deepEqual([work.state.objects, work.state.proposals], [before, drafts]);
  work.dispatch({ type: 'redo' });
  assert.deepEqual([work.state.objects.length - before.length, work.state.proposals.length], [3, 0]);
  work.dispatch({ type: 'undo' });
  work.dispatch({ type: 'clear', ids });
  assert.deepEqual([work.state.objects, work.state.proposals], [before, []]);
  work.dispatch({ type: 'undo' });
  assert.deepEqual(work.state.proposals, drafts, 'yang ditolak juga kembali');
});

const scanImplant = { id: 'implan-dokter', kind: 'implant', planeId: null, points: [[20, 9, 12], [20, 9, 4]], diameter: 4.1, length: 8, tooth: '41', label: '', locked: false, boneChecked: true };

test('garis rahang diusulkan sebagai draf, selisihnya diukur, dan panoramiknya bisa dilihat dulu', async () => {
  const shown = [];
  const work = workspace(scan, { proposal: arch }, { paint: (taken) => { shown.push(taken); return 'QUJD'; } });
  const { value: { items } } = await work.call('read_case');
  assert.deepEqual([items[0].kind, items[0].automatic], ['Garis rahang', true]);
  const { value: seen } = await work.call('look', { view: 'axial' });
  const at = ([x, y]) => [(x / 40) * seen.widthPx, (y / 40) * seen.heightPx];
  // The same line 3 mm further in, given from the patient's left to the right.
  const line = [[9, 34], [12, 20], [20, 11], [28, 20], [31, 34]];
  const { value, about } = await work.call('draw', { picture: seen.picture, kind: 'arch', points: [...line].reverse().map(at), midline: { picture: seen.picture, x: at([20, 11])[0], y: at([20, 11])[1] } });
  assert.deepEqual([value.draft, value.replaces, work.state.objects.some(({ kind }) => kind === 'arch')], [true, items[0].ref, false]);
  assert.ok(value.apartFromPresentMm.average > 1.5 && value.apartFromPresentMm.most < 5, JSON.stringify(value.apartFromPresentMm));
  assert.ok(work.state.proposals[0].points[0][0] < work.state.proposals[0].points.at(-1)[0], 'dari kanan pasien, seperti garis lain');
  const now = await work.call('look', { view: 'panoramic' });
  const then = await work.call('look', { view: 'panoramic', ref: value.ref });
  assert.notDeepEqual(then.value.teethAboutAtX, now.value.teethAboutAtX, 'panoramik mengikuti drafnya');
  // What is drawn on a section along that line comes back on the same section, not on the one of the line in use.
  const { value: section } = await work.call('look', { view: 'section', ref: value.ref, tooth: '34' });
  const centre = shown.at(-1).toWorld([100, 100]);
  await work.call('draw', { picture: section.picture, kind: 'distance', points: [[100, 100], [200, 100]] });
  assert.deepEqual(shown.at(-1).toWorld([100, 100]), centre);
  assert.match((await work.call('draw', { picture: seen.picture, kind: 'arch', points: line.slice(0, 2).map(at) })).text, /3 titik/);
  assert.match((await work.call('draw', { picture: (await work.call('look', { view: 'coronal' })).value.picture, kind: 'arch', points: line.map(at) })).text, /aksial/);

  work.dispatch({ type: 'adopt', ids: [about] });
  const [own] = work.state.objects.filter(({ kind }) => kind === 'arch');
  assert.equal(own.id, 'arch', 'satu garis per pemindaian, selalu dengan nama itu');
  assert.ok(Math.abs(own.midline - (own.midline > 0 ? own.midline : 0)) < 1e-9 && own.midline > 20, String(own.midline));
  const again = await work.call('draw', { picture: seen.picture, kind: 'arch', points: arch.map(([x, y]) => at([x, y])) });
  work.dispatch({ type: 'adopt', ids: [again.about] });
  assert.equal(work.state.objects.filter(({ kind }) => kind === 'arch').length, 1);
  assert.ok(work.state.objects.find(({ id }) => id === 'arch').midline > 20, 'garis tengahnya tetap di tempat yang sama');
  work.dispatch({ type: 'undo' });
  assert.deepEqual(work.state.objects.find(({ id }) => id === 'arch').points, own.points);
});

test('sendi rahang dicari keduanya, satu dari titiknya, atau dari dua kutubnya', async () => {
  const work = workspace();
  const { value: both, about } = await work.call('draw', { kind: 'joint' });
  assert.deepEqual(both.drafts.map(({ name, value }) => [name, value]), [['Sendi kanan', '2,2/–/3,2 mm'], ['Sendi kiri', '2,2/–/3,2 mm']]);
  assert.equal(about.length, 2);
  const { value: seen } = await work.call('look', { view: 'axial' });
  const [x, y] = [seen.widthPx * 0.2, seen.heightPx / 2];
  const { value: one } = await work.call('draw', { picture: seen.picture, kind: 'joint', points: [[x, y]] });
  assert.equal(one.ref, both.drafts[0].ref, 'sisi yang sama tetap satu draf');
  await work.call('draw', { picture: seen.picture, kind: 'joint', points: [[x, y], [x + 200, y]] });
  assert.equal(work.state.proposals.filter(({ kind }) => kind === 'joint').length, 2);
  assert.match((await work.call('draw', { picture: seen.picture, kind: 'joint', points: [[seen.widthPx - 5, y]] })).text, /tidak dikenali/);
  const { value: across } = await work.call('look', { view: 'across', ref: both.drafts[1].ref });
  assert.deepEqual([across.view, across.sides], ['Sendi kiri, sagital', { left: 'Depan', right: 'Belakang' }]);
  assert.deepEqual((await work.call('look', { view: 'along', ref: both.drafts[1].ref })).value.sides, { left: 'Dalam', right: 'Luar' });
});

test('hanya keterangan atau ukurannya yang berubah bila tempatnya tidak disebut', async () => {
  const work = workspace();
  work.dispatch({ type: 'add', object: scanImplant });
  const { items } = (await work.call('read_case')).value;
  const { ref } = items.find(({ kind }) => kind === 'Implan');
  const { value, about } = await work.call('draw', { ref, diameter: 3.5, length: 10, top: ['crown', 'abutment'], abutmentAngle: 15, note: 'Lebih ramping' });
  assert.deepEqual([value.value, value.top, value.note, value.replaces], ['Ø3,5 × 10 mm', ['crown', 'abutment'], 'Lebih ramping', ref]);
  work.dispatch({ type: 'adopt', ids: [about] });
  const now = work.state.objects.find(({ id }) => id === scanImplant.id);
  assert.deepEqual([now.points[0], now.diameter, now.tooth, now.boneChecked], [scanImplant.points[0], 3.5, '41', false], 'ukuran lain belum dilihat dokter');
  assert.equal((await work.call('draw', { ref, diameter: 3.9 })).error, true);
  const { value: caps } = await work.call('draw', { ref, top: ['healingCap'] });
  assert.deepEqual(caps.top, ['healingCap'], 'yang tidak disebut dilepas');
  const { value: line } = await work.call('draw', { ref: items.find(({ name }) => name === mine.label).ref, tooth: '36', locked: true });
  assert.deepEqual([line.tooth, line.locked, line.value], ['36', true, '5,0 mm']);
});

test('nilai abu, sapuan kuas, dan tampilan tersimpan juga draf', async () => {
  const work = workspace();
  const { value: seen } = await work.call('look', { view: 'axial', zoom: 2 });
  const { value: grey } = await work.call('draw', { picture: seen.picture, kind: 'probe', points: [[300, 300]] });
  assert.match(grey.value, /^\d/);
  await work.call('draw', { picture: seen.picture, kind: 'brush', points: [[100, 100], [200, 140], [300, 120]] });
  assert.equal(work.state.proposals[1].width, 1.5);
  const { value: view, about } = await work.call('draw', { picture: seen.picture, kind: 'keyview', note: 'Dasar sinus' });
  assert.equal(view.name, 'Dasar sinus');
  work.dispatch({ type: 'adopt', ids: [about] });
  const { look } = work.state.objects.at(-1);
  assert.deepEqual([look.layout, look.maximized, look.view.zoom], ['mpr', 'axial', 2]);
  const cut = await work.call('look', { view: 'cut', line: { picture: seen.picture, from: [100, 100], to: [500, 500] } });
  assert.match((await work.call('draw', { picture: cut.value.picture, kind: 'keyview' })).text, /miring/);
});

test('segmentasi dikoreksi dengan bola, dan luasnya diatur selama baru dicari', async () => {
  const work = workspace();
  const { value: seen } = await work.call('look', { view: 'axial' });
  const middle = [seen.widthPx / 2, seen.heightPx / 2];
  const { value } = await work.call('segment', { picture: seen.picture, points: [middle] });
  assert.deepEqual([value.level, value.levelFrom, value.levelTo], [3, 1, 6]);
  const count = () => work.state.proposals[0].mask.count;
  const first = count();
  const wider = await work.call('segment', { ref: value.ref, level: 99 });
  assert.equal(wider.value.level, 6, 'paling jauh sampai batasnya');
  assert.ok(count() > first);
  const full = count();
  await work.call('segment', { picture: seen.picture, ref: value.ref, brush: 'remove', points: [middle], radiusMm: 2 });
  assert.ok(count() < full);
  const less = count();
  await work.call('segment', { picture: seen.picture, ref: value.ref, brush: 'add', points: [middle, [middle[0] + 300, middle[1]]] });
  assert.ok(count() > less);
  assert.equal(work.state.proposals.length, 1);
  assert.match((await work.call('segment', { picture: seen.picture, brush: 'remove', points: [middle] })).text, /ref/);
});

test('3D dan bidang implan bisa dilihat, tetapi tidak diukur di 3D', async () => {
  const work = workspace();
  work.dispatch({ type: 'add', object: scanImplant });
  const { value: solid, image } = await work.call('look', { view: 'volume', from: ['left', 'top'], tooth: '34', zoom: 2 });
  assert.deepEqual([solid.from, image], [['left', 'top'], 'M0Q=']);
  assert.match((await work.call('draw', { picture: solid.picture, kind: 'distance', points: [[1, 1], [90, 90]] })).text, /irisan/);
  const { ref } = (await work.call('read_case')).value.items.find(({ kind }) => kind === 'Implan');
  const { value: across } = await work.call('look', { view: 'across', ref });
  assert.deepEqual(across.sides, { left: 'Pipi', right: 'Lidah' });
  const { value } = await work.call('draw', { picture: across.picture, kind: 'distance', points: [[across.widthPx / 2, 0], [across.widthPx / 2, across.heightPx]] });
  assert.ok(Math.abs(Number(value.value.replace(',', '.').replace(' mm', '')) - (across.heightPx * across.mmPerPx)) < 0.15, value.value);
  assert.match((await work.call('look', { view: 'across' })).text, /ref/);
  assert.match((await work.call('look', { view: 'cut', line: { picture: solid.picture, from: [1, 1], to: [90, 90] } })).text, /irisan/);
});

test('layar diatur seperti yang dibaca, dan yang tidak mungkin dijelaskan tanpa mengubah apa pun', async () => {
  const pressed = [];
  let covered = false;
  const work = workspace(scan, { proposal: arch }, {}, () => ({ canPlan: false, run: (command) => { if (command === 'resetViews') work.dispatch({ type: 'resetViews' }); else pressed.push(command.id || command); }, covered, setCovered: (value) => { covered = value; }, setDialog: () => {} }));
  const { value: { screen, screenCanBe, items } } = await work.call('read_case');
  assert.deepEqual([screen.layout, screen.brightness, screen.slabMm, screen.drawings, screen.hidden], ['mpr', 'auto', 0, true, []]);
  assert.deepEqual(Object.keys(screen), Object.keys(screenCanBe));
  const { ref } = items.find(({ name }) => name === mine.label);
  assert.ok(!(await work.call('show', { screen: { brightness: 'bone', inverted: true, slabMm: 5, slabShows: 'max', panoramicMm: 20, seeThrough3d: true, from3d: ['right'], hidden: [ref], positionLines: false, drawings: false, enlarged: 'coronal', panel: 'view' } })).error);
  const { state } = work;
  assert.deepEqual([state.window.preset, state.window.invert, state.slab, state.pano.thicknessMm, state.seeThrough, state.facing.sides, state.hiddenIds, state.crosshairVisible, covered, state.maximized, state.panel], ['bone', true, { thicknessMm: 5, mode: 'max' }, 20, true, ['right'], [mine.id], false, true, 'coronal', 'view']);
  // Said the same way again nothing is switched back.
  await work.call('show', { screen: { inverted: true, positionLines: false, enlarged: 'coronal', panel: 'view', hidden: [ref] } });
  assert.deepEqual([work.state.window.invert, work.state.crosshairVisible, work.state.maximized, work.state.panel, work.state.hiddenIds.length], [true, false, 'coronal', 'view', 1]);
  await work.call('show', { screen: { enlarged: null, panel: null, hidden: [] } });
  assert.deepEqual([work.state.maximized, work.state.panel, work.state.hiddenIds], [null, null, []]);
  await work.call('show', { screen: { from3d: 'left' } });
  assert.deepEqual(work.state.facing.sides, ['left'], 'satu sisi tidak perlu berupa daftar');
  const { screenCanBe: { tool } } = (await work.call('read_case')).value;
  assert.ok(tool.includes('distance') && !tool.includes('implant'), 'rencana implan tertutup bagi yang ini');
  await work.call('show', { screen: { reset: true, inverted: true, slabMm: 3 } });
  assert.deepEqual([work.state.window.invert, work.state.slab.thicknessMm], [true, 3], 'yang diminta bersama reset tetap berlaku');
  const wrong = await work.call('show', { screen: { slabMm: 90, brightness: 'terang', warna: 1, inverted: false } });
  assert.match(wrong.text, /slabMm harus 0 sampai 30.*brightness harus salah satu dari auto.*warna tidak ada/);
  assert.equal(work.state.window.invert, true, 'semua atau tidak sama sekali');
  await work.call('show', { screen: { layout: 'tmj', page: 'report', tool: 'distance' } });
  assert.deepEqual(pressed, ['layoutTmj', 'report', 'distance']);
});

test('foto dikalibrasi sebagai draf, dan diputar atau difilter di layar', async () => {
  const info = { width: 400, height: 300, bytesPerPixel: 1, seriesUid: '1.2.3', modality: 'IO', valueRange: [0, 255], window: [0, 65535], deviceScale: { mm_per_pixel: 0.05, offered: true, reference_label: 'acuan 5 mm' } };
  const work = workspace(createRadiograph(info, new Uint8Array(400 * 300)), {});
  const { value: { picture, widthPx } } = await work.call('look', { view: 'photo' });
  const line = [[0, 50], [widthPx / 4, 50]];
  assert.match((await work.call('draw', { picture, kind: 'calibrate', points: line })).text, /length/);
  assert.match((await work.call('draw', { picture, kind: 'calibrate', points: [[0, 50], [6, 50]], length: 5 })).text, /terlalu pendek/);
  const { value } = await work.call('draw', { picture, kind: 'calibrate', points: line, length: 5 });
  assert.deepEqual([value.name, value.value, work.state.volume.scale], ['Skala', '5,0 mm', null], 'skalanya baru berlaku setelah diterima');
  const { value: offered } = await work.call('draw', { kind: 'calibrate' });
  assert.deepEqual([offered.ref, offered.value], [value.ref, '0,050 mm/piksel']);
  assert.ok(!(await work.call('show', { screen: { turned: 90, mirrored: true, filter: 'endo' } })).error);
  assert.deepEqual([work.state.orientation, work.state.filter], [{ rotation: 90, mirrored: true }, 'endo']);
  assert.match((await work.call('show', { screen: { layout: 'mpr' } })).text, /layout tidak ada/);
});

test('draf laporan memakai bagian yang ada, dan yang sudah ditulis dokter disebut', async () => {
  const work = workspace(scan, { proposal: arch }, {}, () => ({ report: async () => ({ conclusion: 'Observasi.', recommendation: '' }) }));
  assert.deepEqual((await work.call('read_case')).value.report, { conclusion: 'Observasi.' });
  const { value } = await work.call('write', { part: 'conclusion', text: ' Tulang di regio 36 sempit. ' });
  assert.deepEqual([value.name, value.insteadOf], ['Kesimpulan klinis', 'Observasi.']);
  await work.call('write', { part: 'conclusion', text: 'Tulang di regio 36 cukup.' });
  assert.deepEqual(work.state.proposals.map(({ part, text }) => [part, text]), [['conclusion', 'Tulang di regio 36 cukup.']]);
  const { items } = (await work.call('read_case')).value;
  assert.equal(items.find(({ kind }) => kind === 'Teks laporan').text, 'Tulang di regio 36 cukup.');
  assert.deepEqual((await work.call('erase', { ref: value.ref })).value, { erased: value.ref });
});

/** Another examination of the same jaw, 2 mm further to the left in its own scan. */
function besides() {
  const make = () => createWorkspaceState({ volume: scan, presets: buildWindowPresets(scan) });
  let there = { ...make(), objects: [{ id: 'dulu', kind: 'distance', planeId: 'axial', points: [[12, 10, 15], [19, 10, 15]], label: '', locked: false }] };
  const day = (text) => ({ day: text, image: { modality: 'CBCT', flat: false } });
  const comparison = {
    day: '2026-12-01', exams: [{ id: 'rahasia-9|x', own: false, ...day('2026-06-04') }, { id: 'rahasia-8|x', own: false, ...day('2027-01-01') }], active: false, attached: null, exam: null, stacked: false, olderFirst: true,
    fit: null, back: null, left: [], like: 0.9, by: null, busy: false, retry: null,
    choose(id) { const exam = this.exams.find((one) => one.id === id); Object.assign(this, { active: true, attached: exam, exam, fit: { turn: [1, 0, 0, 0, 1, 0, 0, 0, 1], shift: [2, 0, 0] }, back: { turn: [1, 0, 0, 0, 1, 0, 0, 0, 1], shift: [-2, 0, 0] }, by: 'whole' }); },
    close() { this.active = false; }, setStacked(value) { this.stacked = value; }, near() { this.by = 'near'; }, match() { this.by = 'hand'; return true; },
  };
  const around = () => ({ comparison, other: comparison.attached && { id: comparison.attached.id, state: there, dispatch: (action) => { there = workspaceReducer(there, action); }, ready: true, readOnly: false } });
  return { comparison, around, get there() { return there; } };
}

test('pemeriksaan lain dibuka, dilihat di tempat yang sama, diukur di sana, dan perubahannya dihitung', async () => {
  const pair = besides();
  const shown = [];
  const work = workspace(scan, { proposal: arch }, { paint: (taken) => { shown.push(taken); return 'QUJD'; } }, pair.around);
  const { text, value: { otherExams } } = await work.call('read_case');
  assert.ok(!/rahasia|2026/.test(text), 'tanpa tanggal dan pengenal');
  assert.deepEqual(otherExams.map(({ exam, when }) => [exam, when]), [['e1', '180 hari lebih lama'], ['e2', '31 hari lebih baru']]);
  assert.match((await work.call('look', { view: 'axial', exam: 'e1' })).text, /compare/);

  const { value } = await work.call('compare', { exam: 'e1', how: 'stacked' });
  assert.deepEqual([value.laidBy, value.trusted, pair.comparison.stacked], ['seluruh pemindaian', true, true]);
  assert.deepEqual(value.changes.map(({ older, newer, change }) => [older, newer, change]), [['7,0 mm', '5,0 mm', '−2,0 mm']], 'yang lama lebih dulu');

  const { value: here } = await work.call('look', { view: 'axial', zoom: 2, point: { picture: (await work.call('look', { view: 'axial' })).value.picture, x: 300, y: 300 } });
  const { value: far } = await work.call('look', { view: 'axial', zoom: 2, exam: 'e1', point: { picture: here.picture, x: here.widthPx / 2, y: here.heightPx / 2 } });
  assert.equal(far.exam, 'e1');
  const middle = (one) => [[one.widthPx / 2, one.heightPx / 2], [one.widthPx / 2 + 100, one.heightPx / 2]];
  await work.call('draw', { picture: here.picture, kind: 'distance', points: middle(here) });
  const { value: made } = await work.call('draw', { picture: far.picture, kind: 'distance', points: middle(far), note: 'Dulu' });
  assert.equal(made.draft, true);
  assert.deepEqual([work.state.proposals.length, pair.there.proposals.length], [1, 1], 'masing-masing di pemeriksaannya sendiri');
  const [[x], [u]] = [work.state.proposals[0].points[0], pair.there.proposals[0].points[0]];
  assert.ok(Math.abs(u - x - 2) < 0.1, `${x} ${u}`);
  assert.match((await work.call('draw', { picture: far.picture, kind: 'keyview' })).text, /dibuka sendiri/);
  // Nobody drew a line of the jaw there: it is cut along the one of the open case, at the same places.
  await work.call('look', { view: 'section', tooth: '34' });
  const ours = shown.at(-1).toWorld([50, 50]);
  assert.equal((await work.call('draw', { picture: here.picture, kind: 'keyview' })).value.together, 'e1', 'tampilan yang disimpan memuat keduanya');
  const { value: section } = await work.call('look', { view: 'section', tooth: '34', exam: 'e1' });
  assert.deepEqual([section.exam, section.toothLower], ['e1', '34']);
  assert.ok(shown.at(-1).toWorld([50, 50]).every((value, axis) => Math.abs(value - ours[axis] - (axis ? 0 : 2)) < 0.2), `${shown.at(-1).toWorld([50, 50])} ${ours}`);
  const across = await work.call('draw', { picture: section.picture, kind: 'distance', points: [[50, 50], [90, 50]] });
  assert.equal(across.value.draft, true);
  await work.call('erase', { ref: across.value.ref });
  // A line drawn here cuts there through the same place; points of both do not make one line.
  await work.call('look', { view: 'cut', line: { picture: here.picture, from: [200, 200], to: [500, 300] } });
  const cut = shown.at(-1).toWorld([10, 10]);
  await work.call('look', { view: 'cut', exam: 'e1', line: { picture: here.picture, from: [200, 200], to: [500, 300] } });
  assert.ok(shown.at(-1).toWorld([10, 10]).every((value, axis) => Math.abs(value - cut[axis] - (axis ? 0 : 2)) < 0.01), `${shown.at(-1).toWorld([10, 10])} ${cut}`);
  assert.match((await work.call('draw', { kind: 'nerve', trace: [{ picture: here.picture, x: 100, y: 100 }, { picture: far.picture, x: 200, y: 100 }] })).text, /pemeriksaan yang lain/);
  assert.deepEqual((await work.call('erase', { ref: made.ref })).value, { erased: made.ref });
  assert.equal(pair.there.proposals.length, 0);
  assert.equal((await work.call('compare', { exam: 'e1', near: { picture: here.picture, x: 100, y: 100 } })).value.laidBy, 'tempat itu');
  assert.deepEqual((await work.call('compare', {})).value, { closed: true });
});

test('draf laporan tidak punya tempat, dan tulisan dokter yang lebih baru disebut', async () => {
  let written = { conclusion: '' };
  const work = workspace(scan, { proposal: arch }, {}, () => ({ report: async () => written }));
  const { value } = await work.call('write', { part: 'conclusion', text: 'Cukup.' });
  const before = work.state;
  assert.ok(!(await work.call('show', { ref: value.ref })).error);
  assert.equal(work.state.layout, before.layout);
  assert.match((await work.call('look', { view: 'axial', ref: value.ref })).text, /tidak punya tempat/);
  written = { conclusion: 'Tulisan dokter' };
  assert.equal((await work.call('write', { part: 'conclusion', text: 'Lagi.' })).value.insteadOf, 'Tulisan dokter');
  assert.equal(work.state.proposals.length, 1);
  const failing = workspace(scan, {}, {}, () => ({ report: async () => { throw new Error('500'); } }));
  assert.ok(!(await failing.call('read_case')).error, 'tanpa laporan pun kasusnya terbaca');
  assert.match((await failing.call('write', { part: 'conclusion', text: 'x' })).text, /belum bisa dimuat/);
});

test('citra yang diganti saat alat bekerja tidak menerima gambar dari citra sebelumnya', async () => {
  let image = { key: 'a' };
  let away = false;
  let ready = true;
  const other = { perform: async () => { image = { key: 'b' }; } };
  const work = workspace(scan, { proposal: arch }, other, () => ({ image, away, ready }));
  const { value: { picture } } = await work.call('look', { view: 'axial' });
  const { text, error } = await work.call('draw', { picture, kind: 'arrow', points: [[1, 1], [90, 90]] });
  assert.ok(error && /citra lain/.test(text));
  assert.deepEqual(work.state.proposals, []);
  // While nothing is open yet, what is asked waits for it.
  image = { key: 'a' };
  [away, ready] = [true, false];
  setTimeout(() => { away = false; }, 120);
  setTimeout(() => { ready = true; }, 240);
  assert.ok(!(await work.call('read_case')).error);
  assert.deepEqual([away, ready], [false, true]);
});

test('usulan kedua untuk satu objek menggantikan yang pertama, dan draf terkunci tetap bisa ditolak', async () => {
  const work = workspace();
  work.dispatch({ type: 'add', object: scanImplant });
  const { ref } = (await work.call('read_case')).value.items.find(({ kind }) => kind === 'Implan');
  await work.call('draw', { ref, diameter: 3.5 });
  await work.call('erase', { ref });
  assert.deepEqual([work.state.proposals.length, work.state.proposals[0].removes], [1, true]);
  const { value } = await work.call('draw', { ref, length: 8, locked: true });
  assert.deepEqual([work.state.proposals.length, value.replaces, work.state.proposals[0].removes], [1, ref, undefined]);
  assert.ok(!value.checks.some(({ what }) => /implan/.test(what)), 'tidak dinilai terhadap usulan sebelumnya');
  work.dispatch({ type: 'clear', ids: work.state.proposals.map(({ id }) => id) });
  assert.deepEqual(work.state.proposals, []);
  assert.equal(work.state.objects.length, 2);
});

test('sendi yang dikunci dilewati, dan yang satunya tetap diusulkan', async () => {
  const work = workspace();
  const first = await work.call('draw', { kind: 'joint' });
  work.dispatch({ type: 'adopt', ids: first.about });
  work.dispatch({ type: 'update', id: first.about[1], patch: { locked: true } });
  const { value, about } = await work.call('draw', { kind: 'joint' });
  assert.deepEqual([value.draft, work.state.proposals.map(({ id }) => id)], [true, [about]]);
  work.dispatch({ type: 'update', id: first.about[0], patch: { locked: true } });
  assert.match((await work.call('draw', { kind: 'joint' })).text, /dikunci/);
});

test('citra lain di studi ini dibuka dengan percakapan yang sama, dan citra lama tidak tertukar', async () => {
  const images = [{ key: 'a', flat: false, modality: 'CBCT' }, { key: 'b', flat: false, modality: 'CBCT' }];
  let image = images[0];
  const work = workspace(scan, { proposal: arch }, {}, () => ({ images, image, openImage: (key) => { image = images.find((one) => one.key === key); }, ready: true }));
  assert.deepEqual((await work.call('read_case')).value.images, [{ image: 'f1', picture: 'CBCT', open: true }, { image: 'f2', picture: 'CBCT' }]);
  const { value: { picture } } = await work.call('look', { view: 'axial' });
  assert.equal((await work.call('show', { image: 'f2' })).value.shown, 'f2');
  assert.match((await work.call('draw', { picture, kind: 'arrow', points: [[1, 1], [50, 50]] })).text, /citra lain/);
  await work.call('show', { picture });
  assert.equal(image.key, 'a', 'kembali ke citra asalnya');
  assert.match((await work.call('show', { image: 'f9' })).text, /f1, f2/);
});
