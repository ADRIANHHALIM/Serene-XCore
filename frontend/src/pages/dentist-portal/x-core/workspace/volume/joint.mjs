import { flatDirection, fromFlat } from './arch.mjs';
import { worldToIndex } from './sourceVolume.mjs';

/**
 * The jaw joint. A condyle is wider than it is deep and stands turned in the head, each side
 * by its own angle, so it is judged on planes along and across its own long axis. That axis
 * runs between the two poles of the head, in the axial slice where it is widest.
 *
 * Works in the flat frame of the arch: x to the patient's left, y to the back, z up.
 */
const STEP = 0.4; // millimetres; the axis needs no finer
const HALF = 22;
const [BELOW, ABOVE] = [16, 18];
const HEAD_MM2 = [25, 420]; // a slice through a neck, and more than any head
const WIDE_MM = [10, 28]; // from pole to pole; outside of this it is something else

/** A block of the scan, upright and at one step whatever the voxels are. */
function sampled(volume, from, [w, h, d], step) {
  const { data, dimensions: [nx, ny, nz] } = volume;
  const out = new Float32Array(w * h * d);
  const at = worldToIndex(volume, fromFlat(volume, from));
  const steps = [[step, 0, 0], [0, step, 0], [0, 0, step]].map((v) => worldToIndex(volume, fromFlat(volume, from.map((value, k) => value + v[k]))).map((value, k) => value - at[k]));
  const nxy = nx * ny;
  for (let k = 0, o = 0; k < d; k += 1) for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1, o += 1) {
    const x = at[0] + (steps[0][0] * i) + (steps[1][0] * j) + (steps[2][0] * k);
    const y = at[1] + (steps[0][1] * i) + (steps[1][1] * j) + (steps[2][1] * k);
    const z = at[2] + (steps[0][2] * i) + (steps[1][2] * j) + (steps[2][2] * k);
    if (!(x >= 0 && y >= 0 && z >= 0 && x <= nx - 1 && y <= ny - 1 && z <= nz - 1)) continue;
    const [x0, y0, z0] = [Math.min(nx - 2, Math.floor(x)), Math.min(ny - 2, Math.floor(y)), Math.min(nz - 2, Math.floor(z))];
    const [fx, fy, fz] = [x - x0, y - y0, z - z0];
    const q = x0 + (y0 * nx) + (z0 * nxy);
    const row = (p) => (data[p] * (1 - fx)) + (data[p + 1] * fx);
    out[o] = (((row(q) * (1 - fy)) + (row(q + nx) * fy)) * (1 - fz)) + (((row(q + nxy) * (1 - fy)) + (row(q + nxy + nx) * fy)) * fz);
  }
  return out;
}

/** What `findHead` works on: the surroundings of a point, in flat millimetres. */
export function blockAround(volume, [cx, cy, cz]) {
  const w = Math.round((2 * HALF) / STEP) + 1;
  const d = Math.round((BELOW + ABOVE) / STEP) + 1;
  const from = [cx - HALF, cy - HALF, cz - BELOW];
  return { data: blurred(sampled(volume, from, [w, w, d], STEP), w, w, d), w, d, from };
}

/** Noise is as loud as thin bone in some machines: a small average in all directions. */
function blurred(data, w, h, d) {
  let now = data;
  [1, w, w * h].forEach((stride) => {
    const next = Float32Array.from(now);
    for (let o = stride; o < now.length - stride; o += 1) next[o] = (now[o - stride] + (2 * now[o]) + now[o + stride]) / 4;
    now = next;
  });
  return now;
}

