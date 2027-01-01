// One record per user turn. Unknown counters and costs stay null.
export function usageRecord({ conversationId, requestId, provider, model, usage, event, duration, calls,
  authMode = 'login', accountingSource = 'acp_prompt' }) {
  const count = (n) => Number.isSafeInteger(n) && n >= 0 ? n : null;
  return {
    idempotency_key: `${conversationId}:${requestId}`, request_id: requestId, conversation_id: conversationId,
    provider, model, auth_mode: authMode, accounting_source: accountingSource,
    status: event.type === 'done' ? 'success' : event.reason === 'stopped' ? 'aborted' : 'error',
    input_tokens: count(usage?.inputTokens), output_tokens: count(usage?.outputTokens),
    cache_read_tokens: count(usage?.cachedReadTokens), cache_creation_tokens: count(usage?.cachedWriteTokens),
    usage_complete: count(usage?.inputTokens) !== null && count(usage?.outputTokens) !== null,
    reported_cost_usd: null, duration_ms: duration, tool_call_count: calls,
  };
}
