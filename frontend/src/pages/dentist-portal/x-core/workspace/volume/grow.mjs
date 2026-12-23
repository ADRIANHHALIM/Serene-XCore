/**
 * One click to a region. From the clicked voxel a flood spreads in the order of how much
 * the grey differs from the grey that was clicked, so a single run answers every tolerance
 * at once. The tolerance that is chosen is the most stable one: where a little more or
 * less changes the volume least, just before the flood breaks out through a gap.
 *
 * The edge is then moved to where the grey changes fastest. That is halfway between inside
 * and outside whatever lies there, bone on one side and air on the other, which is what
 * makes the volume right; a tolerance alone would be too tight here and too loose there.
 *
 * A block is { data, size: [w, h, d], spacing }, x fastest.
 */
export const LEVELS = 240; // steps of tolerance
const NOT = 255;

const offsets = ([w, h]) => [1, -1, w, -w, w * h, -w * h];

/** Mean of each voxel and its neighbours, worked out only where somebody asks. */
function smoother({ data, size: [w, h, d] }) {
  const known = new Float32Array(data.length).fill(-1);
  return (o, x, y, z) => {
    if (known[o] >= 0) return known[o];
    const [x0, x1, y0, y1, z0, z1] = [Math.max(0, x - 1), Math.min(w - 1, x + 1), Math.max(0, y - 1), Math.min(h - 1, y + 1), Math.max(0, z - 1), Math.min(d - 1, z + 1)];
    let sum = 0;
    for (let k = z0; k <= z1; k += 1) for (let j = y0; j <= y1; j += 1) for (let i = x0, p = x0 + (j * w) + (k * w * h); i <= x1; i += 1, p += 1) sum += data[p];
    known[o] = sum / ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1));
    return known[o];
  };
}

/** Voxels waiting for their turn, by level; each level is a growing list. */
function queue(levels) {
  const lists = Array.from({ length: levels }, () => ({ items: new Int32Array(64), n: 0 }));
  return {
    push(level, o) {
      const list = lists[level];
      if (list.n === list.items.length) { const larger = new Int32Array(list.n * 2); larger.set(list.items); list.items = larger; }
      list.items[list.n] = o;
      list.n += 1;
    },
    pop(level) { const list = lists[level]; if (!list.n) return -1; list.n -= 1; return list.items[list.n]; },
  };
}

/**
 * Spreads from `seed` until it has clearly broken out of what was clicked, or `mostMm3` is
 * filled. `step` is the grey difference of one level,
 * `neckMm` the width of a gap that does not count as a way out.
 */
