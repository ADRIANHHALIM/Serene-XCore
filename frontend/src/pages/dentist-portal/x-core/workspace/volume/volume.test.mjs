import test from 'node:test';
import assert from 'node:assert/strict';
import { arrangePanes, paneProjection } from './arrange.mjs';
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

test('tiga bidang memakai satu skala dan sumbu bersamanya sejajar', () => {
  const planes = buildPlanes({ dimensions: [400, 300, 80], spacing: [0.25, 0.25, 0.5], direction: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] });
  const { columns, rows, scale } = arrangePanes(planes, ['axial', 'volume', 'coronal', 'sagittal'], { width: 1301, height: 801 });
  assert.ok(Math.abs(columns[0] + columns[1] - 1300) < 1e-9 && Math.abs(rows[0] + rows[1] - 800) < 1e-9);
  const centre = [120, 90, 33];
  const [axial, coronal, sagittal] = [['axial', 0, 0], ['coronal', 0, 1], ['sagittal', 1, 1]].map(([id, column, row]) => (
    paneProjection(planes[id], { width: columns[column], height: rows[row] }, scale * 3, centre)));
  const point = [201, 44, 60];
  assert.ok(Math.abs(axial.toScreen(point)[0] - coronal.toScreen(point)[0]) < 1e-9, 'aksial dan koronal: kiri-kanan segaris');
  assert.ok(Math.abs(coronal.toScreen(point)[1] - sagittal.toScreen(point)[1]) < 1e-9, 'koronal dan sagital: tinggi segaris');
  axial.toIndex(...axial.toScreen(point), point[2]).forEach((value, axis) => assert.ok(Math.abs(value - point[axis]) < 1e-9));
});

test('seluruh pemindaian muat di panelnya, juga saat sangat pipih', () => {
  [[401, 401, 160], [401, 401, 20], [200, 200, 600]].forEach((dimensions) => {
    const planes = buildPlanes({ dimensions, spacing: [0.25, 0.25, 0.25], direction: null });
    const { columns, rows, scale } = arrangePanes(planes, ['axial', 'volume', 'coronal', 'sagittal'], { width: 1300, height: 760 });
    [['axial', 0, 0], ['coronal', 0, 1], ['sagittal', 1, 1]].forEach(([id, column, row]) => {
      assert.ok(planes[id].width * planes[id].uSpacing * scale <= columns[column], id);
      assert.ok(planes[id].height * planes[id].vSpacing * scale <= rows[row], id);
    });
  });
});

test('profil irisan mengikuti nomor irisan walau urutan simpannya terbalik', () => {
  const data = new Uint16Array(4 * 4 * 5);
  data.fill(60000, 4 * 4 * 4); // irisan simpan terakhir padat
  const make = (z) => createSourceVolume({ seriesUid: 'p', dimensions: [4, 4, 5], spacing: [1, 1, 1], origin: [0, 0, 0], direction: [[1, 0, 0], [0, 1, 0], [0, 0, z]], valueRange: [0, 1] }, data);
  const [up, down] = [make(1), make(-1)];
  assert.deepEqual([...denseProfile(up, up.planes.axial, 50000, 1)], [0, 0, 0, 0, 1]);
  assert.deepEqual([...denseProfile(down, down.planes.axial, 50000, 1)], [1, 0, 0, 0, 0]);
});
