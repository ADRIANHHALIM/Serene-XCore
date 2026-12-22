import { indexToPlane, planeToIndex } from './planes.mjs';

/**
 * Lays the three planes out like an orthographic drawing: coronal sits under axial and
 * shares its left-right axis, sagittal sits beside coronal and shares its height. All
 * three are drawn at one scale around one centre, so a structure lines up from pane to
 * pane and a length looks equally long everywhere. Tracks follow the shape of the scan;
 * a flat scan gets a flat row instead of an empty square.
 */
const MARGIN = 28; // room for side letters on every edge
const MIN_SHARE = 0.24;
const clampShare = (share) => Math.max(MIN_SHARE, Math.min(1 - MIN_SHARE, share));

const extent = (plane) => [plane.width * plane.uSpacing, plane.height * plane.vSpacing];
const fit = ([w, h], width, height) => Math.max(0.01, Math.min((width - (2 * MARGIN)) / w, (height - (2 * MARGIN)) / h));

/** `scale` is screen pixels per millimetre at zoom 1. */
export function arrangePanes(planes, panes, { width, height }, gap = 1) {
  if (panes.length === 1) {
    const plane = planes[panes[0]];
    return { columns: null, rows: null, scale: plane ? fit(extent(plane), width, height) : 1 };
  }
  const [across, deep] = extent(planes.axial);
  const [, tall] = extent(planes.coronal);
  const left = clampShare(across / (across + deep));
  const upper = clampShare(deep / (deep + tall));
  const columns = [(width - gap) * left, (width - gap) * (1 - left)];
  const rows = [(height - gap) * upper, (height - gap) * (1 - upper)];
  return {
    columns,
    rows,
    scale: Math.min(
      fit([across, deep], columns[0], rows[0]),
      fit([across, tall], columns[0], rows[1]),
      fit([deep, tall], columns[1], rows[1]),
    ),
  };
}

/** Maps between pane pixels and voxels for one plane of the shared view. */
export function paneProjection(plane, { width, height }, scale, centre) {
  const sx = plane.uSpacing * scale;
  const sy = plane.vSpacing * scale;
  const middle = indexToPlane(plane, centre);
  const left = (width / 2) - ((middle.u + 0.5) * sx);
  const top = (height / 2) - ((middle.v + 0.5) * sy);
  return {
    scale,
    sx,
    sy,
    left,
    top,
    toScreen: (index) => {
      const { u, v } = indexToPlane(plane, index);
      return [left + ((u + 0.5) * sx), top + ((v + 0.5) * sy)];
    },
    toIndex: (x, y, n) => planeToIndex(plane, ((x - left) / sx) - 0.5, ((y - top) / sy) - 0.5, n),
  };
}
