import { extractPanoramic, extractSection, fromFlat, toFlat } from '../volume/arch.mjs';
import { cutFrame, extractFrame, intoFrame, outOfFrame, panoramicGeometry, sectionFrame, sliceGeometry } from '../volume/frames.mjs';
import { directionLetters, sliceNumber, stepSlice, TILTED_MM } from '../volume/planes.mjs';
import { filteredImage, FILTERS } from '../volume/radiograph.mjs';
import { extractSlice, indexToWorld, worldToIndex } from '../volume/sourceVolume.mjs';
import { activeArch } from '../state/plan.mjs';
import { toothOfPoint, toothSitesOf } from '../state/workspaceState.mjs';
import { t } from '../strings.id.mjs';

export const VIEWS = Object.freeze({ scan: ['axial', 'coronal', 'sagittal', 'panoramic', 'section', 'cut'], photo: ['photo'] });
/** Longest side of a picture for the assistant: as much as it can make out, and no more. */
const SIDE = 1200;

function sliceView({ volume }, view, place, offsetMm, { thicknessMm = 0, mode }) {
  const plane = volume.planes[view];
  const index = worldToIndex(volume, place);
  const n = stepSlice(plane, Math.round(index[plane.n.axis]), Math.round(offsetMm / plane.nSpacing));
  index[plane.n.axis] = n;
  return {
    ...sliceGeometry(volume, plane, n),
    image: { width: plane.width, height: plane.height, data: extractSlice(volume, plane, n, { thickness: Math.max(1, Math.round(thicknessMm / plane.nSpacing)), mode }) },
    planeId: view, near: (plane.nSpacing / 2) + 1e-6, place: indexToWorld(volume, index), look: { layout: 'mpr' },
    says: { view: t.planes[view], slice: t.sliceOf(sliceNumber(plane, n), plane.depth), sides: plane.labels },
  };
}

function panoramicView(state, place, slab) {
  const { volume } = state;
  const arch = activeArch(state);
  const image = extractPanoramic(volume, arch, { ...state.pano, ...slab });
  return {
    ...panoramicGeometry(volume, arch), image, pixel: [image.uSpacing, image.vSpacing], planeId: null, curved: true, place, look: { layout: 'arch' },
    says: { view: t.planes.pano, sides: volume.orientationKnown ? { left: 'R', right: 'L' } : {} },
  };
}

function sectionView(state, place, offsetMm, slab) {
  const { volume } = state;
  const arch = activeArch(state);
  const flat = toFlat(volume, place);
  const s = Math.max(0, Math.min(arch.length, arch.locate(flat).s + offsetMm));
  const image = extractSection(volume, arch, s, { thicknessMm: state.sections.thicknessMm, ...slab });
  const frame = sectionFrame(volume, arch, s);
  const on = fromFlat(volume, [...arch.at(s).point, flat[2]]);
  return {
    toWorld: (x, y) => outOfFrame(frame, [x, y]), project: (point) => intoFrame(frame, point),
    image, pixel: [image.uSpacing, image.vSpacing], planeId: 'sections', near: 0.6, place: on, look: { layout: 'arch' },
    says: { view: t.planes.sections, toothUpper: toothOfPoint(state, on, 'upper'), toothLower: toothOfPoint(state, on, 'lower'), sides: { left: t.cheek, right: t.tongue } },
  };
}

function cutView({ volume }, { line, directions }, offsetMm, { thicknessMm = 0.6, mode }) {
  const frame = cutFrame(volume, line, directions, offsetMm);
  const image = extractFrame(volume, frame, { thicknessMm, mode });
  const step = Math.min(...volume.spacing);
  return {
    toWorld: (x, y) => outOfFrame(frame, [x, y]), project: (point) => intoFrame(frame, point),
    image, pixel: [step, step], planeId: 'oblique', near: TILTED_MM, place: frame.centre, look: { layout: 'mpr' },
    says: { view: t.planes.oblique, sides: { left: directionLetters(frame.u.map((value) => -value)), right: directionLetters(frame.u), top: directionLetters(frame.v.map((value) => -value)), bottom: directionLetters(frame.v) } },
  };
}

function photoView({ volume }, place, filter) {
  const [cx, cy] = volume.dimensions.map((size) => (size - 1) / 2);
  return {
    toWorld: (x, y) => [x + cx, y + cy, 0], project: ([x, y]) => [x - cx, y - cy, 0],
    image: filteredImage(volume, filter), pixel: [1, 1], planeId: 'image', near: 1, place, look: { filter },
    says: { view: t.planes.image, sides: {} },
  };
}

/**
 * One picture for the assistant, taken from the scan itself and not from the screen, so it
 * can look around while a person goes on working. `toWorld` and `toPixel` lead between the
 * pixels it sees and places in the patient; whatever it draws is measured there.
 */
export function pictureOf(state, { view, place, offsetMm = 0, zoom = 1, brightness = 'auto', cut = null, thicknessMm, projection }) {
  const { volume, presets } = state;
  const filter = volume.flat && FILTERS.includes(brightness) ? brightness : 'none';
  const slab = { ...(thicknessMm ? { thicknessMm } : {}), mode: projection === 'max' ? 'max' : 'mean' };
  const base = (view === 'photo' && photoView(state, place, filter)) || (view === 'panoramic' && panoramicView(state, place, slab)) || (view === 'cut' && cutView(state, cut, offsetMm, slab)) || (view === 'section' && sectionView(state, place, offsetMm, slab)) || sliceView(state, view, place, offsetMm, slab);
  const { image, pixel } = base;
  const whole = [image.width * pixel[0], image.height * pixel[1]];
  const part = whole.map((mm) => mm / zoom);
  const scale = SIDE / Math.max(...part);
  const at = base.project(base.place);
  // Up to the edge of the picture and not beyond it.
  const middle = whole.map((mm, axis) => Math.max(-(mm - part[axis]) / 2, Math.min((mm - part[axis]) / 2, at[axis])));
  const [width, height] = part.map((mm) => Math.round(mm * scale));
  const preset = presets[brightness] ? brightness : 'auto';
  const window = { ...presets[preset], preset, invert: false };
  const crosshair = worldToIndex(volume, base.place);
  // Average tooth widths from the midline: a way to get around, not an identification.
  const teeth = (jaw) => Object.fromEntries(toothSitesOf(state, jaw).map(({ tooth, s }) => [tooth, Math.round(((s - (whole[0] / 2) - middle[0]) * scale) + (width / 2))]).filter(([, x]) => x >= 0 && x <= width));
  return {
    ...base, says: { ...base.says, ...(base.curved && volume.orientationKnown ? { teethAboutAtX: { upper: teeth('upper'), lower: teeth('lower') } } : {}) }, surface: base, width, height, scale, middle, window,
    toWorld: ([x, y]) => base.toWorld(middle[0] + ((x - (width / 2)) / scale), middle[1] + ((y - (height / 2)) / scale)),
    toPixel: (point) => { const [x, y, off] = base.project(point); return [((x - middle[0]) * scale) + (width / 2), ((y - middle[1]) * scale) + (height / 2), off]; },
    look: { ...base.look, crosshair, window, jaw: state.jaw, view: volume.flat || volume.planes[base.planeId] ? { zoom, centre: worldToIndex(volume, base.toWorld(...middle)) } : { zoom: 1, centre: volume.dimensions.map((size) => (size - 1) / 2) } },
  };
}
