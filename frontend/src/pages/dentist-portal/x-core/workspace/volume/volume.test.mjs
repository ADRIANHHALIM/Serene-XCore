import test from 'node:test';
import assert from 'node:assert/strict';
import { cylinderOutline, runsWithin } from './outline.mjs';
import { arrangePanes, sectionCells } from './arrange.mjs';
import { buildPlanes, directionLetters, indexToPlane, PLANE_IDS, planeToIndex, scaleBarFor, sliceNumber, stepSlice } from './planes.mjs';
import {
  createSourceVolume, denseProfile, extractSlice, indexToWorld, sampleNearest, storedToNative, worldToIndex,
} from './sourceVolume.mjs';
import { applyLut, buildWindowLut, buildWindowPresets } from './windowing.mjs';

/**
 * A head-like phantom described in patient space (LPS mm), then sampled into volumes
 * stored in different axis orders and directions. Whatever the storage, each pane must
 * show the same picture with the same letters.
 */
const EXTENT = [12, 10, 8]; // voxels along L, P, S at 1 mm
const phantom = ([l, p, s]) => {
  if (l === 10 && p === 5 && s === 4) return 60000; // marker on the patient's LEFT
  if (l === 6 && p === 1 && s === 4) return 40000; // marker ANTERIOR
  if (l === 6 && p === 5 && s === 7) return 20000; // marker SUPERIOR
  return 1000;
};

function store(direction) {
  // For each volume axis, the patient axis it follows and its sign.
  const follow = direction.map((vector) => {
    const axis = vector.findIndex((c) => Math.abs(c) === 1);
    return { axis, sign: vector[axis] };
  });
  const dimensions = follow.map(({ axis }) => EXTENT[axis]);
  const data = new Uint16Array(dimensions[0] * dimensions[1] * dimensions[2]);
  let offset = 0;
  for (let k = 0; k < dimensions[2]; k += 1) {
    for (let j = 0; j < dimensions[1]; j += 1) {
      for (let i = 0; i < dimensions[0]; i += 1, offset += 1) {
        const patient = [0, 0, 0];
        [i, j, k].forEach((value, a) => {
          const { axis, sign } = follow[a];
          patient[axis] = sign > 0 ? value : EXTENT[axis] - 1 - value;
        });
        data[offset] = phantom(patient);
      }
    }
  }
  return createSourceVolume({
    seriesUid: 's', dimensions, spacing: [1, 1, 1], origin: [0, 0, 0], direction, valueRange: [-1000, 3000],
  }, data);
}

