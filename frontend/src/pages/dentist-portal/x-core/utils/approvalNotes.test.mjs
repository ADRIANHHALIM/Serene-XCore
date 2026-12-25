import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalNotes } from './approvalNotes.mjs';

test('a student resubmission never populates the DPJP review note', () => {
  const approval = {
    submissionVersion: 2,
    note: 'Recalibrated',
    decisionHistory: [
      { version: 1, action: 'submitted', note: 'First submission' },
      { version: 1, action: 'decided', note: 'Please recalibrate' },
      { version: 2, action: 'resubmitted', note: 'Recalibrated', at: '2026-12-23T20:11:16Z' },
    ],
  };
  assert.deepEqual(approvalNotes(approval), {
    student: 'Recalibrated', review: '', submittedAt: '2026-12-23T20:11:16Z',
  });
  approval.decisionHistory.push({ version: 2, action: 'decided', note: 'Reviewed' });
  assert.equal(approvalNotes(approval).review, 'Reviewed');
});

test('an unattributed legacy note is never presented as a reviewer decision', () => {
  assert.equal(approvalNotes({ note: 'Unknown author' }).review, '');
});
