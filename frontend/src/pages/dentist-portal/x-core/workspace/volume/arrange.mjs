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

const START = { arch: { top: 0.33, bottom: 0.33, y: 0.54 }, implant: { top: 0.33, bottom: 0.5, y: 0.42 } };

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

/** `rects` and `scales` by pane id; panes without an entry in `scales` fit themselves. */
export function arrangePanes({ layout, panes, volume, size, custom }) {
  const { planes } = volume;
  const { width, height } = size;
  if (panes.length === 1) return { rects: { [panes[0]]: { left: 0, top: 0, width, height } }, scales: {}, split: null };
  const split = splitOf(layout, planes, custom);
  const upper = Math.max(0, Math.round((height - GAP) * split.y));
  const row = (ids, share, top, tall) => {
    const left = Math.max(0, Math.round((width - GAP) * share));
    return {
      [ids[0]]: { left: 0, top, width: left, height: tall },
      [ids[1]]: { left: left + GAP, top, width: Math.max(0, width - left - GAP), height: tall },
    };
  };
  const rects = {
    ...row(panes.slice(0, 2), split.top, 0, upper),
    ...row(panes.slice(2), split.bottom, upper + GAP, Math.max(0, height - upper - GAP)),
  };
  const scales = {};
  if (layout === 'mpr') {
    const shared = Math.min(...['axial', 'coronal', 'sagittal'].map((id) => fitScale(extent(planes[id]), rects[id])));
    ['axial', 'coronal', 'sagittal'].forEach((id) => { scales[id] = shared; });
  }
  return { rects, scales, split };
}

const SECTION_SHOWN_MM = 20; // the jaw itself; panning shows the rest of the section

/** How many jaw sections fit side by side, always odd so one is in the middle. */
export function sectionCells(volume, { width, height }) {
  const scale = Math.max(0.01, (height - 44) / flatHeight(volume));
  const cell = Math.max(120, Math.min(SECTION_SHOWN_MM * scale, 320));
  const fitting = Math.max(1, Math.min(9, Math.floor(width / cell)));
  const count = fitting % 2 ? fitting : fitting - 1;
  return { count, scale: Math.min(scale, width / count / SECTION_SHOWN_MM) };
}
