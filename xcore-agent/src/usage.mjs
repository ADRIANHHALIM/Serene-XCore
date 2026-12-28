/**
 * Server-side Claude Agent SDK usage accounting.
 *
 * Converts cumulative session-level SDK counters (`modelUsage`, `total_cost_usd`)
 * into accurate per-turn deltas and deduplicates streamed `assistant` message IDs
 * across multi-tool turns so retries, partial frames, or multi-turn conversations
 * never double-count tokens.
 *
 * Stores ONLY operational metadata (never prompts, responses, tool payloads, or keys).
 */

function toNonNegInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.trunc(value);
}

function toNonNegNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function extractUsageBlock(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const input = toNonNegInt(raw.input_tokens ?? raw.inputTokens);
  const output = toNonNegInt(raw.output_tokens ?? raw.outputTokens);
  const cacheCreate = toNonNegInt(raw.cache_creation_input_tokens ?? raw.cacheCreationInputTokens);
  const cacheRead = toNonNegInt(raw.cache_read_input_tokens ?? raw.cacheReadInputTokens);
  if (input === null && output === null && cacheCreate === null && cacheRead === null) {
    return null;
  }
  return {
    input_tokens: input,
    output_tokens: output,
    cache_creation_tokens: cacheCreate,
    cache_read_tokens: cacheRead,
  };
}

function sumModelUsageMap(modelUsage) {
  if (!modelUsage || typeof modelUsage !== 'object') return null;
  const entries = Object.entries(modelUsage);
  if (entries.length === 0) return null;

  let input = 0;
  let output = 0;
  let cacheCreate = 0;
  let cacheRead = 0;
  let hasAny = false;
  let costUsd = 0;
  let hasCost = false;
  let primaryModel = null;
  let maxModelTokens = -1;

  for (const [modelName, stats] of entries) {
    const block = extractUsageBlock(stats);
    if (block) {
      hasAny = true;
      const mIn = block.input_tokens ?? 0;
      const mOut = block.output_tokens ?? 0;
      const mCc = block.cache_creation_tokens ?? 0;
      const mCr = block.cache_read_tokens ?? 0;
      input += mIn;
      output += mOut;
      cacheCreate += mCc;
      cacheRead += mCr;
      const mTot = mIn + mOut + mCc + mCr;
      if (mTot >= maxModelTokens) {
        maxModelTokens = mTot;
        primaryModel = modelName;
      }
    }
    const c = toNonNegNumber(stats?.costUSD ?? stats?.cost_usd);
    if (c !== null) {
      hasCost = true;
      costUsd += c;
    }
  }

  if (!hasAny) return null;
  return {
    model: primaryModel,
    input_tokens: input,
    output_tokens: output,
    cache_creation_tokens: cacheCreate,
    cache_read_tokens: cacheRead,
    cost_usd: hasCost ? costUsd : null,
  };
}

export function mapTurnStatus(event, rawResult) {
  if (event?.type === 'done') return 'success';
  if (event?.reason === 'stopped') return 'aborted';
  if (event?.reason === 'refused') return 'refused';
  if (event?.reason === 'long' || rawResult?.subtype === 'error_max_budget_usd') {
    return 'budget_exceeded';
  }
  return 'error';
}

