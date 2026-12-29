import assert from 'node:assert/strict';
import test from 'node:test';
import { planFigures } from './figures.mjs';

function panorama(teeth) {
  const axis = (axis) => ({ axis, sign: 1 });
  const axial = { u: axis(0), v: axis(1), n: axis(2), uSpacing: 1, vSpacing: 1, nSpacing: 1, width: 60, height: 60, depth: 30 };
  const volume = { origin: [0, 0, 0], spacing: [1, 1, 1], planes: { axial } };
  const arch = { kind: 'arch', points: [[5, 30, 10], [30, 5, 10], [55, 30, 10]] };
  // A note on an implant plane remains in the overview after the implant is removed.
  const notes = teeth.map((tooth, id) => ({ id, kind: 'text', planeId: 'across', points: [[20, 20, 10]], tooth, label: 'Note ' + id }));
  return planFigures({ volume, objects: [arch, ...notes] }).find(({ id }) => id === 'pano');
}

test('a panoramic note without a tooth keeps its text and an empty tooth list', () => {
  const figure = panorama([null]);
  assert.match(figure.text, /Note 0/);
  assert.deepEqual(figure.teeth, []);
});

test('panoramic notes retain distinct tooth numbers when their original plane is gone', () => {
  assert.deepEqual(panorama(['21', '11', '21']).teeth, ['11', '21']);
});
