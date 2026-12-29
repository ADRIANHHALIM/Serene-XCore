import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTurnWatchdog } from './conversation.mjs';
import { createAgentServer } from './server.mjs';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

test('turn watchdog stays alive while touched and aborts only after true inactivity', async () => {
  const wd = createTurnWatchdog({ idleMs: 80, maxMs: 1000 });
  try {
    for (let i = 0; i < 4; i++) {
      await sleep(40);
      wd.touch();
      assert.equal(wd.signal.aborted, false);
    }
    await sleep(120);
    assert.equal(wd.signal.aborted, true);
    assert.equal(wd.reason, 'turn_idle_timeout');
  } finally {
    wd.stop();
  }
});

test('turn watchdog enforces maxMs safety cap even when continuously active', async () => {
  const wd = createTurnWatchdog({ idleMs: 500, maxMs: 90 });
  try {
    const ticker = setInterval(() => wd.touch(), 20);
    await sleep(130);
    clearInterval(ticker);
    assert.equal(wd.signal.aborted, true);
    assert.equal(wd.reason, 'turn_max_timeout');
  } finally {
    wd.stop();
  }
});

test('agent server disables 5m requestTimeout and emits NDJSON heartbeat during long turns', async (t) => {
  const server = createAgentServer({ userId: 7, heartbeatMs: 25 }, {
    verifyAuth: async () => ({ ok: true, authenticated: true, ownerKey: 'user:7', userId: 7 }),
    models: async () => ({ models: [{ id: 'm1', efforts: [] }], defaultModel: 'm1' }),
    open: () => ({
      close() {},
      stop() {},
      async ask(_question, tell) {
        await sleep(90);
        tell({ type: 'text', text: 'complete answer' });
        const done = { type: 'done' };
        tell(done);
        return done;
      },
    }),
  });
  assert.equal(server.requestTimeout, 0);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  const url = 'http://127.0.0.1:' + server.address().port + '/copilot/';
  const res = await fetch(url + 'ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ conversation: crypto.randomUUID(), question: 'long cbct', model: 'm1' }),
  });
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.match(raw, /\n\n/, 'expected at least one blank heartbeat line');
  const events = raw.split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
  assert.deepEqual(events.map(e => e.type), ['start', 'text', 'done']);
  assert.equal(events[1].text, 'complete answer');
});
