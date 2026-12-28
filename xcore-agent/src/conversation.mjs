import { randomUUID } from 'node:crypto';
import { createSdkMcpServer, query as startAgent } from '@anthropic-ai/claude-agent-sdk';
import { INSTRUCTIONS } from './instructions.mjs';
import { toolsFor } from './tools.mjs';
import { createConversationUsageTracker } from './usage.mjs';

const STOP_MS = 10000; // a stopped answer that has not ended by then takes the conversation with it
const WAIT_MS = 120000; // finding the edge of a large volume takes a while

/**
 * The environment of the agent, built up and not passed on, so nothing of this machine
 * reaches it by accident. `login` uses the sign-in kept in `configDir`, which is for the
 * one person whose it is; anything other people use has to run with `key`.
 */
export function agentEnv({ auth, configDir, key }, given = process.env) {
  return {
    PATH: given.PATH, HOME: given.HOME, CLAUDE_CONFIG_DIR: configDir,
    ...(auth === 'key' ? { ANTHROPIC_API_KEY: key } : {}),
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1',
    ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
  };
}

/** None of the tools of Claude Code, no settings, no connectors: only what the workspace can do. */
export const optionsFor = (config, tools) => ({
  model: config.model,
  effort: config.effort,
  thinking: { type: 'adaptive', display: 'summarized' }, // the way to an answer is shown to whoever asked
  systemPrompt: INSTRUCTIONS,
  tools: [],
  mcpServers: { case: createSdkMcpServer({ name: 'case', version: '0.1.0', tools, alwaysLoad: true }) },
  strictMcpConfig: true,
  allowedTools: tools.map(({ name }) => `mcp__case__${name}`),
  permissionMode: 'dontAsk',
  settingSources: [],
  skills: [],
  persistSession: false,
  includePartialMessages: true,
  ...(config.budgetUsd ? { maxBudgetUsd: config.budgetUsd } : {}),
  cwd: config.workDir,
  env: agentEnv(config),
});

const REASONS = { authentication_failed: 'login', oauth_org_not_allowed: 'login', rate_limit: 'busy', overloaded: 'busy', billing_error: 'spent' };

/** Messages for the agent, handed over one at a time as they are asked. */
function inbox() {
  const waiting = [];
  let wake = null;
  let closed = false;
  return {
    put(content) { waiting.push({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content } }); wake?.(); },
    close() { closed = true; wake?.(); },
    async* [Symbol.asyncIterator]() {
      for (;;) {
        while (waiting.length) yield waiting.shift();
        if (closed) return;
        await new Promise((resolve) => { wake = resolve; });
      }
    },
  };
}

/** What was attached, then the question about it. */
function contentOf(question, files) {
  if (!files.length) return question;
  return [...files.map(({ type, data }) => {
    if (type.startsWith('image/')) return { type: 'image', source: { type: 'base64', media_type: type, data } };
    if (type === 'text/plain') return { type: 'document', source: { type: 'text', media_type: type, data: Buffer.from(data, 'base64').toString('utf8') } };
    return { type: 'document', source: { type: 'base64', media_type: type, data } };
  }), { type: 'text', text: question }];
}

/** The models this sign-in may use and how hard each can think, as the agent tells it. No model is asked for this. */
export async function modelsFor(config, { start = startAgent } = {}) {
  const messages = inbox();
  const agent = start({ prompt: messages, options: optionsFor(config, []) });
  try {
    const known = new Map();
    for (const { value, resolvedModel: id = value, displayName, description = '', supportedEffortLevels: efforts = [] } of await agent.supportedModels()) {
      const [name, about] = description.split(' · ');
      known.set(id, { id, name: about ? name : displayName, about: about || description, efforts });
    }
    return [...known.values()];
  } finally {
    messages.close();
    agent.close?.();
  }
}

