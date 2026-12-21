import test from 'node:test';
import assert from 'node:assert/strict';
import { auditTracedCanalVerification } from './nerveClearanceMath.mjs';

test('auditTracedCanalVerification distinguishes UNKNOWN, INVALID, UNVERIFIED, and VERIFIED strictly', () => {
  const unknown = auditTracedCanalVerification({ points: [] });
  assert.equal(unknown.status, 'UNKNOWN');
  assert.equal(unknown.clearanceReliable, false);

  const invalidOnePt = auditTracedCanalVerification({ points: [[0, 0, 0]], verified: true });
  assert.equal(invalidOnePt.status, 'INVALID');
  assert.equal(invalidOnePt.clearanceReliable, false);

  const invalidShort = auditTracedCanalVerification({ points: [[0, 0, 0], [0.2, 0, 0]], verified: true });
  assert.equal(invalidShort.status, 'INVALID');
  assert.equal(invalidShort.clearanceReliable, false);

  const unverified = auditTracedCanalVerification({ points: [[0, 0, 0], [15, 0, 0]], verified: false });
  assert.equal(unverified.status, 'UNVERIFIED');
  assert.equal(unverified.lengthMm, 15);
  assert.equal(unverified.clearanceReliable, false);

  const verified = auditTracedCanalVerification({ points: [[0, 0, 0], [15, 0, 0]], verified: true });
  assert.equal(verified.status, 'VERIFIED');
  assert.equal(verified.lengthMm, 15);
  assert.equal(verified.clearanceReliable, true);
});
