import { localAccess, serviceLoginReady } from './access.mjs';
import { createServer } from 'node:http';
import { configuredProviders, providers } from './providers.mjs';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { modelsFor, openConversation } from './conversation.mjs';

const LARGEST = 30 * 1024 * 1024; // what one question may bring along, a scan does not fit
const IDLE_MS = 20 * 60 * 1000;
const MOST = 4;
const HOME = new Set(['localhost', '127.0.0.1', '[::1]']);


/** Strict on purpose: a field nobody agreed on does not leave this machine. */
const File = z.strictObject({ type: z.enum(['image/jpeg', 'text/plain']), data: z.base64().min(1) });
const Provider = z.enum(Object.keys(providers));
const Question = z.strictObject({ provider: Provider.optional(), conversation: z.uuid(), question: z.string().trim().min(1).max(20000), model: z.string().optional(), effort: z.string().optional(), files: z.array(File).optional() });
/** What came of one call: words for the assistant and, when it looked, the picture. */
const Result = z.strictObject({ conversation: z.uuid(), call: z.uuid(), text: z.string().max(200000), image: z.base64().optional(), error: z.boolean().optional(),
  code: z.enum(['refused', 'unknown_picture', 'volume_points', 'curved_points', 'point_bounds', 'tooth', 'finding', 'point_count', 'oblique_keyview', 'workspace_error']).optional() });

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
  return async (authorization) => {
    if (!authorization?.trim() || !config.backendUrl) return { ok: false, status: 401 };
    try {
      const resp = await fetch(`${config.backendUrl.replace(/\/+$/, '')}/api/v1/auth/me`, {
        method: 'GET',
        headers: { authorization }, signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) {
        return { ok: false, status: resp.status === 403 ? 403 : 401 };
      }
      const data = await resp.json();
      const uid = data?.user?.id ?? data?.id;
      if (data.embed_scope || !Number.isSafeInteger(uid) || uid <= 0) return { ok: false, status: 401 };
      return {
        ok: true,
        authenticated: true,
        userId: uid,
        admin: Array.isArray(data.user?.roles) && data.user.roles.includes('platform_admin'),
        ownerKey: `user:${uid}`,
        authorization,
      };

    } catch {
      return { ok: false, status: 503 };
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
  const enabled = config.adapters ?? configuredProviders();
  const primary = enabled.keys().next().value;
  const catalogs = new Map();
  const listProviders = () => Object.keys(providers).map(id => ({ id, enabled: enabled.has(id) }));

  function offer(id, refresh = false) {
    const cached = catalogs.get(id);
    if (cached && (cached.pending || (!refresh && Date.now() < cached.expires))) return cached.promise;
    const entry = { pending: true };
    entry.promise = models({ ...config, adapter: enabled.get(id) }).then(({ models: list, defaultModel }) => {
      if (!list.length) throw new Error('Empty catalog');
      entry.expires = Date.now() + 600000;
      entry.pending = false;
      return {
        provider: id, providers: listProviders(), models: list,
        model: (id === primary && config.model) || defaultModel,
        effort: id === primary ? config.effort : undefined,
      };
    }).catch(error => { catalogs.delete(id); throw error; });
    catalogs.set(id, entry);
    return entry.promise;
  }

  async function isOffered(id, { model, effort }) {
    const data = await offer(id);
    const known = data.models.find(item => item.id === (model || data.model));
    return Boolean(known) && (!effort || known.efforts.includes(effort));
  }
  const access = config.access;
  const ready = () => !access || serviceLoginReady(config.serviceHome);
  const allowed = id => access ? ready() && access.allows(id) : id === config.userId;
  const conversations = new Map();
  const drop = (id) => { const known = conversations.get(id); if (!known) return; clearTimeout(known.timer); conversations.delete(id); known.talk.close(); };
  const talkOf = (id, ownerKey, provider, userId) => {
    if (!conversations.has(id)) {
      const spare = [...conversations].find(([, { talk }]) => !talk.busy);
      if (conversations.size >= MOST && !spare) return null;
      if (conversations.size >= MOST) drop(spare[0]);
      conversations.set(id, {
        provider,
        talk: open({ ...config, adapter: enabled.get(provider) }, { conversationId: id, onUsage: emitUsage }),
        ownerKey, userId,
        timer: null,
        fresh: true,
      });
    }
    const known = conversations.get(id);
    if (known.provider === provider && known.ownerKey === ownerKey) clearTimeout(known.timer);
    return known;
  };
  const reply = (response, status, value) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));

  const server = createServer(async (request, response) => {
    if (!isLocal(request)) { reply(response, 403, { reason: 'local' }); return; }
    if (request.method === 'GET' && request.url === '/copilot/health') { reply(response, 200, { ok: true, auth: enabled.get(primary).authMode ?? config.auth }); return; }
    const caller = await resolveCaller(request.headers.authorization || '');
    if (!caller.ok || !caller.authenticated || !Number.isSafeInteger(caller.userId) || caller.userId <= 0) {
      reply(response, caller.status || 403, { reason: 'unauthorized' });
      return;
    }

    if (access && request.url === '/copilot/access') {
      response.setHeader('cache-control', 'no-store');
      if (!caller.admin) return reply(response, 403, { reason: 'forbidden' });
      if (request.method === 'POST') {
        if (!/^application\/json\b/.test(request.headers['content-type'] || '')) return reply(response, 415, {});
        try {
          const value = await bodyOf(request);
          if (value?.mode !== 'off' && !ready()) return reply(response, 503, { reason: 'login' });
          if (!access.save(value)) return reply(response, 400, { reason: 'policy' });
        } catch { return reply(response, 500, { reason: 'save' }); }
        for (const [id, session] of conversations) {
          if (!allowed(session.userId)) drop(id);
        }
      } else if (request.method !== 'GET') return reply(response, 405, {});
      return reply(response, 200, { ...access.get(), provider: primary, configured: ready() });
    }
    if (!allowed(caller.userId)) return reply(response, 403, { reason: 'forbidden' });
    if (['GET', 'POST'].includes(request.method) && request.url === '/copilot/models') {
      response.setHeader('cache-control', 'no-store');
      const id = request.method === 'GET' ? primary : (await bodyOf(request))?.provider;
      const meta = { providers: listProviders(), provider: id };
      if (!enabled.has(id)) { reply(response, 403, { ...meta, reason: 'disabled' }); return; }
      try { reply(response, 200, await offer(id, true)); }
      catch (error) {
        const reason = error.code === -32000 ? 'login' : error.code === 'ENOENT' ? 'missing' : 'failed';
        reply(response, 503, { ...meta, reason });
      }
      return;
    }
    if (request.method !== 'POST' || !['/copilot/ask', '/copilot/result'].includes(request.url)) { reply(response, 404, { reason: 'unknown' }); return; }
    if (!/^application\/json\b/.test(request.headers['content-type'] || '')) { reply(response, 415, { reason: 'format' }); return; }

    const isResult = request.url === '/copilot/result';
    const given = (isResult ? Result : Question).safeParse(await bodyOf(request));
    if (!given.success) { reply(response, 400, { reason: 'format' }); return; }
    if (!allowed(caller.userId)) return reply(response, 403, { reason: 'forbidden' });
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
    const { conversation, question, provider = primary, ...how } = given.data;
    if (!enabled.has(provider)) { reply(response, 403, { reason: 'disabled' }); return; }
    const existing = conversations.get(conversation);
    if (existing && existing.ownerKey !== caller.ownerKey) {
      reply(response, 403, { reason: 'forbidden' });
      return;
    }

    let known = null;
    let finished = false;
    let heartbeat = null;
    const stopHeartbeat = () => { if (heartbeat) { clearInterval(heartbeat); heartbeat = null; } };
    // Nobody is reading any more: stop, rather than answer into the void.
    response.on('close', () => { stopHeartbeat(); if (!finished) known?.talk.stop(); });
    try {
      if (!await isOffered(provider, how)) { reply(response, 400, { reason: 'model' }); return; }
    } catch {
      reply(response, 503, { reason: 'failed' });
      return;
    }
    if (response.destroyed) return;
    if (!allowed(caller.userId)) return reply(response, 403, { reason: 'forbidden' });
    const found = talkOf(conversation, caller.ownerKey, provider, caller.userId);
    if (!found || found.talk.busy) { reply(response, 409, { reason: 'busy' }); return; }
    if (found.provider !== provider) { reply(response, 409, { reason: 'provider' }); return; }
    if (found.ownerKey !== caller.ownerKey) { reply(response, 403, { reason: 'forbidden' }); return; }
    known = found;
    response.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    response.flushHeaders?.();
    const tell = (event) => { if (!response.destroyed) response.write(`${JSON.stringify(event)}\n`); };
    // Blank NDJSON lines keep browser and reverse-proxy connections alive during extended reasoning.
    const heartbeatMs = config.heartbeatMs ?? 15000;
    if (heartbeatMs > 0) {
      heartbeat = setInterval(() => { if (!response.destroyed && !finished) response.write('\n'); }, heartbeatMs);
      heartbeat.unref?.();
    }
    // Said at once: it also opens the line on which a stop is noticed.
    tell({ type: 'start', fresh: known.fresh });
    known.fresh = false;
    let type;
    try {
      ({ type } = await known.talk.ask(question, tell, { ...how, authContext: caller }));
    } finally {
      stopHeartbeat();
      finished = true;
      if (!response.destroyed) response.end();
    }
    if (conversations.get(conversation) !== known) return;
    if (type === 'error') drop(conversation);
    else known.timer = setTimeout(() => drop(conversation), config.idleMs ?? IDLE_MS).unref();
  });
  // Disable Node's default 5m requestTimeout so long CBCT Copilot streams are never cut mid-response.
  server.requestTimeout = 0;
  server.headersTimeout = 60000;
  server.on('close', () => [...conversations.keys()].forEach(drop));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { env } = process;
  const config = {
    auth: 'login', adapters: configuredProviders(env.XCORE_AGENT_PROVIDERS),
    userId: Number(env.XCORE_AGENT_USER_ID),
    serviceHome: env.XCORE_SERVICE_CODEX_HOME,
    access: env.XCORE_AGENT_ACCESS_FILE ? localAccess(env.XCORE_AGENT_ACCESS_FILE) : null,
    model: env.XCORE_AGENT_MODEL,
    effort: env.XCORE_AGENT_EFFORT,
    backendUrl: (env.XCORE_BACKEND_URL || 'http://127.0.0.1:8080').trim(),
    telemetrySecret: (env.AI_TELEMETRY_SECRET || '').trim() || null,
    log: (text) => console.warn(`[xcore-agent] ${text}`),
  };
  if (config.access && (env.XCORE_AGENT_USER_ID || config.adapters.size !== 1 || !config.adapters.has('codex'))) {
    throw new Error('Managed local access requires Codex only and no personal user ID');
  }
  if (!config.access && (!Number.isSafeInteger(config.userId) || config.userId <= 0)) throw new Error('Set XCORE_AGENT_USER_ID to your local user ID');
  const port = Number(env.PORT) || 8787;
  const server = createAgentServer(config);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    server.close();
    server.closeAllConnections();
  });
  server.listen(port, '127.0.0.1', () => console.log(`[xcore-agent] siap di ${port}, masuk lewat ${config.auth}`));
}
