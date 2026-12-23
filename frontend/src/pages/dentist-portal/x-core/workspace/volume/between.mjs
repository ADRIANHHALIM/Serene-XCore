/**
 * Fills the slices between outlined ones. Shape-based interpolation (Raya and Udupa, 1990):
 * every outline becomes a map of distances to its edge, inside positive and outside
 * negative; between two slices the maps are blended, and what is above zero belongs to
 * the shape. Shapes that sit in another place are first moved over each other, so a tilted
 * root or canal stays one piece instead of fading out halfway.
 */
const FAR = 1e9;

/** Distance transform along one line (Felzenszwalb and Huttenlocher): lower envelope of parabolas. */
function lineDistance(f, n, step, out, at, edges) {
  let k = 0;
  at[0] = 0;
  edges[0] = -Infinity;
  edges[1] = Infinity;
  const weight = step * step;
  for (let q = 1; q < n; q += 1) {
    let s;
    do {
      const p = at[k];
      s = ((f[q] + (weight * q * q)) - (f[p] + (weight * p * p))) / (2 * weight * (q - p));
      k -= 1;
    } while (s <= edges[k + 1]);
    k += 2;
    at[k] = q;
    edges[k] = s;
    edges[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q += 1) {
    while (edges[k + 1] < q) k += 1;
    out[q] = (weight * (q - at[k]) * (q - at[k])) + f[at[k]];
  }
}

/** Millimetres from each pixel to the nearest one where `mask` is `value`. */
function distanceTo(mask, value, width, height, [su, sv]) {
  const field = new Float64Array(width * height);
  for (let i = 0; i < field.length; i += 1) field[i] = mask[i] === value ? 0 : FAR;
  const longest = Math.max(width, height);
  const [line, out, at, edges] = [new Float64Array(longest), new Float64Array(longest), new Int32Array(longest), new Float64Array(longest + 1)];
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) line[y] = field[x + (y * width)];
    lineDistance(line, height, sv, out, at, edges);
    for (let y = 0; y < height; y += 1) field[x + (y * width)] = out[y];
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) line[x] = field[x + (y * width)];
    lineDistance(line, width, su, out, at, edges);
    for (let x = 0; x < width; x += 1) field[x + (y * width)] = Math.sqrt(out[x]);
  }
  return field;
}

/** Positive inside, negative outside, zero on the edge between two pixels. */
export function signedDistance(mask, width, height, spacing = [1, 1]) {
  const [inside, outside] = [distanceTo(mask, 0, width, height, spacing), distanceTo(mask, 1, width, height, spacing)];
  const half = Math.min(...spacing) / 2;
  return inside.map((value, i) => (mask[i] ? value - half : half - outside[i]));
}

const middleOf = (mask, width) => {
  let [x, y, n] = [0, 0, 0];
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) { x += i % width; y += Math.floor(i / width); n += 1; }
  return n ? [x / n, y / n] : null;
};

const sampler = (field, width, height) => (x, y) => {
  const [cx, cy] = [Math.max(0, Math.min(width - 1.001, x)), Math.max(0, Math.min(height - 1.001, y))];
  const [i, j] = [Math.floor(cx), Math.floor(cy)];
  const [fx, fy, o] = [cx - i, cy - j, i + (j * width)];
  const edge = Math.hypot(x - cx, y - cy); // beyond the picture it only gets further away
  return (((field[o] * (1 - fx)) + (field[o + 1] * fx)) * (1 - fy)) + (((field[o + width] * (1 - fx)) + (field[o + width + 1] * fx)) * fy) - edge;
};

/** Masks of the `steps - 1` slices between two outlined ones, in order. */
export function between(one, other, steps, { width, height, spacing = [1, 1] }) {
  const [from, to] = [middleOf(one, width), middleOf(other, width)];
  if (!from || !to) return [];
  const [a, b] = [one, other].map((mask) => sampler(signedDistance(mask, width, height, spacing), width, height));
  return Array.from({ length: steps - 1 }, (_, i) => {
    const t = (i + 1) / steps;
    const at = [0, 1].map((axis) => from[axis] + ((to[axis] - from[axis]) * t));
    const out = new Uint8Array(width * height);
    for (let y = 0, o = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1, o += 1) {
        const [dx, dy] = [x - at[0], y - at[1]];
        out[o] = ((1 - t) * a(from[0] + dx, from[1] + dy)) + (t * b(to[0] + dx, to[1] + dy)) > 0 ? 1 : 0;
      }
    }
    return out;
  });
}
