import test from 'node:test';
import assert from 'node:assert/strict';
import { usageRecord } from './usage.mjs';
import { permission } from './conversation.mjs';
import { toolsFor } from './tools.mjs';
import { createAgentServer } from './server.mjs';

test('ACP counters are per turn and subscription cost is unknown', () => {
  const record = usageRecord({ conversationId: 'c', requestId: 'r', provider: 'openai', model: 'selected',
    event: { type: 'done' }, usage: { inputTokens: 6, outputTokens: 3, cachedReadTokens: 2, text: 'private' }, calls: 2 });
  assert.equal(record.input_tokens, 6);
  assert.equal(record.output_tokens, 3);
  assert.equal(record.cache_read_tokens, 2);
  assert.equal(record.tool_call_count, 2);
  assert.equal(record.reported_cost_usd, null);
  assert.equal(record.usage_complete, true);
  assert.equal(JSON.stringify(record).includes('private'), false);
});

test('cancelled turn has no invented counters', () => {
  const record = usageRecord({ event: { type: 'error', reason: 'stopped' } });
  assert.equal(record.status, 'aborted');
  assert.equal(record.usage_complete, false);
  assert.equal(record.input_tokens, null);
});

test('only tracked MCP calls can receive one-time permission', () => {
  const pending = new Set(['case-call']);
  const params = { toolCall: { toolCallId: 'case-call' }, options: [{ kind: 'allow_once', optionId: 'yes' }] };
  assert.equal(permission(params, pending).outcome.outcome, 'cancelled');
  params._meta = { is_mcp_tool_approval: true };
  assert.equal(permission(params, pending).outcome.optionId, 'yes');
  assert.equal(permission(params, pending).outcome.outcome, 'cancelled');
});

test('workstation tools have unique names and validated arguments', () => {
  const tools = toolsFor();
  assert.equal(new Set(tools.map(t => t.name)).size, 9);
  assert.equal(tools.find(t => t.name === 'write').inputSchema.safeParse({}).success, false);
});

test('personal agent rejects anonymous sessions and other X-Core users', async t => {
  const server = createAgentServer({ userId: 3 }, {
    verifyAuth: async token => ({ ok: true, authenticated: !!token, userId: 4 }),
    models: async () => { throw new Error('No model access'); },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  for (const authorization of ['', 'other']) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/copilot/ask', {
      method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: '{}',
    });
    assert.ok([401,403].includes(res.status));
  }
});