/** Soft tissue, the commonest grey here, how much it varies, and dense bone. */
export function greysOf(data) {
  const seen = [];
  for (let o = 0; o < data.length; o += 5) if (data[o] > 0) seen.push(data[o]);
  seen.sort((a, b) => a - b);
  const at = (share) => seen[Math.floor(Math.max(0, Math.min(1, share)) * (seen.length - 1))] ?? 0;
  // The narrowest stretch that holds a fifth of all voxels has the commonest grey in it.
  let [soft, tight] = [at(0.4), Infinity];
  for (let share = 0.05; share < 0.75; share += 0.01) { const width = at(share + 0.2) - at(share); if (width < tight) [soft, tight] = [at(share + 0.1), width]; }
  return { soft, tight, dense: at(0.985) };
}
/** Where bone begins: well above the noise, and this share of the way to dense bone. */
const levelAt = ({ soft, tight, dense }, share) => soft + Math.max(tight * 1.6, (dense - soft) * share);
// A shell that is thin is only closed at the lower one; bright muscle only stays out at the higher one.
const SHARES = [0.42, 0.25];

/** Bone of one slice with its insides filled: a head is a shell around grey marrow. */
function filled(block, k, level, owner = null) {
  const { data, w } = block;
  const bone = new Uint8Array(w * w);
  for (let o = 0, q = k * w * w; o < bone.length; o += 1, q += 1) bone[o] = data[q] > level && (!owner || owner[q] === 1) ? 1 : 0;
  // With the skull out of the way, a thin or worn shell can be closed over wider gaps.
  const times = owner ? 4 : 1;
  let closed = bone;
  for (let i = 0; i < times; i += 1) closed = grow(closed, w);
  // Whatever cannot be reached from the rim is inside something.
  const open = new Uint8Array(w * w);
  const queue = [];
  const visit = (o) => { if (!closed[o] && !open[o]) { open[o] = 1; queue.push(o); } };
  for (let i = 0; i < w; i += 1) { visit(i); visit(((w - 1) * w) + i); visit(i * w); visit((i * w) + w - 1); }
  while (queue.length) { const o = queue.pop(); const x = o % w; if (x) visit(o - 1); if (x < w - 1) visit(o + 1); if (o >= w) visit(o - w); if (o < w * (w - 1)) visit(o + w); }
  let whole = closed.map((_, o) => (open[o] ? 0 : 1));
  for (let i = 0; i < times; i += 1) whole = shrink(whole, w);
  return owner ? whole.map((value, o) => value && owner[(k * w * w) + o] === 1 ? 1 : 0) : whole; // eslint-disable-line no-confusing-arrow
}
const around = (mask, w, value) => {
  const out = Uint8Array.from(mask);
  for (let y = 1; y < w - 1; y += 1) for (let x = 1; x < w - 1; x += 1) { const o = (y * w) + x; if (mask[o] !== value && (mask[o - 1] === value || mask[o + 1] === value || mask[o - w] === value || mask[o + w] === value)) out[o] = value; }
  return out;
};
const grow = (mask, w) => around(mask, w, 1);
const shrink = (mask, w) => around(mask, w, 0);

function eachPiece(mask, w, visit) {
  const seen = new Uint8Array(mask.length);
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || seen[start]) continue;
    seen[start] = 1;
    const cells = [start];
    const add = (o) => { if (mask[o] && !seen[o]) { seen[o] = 1; cells.push(o); } };
    for (let i = 0; i < cells.length; i += 1) { const o = cells[i]; const x = o % w; if (x) add(o - 1); if (x < w - 1) add(o + 1); if (o >= w) add(o - w); if (o < mask.length - w) add(o + w); }
    visit(cells);
  }
}

/** The piece that is most `like` what is looked for, or null. */
function pieceAt(mask, w, like) {
  let best = null;
  eachPiece(mask, w, (cells) => { const score = like(cells); if (score > 0 && (!best || score > best.score)) best = { score, cells }; });
  return best?.cells ?? null;
}

const AREA = STEP * STEP;
const areaOf = (cells) => cells.length * AREA;
const maskOf = (cells, w) => { const mask = new Uint8Array(w * w); cells.forEach((o) => { mask[o] = 1; }); return mask; };

const LEVELS = 512;
/**
 * Head and skull both grow from what is certain, always into the brightest voxel left. So they
 * meet where it is darkest between them, which is the middle of the joint space, also where
 * the space is so narrow that its grey is nearly that of bone. 1 = the head, 2 = the rest.
 */
