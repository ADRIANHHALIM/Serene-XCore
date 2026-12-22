import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrate, createRadiograph, filteredImage, isUpright, scaleFrom, turn, turnedImage, unturn, UPRIGHT } from './radiograph.mjs';
import { buildWindowLut, buildWindowPresets } from './windowing.mjs';
import { measure } from '../state/measurements.mjs';
import { fromPictureRecord, toPictureRecord } from '../state/pictureRecords.mjs';
import { assessImplant, fromStoredPlan, implantFrom, insertAlongArch, toStoredPlan } from '../state/plan.mjs';
import { openMatters } from '../state/guidance.mjs';
import { createWorkspaceState, lookOf, workspaceReducer } from '../state/workspaceState.mjs';
import { toWireAnnotation } from '../../utils/wireFormat.mjs';
import { formatMeasurement } from '../strings.id.mjs';

const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} ≠ ${b}`);
const picture = (extra = {}, width = 400, height = 200) => createRadiograph({
  seriesUid: 'foto', width, height, bytesPerPixel: 1, valueRange: [0, 255], window: [0, 255], ...extra,
}, Uint8Array.from({ length: width * height }, (_, i) => i % 251).buffer);
const manual = (mm) => ({ manualCalibration: { mm_per_pixel: mm, reference_label: 'Bola 5 mm', reference_length_mm: 5 } });
const start = (volume) => createWorkspaceState({ volume, presets: buildWindowPresets(volume) });
const run = (state, ...actions) => actions.reduce(workspaceReducer, state);
const line = { kind: 'distance', points: [[100, 50, 0], [200, 50, 0]] };

test('tanpa skala tidak pernah ada milimeter', () => {
  assert.equal(picture().scale, null);
  assert.equal(scaleFrom({ spacing: [0.25, 0.25], spacingSource: null }), null, 'angka tanpa sumber ditolak');
  assert.equal(scaleFrom({ spacing: [0.1, 0.1], spacingSource: 'object', manualCalibration: { mm_per_pixel: 900 } }).source, 'object', 'kalibrasi tak masuk akal diabaikan');
  assert.deepEqual(measure(line, picture()), { value: 100, unit: 'px' });
  assert.equal(formatMeasurement(measure(line, picture())), '100 px');
  assert.deepEqual(measure(line, picture(manual(0.1))), { value: 10, unit: 'mm' });
});

test('kalibrasi manusia mengalahkan berkas, dan mengoreksi semua ukuran sekaligus', () => {
  const file = { spacing: [0.15, 0.15], spacingSource: 'detector' };
  assert.equal(picture({ ...file, ...manual(0.12) }).scale.source, 'manual');
  const before = start(picture(file));
  const after = run(before, { type: 'scale', scale: scaleFrom(manual(0.12)) });
  near(measure(line, before.volume).value, 15);
  near(measure(line, after.volume).value, 12);
});

test('garis acuan: hasil dihitung, yang mustahil ditolak dengan alasannya', () => {
  assert.deepEqual(calibrate([[0, 0], [30, 40]], 5), { mm: 0.1 });
  assert.equal(calibrate([[0, 0], [3, 4]], 5).problem, 'short');
  assert.equal(calibrate([[0, 0], [300, 0]], 0).problem, 'length');
  assert.equal(calibrate([[0, 0], [300, 0]], 5000).problem, 'range');
});

test('kehilangan tulang adalah persen, dengan atau tanpa skala', () => {
  const perio = { kind: 'perio', points: [[10, 10, 0], [14, 35, 0], [10, 110, 0]] };
  assert.deepEqual([measure(perio, picture()).value, measure(perio, picture()).lossMm], [25, null]);
  near(measure(perio, picture(manual(0.1))).value, 25);
  near(measure(perio, picture(manual(0.1))).lossMm, 2.5);
});

test('memutar dan mencerminkan: titik dan piksel selalu pindah bersama', () => {
  const source = { width: 3, height: 2, data: Uint16Array.from([1, 2, 3, 4, 5, 6]) };
  assert.deepEqual([...turnedImage(source, { rotation: 90, mirrored: false }).data], [4, 1, 5, 2, 6, 3]);
  assert.deepEqual([...turnedImage(source, { rotation: 0, mirrored: true }).data], [3, 2, 1, 6, 5, 4]);
  [0, 90, 180, 270].forEach((rotation) => [false, true].forEach((mirrored) => {
    const orientation = { rotation, mirrored };
    const turned = turnedImage(source, orientation);
    for (let y = 0; y < 2; y += 1) for (let x = 0; x < 3; x += 1) {
      const [u, v] = turn([x - 1, y - 0.5], orientation);
      const at = Math.round(u + ((turned.width - 1) / 2)) + (Math.round(v + ((turned.height - 1) / 2)) * turned.width);
      assert.equal(turned.data[at], source.data[x + (y * 3)], `${rotation} ${mirrored}`);
      const back = unturn([u, v], orientation);
      near(back[0], x - 1); near(back[1], y - 0.5);
    }
  }));
});

test('cermin selalu membalik yang terlihat di layar, juga setelah diputar', () => {
  const turned = run(start(picture()), { type: 'rotate', by: 90 });
  const mirrored = run(turned, { type: 'mirror' });
  const [a, b] = [turn([7, 3], turned.orientation), turn([7, 3], mirrored.orientation)];
  assert.deepEqual([b[0], b[1]], [-a[0], a[1]]);
  assert.ok(isUpright(run(mirrored, { type: 'mirror' }, { type: 'rotate', by: -90 }).orientation));
});

test('filter tidak mengubah citra asli dan tetap berada di skala nilainya', () => {
  const volume = picture({ window: [20, 220] });
  const copy = volume.data.slice();
  const filtered = filteredImage(volume, 'caries');
  assert.deepEqual(volume.data, copy);
  assert.equal(filteredImage(volume, 'none').data, volume.data);
  assert.notDeepEqual(filtered.data, volume.data);
  const lut = buildWindowLut(volume, buildWindowPresets(volume).auto);
  const seen = filtered.data.map((value) => lut[value] & 255);
  assert.ok(Math.max(...seen) > 200 && Math.min(...seen) < 40);
});

test('ukuran dan catatan bertahan lewat format 2D yang sudah dipakai aplikasi', () => {
  const volume = picture(manual(0.1));
  [
    { id: 'a', kind: 'distance', points: [[100, 50, 0], [200, 50, 0]], label: 'celah' },
    { id: 'b', kind: 'angle', points: [[10, 10, 0], [40, 40, 0], [90, 10, 0]], label: '' },
    { id: 'c', kind: 'perio', points: [[10, 10, 0], [10, 35, 0], [10, 110, 0]], label: '' },
    { id: 'd', kind: 'arrow', points: [[10, 10, 0], [60, 80, 0]], label: 'lesi' },
    { id: 'e', kind: 'text', points: [[120, 80, 0]], label: 'catatan' },
  ].forEach((object) => {
    const wire = JSON.parse(JSON.stringify(toWireAnnotation(toPictureRecord({ ...object, locked: true }, volume))));
    const back = fromPictureRecord(wire, volume);
    assert.deepEqual([back.id, back.kind, back.label, back.locked], [object.id, object.kind, object.label, true]);
    back.points.forEach((point, i) => point.forEach((value, axis) => near(value, object.points[i][axis], 0.01)));
    // Menyimpan lagi tidak boleh membuat rekaman kedua.
    assert.equal(toPictureRecord(back, volume).id, wire.id);
  });
  assert.equal(toPictureRecord({ id: 'k', kind: 'keyview', planeId: null, points: [[1, 2, 0]], look: {} }, volume).viewer_type, '2d');
});

test('temuan klinis di rekaman lama tidak hilang saat catatannya diubah', () => {
  const volume = picture();
  const old = { id: 'lama-1', type: 'arrow', viewer_type: '2d', label: 'karies', coordinates: { start: { x: 0.1, y: 0.2 }, end: { x: 0.3, y: 0.4 } }, metadata: { finding_type: 'caries', severity: 'S3', tooth_number: '36', surface: 'distal' }, review_status: 'submitted' };
  const saved = toPictureRecord({ ...fromPictureRecord(old, volume), label: 'karies distal' }, volume);
  assert.deepEqual([saved.id, saved.label, saved.review_status], ['lama-1', 'karies distal', 'submitted']);
  assert.deepEqual([saved.metadata.finding_type, saved.metadata.severity, saved.metadata.tooth_number], ['caries', 'S3', '36']);
  const region = { id: 'r', type: 'region', label: 'kista', coordinates: { path: [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 0.5, y: 0.5 }] }, metadata: {} };
  const shape = fromPictureRecord(region, volume);
  assert.deepEqual([shape.kind, shape.shape, shape.points[2]], ['shape', 'area', [200, 100, 0]]);
  assert.equal(toPictureRecord(shape, volume), region);
  const measured = { id: 'measurement-2d-7', type: 'measurement', label: '12.34 mm', metadata: { measurement_kind: 'distance_2d', measurement_source_id: '7' }, coordinates: { start: { x: 0, y: 0 }, end: { x: 0.5, y: 0 } } };
  assert.equal(fromPictureRecord(measured, volume).label, '', 'angka otomatis lama bukan catatan, karena bisa basi');
});

test('implan di foto: ukuran mm tetap saat skala berubah, titik lehernya diam', () => {
  const placed = { id: 'i', kind: 'implant', ...implantFrom([100, 50, 0], [100, 150, 0], { mm: 0.1 }) };
  assert.equal(placed.length, 10);
  const state = run({ ...start(picture(manual(0.1))), objects: [placed] }, { type: 'scale', scale: scaleFrom(manual(0.2)) });
  assert.deepEqual(state.objects[0].points, [[100, 50, 0], [100, 100, 0]]);
  assert.equal(state.objects[0].length, 10);
});

test('di foto, jarak yang cukup tetap hanya "cek dulu"; yang dekat tetap ditandai', () => {
  const volume = picture(manual(0.1));
  const implant = { id: 'i', kind: 'implant', diameter: 4, length: 10, points: [[200, 20, 0], [200, 120, 0]] };
  const nerve = (y) => ({ id: 'n', kind: 'nerve', side: 'imageRight', diameter: 2.5, unchecked: [], points: [[100, y, 0], [300, y, 0]] });
  const check = (objects, v = volume) => assessImplant({ ...start(v), objects }, implant).checks.find(({ id }) => id === 'nerve');
  near(check([implant, nerve(162.5)]).value, 3, 0.02);
  assert.deepEqual([check([implant, nerve(162.5)]).verdict, check([implant, nerve(162.5)]).reason], ['review', 'projection']);
  assert.equal(check([implant, nerve(140)]).verdict, 'fail');
  assert.equal(check([implant, nerve(80)]).value, 0, 'memotong');
  assert.equal(check([implant]).verdict, 'open');
  assert.equal(check([implant, nerve(162.5)], picture()).reason, 'noScale');
  const stored = JSON.parse(JSON.stringify(toStoredPlan([{ ...implant, tooth: '36', label: '', locked: false, planeId: null, boneChecked: false }], { flat: true })));
  assert.equal(fromStoredPlan({ implants: stored.implants })[0].length, 10, 'panjang dibaca dalam mm, bukan dari piksel');
});

test('titik saraf di foto disisipkan di tempat terpendek', () => {
  const state = { ...start(picture()), objects: [] };
  assert.equal(insertAlongArch(state, [[0, 0, 0], [100, 0, 0]], [50, 5, 0]), 1);
  assert.equal(insertAlongArch(state, [[0, 0, 0], [100, 0, 0]], [150, 5, 0]), 2);
  assert.equal(insertAlongArch(state, [[0, 0, 0], [100, 0, 0]], [-20, 5, 0]), 0);
});

test('saraf hanya dibagi kiri dan kanan di foto yang memuat kedua sisi rahang', () => {
  const trace = (volume) => run({ ...start(volume), tool: 'nerve' }, ...[20, 90, 160].map((x, i) => ({ type: 'nervePoint', point: [x * (volume.dimensions[0] / 200), 50, 0], checked: true, id: `n${i}` })));
  assert.deepEqual(trace(picture({}, 200, 260)).objects.map(({ side, points }) => [side, points.length]), [['picture', 3]]);
  assert.deepEqual(trace(picture({}, 400, 200)).objects.map(({ side, points }) => [side, points.length]), [['imageLeft', 2], ['imageRight', 1]]);
});

test('alur kalibrasi: dua klik, lalu menunggu panjangnya; Esc membatalkan', () => {
  const click = (point) => ({ type: 'draftPoint', surfaceId: 'image', planeId: 'image', point, id: 'x' });
  const asked = run(start(picture()), { type: 'tool', tool: 'calibrate' }, click([10, 10, 0]), click([60, 10, 0]));
  assert.deepEqual([asked.calibrating.length, asked.objects.length, asked.tool], [2, 0, 'select']);
  assert.equal(run(asked, { type: 'cancel' }).calibrating, null);
  assert.deepEqual(openMatters(start(picture())), []);
  // A length in pixels is honest and asks for nothing; a plan cannot do without a scale.
  assert.deepEqual(openMatters({ ...start(picture()), objects: [line] }), []);
  const nerve = { id: 'n', kind: 'nerve', side: 'picture', points: [[10, 80, 0], [90, 80, 0]], diameter: 2.5, unchecked: [] };
  assert.equal(openMatters({ ...start(picture()), objects: [line, nerve] })[0].text, 'noScaleYet');
});

test('tampilan foto dan CBCT tidak saling tertukar saat dibuka lagi', () => {
  const state = run(start(picture()), { type: 'rotate', by: 90 }, { type: 'filter', filter: 'endo' });
  const look = JSON.parse(JSON.stringify(lookOf(state)));
  const again = createWorkspaceState({ volume: picture(), presets: buildWindowPresets(picture()), resume: look });
  assert.deepEqual([again.layout, again.orientation.rotation, again.filter], ['image', 90, 'endo']);
  assert.equal(createWorkspaceState({ volume: picture(), presets: buildWindowPresets(picture()), resume: { layout: 'mpr' } }).layout, 'image');
  assert.deepEqual(run(state, { type: 'resetViews' }).orientation, UPRIGHT);
});
