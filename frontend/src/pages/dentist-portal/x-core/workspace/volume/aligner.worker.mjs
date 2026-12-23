import { alignBest, alignNear, leftOver } from './align.mjs';

let pair = null;
const work = {
  start: (copies) => { pair = copies; },
  whole: ({ axes }) => alignBest(pair.first, pair.second, axes),
  near: ({ fit, at }) => {
    const found = alignNear(pair.first, pair.second, fit, at);
    return found && { ...found, left: leftOver(pair.first, pair.second, found.fit) };
  },
  left: ({ fit }) => leftOver(pair.first, pair.second, fit),
};

self.onmessage = ({ data: { id, type, payload } }) => {
  try {
    self.postMessage({ id, result: work[type](payload) ?? null });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
