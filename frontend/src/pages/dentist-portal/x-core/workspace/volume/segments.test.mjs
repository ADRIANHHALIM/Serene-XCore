import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceVolume, extractSlice, indexToWorld } from './sourceVolume.mjs';
import { indexToPlane, planeToIndex } from './planes.mjs';
import { worldToIndex } from './sourceVolume.mjs';
import { cut } from './grow.mjs';
import { createSegmenter, NEAR_MM } from './segmenter.mjs';
import { surfaceOf } from './surface.mjs';
import { softened } from './mask.mjs';
import { centreOf, edgesOn, fromText, outlined, pack, painted, readMask, toText, unpack, volumeOf } from './mask.mjs';

const N = 80;
const MM = 0.3;
/** Soft tissue in bone, blurred by whole-voxel averaging and with noise that repeats. */
function scan(inside, { soft = 1100, bone = 2100, noise = 90 } = {}) {
  let seed = 11;
  const random = () => { seed = ((seed * 1103515245) + 12345) % 2147483648; return (seed / 2147483648) - 0.5; };
  let grey = new Float32Array(N ** 3);
  for (let z = 0, o = 0; z < N; z += 1) for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1, o += 1) { const what = inside((x - 40) * MM, (y - 40) * MM, (z - 40) * MM); grey[o] = (typeof what === 'number' ? what : (what && soft) || bone) + (random() * noise * 4); }
  [1, N, N * N].forEach((stride) => { const next = Float32Array.from(grey); for (let o = stride; o < grey.length - stride; o += 1) next[o] = (grey[o - stride] + (2 * grey[o]) + grey[o + stride]) / 4; grey = next; });
  return createSourceVolume({ seriesUid: 's', dimensions: [N, N, N], spacing: [MM, MM, MM], origin: [5, -7, 11], direction: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], valueRange: [0, 4000] }, Uint16Array.from(grey, (value) => value * 16));
}
function click(volume, seed) {
  const { data, dimensions, spacing } = volume;
  const segmenter = createSegmenter(spacing, dimensions);
  segmenter.slab({ data, z: 0, depth: dimensions[2] });
  const box = (origin, size) => ({ data: cut({ data, size: dimensions }, origin, size), origin, size });
  const lo = seed.map((value, axis) => Math.max(0, value - Math.round(NEAR_MM / spacing[axis])));
  const hi = seed.map((value, axis) => Math.min(dimensions[axis] - 1, value + Math.round(NEAR_MM / spacing[axis])));
  const found = segmenter.search({ seed, contrast: 32000, near: box(lo, lo.map((value, axis) => hi[axis] - value + 1)) });
  const { origin, size } = segmenter.box(found);
  return { ...found, packed: pack(segmenter.shape(box(origin, size))) };
}
const ball = (r) => (x, y, z) => Math.hypot(x, y, z) < r;
const about = (value, wanted, share, what) => assert.ok(Math.abs((value / wanted) - 1) < share, `${what || ''} ${value.toFixed(1)} bukan ${wanted.toFixed(1)}`);

test('satu klik di kista: volumenya benar, dari titik mana pun di dalamnya', () => {
  const volume = scan(ball(7));
  [[40, 40, 40], [50, 33, 45]].forEach((seed) => {
    const { packed, sure } = click(volume, seed);
    assert.equal(sure, true);
    about(volumeOf(packed, volume), (4 / 3) * Math.PI * 343, 0.05, 'volume');
  });
});

test('celah kecil bukan jalan keluar', () => {
  const volume = scan((x, y, z) => ball(5)(x, y, z) || (x > 0 && Math.hypot(y, z) < 0.45) || x > 9.5);
  about(volumeOf(click(volume, [40, 40, 40]).packed, volume), (4 / 3) * Math.PI * 125, 0.08, 'volume');
});

test('kalau tidak ada batas, dikatakan', () => {
  const volume = scan((x) => 1500 + (x * 70)); // grey that slowly changes, without an edge anywhere
  assert.equal(click(volume, [40, 40, 40]).sure, false);
});

test('berhenti di tengah udara yang makin gelap: tidak pernah dianggap pasti', () => {
  const volume = scan((x, y, z) => (Math.hypot(x, y) < 4 ? 900 - (z * 22) : 2100), { noise: 60 });
  [10, 20, 30, 40, 50, 60, 70].forEach((z) => {
    const { packed, sure } = click(volume, [40, 40, z]);
    if (sure) about(volumeOf(packed, volume), Math.PI * 16 * N * MM, 0.08, `dari ${z}`);
  });
  const even = scan((x, y) => (Math.hypot(x, y) < 4 ? 900 : 2100), { noise: 60 });
  const { packed, sure } = click(even, [40, 40, 30]);
  assert.equal(sure, true, 'yang seragam sampai tepi pemindaian tetap pasti');
  about(volumeOf(packed, even), Math.PI * 16 * N * MM, 0.06);
});

const empty = scan(() => false, { noise: 0 });
const solid = (inside) => { const mask = new Uint8Array(N ** 3); for (let z = 0, o = 0; z < N; z += 1) for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1, o += 1) mask[o] = inside((x - 40) * MM, (y - 40) * MM, (z - 40) * MM) ? 1 : 0; return pack({ mask, origin: [0, 0, 0], size: [N, N, N] }); };

