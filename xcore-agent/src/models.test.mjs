import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverModels } from './conversation.mjs';
import { createAgentServer } from './server.mjs';

test('ACP model selection returns each effort list, including models with no reasoning option', async () => {
  const choices = ['a', 'b', 'c'].map(value => ({ value, name: value }));
  const options = (id, efforts) => [
    { id: 'model', currentValue: id, options: choices },
    ...(efforts ? [{ id: 'reasoning_effort', currentValue: efforts[0], options: efforts.map(value => ({ value })) }] : []),
  ];
  const catalog = await discoverModels({
    start: async () => options('b', ['medium']),
    selectModel: async id => options(id, id === 'a' ? ['low', 'high'] : null),
  });
  assert.equal(catalog.defaultModel, 'b');
  assert.deepEqual(catalog.models.map(m => m.efforts), [['low', 'high'], ['medium'], []]);
  assert.equal(catalog.models[1].defaultEffort, 'medium');
});

test('reopening refreshes choices and rejects stale effort before sending', async t => {
  let count = 0;
  const server = createAgentServer({ userId: 1 }, {
    verifyAuth: async () => ({ ok: true, authenticated: true, userId: 1 }),
    models: async () => ({
      defaultModel: 'a', models: [{ id: 'a', efforts: ++count === 1 ? ['high'] : ['low'] }],
    }),
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/copilot/';
  const list = async () => (await (await fetch(url + 'models')).json()).models[0].efforts;
  assert.deepEqual(await list(), ['high']);
  assert.deepEqual(await list(), ['low']);
  const res = await fetch(url + 'ask', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ conversation: crypto.randomUUID(), question: 'test', model: 'a', effort: 'high' }),
  });
  assert.equal(res.status, 400);
  assert.equal(count, 2);
});
