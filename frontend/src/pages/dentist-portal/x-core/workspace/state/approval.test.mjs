import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalAuthor, latestDpjpDecision, canDecide, holdBack, lastWord, needsAttention, submissionOf } from './approval.mjs';

const row = (id, status, updatedAt, studyId = 7) => ({ id, status, updatedAt, studyId });

test('pengajuan yang menunggu didahulukan, lalu yang terbaru', () => {
  const rows = [row(1, 'approved', '2026-12-20'), row(2, 'rejected', '2026-12-22'), row(3, 'pending', '2026-12-01', 8)];
  assert.equal(submissionOf(rows, '7').id, 2);
  assert.equal(submissionOf([...rows, row(4, 'pending', '2026-12-02')], 7).id, 4);
  assert.equal(submissionOf(rows, 99), null);
  assert.equal(submissionOf(undefined, 7), null);
});

test('catatan mahasiswa tidak pernah tampil sebagai kata DPJP', () => {
  const silent = { status: 'approved', note: 'mohon diperiksa', decisionHistory: [{ status: 'pending', note: 'mohon diperiksa' }, { status: 'approved', note: null }] };
  assert.equal(lastWord(silent), '');
  assert.equal(lastWord({ status: 'revision_requested', decisionHistory: [{ status: 'revision_requested', note: 'lacak ulang saraf' }] }), 'lacak ulang saraf');
  assert.equal(lastWord(null), '');
});

test('tidak ada yang terkirim sebelum tersimpan, dan permintaan perbaikan perlu alasan', () => {
  assert.deepEqual(['idle', 'saved', 'saving', 'failed', 'conflict'].map(holdBack), [null, null, 'saving', 'failed', 'failed']);
  assert.deepEqual([canDecide('request_revision', '  '), canDecide('request_revision', 'geser'), canDecide('approve', '')], [false, true, true]);
  assert.deepEqual([needsAttention('supervisor', row(1, 'pending')), needsAttention('student', row(1, 'pending')), needsAttention('student', row(1, 'revision_requested'))], [true, false, true]);
});

test('pengajuan ulang tetap melabeli catatan revisi sebelumnya sebagai catatan DPJP', () => {
  const revision = { action: 'decided', status: 'revision_requested', note: 'Perbaiki', version: 1 };
  const resubmission = { action: 'resubmitted', status: 'pending', note: 'Sudah dikalibrasi', version: 2 };
  const pending = { status: 'pending', decisionHistory: [revision, resubmission] };
  assert.equal(approvalAuthor(resubmission), 'Mahasiswa');
  assert.equal(latestDpjpDecision(pending), revision);
  assert.equal(lastWord(pending), '');
  assert.equal(latestDpjpDecision({ decisionHistory: [...pending.decisionHistory,
    { action: 'decided', status: 'approved', note: null, version: 2 }] }).note, null);
});