function divide({ data, w, d }, seeds) {
  const owner = Uint8Array.from(seeds);
  let [low, high] = [Infinity, 0];
  for (let o = 0; o < data.length; o += 1) { if (data[o] > high) high = data[o]; if (data[o] < low) low = data[o]; }
  const by = (LEVELS - 1) / (high - low || 1);
  const waiting = Array.from({ length: LEVELS }, () => []);
  const plane = w * w;
  const add = (o, mine) => { if (!owner[o]) { owner[o] = mine; waiting[Math.min(now, Math.floor((data[o] - low) * by))].push(o); } };
  let now = LEVELS - 1;
  for (let o = 0; o < data.length; o += 1) if (owner[o]) waiting[Math.floor((data[o] - low) * by)].push(o);
  for (; now >= 0; now -= 1) {
    const here = waiting[now];
    while (here.length) {
      const o = here.pop();
      const x = o % w;
      const y = Math.floor(o / w) % w;
      if (x) add(o - 1, owner[o]);
      if (x < w - 1) add(o + 1, owner[o]);
      if (y) add(o - w, owner[o]);
      if (y < w - 1) add(o + w, owner[o]);
      if (o >= plane) add(o - plane, owner[o]);
      if (o < plane * (d - 1)) add(o + plane, owner[o]);
    }
  }
  return owner;
}

const spread = (cells, w) => {
  let [x, y] = [0, 0];
  cells.forEach((o) => { x += o % w; y += Math.floor(o / w); });
  x /= cells.length; y /= cells.length;
  let [xx, yy, xy] = [0, 0, 0];
  cells.forEach((o) => { const [a, b] = [(o % w) - x, Math.floor(o / w) - y]; xx += a * a; yy += b * b; xy += a * b; });
  return { x, y, xx, yy, xy, n: cells.length };
};

/** Filled and round enough to be a head or a neck, not a splinter of a shell that is open. */
function isSolid(cells, w) {
  const { xx, yy, xy, n } = spread(cells, w);
  const least = ((xx + yy) / 2) - Math.hypot((xx - yy) / 2, xy);
  return 4 * Math.sqrt(Math.max(0, least) / n) * STEP > 4.5;
}

/**
 * The condyle in the middle of a block: its two poles in flat millimetres, the right one of
 * the patient first, and which voxels are the head. `null` when nothing there is a condyle.
 */
export function findHead(block) {
  const { w } = block;
  const greys = greysOf(block.data);
  if (greys.dense - greys.soft < greys.tight * 5.5) return null; // nothing here but noise
  const levels = SHARES.map((share) => levelAt(greys, share));
  const middle = (w - 1) / 2;
  const k0 = Math.round(BELOW / STEP);
  // The click may be in the joint space or beside the neck: the nearest piece counts.
  const nearest = (far) => (piece) => {
    if (areaOf(piece) > HEAD_MM2[1] || areaOf(piece) < HEAD_MM2[0]) return 0;
    const off = piece.reduce((least, o) => Math.min(least, Math.hypot((o % w) - middle, Math.floor(o / w) - middle)), Infinity);
    return off < far && isSolid(piece, w) ? far - off + 1 : 0;
  };
  // Begins where the head stands free and its shell is closed: at the click or lower, towards
  // the neck. A shell that is open on one side loses that side, so the most complete head counts.
  const begins = [];
  for (let dk = 0; dk <= 15 / STEP; dk += 2) {
    const k = k0 - dk;
    if (k < 0 || (begins.length && begins.at(-1).k - k < 2.4 / STEP)) continue;
    for (const level of levels) {
      const cells = pieceAt(filled(block, k, level), w, nearest((4 / STEP) + (dk * 0.35)));
      if (cells) { begins.push({ k, cells, level }); break; }
    }
  }
  const heads = begins.slice(0, 6).map((begin) => headFrom(block, greys, begin)).filter(Boolean);
  if (heads.length < 3) return heads.length ? heads.reduce((one, other) => (other.mm3 > one.mm3 ? other : one)) : null;
  // One start can lose a side of the head and another run on into the skull: most of them agree.
  const apart = (one, other) => one.poles.reduce((sum, pole, i) => sum + Math.min(12, Math.hypot(pole[0] - other.poles[i][0], pole[1] - other.poles[i][1])), 0);
  const odd = heads.map((one) => heads.reduce((sum, other) => sum + apart(one, other), 0));
  return heads[odd.indexOf(Math.min(...odd))];
}

