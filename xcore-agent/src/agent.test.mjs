import test from 'node:test';
import assert from 'node:assert/strict';
import { request as rawRequest } from 'node:http';
import { agentEnv, modelsFor, openConversation, optionsFor } from './conversation.mjs';
import { createAgentServer } from './server.mjs';

const config = { auth: 'login', configDir: '/login', workDir: '/tmp', model: 'm', effort: 'medium', budgetUsd: 1 };
const conversation = '3f0c1c9e-8a55-4f0e-9d3a-0c6f0a4b7e11';
const text = (value) => ({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: value } } });

/** Stands in for the agent: answers every message with what `script` yields. */
const fake = (script) => ({ prompt }) => { const run = (async function* () { for await (const message of prompt) yield* script(message.message.content); }()); run.close = () => {}; return run; };
const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });
const done = { type: 'result', subtype: 'success', is_error: false };
const post = (port, body, headers = {}, path = 'ask') => fetch(`http://127.0.0.1:${port}/copilot/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

/** The tools the agent was given, called the way it would. */
const toolsOf = (options) => options.mcpServers.case.instance._registeredTools;
const use = (options, name, args) => toolsOf(options)[name].handler(args, {});

test('agent hanya punya alat workspace dan tidak memuat setelan mesin', () => {
  let options = null;
  openConversation(config, { start: (given) => { options = given.options; return fake(async function* () {})(given); } });
  assert.deepEqual(options.tools, []);
  assert.deepEqual(options.settingSources, []);
  assert.deepEqual(options.allowedTools, ['read_case', 'look', 'probe', 'draw', 'segment', 'erase', 'show', 'compare', 'write'].map((name) => `mcp__case__${name}`));
  assert.equal(options.permissionMode, 'dontAsk');
  assert.equal(options.strictMcpConfig, true);
  assert.equal(options.persistSession, false);
});

test('panggilan dikerjakan workspace, dan gambarnya sampai ke agent', async () => {
  let options = null;
  const got = [];
  const talk = openConversation(config, { start: (given) => { options = given.options; return fake(async function* () { got.push(await use(options, 'look', { view: 'axial' })); yield text('Lebarnya 7,2 mm.'); yield done; })(given); } });
  const events = [];
  await talk.ask('a', (event) => { events.push(event); if (event.type === 'call') talk.answerCall(event.call, { text: '{"picture":"p1","value":"7,2 mm"}', image: 'QUJD' }); });
  assert.deepEqual(events.map(({ type, name }) => name || type), ['look', 'text', 'done']);
  assert.deepEqual(got[0].content[1], { type: 'image', data: 'QUJD', mimeType: 'image/jpeg' });
  talk.close();
});

test('workspace yang diam tidak membuat agent menunggu selamanya', async () => {
  let options = null;
  const talk = openConversation({ ...config, waitMs: 20 }, { start: (given) => { options = given.options; return fake(async function* () { const { isError } = await use(options, 'read_case', {}); yield text(String(isError)); yield done; })(given); } });
  const events = [];
  await talk.ask('a', (event) => events.push(event));
  assert.equal(events[1].text, 'true');
  assert.equal(talk.answerCall(events[0].call, { text: 'terlambat' }), false);
  talk.close();
});

test('kunci dan rahasia lain di mesin tidak diteruskan saat memakai login', () => {
  const given = { PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'k', DATABASE_URL: 'd' };
  const env = agentEnv(config, given);
  assert.ok(!('ANTHROPIC_API_KEY' in env) && !('DATABASE_URL' in env));
  assert.equal(agentEnv({ ...config, auth: 'key', key: 'k' }, given).ANTHROPIC_API_KEY, 'k');
});

test('jawaban mengalir, dan pertanyaan kedua memakai percakapan yang sama', async () => {
  const seen = [];
  const talk = openConversation(config, { start: fake(async function* (question) { seen.push(question); yield text('Jaraknya '); yield text('1,3 mm.'); yield done; }) });
  const events = [];
  await talk.ask('a', (event) => events.push(event));
  assert.deepEqual(events, [{ type: 'text', text: 'Jaraknya ' }, { type: 'text', text: '1,3 mm.' }, { type: 'done' }]);
  await talk.ask('b', () => {});
  assert.deepEqual(seen, ['a', 'b']);
  talk.close();
});

test('ringkasan pikirannya ikut mengalir, tetapi bukan jawaban', async () => {
  const thought = (value) => ({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: value } } });
  const talk = openConversation(config, { start: fake(async function* () { yield thought('Lihat dulu.'); yield done; }) });
  const events = [];
  await talk.ask('a', (event) => events.push(event));
  assert.deepEqual(events, [{ type: 'thought', text: 'Lihat dulu.' }, { type: 'error', reason: 'refused' }]);
  talk.close();
});

test('model, kedalaman, dan lampiran ikut pertanyaannya, dan hanya diganti bila berubah', async () => {
  const seen = []; const changes = [];
  const start = (given) => Object.assign(fake(async function* (content) { seen.push(content); yield text('Ya.'); yield done; })(given), { setModel: async (model) => changes.push(model), applyFlagSettings: async ({ effortLevel }) => changes.push(effortLevel) });
  const talk = openConversation(config, { start });
  await talk.ask('a', () => {});
  await talk.ask('b', () => {}, { model: 'n', effort: 'low', files: [{ type: 'image/jpeg', data: 'QUJD' }, { type: 'text/plain', data: 'QUJD' }, { type: 'application/pdf', data: 'QUJD' }] });
  await talk.ask('c', () => {}, { model: 'n', effort: 'low' });
  assert.deepEqual(changes, ['n', 'low']);
  assert.equal(seen[0], 'a');
  assert.deepEqual(seen[1].map(({ type, source, text: words }) => [type, source?.type, source?.data || words]), [['image', 'base64', 'QUJD'], ['document', 'text', 'ABC'], ['document', 'base64', 'QUJD'], ['text', undefined, 'b']]);
  assert.equal(seen[2], 'c');
  talk.close();
});

test('pilihan model datang dari agent, dan yang tidak ditawarkan ditolak', async () => {
  const efforts = ['low', 'high'];
  const start = (given) => Object.assign(fake(async function* () {})(given), { supportedModels: async () => [{ value: 'default', resolvedModel: 'm', displayName: 'Default', description: 'Besar 5 · Untuk yang sulit', supportedEffortLevels: efforts }, { value: 'besar', resolvedModel: 'm', displayName: 'Besar', description: 'Besar 5 · Untuk yang sulit', supportedEffortLevels: efforts }, { value: 'k', displayName: 'Kecil', description: 'Cepat' }] });
  assert.deepEqual(await modelsFor(config, { start }), [{ id: 'm', name: 'Besar 5', about: 'Untuk yang sulit', efforts }, { id: 'k', name: 'Kecil', about: 'Cepat', efforts: [] }]);
  const server = createAgentServer(config, { models: () => modelsFor(config, { start }), open: () => openConversation(config, { start: (given) => Object.assign(fake(async function* () { yield text('Ya.'); yield done; })(given), { setModel: async () => {}, applyFlagSettings: async () => {} }) }) });
  const port = await listen(server);
  const { models, model } = await (await fetch(`http://127.0.0.1:${port}/copilot/models`)).json();
  assert.deepEqual([models.map(({ id }) => id), model], [['m', 'k'], 'm']);
  const ask = async (how) => (await post(port, { conversation, question: 'a', ...how })).status;
  assert.equal(await ask({ model: 'lain' }), 400);
  assert.equal(await ask({ model: 'k', effort: 'high' }), 400);
  assert.equal(await ask({ files: [{ type: 'application/pdf', data: 'QUJD', name: 'Budi.pdf' }] }), 400, 'nama berkas tidak ikut');
  assert.equal(await ask({ model: 'm', effort: 'low' }), 200);
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

test('gagal masuk disebut gagal masuk, dan tidak pernah tampil sebagai jawaban', async () => {
  const talk = openConversation(config, { start: fake(async function* () { yield { type: 'assistant', error: 'authentication_failed', message: { content: [{ type: 'text', text: 'Please run /login' }] } }; yield { type: 'result', subtype: 'success', is_error: true }; }) });
  const events = [];
  await talk.ask('a', (event) => events.push(event));
  assert.deepEqual(events, [{ type: 'error', reason: 'login' }]);
  talk.close();
});

test('layanan menolak halaman luar, nama lain, dan data yang tidak disepakati', async () => {
  const server = createAgentServer(config, { open: () => openConversation(config, { start: fake(async function* () { yield text('Ya.'); yield done; }) }) });
  const port = await listen(server);
  const good = { conversation, question: 'a' };
  assert.equal((await post(port, good, { origin: 'https://contoh.example' })).status, 403);
  const renamed = await new Promise((resolve) => { rawRequest({ port, host: '127.0.0.1', path: '/copilot/health', headers: { host: 'jahat.example' } }, (response) => { response.resume(); resolve(response.statusCode); }).end(); });
  assert.equal(renamed, 403);
  assert.equal((await post(port, { ...good, patient: 'Budi' })).status, 400);
  assert.equal((await post(port, { conversation, call: conversation, text: '{}', patient: 'Budi' }, {}, 'result')).status, 400);
  assert.equal((await post(port, { conversation, call: conversation, text: '{}' }, {}, 'result')).status, 404, 'jawaban atas panggilan yang tidak ada ditolak');
  assert.equal((await post(port, good, { 'content-type': 'text/plain' })).status, 415);
  const answer = await post(port, good, { origin: 'http://localhost:5174' });
  assert.equal(answer.status, 200);
  assert.deepEqual((await answer.text()).trim().split('\n').map((line) => JSON.parse(line).type), ['start', 'text', 'done']);
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
});

/** An agent that thinks until it is interrupted, unless the question is short. */
const thinker = (seen) => (given) => {
  let halt = null;
  return Object.assign(fake(async function* (question) {
    seen.push(question);
    if (question !== 'panjang') { yield text('Ya.'); yield done; return; }
    yield text('Mula');
    await new Promise((resolve) => { halt = resolve; });
    yield { type: 'result', subtype: 'error_during_execution', is_error: true };
  })(given), { interrupt: async () => { halt?.(); } });
};
const linesFrom = async (answer) => (await answer.text()).trim().split('\n').map((line) => JSON.parse(line));
const shut = (server) => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });

