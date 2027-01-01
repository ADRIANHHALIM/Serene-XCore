import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configuredProviders, providers } from './providers.mjs';
import { discoverModels } from './conversation.mjs';
import { createAgentServer } from './server.mjs';
import { openToolBridge } from './mcp-http.mjs';

test('only Codex is enabled by default and unknown providers fail closed', () => {
  assert.deepEqual([...configuredProviders().keys()], ['codex']);
  assert.equal(configuredProviders('codex,deepseek').get('deepseek').provider, 'deepseek');
  assert.throws(() => configuredProviders('unknown'));
});

for (const [provider, effortId] of [['claude', 'effort'], ['gemini', 'thought_level']]) {
  test(provider + ' reads its ACP model and thinking config', async () => {
    const data = await discoverModels({ start: async () => [
      { id: 'model', currentValue: 'm', options: [{ value: 'm', name: 'Model' }] },
      { id: effortId, currentValue: 'normal', options: [{ value: 'normal' }] },
    ] }, providers[provider].effortId);
    assert.deepEqual(data.models[0].efforts, ['normal']);
  });
}

test('provider choice is explicit and an existing conversation cannot move between providers', async t => {
  const probes = [];
  const sent = [];
  const server = createAgentServer({ userId: 3, adapters: configuredProviders('codex,claude') }, {
    verifyAuth: async () => ({ ok: true, authenticated: true, ownerKey: 'user:3', userId: 3 }),
    models: async ({ adapter }) => {
      probes.push(adapter.provider);
      return { models: [{ id: 'same', efforts: [] }], defaultModel: 'same' };
    },
    open: ({ adapter }) => ({
      close() {},
      async ask(question, tell) {
        sent.push(adapter.provider);
        const done = { type: 'done' };
        tell(done);
        return done;
      },
    }),
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/copilot/';
  const post = (path, body) => fetch(url + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const catalog = await (await fetch(url + 'models')).json();
  assert.equal(catalog.provider, 'codex');
  assert.equal(catalog.providers.find(p => p.id === 'gemini').enabled, false);
  assert.equal((await post('models', { provider: 'gemini' })).status, 403);
  assert.equal((await post('models', { provider: 'deepseek' })).status, 403);
  assert.equal((await post('models', { provider: 'claude' })).status, 200);
  const body = { conversation: crypto.randomUUID(), question: 'test', model: 'same' };
  assert.equal((await post('ask', { ...body, provider: 'claude' })).status, 200);
  assert.equal((await post('ask', { ...body, provider: 'codex' })).status, 409);
  assert.equal((await post('ask', { ...body, provider: 'gemini' })).status, 403);
  assert.equal((await post('ask', { ...body, provider: 'deepseek' })).status, 403);
  assert.deepEqual(sent, ['anthropic']);
  assert.deepEqual(probes, ['openai', 'anthropic']);
});

test('Gemini HTTP bridge requires its session bearer and serves workstation tools', async t => {
  const bridge = await openToolBridge(name => ({ text: name }));
  t.after(() => bridge.close());
  const { url, headers } = bridge.declaration;
  assert.equal((await fetch(url)).status, 403);
  const invoke = async (method, params) => {
    const response = await fetch(url, {
      method: 'POST', headers: {
        authorization: headers[0].value, 'content-type': 'application/json',
        accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    assert.equal(response.status, 200);
    const text = await response.text();
    return JSON.parse(text.startsWith('{') ? text : text.split('data: ').at(-1)).result;
  };
  assert.equal((await invoke('tools/list', {})).tools.length, 9);
  const result = await invoke('tools/call', { name: 'read_case', arguments: {} });
  assert.equal(result.content[0].text, 'read_case');
});

test('tool diagnostics accept known failure codes and reject arbitrary log data', async t => {
  const server = createAgentServer({ userId: 3 }, {
    verifyAuth: async () => ({ ok: true, authenticated: true, ownerKey: 'user:3', userId: 3 }),
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const notify = code => fetch('http://127.0.0.1:' + server.address().port + '/copilot/result', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ conversation: crypto.randomUUID(), call: crypto.randomUUID(), text: 'Rejected', error: true, code }),
  });
  // Valid payloads reach conversation lookup. Unrecognised codes fail before that.
  for (const code of ['point_count', 'oblique_keyview', 'finding', undefined]) {
    assert.equal((await notify(code)).status, 404);
  }
  assert.equal((await notify('free text')).status, 400);
});
