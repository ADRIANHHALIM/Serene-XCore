import { useEffect, useRef } from 'react';
import { toFlat } from './volume/arch.mjs';
import { extractFrame } from './volume/frames.mjs';
import { besideFrames, blockAround, inScan, isJoint, jointFrames, overview } from './volume/joint.mjs';
import { halfOf, pointsOf } from './state/joints.mjs';
import { newId } from './ids.mjs';
import { t } from './strings.id.mjs';

const pause = () => new Promise((done) => { setTimeout(done, 0); });

/** The worker that recognises condyles, with its questions and answers. */
export function openFinder(volume) {
  const worker = new Worker(new URL('./volume/joint.worker.mjs', import.meta.url), { type: 'module' });
  const waiting = new Map();
  let last = 0;
  let closed = false;
  const failAll = (error) => { waiting.forEach(({ reject }) => reject(error)); waiting.clear(); };
  worker.onmessage = ({ data: { id, result, error } }) => { const { resolve, reject } = waiting.get(id) || {}; waiting.delete(id); if (error) reject?.(new Error(error)); else resolve?.(result); };
  worker.onerror = (event) => failAll(new Error(event.message || 'Worker berhenti'));
  const ask = (type, payload, ...data) => new Promise((resolve, reject) => {
    if (closed) { reject(new Error('Ditutup')); return; }
    last += 1;
    waiting.set(last, { resolve, reject });
    worker.postMessage({ id: last, type, payload }, data.map(({ buffer }) => buffer));
  });

  /** The joint around a point. With `poles` those stay as they are and only the spaces are read. */
  const around = async (at, poles = null) => {
    const block = blockAround(volume, at);
    const head = await ask('head', block, block.data);
    const ends = poles || head?.poles;
    if (!ends) return null;
    const frame = jointFrames(ends).across;
    const pictures = head && besideFrames(frame).map((one) => extractFrame(volume, inScan(volume, one), { thicknessMm: 0.8 }));
    const found = head && await ask('spaces', { frame, pictures }, ...pictures.map(({ data }) => data));
    return { ...pointsOf(volume, ends, frame, found), head, found };
  };
  return {
    at: (point) => around(toFlat(volume, point)),
    spaces: ([one, other]) => { const poles = [toFlat(volume, one), toFlat(volume, other)]; return around(poles[0].map((value, axis) => (value + poles[1][axis]) / 2), poles); },
    /** Both joints without being shown where. Only what surely is a condyle in its socket. */
    async both() {
      const whole = await overview(volume, pause);
      const likely = await ask('search', whole, whole.data);
      const joints = [];
      for (const side of ['right', 'left']) for (const { at } of likely[side].slice(0, 8)) {
        const joint = await around(at); // eslint-disable-line no-await-in-loop
        if (joint?.head && isJoint(joint.head, joint.found, side)) { joints.push(joint); break; }
      }
      return joints;
    },
    close: () => { closed = true; failAll(new Error('Ditutup')); worker.terminate(); },
  };
}

/** Answers what the state asks for in `seeking`, and reads the spaces again when an axis was moved. */
export default function useJoints({ volume, state, dispatch, setMessage }) {
  const ref = useRef(null);
  const { seeking, objects, dragging } = state;
  useEffect(() => () => { ref.current?.close(); ref.current = null; }, [volume.data]);
  const finder = () => { ref.current ??= openFinder(volume); return ref.current; };

  useEffect(() => {
    if (!seeking) return undefined;
    let current = true;
    const { id, point } = seeking;
    const { joint: copy } = t;
    setMessage(null);
    (async () => {
      const joints = point ? [await finder().at(point)].filter(Boolean) : await finder().both();
      if (!current) return;
      // Ids sort by time, and that is the order in which both are listed when opened again.
      dispatch({ type: 'jointsFound', id, joints: joints.map(({ points, spaces }, i) => ({ id: newId(Date.now() + i), points, spaces })) });
      if (!joints.length) setMessage(point ? copy.nothingHere : copy.nothing);
      else if (!point && joints.length === 1) setMessage(copy.onlyOne(halfOf(volume, joints[0].points[0])));
    })().catch((error) => {
      if (!current) return;
      console.error('[Sendi rahang]', error);
      dispatch({ type: 'jointsFound', id, joints: [], failed: true });
      setMessage(copy.failed);
    });
    return () => { current = false; };
  }, [dispatch, seeking, setMessage, volume]); // eslint-disable-line react-hooks/exhaustive-deps

  const moved = dragging ? null : objects.find((o) => o.kind === 'joint' && o.pending) || null;
  useEffect(() => {
    if (!moved) return undefined;
    let current = true;
    finder().spaces(moved.points).catch((error) => { console.error('[Sendi rahang]', error); return null; }).then((joint) => {
      if (current) dispatch({ type: 'jointSpaces', of: moved, points: joint?.points ?? moved.points, spaces: joint?.spaces ?? [] });
    });
    return () => { current = false; };
  }, [dispatch, moved]); // eslint-disable-line react-hooks/exhaustive-deps
}
