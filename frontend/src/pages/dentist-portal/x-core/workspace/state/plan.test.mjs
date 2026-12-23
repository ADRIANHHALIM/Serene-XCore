import test from 'node:test';
import assert from 'node:assert/strict';
import { buildArch, extractPanoramic, extractSection, flatHeight, fromFlat, proposeArch, toFlat } from '../volume/arch.mjs';
import { extractFrame, implantFrames, intoFrame, outOfFrame, sectionFrame } from '../volume/frames.mjs';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { assessImplant, fromStoredPlan, implantFrom, insertAlongArch, jawOf, LIMITS, resizeImplant, toothAt, toothSites, toStoredPlan, unreadIn } from './plan.mjs';
import { computeImplant2DOverlayGeometry, createImage2DImplantRecord, createImage2DNerveLine } from '../../utils/radiographImplant2d.mjs';
import { normalizeImplant } from '../../utils/implantMprMath.mjs';
import { openMatters } from './guidance.mjs';

const near = (a, b, tolerance = 1e-6, note = '') => assert.ok(Math.abs(a - b) <= tolerance, `${note} ${a} ≠ ${b}`);
const nearAll = (a, b, tolerance) => a.forEach((value, i) => near(value, b[i], tolerance));

const ORIENTATIONS = {
  standar: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  'dari atas': [[1, 0, 0], [0, 1, 0], [0, 0, -1]],
  terbalik: [[-1, 0, 0], [0, -1, 0], [0, 0, 1]],
};
const U_SHAPE = Array.from({ length: 9 }, (_, i) => { const a = ((-90 + (i * 22.5)) * Math.PI) / 180; return [40 + (Math.sin(a) * 25), 40 - (Math.cos(a) * 28)]; });

/** Phantom: an arch of dense "teeth" plus one bright bead at a known flat position. */
function phantom(direction, bead = null) {
  const dimensions = [160, 160, 60];
  const volume = createSourceVolume({ seriesUid: 'f', dimensions, spacing: [0.5, 0.5, 0.5], origin: [-7, 3, 11], direction, valueRange: [0, 65535] }, new Uint16Array(160 * 160 * 60).fill(8000));
  const arch = buildArch(U_SHAPE);
  const onJaw = Uint8Array.from({ length: 160 * 160 }, (_, i) => { const { point } = arch.at(arch.locate([(i % 160) / 2, Math.floor(i / 160) / 2]).s); return Math.hypot(point[0] - ((i % 160) / 2), point[1] - (Math.floor(i / 160) / 2)) < 4 ? 1 : 0; });
  for (let k = 0; k < 60; k += 1) for (let j = 0; j < 160; j += 1) for (let i = 0; i < 160; i += 1) {
    const flat = toFlat(volume, [-7 + (i * 0.5), 3 + (j * 0.5), 11 + (k * 0.5)]);
    const at = i + (j * 160) + (k * 160 * 160);
    if (flat[2] > 10 && flat[2] < 22 && onJaw[(Math.round(flat[1] * 2) * 160) + Math.round(flat[0] * 2)]) volume.data[at] = 40000;
    if (bead && Math.hypot(flat[0] - bead[0], flat[1] - bead[1], flat[2] - bead[2]) < 1.2) volume.data[at] = 65000;
  }
  return { volume, arch };
}
const brightest = ({ data, width }) => { let best = 0; let sx = 0; let sy = 0; let n = 0; data.forEach((v) => { best = Math.max(best, v); }); data.forEach((v, i) => { if (v > best * 0.93) { sx += i % width; sy += Math.floor(i / width); n += 1; } }); return [sx / n, sy / n]; };

Object.entries(ORIENTATIONS).forEach(([name, direction]) => {
  test(`panoramik dan potongan menaruh benda di tempat yang benar, orientasi ${name}`, () => {
    const probe = buildArch(U_SHAPE);
    const s = probe.length * 0.3;
    const { point, outward } = probe.at(s);
    const bead = [point[0] + (outward[0] * 5), point[1] + (outward[1] * 5), 24];
    const { volume, arch } = phantom(direction, bead);
    nearAll(toFlat(volume, fromFlat(volume, bead)), bead);

    const pano = extractPanoramic(volume, arch, { thicknessMm: 14, mode: 'max' });
    const [px, py] = brightest(pano);
    near(px * pano.uSpacing, s, 0.6, 'letak sepanjang kurva');
    near(py * pano.vSpacing, flatHeight(volume) - 24, 0.5, 'tinggi');

    const section = extractSection(volume, arch, s);
    const [cx, cy] = brightest(section);
    near((cx - ((section.width - 1) / 2)) * section.uSpacing, -5, 0.5, 'sisi pipi di kiri');
    near(cy * section.vSpacing, flatHeight(volume) - 24, 0.5);

    const located = arch.locate(bead);
    near(located.s, s, 0.05);
    near(located.outside, 5, 0.05);
  });
});

