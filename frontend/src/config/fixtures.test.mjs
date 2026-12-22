import test from 'node:test';
import assert from 'node:assert/strict';
import { target, runId } from '../../e2e/fixtures.mjs';

test('browser fixtures reject missing, remote, redirected and non-test databases', () => {
  assert.throws(() => target(), /DATABASE_URL/);
  for (const uri of ['postgres://localhost/xcore', 'postgres://example.org/xcore_test',
    'postgres://localhost/xcore_test?host=example.org', 'postgres://localhost/xcore_test/other']) {
    assert.throws(() => target(uri), /dedicated/);
  }
  assert.equal(target('postgres://127.0.0.1/xcore_e2e').pathname, '/xcore_e2e');
  assert.notEqual(runId(), runId());
});
