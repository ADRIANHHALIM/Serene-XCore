/**
 * The outside of soft values at one half, as triangles (surface nets, Gibson 1998): one
 * point in every cell the edge passes through, in the middle of where it crosses, joined
 * with its neighbours. Rounder and with fewer triangles than marching cubes.
 */
export function surfaceOf({ values, size: [w, h, d] }, level = 0.5) {
  const row = w * h;
  const at = new Int32Array(values.length).fill(-1);
  const points = [];
  const corners = [0, 1, w, w + 1, row, row + 1, row + w, row + w + 1];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let z = 0; z < d - 1; z += 1) for (let y = 0; y < h - 1; y += 1) for (let x = 0, o = (y * w) + (z * row); x < w - 1; x += 1, o += 1) {
    let inside = 0;
    for (let c = 0; c < 8; c += 1) if (values[o + corners[c]] > level) inside |= 1 << c;
    if (inside === 0 || inside === 255) continue;
    let [sx, sy, sz, n] = [0, 0, 0, 0];
    for (let e = 0; e < 12; e += 1) {
      const [a, b] = edges[e];
      if (((inside >> a) & 1) === ((inside >> b) & 1)) continue;
      const [p, q] = [values[o + corners[a]], values[o + corners[b]]];
      const t = (level - p) / (q - p);
      sx += (a & 1) + (((b & 1) - (a & 1)) * t);
      sy += ((a >> 1) & 1) + ((((b >> 1) & 1) - ((a >> 1) & 1)) * t);
      sz += (a >> 2) + (((b >> 2) - (a >> 2)) * t);
      n += 1;
    }
    at[o] = points.length / 3;
    points.push(x + (sx / n), y + (sy / n), z + (sz / n));
  }
  const triangles = [];
  // Every crossed edge of the grid is shared by four cells: they make one square.
  const square = (o, next, u, v) => {
    const [p, q] = [values[o] > level, values[o + next] > level];
    if (p === q) return;
    const [a, b, c, e] = [at[o], at[o - u], at[o - u - v], at[o - v]];
    if (a < 0 || b < 0 || c < 0 || e < 0) return;
    if (p) triangles.push(a, b, c, a, c, e); else triangles.push(a, c, b, a, e, c);
  };
  for (let z = 1; z < d - 1; z += 1) for (let y = 1; y < h - 1; y += 1) for (let x = 1, o = 1 + (y * w) + (z * row); x < w - 1; x += 1, o += 1) {
    square(o, 1, w, row);
    square(o, w, row, 1);
    square(o, row, 1, w);
  }
  return { points: Float32Array.from(points), triangles: Uint32Array.from(triangles) };
}
