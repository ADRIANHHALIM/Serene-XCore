import { binned, closeHoles, flood, mainPart, regionAt, rounded, snapToEdge, spread, stableLevel, weakSkin } from './grow.mjs';

/**
 * Finds what a click means and answers how it looks at any tolerance. Runs in a worker,
 * which holds the scan at half resolution; blocks of the full scan are handed in when they
 * are needed, so the scan is not in memory twice.
 *
 * All positions are voxels of the full scan. A block is { data, origin, size }.
 */
export const NEAR_MM = 14; // around the click, for what is too small to be seen at half resolution
const WIDE_NECK = 1.6;
// Shapes that were right had at most 6 % of their skin open in one place, cut ones at least 8 %.
const OPEN = 0.07;
/** A sharp edge almost all around beats a faint one all around. */
const firm = ({ share, contrast, opening }) => contrast * (1 - share) * (opening < OPEN ? 1 : 0.8);
/** Of shapes that are all unsure: sharp enough, not cut off by the block it was looked for in, and then the most of an edge. */
const closest = (all) => {
  const whole = all.filter(({ ends }) => !ends);
  const tries = whole.length ? whole : all;
  const sharp = Math.max(...tries.map(({ contrast }) => contrast));
  return tries.filter(({ contrast }) => contrast >= sharp / 2).reduce((a, b) => (b.share < a.share ? b : a));
};
const NARROW = [{ neckMm: 0.8, mostMm3: 6000 }, { neckMm: 0.3, mostMm3: 1500 }];

export function createSegmenter(spacing, dimensions) {
  let coarse = null;
  let found = null; // { run, block, by, seed, ... } of the last click

  const describe = ({ run, rest, sure }) => {
    // Beyond a few times its size it is no longer the thing that was clicked.
    let last = rest.level;
    while (last < run.last && rest.volume[last + 1] <= rest.volume[rest.level] * 2.5) last += 1;
    return { level: rest.level, first: Math.min(rest.level, run.first + 1), last, sure };
  };

  /** From where the volume rests: the tolerance with the firmest edge, all along the skin. */
  const bestEdge = ({ run, block }, rest) => {
    const most = rest.volume[rest.level] * 4;
    const levels = [];
    for (let level = Math.max(run.first, Math.round(rest.level * 0.7)); level <= run.last && rest.volume[level] <= most; level += 1) levels.push(level);
    const step = Math.max(1, Math.ceil(levels.length / 7));
    const tried = [...new Set([rest.level, ...levels.filter((_, i) => i % step === 0), ...levels.slice(-1)])];
    return tried.map((level) => ({ level, ...weakSkin(block, run, level) })).reduce((a, b) => (firm(b) > firm(a) ? b : a));
  };

  return {
    /** Slabs of the scan, bottom up; the last one completes the coarse copy. */
    slab({ data, z, depth }) {
      const part = binned({ data, size: [dimensions[0], dimensions[1], depth], spacing });
      coarse ??= { data: new Uint16Array(part.size[0] * part.size[1] * Math.floor(dimensions[2] / part.by[2])), size: [part.size[0], part.size[1], Math.floor(dimensions[2] / part.by[2])], spacing: part.spacing, by: part.by };
      coarse.data.set(part.data, Math.round(z / part.by[2]) * part.size[0] * part.size[1]);
    },

    search({ seed, contrast, near }) {
      const step = Math.max(1, contrast / 400);
      const tries = [];
      const add = (one, sides) => {
        const rest = stableLevel(one.run);
        const { level, ...edge } = bestEdge(one, rest);
        // Coming to rest because there is nothing left to fill is not finding an edge.
        const ends = (regionAt(one.block, one.run, level)?.touches ?? 0) >= sides;
        tries.push({ ...one, seed, ...edge, ends, rest: { ...rest, level }, mm3: rest.volume[level], sure: rest.sure && !ends && edge.opening < OPEN });
        return tries.at(-1);
      };
      const small = seed.map((value, axis) => Math.min(coarse.size[axis] - 1, Math.floor(value / coarse.by[axis])));
      const wide = add({ run: flood(coarse, small, { step, neckMm: WIDE_NECK }), block: coarse, by: coarse.by, from: [0, 0, 0] }, 3);
      if (!(wide.sure && wide.mm3 > (WIDE_NECK * 2.5) ** 3)) {
        const block = { data: near.data, size: near.size, spacing };
        const at = seed.map((value, axis) => value - near.origin[axis]);
        NARROW.some(({ neckMm, mostMm3 }) => {
          const one = add({ run: flood(block, at, { step, neckMm, mostMm3 }), block, by: [1, 1, 1], from: near.origin }, 1);
          return one.sure && one.mm3 > (neckMm * 2.5) ** 3;
        });
      }
      // The first that is sure of its edge, else the one that has most of an edge around it.
      found = tries.find((one) => one.sure && one.mm3 > (one.run.neckMm * 2.5) ** 3) || closest(tries);
      return describe(found);
    },

    /** Which block of the full scan is needed to draw the shape at this tolerance. */
    box({ level }) {
      const region = regionAt(found.block, found.run, level);
      if (!region) return null;
      // Here there are far fewer voxels to go through than in the full scan.
      region.mask = closeHoles(region.mask, region.size);
      found.region = region;
      const origin = region.origin.map((value, axis) => found.from[axis] + (value * found.by[axis]));
      return { origin, size: region.size.map((value, axis) => Math.min(value * found.by[axis], dimensions[axis] - origin[axis])) };
    },

    /** The shape itself: its edge comes from the full scan, whatever it was found on. */
    shape({ data, origin, size }) {
      const { region, by, seed } = found;
      const mask = new Uint8Array(size[0] * size[1] * size[2]);
      for (let z = 0, o = 0; z < size[2]; z += 1) for (let y = 0; y < size[1]; y += 1) {
        const row = (Math.min(region.size[1] - 1, Math.floor(y / by[1])) * region.size[0]) + (Math.min(region.size[2] - 1, Math.floor(z / by[2])) * region.size[0] * region.size[1]);
        for (let x = 0; x < size[0]; x += 1, o += 1) mask[o] = region.mask[row + Math.min(region.size[0] - 1, Math.floor(x / by[0]))];
      }
      // At half resolution the shape comes out a little tight: give the edge room to move out.
      const rough = by.some((n) => n > 1);
      const snapped = snapToEdge({ data, size, spacing }, { mask: rough ? spread(mask, size, 1, 1) : mask, origin: [0, 0, 0], size }, { bandMm: rough ? 1 : 0.75 });
      const whole = rounded(snapped, size);
      const at = seed.map((value, axis) => value - origin[axis]);
      return { origin, size, mask: mainPart(whole, size, at[0] + (at[1] * size[0]) + (at[2] * size[0] * size[1])) };
    },
  };
}
