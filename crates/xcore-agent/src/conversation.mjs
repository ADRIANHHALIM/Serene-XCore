import { randomUUID } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { client, methods, ndJsonStream, PROTOCOL_VERSION, McpOverAcpProvider } from '@agentclientprotocol/sdk/unstable';
import { fromMcpServer } from '@agentclientprotocol/sdk/experimental/mcp-server';
import { openToolBridge } from './mcp-http.mjs';
import { caseServer, toolsFor } from './tools.mjs';
import { usageRecord } from './usage.mjs';

const allowed = new Set(toolsFor().map(({ name }) => name));
const session = methods.agent.session;
const timed = (ms) => ({ cancellationSignal: AbortSignal.timeout(ms), stopWaitingOnCancel: true });

const DEFAULT_PROMPT_IDLE_MS = 240_000;
const DEFAULT_PROMPT_MAX_MS = 1_200_000;
const DEFAULT_TOOL_CALL_MS = 180_000;

// Activity-resetting watchdog: prevents hard wall-clock kills while Copilot is actively calling tools or streaming text.
export function createTurnWatchdog({ idleMs = DEFAULT_PROMPT_IDLE_MS, maxMs = DEFAULT_PROMPT_MAX_MS } = {}) {
  const controller = new AbortController();
  setMaxListeners(100, controller.signal);
  let idleTimer = null;
  let maxTimer = null;
  let stopped = false;
  let reason = null;

  const abort = (why) => {
    if (stopped || controller.signal.aborted) return;
    reason = why;
    stop();
    const err = new Error(why);
    err.name = 'TimeoutError';
    err.code = why;
    controller.abort(err);
  };

  const resetIdle = () => {
    if (stopped || controller.signal.aborted || !idleMs || idleMs <= 0) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => abort('turn_idle_timeout'), idleMs);
    idleTimer.unref?.();
  };

  const stop = () => {
    stopped = true;
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    if (maxTimer) { clearTimeout(maxTimer); maxTimer = null; }
  };

  if (maxMs && maxMs > 0) {
    maxTimer = setTimeout(() => abort('turn_max_timeout'), maxMs);
    maxTimer.unref?.();
  }
  resetIdle();

  return {
    signal: controller.signal,
    touch: resetIdle,
    stop,
    get reason() { return reason; },
  };
}

export function permission(params, calls) {
  const id = params.toolCall.toolCallId;
  const option = params.options.find(({ kind }) => kind === 'allow_once');
  if (option && params._meta?.is_mcp_tool_approval && calls.delete(id)) {
    return { outcome: { outcome: 'selected', optionId: option.optionId } };
  }
  return { outcome: { outcome: 'cancelled' } };
}

function connect(adapter, onText, ask, onActivity = null) {
  if (adapter.connect) return adapter.connect(onText, ask, onActivity);
  const { child, cwd } = adapter.launch();
  const mcp = new McpOverAcpProvider();
  const calls = new Set();
  let sessionId, bridge;
  const connection = client({ name: 'xcore' })
    .onRequest(methods.client.mcp.message, mcp.handleRequest)
    .onRequest(methods.client.session.requestPermission, ({ params }) => {
      onActivity?.();
      return permission(params, params.sessionId === sessionId ? calls : new Set());
    })
    .onNotification(methods.client.session.update, ({ params }) => {
      if (params.sessionId !== sessionId) return;
      onActivity?.();
      const u = params.update;
      if (u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text') onText(u.content.text);
      if (u.sessionUpdate === 'tool_call' && u.rawInput?.server === 'case' && allowed.has(u.rawInput.tool)) {
        calls.add(u.toolCallId);
      }
    })
    .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout), { maxMessageBytes: 32 * 1024 * 1024 }));
  const { agent } = connection;
  child.on('error', error => connection.close(error));
  child.stdin.on('error', () => connection.close());
  const tools = fromMcpServer(() => caseServer(ask));
  const server = mcp.registerServer(agent, {
    name: 'case', handler: tools.handler,
    admit(request) {
      if (request.method === 'tools/call' && request.requireSession() !== sessionId) request.rejectSession();
    },
  });
  return {
    async start() {
      const { agentCapabilities } = await agent.request(methods.agent.initialize, {
        protocolVersion: PROTOCOL_VERSION, clientCapabilities: {},
      }, timed(15000));
      adapter.checkCapabilities?.(agentCapabilities);
      if (adapter.transport === 'http') {
        if (!agentCapabilities.mcpCapabilities?.http) throw new Error('MCP HTTP required');
        bridge = await openToolBridge(ask);
      } else if (!agentCapabilities.mcpCapabilities?.acp) throw new Error('MCP over ACP required');
      const started = await agent.request(session.new, {
        cwd, mcpServers: [bridge?.declaration ?? server.declaration], _meta: adapter.metadata,
      }, timed(25000));
      adapter.checkSession?.(started);
      sessionId = started.sessionId;
      return started.configOptions;
    },
    async selectModel(value) {
      const { configOptions } = await agent.request(session.setConfigOption, {
        sessionId, configId: 'model', value,
      }, timed(8000));
      return configOptions;
    },
    async prompt(question, { files = [], model, effort }, cancellationSignal = null) {
      calls.clear();
      for (const [configId, value] of [['model', model], [adapter.effortId || 'reasoning_effort', effort]]) {
        if (value) await agent.request(session.setConfigOption, { sessionId, configId, value }, timed(15000));
      }
      // Prefix user text so slash commands cannot modify the local agent account.
      const prompt = [{ type: 'text', text: 'Pertanyaan pengguna X-Core:\n' + question }];
      if (adapter.instructions) prompt.unshift({ type: 'text', text: adapter.instructions });
      for (const { type, data } of files) {
        if (type === 'image/jpeg') prompt.push({ type: 'image', mimeType: type, data });
        else if (type === 'text/plain') prompt.push({ type: 'text', text: 'Lampiran teks:\n' + Buffer.from(data, 'base64').toString('utf8') });
        else throw new Error('Unsupported attachment');
      }
      const options = cancellationSignal
        ? { cancellationSignal, stopWaitingOnCancel: true }
        : timed(DEFAULT_PROMPT_MAX_MS);
      return agent.request(session.prompt, { sessionId, prompt }, options);
    },
    close() {
      connection.close();
      child.kill();
      void bridge?.close();
      void tools.close();
    },
  };
}

