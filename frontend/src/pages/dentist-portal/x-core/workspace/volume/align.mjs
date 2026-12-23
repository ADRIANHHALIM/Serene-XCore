/**
 * Lays one scan over another of the same patient: turned and shifted, never stretched.
 *
 * A fit is { turn, shift }: `turn` a 3x3 rotation by rows, `shift` in millimetres, so that
 * a point p of the first scan lies at turn * p + shift in the second. Both are in the
 * millimetres of their own volume, the same ones that measurements are stored in.
 *
 * What is compared is how the greys rise and fall together, on small copies of both scans.
 * Only bone and teeth keep their shape between two visits, and the lower jaw moves against
 * the upper one. So a fit also says how far places in the scan still want to move, and the
 * place that matters can be fitted by itself.
 */

export const UNMOVED = Object.freeze({ turn: [1, 0, 0, 0, 1, 0, 0, 0, 1], shift: [0, 0, 0] });

export const through = ({ turn: r, shift: t }, [x, y, z]) => [
  (r[0] * x) + (r[1] * y) + (r[2] * z) + t[0],
  (r[3] * x) + (r[4] * y) + (r[5] * z) + t[1],
  (r[6] * x) + (r[7] * y) + (r[8] * z) + t[2],
];
/** Radiographs are also enlarged, the same in every direction, so that is undone as well. */
export function inverse({ turn: r, shift: t }) {
  const size = (r[0] * r[0]) + (r[3] * r[3]) + (r[6] * r[6]);
  const turn = [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]].map((value) => value / size);
  return { turn, shift: through({ turn, shift: [0, 0, 0] }, t).map((value) => -value) };
}

const times = (a, b) => [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => (a[i * 3] * b[j]) + (a[(i * 3) + 1] * b[3 + j]) + (a[(i * 3) + 2] * b[6 + j])));

/** `after` applied to what `before` gives. */
export const following = (after, before) => ({ turn: times(after.turn, before.turn), shift: through(after, before.shift) });

/**
 * How the axes of one scan lie against those of another, from what both recorded. Scanners
 * store slices upwards or downwards; without this one of the two would be a mirror image.
 */
export function axesBetween(first, second) {
  if (!first.direction || !second.direction) return UNMOVED.turn;
  return second.direction.flatMap((row) => first.direction.map((other) => row.reduce((sum, value, k) => sum + (value * other[k]), 0)));
}

function rotation([a, b, c]) {
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  return [
    cb * cc, (sa * sb * cc) - (ca * sc), (ca * sb * cc) + (sa * sc),
    cb * sc, (sa * sb * sc) + (ca * cc), (ca * sb * sc) - (sa * cc),
    -sb, sa * cb, ca * cb,
  ];
}
/** Six numbers, a shift and three angles about `centre`, on top of a fit that is there. */
function nudged(fit, centre, [x, y, z, ...angles]) {
  const turn = rotation(angles);
  const kept = through({ turn, shift: [0, 0, 0] }, centre);
  return following({ turn, shift: [centre[0] - kept[0] + x, centre[1] - kept[1] + y, centre[2] - kept[2] + z] }, fit);
}

/* ---- small copies ---- */

/**
 * Whole blocks of voxels, averaged. 0 means: not part of the picture. Scanners fill the
 * corners outside their round field with one value, and an edge that belongs to the
 * machine would pull two scans onto each other instead of two heads.
 */