test('potongan dan bidang bebas menghasilkan citra yang sama', () => {
  const { volume, arch } = phantom(ORIENTATIONS['dari atas']);
  const s = arch.length * 0.62;
  const a = extractSection(volume, arch, s, { thicknessMm: 0 });
  const frame = sectionFrame(volume, arch, s);
  const b = extractFrame(volume, frame);
  assert.deepEqual([a.width, a.height], [b.width, b.height]);
  let worst = 0;
  for (let r = 1; r < a.height - 1; r += 1) for (let c = 0; c < a.width; c += 1) worst = Math.max(worst, Math.abs(a.data[(r * a.width) + c] - b.data[(r * b.width) + c]));
  assert.ok(worst <= 2, `beda ${worst}`);
  const world = outOfFrame(frame, [4, -6]);
  nearAll(intoFrame(frame, world), [4, -6, 0]);
});

test('kurva yang digambar dari kiri atau kanan menghasilkan arah yang sama', () => {
  const [a, b] = [buildArch(U_SHAPE), buildArch([...U_SHAPE].reverse())];
  near(a.length, b.length, 1e-9);
  nearAll(a.at(10).outward, b.at(10).outward);
  assert.ok(a.at(a.length / 2).outward[1] < -0.95, 'di depan, arah luar adalah anterior');
});

test('usulan kurva mengikuti gigi fantom', () => {
  const { volume, arch } = phantom(ORIENTATIONS.standar);
  const proposed = buildArch(proposeArch(volume));
  for (let s = 15; s < proposed.length - 15; s += 5) assert.ok(Math.abs(arch.locate(proposed.at(s).point).outside) < 3, `s=${s}`);
});

const state = (volume, objects = [], extra = {}) => ({ volume, objects, proposal: null, layout: 'arch', limits: LIMITS, ...extra });
const { volume } = phantom(ORIENTATIONS.standar);
const at = (flat) => fromFlat(volume, flat);
const arch = { id: 'arch', kind: 'arch', points: U_SHAPE.map(([x, y]) => at([x, y, 10])) };
const lowerImplant = (extra = {}) => ({ id: 'i', kind: 'implant', tooth: '46', ...implantFrom(at([15, 30, 20]), at([15, 30, 10])), ...extra });
const nerveAt = (gap, extra = {}) => ({ id: 'nerve-right', kind: 'nerve', side: 'right', diameter: 2.5, unchecked: [], points: [18, 30, 40].map((y) => at([15, y, 10 - gap - 1.25])), ...extra });

test('jarak implan ke saraf dihitung dari permukaan ke permukaan', () => {
  const verdict = (gap) => assessImplant(state(volume, [arch, lowerImplant(), nerveAt(gap)]), lowerImplant()).checks.find(({ id }) => id === 'nerve');
  near(verdict(3).value, 3, 0.12);
  assert.equal(verdict(3).verdict, 'pass');
  assert.equal(verdict(1.5).verdict, 'fail');
});

test('saraf yang lewat serong di bawah ujung dihitung ke tepi silinder, bukan ke ujung yang membulat', () => {
  // 4 mm below the tip and 5 mm aside, around an implant of 4.1 mm and a canal of 2.5 mm.
  const nerve = nerveAt(0, { points: [18, 30, 40].map((y) => at([20, y, 6])) });
  const { value } = assessImplant(state(volume, [arch, lowerImplant(), nerve]), lowerImplant()).checks.find(({ id }) => id === 'nerve');
  near(value, Math.hypot(4, 5 - 2.05) - 1.25, 0.02);
  const deeper = lowerImplant({ id: 'j', ...implantFrom(at([15, 36, 7]), at([15, 36, -3])) });
  const gap = assessImplant(state(volume, [lowerImplant(), deeper]), lowerImplant()).checks.find(({ id }) => id === 'implant');
  near(gap.value, Math.hypot(3, 6 - 4.1), 0.05);
});

test('saraf yang belum ada, belum sampai, atau belum dicek tidak pernah dianggap aman', () => {
  const check = (objects) => assessImplant(state(volume, objects), lowerImplant()).checks.find(({ id }) => id === 'nerve');
  assert.deepEqual([check([arch, lowerImplant()]).verdict, check([arch, lowerImplant()]).reason], ['open', 'nerveMissing']);
  const otherSide = nerveAt(3, { id: 'nerve-left', side: 'left', points: [18, 30, 40].map((y) => at([65, y, 5])) });
  assert.equal(check([arch, lowerImplant(), otherSide]).verdict, 'open');
  const short = nerveAt(3, { points: [45, 50].map((y) => at([15, y, 5])) });
  assert.equal(check([arch, lowerImplant(), short]).reason, 'nerveShort');
  assert.equal(check([arch, lowerImplant(), nerveAt(3, { unchecked: [1] })]).verdict, 'review');
  assert.equal(assessImplant(state(volume, [arch, lowerImplant(), nerveAt(3)]), lowerImplant()).verdict, 'open', 'akar dan dinding tulang tetap harus dilihat');
});

