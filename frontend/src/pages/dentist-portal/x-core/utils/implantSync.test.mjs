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

const settle = () => new Promise(resolve => setImmediate(resolve));

for (const status of [401, 403, 409, 500, undefined]) {
  test('sync stops automatic writes after ' + (status ?? 'network interruption'), async () => {
    let writes = 0;
    const sync = createImplantSyncController({ saveFn: async () => {
      writes++;
      throw { response: { status } };
    } });
    sync.reset({ key: 'a' });
    sync.enqueueSave({ key: 'a' });
    await settle();
    sync.enqueueSave({ key: 'a', implants: [2] });
    await sync.flushNext(true);
    assert.equal(writes, 1);
    assert.equal(sync.getSnapshot().dirty, ![401, 403].includes(status));
    assert.equal(sync.getSnapshot().state, [401, 403].includes(status) ? 'denied' : status === 409 ? 'conflict' : 'failed');
  });
}

test('same-key remount ignores stale completion and prevents duplicate keepalive', async () => {
  const calls = [];
  const sync = createImplantSyncController({ delay: 450, saveFn: () => new Promise(r => calls.push(r)) });
  for (let i = 0; i < 2; i++) {
    sync.reset({ key: 'a' });
    sync.enqueueSave({ key: 'a' });
    void sync.flushNext(true);
    void sync.flushNext(true);
  }
  assert.equal(calls.length, 2);
  calls[0]({ version: 1 });
  await settle();
  assert.equal(sync.getSnapshot().dirty, true);
  assert.equal(sync.getSnapshot().version, 0);
  calls[1]({ version: 1 });
  await settle();
  assert.equal(sync.getSnapshot().state, 'saved');
});

for (const version of [0, 1]) {
  test('unconfirmed save reconciles server version ' + version + ' before retry', async () => {
    const events = [];
    const sync = createImplantSyncController({
      readFn: async () => { events.push('read'); return { version }; },
      saveFn: async job => {
        events.push(job.implants[0]);
        return events.length === 1 ? {} : { version: 1 };
      },
    });
    sync.reset({ key: 'a' });
    sync.enqueueSave({ key: 'a', implants: [1] });
    sync.enqueueSave({ key: 'a', implants: [2] });
    await settle();
    assert.equal(sync.getSnapshot().state, 'failed');
    await sync.retry();
    assert.deepEqual(events, version ? [1, 'read'] : [1, 'read', 2]);
    assert.equal(sync.getSnapshot().state, version ? 'conflict' : 'saved');
  });
}

test('read-only hydration never writes', () => {
  const sync = createImplantSyncController({ saveFn: assert.fail });
  sync.reset({ key: 'a', locked: true });
  sync.enqueueSave({ key: 'a' });
  assert.equal(sync.getSnapshot().dirty, false);
});
