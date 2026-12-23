import { activeArch } from '../state/plan.mjs';
import { fromFlat } from '../volume/arch.mjs';
import { edgesOn } from '../volume/mask.mjs';
import { TILTED_MM } from '../volume/planes.mjs';
import { applyLut, buildWindowLut } from '../volume/windowing.mjs';

const HUMAN = '#f7d338';
const PROPOSED = '#8fb1ff';

/** The picture as the assistant gets it, a base64 JPEG, with what is drawn there under its ref. */
export function paint(taken, state, refOf) {
  const { image, pixel, width, height, scale, middle, window, toPixel, near, curved } = taken;
  const { volume, objects, proposals } = state;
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
  const draw = (colour) => (object) => {
    const { kind } = object;
    if (['arch', 'keyview', 'joint'].includes(kind)) return;
    if (kind === 'segment') {
      const loops = edgesOn(object.mask, volume, taken.surface, { arch: curved ? activeArch(state) : null, slabMm: state.pano.thicknessMm, toWorld: (point) => fromFlat(volume, point) })
        .map((loop) => loop.map(([x, y]) => [((x - middle[0]) * scale) + (width / 2), ((y - middle[1]) * scale) + (height / 2)]));
      if (!loops.length) return;
      Object.assign(context, { strokeStyle: colour, fillStyle: colour });
      context.beginPath();
      loops.forEach((loop) => { loop.forEach(([x, y], i) => (i ? context.lineTo(x, y) : context.moveTo(x, y))); context.closePath(); });
      context.stroke();
      context.fillText(refOf(object.id), loops[0][0][0] + 6, loops[0][0][1] - 6);
      return;
    }
    const solid = kind === 'implant' || kind === 'nerve';
    const points = object.points.map(toPixel);
    if (curved ? !solid : !points[solid ? 'some' : 'every'](([, , off]) => Math.abs(off) <= (solid ? object.diameter / 2 : Math.max(near, object.planeId === 'oblique' ? TILTED_MM : 0)))) return;
    Object.assign(context, { strokeStyle: colour, fillStyle: colour });
    context.beginPath();
    if (kind === 'ellipse') {
      const [left, right, top, bottom] = points;
      const reach = ([a, b], [c, d]) => Math.hypot(c - a, d - b) / 2;
      context.ellipse((left[0] + right[0]) / 2, (left[1] + right[1]) / 2, reach(left, right), reach(top, bottom), Math.atan2(right[1] - left[1], right[0] - left[0]), 0, 2 * Math.PI);
    } else points.forEach(([x, y], i) => (kind === 'axes' && i === 2 ? context.moveTo(x, y) : context.lineTo(x, y)));
    if (kind === 'region') context.closePath();
    context.stroke();
    context.fillText(refOf(object.id), points[0][0] + 6, points[0][1] - 6);
  };
  objects.forEach(draw(HUMAN));
  proposals.forEach(draw(PROPOSED));
  return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
}
