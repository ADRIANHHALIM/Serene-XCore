import test from 'node:test';
import assert from 'node:assert/strict';
import { fromFlat, toFlat } from '../volume/arch.mjs';
import { extractFrame } from '../volume/frames.mjs';
import { besideFrames, blockAround, findHead, inScan, isJoint, jointFrames, likelyHeads, overview, steadySpaces } from '../volume/joint.mjs';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { buildWindowPresets } from '../volume/windowing.mjs';
import { fromRecord, toRecord } from './measurements.mjs';
import { openMatters } from './guidance.mjs';
import { jointAt, planesOf, pointsOf, readingOf } from './joints.mjs';
import { arrangePanes } from '../volume/arrange.mjs';
import { t } from '../strings.id.mjs';
import { createWorkspaceState, visiblePanes, workspaceReducer } from './workspaceState.mjs';

const MM = 0.4;
const SIZE = [290, 140, 120]; // 116 x 56 x 48 mm
const HEAD = { long: 9.5, deep: 4, tall: 5 };

/**
 * Two condyles in their sockets: a shell of bone around marrow on a neck, under a shell with
 * the space in between. `right` and `left` are { at, turn, back }, in flat millimetres: where
 * the head is, how far its axis is turned, and how much further back its socket lies.
 */
function jaw(joints, { space = 2.5, noise = 700 } = {}) {
  const data = new Uint16Array(SIZE[0] * SIZE[1] * SIZE[2]);
  let seed = 5;
  const random = () => { seed = ((seed * 1103515245) + 12345) % 2147483648; return (seed / 2147483648) - 0.5; };
  const shapes = joints.map(({ at, turn, back = 0 }) => ({ at, back, c: Math.cos((turn * Math.PI) / 180), s: Math.sin((turn * Math.PI) / 180) }));
  const inOval = (a, b, h, [A, B, C]) => ((a / A) ** 2) + ((b / B) ** 2) + ((h / C) ** 2) <= 1;
  for (let k = 0, o = 0; k < SIZE[2]; k += 1) for (let j = 0; j < SIZE[1]; j += 1) for (let i = 0; i < SIZE[0]; i += 1, o += 1) {
    let grey = 18000;
    for (const { at, back, c, s } of shapes) {
      const [x, y, h] = [(i * MM) - at[0], (j * MM) - at[1], (k * MM) - at[2]];
      if (Math.hypot(x, y) > 20) continue;
      const [a, b] = [(x * c) + (y * s), (y * c) - (x * s)];
      const { long, deep, tall } = HEAD;
      const neck = h < 0 ? Math.max(0.42, 1 + (h * 0.06)) : 1;
      if (h < 0 && ((a / (long * neck)) ** 2) + ((b / (deep * Math.max(0.7, neck))) ** 2) <= 1) grey = ((a / ((long * neck) - 1)) ** 2) + ((b / ((deep * Math.max(0.7, neck)) - 1)) ** 2) <= 1 ? 21000 : 36000;
      else if (inOval(a, b, h, [long, deep, tall])) grey = inOval(a, b, h, [long - 1, deep - 1, tall - 1]) ? 21000 : 36000;
      else if (h > 0 && !inOval(a, b - back, h, [long + 3, deep + 2, tall + space]) && inOval(a, b - back, h, [long + 7, deep + 7, tall + space + 4])) grey = 37000;
      // The side of the skull goes on upwards from the socket.
      if (h > 4 && Math.abs(a) > long + 4 && Math.abs(a) < long + 6 && Math.abs(b) < 6) grey = 37000;
    }
    data[o] = grey + (random() * noise * 4);
  }
  return createSourceVolume({ seriesUid: 's', dimensions: SIZE, spacing: [MM, MM, MM], origin: [-58, -20, 100], direction: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], valueRange: [0, 4000] }, data);
}
const RIGHT = { at: [20, 28, 24], turn: 24, back: 0.8 };
const LEFT = { at: [96, 28, 24], turn: -12 };
const volume = jaw([RIGHT, LEFT]);

function read(scan, at) {
  const block = blockAround(scan, at);
  const head = findHead(block);
  if (!head) return null;
  const frame = jointFrames(head.poles).across;
  const found = steadySpaces(block, head, frame, besideFrames(frame).map((one) => extractFrame(scan, inScan(scan, one), { thicknessMm: 0.8 })));
  return { head, found, ...pointsOf(scan, head.poles, frame, found) };
}
const about = (value, wanted, by, what) => assert.ok(Math.abs(value - wanted) <= by, `${what}: ${value} bukan ${wanted}`);

