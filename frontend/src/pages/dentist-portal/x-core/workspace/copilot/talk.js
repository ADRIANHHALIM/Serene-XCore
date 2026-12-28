import { t } from '../strings.id.mjs';
import { wordsFor, keepTyped } from '../state/reportWords.mjs';
import { scaleOf } from '../volume/radiograph.mjs';
import { API_BASE_URL } from '../../../../../config/api';
import { getAccessToken } from '../../../../../utils/auth/tokenStorage';
import { MOST_BYTES, readFile } from './attach';
import { openEngines } from './engines';
import { follow, hand, perform, putDown, rest } from './hand.mjs';
import { createHands, until } from './hands.mjs';
import { linesOf } from './lines.mjs';
import { paint } from './paint.js';
import { endStep, withStep, withWords } from './trail.mjs';

const copilotUrl = (path) => {
  if (import.meta.env.DEV && import.meta.env.VITE_COPILOT_PROXY) {
    return `/copilot/${path}`;
  }
  const base = (API_BASE_URL || '').replace(/\/+$/, '');
  return `${base}/copilot/${path}`;
};

const NOTHING = { draft: '', files: [], trouble: null, unsent: false, reading: 0 };
const authHeaders = (extra = {}) => {
  const token = getAccessToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
};
const post = (path, body, signal) => fetch(copilotUrl(path), { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(body), signal });
/** Some work cannot be broken off; whoever said stop does not wait for it. */
const unlessStopped = (work, signal) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }); work.then(resolve, reject); });

/**
 * The conversation about a study, for as long as that is open: also while one picture of it makes
 * place for another. The assistant asks for things to be done and this does them, in the workspace
 * as it is then. Kept here only, and outside the components that show it.
 *
 * `desk` is what the picture that is open lets a person do. It is put here anew with every change.
 */