export function startCopy({ dimensions, spacing, origin }, stepMm) {
  const by = spacing.map((mm) => Math.max(1, Math.round(stepMm / mm)));
  const size = dimensions.map((n, axis) => Math.floor(n / by[axis]));
  return {
    by,
    size,
    spacing: spacing.map((mm, axis) => mm * by[axis]),
    origin: origin.map((mm, axis) => mm + (((by[axis] - 1) / 2) * spacing[axis])),
    data: new Uint16Array(size[0] * size[1] * size[2]),
  };
}
/** The value outside the field of view, or -1 when the corners do not agree on one. */
export function outsideValue({ data, dimensions: [nx, ny, nz] }) {
  const corners = [0, nx - 1].flatMap((x) => [0, ny - 1].flatMap((y) => [0, nz - 1].map((z) => data[x + (nx * (y + (ny * z)))])));
  const same = corners.filter((value) => value === corners[0]).length;
  return same >= 6 ? corners[0] : -1;
}
/** Fills one layer of the copy, so the caller decides how long the screen waits. */
export function copyLayer(copy, { data, dimensions: [nx, ny] }, outside, layer) {
  const { by: [bx, by, bz], size: [sx, sy] } = copy;
  const sums = new Float64Array(sx * sy);
  const lost = new Uint8Array(sx * sy);
  for (let z = layer * bz; z < (layer + 1) * bz; z += 1) {
    for (let y = 0; y < sy * by; y += 1) {
      let from = nx * (y + (ny * z));
      const row = sx * Math.floor(y / by);
      for (let x = 0; x < sx; x += 1) {
        let sum = 0;
        for (let i = 0; i < bx; i += 1, from += 1) { const value = data[from]; if (value === outside) lost[row + x] = 1; sum += value; }
        sums[row + x] += sum;
      }
    }
  }
  const all = bx * by * bz;
  const start = sx * sy * layer;
  for (let i = 0; i < sums.length; i += 1) copy.data[start + i] = lost[i] ? 0 : Math.max(1, Math.round(sums[i] / all));
}
export function copyOf(volume, stepMm) {
  const copy = startCopy(volume, stepMm);
  const outside = outsideValue(volume);
  for (let layer = 0; layer < copy.size[2]; layer += 1) copyLayer(copy, volume, outside, layer);
  return copy;
}

/** A copy of a copy; a block with a lost part is lost. */
const coarser = (copy, times3) => {
  const next = startCopy({ dimensions: copy.size, spacing: copy.spacing, origin: copy.origin }, copy.spacing[0] * times3);
  for (let layer = 0; layer < next.size[2]; layer += 1) copyLayer(next, { data: copy.data, dimensions: copy.size }, 0, layer);
  return next;
};

/**
 * Cuts off both ends of the greys. Air says little about shape, and a crown or a bracket
 * that was not there last time must not outweigh everything that was.
 */
function levelled(copy) {
  const bins = new Uint32Array(4096);
  let count = 0;
  copy.data.forEach((value) => { if (value) { bins[value >> 4] += 1; count += 1; } });
  const at = (share) => { let left = share * count; let bin = 0; while (bin < 4095 && left > bins[bin]) { left -= bins[bin]; bin += 1; } return bin << 4; };
  const [low, high] = [at(0.05), at(0.995)];
  const data = new Float32Array(copy.data.length);
  copy.data.forEach((value, i) => { data[i] = value ? Math.max(low, Math.min(high, value)) - low + 1 : 0; });
  return { ...copy, data, count };
}

/* ---- comparing ---- */

/** Same numbers every time: a fit must not depend on chance. */
function* even(seed = 0.5) { let value = seed; for (;;) { value = (value + 0.6180339887498949) % 1; yield value; } }