test('satu klik di kepala sendi: sumbu, lebar, dan ketiga celahnya', () => {
  [[0, 0, 0], [3, 1, -2], [-4, -1, 3], [0, 4, -5]].forEach((off) => {
    const reading = readingOf(volume, read(volume, RIGHT.at.map((mm, axis) => mm + off[axis])));
    about(reading.turn, 24, 2, 'putaran');
    about(reading.wide, 19, 0.6, 'lebar');
    about(reading.top, 2.5, 0.3, 'celah atas');
    assert.ok(reading.back > reading.front + 0.8, `${reading.front} ${reading.back}`);
    assert.equal(reading.where, 'front', 'soketnya lebih ke belakang, jadi kepalanya di depan');
  });
  const left = readingOf(volume, read(volume, LEFT.at));
  about(left.turn, 12, 2, 'putaran kiri');
  about(left.front, left.back, 0.3, 'depan sama dengan belakang');
  assert.equal(left.where, 'middle');
});

test('tidak ada kepala sendi: tidak ada jawaban', () => {
  assert.equal(findHead(blockAround(volume, [58, 28, 24])), null);
});

test('kedua sendi ditemukan tanpa ditunjukkan, dan hanya itu', async () => {
  let pauses = 0;
  const likely = likelyHeads(await overview(volume, async () => { pauses += 1; }));
  assert.ok(pauses > 3, 'layar tidak dibiarkan menunggu');
  [['right', RIGHT], ['left', LEFT]].forEach(([side, { at }]) => {
    const [first] = likely[side];
    assert.ok(Math.hypot(first.at[0] - at[0], first.at[1] - at[1]) < 4, side);
    const joint = read(volume, first.at);
    assert.equal(isJoint(joint.head, joint.found, side), true);
    assert.equal(isJoint({ ...joint.head, wide: 31 }, joint.found, side), false);
    assert.equal(isJoint(joint.head, { ...joint.found, top: null }, side), false, 'tanpa soket di atasnya');
  });
});

const start = () => createWorkspaceState({ volume, presets: buildWindowPresets(volume) });
const run = (state, ...actions) => actions.reduce(workspaceReducer, state);
const found = [RIGHT, LEFT].map(({ at }, i) => { const { points, spaces } = read(volume, at); return { id: `s${i}`, points, spaces }; });
const both = () => run(start(), { type: 'layout', layout: 'tmj' }, { type: 'jointSeek', id: 'x' }, { type: 'jointsFound', id: 'x', joints: found });

test('tata letak TMJ: satu tempat untuk memulai, lalu dua kolom dengan satu skala', () => {
  const empty = run(start(), { type: 'layout', layout: 'tmj' });
  assert.deepEqual(visiblePanes(empty), ['axial', 'volume', 'joints']);
  const state = both();
  assert.deepEqual(visiblePanes(state), ['axial', 'volume', 'jointRight', 'jointLeft', 'poleRight', 'poleLeft']);
  assert.deepEqual([state.seeking, state.objects.length, state.past.length], [null, 2, 1], 'satu langkah untuk keduanya');
  const { rects, scales } = arrangePanes({ layout: 'tmj', panes: visiblePanes(state), volume, size: { width: 1500, height: 800 } });
  assert.equal(new Set(Object.values(scales)).size, 1);
  assert.equal(rects.jointRight.top, rects.jointLeft.top);
  assert.equal(rects.jointRight.left, rects.poleRight.left);
  assert.equal(rects.jointLeft.left + rects.jointLeft.width, 1500);
  assert.equal(rects.poleLeft.top + rects.poleLeft.height, 800);
});

test('setiap sisi punya satu sendi; yang baru menggantikan, yang dikunci tetap', () => {
  const state = both();
  assert.deepEqual(['right', 'left'].map((side) => jointAt(state, side).side), ['right', 'left']);
  const again = run(state, { type: 'jointSeek', id: 'y' }, { type: 'jointsFound', id: 'y', joints: [{ ...found[0], id: 'baru' }] });
  assert.equal(again.objects.length, 2);
  assert.equal(again.selectedId, 's0', 'tetap sendi yang sama, dengan catatannya');
  const locked = run(state, { type: 'update', id: 's0', patch: { locked: true } }, { type: 'jointSeek', id: 'y' }, { type: 'jointsFound', id: 'y', joints: [{ ...found[0], points: found[1].points.map((p) => [p[0] - 76, p[1], p[2]]) }] });
  assert.deepEqual(jointAt(locked, 'right').points, found[0].points);
  assert.equal(run(state, { type: 'jointsFound', id: 'lama', joints: [] }), state, 'jawaban untuk pertanyaan lama diabaikan');
});

