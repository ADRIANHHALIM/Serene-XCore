import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { modelsFor, openConversation } from './conversation.mjs';

const LARGEST = 30 * 1024 * 1024; // what one question may bring along, a scan does not fit
const IDLE_MS = 20 * 60 * 1000;
const MOST = 4;
const GOES_ON = new Set(['stopped', 'busy']); // after any other failure the next question starts anew
const HOME = new Set(['localhost', '127.0.0.1', '[::1]']);
const AUTH_CACHE_MS = 30_000;

/** Strict on purpose: a field nobody agreed on does not leave this machine. */
const File = z.strictObject({ type: z.enum(['image/jpeg', 'application/pdf', 'text/plain']), data: z.base64().min(1) });
const Question = z.strictObject({ conversation: z.uuid(), question: z.string().trim().min(1).max(20000), model: z.string().optional(), effort: z.string().optional(), files: z.array(File).optional() });
/** What came of one call: words for the assistant and, when it looked, the picture. */
const Result = z.strictObject({ conversation: z.uuid(), call: z.uuid(), text: z.string().max(200000), image: z.base64().optional(), error: z.boolean().optional() });

const hostOf = (text) => { try { return new URL(text).hostname; } catch { return ''; } };
/** Only pages of this machine: neither another site in the browser nor another name for this address. */
const isLocal = ({ headers: { host, origin } }) => HOME.has(hostOf(`http://${host}`)) && (!origin || HOME.has(hostOf(origin)));