/** Places where the grey changes: edges say where something is, plain areas do not. */
function pick(copy, most, near = null) {
  const { data, size: [nx, ny, nz], spacing, origin } = copy;
  const plane = nx * ny;
  const found = [];
  const strengths = [];
  const range = [nx, ny, nz].map((n, axis) => (near ? [Math.max(2, Math.ceil((near.centre[axis] - near.reach - origin[axis]) / spacing[axis])), Math.min(n - 3, Math.floor((near.centre[axis] + near.reach - origin[axis]) / spacing[axis]))] : [2, n - 3]));
  for (let z = range[2][0]; z <= range[2][1]; z += 1) {
    for (let y = range[1][0]; y <= range[1][1]; y += 1) {
      for (let x = range[0][0]; x <= range[0][1]; x += 1) {
        const at = x + (nx * y) + (plane * z);
        if (!data[at] || !data[at - 2] || !data[at + 2] || !data[at - (2 * nx)] || !data[at + (2 * nx)] || !data[at - (2 * plane)] || !data[at + (2 * plane)]) continue;
        const strength = Math.abs(data[at + 1] - data[at - 1]) + Math.abs(data[at + nx] - data[at - nx]) + Math.abs(data[at + plane] - data[at - plane]);
        found.push(at);
        strengths.push(strength);
      }
    }
  }
  if (!found.length) return null;
  const sorted = Float32Array.from(strengths).sort();
  const enough = sorted[Math.floor(sorted.length * 0.7)];
  const strong = found.filter((_, i) => strengths[i] >= enough);
  const take = Math.min(most, strong.length);
  const chance = even();
  const points = new Float32Array(take * 3);
  const values = new Float32Array(take);
  for (let i = 0; i < take; i += 1) {
    const at = strong[Math.min(strong.length - 1, Math.floor(((i + chance.next().value) / take) * strong.length))];
    points[i * 3] = origin[0] + ((at % nx) * spacing[0]);
    points[(i * 3) + 1] = origin[1] + ((Math.floor(at / nx) % ny) * spacing[1]);
    points[(i * 3) + 2] = origin[2] + (Math.floor(at / plane) * spacing[2]);
    values[i] = data[at];
  }
  const centre = [0, 1, 2].map((axis) => { let sum = 0; for (let i = axis; i < points.length; i += 3) sum += points[i]; return sum / take; });
  return { points, values, take, centre };
}

/**
 * How well the greys go together, -1 to 1. Points that fall outside the other scan do not
 * count, but a fit that throws most of them out is worth less, or an empty corner would win.
 */
function likeness({ points, values, take }, other, { turn: r, shift: t }, every = 1) {
  const { data, size: [nx, ny, nz], spacing, origin } = other;
  const plane = nx * ny;
  const inv = spacing.map((mm) => 1 / mm);
  let [n, sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < take; i += every) {
    const [x, y, z] = [points[i * 3], points[(i * 3) + 1], points[(i * 3) + 2]];
    const u = (((r[0] * x) + (r[1] * y) + (r[2] * z) + t[0]) - origin[0]) * inv[0];
    const v = (((r[3] * x) + (r[4] * y) + (r[5] * z) + t[1]) - origin[1]) * inv[1];
    const w = (((r[6] * x) + (r[7] * y) + (r[8] * z) + t[2]) - origin[2]) * inv[2];
    if (!(u >= 0 && v >= 0 && w >= 0 && u < nx - 1 && v < ny - 1 && w < nz - 1)) continue;
    const [i0, j0, k0] = [u | 0, v | 0, w | 0];
    const at = i0 + (nx * j0) + (plane * k0);
    const [a, b, c, d, e, f, g, h] = [data[at], data[at + 1], data[at + nx], data[at + nx + 1], data[at + plane], data[at + plane + 1], data[at + plane + nx], data[at + plane + nx + 1]];
    if (!a || !b || !c || !d || !e || !f || !g || !h) continue;
    const [fx, fy, fz] = [u - i0, v - j0, w - k0];
    const low = ((a + ((b - a) * fx)) * (1 - fy)) + ((c + ((d - c) * fx)) * fy);
    const high = ((e + ((f - e) * fx)) * (1 - fy)) + ((g + ((h - g) * fx)) * fy);
    const there = low + ((high - low) * fz);
    const here = values[i];
    n += 1; sa += here; sb += there; saa += here * here; sbb += there * there; sab += here * there;
  }
  const share = (n * every) / take;
  if (n < 60 || share < 0.25) return { score: -1, like: 0, share };
  const spread = ((n * saa) - (sa * sa)) * ((n * sbb) - (sb * sb));
  const like = spread > 0 ? ((n * sab) - (sa * sb)) / Math.sqrt(spread) : 0;
  return { score: like * Math.min(1, share / 0.6) ** 0.5, like, share };
}