test('sumbu digeser: celah lama hilang sampai diukur lagi, dalam satu langkah', () => {
  const state = run(both(), { type: 'dragStart', id: 's0' }, { type: 'dragPoint', id: 's0', pointIndex: 0, delta: [0, 1, 0] }, { type: 'dragPoint', id: 's0', pointIndex: 0, delta: [0, 2, 0] }, { type: 'dragEnd' });
  const moved = jointAt(state, 'right');
  assert.deepEqual([moved.points.length, moved.spaces, moved.pending], [2, [], true]);
  const answered = run(state, { type: 'jointSpaces', of: moved, points: found[0].points, spaces: found[0].spaces });
  assert.equal(jointAt(answered, 'right').pending, false);
  assert.equal(answered.past.length, 2);
  assert.deepEqual(jointAt(run(answered, { type: 'undo' }), 'right').points, found[0].points);
  assert.equal(run(answered, { type: 'jointSpaces', of: moved, points: [], spaces: [] }).objects.find(({ id }) => id === 's0').points.length, found[0].points.length, 'jawaban terlambat tidak menimpa');
  // One end of a space is just that end.
  const nudged = run(both(), { type: 'update', id: 's1', patch: { checked: true } }, { type: 'dragStart', id: 's1' }, { type: 'dragPoint', id: 's1', pointIndex: 3, delta: [0, 0, 1] }, { type: 'dragEnd' });
  const joint = jointAt(nudged, 'left');
  assert.deepEqual([joint.spaces.length, joint.checked, joint.pending], [3, false, undefined]);
  assert.equal(joint.points[3][2], found[1].points[3][2] + 1);
});

test('dua kutub yang ditandai sendiri menjadi sendi, dan celahnya diminta', () => {
  const poles = found[1].points.slice(0, 2);
  const state = run(start(), { type: 'tool', tool: 'joint', variant: 'poles' }, ...poles.map((point) => ({ type: 'draftPoint', surfaceId: 'axial', planeId: 'axial', point, id: 'z' })));
  assert.deepEqual([state.layout, state.tool, jointAt(state, 'left').pending], ['tmj', 'select', true]);
});

test('bidangnya: tegak, melintang tepat di tengah sumbu, dan kiri layar adalah depan', () => {
  const { across, along } = planesOf(volume, { points: found[0].points });
  const [a, b] = found[0].points.slice(0, 2).map((point) => toFlat(volume, point));
  const axis = [b[0] - a[0], b[1] - a[1]];
  about((across.u[0] * axis[0]) + (across.u[1] * axis[1]), 0, 1e-6, 'tegak lurus sumbu');
  assert.ok(across.u[1] > 0.8, 'kanan layar ke belakang');
  assert.ok(along.u[0] > 0.8, 'kanan layar ke kiri pasien');
  assert.deepEqual(fromFlat(volume, toFlat(volume, across.centre)).map((mm) => Math.round(mm * 100)), across.centre.map((mm) => Math.round(mm * 100)));
});

test('disimpan dan dibaca lagi; yang rusak tidak digambar', () => {
  const joint = { ...jointAt(both(), 'right'), checked: true };
  const record = JSON.parse(JSON.stringify(toRecord(joint, volume)));
  const back = fromRecord(record, volume);
  assert.deepEqual([back.kind, back.side, back.spaces, back.checked, back.points], ['joint', 'right', joint.spaces, true, joint.points]);
  assert.equal(fromRecord({ ...record, metadata: { ...record.metadata, joint: { spaces: ['front'] } } }, volume), null);
  assert.equal(fromRecord({ ...record, metadata: { ...record.metadata, joint: null } }, volume), null);
});

test('belum dilihat orang: dikatakan, sampai ditandai sudah', () => {
  const state = both();
  assert.deepEqual(openMatters(state).map(({ text }) => text), ['jointUnchecked', 'jointUnchecked']);
  assert.equal(openMatters(run(state, { type: 'update', id: 's0', patch: { checked: true } })).length, 1);
});

test('letaknya dalam kata: di sekitar batas 12% angkanya tidak membantah katanya', () => {
  const said = [['front', 12.4], ['middle', 11.8], ['back', -12.3], ['front', 13.4], ['middle', -0.3]].map(([where, share]) => t.joint.where(where, share));
  assert.deepEqual(said, ['lebih ke depan (+12,4%)', 'di tengah (+11,8%)', 'lebih ke belakang (−12,3%)', 'lebih ke depan (+13%)', 'di tengah (0%)']);
});
