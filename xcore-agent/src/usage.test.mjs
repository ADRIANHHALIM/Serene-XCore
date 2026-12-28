import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createConversationUsageTracker } from './usage.mjs';

test('single turn with authoritative result.modelUsage captures exact tokens and key cost', () => {
  const tracker = createConversationUsageTracker({
    conversationId: 'conv-1',
    provider: 'anthropic',
    authMode: 'key',
  });
  const turn = tracker.startTurn({ requestId: 'req-1', requestedModel: 'claude-sonnet-4-5', startedAtMs: 1000 });
  turn.recordToolCall();
  turn.observeSdkMessage({
    type: 'result',
    subtype: 'success',
    duration_ms: 850,
    total_cost_usd: 0.0125,
    modelUsage: {
      'claude-sonnet-4-5': {
        inputTokens: 1000,
        outputTokens: 250,
        cacheCreationInputTokens: 100,
        cacheReadInputTokens: 500,
        costUSD: 0.0125,
      },
    },
  });
  const rec = turn.finalize({ type: 'done' }, 1900);
  assert.equal(rec.idempotency_key, 'conv-1:req-1');
  assert.equal(rec.model, 'claude-sonnet-4-5');
  assert.equal(rec.input_tokens, 1000);
  assert.equal(rec.output_tokens, 250);
  assert.equal(rec.cache_creation_tokens, 100);
  assert.equal(rec.cache_read_tokens, 500);
  assert.equal(rec.reported_cost_usd, 0.0125);
  assert.equal(rec.duration_ms, 850);
  assert.equal(rec.status, 'success');
  assert.equal(rec.usage_complete, true);
  assert.equal(rec.tool_call_count, 1);
  // Second finalize call on same turn is idempotent no-op
  assert.equal(turn.finalize({ type: 'done' }), null);
});

test('multi-turn cumulative modelUsage & total_cost_usd convert to accurate per-turn deltas', () => {
  const tracker = createConversationUsageTracker({
    conversationId: 'conv-multi',
    authMode: 'key',
  });

  const t1 = tracker.startTurn({ requestId: 'req-1' });
  t1.observeSdkMessage({
    type: 'result',
    subtype: 'success',
    total_cost_usd: 0.010,
    modelUsage: {
      'claude-opus-4-6': {
        inputTokens: 500,
        outputTokens: 100,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
      },
    },
  });
  const r1 = t1.finalize({ type: 'done' });
  assert.equal(r1.input_tokens, 500);
  assert.equal(r1.output_tokens, 100);
  assert.equal(r1.reported_cost_usd, 0.01);

  // Turn 2 receives CUMULATIVE counters (turn 1 + turn 2)
  const t2 = tracker.startTurn({ requestId: 'req-2' });
  t2.observeSdkMessage({
    type: 'result',
    subtype: 'success',
    total_cost_usd: 0.025,
    modelUsage: {
      'claude-opus-4-6': {
        inputTokens: 1200,
        outputTokens: 300,
        cacheCreationInputTokens: 50,
        cacheReadInputTokens: 400,
      },
    },
  });
  const r2 = t2.finalize({ type: 'done' });
  assert.equal(r2.input_tokens, 700);
  assert.equal(r2.output_tokens, 200);
  assert.equal(r2.cache_creation_tokens, 50);
  assert.equal(r2.cache_read_tokens, 400);
  assert.equal(r2.reported_cost_usd, 0.015);
});

test('multi-tool-call turn deduplicates repeated assistant message IDs without double counting', () => {
  const tracker = createConversationUsageTracker({
    conversationId: 'conv-tools',
    authMode: 'login',
  });
  const turn = tracker.startTurn({ requestId: 'req-tools' });
  turn.recordToolCall();
  turn.recordToolCall();

  // Streamed snapshots of msg_1 followed by msg_2 after tool calls
  turn.observeSdkMessage({
    type: 'assistant',
    message: { id: 'msg_1', model: 'claude-sonnet-4-5', usage: { input_tokens: 400, output_tokens: 20 } },
  });
  turn.observeSdkMessage({
    type: 'assistant',
    message: { id: 'msg_1', model: 'claude-sonnet-4-5', usage: { input_tokens: 400, output_tokens: 80 } },
  });
  turn.observeSdkMessage({
    type: 'assistant',
    message: { id: 'msg_2', model: 'claude-sonnet-4-5', usage: { input_tokens: 600, output_tokens: 120 } },
  });
  turn.observeSdkMessage({ type: 'result', subtype: 'success', total_cost_usd: 0.99 });

  const rec = turn.finalize({ type: 'done' });
  assert.equal(rec.input_tokens, 1000);
  assert.equal(rec.output_tokens, 200);
  assert.equal(rec.tool_call_count, 2);
  // Personal `login` subscription mode MUST NOT report billing cost
  assert.equal(rec.reported_cost_usd, null);
});

test('missing usage, provider failure, and aborted requests record null instead of fake zeroes', () => {
  const tracker = createConversationUsageTracker({
    conversationId: 'conv-err',
    authMode: 'key',
  });

  const tFail = tracker.startTurn({ requestId: 'req-fail', startedAtMs: 100 });
  const rFail = tFail.finalize({ type: 'error', reason: 'failed' }, 450);
  assert.equal(rFail.status, 'error');
  assert.equal(rFail.usage_complete, false);
  assert.equal(rFail.input_tokens, null);
  assert.equal(rFail.output_tokens, null);
  assert.equal(rFail.reported_cost_usd, null);
  assert.equal(rFail.duration_ms, 350);

  const tAbort = tracker.startTurn({ requestId: 'req-abort', startedAtMs: 500 });
  const rAbort = tAbort.finalize({ type: 'error', reason: 'stopped' }, 700);
  assert.equal(rAbort.status, 'aborted');
  assert.equal(rAbort.usage_complete, false);
  assert.equal(rAbort.input_tokens, null);
});

test('telemetry record never contains prompt, response, clinical text, or API keys', () => {
  const tracker = createConversationUsageTracker({
    conversationId: randomUUID(),
    authMode: 'key',
  });
  const turn = tracker.startTurn({ requestId: randomUUID() });
  const rec = turn.finalize({ type: 'done' });
  const forbidden = ['prompt', 'question', 'response', 'text', 'image', 'files', 'api_key', 'authorization'];
  for (const key of forbidden) {
    assert.equal(Object.prototype.hasOwnProperty.call(rec, key), false);
  }
});
