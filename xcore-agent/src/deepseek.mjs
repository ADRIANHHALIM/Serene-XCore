import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { INSTRUCTIONS } from './instructions.mjs';
import { toolsFor } from './tools.mjs';

const model = 'deepseek-flash';
const maxRounds = 24;
const counters = {
  inputTokens: 'input_tokens', outputTokens: 'output_tokens',
  cachedReadTokens: 'cache_read_input_tokens', cachedWriteTokens: 'cache_creation_input_tokens',
};

function image(data) {
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } };
}

function attachment({ type, data }) {
  if (type === 'image/jpeg') return image(data);
  if (type === 'text/plain') return { type: 'text', text: 'Lampiran teks:\n' + Buffer.from(data, 'base64').toString('utf8') };
  throw new Error('Unsupported attachment');
}

async function execute(tool, call, signal) {
  const result = { type: 'tool_result', tool_use_id: call.id };
  const args = tool?.inputSchema.safeParse(call.input);
  if (!args?.success) return { ...result, is_error: true, content: 'Nama atau argumen alat tidak valid.' };
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    const { content, isError } = await Promise.race([tool.handler(args.data), cancelled]);
    return { ...result, is_error: isError, content: content.map(block => block.type === 'image' ? image(block.data) : block) };
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

function keyForDeepSeek() {
  const key = process.env.DEEPSEEK_API_KEY ?? readFileSync(join(homedir(), '.config/xcore-agent/deepseek.key'), 'utf8');
  if (!key.trim()) throw new Error('Missing DeepSeek API key');
  return key.trim();
}

export const deepseek = {
  provider: 'deepseek', authMode: 'key', accountingSource: 'deepseek_messages', defaultModel: model,
  connect(onText, ask, onActivity) {
    const apiKey = keyForDeepSeek();
    const client = new Anthropic({
      baseURL: 'https://api.deepseek.com/anthropic', apiKey, authToken: null,
      maxRetries: 0, logLevel: 'off', webhookKey: null,
      // The SDK also reads ANTHROPIC_CUSTOM_HEADERS. Keep credentials for other providers out.
      fetch: (url, init) => fetch(url, {
        ...init, redirect: 'error',
        headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
      }),
    });
    const closed = new AbortController();
    const registry = new Map(toolsFor(ask).map(tool => [tool.name, tool]));
    const tools = [...registry.values()].map(({ name, description, inputSchema }) => ({
      name, description, input_schema: inputSchema.toJSONSchema({ io: 'input', target: 'draft-7' }),
    }));
    let history = [];
    return {
      async start() {
        return [
          { id: 'model', currentValue: model, options: [{ value: model, name: 'Flash' }] },
          { id: 'reasoning_effort', currentValue: 'high', options: ['low', 'high', 'max'].map(value => ({ value })) },
        ];
      },
      async prompt(question, { files = [], effort = 'high' } = {}, cancellationSignal) {
        const signal = cancellationSignal ? AbortSignal.any([closed.signal, cancellationSignal]) : closed.signal;
        const content = [{ type: 'text', text: 'Pertanyaan pengguna X-Core:\n' + question }, ...files.map(attachment)];
        const messages = [...history, { role: 'user', content }];
        const usage = {};
        for (let round = 0; round < maxRounds; round++) {
          signal.throwIfAborted();
          const stream = client.messages.stream({
            model, max_tokens: 16384, thinking: { type: 'enabled' }, output_config: { effort },
            system: INSTRUCTIONS, messages, tools,
          }, { signal });
          stream.on('streamEvent', () => onActivity?.());
          stream.on('text', text => { if (!signal.aborted) onText(text); });
          const reply = await stream.finalMessage();
          signal.throwIfAborted();
          for (const [name, field] of Object.entries(counters)) {
            const count = reply.usage[field];
            usage[name] = Number.isSafeInteger(count) && count >= 0 && usage[name] !== null
              ? (usage[name] ?? 0) + count : null;
          }
          // DeepSeek requires the original thinking blocks when resuming a tool call.
          const blocks = reply.content;
          const calls = blocks.filter(block => block.type === 'tool_use');
          messages.push({ role: 'assistant', content: blocks });
          if (reply.stop_reason === 'end_turn' && blocks.some(block => block.type === 'text') && !calls.length) {
            history = messages;
            return { stopReason: 'end_turn', usage };
          }
          if (reply.stop_reason !== 'tool_use' || !calls.length || round + 1 === maxRounds) break;
          const results = [];
          for (const call of calls) {
            signal.throwIfAborted();
            results.push(await execute(registry.get(call.name), call, signal));
          }
          messages.push({ role: 'user', content: results });
        }
        return { stopReason: 'failed', usage };
      },
      close() {
        closed.abort();
        history = [];
      },
    };
  },
};
