import { pack } from './mask.mjs';
import { createSegmenter } from './segmenter.mjs';

let segmenter = null;
const work = {
  start: ({ spacing, dimensions }) => { segmenter = createSegmenter(spacing, dimensions); },
  slab: (slab) => segmenter.slab(slab),
  search: (question) => segmenter.search(question),
  box: (question) => segmenter.box(question),
  shape: (block) => pack(segmenter.shape(block)),
};

self.onmessage = ({ data: { id, type, payload } }) => {
  try {
    self.postMessage({ id, result: work[type](payload) ?? null });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
