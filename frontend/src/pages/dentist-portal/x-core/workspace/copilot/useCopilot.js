import { useCallback, useEffect, useRef, useState } from 'react';
import { openSegmenter } from '../useSegmenter';
import { follow, hand, perform, putDown, rest } from './hand.mjs';
import { createHands } from './hands.mjs';
import { linesOf } from './lines.mjs';
import { paint } from './paint.js';
import { endStep, withStep, withWords } from './trail.mjs';
import useQuestion from './useQuestion';

/**
 * A draft for the computer of its developer: it is there only under the dev server, and
 * only when that was started with the address of a running `xcore-agent`. A build for
 * others never has it, whatever its settings, because the sign-in behind it is personal.
 */
export const COPILOT_READY = Boolean(import.meta.env.DEV && import.meta.env.VITE_COPILOT_PROXY);

const post = (path, body, signal) => fetch(`/copilot/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
/** Some work cannot be broken off; whoever said stop does not wait for it. */
const unlessStopped = (work, signal) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }); work.then(resolve, reject); });

/**
 * The conversation about the open case. Kept here only: closing the case ends it. The
 * assistant asks for things to be done and this does them, in the workspace as it is now.
 */
export default function useCopilot(state, dispatch) {
  const [offer, setOffer] = useState(null); // { models: [{ id, name, about, efforts }], model, effort }, once the agent has told
  const [turns, setTurns] = useState([]); // { id, question, files, trail, about, status, reason, fresh, began, took }
  const latest = useRef(state);
  latest.current = state;
  const talk = useRef(null); // { conversation, act, begun }
  const running = useRef(null);
  const segmenter = useRef(null);
  const busy = turns.at(-1)?.status === 'working';

  useEffect(() => {
    if (!COPILOT_READY || !state.copilot || offer) return undefined;
    const control = new AbortController();
    // Without an answer there is nothing to choose, and questions go to what the agent starts with.
    fetch('/copilot/models', { signal: control.signal }).then((response) => (response.ok ? response.json() : null)).then((told) => { if (told?.models?.length) setOffer(told); }).catch(() => {});
    return () => control.abort();
  }, [offer, state.copilot]);
  const model = offer && (offer.models.find(({ id }) => id === state.copilotModel) || offer.models.find(({ id }) => id === offer.model) || offer.models[0]);
  const effort = model && [state.copilotEffort, offer.effort, model.efforts.at(-1)].find((one) => model.efforts.includes(one));
  const choice = useRef({});
  choice.current = model ? { model: model.id, effort } : {};

  const stop = useCallback(() => running.current?.abort(), []);
  useEffect(() => stop, [stop]);
  useEffect(() => () => { segmenter.current?.close(); segmenter.current = null; }, [state.volume.data]);

  /** Answers whether the question reached the agent at all. */
  const ask = useCallback(async (question, files) => {
    if (running.current) return false;
    const control = new AbortController();
    const { signal } = control;
    running.current = control;
    talk.current ||= { conversation: crypto.randomUUID(), act: createHands({ stateOf: () => latest.current, dispatch, paint, grow: (point) => { segmenter.current ??= openSegmenter(latest.current.volume); return segmenter.current.find(point); }, perform: (what, signal) => perform(what, dispatch, signal), follow: (what) => { follow(what, dispatch); } }) };
    const mine = talk.current;
    const { conversation, act } = mine;
    const id = crypto.randomUUID();
    const change = (next) => setTurns((all) => all.map((turn) => (turn.id === id ? { ...turn, ...next(turn) } : turn)));
    const began = Date.now();
    const end = (next) => change((turn) => ({ took: Math.round((Date.now() - began) / 1000), ...next(turn) }));
    const fail = (reason) => { end(({ trail }) => ({ status: 'failed', reason, trail: trail.filter(({ working }) => !working) })); return true; };
    const undelivered = () => { setTurns((all) => all.filter((turn) => turn.id !== id)); return false; };
    let begun = false;
    setTurns((all) => [...all, { id, question, files, trail: [], about: [], status: 'working', reason: null, began }]);
    hand.volume = latest.current.volume;
    hand.guides = true;
    // Whoever takes hold of a picture keeps it: the assistant goes on without moving it.
    const taken = (event) => { if (event.target.closest?.('.ws-center')) hand.guides = false; };
    ['pointerdown', 'wheel'].forEach((name) => window.addEventListener(name, taken, { capture: true, passive: true }));
    try {
      const response = await post('ask', { conversation, question, ...choice.current, ...(files.length ? { files: files.map(({ type, data }) => ({ type, data })) } : {}) }, signal);
      // Without the agent the dev server answers for it, with an error of its own.
      if (!/ndjson/.test(response.headers.get('content-type') || '')) { if (response.status === 400) setOffer(null); return undelivered(); }
      begun = true;
      let ended = false;
      for await (const event of linesOf(response.body)) {
        if (signal.aborted) break; // nothing is drawn any more once a person said stop
        if (event.type === 'start') { if (event.fresh && mine.begun) change(() => ({ fresh: true })); mine.begun = true; } else if (['text', 'thought'].includes(event.type)) change((turn) => ({ trail: withWords(turn.trail, event.type, event.text) }));
        else if (event.type === 'call') {
          change((turn) => ({ trail: withStep(turn.trail, event) }));
          const { about, look, sent } = await unlessStopped(act(event.name, event.args, signal), signal);
          putDown();
          change((turn) => ({ trail: endStep(turn.trail, event.call, sent, look) }));
          if (about) change((turn) => (turn.about.includes(about) ? {} : { about: [...turn.about, about] }));
          await post('result', { conversation, call: event.call, ...sent }, signal);
        } else if (event.type === 'done') { ended = true; end(() => ({ status: 'done' })); }
        else if (event.type === 'error') { ended = true; fail(event.reason); }
      }
      return ended || fail(signal.aborted ? 'stopped' : 'failed');
    } catch {
      if (signal.aborted) return fail('stopped');
      return begun ? fail('failed') : undelivered();
    } finally {
      ['pointerdown', 'wheel'].forEach((name) => window.removeEventListener(name, taken, { capture: true }));
      rest();
      running.current = null;
    }
  }, [dispatch]);

  const { mine: written, sent, giveBack, ...writing } = useQuestion();
  const send = useCallback(async (question, files = []) => { if (!await ask(question, files)) giveBack(question, files); }, [ask, giveBack]);
  const sendWritten = () => { if (busy || written.reading || !written.draft.trim()) return; sent(); send(written.draft.trim(), written.files); };

  const clear = useCallback(() => { stop(); talk.current = null; setTurns([]); dispatch({ type: 'discard' }); }, [dispatch, stop]);
  return { turns, busy, send, sendWritten, written, ...writing, stop, clear, models: offer?.models || [], model, effort };
}