export function flood(block, seed, { step, neckMm = 1, mostMm3 = 80000 }) {
  const { data, size, spacing } = block;
  const [w, h, d] = size;
  const smooth = smoother(block);
  const [sx, sy, sz] = seed;
  const start = sx + (sy * w) + (sz * w * h);

  // The grey that was meant: the middle one of a small neighbourhood, so a speck of noise
  // or the edge of a tooth beside it does not decide.
  const near = [];
  const [rx, ry, rz] = spacing.map((mm) => Math.max(1, Math.round(0.6 / mm)));
  for (let z = Math.max(0, sz - rz); z <= Math.min(d - 1, sz + rz); z += 1) for (let y = Math.max(0, sy - ry); y <= Math.min(h - 1, sy + ry); y += 1) for (let x = Math.max(0, sx - rx); x <= Math.min(w - 1, sx + rx); x += 1) near.push(smooth(x + (y * w) + (z * w * h), x, y, z));
  near.sort((a, b) => a - b);
  const grey = near[near.length >> 1];

  const own = (o, x, y, z) => Math.min(NOT - 1, Math.floor(Math.abs(smooth(o, x, y, z) - grey) / step));
  // A voxel only counts when its surroundings fit too: that closes gaps narrower than `neckMm`.
  const reach = spacing.map((mm) => Math.max(1, Math.round(neckMm / 2 / mm)));
  const roomy = (o, x, y, z) => {
    let worst = own(o, x, y, z);
    for (let axis = 0, stride = 1; axis < 3; stride *= size[axis], axis += 1) {
      const at = [x, y, z];
      for (const side of [-reach[axis], reach[axis]]) {
        const p = at[axis] + side;
        if (p < 0 || p >= size[axis]) continue;
        const spot = [...at];
        spot[axis] = p;
        worst = Math.max(worst, own(o + (side * stride), ...spot));
      }
    }
    return worst;
  };

  const cost = new Uint8Array(data.length).fill(NOT);
  const waiting = queue(LEVELS);
  const counts = new Uint32Array(LEVELS);
  const most = mostMm3 / (spacing[0] * spacing[1] * spacing[2]);
  const first = Math.min(LEVELS - 1, roomy(start, sx, sy, sz));
  cost[start] = first;
  waiting.push(first, start);
  let filled = 0;
  let last = LEVELS - 1;
  let rest = null;
  const voxelMm3 = spacing[0] * spacing[1] * spacing[2];
  const steps = offsets(size);
  for (let level = first; level < LEVELS && filled < most; level += 1) {
    last = level;
    for (let o = waiting.pop(level); o >= 0 && filled < most; o = waiting.pop(level)) {
      counts[level] += 1;
      filled += 1;
      const z = Math.floor(o / (w * h));
      const y = Math.floor((o - (z * w * h)) / w);
      const x = o - (z * w * h) - (y * w);
      for (let i = 0; i < 6; i += 1) {
        const [nx, ny, nz] = [x + (i < 2 ? 1 - (2 * i) : 0), y + (i === 2 ? 1 : i === 3 ? -1 : 0), z + (i === 4 ? 1 : i === 5 ? -1 : 0)]; // eslint-disable-line no-nested-ternary
        if (nx < 0 || ny < 0 || nz < 0 || nx >= w || ny >= h || nz >= d) continue;
        const p = o + steps[i];
        if (cost[p] !== NOT) continue;
        const c = Math.max(level, roomy(p, nx, ny, nz));
        // Marked even when out of reach, so it is not looked at again from the next side.
        cost[p] = Math.min(c, NOT - 1);
        if (c < LEVELS) waiting.push(c, p);
      }
    }
    // Far beyond the last resting point there is nothing left to choose from.
    rest = stableLevel({ counts, first, last: level, voxelMm3 });
    if (rest.broke && filled * voxelMm3 > rest.volume[rest.level] * 6) break;
  }
  // The level that was under way when it stopped is not complete.
  return { cost, counts, first, last: filled < most ? last : Math.max(first, last - 1), full: filled >= most, reach, own, smooth, neckMm, voxelMm3 };
}

/**
 * The first tolerance at which the volume hardly depends on the tolerance. The first, not the
 * best: once everything is filled nothing changes any more either. So the search ends when
 * the flood, after having slowed down, has become something several times as large.
 */
export function stableLevel({ counts, first, last, voxelMm3 }, { leastMm3 = 4 } = {}) {
  const volume = new Float64Array(LEVELS);
  for (let i = 0, sum = 0; i < LEVELS; i += 1) { sum += counts[i]; volume[i] = sum * voxelMm3; }
  let best = { level: Math.min(last, first + 3), score: Infinity };
  let broke = false;
  for (let level = first + 1; level <= last; level += 1) {
    if (volume[level] < leastMm3) continue;
    if (best.score < 1 && volume[level] > volume[best.level] * 2.5) { broke = true; break; }
    const reach = Math.max(2, Math.round(level * 0.2));
    const [low, high] = [Math.max(first, level - reach), Math.min(last, level + reach)];
    // Counted per step, because at either end there are fewer of them.
    const score = (((volume[high] - volume[low]) / volume[level]) * 2 * reach) / (high - low || 1);
    if (score < best.score) best = { level, score };
  }
  // Parts that differ a little more, such as a recess in the shadow of the scan's edge, are
  // taken along as long as the whole hardly grows.
  let level = best.level;
  while (level < last && best.score < 1 && volume[level + 1] <= volume[best.level] * 1.12) level += 1;
  return { ...best, level: Math.round((best.level + (2 * level)) / 3), volume, broke, sure: best.score < RESTS };
}
/** The volume may change by this share over a fifth more and a fifth less tolerance. */
const RESTS = 0.3;