/** The head that a piece of one slice belongs to. */
function headFrom(block, greys, begin) {
  const { w } = block;
  // From here on this shell says what bone is: its own grey differs from head to head.
  const inIt = begin.cells.map((o) => block.data[(begin.k * w * w) + o]).sort((a, b) => a - b);
  const level = Math.max(begin.level, greys.soft + ((inIt[Math.floor(inIt.length * 0.85)] - greys.soft) * 0.36));
  const thin = levelAt(greys, SHARES[1]);
  // Certain: this piece of this slice is the head or its neck, and the others are not.
  const seeds = new Uint8Array(block.data.length);
  const mine = maskOf(begin.cells, w);
  const all = filled(block, begin.k, begin.level);
  const from = begin.k * w * w;
  for (let o = 0; o < all.length; o += 1) if (all[o]) seeds[from + o] = mine[o] ? 1 : 2;
  // And whatever is bone well above the place that was pointed at is skull. The scan may end
  // before the block does, so this is the uppermost slice with bone in it.
  for (let k = block.d - 1, any = 0; k > (BELOW + 10) / STEP && !any; k -= 1) {
    for (let o = k * w * w; o < (k + 1) * w * w; o += 1) if (block.data[o] > level) { seeds[o] = 2; any += 1; }
    if (any * AREA < 4) any = 0;
  }
  const owner = divide(block, seeds);
  const slices = [];
  [1, -1].forEach((step) => {
    let like = mine;
    let most = begin.cells.length;
    for (let k = step > 0 ? begin.k : begin.k - 1; k >= 0 && k < block.d; k += step) {
      const [firm, faint] = [level, thin].map((from) => pieceAt(filled(block, k, from, owner), w, (piece) => piece.reduce((sum, o) => sum + like[o], 0))); // eslint-disable-line no-loop-func
      // Near its top the shell gets thin. What is faint belongs to it, unless it is suddenly much more.
      const cells = faint && faint.length <= Math.max(most * 1.2, (firm?.length ?? 0) * 1.3) ? faint : firm;
      if (!cells || areaOf(cells) < 3) break;
      like = maskOf(cells, w);
      most = Math.max(most, cells.length);
      slices.push({ k, cells, ...spread(cells, w) });
    }
  });
  if (!slices.length) return null;
  slices.sort((one, other) => one.k - other.k);
  const top = slices.at(-1).k;
  const head = slices.filter(({ k, cells }) => (top - k) * STEP < 11 && areaOf(cells) < HEAD_MM2[1]);
  // One direction for the whole head, so one frayed slice cannot turn it: first from all of it,
  // then from where it is wide, because the neck runs on in a direction of its own.
  const axisOf = (some) => {
    const total = some.reduce((sum, { xx, yy, xy }) => [sum[0] + xx, sum[1] + yy, sum[2] + xy], [0, 0, 0]);
    const angle = Math.atan2(2 * total[2], total[0] - total[1]) / 2;
    return [Math.cos(angle), Math.sin(angle)];
  };
  const along = (axis) => head.map((slice) => {
    let [low, high] = [Infinity, -Infinity];
    slice.cells.forEach((o) => { const at = (((o % w) - slice.x) * axis[0]) + ((Math.floor(o / w) - slice.y) * axis[1]); low = Math.min(low, at); high = Math.max(high, at); });
    return { ...slice, low: low - 0.5, high: high + 0.5, wide: (high - low + 1) * STEP };
  });
  if (!head.length) return null;
  const rough = along(axisOf(head));
  const most = Math.max(...rough.map(({ wide }) => wide));
  const axis = axisOf(rough.filter(({ wide }) => wide > most * 0.88));
  const ends = along(axis);
  if (!ends.length) return null;
  const widest = ends.reduce((a, b) => (b.wide > a.wide ? b : a));
  if (widest.wide < WIDE_MM[0] || widest.wide > WIDE_MM[1]) return null;
  const mask = new Uint8Array(block.data.length);
  slices.forEach(({ k, cells }) => cells.forEach((o) => { mask[(k * w * w) + o] = 1; }));
  const place = (by) => [block.from[0] + ((widest.x + (axis[0] * by)) * STEP), block.from[1] + ((widest.y + (axis[1] * by)) * STEP), block.from[2] + (widest.k * STEP)];
  return { mm3: head.reduce((sum, { cells }) => sum + areaOf(cells), 0) * STEP, poles: [place(widest.low), place(widest.high)], wide: widest.wide, top: block.from[2] + (top * STEP), bone: thin, owner, mask };
}