const RAD = Math.PI / 180;

/** Walks uphill in shrinking steps; `free` 3 only shifts, 6 also turns. */
function climb(samples, other, start, centre, { step, turnStep, least, free = 6 }) {
  let steps = [step, step, step, turnStep, turnStep, turnStep].slice(0, free);
  let best = start;
  let top = likeness(samples, other, best).score;
  const zero = [0, 0, 0, 0, 0, 0];
  const rate = (by) => { const fit = nudged(best, centre, by); return { fit, score: likeness(samples, other, fit).score }; };
  while (steps[0] >= least) {
    const came = zero.slice();
    let base = top;
    let here = best;
    for (let axis = 0; axis < free; axis += 1) {
      for (const sign of [1, -1]) {
        const by = came.slice();
        by[axis] += sign * steps[axis];
        const { fit, score } = rate(by);
        if (score > base + 1e-7) { came[axis] = by[axis]; base = score; here = fit; break; }
      }
    }
    if (base <= top + 1e-7) { steps = steps.map((value) => value / 2); continue; }
    // What helped once is tried twice as far.
    const on = rate(came.map((value) => value * 2));
    if (on.score > base) { best = on.fit; top = on.score; } else { best = here; top = base; }
  }
  return { fit: best, score: top };
}

/* ---- finding the place ---- */

const extent = ({ size, spacing }) => size.map((n, axis) => n * spacing[axis]);
const middle = (copy) => copy.origin.map((mm, axis) => mm + ((extent(copy)[axis] - copy.spacing[axis]) / 2));

/**
 * The whole head, from nothing known. The smaller scan is moved through the larger one,
 * coarsely everywhere, then the most promising places more and more finely.
 */
export function alignWhole(first, second, axes = UNMOVED.turn) {
  const sizes = [first, second].map((copy) => extent(copy).reduce((a, b) => a * b));
  const swapped = sizes[1] < sizes[0] * 0.9;
  // A scan of a few teeth has too little in it to be looked at coarsely, and a tooth in it
  // looks like its neighbour: more places are kept until they have been seen closely.
  const few = Math.min(...[first, second].flatMap(extent)) < 60;
  const [small, large] = (swapped ? [second, first] : [first, second]).map((fine) => {
    const steps = (few ? [2, 1] : [3, 1.7]).map((mm) => { const by = Math.max(1, Math.round(mm / fine.spacing[0])); return by > 1 ? levelled(coarser(fine, by)) : levelled(fine); });
    return [...steps, levelled(fine)];
  });

  const rough = pick(small[0], 2600);
  if (!rough) return null;
  const [from, to] = [middle(small[0]), middle(large[0])];
  const reach = extent(large[0]).map((mm, axis) => Math.max(18, (mm / 2) + 6 - (Math.min(mm, extent(small[0])[axis]) * 0.25)));
  const turn = swapped ? inverse({ turn: axes, shift: [0, 0, 0] }).turn : axes;
  const kept = through({ turn, shift: [0, 0, 0] }, from);
  const places = [];
  const STEP = few ? 4 : 6;
  const skip = Math.max(1, Math.floor(rough.take / 650));
  const line = (most) => { const n = Math.floor(most / STEP); return Array.from({ length: (2 * n) + 1 }, (_, i) => (i - n) * STEP); };
  for (const x of line(reach[0])) for (const y of line(reach[1])) for (const z of line(reach[2])) {
    const fit = { turn, shift: [to[0] - kept[0] + x, to[1] - kept[1] + y, to[2] - kept[2] + z] };
    const { score } = likeness(rough, large[0], fit, skip);
    if (score > 0) places.push({ fit, score });
  }
  // The best of each neighbourhood, each also tried with the head turned a little.
  places.sort((a, b) => b.score - a.score);
  const apart = [];
  for (const place of places) {
    if (apart.every(({ fit }) => Math.hypot(...fit.shift.map((mm, axis) => mm - place.fit.shift[axis])) > STEP * 1.8)) apart.push(place);
    if (apart.length === (few ? 40 : 14)) break;
  }
  const turns = [[0, 0, 0], ...[0, 1, 2].flatMap((axis) => [-9, 9].map((by) => [0, 1, 2].map((k) => (k === axis ? by * RAD : 0))))];
  if (!apart.length) return null;
  const tried = apart.map(({ fit }) => {
    const starts = turns.map((angles) => { const next = nudged(fit, through(fit, rough.centre), [0, 0, 0, ...angles]); return { fit: next, score: likeness(rough, large[0], next, Math.max(1, skip >> 1)).score }; }).sort((a, b) => b.score - a.score);
    return climb(rough, large[0], starts[0].fit, through(starts[0].fit, rough.centre), { step: 4, turnStep: 5 * RAD, least: 1 });
  }).sort((a, b) => b.score - a.score);

  const better = pick(small[1], 9000);
  const close = tried.slice(0, few ? 10 : 4).map(({ fit }) => climb(better, large[1], fit, through(fit, better.centre), { step: 1.6, turnStep: 2 * RAD, least: 0.3 })).sort((a, b) => b.score - a.score);
  const fine = pick(small[2], 30000);
  const done = climb(fine, large[2], close[0].fit, through(close[0].fit, fine.centre), { step: 0.5, turnStep: 0.5 * RAD, least: 0.03 });
  const { like, share } = likeness(fine, large[2], done.fit);
  return { fit: swapped ? inverse(done.fit) : done.fit, like, share };
}

