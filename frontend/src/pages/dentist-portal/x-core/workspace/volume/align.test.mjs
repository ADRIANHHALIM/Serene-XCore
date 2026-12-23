import test from 'node:test';
import assert from 'node:assert/strict';
import { alignNear, alignWhole, axesBetween, copyOf, following, inverse, isTrusted, leftNear, leftOver, outsideValue, through, UNMOVED } from './align.mjs';
import { dragged, firstGuess, fitSpots, pictureThrough, sliceThrough } from './through.mjs';
import { refinePicture } from './refine.mjs';
import { createSourceVolume, extractSlice, indexToWorld } from './sourceVolume.mjs';

const RAD = Math.PI / 180;
const turned = (deg) => { const [c, s] = [Math.cos(deg * RAD), Math.sin(deg * RAD)]; return [c, -s, 0, s, c, 0, 0, 0, 1]; };
const gap = (a, b) => Math.hypot(...a.map((value, axis) => value - b[axis]));

/** An uneven heap of balls: nothing in it looks like itself after a turn. */
const BALLS = Array.from({ length: 46 }, (_, i) => { const f = (k) => ((i * k) % 1) - 0.5; return { at: [f(0.618) * 62, f(0.755) * 62, f(0.571) * 52], r: 3 + (((i * 0.37) % 1) * 5), grey: 26000 + (((i * 0.83) % 1) * 26000) }; });
const greyAt = (p) => { let grey = 9000; BALLS.forEach(({ at, r, grey: own }) => { const d = gap(p, at); if (d < r + 1) grey = Math.max(grey, 9000 + ((own - 9000) * Math.min(1, r + 1 - d))); }); return grey; };
/** `where`: millimetres of the made scan to those of the heap. */
function scan({ size = [84, 84, 70], where = (p) => p, direction = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], gain = 1 }) {
  const origin = size.map((n) => -(n - 1) / 2);
  const data = new Uint16Array(size[0] * size[1] * size[2]);
  const middle = (size[0] - 1) / 2;
  for (let z = 0, o = 0; z < size[2]; z += 1) for (let y = 0; y < size[1]; y += 1) for (let x = 0; x < size[0]; x += 1, o += 1) {
    data[o] = Math.hypot(x - middle, y - middle) > middle ? 0 : Math.round(greyAt(where([origin[0] + x, origin[1] + y, origin[2] + z])) * gain);
  }
  return createSourceVolume({ seriesUid: 's', dimensions: size, spacing: [1, 1, 1], origin, direction, valueRange: [0, 65535] }, data);
}
const first = scan({});
const truth = { turn: turned(7), shift: [6, -4, 3] };
const back = inverse(truth);
const SPOTS = [[0, 0, 0], [18, 10, 8], [-16, 12, -10], [8, -20, 12]];

test('pemindaian yang bergeser dan berputar kembali tepat di atas yang pertama', () => {
  const second = scan({ where: (p) => through(back, p), gain: 0.8 });
  const [one, two] = [copyOf(first, 1), copyOf(second, 1)];
  const { fit, like } = alignWhole(one, two);
  assert.ok(like > 0.95, `mirip ${like}`);
  SPOTS.forEach((spot) => assert.ok(gap(through(fit, spot), through(truth, spot)) < 0.25, `${gap(through(fit, spot), through(truth, spot))} mm`));
  const left = leftOver(one, two, fit);
  assert.ok(left.length > 3 && left.filter(({ mm }) => mm < 0.6).length >= left.length * 0.85, JSON.stringify(left.map(({ mm }) => mm)));
  assert.ok(isTrusted({ like, left }) && leftNear(left, [0, 0, 0]) < 0.4, `${leftNear(left, [0, 0, 0])} mm`);
});