export const VIEW_MM = 44;
const ABOVE_POLES = 5; // the socket is above the head: more of it in the picture

/**
 * The planes a joint is judged on, upright. `across` cuts the condyle over its long axis, front
 * to the left as in a sagittal slice; `along` follows the axis, the patient's right to the left.
 */
export function jointFrames([one, other], sizeMm = VIEW_MM) {
  const [dx, dy] = [other[0] - one[0], other[1] - one[1]];
  const long = Math.hypot(dx, dy) || 1;
  const sense = dx < 0 ? -1 : 1;
  const axis = [(sense * dx) / long, (sense * dy) / long, 0];
  const back = [-axis[1], axis[0], 0];
  const centre = [(one[0] + other[0]) / 2, (one[1] + other[1]) / 2, ((one[2] + other[2]) / 2) + ABOVE_POLES];
  const size = { widthMm: sizeMm, heightMm: sizeMm };
  return { across: { centre, u: back, v: [0, 0, -1], n: axis, ...size }, along: { centre, u: axis, v: [0, 0, -1], n: back, ...size } };
}
/** The same in the volume's own millimetres, as pictures are taken from it. */
export const inScan = (volume, frame) => ({ ...frame, centre: fromFlat(volume, frame.centre), u: flatDirection(volume, frame.u), v: flatDirection(volume, frame.v), n: flatDirection(volume, frame.n) });

/* ---- joint spaces ---- */

const RAY = 0.1;
const HEAD_MM = 6; // below the crown: further down is the neck, which may stand out more than the head
const FAR_MM = 12; // with the mouth open the head stands well away from its socket

/**
 * Front, top and back of the joint space in the picture across the head, the way they are
 * measured by hand (Ikeda and Kawamura 2009): from the highest point of the socket to the
 * highest of the head, and squarely off the lines from that point along its front and back.
 * Edges lie halfway between bone and the dark between them. Points are millimetres in the
 * frame, [on the head, on the socket]; a space that has no far side stays `null`.
 */
