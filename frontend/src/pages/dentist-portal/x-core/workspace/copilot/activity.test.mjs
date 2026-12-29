import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readActivity } from './activity.id.mjs';
import { withStep, endStep, withWords } from './trail.mjs';

function add(trail, name, args, result, image = null) {
  const call = String(trail.length);
  const next = withStep(trail, { name, args, call });
  if (result === undefined) return next;
  return endStep(next, call, result.error ? result : { text: JSON.stringify(result), image }, image && { near: call });
}
const show = (trail, screen, result = { shown: 'layar diatur' }) => add(trail, 'show', { screen }, result);

test('only successful mode changes establish a return destination', () => {
  let trail = show([], { layout: 'mpr' });
  trail = show(trail, { layout: 'volume' }, { error: true, text: 'Tidak tersedia', code: 'refused' });
  trail = show(trail, { layout: 'volume', from3d: ['left', 'front'] });
  trail = add(trail, 'show', { screen: { layout: 'mpr' } });
  const { current, groups, count, refused } = readActivity(trail);
  const rows = groups[0].rows;
  assert.equal(count, 4);
  assert.equal(refused, 1);
  assert.equal(rows[1].refused, 'Tidak tersedia');
  assert.equal(rows[2].title, 'Beralih ke Volume 3D');
  assert.equal(rows[2].glyph, 'layoutVolume');
  assert.match(rows[2].more, /Kiri.*Depan/);
  assert.equal(current, 'Kembali ke MPR');
  assert.equal(rows[3].glyph, 'layoutMpr');
  assert.equal(trail[3].working, true);
});

test('screen details retain zero and false, localized units and the corresponding toolbar icon', () => {
  const trail = show([], { slabMm: 0, sectionEveryMm: 1.5, positionLines: false, tool: 'distance', hidden: [] });
  const [row] = readActivity(trail).groups[0].rows;
  assert.equal(row.title, 'Satu irisan');
  assert.match(row.more, /1,5 mm.*Menyembunyikan garis posisi.*Menampilkan semua objek.*Jarak/);
  assert.equal(readActivity(show([], { panel: 'case' })).groups[0].rows[0].title, 'Membuka panel Hasil');
  assert.equal(readActivity(show([], { turned: 0 })).groups[0].rows[0].title, 'Rotasi citra · 0°');
});

test('grouped images count as one visible step and keep their individual previews', () => {
  let trail = add([], 'look', { view: 'axial', zoom: 2 }, { slice: '42 / 128' }, 'a');
  trail = add(trail, 'look', { view: 'volume', from: ['left'] }, {}, 'b');
  const { count, seen, groups, answer } = readActivity(withWords(trail, 'text', 'Selesai.'));
  assert.equal(count, 1);
  assert.equal(seen, 2);
  assert.equal(answer, 'Selesai.');
  const { pictures } = groups[0].rows[0];
  assert.match(pictures[0].about, /42.*×2/);
  assert.match(pictures[1].about, /Kiri/);
  assert.deepEqual(pictures.map(({ look }) => look.near), ['0', '1']);
});

test('draft labels distinguish report sections, proposed deletion and discarded drafts', () => {
  let trail = add([], 'write', { part: 'conclusion', text: 'Isi draf' }, { name: 'Kesimpulan klinis', ref: 'o1' });
  trail = add(trail, 'erase', { ref: 'o1' }, { erased: 'o1' });
  trail = add(trail, 'erase', { ref: 'o2' }, { name: 'Hapus garis', ref: 'o3' });
  const rows = readActivity(trail).groups[0].rows;
  assert.deepEqual(rows.map(({ title }) => title), ['Menulis draf · Kesimpulan klinis', 'Menghapus draf', 'Mengusulkan penghapusan']);
  assert.equal(rows[0].more, '');
});

test('measurement activity uses the tool vocabulary and preserves the actual result', () => {
  const trail = add([], 'draw', { kind: 'distance' }, { name: 'Jarak', value: '3,5 mm', ref: 'o2' });
  const [row] = readActivity(trail).groups[0].rows;
  assert.equal(row.title, 'Mengukur jarak');
  assert.equal(row.more, 'Jarak, 3,5\u00a0mm');
});
