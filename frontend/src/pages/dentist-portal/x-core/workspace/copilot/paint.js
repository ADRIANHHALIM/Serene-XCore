import { endsOf, jointPane } from '../state/joints.mjs';
import { activeArch, archObject } from '../state/plan.mjs';
import { fromFlat, toFlat } from '../volume/arch.mjs';
import { edgesOn } from '../volume/mask.mjs';
import { TILTED_MM } from '../volume/planes.mjs';
import { applyLut, buildWindowLut } from '../volume/windowing.mjs';

const HUMAN = '#f7d338';
const PROPOSED = '#8fb1ff';
const FOUND = '#c9ced6'; // worked out by the workspace, and nobody has said anything about it yet
const UNSEEN = ['keyview', 'words'];

/** The picture as the assistant gets it, a base64 JPEG, with what is drawn there under its ref. */
export function paint(taken, state, refOf) {
  const { image, pixel, width, height, scale, middle, window, toPixel, near, curved, planeId } = taken;
  const { volume, objects, proposals, hiddenIds } = state;
  const grey = document.createElement('canvas');
  [grey.width, grey.height] = [image.width, image.height];
  const pixels = new ImageData(image.width, image.height);
  applyLut(image.data, buildWindowLut(volume, window), new Uint32Array(pixels.data.buffer));
  grey.getContext('2d').putImageData(pixels, 0, 0);
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width, height];
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  const [w, h] = [image.width * pixel[0] * scale, image.height * pixel[1] * scale];
  context.drawImage(grey, (width / 2) - (middle[0] * scale) - (w / 2), (height / 2) - (middle[1] * scale) - (h / 2), w, h);

  Object.assign(context, { lineWidth: 2, font: '16px sans-serif' });
  /** Lines in pixels, and the name of what they are beside the first of them. */
  const lines = ({ id }, runs, closed = false) => {
    context.beginPath();
    runs.forEach((run) => { run.forEach(([x, y], i) => (i ? context.lineTo(x, y) : context.moveTo(x, y))); if (closed) context.closePath(); });
    context.stroke();
    if (runs.length) context.fillText(refOf(id), runs[0][0][0] + 6, runs[0][0][1] - 6);
  };
  const isOn = (points, reach) => points.every(([, , off]) => Math.abs(off) <= reach);

  const SHAPES = {
    segment(object) {
      const loops = edgesOn(object.mask, volume, taken.surface, { arch: taken.arch ?? null, slabMm: state.pano.thicknessMm, toWorld: (point) => fromFlat(volume, point) });
      lines(object, loops.map((loop) => loop.map(([x, y]) => [((x - middle[0]) * scale) + (width / 2), ((y - middle[1]) * scale) + (height / 2)])), true);
    },
    arch(object) {
      if (planeId !== 'axial') return;
      const { xs, ys } = activeArch({ volume, objects: [object] });
      const z = toFlat(volume, taken.place)[2];
      lines(object, [Array.from(xs, (x, i) => toPixel(fromFlat(volume, [x, ys[i], z])))]);
    },
    joint(object) {
      const poles = object.points.slice(0, 2).map(toPixel);
      const view = jointPane(planeId);
      if (view?.cut === 'across') lines(object, object.spaces.map((space) => endsOf(object, space).map(toPixel)).filter((ends) => isOn(ends, near)));
      else if ((view || planeId === 'axial') && isOn(poles, view ? near : 2)) lines(object, [poles]);
    },
    ellipse(object) {
      const points = object.points.map(toPixel);
      if (curved || !isOn(points, near)) return;
      const [left, right, top, bottom] = points;
      const reach = ([a, b], [c, d]) => Math.hypot(c - a, d - b) / 2;
      context.beginPath();
      context.ellipse((left[0] + right[0]) / 2, (left[1] + right[1]) / 2, reach(left, right), reach(top, bottom), Math.atan2(right[1] - left[1], right[0] - left[0]), 0, 2 * Math.PI);
      context.stroke();
      context.fillText(refOf(object.id), left[0] + 6, left[1] - 6);
    },
  };
  const line = (object) => {
    const { kind } = object;
    const solid = kind === 'implant' || kind === 'nerve';
    const points = object.points.map(toPixel);
    if (curved ? !solid : !points[solid ? 'some' : 'every'](([, , off]) => Math.abs(off) <= (solid ? object.diameter / 2 : Math.max(near, object.planeId === 'oblique' ? TILTED_MM : 0)))) return;
    if (points.length === 1) { context.beginPath(); context.arc(points[0][0], points[0][1], 4, 0, 2 * Math.PI); context.stroke(); }
    lines(object, kind === 'axes' ? [points.slice(0, 2), points.slice(2)] : [points], kind === 'region');
  };
  const draw = (colour) => (object) => {
    if (UNSEEN.includes(object.kind) || object.removes || object.offered) return;
    Object.assign(context, { strokeStyle: colour, fillStyle: colour });
    (SHAPES[object.kind] || line)(object);
  };
  if (state.proposal && !archObject(state)) draw(FOUND)({ id: 'arch', kind: 'arch', points: state.proposal });
  objects.filter(({ id }) => !hiddenIds.includes(id)).forEach(draw(HUMAN));
  proposals.forEach(draw(PROPOSED));
  return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
}