async function bodyOf(request) {
  const parts = [];
  let size = 0;
  try {
    for await (const part of request) {
      size += part.length;
      if (size > LARGEST) return null;
      parts.push(part);
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch { return null; } // not JSON, or broken off on the way
}

function defaultVerifyAuth(config) {
  const cache = new Map();
  return async (authorization) => {
    if (!authorization || !authorization.trim()) {
      return { ok: true, authenticated: false, ownerKey: 'unattributed:local', authorization: null };
    }
    if (!config.backendUrl) {
      return { ok: true, authenticated: false, ownerKey: 'unattributed:local', authorization: null };
    }
    const tokenHash = createHash('sha256').update(authorization).digest('hex');
    const hit = cache.get(tokenHash);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.value;
    }
    try {
      const resp = await fetch(`${config.backendUrl.replace(/\/+$/, '')}/api/v1/auth/me`, {
        method: 'GET',
        headers: { authorization },
      });
      if (!resp.ok) {
        return { ok: false, status: resp.status === 403 ? 403 : 401 };
      }
      const data = await resp.json();
      const uid = data?.user?.id ?? data?.id;
      if (!uid) return { ok: false, status: 401 };
      const resolved = {
        ok: true,
        authenticated: true,
        userId: Number(uid),
        ownerKey: `user:${uid}`,
        authorization,
      };
      cache.set(tokenHash, { value: resolved, expiresAt: Date.now() + AUTH_CACHE_MS });
      return resolved;
    } catch {
      return { ok: true, authenticated: false, ownerKey: 'unattributed:local', authorization: null };
    }
  };
}

function defaultReportUsage(config) {
  return async (record, authContext) => {
    if (!config.backendUrl || !config.telemetrySecret) return;
    try {
      const headers = {
        'content-type': 'application/json',
        'x-xcore-telemetry-key': config.telemetrySecret,
      };
      if (authContext?.authorization) {
        headers['x-xcore-user-authorization'] = authContext.authorization;
      }
      await fetch(`${config.backendUrl.replace(/\/+$/, '')}/api/v1/internal/ai-usage`, {
        method: 'POST',
        headers,
        body: JSON.stringify(record),
      });
    } catch {
      config.log?.('telemetry write skipped (backend unreachable)');
    }
  };
}

export function createAgentServer(
  config,
  { open = openConversation, models = modelsFor, verifyAuth = null, reportUsage = null } = {},
) {
  const resolveCaller = verifyAuth || defaultVerifyAuth(config);
  const emitUsage = reportUsage || defaultReportUsage(config);
  let offered = null; // asked for once; after a failure, again
  const offer = () => { offered ??= models(config).catch((error) => { offered = null; throw error; }); return offered; };
  /** Only what was offered goes on to the agent. */
  const isOffered = async ({ model, effort }) => {
    if (!model && !effort) return true;
    const known = (await offer().catch(() => [])).find(({ id }) => id === (model || config.model));
    return Boolean(known) && (!effort || known.efforts.includes(effort));
  };
  const conversations = new Map();
  const drop = (id) => { const known = conversations.get(id); if (!known) return; clearTimeout(known.timer); conversations.delete(id); known.talk.close(); };
  const talkOf = (id, ownerKey) => {
    if (conversations.get(id)?.talk.over) drop(id);
    if (!conversations.has(id)) {
      const spare = [...conversations].find(([, { talk }]) => !talk.busy);
      if (conversations.size >= MOST && !spare) return null;
      if (conversations.size >= MOST) drop(spare[0]);
      conversations.set(id, {
        talk: open(config, { conversationId: id, onUsage: emitUsage }),
        ownerKey,
        timer: null,
        fresh: true,
      });
    }
    const known = conversations.get(id);
    clearTimeout(known.timer);
    return known;
  };
  const reply = (response, status, value) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));

  const server = createServer(async (request, response) => {
    if (!isLocal(request)) { reply(response, 403, { reason: 'local' }); return; }
    if (request.method === 'GET' && request.url === '/copilot/health') { reply(response, 200, { ok: true, auth: config.auth }); return; }
    if (request.method === 'GET' && request.url === '/copilot/models') {
      try { reply(response, 200, { models: await offer(), model: config.model, effort: config.effort }); } catch { reply(response, 503, { reason: 'failed' }); }
      return;
    }
    if (request.method !== 'POST' || !['/copilot/ask', '/copilot/result'].includes(request.url)) { reply(response, 404, { reason: 'unknown' }); return; }
    if (!/^application\/json\b/.test(request.headers['content-type'] || '')) { reply(response, 415, { reason: 'format' }); return; }

    const caller = await resolveCaller(request.headers.authorization || '');
    if (!caller.ok) {
      reply(response, caller.status || 401, { reason: 'unauthorized' });
      return;
    }

    const isResult = request.url === '/copilot/result';
    const given = (isResult ? Result : Question).safeParse(await bodyOf(request));
    if (!given.success) { reply(response, 400, { reason: 'format' }); return; }
    if (isResult) {
      const { conversation, call, ...value } = given.data;
      const existing = conversations.get(conversation);
      if (existing && existing.ownerKey !== caller.ownerKey) {
        reply(response, 403, { reason: 'forbidden' });
        return;
      }
      const taken = existing?.talk.answerCall(call, value);
      reply(response, taken ? 200 : 404, taken ? { ok: true } : { reason: 'unknown' });
      return;
    }
    const { conversation, question, ...how } = given.data;
    const existing = conversations.get(conversation);
    if (existing && existing.ownerKey !== caller.ownerKey) {
      reply(response, 403, { reason: 'forbidden' });
      return;
    }

    let known = null;
    let finished = false;
    // Nobody is reading any more: stop, rather than answer into the void.
    response.on('close', () => { if (!finished) known?.talk.stop(); });
    if (!await isOffered(how)) { reply(response, 400, { reason: 'model' }); return; }
    await conversations.get(conversation)?.talk.ending;
    if (response.destroyed) return;
    const found = talkOf(conversation, caller.ownerKey);
    if (!found || found.talk.busy) { reply(response, 409, { reason: 'busy' }); return; }
    if (found.ownerKey !== caller.ownerKey) { reply(response, 403, { reason: 'forbidden' }); return; }
    known = found;
    response.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    const tell = (event) => { if (!response.destroyed) response.write(`${JSON.stringify(event)}\n`); };
    // Said at once: it also opens the line on which a stop is noticed.
    tell({ type: 'start', fresh: known.fresh });
    known.fresh = false;
    const { type, reason } = await known.talk.ask(question, tell, { ...how, authContext: caller });
    finished = true;
    response.end();
    if (type === 'error' && !GOES_ON.has(reason)) drop(conversation);
    else known.timer = setTimeout(() => drop(conversation), config.idleMs ?? IDLE_MS).unref();
  });
  server.on('close', () => [...conversations.keys()].forEach(drop));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { env } = process;
  const config = {
    auth: env.XCORE_AGENT_AUTH === 'key' ? 'key' : 'login',
    key: env.ANTHROPIC_API_KEY,
    configDir: env.CLAUDE_CONFIG_DIR || '/login',
    workDir: '/tmp/xcore-agent',
    model: env.XCORE_AGENT_MODEL || 'claude-opus-5-6',
    effort: env.XCORE_AGENT_EFFORT || 'high',
    budgetUsd: Number(env.XCORE_AGENT_BUDGET_USD) || null, // no limit unless whoever pays sets one
    backendUrl: (env.XCORE_BACKEND_URL || 'http://127.0.0.1:8080').trim(),
    telemetrySecret: (env.AI_TELEMETRY_SECRET || '').trim() || null,
    log: (text) => console.warn(`[xcore-agent] ${text}`),
  };
  mkdirSync(config.workDir, { recursive: true });
  const port = Number(env.PORT) || 8787;
  createAgentServer(config).listen(port, env.HOST || '127.0.0.1', () => console.log(`[xcore-agent] siap di ${port}, masuk lewat ${config.auth}`));
}