test('rahang dibaca dari arah implan, dan saraf mandibula tidak berlaku di rahang atas', () => {
  const upper = { id: 'u', kind: 'implant', ...implantFrom(at([15, 30, 10]), at([15, 30, 20])) };
  assert.equal(jawOf(volume, upper), 'upper');
  assert.equal(jawOf(volume, lowerImplant()), 'lower');
  assert.ok(!assessImplant(state(volume, [upper]), upper).checks.some(({ id }) => id === 'nerve'));
});

test('jarak antarimplan dan tepi pemindaian', () => {
  const beside = lowerImplant({ id: 'j', ...implantFrom(at([15, 36, 20]), at([15, 36, 10])) });
  const gap = assessImplant(state(volume, [lowerImplant(), beside]), lowerImplant()).checks.find(({ id }) => id === 'implant');
  near(gap.value, 6 - 4.1, 0.05);
  assert.equal(gap.verdict, 'fail');
  const outside = lowerImplant(implantFrom(at([15, 30, 5]), at([15, 30, -6])));
  assert.ok(assessImplant(state(volume, [outside]), outside).checks.some(({ id, verdict }) => id === 'edge' && verdict === 'fail'));
});

test('ukuran implan berubah tanpa memindahkan mahkota atau arahnya', () => {
  const longer = resizeImplant(lowerImplant(), { length: 13 });
  nearAll(longer.points[0], lowerImplant().points[0]);
  nearAll(toFlat(volume, longer.points[1]), [15, 30, 7]);
});

test('implan berdiri tegak di kedua bidang sejajarnya', () => {
  const tilted = { points: [at([15, 30, 20]), at([18, 32, 10])] };
  const { across, along: lengthwise } = implantFrames(volume, buildArch(U_SHAPE), { collar: tilted.points[0], apex: tilted.points[1] });
  [across, lengthwise].forEach((frame) => {
    const [collar, apex] = tilted.points.map((point) => intoFrame(frame, point));
    nearAll([collar[0], collar[2], apex[0], apex[2]], [0, 0, 0, 0], 1e-9);
    assert.ok(collar[1] < apex[1], 'superior tetap di atas');
  });
});

test('nomor gigi hanya ada bila orientasi diketahui', () => {
  const curve = buildArch(U_SHAPE);
  const lower = toothSites(volume, curve, 'lower');
  assert.ok(lower.findIndex(({ tooth }) => tooth === '46') < lower.findIndex(({ tooth }) => tooth === '36'), 'kanan pasien di kiri');
  assert.equal(toothAt(lower, curve.frontS + 1), '31');
  assert.deepEqual(toothSites({ ...volume, orientationKnown: false }, curve, 'lower'), []);
});

test('titik saraf boleh diklik dalam urutan apa pun', () => {
  const s = state(volume, [arch]);
  const [a, b, c] = [45, 30, 20].map((y) => at([15, y, 5]));
  assert.equal(insertAlongArch(s, [a, c], b), 1);
});

test('rencana bertahan utuh lewat format simpan, dan rencana lama tetap terbaca', () => {
  const objects = [lowerImplant({ label: 'tahap dua', locked: true, planeId: null, boneChecked: true }), nerveAt(3, { unchecked: [2], label: '', locked: false, planeId: null })];
  const stored = JSON.parse(JSON.stringify(toStoredPlan(objects)));
  assert.deepEqual(fromStoredPlan({ implants: stored.implants, nerveCanals: stored.nerve_canals }), objects);
  const [old] = fromStoredPlan({ implants: [{ id: 7, position: [1, 2, 3], pitchDeg: 0, rollDeg: 0, diameter: 4, length: 10 }] });
  nearAll([...old.points[0], ...old.points[1]], [1, 2, 8, 1, 2, -2]);
  assert.deepEqual(fromStoredPlan({ nerveCanals: [{ id: 'ian_left', side: 'left', points: [[1, 2, 3], [4, 5, 6]] }] })[0].unchecked, [0, 1]);
});

test('daftar perhatian kosong di pemindaian baru dan mengikuti pekerjaan', () => {
  assert.deepEqual(openMatters(state(volume, [], { layout: 'mpr', proposal: arch.points })), []);
  const ids = (objects) => openMatters(state(volume, objects)).map(({ text }) => text);
  assert.deepEqual(ids([arch, lowerImplant()]), ['nerveMissing', 'byEye']);
  assert.deepEqual(ids([arch, lowerImplant({ boneChecked: true }), nerveAt(3)]), []);
  assert.equal(ids([arch, lowerImplant({ boneChecked: true }), nerveAt(1)])[0], 'implantFail_nerve');
});