export function createTalk() {
  let shown = { provider: null, providers: [], offer: null, connection: 'checking', turns: [], written: NOTHING }; // turns: { id, question, files, trail, about, status, reason, fresh, began, took }
  const listeners = new Set();
  const show = (next) => { shown = { ...shown, ...next(shown) }; listeners.forEach((listener) => listener()); };
  const write = (next) => show(({ written }) => ({ written: { ...written, ...next(written) } }));
  let desk = null;
  const drafts = new Map(); // proposals of the pictures that are not open
  const engines = openEngines();
  let known = null; // { conversation, act, begun }
  let put = null; // the screen as the assistant set it on purpose, while it answers
  let running = null;

  let checking = false;
  const chats = new Map();
  async function meet(provider = shown.provider) {
    if (checking || running) return;
    checking = true;
    if (provider && provider !== shown.provider) {
      chats.set(shown.provider, { known, turns: shown.turns, written: shown.written });
      const chat = chats.get(provider);
      known = chat?.known ?? null;
      show(() => ({ provider, turns: chat?.turns ?? [], written: chat?.written ?? NOTHING, offer: null }));
    }
    show(() => ({ connection: 'checking' }));
    try {
      const signal = AbortSignal.timeout(20000);
      const response = provider
        ? await post('models', { provider }, signal)
        : await fetch(copilotUrl('models'), { headers: authHeaders(), signal, cache: 'no-store' });
      const data = await response.json();
      if (Array.isArray(data?.providers)) show(() => ({ providers: data.providers, provider: data.provider }));
      if (response.ok && Array.isArray(data?.models) && data.models.length) {
        show(() => ({ offer: data, connection: 'ready' }));
      } else {
        const fallback = [401, 403].includes(response.status) ? 'denied' : 'offline';
        const connection = data?.code === 'copilot_not_configured' ? 'unconfigured'
          : ['login', 'missing', 'disabled'].includes(data?.reason) ? data.reason : fallback;
        show(() => ({ offer: null, connection }));
      }
    } catch {
      show(() => ({ offer: null, connection: 'offline' }));
    } finally {
      checking = false;
    }
  }

  const isBusy = () => shown.turns.at(-1)?.status === 'working';
  const stop = () => running?.abort();
  const begin = () => ({
    conversation: crypto.randomUUID(),
    act: createHands({ desk: () => desk, engines, paint, perform: (what, signal) => perform(what, desk.dispatch, signal), follow: (what) => { if (!put) follow(what, desk.dispatch); } }),
  });

  /** Answers whether the question reached the agent at all. `choice` is the model and how hard it thinks. */
  async function ask(question, files, choice) {
    if (running) return false;
    const control = new AbortController();
    const { signal } = control;
    running = control;
    known ||= begin();
    const mine = known;
    const id = crypto.randomUUID();
    const change = (next) => show(({ turns }) => ({ turns: turns.map((turn) => (turn.id === id ? { ...turn, ...next(turn) } : turn)) }));
    const began = Date.now();
    const end = (next) => change((turn) => ({ took: Math.round((Date.now() - began) / 1000), ...next(turn) }));
    const fail = (reason) => { end(({ trail }) => ({ status: 'failed', reason, trail: trail.filter(({ working }) => !working) })); return true; };
    const undelivered = () => { show(({ turns }) => ({ turns: turns.filter((turn) => turn.id !== id) })); return false; };
    let begun = false;
    put = null;
    show(({ turns }) => ({ turns: [...turns, { id, question, files, trail: [], about: [], status: 'working', reason: null, began }] }));
    hand.guides = true;
    // Whoever takes hold of a picture keeps it: the assistant goes on without moving it.
    const taken = (event) => { if (event.target.closest?.('.ws-center')) hand.guides = false; };
    ['pointerdown', 'wheel'].forEach((name) => window.addEventListener(name, taken, { capture: true, passive: true }));
    try {
      const response = await post('ask', { conversation: mine.conversation, question, ...choice, ...(files.length ? { files: files.map(({ type, data }) => ({ type, data })) } : {}) }, signal);
      // Without the agent the dev server answers for it, with an error of its own.
      if (!/ndjson/.test(response.headers.get('content-type') || '')) { if (response.status === 400) show(() => ({ offer: null })); return undelivered(); }
      begun = true;
      let ended = false;
      for await (const event of linesOf(response.body)) {
        if (signal.aborted) break; // nothing is drawn any more once a person said stop
        if (event.type === 'start') { if (event.fresh && mine.begun) change(() => ({ fresh: true })); mine.begun = true; } else if (['text', 'thought'].includes(event.type)) change((turn) => ({ trail: withWords(turn.trail, event.type, event.text) }));
        else if (event.type === 'call') {
          change((turn) => ({ trail: withStep(turn.trail, event) }));
          const { about, look, sent } = await unlessStopped(mine.act(event.name, event.args, signal), signal);
          putDown();
          change((turn) => ({ trail: endStep(turn.trail, event.call, sent, look), about: [...new Set([...turn.about, ...[about ?? []].flat()])] }));
          const result = await post('result', { conversation: mine.conversation, call: event.call, ...sent }, signal);
          if (!result.ok) {
            console.warn('[Copilot] Hasil alat tidak diterima', { call: event.call, tool: event.name, status: result.status });
            return fail('failed');
          }
          if (event.name === 'show' && !sent.error) { const { layout, maximized, crosshair, view, jaw, filter, facing, selectedId } = desk.state; put = { image: desk.image?.key, look: { layout, maximized, crosshair, view, jaw, filter, facing }, id: selectedId }; }
        } else if (event.type === 'done') {
          ended = true;
          // Whatever it drew since was followed.
          if (put && hand.guides && put.image === desk.image?.key) desk.dispatch({ type: 'look', look: put.look, id: put.id });
          end(() => ({ status: 'done' }));
        }
        else if (event.type === 'error') { ended = true; fail(event.reason); }
      }
      return ended || fail(signal.aborted ? 'stopped' : 'failed');
    } catch {
      if (signal.aborted) return fail('stopped');
      return begun ? fail('failed') : undelivered();
    } finally {
      ['pointerdown', 'wheel'].forEach((name) => window.removeEventListener(name, taken, { capture: true }));
      rest();
      running = null;
    }
  }
  /** What did not arrive is there to be sent again, before anything written since. */
  async function send(question, files, choice) {
    if (shown.connection !== 'ready' || running) return;
    if (await ask(question, files, choice)) return;
    meet();
    write(({ draft, files: others }) => ({ draft: [question, draft].filter(Boolean).join('\n'), files: [...files, ...others], unsent: true }));
  }

  /** Whoever says yes: from here on it belongs to the case, or to its report, or is the scale of the picture. */
  async function accept(ids) {
    const { state, dispatch, other, study, saveScale } = desk;
    const taken = state.proposals.filter(({ id }) => ids.includes(id));
    const drawn = taken.filter(({ kind }) => !['words', 'calibrate'].includes(kind)).map(({ id }) => id);
    if (drawn.length) dispatch({ type: 'adopt', ids: drawn });
    const far = other?.state.proposals.filter(({ id }) => ids.includes(id)).map(({ id }) => id) || [];
    if (far.length) other.dispatch({ type: 'adopt', ids: far });
    const words = taken.filter(({ kind }) => kind === 'words');
    if (words.length) {
      const now = await wordsFor(study);
      // What somebody wrote since is not written over: the draft then says first that it would take its place.
      const [known, late] = [true, false].map((same) => words.filter(({ part, instead }) => (instead === now[part]) === same));
      keepTyped(study, { ...now, ...Object.fromEntries(known.map(({ part, text }) => [part, text])) });
      known.forEach(({ id }) => dispatch({ type: 'discard', id }));
      late.forEach((object) => dispatch({ type: 'propose', object: { ...object, instead: now[object.part] } }));
    }
    const scale = taken.find(({ kind }) => kind === 'calibrate');
    if (scale) {
      const next = scale.offered ? { ...scale.offered, sameSize: true } : scaleOf(state.volume, scale.points, scale.lengthMm, t.bar.reference(String(scale.lengthMm).replace('.', ',')));
      if (!next.problem && await saveScale(next)) dispatch({ type: 'discard', id: scale.id });
    }
  }

  return {
    get: () => shown,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    sit: (next) => { desk = next; },
    draftsOf: (key) => drafts.get(key) || [],
    /** Its place may already have been taken by the next picture; if not, there is nothing to work on until that comes. */
    leave: (key, proposals) => { if (proposals.length) drafts.set(key, proposals); else drafts.delete(key); engines.close(); if (desk?.image?.key === key) desk = { ...desk, away: true }; },
    meet: () => meet(),
    switchProvider: (id) => {
      if (id !== shown.provider && !shown.written.reading && shown.providers.some(p => p.id === id && p.enabled)) return meet(id);
    },
    send,
    sendWritten: (choice) => { const { draft, files, reading } = shown.written; if (shown.connection !== 'ready' || isBusy() || reading || !draft.trim()) return; write(() => ({ ...NOTHING, reading })); send(draft.trim(), files, choice); },
    write: (draft) => write(() => ({ draft, unsent: false })),
    detach: (id) => write(({ files }) => ({ files: files.filter((file) => file.id !== id) })),
    async attach(list) {
      write(({ reading }) => ({ reading: reading + 1 }));
      const read = await Promise.allSettled([...list].map(readFile));
      // Others may have been added or taken off while these were read.
      write((now) => {
        const files = [...now.files, ...read.filter(({ value }) => value).map(({ value }) => value)];
        const fits = files.reduce((sum, { size }) => sum + size, 0) <= MOST_BYTES;
        return { reading: now.reading - 1, files: fits ? files : now.files, trouble: (!fits && t.copilot.tooLarge) || (read.some(({ reason }) => reason) && t.copilot.unreadable) || null };
      });
    },
    accept,
    /** A draft on another picture of the study, and which one that is. */
    elsewhere(id) {
      const [key, list] = [...drafts].find(([, all]) => all.some((one) => one.id === id)) || [];
      const at = key === undefined || key === desk?.image?.key ? -1 : desk?.images?.findIndex((one) => one.key === key) ?? -1;
      return at < 0 ? null : { object: list.find((one) => one.id === id), list, key, number: at + 1 };
    },
    /** Brings the screen to what was seen or made, wherever that is: another picture, or another examination beside this one. */
    async see({ image = null, exam = null, ...look }, id = look.id) {
      if (image && image !== desk.image?.key) { desk.openImage(image); await until(() => desk.image.key === image && desk.ready).catch(() => {}); if (desk.image.key !== image) return; }
      if (exam && (!desk.comparison.active || desk.comparison.attached?.id !== exam)) desk.comparison.choose(exam);
      if (look.layout) desk.dispatch({ type: 'look', look, id });
      else if (id) desk.dispatch({ type: 'focus', id });
    },
    stop,
    clear: () => { stop(); known = null; drafts.clear(); show(() => ({ turns: [] })); desk?.dispatch({ type: 'discard' }); desk?.other?.dispatch({ type: 'discard' }); },
    close: () => { stop(); engines.close(); },
  };
}