const ORIENTATIONS = {
  'aksial standar': [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  'aksial, irisan dari atas': [[1, 0, 0], [0, 1, 0], [0, 0, -1]],
  'kiri-kanan terbalik': [[-1, 0, 0], [0, 1, 0], [0, 0, 1]],
  koronal: [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  sagital: [[0, 1, 0], [0, 0, -1], [-1, 0, 0]],
};

const findPixel = (volume, planeId, value) => {
  const plane = volume.planes[planeId];
  for (let n = 0; n < plane.depth; n += 1) {
    const at = extractSlice(volume, plane, n).indexOf(value);
    if (at >= 0) return { u: at % plane.width, v: Math.floor(at / plane.width), number: sliceNumber(plane, n) };
  }
  return null;
};

for (const [name, direction] of Object.entries(ORIENTATIONS)) {
  test(`orientasi "${name}": sisi, letak, dan nomor irisan sama`, () => {
    const volume = store(direction);
    assert.deepEqual(volume.planes.axial.labels, { left: 'R', right: 'L', top: 'A', bottom: 'P' });
    assert.deepEqual(volume.planes.coronal.labels, { left: 'R', right: 'L', top: 'S', bottom: 'I' });
    assert.deepEqual(volume.planes.sagittal.labels, { left: 'A', right: 'P', top: 'S', bottom: 'I' });

    // Marker on the patient's left sits on the right half of the screen, next to the "L".
    assert.deepEqual(findPixel(volume, 'axial', 60000), { u: 10, v: 5, number: 5 });
    assert.deepEqual(findPixel(volume, 'coronal', 60000), { u: 10, v: 3, number: 6 });
    assert.deepEqual(findPixel(volume, 'sagittal', 60000), { u: 5, v: 3, number: 11 });
    assert.deepEqual(findPixel(volume, 'axial', 40000), { u: 6, v: 1, number: 5 });
    assert.deepEqual(findPixel(volume, 'coronal', 20000), { u: 6, v: 0, number: 6 });
  });
}

test('orientasi tidak diketahui tidak pernah diberi huruf', () => {
  const planes = buildPlanes({ dimensions: [4, 4, 4], spacing: [1, 1, 1], direction: null });
  PLANE_IDS.forEach((id) => assert.deepEqual(planes[id].labels, { left: '', right: '', top: '', bottom: '' }));
});

test('kemiringan kepala memberi huruf gabungan, kemiringan kecil tidak', () => {
  assert.equal(directionLetters([0, 0, 1]), 'S');
  assert.equal(directionLetters([0, -0.17, 0.98]), 'S');
  assert.equal(directionLetters([0, -0.5, 0.87]), 'SA');
});

test('piksel ke voxel dan sebaliknya saling kebalikan', () => {
  const volume = store(ORIENTATIONS.sagital);
  PLANE_IDS.forEach((id) => {
    const plane = volume.planes[id];
    const index = planeToIndex(plane, 3.25, 2.5, 1);
    const back = indexToPlane(plane, index);
    assert.ok(Math.abs(back.u - 3.25) < 1e-9 && Math.abs(back.v - 2.5) < 1e-9 && back.n === 1, id);
    const world = indexToWorld(volume, index);
    worldToIndex(volume, world).forEach((value, axis) => assert.ok(Math.abs(value - index[axis]) < 1e-9));
  });
});

test('gulir ke atas selalu menuju superior', () => {
  for (const direction of [ORIENTATIONS['aksial standar'], ORIENTATIONS['aksial, irisan dari atas']]) {
    const { planes: { axial } } = store(direction);
    const start = axial.n.sign > 0 ? 3 : axial.depth - 1 - 3;
    assert.equal(sliceNumber(axial, start), 4);
    assert.equal(sliceNumber(axial, stepSlice(axial, start, 1)), 5);
    assert.equal(sliceNumber(axial, stepSlice(axial, start, 100)), axial.depth);
  }
});

test('slab: rata-rata dan nilai tertinggi dihitung dari tetangga yang benar', () => {
  const data = new Uint16Array([10, 20, 30, 40, 50]);
  const volume = createSourceVolume({
    seriesUid: 's', dimensions: [1, 1, 5], spacing: [1, 1, 1], origin: [0, 0, 0], direction: null, valueRange: [0, 1],
  }, data);
  const plane = volume.planes.axial;
  assert.equal(extractSlice(volume, plane, 2)[0], 30);
  assert.equal(extractSlice(volume, plane, 2, { thickness: 3 })[0], 30);
  assert.equal(extractSlice(volume, plane, 2, { thickness: 3, mode: 'max' })[0], 40);
  assert.equal(extractSlice(volume, plane, 0, { thickness: 3 })[0], 20, 'slab digeser masuk, tidak keluar volume');
});

test('data yang terpotong ditolak', () => {
  assert.throws(() => createSourceVolume({
    dimensions: [2, 2, 2], spacing: [1, 1, 1], origin: [0, 0, 0], direction: null, valueRange: [0, 1],
  }, new Uint16Array(7)), /tidak lengkap/);
});

test('nilai abu dan jendela sesuai rentang asli', () => {
  const volume = store(ORIENTATIONS['aksial standar']);
  assert.equal(storedToNative(volume, 0), -1000);
  assert.equal(storedToNative(volume, 65535), 3000);
  assert.equal(sampleNearest(volume, [10, 5, 4]), 60000);
  assert.equal(sampleNearest(volume, [99, 0, 0]), null);

  const lut = buildWindowLut(volume, { center: 1000, width: 4000 });
  const grey = (stored) => applyLut(new Uint16Array([stored]), lut, new Uint32Array(1))[0] & 0xff;
  assert.equal(grey(0), 0);
  assert.equal(grey(65535), 255);
  assert.ok(Math.abs(grey(32768) - 128) <= 1);
  const inverted = buildWindowLut(volume, { center: 1000, width: 4000, invert: true });
  assert.equal(inverted[0] & 0xff, 255);

  Object.values(buildWindowPresets(volume)).forEach(({ center, width }) => {
    assert.ok(Number.isFinite(center) && width > 0);
  });
});

test('panjang batang skala selalu benar, juga saat sangat diperbesar', () => {
  for (const pxPerMm of [0.5, 3.7, 40, 400]) {
    const { lengthMm, widthPx } = scaleBarFor(pxPerMm);
    assert.ok(Math.abs((widthPx / pxPerMm) - lengthMm) < 1e-9);
  }
});

test('MPR: tiga bidang memakai satu skala dan muat di panelnya, juga saat sangat pipih', () => {
  [[401, 401, 160], [401, 401, 20], [200, 200, 600]].forEach((dimensions) => {
    const planes = buildPlanes({ dimensions, spacing: [0.25, 0.25, 0.25], direction: null });
    const { rects, scales } = arrangePanes({ layout: 'mpr', panes: ['axial', 'volume', 'coronal', 'sagittal'], volume: { planes }, size: { width: 1300, height: 760 } });
    assert.equal(rects.axial.width, rects.coronal.width, 'aksial tepat di atas koronal');
    assert.equal(rects.coronal.height, rects.sagittal.height);
    assert.equal(new Set(Object.values(scales)).size, 1);
    ['axial', 'coronal', 'sagittal'].forEach((id) => {
      assert.ok(planes[id].width * planes[id].uSpacing * scales[id] <= rects[id].width, id);
      assert.ok(planes[id].height * planes[id].vSpacing * scales[id] <= rects[id].height, id);
    });
  });
});

test('batas panel yang digeser tidak pernah menghilangkan panel', () => {
  const planes = buildPlanes({ dimensions: [400, 400, 200], spacing: [0.25, 0.25, 0.25], direction: null });
  const size = { width: 1000, height: 700 };
  const { rects } = arrangePanes({ layout: 'arch', panes: ['axial', 'pano', 'volume', 'sections'], volume: { planes }, size, custom: { top: -3, bottom: 9, y: 2 } });
  Object.values(rects).forEach(({ width, height }) => assert.ok(width > 100 && height > 100));
  const cells = sectionCells({ planes }, rects.pano);
  assert.equal(cells.count % 2, 1);
});

test('membuka panel tidak menggeser citra kiri dan tidak mengubah skala yang masih muat', () => {
  const planes = buildPlanes({ dimensions: [320, 320, 160], spacing: [0.25, 0.25, 0.25], direction: null });
  const panes = { mpr: ['axial', 'volume', 'coronal', 'sagittal'], arch: ['axial', 'pano', 'volume', 'sections'] };
  const lay = (layout, width, height, beside, custom) => arrangePanes({ layout, panes: panes[layout], volume: { planes }, size: { width: width - beside, height }, beside, custom });
  const [closed, open] = [0, 301].map((beside) => lay('arch', 2455, 1277, beside));
  assert.deepEqual(open.rects.axial, closed.rects.axial, 'aksial diam');
  assert.deepEqual(open.rects.volume, closed.rects.volume, '3D diam');
  const [before, after] = [closed, open].map(({ rects, roomy }) => sectionCells({ planes }, rects.sections, roomy));
  assert.deepEqual(after, before, 'jumlah dan skala potongan tetap');
  assert.deepEqual(lay('mpr', 2455, 1277, 301).scales, lay('mpr', 2455, 1277, 0).scales);
  [1175, 900].forEach((width) => {
    const { rects } = lay('arch', width, 640, 301);
    assert.ok(rects.pano.width > rects.axial.width, `${width}: panoramik tetap yang lebih lebar`);
  });
  // A border that was dragged stays under the hand, with the panel open or closed.
  const custom = { top: 0.6, bottom: 0.33, y: 0.5 };
  assert.equal(lay('arch', 2455, 1277, 301, custom).lines.top, lay('arch', 2455, 1277, 0, custom).lines.top);
});

test('profil irisan mengikuti nomor irisan walau urutan simpannya terbalik', () => {
  const data = new Uint16Array(4 * 4 * 5);
  data.fill(60000, 4 * 4 * 4); // irisan simpan terakhir padat
  const make = (z) => createSourceVolume({ seriesUid: 'p', dimensions: [4, 4, 5], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [[1, 0, 0], [0, 1, 0], [0, 0, z]], valueRange: [0, 1] }, data);
  const [up, down] = [make(1), make(-1)];
  assert.deepEqual([...denseProfile(up, up.planes.axial, 50000, 1)], [0, 0, 0, 0, 1]);
  assert.deepEqual([...denseProfile(down, down.planes.axial, 50000, 1)], [1, 0, 0, 0, 0]);
});

test('garis luar implan: persegi panjang di bidang sumbunya, lingkaran di bidang tegak lurusnya', () => {
  const implant = [[0, 0, 0], [0, 0, 10]];
  const box = (points) => { const [xs, ys] = [0, 1].map((k) => points.map((p) => p[k])); return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]; };
  const [w, h] = box(cylinderOutline(implant, 2, ([x, y, z]) => [x, z, y], false));
  assert.ok(Math.abs(w - 4) < 0.02 && Math.abs(h - 10) < 1e-9, `${w} x ${h}`);
  const [a, b] = box(cylinderOutline(implant, 2, ([x, y, z]) => [x, y, z - 5], false));
  assert.ok(Math.abs(a - 4) < 0.02 && Math.abs(b - 4) < 0.02);
  const [w2, h2] = box(cylinderOutline(implant, 2, ([x, , z]) => [x, z, 0], true));
  assert.ok(Math.abs(w2 - 4) < 0.02 && Math.abs(h2 - 10) < 1e-9, 'di foto terlihat bayangan utuhnya');
  assert.deepEqual(cylinderOutline(implant, 2, ([x, y, z]) => [x, z, y - 3], false), [], 'bidang yang tidak memotong implan tidak menggambar apa pun');
});

test('saraf yang sejajar bidang digambar sebagai jalur', () => {
  const line = [[0, 0, 3], [1, 0, 0.5], [2, 0, -0.4], [3, 0, 0.9], [4, 0, 2], [5, 0, 0.1]];
  assert.deepEqual(runsWithin(line, 1).map((run) => run.length), [3, 1]);
  assert.deepEqual(runsWithin([], 1), []);
});