test('berhenti hanya memutus jawabannya, dan percakapannya tetap diingat', async () => {
  const seen = []; let opened = 0;
  const server = createAgentServer(config, { open: () => { opened += 1; return openConversation(config, { start: thinker(seen) }); } });
  const port = await listen(server);
  const control = new AbortController();
  const broken = await fetch(`http://127.0.0.1:${port}/copilot/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conversation, question: 'panjang' }), signal: control.signal });
  assert.equal(broken.status, 200, 'baris pertama terkirim sebelum agent menjawab');
  control.abort();
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.deepEqual(await linesFrom(await post(port, { conversation, question: 'lanjut' })), [{ type: 'start', fresh: false }, { type: 'text', text: 'Ya.' }, { type: 'done' }]);
  assert.deepEqual([seen, opened], [['panjang', 'lanjut'], 1]);
  await shut(server);
});

test('agent yang tidak mau berhenti ditutup, dan yang bertanya diberi tahu bahwa ingatannya baru', async () => {
  let opened = 0;
  const deaf = (given) => Object.assign(fake(async function* (question) { if (question === 'panjang') await new Promise(() => {}); yield text('Ya.'); yield done; })(given), { interrupt: () => new Promise(() => {}) });
  const server = createAgentServer(config, { open: () => { opened += 1; return openConversation({ ...config, stopMs: 30 }, { start: deaf }); } });
  const port = await listen(server);
  const control = new AbortController();
  await fetch(`http://127.0.0.1:${port}/copilot/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conversation, question: 'panjang' }), signal: control.signal });
  control.abort();
  await new Promise((resolve) => { setTimeout(resolve, 80); });
  assert.deepEqual((await linesFrom(await post(port, { conversation, question: 'b' })))[0], { type: 'start', fresh: true });
  assert.equal(opened, 2);
  await shut(server);
});

test('percakapan yang lama diam dimulai baru, tetapi tidak pernah saat masih menjawab', async () => {
  const slow = fake(async function* () { await new Promise((resolve) => { setTimeout(resolve, 60); }); yield text('Ya.'); yield done; });
  const server = createAgentServer({ ...config, idleMs: 20 }, { open: () => openConversation(config, { start: slow }) });
  const port = await listen(server);
  assert.deepEqual((await linesFrom(await post(port, { conversation, question: 'a' }))).map(({ type }) => type), ['start', 'text', 'done']);
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  assert.equal((await linesFrom(await post(port, { conversation, question: 'b' })))[0].fresh, true);
  await shut(server);
});

test('kiriman yang putus di tengah jalan tidak mematikan layanan', async () => {
  const server = createAgentServer(config, { open: () => openConversation(config, { start: fake(async function* () { yield text('Ya.'); yield done; }) }) });
  const port = await listen(server);
  await new Promise((resolve) => {
    const half = rawRequest({ port, host: '127.0.0.1', method: 'POST', path: '/copilot/ask', headers: { 'content-type': 'application/json', 'content-length': 5000000 } });
    half.on('error', () => {}); half.on('close', resolve);
    half.write('{"conversation":'); setTimeout(() => half.destroy(), 30);
  });
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  assert.equal((await fetch(`http://127.0.0.1:${port}/copilot/health`)).status, 200);
  await shut(server);
});
