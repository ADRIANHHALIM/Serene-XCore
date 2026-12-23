import test from 'node:test';
import assert from 'node:assert/strict';
import { changeOf, changesBetween } from './changes.mjs';
import { arrangeComparison } from '../volume/arrange.mjs';
import { applyTint, windowAcross } from '../volume/windowing.mjs';
import { formatChange, formatDay } from '../strings.id.mjs';

const back = { turn: [1, 0, 0, 0, 1, 0, 0, 0, 1], shift: [-20, 0, 0] };
const line = (id, x, long, more = {}) => ({ id, kind: 'distance', points: [[x, 0, 0], [x, long, 0]], ...more });
const scan = {};

test('ukuran yang sama tempatnya dipasangkan, meski kepalanya bergeser', () => {
  const rows = changesBetween({ objects: [line('a', 0, 5), line('b', 30, 8)], volume: scan }, { objects: [line('c', 50, 6), line('d', 21, 4)], volume: scan }, back);
  assert.deepEqual(rows.map(({ here, there }) => [here?.id, there?.id]), [['a', 'd'], ['b', 'c']]);
  assert.deepEqual(rows[0].values.map(({ value }) => value), [5, 4]);
});

test('gigi atau jenis yang berbeda tidak dipasangkan, dan yang tersisa tetap terdaftar', () => {
  const objects = [line('a', 0, 5, { tooth: '36' }), { id: 'x', kind: 'arrow', points: [[0, 0, 0], [1, 1, 1]] }];
  const rows = changesBetween({ objects, volume: scan }, { objects: [line('b', 20, 5, { tooth: '37' }), { ...line('c', 20, 5), kind: 'path' }], volume: scan }, back);
  assert.deepEqual(rows.map(({ here, there }) => [here?.id ?? null, there?.id ?? null]), [['a', null], [null, 'b'], [null, 'c']]);
  assert.equal(changesBetween({ objects: [line('a', 0, 5)], volume: scan }, { objects: [line('b', 40, 5)], volume: scan }, back).length, 2, 'terlalu jauh');
});

test('selisih selalu dari yang lama ke yang baru, dan selisih kecil bukan perubahan', () => {
  assert.deepEqual(changeOf({ value: 4, unit: 'mm' }, { value: 6.5, unit: 'mm' }), { by: 2.5, unit: 'mm', same: false });
  assert.equal(changeOf({ value: 4, unit: 'mm' }, { value: 4.4, unit: 'mm' }).same, true);
  assert.deepEqual(changeOf({ value: 200, unit: 'mm³' }, { value: 100, unit: 'mm³' }), { by: -50, unit: 'share', same: false });
  assert.equal(changeOf({ value: 200, unit: 'px' }, { value: 100, unit: 'px' }), null);
  assert.equal(changeOf({ value: 200, unit: 'px' }, { value: 100, unit: 'mm' }), null);
  assert.equal(formatChange({ by: -50, unit: 'share' }), '−50%');
  assert.equal(formatChange({ by: 2.5, unit: 'mm' }), '+2,5 mm');
  assert.equal(formatDay('2024-01-31'), '31 Jan 2024');
  assert.equal(formatDay(null), '');
});

test('kedua pemeriksaan selalu sama besar dan tidak saling menutupi', () => {
  const sizes = { axial: [100, 100], coronal: [100, 60], sagittal: [100, 60] };
  const { rects, scale } = arrangeComparison({ sizes, size: { width: 1200, height: 800 } });
  assert.ok(scale > 0.5);
  Object.values(rects).forEach(([a, b]) => { assert.equal(a.left, b.left); assert.equal(a.width, b.width); assert.ok(a.top + a.height <= b.top); });
  assert.ok(rects.axial[0].left + rects.axial[0].width <= rects.coronal[0].left);
  assert.ok(rects.sagittal[1].left + rects.sagittal[1].width <= 1200 && rects.sagittal[1].top + rects.sagittal[1].height <= 800);
  const wide = arrangeComparison({ sizes: { image: [2000, 1000] }, size: { width: 900, height: 900 } }).rects.image;
  assert.equal(wide[0].left, wide[1].left, 'panoramik di atas dan di bawah');
  const tall = arrangeComparison({ sizes: { image: [900, 1200] }, size: { width: 1200, height: 800 } }).rects.image;
  assert.equal(tall[0].top, tall[1].top, 'foto gigi bersebelahan');
});

test('jendela berpindah menurut letaknya di rentang abu masing-masing, dan bisa kembali', () => {
  const [a, b] = [{ auto: { center: 1000, width: 4000 }, bone: { center: 1, width: 2 } }, { auto: { center: 300, width: 1000 }, bone: { center: 7, width: 8 } }];
  const over = windowAcross({ preset: null, center: 2000, width: 2000, invert: true }, a, b);
  assert.deepEqual(over, { preset: null, center: 550, width: 500, invert: true });
  assert.deepEqual(windowAcross(over, b, a), { preset: null, center: 2000, width: 2000, invert: true });
  assert.equal(windowAcross({ preset: 'bone', center: 1, width: 2 }, a, b).center, 7);
  assert.deepEqual(windowAcross({ width: 400 }, a, b), { width: 100 });
  const [light, dark] = [2, 1].map((by) => ({ auto: { center: 5, width: 10 }, contrast: { center: 100 * by, width: 50 * by } }));
  assert.deepEqual(windowAcross({ preset: 'auto', center: 200, width: 400 }, light, dark), { preset: 'auto', center: 100, width: 200 }, 'foto yang lebih gelap disamakan terangnya');
});

test('bertumpuk: yang sama abu-abu, yang berbeda berwarna', () => {
  const lut = Uint32Array.from([0xff000000, 0xffffffff]);
  const out = new Uint32Array(3);
  applyTint([1, 1, 0], lut, { image: { data: [1, 0, 1] }, lut }, out);
  assert.deepEqual([...out].map((value) => value.toString(16)), ['ffffffff', 'ff00ff00', 'ffff00ff']);
});