const again = (plan) => { const { implants, nerve_canals: nerveCanals } = JSON.parse(JSON.stringify(plan)); return { implants, nerveCanals }; };
const photo = (scale) => ({ flat: true, dimensions: [2000, 1000, 1], scale: scale && { mm: [scale, scale] } });

test('implan foto dari viewer lama terbaca di sini, dan sebaliknya', () => {
  const calibration = { isCalibrated: true, mmPerPx: 0.1, pxPerMm: 10 };
  const theirs = createImage2DImplantRecord({ id: 'lama', positionPx: [400, 300], rotationDeg: 20, diameterMm: 4.1, lengthMm: 10, attachments: { crown: true } });
  const line = createImage2DNerveLine({ id: 'ian', pointsPx: [[10, 10], [50, 20], [90, 30]] });
  const [implant, nerve] = fromStoredPlan({ implants: [theirs], nerveCanals: [line] }, photo(0.1));
  const drawn = computeImplant2DOverlayGeometry(theirs, calibration);
  nearAll(implant.points[0], [...drawn.collarPx, 0], 1e-6);
  nearAll(implant.points[1], [...drawn.apexPx, 0], 1e-6);
  assert.deepEqual([implant.diameter, implant.length, nerve.points.length, nerve.unchecked], [4.1, 10, 3, []]);

  const [back] = toStoredPlan([implant], { flat: true }).implants;
  const redrawn = computeImplant2DOverlayGeometry(back, calibration);
  nearAll(redrawn.collarPx, drawn.collarPx, 1e-6);
  nearAll(redrawn.apexPx, drawn.apexPx, 1e-6);
  assert.equal(back.attachments.crown, true, 'mahkota dari viewer lama tidak hilang');

  // Moved and made longer over there: the centre and the size count, not our old points.
  const [moved] = fromStoredPlan({ implants: [{ ...back, positionPx: [420, 300], lengthMm: 12 }] }, photo(0.1)).map(({ points, length }) => ({ middle: (points[0][0] + points[1][0]) / 2, length }));
  near(moved.middle, 420);
  assert.equal(moved.length, 12);
});

test('yang belum bisa digambar tidak pernah terhapus saat menyimpan', () => {
  const theirs = createImage2DImplantRecord({ id: 'lama', positionPx: [400, 300] });
  const plan = { implants: [theirs], nerveCanals: [{ id: 'kosong', points: [] }] };
  const found = fromStoredPlan(plan, photo(null));
  assert.deepEqual(found, [], 'tanpa skala panjangnya tidak diketahui');
  assert.deepEqual(unreadIn(plan, found), { implants: [theirs], nerve_canals: [] });
  assert.deepEqual(unreadIn(plan, fromStoredPlan(plan, photo(0.1))).implants, []);
});

test('viewer 3D lama membalik implan rahang atas; arah yang digambar di sini tetap', () => {
  const upper = { id: 'a', kind: 'implant', planeId: null, points: [[0, 0, 0], [3.42, 0, 9.397]], diameter: 4.1, length: Math.hypot(3.42, 9.397), tooth: '16', label: '', locked: false, boneChecked: false };
  const [stored] = again(toStoredPlan([upper])).implants;
  const theirs = normalizeImplant(normalizeImplant(stored));
  const read = (item) => fromStoredPlan({ implants: [item] })[0].points;
  assert.deepEqual(read(theirs), upper.points);
  // Pushed 2 mm to the side over there: it moves here too, and still points up.
  const [collar, apex] = read({ ...theirs, position: theirs.position.map((value, axis) => value + (axis === 0 ? 2 : 0)) });
  nearAll(collar, [2, 0, 0], 0.02);
  nearAll(apex, [5.42, 0, 9.397], 0.02);
});

test('bagian di atas implan ikut tersimpan; ukuran yang mengikuti diameter dihitung ulang', () => {
  const item = { id: 1, position: [0, 0, 0], direction: [0, 0, -1], diameter: 4.1, length: 10, crownEnabled: true, crownType: 'molar', sleeveInnerDiameterMm: 4.6 };
  const [implant] = fromStoredPlan({ implants: [item] });
  assert.equal(toStoredPlan([implant]).implants[0].sleeveInnerDiameterMm, 4.6);
  const [wider] = toStoredPlan([resizeImplant(implant, { diameter: 5 })]).implants;
  assert.deepEqual([wider.crownEnabled, wider.crownType, 'sleeveInnerDiameterMm' in wider], [true, 'molar', false]);
});