/** Turns that a jaw makes between two visits, as starting points: none, or some about one axis. */
const JAW_TURNS = [[0, 0, 0], ...[0, 1, 2].flatMap((axis) => [-6, 6].map((by) => [0, 1, 2].map((k) => (k === axis ? by * RAD : 0))))];

/**
 * One place by itself. A lower jaw that was further open last time lies up to a centimetre
 * away, which is more than a tooth is wide: so everything around is tried first, or the
 * fit would settle on the neighbour of the right tooth.
 */
export function alignNear(first, second, start, centre, reach = 20) {
  const [here, there] = [levelled(first), levelled(second)];
  const by = Math.max(1, Math.round(2 / first.spacing[0]));
  const [rough, wide] = by > 1 ? [levelled(coarser(first, by)), levelled(coarser(second, by))] : [here, there];
  const few = pick(rough, 2500, { centre, reach });
  const samples = pick(here, 24000, { centre, reach });
  if (!few || !samples || samples.take < 200) return null;
  const about = through(start, centre);
  const places = [];
  for (const turn of JAW_TURNS) for (let x = -12; x <= 12; x += 3) for (let y = -12; y <= 12; y += 3) for (let z = -12; z <= 12; z += 3) {
    const fit = nudged(start, about, [x, y, z, ...turn]);
    places.push({ fit, score: likeness(few, wide, fit, 3).score });
  }
  places.sort((a, b) => b.score - a.score);
  const apart = [];
  for (const place of places) {
    const at = through(place.fit, centre);
    if (apart.every((other) => Math.hypot(...through(other.fit, centre).map((mm, axis) => mm - at[axis])) > 4)) apart.push(place);
    if (apart.length === 8) break;
  }
  const close = apart.map(({ fit }) => climb(few, wide, fit, through(fit, centre), { step: 2, turnStep: 3 * RAD, least: 0.4 })).sort((a, b) => b.score - a.score).slice(0, 3);
  const mm = here.spacing[0];
  const [done] = close.map(({ fit }) => climb(samples, there, fit, through(fit, centre), { step: mm * 0.8, turnStep: RAD, least: mm / 24 })).sort((a, b) => b.score - a.score);
  const { like, share } = likeness(samples, there, done.fit);
  return { fit: done.fit, like, share };
}