/** One conversation about one open case. It answers one question at a time. */
export function openConversation(config, { start = startAgent, conversationId = randomUUID(), onUsage = null } = {}) {
  let asked = null; // the question being answered: { tell, answered, finish, usageTurn }
  let using = { model: config.model, effort: config.effort };
  const waiting = new Map(); // calls the workspace is working on
  const messages = inbox();
  const usageTracker = createConversationUsageTracker({
    conversationId,
    provider: 'anthropic',
    authMode: config.auth || 'unknown',
  });

  const answerCall = (call, value) => { const known = waiting.get(call); if (!known) return false; clearTimeout(known.timer); waiting.delete(call); known.resolve(value); return true; };
  const giveUp = () => [...waiting.keys()].forEach((call) => answerCall(call, { text: 'Dihentikan.', error: true }));
  /** Has the workspace do something and waits for what comes of it. */
  async function ask(name, args) {
    if (!asked || asked.stopped) return { text: 'Tidak ada pertanyaan yang sedang dijawab.', error: true };
    const call = randomUUID();
    const { tell } = asked;
    asked.usageTurn?.recordToolCall();
    return new Promise((resolve) => {
      waiting.set(call, { resolve, timer: setTimeout(() => answerCall(call, { text: 'Workspace tidak menjawab.', error: true }), config.waitMs ?? WAIT_MS) });
      tell({ type: 'call', call, name, args });
    });
  }

  const agent = start({ prompt: messages, options: optionsFor(config, toolsFor(ask)) });
  /** Another model or depth from this question on; the conversation goes on. */
  async function change({ model, effort }) {
    if (model !== using.model) await agent.setModel(model);
    if (effort && (model !== using.model || effort !== using.effort)) await agent.applyFlagSettings({ effortLevel: effort });
    using = { model, effort };
  }
  let over = false;
  const settle = (event) => {
    const done = asked;
    asked = null;
    giveUp();
    if (done?.usageTurn) {
      const record = done.usageTurn.finalize(event);
      if (record && onUsage) {
        Promise.resolve(onUsage(record, done.authContext)).catch(() => {});
      }
    }
    done?.finish(event);
  };

  (async () => {
    let failure = null;
    try {
      for await (const message of agent) {
        if (asked?.usageTurn) asked.usageTurn.observeSdkMessage(message);
        if (message.type === 'stream_event') {
          const { event } = message;
          const words = event.type === 'content_block_delta' && { text_delta: ['text', event.delta.text], thinking_delta: ['thought', event.delta.thinking] }[event.delta.type];
          if (event.type === 'content_block_start' && asked) asked.fresh = true;
          if (words?.[1] && asked) {
            const [type, text] = words;
            if (asked.fresh && asked.last === type) asked.tell({ type, text: '\n\n' });
            Object.assign(asked, { fresh: false, last: type, answered: asked.answered || type === 'text' });
            asked.tell({ type, text });
          }
        } else if (message.type === 'assistant' && message.error) failure = REASONS[message.error] || 'failed';
        else if (message.type === 'result') {
          if (asked?.stopped) settle({ type: 'error', reason: 'stopped' });
          else if (failure || message.is_error || message.subtype !== 'success') settle({ type: 'error', reason: failure || (message.subtype === 'error_max_budget_usd' ? 'long' : 'failed') });
          else if (message.stop_reason === 'refusal' || !asked?.answered) settle({ type: 'error', reason: 'refused' });
          else settle({ type: 'done' });
          failure = null;
        }
      }
    } catch (error) {
      config.log?.(`agent berhenti: ${error?.name || 'galat'}`);
    }
    over = true;
    settle({ type: 'error', reason: failure || 'failed' });
  })();

  const close = () => { over = true; messages.close(); agent.close?.(); settle({ type: 'error', reason: 'stopped' }); };

  return {
    get busy() { return Boolean(asked); },
    get over() { return over; },
    /** Settles once a stopped question has come to its end; until then the next one has to wait. */
    get ending() { return asked?.stopped ? asked.ended : null; },
    ask(question, tell, { model = using.model, effort = using.effort, files = [], authContext = null, requestId = randomUUID() } = {}) {
      const usageTurn = usageTracker.startTurn({ requestId, requestedModel: model });
      const mine = { tell, answered: false, given: false, stopped: false, usageTurn, authContext };
      mine.ended = new Promise((resolve) => { mine.finish = (event) => { clearTimeout(mine.limit); tell(event); resolve(event); }; });
      asked = mine;
      change({ model, effort }).then(
        () => { if (asked === mine) { mine.given = true; messages.put(contentOf(question, files)); } },
        () => { if (asked === mine) settle({ type: 'error', reason: 'failed' }); },
      );
      return mine.ended;
    },
    /** Breaks off the answer. What was said so far stays known. */
    stop() {
      if (!asked || asked.stopped) return;
      if (!asked.given) { settle({ type: 'error', reason: 'stopped' }); return; }
      asked.stopped = true;
      asked.limit = setTimeout(close, config.stopMs ?? STOP_MS);
      giveUp();
      agent.interrupt().catch(close);
    },
    answerCall,
    close,
  };
}