export function createConversationUsageTracker({
  conversationId,
  provider = 'anthropic',
  authMode = 'unknown',
} = {}) {
  // Cumulative high-water marks across turns in this conversation
  let prevCumulative = {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_tokens: 0,
    cache_read_tokens: 0,
    cost_usd: 0,
  };
  let seenAnyCumulative = false;

  return {
    startTurn({ requestId, requestedModel = null, startedAtMs = Date.now() }) {
      const assistantMessages = new Map(); // msgId -> { model, usage }
      let anonymousIndex = 0;
      let lastModel = requestedModel;
      let resultMessage = null;
      let toolCallCount = 0;
      let finalized = false;

      return {
        recordToolCall() {
          toolCallCount += 1;
        },

        observeSdkMessage(message) {
          if (!message || typeof message !== 'object') return;
          if (message.type === 'assistant') {
            const inner = message.message || {};
            if (typeof inner.model === 'string' && inner.model.trim()) {
              lastModel = inner.model.trim();
            }
            const usage = extractUsageBlock(inner.usage);
            if (usage) {
              const key =
                typeof inner.id === 'string' && inner.id.trim()
                  ? inner.id.trim()
                  : `anon-${++anonymousIndex}`;
              const prev = assistantMessages.get(key);
              if (!prev) {
                assistantMessages.set(key, { model: lastModel, usage });
              } else {
                // Keep the highest observed value for streamed snapshots of the same message ID
                assistantMessages.set(key, {
                  model: lastModel || prev.model,
                  usage: {
                    input_tokens:
                      usage.input_tokens !== null
                        ? Math.max(prev.usage.input_tokens ?? 0, usage.input_tokens)
                        : prev.usage.input_tokens,
                    output_tokens:
                      usage.output_tokens !== null
                        ? Math.max(prev.usage.output_tokens ?? 0, usage.output_tokens)
                        : prev.usage.output_tokens,
                    cache_creation_tokens:
                      usage.cache_creation_tokens !== null
                        ? Math.max(prev.usage.cache_creation_tokens ?? 0, usage.cache_creation_tokens)
                        : prev.usage.cache_creation_tokens,
                    cache_read_tokens:
                      usage.cache_read_tokens !== null
                        ? Math.max(prev.usage.cache_read_tokens ?? 0, usage.cache_read_tokens)
                        : prev.usage.cache_read_tokens,
                  },
                });
              }
            }
          } else if (message.type === 'result') {
            resultMessage = message;
          }
        },

        finalize(settleEvent, endedAtMs = Date.now()) {
          if (finalized) return null;
          finalized = true;

          const status = mapTurnStatus(settleEvent, resultMessage);
          const durationMs =
            toNonNegInt(resultMessage?.duration_ms)
            ?? Math.max(0, Math.round(endedAtMs - startedAtMs));

          let inputTokens = null;
          let outputTokens = null;
          let cacheCreationTokens = null;
          let cacheReadTokens = null;
          let reportedCostUsd = null;
          let accountingSource = 'claude_agent_sdk_missing';
          let usageComplete = false;
          let resolvedModel = lastModel;

          const modelMap = sumModelUsageMap(resultMessage?.modelUsage);
          const resultDirectUsage = extractUsageBlock(resultMessage?.usage);
          const rawTotalCost = toNonNegNumber(resultMessage?.total_cost_usd);

          if (modelMap) {
            // `modelUsage` in Claude Agent SDK is cumulative for the session: take safe delta
            inputTokens = Math.max(0, modelMap.input_tokens - prevCumulative.input_tokens);
            outputTokens = Math.max(0, modelMap.output_tokens - prevCumulative.output_tokens);
            cacheCreationTokens = Math.max(
              0,
              modelMap.cache_creation_tokens - prevCumulative.cache_creation_tokens,
            );
            cacheReadTokens = Math.max(
              0,
              modelMap.cache_read_tokens - prevCumulative.cache_read_tokens,
            );
            prevCumulative.input_tokens = Math.max(prevCumulative.input_tokens, modelMap.input_tokens);
            prevCumulative.output_tokens = Math.max(prevCumulative.output_tokens, modelMap.output_tokens);
            prevCumulative.cache_creation_tokens = Math.max(
              prevCumulative.cache_creation_tokens,
              modelMap.cache_creation_tokens,
            );
            prevCumulative.cache_read_tokens = Math.max(
              prevCumulative.cache_read_tokens,
              modelMap.cache_read_tokens,
            );
            seenAnyCumulative = true;
            if (modelMap.model) resolvedModel = modelMap.model;
            accountingSource = 'claude_agent_sdk_model_usage_delta';
            usageComplete = true;

            const cumCost = rawTotalCost ?? modelMap.cost_usd;
            if (cumCost !== null && authMode === 'key') {
              reportedCostUsd = Number(Math.max(0, cumCost - prevCumulative.cost_usd).toFixed(6));
              prevCumulative.cost_usd = Math.max(prevCumulative.cost_usd, cumCost);
            } else if (cumCost !== null) {
              prevCumulative.cost_usd = Math.max(prevCumulative.cost_usd, cumCost);
            }
          } else if (assistantMessages.size > 0) {
            // Deduplicated sum of unique assistant API messages produced in this turn
            let sIn = 0;
            let sOut = 0;
            let sCc = 0;
            let sCr = 0;
            let hasIn = false;
            let hasOut = false;
            let hasCc = false;
            let hasCr = false;
            for (const entry of assistantMessages.values()) {
              if (entry.usage.input_tokens !== null) {
                hasIn = true;
                sIn += entry.usage.input_tokens;
              }
              if (entry.usage.output_tokens !== null) {
                hasOut = true;
                sOut += entry.usage.output_tokens;
              }
              if (entry.usage.cache_creation_tokens !== null) {
                hasCc = true;
                sCc += entry.usage.cache_creation_tokens;
              }
              if (entry.usage.cache_read_tokens !== null) {
                hasCr = true;
                sCr += entry.usage.cache_read_tokens;
              }
            }
            inputTokens = hasIn ? sIn : null;
            outputTokens = hasOut ? sOut : null;
            cacheCreationTokens = hasCc ? sCc : null;
            cacheReadTokens = hasCr ? sCr : null;
            accountingSource = 'claude_agent_sdk_assistant_messages';
            usageComplete = hasIn && hasOut && status === 'success';
            if (rawTotalCost !== null) {
              if (authMode === 'key') {
                reportedCostUsd = Number(
                  Math.max(0, rawTotalCost - (seenAnyCumulative ? prevCumulative.cost_usd : 0)).toFixed(6),
                );
              }
              prevCumulative.cost_usd = Math.max(prevCumulative.cost_usd, rawTotalCost);
              seenAnyCumulative = true;
            }
          } else if (resultDirectUsage) {
            inputTokens = resultDirectUsage.input_tokens;
            outputTokens = resultDirectUsage.output_tokens;
            cacheCreationTokens = resultDirectUsage.cache_creation_tokens;
            cacheReadTokens = resultDirectUsage.cache_read_tokens;
            accountingSource = 'claude_agent_sdk_result_usage';
            usageComplete = inputTokens !== null && outputTokens !== null;
            if (rawTotalCost !== null) {
              if (authMode === 'key') {
                reportedCostUsd = Number(
                  Math.max(0, rawTotalCost - (seenAnyCumulative ? prevCumulative.cost_usd : 0)).toFixed(6),
                );
              }
              prevCumulative.cost_usd = Math.max(prevCumulative.cost_usd, rawTotalCost);
              seenAnyCumulative = true;
            }
          }

          return {
            idempotency_key: `${conversationId}:${requestId}`,
            request_id: requestId,
            conversation_id: conversationId,
            provider,
            model: resolvedModel,
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            cache_creation_tokens: cacheCreationTokens,
            cache_read_tokens: cacheReadTokens,
            reported_cost_usd: authMode === 'key' ? reportedCostUsd : null,
            duration_ms: durationMs,
            status,
            accounting_source: accountingSource,
            auth_mode: authMode,
            usage_complete: usageComplete,
            tool_call_count: toolCallCount,
          };
        },
      };
    },
  };
}
