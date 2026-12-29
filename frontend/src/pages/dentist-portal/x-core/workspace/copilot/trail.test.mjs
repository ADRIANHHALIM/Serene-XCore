import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHands } from './hands.mjs';
import { endStep, readTrail, withStep, withWords } from './trail.mjs';

test('a rejected annotation keeps its call, reason and code after recovery', async () => {
  const work = createHands({ desk: () => ({ state: { volume: { flat: true } } }) });
  const args = { kind: 'arrow', picture: 'p7' };
  const { sent } = await work('draw', args);
  assert.equal(sent.code, 'unknown_picture');
  let trail = endStep(withStep([], { name: 'draw', call: 'a', args }), 'a', sent);
  trail = endStep(withStep(trail, { name: 'draw', call: 'b', args: { kind: 'region' } }), 'b',
    { text: JSON.stringify({ name: 'Region', ref: 'o1' }) });
  const { answer, refused, drawn, groups } = readTrail(withWords(trail, 'text', 'Selesai'));
  assert.equal(refused, 1);
  assert.equal(drawn, 1);
  assert.equal(answer, 'Selesai');
  const [first, second] = groups[0].rows;
  assert.equal(first.code, sent.code);
  assert.equal(first.call, 'a');
  assert.equal(first.refused, sent.text);
  assert.equal(second.ref, 'o1');
});

test('an unsuccessful look separates image groups and is never counted as an image', () => {
  let trail = [];
  for (const call of ['a', 'b', 'c']) {
    const sent = call === 'b' ? { error: true, text: 'Ditolak' } : { text: '{}', image: 'data' };
    trail = endStep(withStep(trail, { name: 'look', args: { view: 'photo' }, call }), call, sent, {});
  }
  const { groups, seen, refused } = readTrail(trail);
  assert.equal(groups[0].rows.length, 3);
  assert.equal(seen, 2);
  assert.equal(refused, 1);
});
