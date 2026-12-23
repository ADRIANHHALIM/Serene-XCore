import { useEffect, useRef } from 'react';
import { storedPercentiles, worldToIndex } from './volume/sourceVolume.mjs';
import { cut } from './volume/grow.mjs';
import { NEAR_MM } from './volume/segmenter.mjs';
import { t } from './strings.id.mjs';

const pause = () => new Promise((done) => { setTimeout(done, 0); });

/** The worker with its questions and answers, and the parts of the scan it asks for. */
export function openSegmenter(volume) {
  const { data, dimensions, spacing } = volume;
  const [low, high] = storedPercentiles(volume, [0.005, 0.9925]);
  const contrast = high - low;
  const worker = new Worker(new URL('./volume/segmenter.worker.mjs', import.meta.url), { type: 'module' });
  const waiting = new Map();
  let last = 0;
  let closed = false;
  const failAll = (error) => { waiting.forEach(({ reject }) => reject(error)); waiting.clear(); };
  worker.onmessage = ({ data: { id, result, error } }) => { const { resolve, reject } = waiting.get(id) || {}; waiting.delete(id); if (error) reject?.(new Error(error)); else resolve?.(result); };
  worker.onerror = (event) => failAll(new Error(event.message || 'Worker berhenti'));
  const ask = (type, payload) => new Promise((resolve, reject) => {
    if (closed) { reject(new Error('Ditutup')); return; }
    last += 1;
    waiting.set(last, { resolve, reject });
    worker.postMessage({ id: last, type, payload }, payload.data ? [payload.data.buffer] : payload.near ? [payload.near.data.buffer] : []); // eslint-disable-line no-nested-ternary
  });
  const block = (origin, size) => ({ data: cut({ data, size: dimensions }, origin, size), origin, size });

  // The coarse copy is made slab by slab, so the screen never stands still for it.
  const ready = (async () => {
    await ask('start', { spacing, dimensions });
    const plane = dimensions[0] * dimensions[1];
    const by = Math.max(1, Math.round(0.5 / spacing[2]));
    for (let z = 0; z + by <= dimensions[2]; z += by * 8) {
      const depth = Math.min(by * 8, Math.floor((dimensions[2] - z) / by) * by);
      // eslint-disable-next-line no-await-in-loop
      await ask('slab', { data: data.slice(z * plane, (z + depth) * plane), z, depth });
      await pause(); // eslint-disable-line no-await-in-loop
    }
  })();
  ready.catch(() => {});

  const shape = async (level) => {
    const box = await ask('box', { level });
    return box && ask('shape', block(box.origin, box.size));
  };
  return {
    /** `point` is in the patient; the answer is what lies there up to its edge. */
    async find(point) {
      const seed = worldToIndex(volume, point).map((value, axis) => Math.max(0, Math.min(dimensions[axis] - 1, Math.round(value))));
      await ready;
      const reach = spacing.map((mm) => Math.round(NEAR_MM / mm));
      const from = seed.map((value, axis) => Math.max(0, value - reach[axis]));
      const size = seed.map((value, axis) => Math.min(dimensions[axis] - 1, value + reach[axis]) - from[axis] + 1);
      const found = await ask('search', { seed, contrast, near: block(from, size) });
      return { ...found, mask: await shape(found.level) };
    },
    shape,
    close: () => { closed = true; failAll(new Error('Ditutup')); worker.terminate(); },
  };
}

/**
 * Answers what the state asks for in `seeding`: what a click means, or how the last one
 * looks at another tolerance. Only the newest question counts.
 */
export default function useSegmenter({ volume, state, dispatch, setMessage }) {
  const ref = useRef(null);
  const chain = useRef(Promise.resolve());
  const { seeding, tool } = state;
  const inUse = !volume.flat && tool === 'segment';
  useEffect(() => () => { ref.current?.close(); ref.current = null; }, [volume.data]);
  // Got ready as soon as the tool is taken up, so the first click does not have to wait.
  useEffect(() => {
    if (!inUse || ref.current) return;
    ref.current = openSegmenter(volume);
  }, [inUse, volume]);

  useEffect(() => {
    if (!seeding || !ref.current) return undefined;
    let current = true;
    const { id, point, level } = seeding;
    if (point) setMessage(null);
    // One at a time, and only the newest is still worth asking when it is its turn.
    chain.current = chain.current.then(async () => {
      if (!current || !ref.current) return;
      if (point) {
        const { mask, ...found } = await ref.current.find(point);
        if (!current) return;
        dispatch({ type: 'segmentFound', id, mask, tolerance: found });
        setMessage(!mask && t.segment.nothing || (!found.sure && t.segment.unsure) || null);
      } else {
        const mask = await ref.current.shape(level);
        if (current) dispatch({ type: 'segmentShape', id, mask, level });
      }
    }).catch((error) => {
      if (!current) return;
      console.error('[Segmentasi]', error);
      dispatch({ type: 'segmentFound', id, mask: null });
      setMessage(t.segment.failed);
    });
    return () => { current = false; };
  }, [dispatch, seeding, setMessage, volume]);
}