// Probe each choice in an isolated, ephemeral session. Active conversations keep their settings.
export async function discoverModels(peer, effortId = 'reasoning_effort') {
  const initial = await peer.start();
  const catalog = initial.find(o => o.id === 'model');
  const models = [];
  for (const { value: id, name } of catalog.options.flatMap(option => option.options ?? [option])) {
    const options = id === catalog.currentValue ? initial : await peer.selectModel(id);
    if (options.find(o => o.id === 'model')?.currentValue !== id) continue;
    const reasoning = options.find(o => o.id === effortId);
    const efforts = reasoning?.options.map(o => o.value) || [];
    models.push({ id, name, efforts, defaultEffort: reasoning?.currentValue });
  }
  return { models, defaultModel: catalog.currentValue };
}

export async function modelsFor({ adapter }) {
  const peer = connect(adapter, () => {}, () => { throw new Error('No active turn'); });
  try {
    return await discoverModels(peer, adapter.effortId);
  } finally { peer.close(); }
}

export function openConversation(config, { conversationId, onUsage }) {
  let peer, current;
  const waiting = new Map();
  function answerCall(id, value) {
    const pending = waiting.get(id);
    if (!pending) return false;
    waiting.delete(id);
    clearTimeout(pending.timer);
    current?.touch?.();
    if (value.error && !current?.stopped) {
      // Do not log case data, images, free text or raw tool arguments.
      console.warn(JSON.stringify({ event: 'copilot.tool.error', call: id, provider: config.adapter.provider,
        ...pending.info, elapsedMs: Date.now() - pending.started, code: value.code || 'refused' }));
    }
    pending.resolve(value);
    return true;
  }
  function call(name, args) {
    if (!current || current.stopped) return { text: 'Dihentikan.', error: true };
    current.calls++;
    current.touch?.();
    const id = randomUUID();
    const toolTimeoutMs = config.toolCallTimeoutMs ?? DEFAULT_TOOL_CALL_MS;
    return new Promise(resolve => {
      const timer = setTimeout(() => answerCall(id, { text: 'Workspace tidak menjawab.', error: true, code: 'timeout' }), toolTimeoutMs);
      waiting.set(id, { resolve, timer, started: Date.now(),
        info: { tool: name, kind: args.kind, view: args.view, pointCount: args.points?.length, sequence: current.calls } });
      current.tell({ type: 'call', name, args, call: id });
    });
  }
  function close() {
    if (current) {
      current.stopped = true;
      current.stopWatchdog?.();
    }
    for (const id of waiting.keys()) answerCall(id, { text: 'Dihentikan.', error: true });
    peer?.close();
    peer = null;
  }
  return {
    get busy() { return Boolean(current); },
    answerCall, stop: close, close,
    async ask(question, tell, how) {
      const started = Date.now();
      const watchdog = createTurnWatchdog({
        idleMs: config.promptIdleMs ?? DEFAULT_PROMPT_IDLE_MS,
        maxMs: config.promptMaxMs ?? DEFAULT_PROMPT_MAX_MS,
      });
      const turn = { tell, calls: 0, stopped: false, touch: watchdog.touch, stopWatchdog: watchdog.stop };
      current = turn;
      let event, usage;
      try {
        if (!peer) {
          peer = connect(config.adapter, text => current?.tell({ type: 'text', text }), call, () => current?.touch?.());
          await peer.start();
          watchdog.touch();
        }
        const reply = await peer.prompt(question, how, watchdog.signal);
        usage = reply.usage;
        event = reply.stopReason === 'end_turn' ? { type: 'done' }
          : { type: 'error', reason: reply.stopReason === 'cancelled' ? 'stopped' : 'failed' };
      } catch (error) {
        if (!turn.stopped) {
          const code = watchdog.reason ?? (config.adapter.authMode === 'key' ? error.status ?? 'failed' : error.code ?? error.name);
          config.log?.(`Agent request failed ${code} after ${Math.round((Date.now() - started) / 1000)}s (${turn.calls} tool calls)`);
        }
        event = { type: 'error', reason: turn.stopped ? 'stopped' : error.code === -32000 ? 'login' : 'failed' };
      } finally {
        watchdog.stop();
        current = null;
      }
      tell(event);
      void onUsage(usageRecord({ conversationId, requestId: randomUUID(), provider: config.adapter.provider,
        model: how.model ?? config.adapter.defaultModel, authMode: config.adapter.authMode,
        accountingSource: config.adapter.accountingSource, usage, event, duration: Date.now() - started, calls: turn.calls }), how.authContext);
      return event;
    },
  };
}
