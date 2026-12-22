import test from 'node:test';
import assert from 'node:assert/strict';
import { createImplantSyncController } from './implantSync.mjs';

test('createImplantSyncController serializes concurrent edits without self-conflict', async () => {
  const calls = [];
  let resolveFirst;
  const ctrl = createImplantSyncController({
    saveFn: (payload) => {
      calls.push(payload);
      if (calls.length === 1) {
        return new Promise((r) => { resolveFirst = r; });
      }
      return Promise.resolve({ version: payload.expectedVersion + 1 });
    },
  });

  ctrl.reset({ key: '1:s1', initialVersion: 0, initialState: 'idle' });
  ctrl.enqueueSave({ key: '1:s1', implants: [{ id: 'a' }] });
  // Rapid edit while first save is in-flight
  ctrl.enqueueSave({ key: '1:s1', implants: [{ id: 'a' }, { id: 'b' }] });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].expectedVersion, 0);

  resolveFirst({ version: 1 });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(calls.length, 2);
  assert.equal(calls[1].expectedVersion, 1);
  assert.equal(ctrl.getSnapshot().version, 2);
  assert.equal(ctrl.getSnapshot().dirty, false);
});

test('createImplantSyncController halts autosave on 409 conflict and preserves dirty state', async () => {
  const states = [];
  const ctrl = createImplantSyncController({
    saveFn: () => Promise.reject({ response: { status: 409 } }),
    onStateChange: (s) => states.push(s.state),
  });

  ctrl.reset({ key: '1:s1', initialVersion: 1, initialState: 'saved' });
  ctrl.enqueueSave({ key: '1:s1', implants: [{ id: 'x' }] });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(ctrl.getSnapshot().conflictLocked, true);
  assert.equal(ctrl.getSnapshot().dirty, true);
  assert.ok(states.includes('conflict'));

  // Subsequent edits while conflict-locked must not trigger blind retries
  const countBefore = states.length;
  ctrl.enqueueSave({ key: '1:s1', implants: [{ id: 'y' }] });
  assert.equal(states.length, countBefore);
});