/** Everything the flood reached at a tolerance, given back the rim that `neckMm` took off. */
export function regionAt({ size: [w, h, d] }, { cost, reach, own }, level) {
  let [x0, y0, z0, x1, y1, z1] = [w, h, d, -1, -1, -1];
  for (let z = 0, o = 0; z < d; z += 1) for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, o += 1) {
    if (cost[o] > level) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  if (x1 < 0) return null;
  // Room around it for the edge to move in.
  const pad = reach.map((r) => (r * 2) + 2);
  const from = [Math.max(0, x0 - pad[0]), Math.max(0, y0 - pad[1]), Math.max(0, z0 - pad[2])];
  const to = [Math.min(w - 1, x1 + pad[0]), Math.min(h - 1, y1 + pad[1]), Math.min(d - 1, z1 + pad[2])];
  const inner = from.map((value, axis) => to[axis] - value + 1);
  const mask = new Uint8Array(inner[0] * inner[1] * inner[2]);
  for (let z = z0; z <= z1; z += 1) for (let y = y0; y <= y1; y += 1) for (let x = x0, o = x0 + (y * w) + (z * w * h); x <= x1; x += 1, o += 1) {
    if (cost[o] > level) continue;
    const p = (x - from[0]) + ((y - from[1]) * inner[0]) + ((z - from[2]) * inner[0] * inner[1]);
    mask[p] = 1;
    for (let axis = 0, stride = 1, whole = 1; axis < 3; stride *= inner[axis], whole *= [w, h, d][axis], axis += 1) {
      for (let r = 1; r <= reach[axis]; r += 1) for (const side of [-r, r]) {
        const at = [x, y, z];
        at[axis] += side;
        if (at[axis] < 0 || at[axis] >= [w, h, d][axis]) continue;
        if (own(o + (side * whole), ...at) <= level) mask[p + (side * stride)] = 1;
      }
    }
  }
  const touches = [x0 === 0, y0 === 0, z0 === 0, x1 === w - 1, y1 === h - 1, z1 === d - 1].filter(Boolean).length; // sides of the block
  return { mask, origin: from, size: inner, touches };
}

/** The part that hangs together and holds the clicked spot, or else the largest one. */
export function mainPart(mask, size, seed = null) {
  const part = new Int32Array(mask.length);
  let [best, most, n] = [0, 0, 0];
  const stack = pile();
  const around = neighbours(size);
  const visit = (p) => { if (mask[p] && !part[p]) { part[p] = n; stack.push(p); } };
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || part[start]) continue;
    n += 1;
    let count = 0;
    visit(start);
    while (stack.size) { count += 1; around(stack.pop(), visit); }
    if (count > most) [best, most] = [n, count];
  }
  const own = seed !== null ? part[seed] : 0;
  return Uint8Array.from(part, (value) => (value && value === (own || best) ? 1 : 0));
}

/** Rounds off single voxels without changing the size: each goes with most of its neighbours. */
export function rounded(mask, size) {
  const [w, h, d] = size;
  const plane = w * h;
  const out = Uint8Array.from(mask);
  for (let z = 1; z < d - 1; z += 1) for (let y = 1; y < h - 1; y += 1) for (let x = 1, o = 1 + (y * w) + (z * plane); x < w - 1; x += 1, o += 1) {
    const own = mask[o];
    // Inside and outside nothing can change; only at the skin is there something to count.
    if (mask[o - 1] === own && mask[o + 1] === own && mask[o - w] === own && mask[o + w] === own && mask[o - plane] === own && mask[o + plane] === own) continue;
    let sum = 0;
    for (let k = -plane; k <= plane; k += plane) for (let j = -w; j <= w; j += w) sum += mask[o + k + j - 1] + mask[o + k + j] + mask[o + k + j + 1];
    out[o] = sum >= 14 ? 1 : 0;
  }
  return out;
}

/** A list of voxels that can grow; far quicker than an array of numbers. */
function pile(start = 4096) {
  let items = new Int32Array(start);
  let n = 0;
  return {
    push(o) { if (n === items.length) { const larger = new Int32Array(n * 2); larger.set(items); items = larger; } items[n] = o; n += 1; },
    pop() { n -= 1; return items[n]; },
    get size() { return n; },
    at: (i) => items[i],
    clear() { n = 0; },
  };
}

/** Calls `visit` for the six neighbours of a voxel that exist. */
function neighbours([w, h, d]) {
  const plane = w * h;
  return (o, visit) => {
    const z = Math.floor(o / plane);
    const y = Math.floor((o - (z * plane)) / w);
    const x = o - (z * plane) - (y * w);
    if (x < w - 1) visit(o + 1);
    if (x > 0) visit(o - 1);
    if (y < h - 1) visit(o + w);
    if (y > 0) visit(o - w);
    if (z < d - 1) visit(o + plane);
    if (z > 0) visit(o - plane);
  };
}

