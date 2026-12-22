import test from 'node:test';
import assert from 'node:assert/strict';
import { implantShape } from './implantShape.mjs';
import { tubeOutline } from './outline.mjs';

const implant = { points: [[0, 0, 0], [0, 10, 0]], diameter: 4, length: 10 };
const view = (perMm, off = 0) => [([x, y, z]) => [x * perMm, y * perMm, z + off], { perMm }];
const across = (body) => { const xs = body.map(([x]) => x); return [Math.min(...xs), Math.max(...xs)]; };

test('gambar implan tidak pernah lebih besar dari silinder penuh yang dipakai menghitung jarak', () => {
  [3, 6, 10, 20].forEach((perMm) => {
    const { body } = implantShape(implant, ...view(perMm));
    const [left, right] = across(body);
    assert.ok(left >= (-2 * perMm) - 0.5 && right <= (2 * perMm) + 0.5, `${perMm} px/mm: ${left} ${right}`);
    assert.ok(right - left > 3.6 * perMm, 'lehernya selebar diameternya');
    body.forEach(([, y]) => assert.ok(y >= -0.01 && y <= (10 * perMm) + 0.01));
  });
});

test('ulir hanya digambar kalau cukup besar dan irisannya lewat tengah', () => {
  assert.equal(implantShape(implant, ...view(4)).threads.length, 0);
  assert.ok(implantShape(implant, ...view(12)).threads.length >= 5);
  assert.equal(implantShape(implant, ...view(12, 1.2)).threads.length, 0);
});

test('irisan di tepi implan lebih tipis, di luar implan tidak ada, dari atas bukan bentuk memanjang', () => {
  const width = (off) => { const [left, right] = across(implantShape(implant, ...view(10, off)).body); return right - left; };
  assert.ok(width(0) > width(1) && width(1) > width(1.7));
  assert.deepEqual(implantShape(implant, ...view(10, 2.5)).body, []);
  assert.equal(implantShape(implant, ([x, y, z]) => [x * 10, z * 10, y], { perMm: 10 }), null);
});

test('saluran saraf: dua dinding sejajar dengan jarak yang benar', () => {
  const outline = tubeOutline([[0, 0], [50, 0], [100, 0]], 6);
  const [xs, ys] = [0, 1].map((axis) => outline.map((point) => point[axis]));
  assert.deepEqual([Math.min(...ys), Math.max(...ys)], [-6, 6]);
  assert.ok(Math.abs(Math.min(...xs) + 6) < 0.01 && Math.abs(Math.max(...xs) - 106) < 0.01, `${Math.min(...xs)} ${Math.max(...xs)}`);
  assert.deepEqual(tubeOutline([[3, 3]], 6), []);
});