test('disimpan dan dibaca lagi: voxel yang sama; yang rusak ditolak', () => {
  const packed = solid((x, y, z) => ball(8)(x, y, z) && !ball(3)(x, y, z));
  const stored = JSON.parse(JSON.stringify({ origin: packed.origin, size: packed.size, runs: toText(packed.runs), count: packed.count }));
  const back = readMask(stored, empty);
  assert.deepEqual([back.origin, back.size, back.count], [packed.origin, packed.size, packed.count]);
  assert.deepEqual(unpack(back), unpack(packed));
  assert.deepEqual(fromText(toText(packed.runs)), packed.runs);
  assert.ok(stored.runs.length < 20000, `${stored.runs.length}`);
  assert.equal(readMask({ ...stored, count: stored.count + 1 }, empty), null);
  assert.equal(readMask({ ...stored, origin: [70, 70, 70] }, empty), null);
  assert.equal(readMask({ ...stored, runs: '***' }, empty), null);
});

test('kuas menambah bola, penghapus mengambilnya lagi', () => {
  const at = indexToWorld(empty, [40, 40, 40]);
  const made = painted(null, empty, [at], 3, 1);
  about(volumeOf(made, empty), (4 / 3) * Math.PI * 27, 0.03);
  const longer = painted(made, empty, [at, [at[0] + 6, at[1], at[2]]], 3, 1);
  about(volumeOf(longer, empty), ((4 / 3) * Math.PI * 27) + (Math.PI * 9 * 6), 0.04);
  assert.equal(painted(made, empty, [at], 3.5, 0), null, 'terhapus habis');
  const bitten = painted(made, empty, [[at[0] + 3, at[1], at[2]]], 1.5, 0);
  assert.ok(bitten.count < made.count && bitten.count > made.count * 0.8);
});

test('batas di dua irisan mengisi irisan di antaranya', () => {
  const circle = (r, k) => Array.from({ length: 40 }, (_, i) => indexToWorld(empty, [40 + ((r / MM) * Math.cos((i * Math.PI) / 20)), 40 + ((r / MM) * Math.sin((i * Math.PI) / 20)), k]));
  const one = outlined(null, empty, { axis: 2, n: 30, polygon: circle(4, 30) });
  about(one.mask.count * MM * MM, Math.PI * 16, 0.03, 'satu irisan');
  const two = outlined(one.mask, empty, { axis: 2, n: 50, polygon: circle(6, 50) }, one.keys);
  assert.deepEqual([two.keys, two.mask.size[2]], [[30, 50], 21]);
  about(volumeOf(two.mask, empty), Math.PI * 25.3 * 21 * MM, 0.03, 'kerucut terpotong');
  // The middle one is drawn again, larger: only its neighbours up to the other outlines follow.
  const three = outlined(two.mask, empty, { axis: 2, n: 40, polygon: circle(8, 40) }, two.keys);
  assert.deepEqual(three.keys, [30, 40, 50]);
  assert.ok(three.mask.count > two.mask.count * 1.3);
});

test('garis tepi di citra: luas dan letaknya sama dengan voxelnya', () => {
  const packed = solid(ball(6));
  const plane = empty.planes.axial;
  const [cu, cv] = [(plane.width - 1) / 2, (plane.height - 1) / 2];
  const surface = (n) => ({
    image: { width: plane.width, height: plane.height, data: extractSlice(empty, plane, n) }, pixel: [plane.uSpacing, plane.vSpacing],
    toWorld: (x, y) => indexToWorld(empty, planeToIndex(plane, (x / plane.uSpacing) + cu, (y / plane.vSpacing) + cv, n)),
    project: (point) => { const index = worldToIndex(empty, point); const { u, v } = indexToPlane(plane, index); return [(u - cu) * plane.uSpacing, (v - cv) * plane.vSpacing, (index[plane.n.axis] - n) * plane.nSpacing]; },
  });
  const area = (loop) => Math.abs(loop.reduce((sum, [x, y], i) => { const [u, v] = loop[(i + 1) % loop.length]; return sum + ((x * v) - (u * y)); }, 0)) / 2;
  const [edge, ...others] = edgesOn(packed, empty, surface(40));
  assert.equal(others.length, 0);
  about(area(edge), Math.PI * 36, 0.03);
  assert.deepEqual(edgesOn(packed, empty, surface(70)), []);
  const ring = edgesOn(solid((x, y, z) => ball(6)(x, y, z) && !ball(3)(x, y, z)), empty, surface(40));
  assert.equal(ring.length, 2, 'lubangnya punya tepi sendiri');
  const centre = centreOf(packed, empty);
  indexToWorld(empty, [40, 40, 40]).forEach((value, axis) => assert.ok(Math.abs(value - centre[axis]) < 0.31));
});

test('permukaan 3D: tertutup rapat, menghadap keluar, dan volumenya benar', () => {
  const soft = softened(solid(ball(7)));
  const { points, triangles } = surfaceOf(soft);
  const edges = new Map();
  let sixfold = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => Array.from(points.subarray(triangles[i + k] * 3, (triangles[i + k] * 3) + 3)));
    sixfold += (a[0] * ((b[1] * c[2]) - (b[2] * c[1]))) + (a[1] * ((b[2] * c[0]) - (b[0] * c[2]))) + (a[2] * ((b[0] * c[1]) - (b[1] * c[0])));
    [[0, 1], [1, 2], [2, 0]].forEach(([p, q]) => { const key = [triangles[i + p], triangles[i + q]].sort((m, n) => m - n).join(); edges.set(key, (edges.get(key) || 0) + 1); });
  }
  assert.ok([...edges.values()].every((n) => n === 2), 'setiap sisi dipakai dua segitiga');
  about((Math.abs(sixfold) / 6) * (MM ** 3), (4 / 3) * Math.PI * 343, 0.04, 'volume');
  assert.ok(sixfold > 0, 'menghadap keluar');
});