/** Grows (`value` 1) or shrinks (0) a mask by one voxel, `times` times. Only its skin is touched. */
export function spread(mask, size, value, times) {
  const out = Uint8Array.from(mask);
  const [w, h, d] = size;
  const plane = w * h;
  let front = pile();
  for (let z = 0, o = 0; z < d; z += 1) for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, o += 1) {
    if (mask[o] !== value) continue;
    if ((x < w - 1 && mask[o + 1] !== value) || (x > 0 && mask[o - 1] !== value) || (y < h - 1 && mask[o + w] !== value) || (y > 0 && mask[o - w] !== value) || (z < d - 1 && mask[o + plane] !== value) || (z > 0 && mask[o - plane] !== value)) front.push(o);
  }
  const around = neighbours(size);
  for (let n = 0; n < times; n += 1) {
    const next = pile();
    const visit = (p) => { if (out[p] !== value) { out[p] = value; next.push(p); } };
    for (let i = 0; i < front.size; i += 1) around(front.at(i), visit);
    front = next;
  }
  return out;
}

/** Holes that do not touch the outside belong to the region: a gas bubble, a speck of noise. */
export function closeHoles(mask, size) {
  const [w, h, d] = size;
  const outside = new Uint8Array(mask.length);
  const stack = pile();
  const visit = (o) => { if (!mask[o] && !outside[o]) { outside[o] = 1; stack.push(o); } };
  for (let z = 0, o = 0; z < d; z += 1) for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, o += 1) if (x === 0 || y === 0 || z === 0 || x === w - 1 || y === h - 1 || z === d - 1) visit(o);
  const around = neighbours(size);
  while (stack.size) around(stack.pop(), visit);
  return mask.map((value, o) => (value || !outside[o] ? 1 : 0));
}

/** Moves the edge of a region to the steepest change of grey within `bandMm` of it. */
export function snapToEdge(block, { mask, origin, size }, { bandMm = 0.75 } = {}) {
  const [w, h, d] = size;
  const smooth = smoother({ data: cut(block, origin, size), size });
  const times = Math.max(1, Math.round(bandMm / Math.min(...block.spacing)));
  const [inner, outer] = [spread(mask, size, 0, times), spread(mask, size, 1, times)];
  // Small or thin things would vanish when shrunk: they keep what they have.
  const label = new Uint8Array(mask.length); // 1 inside, 2 outside, 0 to be decided
  let kept = 0;
  for (let o = 0; o < mask.length; o += 1) { if (inner[o]) { label[o] = 1; kept += 1; } else if (!outer[o]) label[o] = 2; }
  if (!kept) return mask;

  const slope = (o, x, y, z) => {
    const g = (axis, stride, at, n, spacing) => {
      const [lo, hi] = [at > 0 ? -1 : 0, at < n - 1 ? 1 : 0];
      const move = (by) => [x + (axis === 0 ? by : 0), y + (axis === 1 ? by : 0), z + (axis === 2 ? by : 0)];
      return (smooth(o + (hi * stride), ...move(hi)) - smooth(o + (lo * stride), ...move(lo))) / ((hi - lo || 1) * spacing);
    };
    return Math.hypot(g(0, 1, x, w, block.spacing[0]), g(1, w, y, h, block.spacing[1]), g(2, w * h, z, d, block.spacing[2]));
  };
  const steep = new Float32Array(mask.length);
  let most = 0;
  for (let z = 0, o = 0; z < d; z += 1) for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, o += 1) if (!label[o]) { steep[o] = slope(o, x, y, z); if (steep[o] > most) most = steep[o]; }
  const waiting = queue(256);
  const around = neighbours(size);
  const levelOf = (o) => Math.min(255, Math.floor((steep[o] / (most || 1)) * 255));
  // Both sides flood uphill and meet on the ridge. The side that arrives first owns it.
  const owner = new Uint8Array(mask.length);
  let side = 0;
  const reachOut = (p) => { if (!label[p] && !owner[p]) { owner[p] = side; waiting.push(levelOf(p), p); } };
  // Starting from the undecided ones: there are far fewer of them.
  for (let o = 0; o < mask.length; o += 1) if (!label[o]) around(o, (p) => { if (label[p] && !owner[o]) { side = label[p]; reachOut(o); } });
  for (let level = 0; level < 256; level += 1) {
    for (let o = waiting.pop(level); o >= 0; o = waiting.pop(level)) {
      label[o] = owner[o];
      around(o, (p) => { if (!label[p] && !owner[p]) { owner[p] = label[o]; waiting.push(Math.max(level, levelOf(p)), p); } });
    }
  }
  return label.map((value) => (value === 1 ? 1 : 0));
}

/** A box out of a block, as its own data. */
export function cut({ data, size: [w, h] }, origin, size) {
  const out = new data.constructor(size[0] * size[1] * size[2]);
  for (let z = 0, o = 0; z < size[2]; z += 1) for (let y = 0; y < size[1]; y += 1, o += size[0]) {
    const from = origin[0] + ((origin[1] + y) * w) + ((origin[2] + z) * w * h);
    out.set(data.subarray(from, from + size[0]), o);
  }
  return out;
}