export function measureSpaces(block, { owner, mask, bone }, frame, picture) {
  const { w, d, from } = block;
  const { width, height, uSpacing, vSpacing, data } = picture;
  const grey = (x, y) => {
    const [a, b] = [(x / uSpacing) + ((width - 1) / 2), (y / vSpacing) + ((height - 1) / 2)];
    if (!(a >= 0 && b >= 0 && a <= width - 1 && b <= height - 1)) return 0;
    const [i, j] = [Math.min(width - 2, Math.floor(a)), Math.min(height - 2, Math.floor(b))];
    const [f, g] = [a - i, b - j];
    const o = (j * width) + i;
    return (((data[o] * (1 - f)) + (data[o + 1] * f)) * (1 - g)) + (((data[o + width] * (1 - f)) + (data[o + width + 1] * f)) * g);
  };
  /** 1 in the head, 2 on the side of the skull, 0 in between. */
  const whose = (x, y) => {
    const [i, j, k] = [0, 1, 2].map((q) => Math.round((frame.centre[q] + (frame.u[q] * x) + (frame.v[q] * y) - from[q]) / STEP));
    if (i < 0 || j < 0 || k < 0 || i >= w || j >= w || k >= d) return 0;
    const o = (((k * w) + j) * w) + i;
    return mask[o] ? 1 : (owner[o] === 2 && 2) || 0;
  };
  const steps = (mm) => Math.round(mm / RAY);
  /** Along a line: where the head ends and where the socket begins. */
  const crossing = ([x, y], [dx, dy], reach = 22) => {
    const line = [];
    for (let r = 0; r <= reach; r += RAY) {
      const v = grey(x + (dx * r), y + (dy * r));
      if (v === 0 && line.length && line.at(-1).v === 0) break; // the end of the scan
      line.push({ r, v, who: whose(x + (dx * r), y + (dy * r)) });
    }
    const last = line.length - 1;
    const head = line.findLastIndex(({ who }) => who === 1);
    // A head that goes on to where the scan ends has been cut off by it.
    if (head < 0 || (head > last - steps(1.5) && line[last].r < reach - 1)) return null;
    const most = (a, b, better) => { let at = Math.max(0, a); for (let i = at; i <= Math.min(last, b); i += 1) if (better(line[i].v, line[at].v)) at = i; return at; };
    const [darker, brighter] = [(p, q) => p < q, (p, q) => p > q];
    /** Halfway between the dark at one place and the bone at another. */
    const halfway = (dark, peak) => {
      const half = (line[peak].v + line[dark].v) / 2;
      const step = peak > dark ? 1 : -1;
      let i = dark;
      while (i !== peak && line[i].v < half) i += step;
      const [here, before] = [line[i], line[i - step] ?? line[i]];
      return here.r - (here.v === before.v ? 0 : step * RAY * ((here.v - half) / (here.v - before.v)));
    };
    const first = line.findIndex(({ v, who }, i) => i > head && who === 2 && v > bone);
    const near = first < 0 ? last : first;
    const beyond = most(head, Math.min(near, head + steps(2)), darker);
    const edge = halfway(beyond, most(Math.min(head, beyond) - steps(1.2), beyond, brighter));
    if (first < 0) return { head: edge, socket: null };
    // The roof of a socket can be thinner than a voxel: its own crest is what counts.
    let crest = first;
    while (crest < last && crest < first + steps(1.5) && line[crest + 1].v >= line[crest].v) crest += 1;
    const wall = halfway(most(Math.max(head, first - steps(2)), first, darker), crest);
    return { head: edge, socket: wall - edge <= FAR_MM ? wall : null };
  };

  const seat = [0, ABOVE_POLES - 2]; // inside the head, a little above its widest slice
  const rim = [];
  for (let deg = -215; deg <= 35; deg += 1) {
    const way = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    const met = crossing(seat, way, 16);
    if (met) rim.push({ deg, head: [seat[0] + (way[0] * met.head), seat[1] + (way[1] * met.head)], socket: met.socket === null ? null : [seat[0] + (way[0] * met.socket), seat[1] + (way[1] * met.socket)] });
  }
  // The scan ends inside the head: there is nothing above it to measure to.
  if (!rim.some(({ deg }) => Math.abs(deg + 90) < 12)) return { front: null, top: null, back: null };
  // A gap in a thin roof lets a line run on into the air cells behind it: its neighbours know better.
  const farOf = ({ head, socket }) => (socket ? Math.hypot(socket[0] - head[0], socket[1] - head[1]) : Infinity);
  const far = rim.map(farOf);
  rim.forEach((ray, i) => {
    const beside = far.slice(Math.max(0, i - 7), i + 8).sort((a, b) => a - b);
    if (ray.socket && far[i] > beside[beside.length >> 2] + 1) ray.socket = null; // eslint-disable-line no-param-reassign
  });
  const highest = (points) => (points.length ? points.reduce((a, b) => (b[1] < a[1] ? b : a)) : null);
  const over = rim.filter(({ deg }) => deg > -140 && deg < -40);
  const roofs = over.map(({ socket }) => socket).filter(Boolean);
  const crowns = over.map(({ head }) => head);
  if (!roofs.length || !crowns.length) return { front: null, top: null, back: null };
  // A flat roof or head has no one highest point: the middle of all that is as good as that.
  const middle = (points) => {
    const [, best] = highest(points);
    const high = points.filter(([, y]) => y < best + 0.3);
    const x = high.reduce((sum, point) => sum + point[0], 0) / high.length;
    return points.reduce((a, b) => (Math.abs(b[0] - x) < Math.abs(a[0] - x) && b[1] < best + 0.6 ? b : a), high[0]);
  };
  const roof = middle(roofs);
  const crown = middle(crowns);
  /** Where a line from the roof just touches the front (-1) or the back (1) of the head. */
  const beside = (side) => {
    const lean = ([x, y]) => (side * (x - roof[0])) / Math.max(0.2, y - roof[1]);
    const points = rim.map(({ head }) => head).filter(([x, y]) => side * (x - crown[0]) > 0 && y > roof[1] + 0.3 && y < crown[1] + HEAD_MM);
    if (!points.length) return null;
    // Along a straight flank it touches everywhere at once: the middle of all those places.
    const furthest = points.reduce((a, b) => (lean(b) > lean(a) ? b : a));
    const off = ([x, y]) => Math.abs(((x - roof[0]) * (furthest[1] - roof[1])) - ((y - roof[1]) * (furthest[0] - roof[0]))) / Math.hypot(furthest[0] - roof[0], furthest[1] - roof[1]);
    const touching = points.filter((point) => off(point) < 0.2).sort((a, b) => a[1] - b[1]);
    const touch = touching[touching.length >> 1];
    const [dx, dy] = [touch[0] - roof[0], touch[1] - roof[1]];
    const long = Math.hypot(dx, dy);
    const out = side > 0 ? [dy / long, -dx / long] : [-dy / long, dx / long];
    const start = [touch[0] - (out[0] * 1.5), touch[1] - (out[1] * 1.5)];
    const met = crossing(start, out, FAR_MM + 3);
    return met && met.socket !== null ? [[start[0] + (out[0] * met.head), start[1] + (out[1] * met.head)], [start[0] + (out[0] * met.socket), start[1] + (out[1] * met.socket)]] : null;
  };
  return { front: beside(-1), top: [crown, roof], back: beside(1), rim };
}

