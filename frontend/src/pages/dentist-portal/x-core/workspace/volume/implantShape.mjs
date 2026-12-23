import { evaluateImplantProfileRadiusMm, evaluateSurfaceRadiusAt, resolveImplantSpec } from '../../utils/implantGeometry.mjs';

/**
 * How an implant looks on a picture that runs along it: collar, helical threads, tapered
 * tip, and the socket for the abutment. The same shape as in 3D, cut by the picture. It is
 * a general shape, not one maker's, and never larger than the full cylinder that every
 * distance is worked out on.
 */
export const GENERIC_SHAPE = 'tapered';
const FINE = 7; // pixels per millimetre from which threads are more than noise

export function implantShape({ points: [collar, apex], diameter, length }, toScreen, { perMm, shadow = false, unit = 1 }) {
  const [a, b] = [toScreen(collar), toScreen(apex)];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const long = Math.hypot(dx, dy);
  if (long < length * perMm * 0.4) return null; // seen from above: that is a circle
  const spec = resolveImplantSpec({ diameter, length, geometryType: GENERIC_SHAPE });
  const [down, aside] = [[dx / length, dy / length], [(-dy / long) * perMm, (dx / long) * perMm]];
  const offAt = (z) => (shadow ? 0 : (a[2] + (((b[2] - a[2]) * z) / length)) * unit);
  const at = (z, r) => [a[0] + (down[0] * z) + (aside[0] * r), a[1] + (down[1] * z) + (aside[1] * r)];
  // Threads only where the picture runs through the middle. Further out they would break up
  // into teeth that no radiograph shows; there the plain outline says how thick it still is.
  const middle = Math.abs(offAt(length / 2)) < diameter / 6;
  const fine = perMm >= FINE && middle;
  const reach = (z, angle) => Math.sqrt(Math.max(0, ((fine ? evaluateSurfaceRadiusAt(z, angle, spec) : evaluateImplantProfileRadiusMm(z, spec)) ** 2) - (offAt(z) ** 2)));

  const step = fine ? Math.max(0.05, 1 / perMm) : 0.3;
  const count = Math.ceil(length / step);
  const heights = Array.from({ length: count + 1 }, (_, i) => (length * i) / count).filter((z) => z === length || reach(z, 0) > 0.12);
  const sides = [0, Math.PI].map((angle) => heights.map((z) => reach(z, angle)));
  if (offAt(length) !== 0 && !sides[0].at(-1)) heights.pop(); // the tip itself is not in this picture
  if (heights.length < 2) return { body: [] };
  const body = [...heights.map((z, i) => at(z, sides[0][i])), ...heights.map((z, i) => at(z, -sides[1][i])).reverse()];

  // Each turn crosses the front from one side to the other, half a pitch lower.
  const threads = [];
  if (fine) {
    for (let z = spec.threadStartZ + (spec.threadPitch * 0.57); z + (spec.threadPitch / 2) < spec.threadEndZ - 0.2; z += spec.threadPitch) {
      const [from, to] = [z, z + (spec.threadPitch / 2)];
      threads.push([at(from, reach(from, 0) * 0.98), at(((from + to) / 2) + (spec.threadPitch * 0.18), 0), at(to, -reach(to, Math.PI) * 0.98)]);
    }
  }
  const r = spec.connectionRadius;
  const socket = middle && perMm >= 5 ? [at(0, r), at(spec.connectionDepth * 1.6, r * 0.72), at(spec.connectionDepth * 1.6, -r * 0.72), at(0, -r)] : null;
  return { body, threads, socket, rim: [at(spec.collarHeight, spec.bodyRadius), at(spec.collarHeight, -spec.bodyRadius)], width: spec.maxOuterRadius * perMm };
}
