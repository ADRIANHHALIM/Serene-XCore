import test from 'node:test';
import assert from 'node:assert/strict';
import { auditTracedCanalVerification } from './nerveClearanceMath.mjs';

test('auditTracedCanalVerification classifies untraced, traced_unverified, and verified canals', () => {
  assert.equal(auditTracedCanalVerification({ points: [] }).status, 'untraced');
  const traced = auditTracedCanalVerification({ points: [[0, 0, 0], [10, 0, 0]], verified: false });
  assert.equal(traced.status, 'traced_unverified');
  assert.equal(traced.lengthMm, 10);
  assert.equal(traced.clearanceReliable, true);
  const verified = auditTracedCanalVerification({ points: [[0, 0, 0], [10, 0, 0]], verified: true });
  assert.equal(verified.status, 'verified');
});