test('irisan yang tersimpan dari atas ke bawah tidak dibaca sebagai bayangan cermin', () => {
  const second = scan({ where: ([x, y, z]) => [x - 5, y + 3, -z], direction: [[1, 0, 0], [0, 1, 0], [0, 0, -1]] });
  const axes = axesBetween(first, second);
  assert.deepEqual(axes.map((value) => value + 0), [1, 0, 0, 0, 1, 0, 0, 0, -1]);
  const { fit } = alignWhole(copyOf(first, 1), copyOf(second, 1), axes);
  SPOTS.forEach(([x, y, z]) => assert.ok(gap(through(fit, [x, y, z]), [x + 5, y - 3, -z]) < 0.25));
});

test('bagian yang bergerak sendiri dikenali, dan bisa dipaskan sendiri', () => {
  // Everything below z = -6 has moved 6 mm forward, like a jaw that was further open.
  const second = scan({ where: ([x, y, z]) => (z < -6 ? [x, y + 6, z] : [x, y, z]) });
  const [one, two] = [copyOf(first, 1), copyOf(second, 1)];
  const { fit } = alignWhole(one, two);
  const left = leftOver(one, two, fit);
  const [up, down] = [left.filter(({ at }) => at[2] > 6), left.filter(({ at }) => at[2] < -20)];
  assert.ok(up.every(({ mm }) => mm < 1) && down.some(({ mm }) => mm > 3), JSON.stringify([up, down].map((list) => list.map(({ mm }) => mm.toFixed(1)))));
  const spot = [2, 4, -22];
  const near = alignNear(one, two, fit, spot, 13);
  assert.ok(gap(through(near.fit, spot), [2, -2, -22]) < 0.4, `${through(near.fit, spot)}`);
});

test('sisa di satu tempat tidak ditentukan oleh satu titik yang meleset', () => {
  const left = [0.2, 0.3, 5].map((mm, i) => ({ at: [i * 4, 0, 0], mm, like: 0.9 }));
  assert.equal(leftNear(left, [0, 0, 0]), 0.3);
  assert.equal(leftNear(left, [90, 0, 0]), null, 'tidak ada yang diukur di sana');
  assert.equal(isTrusted({ like: 0.68, left }), false, 'gigi lain di bidang kecil');
  assert.equal(isTrusted({ like: 0.8, left }), true);
  assert.equal(isTrusted({ like: 0.8, left: Array.from({ length: 30 }, (_, i) => ({ at: [0, 0, 0], mm: i < 6 ? 0.2 : 3 })) }), false, 'orang lain di bidang besar');
});

test('nilai di luar bidang pandang tidak ikut dibandingkan', () => {
  assert.equal(outsideValue(first), 0);
  assert.equal(copyOf(first, 2).data[0], 0);
  assert.equal(outsideValue({ data: Uint16Array.from({ length: 27 }, (_, i) => i), dimensions: [3, 3, 3] }), -1);
});

test('pasangan bolak-balik kembali ke asalnya, juga kalau foto diperbesar', () => {
  const enlarged = fitSpots([[10, 10], [110, 10]], [[40, 30], [40, 230]]);
  [truth, enlarged].forEach((fit) => SPOTS.forEach((spot) => { const flat = fit === enlarged ? [spot[0], spot[1], 0] : spot; assert.ok(gap(through(inverse(fit), through(fit, flat)), flat) < 1e-9); }));
  assert.ok(gap(through(following(truth, back), [3, 4, 5]), [3, 4, 5]) < 1e-9);
});

test('irisan lewat pemindaian lain sama persis dengan irisan biasa kalau tidak ada yang bergerak', () => {
  Object.values(first.planes).forEach((plane) => {
    const n = Math.floor(plane.depth / 2);
    const plain = extractSlice(first, plane, n);
    assert.deepEqual(sliceThrough(first, first, plane, n, UNMOVED).data, plain, plane.id);
  });
  // Shifted by whole voxels, the picture is the slice that many further on.
  const { axial } = first.planes;
  assert.deepEqual(sliceThrough(first, first, axial, 30, { turn: UNMOVED.turn, shift: [0, 0, 4] }).data, extractSlice(first, axial, 34));
  assert.ok(indexToWorld(first, [0, 0, 34])[2] - indexToWorld(first, [0, 0, 30])[2] === 4);
});

