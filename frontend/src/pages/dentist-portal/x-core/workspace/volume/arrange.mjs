import { flatHeight } from './arch.mjs';

/**
 * Where each picture goes. The axial pane keeps the same corner in every layout, so
 * changing layout never makes the eye start over. In the MPR layout the planes are set
 * out like an orthographic drawing, at one scale: coronal under axial, sagittal beside
 * coronal. Borders can be dragged; a layout only supplies the starting proportions.
 */
const MARGIN = 28; // room for side letters on every edge
const GAP = 1;
const LEAST = 0.16;
const clampShare = (share, least = LEAST) => Math.max(least, Math.min(1 - least, share));

const extent = (plane) => [plane.width * plane.uSpacing, plane.height * plane.vSpacing];

/** Screen pixels per millimetre at which a picture just fits. */
export const fitScale = ([w, h], { width, height }, margin = MARGIN) => (
  Math.max(0.01, Math.min((width - (2 * margin)) / w, (height - (2 * margin)) / h))
);

const START = { arch: { top: 0.3, bottom: 0.3, y: 0.54 }, implant: { top: 0.3, bottom: 0.5, y: 0.42 } };

/** Current proportions of a layout: { y, top, bottom }, `top` = `bottom` in MPR. */
export function splitOf(layout, planes, custom) {
  if (layout === 'mpr') {
    const [across, deep] = extent(planes.axial);
    const [, tall] = extent(planes.coronal);
    const x = clampShare(custom?.top ?? across / (across + deep));
    return { y: clampShare(custom?.y ?? clampShare(deep / (deep + tall), 0.24)), top: x, bottom: x };
  }
  const start = START[layout] || START.arch;
  return Object.fromEntries(Object.entries(start).map(([key, value]) => [key, clampShare(custom?.[key] ?? value)]));
}

/**
 * Width of the left picture while a panel stands beside the stage. Opening one must not
 * make the whole screen jump: the left column keeps the width it had, and the right one
 * gives way until it would become the poor relation.
 */
const leftBeside = (share, width, full) => Math.min(share * full, width * Math.max(share, share + ((0.7 - share) / 4)));

/**
 * `beside` is the width an open panel takes from the stage. `rects` and `scales` go by
 * pane id; panes without an entry in `scales` fit themselves. `lines` are the borders in
 * pixels, `shares` the width that proportions are counted in, `roomy` that of the lower right
 * picture with the panel closed.
 */
export function arrangePanes({ layout, panes, volume, size, custom, beside = 0 }) {
  const { planes } = volume;
  const { width, height } = size;
  if (panes.length === 1) return { rects: { [panes[0]]: { left: 0, top: 0, width, height } }, scales: {}, lines: null, roomy: width + beside };
  const full = width + beside - GAP;
  const split = splitOf(layout, planes, custom);
  const upper = Math.max(0, Math.round((height - GAP) * split.y));
  const place = ([topLeft, bottomLeft], total) => {
    const row = (ids, left, top, tall) => ({
      [ids[0]]: { left: 0, top, width: left, height: tall },
      [ids[1]]: { left: left + GAP, top, width: Math.max(0, total - left - GAP), height: tall },
    });
    return { ...row(panes.slice(0, 2), topLeft, 0, upper), ...row(panes.slice(2), bottomLeft, upper + GAP, Math.max(0, height - upper - GAP)) };
  };
  const shared = (rects) => Math.min(...['axial', 'coronal', 'sagittal'].map((id) => fitScale(extent(planes[id]), rects[id])));

  const closed = [split.top, split.bottom].map((share) => Math.round(full * share));
  const widest = Math.round((width - GAP) * (1 - LEAST));
  let lefts = closed;
  if (beside > 0) {
    if (custom) lefts = closed.map((left) => Math.min(left, widest));
    else if (layout === 'mpr') lefts = keepScale(closed, width - GAP, planes, shared(place(closed, width + beside)));
    else lefts = [split.top, split.bottom].map((share) => Math.round(leftBeside(share, width - GAP, full)));
  }
  const rects = place(lefts, width);
  const scales = {};
  if (layout === 'mpr') {
    const scale = shared(rects);
    ['axial', 'coronal', 'sagittal'].forEach((id) => { scales[id] = scale; });
  }
  return { rects, scales, shares: full, lines: { top: lefts[0], bottom: lefts[1], y: upper }, roomy: Math.max(0, full - closed[1]) };
}

/** MPR: hold on to the scale all planes had, as long as both columns can still show it. */
function keepScale([left], width, planes, scale) {
  const [across, deep] = extent(planes.axial);
  const [need, needBeside] = [across, deep].map((mm) => (mm * scale) + (2 * MARGIN));
  const x = need + needBeside <= width ? Math.min(left, width - needBeside) : (width * need) / (need + needBeside);
  return [Math.floor(x), Math.floor(x)];
}

const SECTION_SHOWN_MM = 20; // the jaw itself; panning shows the rest of the section
const SECTION_LEAST_MM = 16; // what may be left of it before the picture gets smaller

/**
 * How many jaw sections fit side by side, always odd so one is in the middle. The number
 * is decided by the room without a panel (`roomy`), so opening one trims the edges of the
 * sections instead of taking sections away or making them smaller.
 */
export function sectionCells(volume, { width, height }, roomy = width) {
  const scale = Math.max(0.01, (height - 44) / flatHeight(volume));
  const cell = Math.max(120, Math.min(SECTION_SHOWN_MM * scale, 320));
  const most = Math.max(1, Math.min(9, Math.floor(width / 100)));
  const fitting = Math.max(1, Math.min(9, most, Math.floor(roomy / cell)));
  const count = fitting % 2 ? fitting : fitting - 1;
  const wide = Math.min(scale, roomy / count / SECTION_SHOWN_MM);
  return { count, scale: Math.min(wide, width / count / SECTION_LEAST_MM) };
}
