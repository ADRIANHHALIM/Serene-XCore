import { findHead, likelyHeads, steadySpaces } from './joint.mjs';

let last = null; // the block that was asked about last, and the head in it
const work = {
  search: (whole) => likelyHeads(whole),
  head: (block) => {
    const head = findHead(block);
    last = head && { block, head };
    return head && { poles: head.poles, wide: head.wide, mm3: head.mm3 };
  },
  spaces: ({ frame, pictures }) => last && steadySpaces(last.block, last.head, frame, pictures),
};

self.onmessage = ({ data: { id, type, payload } }) => {
  try {
    self.postMessage({ id, result: work[type](payload) ?? null });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
};