test('dua titik yang sama cukup untuk menyamakan dua foto', () => {
  const real = (x, y) => [30 + (1.5 * ((x * Math.cos(0.2)) - (y * Math.sin(0.2)))), -12 + (1.5 * ((x * Math.sin(0.2)) + (y * Math.cos(0.2))))];
  const fit = fitSpots([[100, 50], [400, 220]], [real(100, 50), real(400, 220)]);
  const [x, y] = through(fit, [250, 90, 0]);
  assert.ok(Math.hypot(x - real(250, 90)[0], y - real(250, 90)[1]) < 1e-6);
  assert.equal(fitSpots([[100, 50], [101, 51]], [[1, 1], [2, 2]]), null, 'terlalu dekat');
  assert.equal(fitSpots([[1, 1]], [[1, 1]]), null);
});

test('foto lain digambar di piksel foto ini, dan digeser tangan sejauh tangan bergerak', () => {
  const data = Uint16Array.from({ length: 40 * 30 }, (_, i) => (i * 7) % 60000);
  const image = { width: 40, height: 30, data };
  assert.deepEqual(pictureThrough(image, [40, 30], UNMOVED).data, data);
  assert.equal(pictureThrough(image, [40, 30], UNMOVED, 2).data.length, 80 * 60);
  const moved = dragged(UNMOVED, [10, 10, 0], [13, 8, 0]);
  assert.deepEqual(through(moved, [13, 8, 0]), [10, 10, 0]);
  const guess = firstGuess({ dimensions: [100, 50, 1], scale: { mm: [0.1, 0.1] } }, { dimensions: [200, 100, 1], scale: { mm: [0.1, 0.1] } });
  assert.deepEqual(through(guess, [49.5, 24.5, 0]).map((value) => Math.round(value * 10) / 10), [99.5, 49.5, 0], 'tengah di tengah');
  assert.equal(guess.turn[0], 1, 'skala yang diketahui menentukan besarnya');
});

test('dua klik yang meleset beberapa piksel dirapikan oleh gambarnya sendiri', () => {
  const [w, h] = [420, 560];
  const shade = (x, y) => 20000 + (9000 * Math.sin(x / 23)) + (7000 * Math.cos((y + (x / 3)) / 17)) + (Math.hypot(x - 180, y - 300) < 70 ? 15000 : 0) + (Math.hypot(x - 330, y - 120) < 40 ? -9000 : 0);
  const real = fitSpots([[100, 100], [300, 450]], [[92, 131], [331, 486]]);
  const back2 = inverse(real);
  const make = (at) => { const data = new Uint16Array(w * h); for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) { const [u, v] = at(x, y); data[i] = Math.max(0, Math.min(65535, shade(u, v))); } return { data, dimensions: [w, h, 1] }; };
  const [here, there] = [make((x, y) => [x, y]), make((x, y) => through(back2, [x, y, 0]))];
  const clicked = fitSpots([[100, 100], [300, 450]], [[96, 128], [328, 491]]);
  const off = (fit) => Math.max(...[[40, 40], [380, 60], [200, 520]].map(([x, y]) => { const [a, b] = [through(fit, [x, y, 0]), through(real, [x, y, 0])]; return Math.hypot(a[0] - b[0], a[1] - b[1]); }));
  assert.ok(off(clicked) > 3, `${off(clicked)}`);
  const fine = refinePicture(here, there, clicked);
  assert.ok(off(fine) < 0.4, `${off(fine)} piksel`);
  const wrong = fitSpots([[100, 100], [300, 450]], [[180, 60], [250, 300]]);
  assert.equal(refinePicture(here, there, wrong) === wrong || off(refinePicture(here, there, wrong)) > 5, true, 'klik yang jauh tidak dibawa ke tempat lain');
});