/**
 * How far places in the scan still want to move, in millimetres. Each is fitted by itself
 * and compared with where the whole fit puts it. Little means the fit can be trusted
 * there; much in one part and little in another means that part has really moved.
 */
export function leftOver(first, second, fit, reach = 14) {
  const [here, there] = [levelled(first), levelled(second)];
  const all = pick(here, 90000);
  if (!all) return [];
  // Spread out over what there is to compare, not over empty air.
  const spots = [];
  const chance = even();
  for (let n = 0; n < 4000 && spots.length < 60; n += 1) {
    const i = Math.floor(chance.next().value * all.take);
    const at = [all.points[i * 3], all.points[(i * 3) + 1], all.points[(i * 3) + 2]];
    if (spots.every((other) => Math.hypot(...other.map((mm, axis) => mm - at[axis])) > reach * 1.5)) spots.push(at);
  }
  return spots.map((at) => {
    const own = [];
    for (let i = 0; i < all.take; i += 1) if (Math.abs(all.points[i * 3] - at[0]) < reach && Math.abs(all.points[(i * 3) + 1] - at[1]) < reach && Math.abs(all.points[(i * 3) + 2] - at[2]) < reach) own.push(i);
    if (own.length < 400) return null;
    const every = Math.max(1, Math.floor(own.length / 2500));
    const chosen = own.filter((_, i) => i % every === 0);
    const samples = { take: chosen.length, points: Float32Array.from(chosen.flatMap((i) => [all.points[i * 3], all.points[(i * 3) + 1], all.points[(i * 3) + 2]])), values: Float32Array.from(chosen, (i) => all.values[i]) };
    const { fit: own2 } = climb(samples, there, fit, through(fit, at), { step: 1, least: 0.06, free: 3 });
    const { like } = likeness(samples, there, own2);
    if (like < 0.5) return null;
    return { at, mm: Math.hypot(...through(own2, at).map((mm, axis) => mm - through(fit, at)[axis])), like };
  }).filter(Boolean);
}

const middleOf = (list) => { const sorted = [...list].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null; };

/**
 * What is left around one place: the middle of the spots near it, so that a single spot
 * that slid along a smooth edge does not speak for all. Null where nothing was measured.
 */
export const leftNear = (left, at, within = 22) => middleOf(left.filter((spot) => Math.hypot(...spot.at.map((mm, axis) => mm - at[axis])) <= within).map(({ mm }) => mm));

/**
 * Whether two scans really lie on each other. In a scan of a whole jaw most places have to
 * agree. One of a few teeth has hardly any places, and there the greys themselves decide:
 * scans of different people reach 0.68 at best, repeated ones 0.79 at least.
 */
export const isTrusted = ({ like, left }) => (left.length >= 8 || like >= 0.74) && within(left) >= left.length / 2;

const within = (left) => left.filter(({ mm }) => mm < 1).length;

/**
 * The fit to start with. Where the jaw was further open, the whole head comes to lie
 * between the two jaws and is right for neither: then it is laid on one of the parts, the
 * one on which most of the places agree.
 */
export function alignBest(first, second, axes) {
  const whole = alignWhole(first, second, axes);
  if (!whole) return null;
  let best = { ...whole, left: leftOver(first, second, whole.fit) };
  if (within(best.left) >= best.left.length * 0.6) return best;
  const tried = [];
  for (const { at } of [...best.left].sort((a, b) => b.like - a.like)) {
    if (tried.length === 4) break;
    if (tried.some((other) => Math.hypot(...other.map((mm, axis) => mm - at[axis])) < 25)) continue;
    tried.push(at);
    const own = alignNear(first, second, whole.fit, at);
    const left = own ? leftOver(first, second, own.fit) : [];
    if (within(left) > within(best.left)) best = { ...own, left };
  }
  return best;
}