/**
 * How much of the skin of a region is no edge. A shape can stop growing in the middle of the
 * air of a throat, where it is a little darker further on; then a good part of its skin has
 * nearly the same grey on both sides. Compared are the greys half a millimetre inside and
 * one and a half outside, with what is usual along this skin.
 *
 * `share` of the skin that is faint, `opening` the share of its largest faint patch, and
 * `contrast` the usual difference.
 */
export function weakSkin(block, run, level) {
  const region = regionAt(block, run, level);
  if (!region) return { share: 1, contrast: 0, opening: 1 };
  const { origin, size } = region;
  const mask = rounded(closeHoles(region.mask, size), size);
  const [w, h, d] = size;
  const [W, H, D] = block.size;
  const { smooth } = run;
  const grey = (x, y, z) => { const [i, j, k] = [x + origin[0], y + origin[1], z + origin[2]]; return i < 0 || j < 0 || k < 0 || i >= W || j >= H || k >= D ? null : smooth(i + (j * W) + (k * W * H), i, j, k); };
  const [inner, outer] = [0.5, 1.5].map((mm) => block.spacing.map((one) => Math.max(1, Math.round(mm / one))));
  const ways = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((way) => [way, way[0] + (way[1] * w) + (way[2] * w * h)]);
  const changes = [];
  const places = [];
  for (let z = 1; z < d - 1; z += 1) for (let y = 1; y < h - 1; y += 1) for (let x = 1, o = 1 + (y * w) + (z * w * h); x < w - 1; x += 1, o += 1) {
    if (!mask[o]) continue;
    for (const [[dx, dy, dz], stride] of ways) {
      if (mask[o + stride]) continue;
      const [out, own] = [grey(x + (dx * outer[0]), y + (dy * outer[1]), z + (dz * outer[2])), grey(x - (dx * inner[0]), y - (dy * inner[1]), z - (dz * inner[2]))];
      if (out === null || own === null) continue; // where the scan ends there is nothing to judge
      changes.push(Math.abs(out - own));
      places.push(o);
    }
  }
  if (!changes.length) return { share: 1, contrast: 0, opening: 1 };
  const contrast = Float64Array.from(changes).sort()[changes.length >> 1];
  // Faint spots here and there are a thin wall or noise. Faint skin all in one place is an
  // opening: how large is the largest?
  const faint = new Map();
  places.forEach((o, i) => { if (changes[i] < contrast * 0.35) faint.set(o, (faint.get(o) || 0) + 1); });
  const all = [...faint.values()].reduce((sum, n) => sum + n, 0);
  let most = 0;
  for (const start of [...faint.keys()]) {
    if (!faint.has(start)) continue;
    let count = 0;
    const stack = [start];
    const take = (o) => { count += faint.get(o); faint.delete(o); };
    take(start);
    while (stack.length) {
      const o = stack.pop();
      for (let k = -1; k <= 1; k += 1) for (let j = -1; j <= 1; j += 1) for (let i = -1; i <= 1; i += 1) { const p = o + i + (j * w) + (k * w * h); if (faint.has(p)) { take(p); stack.push(p); } }
    }
    most = Math.max(most, count);
  }
  return { share: all / changes.length, contrast, opening: most / changes.length };
}

/** Half the resolution or so: enough to find a thing, quick enough for a whole scan. */
export const COARSE_MM = 0.5;
export function binned({ data, size, spacing }) {
  const by = spacing.map((mm) => Math.max(1, Math.round(COARSE_MM / mm)));
  const small = size.map((n, axis) => Math.max(1, Math.floor(n / by[axis])));
  const out = new Uint16Array(small[0] * small[1] * small[2]);
  const each = by[0] * by[1] * by[2];
  for (let z = 0, o = 0; z < small[2]; z += 1) for (let y = 0; y < small[1]; y += 1) for (let x = 0; x < small[0]; x += 1, o += 1) {
    let sum = 0;
    for (let k = 0; k < by[2]; k += 1) for (let j = 0; j < by[1]; j += 1) for (let i = 0, p = (x * by[0]) + (((y * by[1]) + j) * size[0]) + (((z * by[2]) + k) * size[0] * size[1]); i < by[0]; i += 1, p += 1) sum += data[p];
    out[o] = sum / each;
  }
  return { data: out, size: small, spacing: spacing.map((mm, axis) => mm * by[axis]), by };
}
