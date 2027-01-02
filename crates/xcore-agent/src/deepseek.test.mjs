import assert from 'node:assert/strict';
import test from 'node:test';
import { deepseek as adapter } from './deepseek.mjs';
import { modelsFor, openConversation } from './conversation.mjs';

function fixture(t, reply) {
  const saved = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'test-credential';
  t.after(() => {
    if (saved === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = saved;
  });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(String(url), 'https://api.deepseek.com/anthropic/v1/messages');
    assert.equal(init.redirect, 'error');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-credential');
    return reply(JSON.parse(init.body), init.signal);
  });
}

// Stream a synthetic Messages response through the same parser used for real turns.
function response(blocks, stop) {
  const events = [];
  function send(type, data) {
    events.push('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n');
  }
  send('message_start', { message: { role: 'assistant', type: 'message', content: [], usage: { input_tokens: 10, output_tokens: 0 } } });
  blocks.forEach(([content_block, delta], index) => {
    send('content_block_start', { index, content_block });
    send('content_block_delta', { index, delta });
    send('content_block_stop', { index });
  });
  send('message_delta', { delta: { stop_reason: stop }, usage: { output_tokens: 3 } });
  send('message_stop');
  return new Response(events.join(''), { headers: { 'content-type': 'text/event-stream' } });
}

const look = view => [
  { type: 'tool_use', name: 'look', id: 'look-' + view, input: {} },
  { type: 'input_json_delta', partial_json: JSON.stringify({ view }) },
];

test('DeepSeek offers only Flash and requires a server credential', async t => {
  fixture(t, () => assert.fail('Model discovery should stay local'));
  const { models, defaultModel } = await modelsFor({ adapter });
  assert.equal(defaultModel, 'deepseek-flash');
  assert.deepEqual(models.map(m => m.id), [defaultModel]);
  assert.deepEqual(models[0].efforts, ['low', 'high', 'max']);
  process.env.DEEPSEEK_API_KEY = '';
  await assert.rejects(modelsFor({ adapter }), /Missing DeepSeek/);
});

test('Flash streams text, validates calls, resumes with JPEG results and counts each request once', async t => {
  const requests = [];
  fixture(t, body => {
    requests.push(body);
    if (requests.length === 1) return response([
      [{ type: 'thinking', thinking: '' }, { type: 'thinking_delta', thinking: 'internal' }],
      look('photo'), look('invalid'),
    ], 'tool_use');
    return response([[{ type: 'text', text: '' }, { type: 'text_delta', text: 'Siap' }]], 'end_turn');
  });
  const records = [];
  const events = [];
  const chat = openConversation({ adapter }, { conversationId: 'case', onUsage: r => records.push(r) });
  t.after(() => chat.close());
  const tell = event => {
    events.push(event);
    if (event.type === 'call') chat.answerCall(event.call, { text: 'p1', image: 'YQ==' });
  };
  await chat.ask('synthetic', tell, { effort: 'low', files: [{ type: 'image/jpeg', data: 'Yg==' }] });
  assert.deepEqual(events.map(e => e.type), ['call', 'text', 'done']);
  assert.equal(events[0].args.view, 'photo');
  assert.equal(events[1].text, 'Siap');
  assert.equal(requests[0].model, 'deepseek-flash');
  assert.equal(requests[0].output_config.effort, 'low');
  assert.equal(requests[0].tools.length, 9);
  assert.equal(requests[0].messages[0].content[1].source.data, 'Yg==');
  assert.equal(requests[1].messages[1].content[0].thinking, 'internal');
  const [result, invalid] = requests[1].messages[2].content;
  assert.equal(result.tool_use_id, 'look-photo');
  assert.equal(result.content[1].source.data, 'YQ==');
  assert.equal(invalid.is_error, true);
  assert.equal(records.length, 1);
  const [usage] = records;
  assert.equal(usage.auth_mode, 'key');
  assert.equal(usage.provider, 'deepseek');
  assert.equal(usage.model, 'deepseek-flash');
  assert.equal(usage.input_tokens, 20);
  assert.equal(usage.output_tokens, 6);
  assert.equal(usage.tool_call_count, 1);
  assert.doesNotMatch(JSON.stringify([records, events]), /internal|test-credential|YQ==|synthetic/);
  await chat.ask('follow-up', tell, {});
  assert.equal(requests[2].messages[3].content[0].text, 'Siap');
});

test('stopping during a Flash tool call cancels the turn without a second request', async t => {
  let count = 0;
  fixture(t, () => {
    count++;
    return response([look('photo')], 'tool_use');
  });
  const chat = openConversation({ adapter }, { conversationId: 'stop', onUsage() {} });
  const end = await chat.ask('stop', event => {
    if (event.type === 'call') chat.stop();
  }, {});
  assert.deepEqual(end, { type: 'error', reason: 'stopped' });
  assert.equal(count, 1);
});

test('a provider error does not expose its payload, retry or switch providers', async t => {
  let attempts = 0;
  fixture(t, () => {
    attempts++;
    return Response.json({ error: { message: 'private input', code: 'private input' } }, { status: 429 });
  });
  const log = [];
  const chat = openConversation({ adapter, log: line => log.push(line) }, {
    conversationId: 'rejected', onUsage: record => log.push(record),
  });
  t.after(() => chat.close());
  const end = await chat.ask('synthetic', event => log.push(event), {});
  assert.deepEqual(end, { type: 'error', reason: 'failed' });
  assert.equal(attempts, 1);
  assert.doesNotMatch(JSON.stringify(log), /private input|test-credential|synthetic/);
});