/** Neighbouring slices, in millimetres along the axis: one of them alone can be misread. */
export const BESIDE = Object.freeze([-0.8, -0.4, 0, 0.4, 0.8]);
export const besideFrames = (frame) => BESIDE.map((by) => ({ ...frame, centre: frame.centre.map((value, axis) => value + (frame.n[axis] * by)) }));
const AGREE_MM = 1.2;

/** Each space as most of the neighbouring slices show it; `null` where they do not agree. */
export function steadySpaces(block, head, frame, pictures) {
  const all = besideFrames(frame).map((one, i) => measureSpaces(block, head, one, pictures[i]));
  const long = ([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  return Object.fromEntries(['front', 'top', 'back'].map((space) => {
    const seen = all.map((one) => one[space]).filter(Boolean).sort((a, b) => long(a) - long(b));
    const middle = seen[seen.length >> 1];
    const close = seen.filter((one) => Math.abs(long(one) - long(middle)) <= AGREE_MM / 2);
    return [space, close.length >= 3 ? middle : null];
  }));
}

/* ---- finding both without being shown ---- */

const COARSE = 0.6;
const LOOKS = { mm2: [35, 280], long: [11.5, 26], slim: [1.3, 4.5], tall: 1.2 };

/**
 * The whole scan, small enough to look through. Square, so a slice can be read like a block's.
 * Made a few slices at a time; `pause` is waited for in between, so the screen never stands still.
 */
export async function overview(volume, pause = null) {
  const { width, height, depth, uSpacing, vSpacing, nSpacing } = volume.planes.axial;
  const [across, deep] = [width * uSpacing, height * vSpacing];
  const w = Math.ceil(Math.max(across, deep) / COARSE);
  const d = Math.floor(((depth - 1) * nSpacing) / COARSE) + 1;
  const data = new Float32Array(w * w * d);
  for (let k = 0; k < d; k += 12) {
    data.set(sampled(volume, [0, 0, k * COARSE], [w, w, Math.min(12, d - k)], COARSE), k * w * w);
    if (pause) await pause(); // eslint-disable-line no-await-in-loop
  }
  return { data: blurred(data, w, w, d), w, d, across };
}

/**
 * Where the heads may be, best first, for each side of the patient: ovals that stand free,
 * lie well to the side, and go on for some slices.
 */
export function likelyHeads(whole) {
  const greys = greysOf(whole.data);
  const found = SHARES.flatMap((share) => ovalsAt(whole, levelAt(greys, share))).sort((a, b) => b.count - a.count);
  // The same oval at both levels is one head.
  const once = found.filter(({ at }, i) => !found.slice(0, i).some((other) => Math.hypot(...at.map((mm, axis) => mm - other.at[axis])) < 8));
  return { right: once.filter(({ side }) => side === 'right'), left: once.filter(({ side }) => side === 'left') };
}

function ovalsAt(whole, level) {
  const { w, d, across } = whole;
  const tracks = [];
  for (let k = Math.floor(d * 0.3); k < d; k += 1) {
    const slice = filled(whole, k, level);
    eachPiece(slice, w, (cells) => {
      const mm2 = cells.length * COARSE * COARSE;
      if (mm2 < LOOKS.mm2[0] || mm2 > LOOKS.mm2[1]) return;
      const { x, y, xx, yy, xy, n } = spread(cells, w);
      const [mean, off] = [(xx + yy) / 2, Math.hypot((xx - yy) / 2, xy)];
      const [long, short] = [mean + off, Math.max(1e-6, mean - off)].map((value) => 4 * Math.sqrt(value / n) * COARSE);
      if (long < LOOKS.long[0] || long > LOOKS.long[1] || long / short < LOOKS.slim[0] || long / short > LOOKS.slim[1]) return;
      const aside = (x * COARSE) - (across / 2);
      if (Math.abs(aside) < 32) return;
      // A head has its inner end further back; a neck, which leads to one, runs from front to back.
      const lean = ((Math.atan2(2 * xy, xx - yy) / 2) * 180) / Math.PI * (aside < 0 ? 1 : -1); // eslint-disable-line no-mixed-operators
      const like = lean > -12 && lean < 65 ? 1 : 0.4;
      const last = tracks.find((track) => k > track.k && k - track.k <= 3 / COARSE && Math.hypot(track.x - x, track.y - y) < 4 / COARSE);
      if (last) Object.assign(last, { k, x, y, count: last.count + like });
      else tracks.push({ first: k, k, x, y, count: like, side: aside < 0 ? 'right' : 'left' });
    });
  }
  return tracks.filter(({ count }) => count * COARSE >= LOOKS.tall)
    .map(({ first, k, x, y, side, count }) => ({ side, count, at: [x * COARSE, y * COARSE, ((first + k) / 2) * COARSE] }));
}

/** Degrees the axis is turned, inner end to the back counting up, as it is read in axial slices. */
export const turnOf = ([one, other], side) => {
  const [right, left] = one[0] <= other[0] ? [one, other] : [other, one];
  const degrees = (Math.atan2(left[1] - right[1], left[0] - right[0]) * 180) / Math.PI;
  return side === 'left' ? -degrees : degrees;
};

/** Is what was found by looking a condyle in its socket? Someone who pointed at it is not asked. */
export function isJoint({ wide, poles, mm3 }, { top }, side) {
  const turn = turnOf(poles, side);
  const gap = top && Math.hypot(top[0][0] - top[1][0], top[0][1] - top[1][1]);
  return mm3 > 250 && wide >= 12 && wide <= 27 && turn > -12 && turn < 65 && gap > 0.3 && gap < 12;
}
