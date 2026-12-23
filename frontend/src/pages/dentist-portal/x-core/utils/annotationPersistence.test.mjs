import assert from 'node:assert/strict';
import test from 'node:test';
import { annotationSignature, buildAnnotationDraftBackup, mergeAnnotationDraft, readAnnotationDraftBackup, signaturesOf } from './annotationPersistence.mjs';

const row = (id, x = 0, more = {}) => ({ id, type: 'arrow', label: '', coordinates: { x, y: 1 }, metadata: { severity: 'S1' }, updated_at: '2026-01-01T00:00:00Z', ...more });

test('a signature stands for what a record says, not for how or when it was stored', () => {
  const sent = row('a', 12.345678901234567, { source_instance_key: null, confidence_score: 0.7 });
  const stored = {
    ...sent,
    type: undefined,
    annotation_type: 'arrow',
    label: null,
    coordinates: { y: 1, x: 12.345678901234565 },
    source_instance_key: 'series:1:legacy',
    updated_at: '2026-02-02T00:00:00Z',
    created_by: 4,
  };
  assert.equal(annotationSignature(sent), annotationSignature(stored));
  for (const change of [{ coordinates: { x: 12.3457, y: 1 } }, { label: 'x' }, { review_status: 'approved' }, { metadata: { severity: 'S2' } }]) {
    assert.notEqual(annotationSignature(sent), annotationSignature({ ...sent, ...change }));
  }
});

test('a review by somebody else is not taken back by an older draft', () => {
  const before = [row('a')];
  const now = [row('a', 0, { review_status: 'approved' })];
  const draft = { updatedAt: '2026-03-01T00:00:00Z', annotations: [row('a', 5)], deletedAnnotationIds: [], origin: { base: signaturesOf(before), sent: {} } };
  const merged = mergeAnnotationDraft({ draft, server: now, signatures: signaturesOf(now) });
  assert.deepEqual(merged, { annotations: now, pending: false });
});

test('a record somebody else changed after it was deleted here comes back', () => {
  const now = [row('a', 3)];
  const draft = { annotations: [], deletedAnnotationIds: ['a'], origin: { base: signaturesOf([row('a')]), sent: {} } };
  assert.deepEqual(mergeAnnotationDraft({ draft, server: now, signatures: signaturesOf(now) }), { annotations: now, pending: false });
});

test('a deletion that was taken back before closing is kept', () => {
  const draft = { annotations: [row('a')], deletedAnnotationIds: [], origin: { base: signaturesOf([row('a')]), sent: { a: [null] } } };
  assert.deepEqual(mergeAnnotationDraft({ draft, server: [], signatures: {} }), { annotations: draft.annotations, pending: true });
});

test('an older app does not read a newer draft, and this one reads both', () => {
  const draft = buildAnnotationDraftBackup({ version: 2, annotations: [row('a')], origin: { base: {}, sent: {} } });
  assert.equal(readAnnotationDraftBackup(draft, 1), null);
  assert.equal(readAnnotationDraftBackup(draft, 2, 1), draft);
  assert.equal(readAnnotationDraftBackup({ ...draft, version: 1 }, 2, 1).version, 1);
});
