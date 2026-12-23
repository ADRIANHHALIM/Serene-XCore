import test from 'node:test';
import assert from 'node:assert/strict';
import { crownForTooth, cutSurface, fromPictureParts, PART_IDS, partsOn, partSurfaces, shadowOf, switchPart, toPictureParts } from './superstructure.mjs';

const lower = (over = {}) => ({ id: 'a', kind: 'implant', tooth: '36', points: [[0, 0, 10], [0, 0, 0]], diameter: 4.1, length: 10, ...over });
const wearing = (implant, ...ids) => ids.reduce((now, id) => ({ ...now, ...switchPart(now, id) }), implant);
const extent = (points, axis) => { const all = points.map((point) => point[axis]); return [Math.min(...all), Math.max(...all)]; };

test('mahkota berdiri di atas implan, di rahang bawah maupun atas', () => {
  const [crown] = partSurfaces(wearing(lower(), 'crown'), { out: [1, 0, 0], mesial: [0, 1, 0] });
  const [from, to] = extent(crown.points, 2);
  assert.ok(from > 10 && from < 12 && to > 17 && to < 20, `${from} ${to}`);
  const upper = wearing(lower({ tooth: '16', points: [[0, 0, 0], [0, 0, 10]] }), 'crown');
  const [low, high] = extent(partSurfaces(upper, { out: [1, 0, 0], mesial: [0, 1, 0] })[0].points, 2);
  assert.ok(high < 0 && low > -10, `${low} ${high}`);
});

test('bentuk mahkota mengikuti nomor gigi', () => {
  assert.deepEqual(['11', '22', '33', '44', '15', '36', '48', ''].map(crownForTooth), ['incisor', 'incisor', 'canine', 'premolar', 'premolar', 'molar', 'molar', 'molar']);
});

test('lebar searah lengkung, dan sisi mesial menghadap garis tengah di kedua sisi rahang', () => {
  // A molar is wider along the arch than from cheek to tongue.
  const [molar] = partSurfaces(wearing(lower(), 'crown'), { out: [1, 0, 0], mesial: [0, 1, 0] });
  const size = (axis) => { const [a, b] = extent(molar.points, axis); return b - a; };
  assert.ok(size(1) > size(0), `${size(1)} ${size(0)}`);
  // The peak of a canine lies to the mesial side, whichever side of the mouth it is on.
  const peak = (mesial) => { const [{ points }] = partSurfaces(wearing(lower({ tooth: '33' }), 'crown'), { out: [1, 0, 0], mesial }); return points.reduce((best, point) => (point[2] > best[2] ? point : best))[1]; };
  assert.ok(peak([0, 1, 0]) > 0.05 && peak([0, -1, 0]) < -0.05, `${peak([0, 1, 0])} ${peak([0, -1, 0])}`);
});

test('di satu soket hanya ada satu bagian', () => {
  assert.deepEqual(partsOn(wearing(lower(), 'crown', 'abutment')), ['crown', 'abutment']);
  assert.deepEqual(partsOn(wearing(lower(), 'crown', 'abutment', 'healingCap')), ['healingCap']);
  assert.deepEqual(partsOn(wearing(lower(), 'healingCap', 'crown')), ['crown']);
  assert.deepEqual(partsOn(wearing(lower(), 'crown', 'crown')), []);
  assert.deepEqual(partsOn(lower()), []);
});

test('irisan memotong mahkota, bayangannya menutupi seluruh mahkota, dan keduanya seukuran', () => {
  const [crown] = partSurfaces(wearing(lower(), 'crown'), { out: [1, 0, 0], mesial: [0, 1, 0] });
  const across = ([x, y, z]) => [y, z, x];
  const cuts = cutSurface(crown, across).flat();
  const shadow = shadowOf(crown, across);
  assert.ok(cuts.length > 40);
  [0, 1].forEach((axis) => {
    const [a, b] = extent(cuts, axis); const [c, d] = extent(shadow, axis);
    assert.ok(a >= c - 1e-6 && b <= d + 1e-6 && (b - a) > (d - c) * 0.8, `sumbu ${axis}`);
  });
  assert.deepEqual(cutSurface(crown, ([x, y, z]) => [x, y, z + 50]), []);
});

test('nama bagian di foto 2D diterjemahkan bolak-balik', () => {
  const fields = { attachments: { crown: true, healing_cap: false }, crownType: 'premolar' };
  const read = fromPictureParts(fields);
  assert.deepEqual([read.crownEnabled, read.healingCapEnabled, read.crownType, 'attachments' in read], [true, false, 'premolar', false]);
  assert.equal(toPictureParts(read).attachments.crown, true);
  assert.equal(partSurfaces(wearing(lower({ points: [[400, 300, 0], [400, 400, 0]] }), 'crown'), { out: [0, 0, 1], mesial: null }, 10)[0].points.every(([, y]) => y < 300), true, 'di foto, mahkota ada di sisi leher');
});

test('setiap bagian adalah permukaan utuh, dan irisannya garis yang menyambung', () => {
  const facing = { out: [1, 0, 0], mesial: [0, -1, 0] };
  PART_IDS.forEach((id) => {
    const [part] = partSurfaces(wearing(lower(), id), facing);
    assert.equal(part.id, id);
    const edges = new Map();
    part.triangles.forEach((corners) => corners.forEach((from, i) => {
      const to = corners[(i + 1) % 3];
      assert.ok(from < part.points.length && to < part.points.length, `${id}: sudut di luar daftar titik`);
      const key = [Math.min(from, to), Math.max(from, to)].join();
      edges.set(key, (edges.get(key) || 0) + 1);
    }));
    assert.deepEqual([...edges.values()].filter((times) => times !== 2), [], `${id}: ada tepi terbuka`);
    // Every end of a cut meets another one. The plane misses the corners, so none is halved.
    const ends = new Map();
    cutSurface(part, ([x, y, z]) => [y, z, x - 0.137]).flat().forEach(([x, y]) => { const key = `${x.toFixed(4)},${y.toFixed(4)}`; ends.set(key, (ends.get(key) || 0) + 1); });
    assert.ok(ends.size > 8, id);
    assert.deepEqual([...ends.values()].filter((times) => times % 2), [], `${id}: garis potong terputus`);
  });
});
