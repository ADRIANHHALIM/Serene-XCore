import { useCallback, useEffect, useRef, useState } from 'react';
import { axesBetween, copyLayer, inverse, outsideValue, startCopy, through } from './volume/align.mjs';
import { firstGuess, isFit } from './volume/through.mjs';

const COPY_MM = 1;
const NOTHING = Object.freeze({ id: null, fit: null, like: null, left: [], by: null, busy: false, failed: false });
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const pause = () => new Promise((done) => { setTimeout(done, 0); });

/** Small enough to compare in a moment. Made layer by layer, so the screen keeps answering. */
async function smallCopy(volume) {
  const copy = startCopy(volume, COPY_MM);
  const outside = outsideValue(volume);
  for (let layer = 0; layer < copy.size[2]; layer += 1) {
    copyLayer(copy, volume, outside, layer);
    if (layer % 6 === 5) await pause(); // eslint-disable-line no-await-in-loop
  }
  return copy;
}

function openAligner(here, there) {
  const worker = new Worker(new URL('./volume/aligner.worker.mjs', import.meta.url), { type: 'module' });
  const waiting = new Map();
  let last = 0;
  const failAll = (error) => { waiting.forEach(({ reject }) => reject(error)); waiting.clear(); };
  worker.onmessage = ({ data: { id, result, error } }) => { const { resolve, reject } = waiting.get(id) || {}; waiting.delete(id); if (error) reject?.(new Error(error)); else resolve?.(result); };
  worker.onerror = (event) => failAll(new Error(event.message || 'Worker berhenti'));
  const ask = (type, payload) => new Promise((resolve, reject) => { last += 1; waiting.set(last, { resolve, reject }); worker.postMessage({ id: last, type, payload }); });
  const ready = (async () => ask('start', { first: await smallCopy(here), second: await smallCopy(there) }))();
  ready.catch(() => {});
  return { ask: async (type, payload) => { await ready; return ask(type, payload); }, close: () => { failAll(new Error('Ditutup')); worker.terminate(); } };
}

const middleOf = ({ origin, spacing, dimensions }) => origin.map((mm, axis) => mm + (((dimensions[axis] - 1) / 2) * spacing[axis]));
/** Middle on middle, both the right way round: where to begin when nothing better is known. */
function middleOnMiddle(here, there) {
  if (here.flat) return firstGuess(here, there);
  const turn = axesBetween(here, there);
  const at = through({ turn, shift: [0, 0, 0] }, middleOf(here));
  return { turn, shift: middleOf(there).map((mm, axis) => mm - at[axis]) };
}

/**
 * Where every spot of this examination lies in the other one. Scans are laid on each other
 * by themselves, radiographs by spots a person points at. What was found is remembered for
 * the pair, so it opens the same way the next time.
 *
 * `id` names the pair. `left` says how far places still are from each other.
 */
export default function useAlignment({ here, there, id }) {
  const [state, setState] = useState(NOTHING);
  const alignerRef = useRef(null);
  const turnRef = useRef(0); // only the newest question counts
  const key = `xcore.workspace.fit.${id}`;
  const flat = Boolean(here.flat);

  const set = useCallback((patch) => setState((now) => {
    const next = { ...now, ...patch, id };
    if (next.fit && next.by && !next.busy) { try { localStorage.setItem(key, JSON.stringify({ fit: next.fit, like: next.like, left: next.left, by: next.by })); } catch { /* only convenience is lost */ } }
    return next;
  }), [id, key]);

  const ask = useCallback(async (type, payload, done) => {
    turnRef.current += 1;
    const turn = turnRef.current;
    set({ busy: true, failed: false });
    try {
      alignerRef.current ??= openAligner(here, there);
      const found = await alignerRef.current.ask(type, payload);
      if (turn === turnRef.current) done(found);
    } catch (error) {
      if (turn !== turnRef.current) return;
      console.warn('[Banding] Penyejajaran gagal:', error);
      setState((now) => ({ ...now, id, busy: false, failed: true, fit: now.fit ?? middleOnMiddle(here, there), by: now.by ?? 'hand' }));
    }
  }, [here, id, set, there]);

  const whole = useCallback(() => {
    if (flat) { set({ fit: middleOnMiddle(here, there), by: null, left: [], like: null }); return; }
    ask('whole', { axes: axesBetween(here, there) }, (found) => set(found ? { ...found, by: 'whole', busy: false } : { fit: middleOnMiddle(here, there), by: 'hand', like: 0, left: [], busy: false }));
  }, [ask, flat, here, set, there]);
  const near = useCallback((fit, at) => ask('near', { fit, at }, (found) => set(found ? { ...found, by: 'near', busy: false } : { busy: false, failed: true })), [ask, set]);
  /** Laid by hand, or by spots that a person says are the same. */
  const lay = useCallback((fit, by = 'hand') => { turnRef.current += 1; set({ fit, by, busy: false, failed: false, ...(flat ? {} : { left: [], like: null }) }); }, [flat, set]);
  const settle = useCallback((fit) => { if (!flat) ask('left', { fit }, (left) => set({ left, busy: false })); }, [ask, flat, set]);

  const [hereData, thereData] = [here.data, there?.data];
  useEffect(() => {
    turnRef.current += 1;
    setState(NOTHING);
    if (!thereData) return undefined;
    const known = read(key);
    if (isFit(known?.fit)) setState({ ...NOTHING, id, fit: known.fit, like: Number.isFinite(known.like) ? known.like : null, left: Array.isArray(known.left) ? known.left : [], by: known.by || 'hand' });
    else whole();
    return () => { turnRef.current += 1; alignerRef.current?.close(); alignerRef.current = null; };
    // The scale of a picture may change while it is compared; the pictures themselves do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hereData, key, thereData]);

  const current = state.id === id ? state : NOTHING;
  return { ...current, back: current.fit ? inverseOf(current.fit) : null, whole, near, lay, settle };
}

const inverses = new WeakMap();
/** The same object for the same fit, so pictures are not made again for nothing. */
function inverseOf(fit) {
  if (!inverses.has(fit)) inverses.set(fit, inverse(fit));
  return inverses.get(fit);
}
