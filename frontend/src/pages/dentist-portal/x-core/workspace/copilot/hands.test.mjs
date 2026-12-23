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

function workspace(volume = scan, extra = { proposal: arch }, seen = {}) {
  let state = createWorkspaceState({ volume, presets: buildWindowPresets(volume), ...extra });
  const dispatch = (action) => { state = workspaceReducer(state, action); };
  if (!volume.flat) dispatch({ type: 'add', object: mine });
  const act = createHands({ stateOf: () => state, dispatch, paint: () => 'QUJD', grow: async (point) => ({ sure: true, mask: ballAt(volume, point) }), ...seen });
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

test('objek dokter tidak bisa dihapus agent, dan pengenalnya tidak pernah keluar', async () => {
  const work = workspace();
  const { text, value } = await work.call('read_case');
  assert.ok(!/milik-dokter|1\.2\.840/.test(text));
  assert.equal(value.items[0].name, mine.label, 'catatan dokter ikut dibaca');
  const [{ ref }] = value.items;
  assert.equal((await work.call('erase', { ref })).error, true);
  assert.equal(work.state.objects.length, 1);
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
  assert.notEqual(value.verdict, 'pass', 'tanpa saraf yang dilacak belum bisa dinilai');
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
  const { value: { items: [{ ref }] } } = await work.call('read_case');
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
  work.dispatch({ type: 'reject', ids });
  assert.deepEqual([work.state.objects, work.state.proposals], [before, []]);
  work.dispatch({ type: 'undo' });
  assert.deepEqual(work.state.proposals, drafts, 'yang ditolak juga kembali');
});
