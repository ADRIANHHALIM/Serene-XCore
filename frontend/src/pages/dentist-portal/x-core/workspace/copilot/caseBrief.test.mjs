import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { LIMITS } from '../state/plan.mjs';
import { briefOf } from './caseBrief.mjs';

const volume = createSourceVolume({ seriesUid: '1.2.840.99999.7', dimensions: [80, 80, 60], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], valueRange: [0, 65535] }, new Uint16Array(80 * 80 * 60));
const line = { id: 'id-rahasia-1', kind: 'distance', planeId: 'axial', points: [[10, 10, 10], [22.5, 10, 10]], label: 'Lebar tulang', locked: false };
const note = { id: 'id-rahasia-2', kind: 'text', planeId: 'axial', points: [[5, 5, 5]], label: 'cek ulang di sini', locked: false };
// The apex points down, so this one is in the lower jaw and needs a canal.
const implant = { id: 'id-rahasia-3', kind: 'implant', planeId: null, points: [[20, 30, 40], [20, 30, 30]], diameter: 4.1, length: 10, tooth: '46', label: 'stok tersedia', locked: false };
const naming = () => { const refs = new Map(); return Object.assign((id) => { if (!refs.has(id)) refs.set(id, `o${refs.size + 1}`); return refs.get(id); }, { refs }); };
const state = (objects) => ({ volume, objects, limits: LIMITS, proposal: null, localPlan: null, layout: 'mpr' });

test('ringkasan memuat nilai yang sama dengan yang tampak di panel', () => {
  const brief = briefOf(state([line, implant]), naming());
  assert.equal(brief.picture, 'CBCT');
  assert.equal(brief.items[0].value, '12,5 mm');
  assert.equal(brief.items[1].tooth, '46');
  assert.equal(brief.items[1].verdict, 'belum dinilai');
  assert.ok(brief.open.some(({ ref, text }) => ref === 'o2' && /saraf belum dinilai/.test(text)));
});

test('catatan dokter ikut, tetapi pasien, studi, dan pengenal tidak pernah', () => {
  const given = { ...state([line, note, implant]), study: { patientName: 'Budi Santoso' }, patient: 'Budi Santoso' };
  const sent = JSON.stringify(briefOf(given, naming()));
  ['Lebar tulang', 'cek ulang di sini', 'stok tersedia'].forEach((words) => assert.ok(sent.includes(words), words));
  ['Budi', 'Santoso', 'rahasia', '1.2.840'].forEach((secret) => assert.ok(!sent.includes(secret), secret));
});

test('acuan pendek kembali ke objek yang benar', () => {
  const refOf = naming();
  const brief = briefOf(state([line, note, implant]), refOf);
  assert.equal(brief.items[2].ref, refOf.refs.get(implant.id));
  assert.equal(briefOf(state([implant]), refOf).items[0].ref, brief.items[2].ref, 'tetap sama setelah objek lain dihapus');
});

test('batas yang dilanggar ditandai, dan kasus kosong tetap terbaca', () => {
  const beside = { ...implant, id: 'b', points: [[25, 30, 40], [25, 30, 30]], tooth: '45' };
  const { items, open } = briefOf(state([implant, beside]), naming());
  assert.ok(open.some(({ broken, text }) => broken && /dari implan lain/.test(text)));
  // Centres 5 mm apart, each 4.1 mm wide.
  assert.deepEqual(items[0].checks.find(({ what }) => /implan/.test(what)), { what: 'jarak ke implan terdekat', verdict: 'melanggar batas', value: '0,9 mm' });
  assert.deepEqual(briefOf(state([]), naming()).items, []);
});
