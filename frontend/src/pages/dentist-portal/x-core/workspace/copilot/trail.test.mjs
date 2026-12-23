import test from 'node:test';
import assert from 'node:assert/strict';
import { blocksOf, endStep, readTrail, withStep, withWords } from './trail.mjs';

let trail = [];
const say = (kind, text) => { trail = withWords(trail, kind, text); };
const step = (name, args, result, { error = false, image } = {}) => {
  const call = `c${trail.length}`;
  trail = withStep(trail, { call, name, args });
  assert.equal(trail.at(-1).working, true);
  trail = endStep(trail, call, { text: error ? result : JSON.stringify(result), error, image }, { layout: 'mpr' });
};

test('pikiran, alat, dan citra tercatat berurutan, dan jawabannya terpisah', () => {
  say('thought', 'Aku lihat ');
  say('thought', 'dulu salurannya.');
  step('read_case', {}, { items: [{}, {}] });
  step('look', { view: 'section', tooth: '46' }, { view: 'Potongan melintang' }, { image: 'QUJD' });
  step('look', { view: 'section' }, { view: 'Potongan melintang', toothUpper: '15', toothLower: '45' }, { image: 'QUJD' });
  step('look', { view: 'coronal', zoom: 3 }, { view: 'Koronal', slice: '170 / 401' }, { image: 'QUJD' });
  say('text', 'Aku cek lagi.');
  step('draw', { kind: 'distance' }, 'Titiknya di luar citra.', { error: true });
  step('draw', { kind: 'distance' }, { ref: 'o9', name: 'Tinggi tulang', value: '4,9 mm' });
  step('probe', {}, { values: [-351, null, 1044] });
  step('erase', { ref: 'o9' }, { erased: 'o9' });
  say('text', 'Tingginya ');
  say('text', '4,9 mm.');
  const { answer, groups, seen, drawn } = readTrail(trail);
  assert.equal(answer, 'Tingginya 4,9 mm.');
  assert.deepEqual([seen, drawn], [3, 0]); // what was erased again is not among the drafts
  assert.deepEqual(groups.map(({ said, rows }) => [said, rows.map(({ kind, title, text, more, pictures }) => [title || kind, text || more, pictures?.map(({ name }) => name).join(', ')])]), [
    ['', [
      ['thought', 'Aku lihat dulu salurannya.', undefined],
      ['Membaca kasus', '2 objek', undefined],
      ['Melihat 3 citra', '', 'Potongan 46, Potongan 15/45, Koronal 170'],
    ]],
    ['Aku cek lagi.', [
      ['Menggambar jarak', 'Ditolak, dicari cara lain', undefined],
      ['Menggambar jarak', 'Tinggi tulang, 4,9\u00a0mm', undefined],
      ['Membaca nilai abu', '2 titik, -351 sampai 1.044', undefined],
      ['Menghapus', 'Tinggi tulang', undefined],
    ]],
  ]);
});

test('irisan searah yang dilihat berturut-turut jadi satu baris, juga saat yang terakhir belum datang', () => {
  trail = [];
  say('text', 'Aku telusuri mahkotanya.');
  step('look', { view: 'axial', zoom: 1.8 }, { slice: '201 / 401' }, { image: 'QUJD' });
  step('look', { view: 'axial' }, { slice: '193 / 401' }, { image: 'QUJD' });
  trail = withStep(trail, { call: 'x', name: 'look', args: { view: 'axial' } });
  const [{ rows }] = readTrail(trail).groups;
  assert.deepEqual(rows.map(({ title, more, working, pictures }) => [title, more, working, pictures.map(({ name }) => name), pictures[0].about]), [['Melihat aksial', '3 citra', true, ['201', '193'], 'Melihat aksial 201 ×1,8']]);
});

test('jawaban polos terbaca sebagai paragraf dan daftar', () => {
  assert.deepEqual(blocksOf('Yang mendesak **gigi 24**.\n\nAda dua hal:\nBahan di 11.\nAkar 26.\n\n- Satu\n- Dua\nTutup.\n\nSelesai:'), [
    { text: 'Yang mendesak gigi 24.' }, { text: 'Ada dua hal:' }, { items: ['Bahan di 11.', 'Akar 26.'] }, { items: ['Satu', 'Dua', 'Tutup.'] }, { text: 'Selesai:' },
  ]);
});

test('langkah alat baru punya nama dan hasilnya sendiri', () => {
  trail = [];
  step('draw', { kind: 'joint' }, { drafts: [{ ref: 'o4', name: 'Sendi kanan' }, { ref: 'o5', name: 'Sendi kiri' }] });
  step('draw', { ref: 'o2', diameter: 3.5 }, { ref: 'o6', name: 'Implan 36', value: 'Ø3,5 × 10 mm' });
  step('erase', { ref: 'o1' }, { ref: 'o7', name: 'Hapus Jarak 1', removes: 'o1' });
  step('show', { screen: { layout: 'volume' } }, { shown: 'layar diatur' });
  step('compare', { exam: 'e1' }, { changes: [{ older: '1 mm', newer: '2 mm' }, { older: '1 mm', newer: null }] });
  step('write', { part: 'conclusion' }, { ref: 'o8', name: 'Kesimpulan klinis' });
  const { groups: [{ rows }], drawn } = readTrail(trail);
  assert.deepEqual(rows.map(({ title, more }) => [title, more]), [
    ['Mencari sendi rahang', 'Sendi kanan, Sendi kiri'], ['Mengubah', 'Implan 36, Ø3,5\u00a0×\u00a010\u00a0mm'], ['Menghapus', 'Hapus Jarak 1'], ['Mengatur layar', ''], ['Membandingkan pemeriksaan', '1 ukuran di keduanya'], ['Menulis draf laporan', 'Kesimpulan klinis'],
  ]);
  assert.equal(drawn, 5, 'dua sendi, satu ukuran, satu usulan hapus, satu bagian laporan');
});
