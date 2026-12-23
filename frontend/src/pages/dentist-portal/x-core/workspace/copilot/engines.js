import { openFinder } from '../useJoints';
import { openSegmenter } from '../useSegmenter';
import { solids } from '../state/measurements.mjs';
import { towards } from '../volume/planes.mjs';
import { openScene } from '../volume/scene.js';

const SIDE = 900;
const VOXELS = 12e6; // coarser than on the screen: it is a second copy of the scan

/** The solid scan for whoever looks at it without a screen. */
function openSolid(volume) {
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'fixed', left: '-9999px', top: 0, width: `${SIDE}px`, height: `${SIDE}px` });
  document.body.append(host);
  try {
    const scene = openScene(host, volume, VOXELS);
    return {
      take(state, { sides, at, zoom, seeThrough = solids(state).length > 0 }) { scene.show(state, seeThrough); scene.look(towards(sides), { at, zoom }); return scene.picture(SIDE, 0.9); },
      close() { scene.close(); host.remove(); },
    };
  } catch (error) { host.remove(); throw error; }
}

/**
 * What takes a while to get ready, opened when it is first needed and kept for as long as it is
 * about the same picture: what finds an edge, what finds a joint, and what shows the scan solid.
 */
export function openEngines() {
  const makers = { segmenter: openSegmenter, finder: openFinder, solid: openSolid };
  let data = null;
  let open = {};
  const close = () => { Object.values(open).forEach((one) => one.close()); open = {}; };
  const get = (name) => (volume) => { if (data !== volume.data) { close(); data = volume.data; } open[name] ??= makers[name](volume); return open[name]; };
  return { segmenter: get('segmenter'), finder: get('finder'), solid: get('solid'), close };
}
