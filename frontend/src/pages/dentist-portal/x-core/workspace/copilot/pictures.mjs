import { extractPanoramic, extractSection, fromFlat, toFlat } from '../volume/arch.mjs';
import { cutFrame, extractFrame, implantFrames, intoFrame, move, outOfFrame, panoramicGeometry, sectionFrame, sliceGeometry } from '../volume/frames.mjs';
import { lettersIn, sliceNumber, stepSlice, TILTED_MM } from '../volume/planes.mjs';
import { filteredImage, FILTERS } from '../volume/radiograph.mjs';
import { extractSlice, indexToWorld, worldToIndex } from '../volume/sourceVolume.mjs';
import { centreOfJoint, halfOf, JOINT_PANES, planesOf } from '../state/joints.mjs';
import { activeArch } from '../state/plan.mjs';
import { toothOfPoint, toothSitesOf } from '../state/workspaceState.mjs';
import { t } from '../strings.id.mjs';

/** Longest side of a picture for the assistant: as much as it can make out, and no more. */
export const SIDE = 1200;

const back = (direction) => direction.map((value) => -value);
/** A flat picture through the scan at any angle, and the way between it and the patient. */
const onFrame = (frame, image) => ({
  axes: [frame.u, frame.v],
  toWorld: (x, y) => outOfFrame(frame, [x, y]), project: (point) => intoFrame(frame, point), image, pixel: [image.uSpacing, image.vSpacing], place: frame.centre,
});

function slice(view, { volume }, { place, offsetMm }, { thicknessMm = 0, mode }) {
  const plane = volume.planes[view];
  const index = worldToIndex(volume, place);
  const n = stepSlice(plane, Math.round(index[plane.n.axis]), Math.round(offsetMm / plane.nSpacing));
  index[plane.n.axis] = n;
  return {
    ...sliceGeometry(volume, plane, n),
    image: { width: plane.width, height: plane.height, data: extractSlice(volume, plane, n, { thickness: Math.max(1, Math.round(thicknessMm / plane.nSpacing)), mode }) },
    planeId: view, near: (plane.nSpacing / 2) + 1e-6, place: indexToWorld(volume, index), look: { layout: 'mpr', slab: { thicknessMm, mode } },
    says: { view: t.planes[view], slice: t.sliceOf(sliceNumber(plane, n), plane.depth), sides: plane.labels },
  };
}

/**
 * Every way of looking there is, by name. Each gives the picture, how its millimetres relate to
 * the patient, the layout that shows it on the screen, and what it says about itself.
 */
const WAYS = {
  axial: (...given) => slice('axial', ...given),
  coronal: (...given) => slice('coronal', ...given),
  sagittal: (...given) => slice('sagittal', ...given),

  panoramic(state, { place }, slab) {
    const { volume } = state;
    const arch = activeArch(state);
    const image = extractPanoramic(volume, arch, { ...state.pano, ...slab });
    return {
      ...panoramicGeometry(volume, arch), arch, image, pixel: [image.uSpacing, image.vSpacing], planeId: 'pano', curved: true, place, frame: 'pano', look: { layout: 'arch', pano: { ...state.pano, ...slab } },
      says: { view: t.planes.pano, sides: volume.orientationKnown ? { left: 'R', right: 'L' } : {} },
    };
  },

  section(state, { place, offsetMm }, slab) {
    const { volume } = state;
    const arch = activeArch(state);
    const flat = toFlat(volume, place);
    const s = Math.max(0, Math.min(arch.length, arch.locate(flat).s + offsetMm));
    const on = fromFlat(volume, [...arch.at(s).point, flat[2]]);
    return {
      ...onFrame(sectionFrame(volume, arch, s), extractSection(volume, arch, s, { thicknessMm: state.sections.thicknessMm, ...slab })), planeId: 'sections', near: 0.6, place: on, frame: 'sections', look: { layout: 'arch', sections: { ...state.sections, ...(slab.thicknessMm ? { thicknessMm: slab.thicknessMm } : {}) } },
      says: { view: t.planes.sections, toothUpper: toothOfPoint(state, on, 'upper'), toothLower: toothOfPoint(state, on, 'lower'), sides: { left: t.cheek, right: t.tongue } },
    };
  },

  cut({ volume }, { cut: { line, directions }, offsetMm }, { thicknessMm = 0.6, mode }) {
    const frame = cutFrame(volume, line, directions, offsetMm);
    return {
      ...onFrame(frame, extractFrame(volume, frame, { thicknessMm, mode })), planeId: 'oblique', near: TILTED_MM, look: { layout: 'mpr' },
      says: { view: t.planes.oblique, sides: Object.fromEntries(Object.entries({ left: back(frame.u), right: frame.u, top: back(frame.v), bottom: frame.v }).map(([edge, way]) => [edge, lettersIn(volume, way)])) },
    };
  },

  across: (...given) => own('across', ...given),
  along: (...given) => own('along', ...given),

  photo({ volume }, { place, filter }) {
    const [cx, cy] = volume.dimensions.map((size) => (size - 1) / 2);
    return {
      toWorld: (x, y) => [x + cx, y + cy, 0], project: ([x, y]) => [x - cx, y - cy, 0],
      image: filteredImage(volume, filter), pixel: [1, 1], planeId: 'image', near: 1, place, look: { filter },
      says: { view: t.planes.image, sides: {} },
    };
  },
};
/** The solid scan is a way of looking as well, but no picture that places can be read from. */
export const VIEWS = Object.freeze({ scan: [...Object.keys(WAYS).filter((view) => view !== 'photo'), 'volume'], photo: ['photo'] });

/** The two planes made for an implant or a jaw joint: over it, and along it. */
function own(view, state, { about, offsetMm }, slab) {
  const { volume } = state;
  const isJoint = about.kind === 'joint';
  const side = isJoint && halfOf(volume, centreOfJoint(about));
  const base = (isJoint ? planesOf(volume, about) : implantFrames(volume, activeArch(state), { collar: about.points[0], apex: about.points[1] }))[view];
  const frame = { ...base, centre: move(base.centre, base.n, offsetMm) };
  const planeId = isJoint ? JOINT_PANES[side][view === 'across' ? 0 : 1] : view;
  const across = isJoint ? [t.joint.front, t.joint.back] : [t.cheek, t.tongue];
  const along = isJoint ? [t.joint.outside, t.joint.inside] : [lettersIn(volume, back(frame.u)), lettersIn(volume, frame.u)];
  const [left, right] = view === 'across' ? across : (side === 'left' && along.reverse()) || along;
  return { ...onFrame(frame, extractFrame(volume, frame, slab)), planeId, near: 0.6, frame: isJoint ? 'joint' : 'aligned', look: { layout: isJoint ? 'tmj' : 'implant', id: about.id }, says: { view: t.planes[planeId], sides: { left, right } } };
}

/** The same case with another line of the jaw. */
export const withLine = (state, line) => (line ? { ...state, objects: [...state.objects.filter(({ kind }) => kind !== 'arch'), line] } : state);

/**
 * One picture for the assistant, taken from the scan itself and not from the screen, so it
 * can look around while a person goes on working. `toWorld` and `toPixel` lead between the
 * pixels it sees and places in the patient; whatever it draws is measured there.
 */
export function pictureOf(given, { view, jawLine = null, offsetMm = 0, zoom = 1, brightness = 'auto', thicknessMm, projection, ...taking }) {
  const state = withLine(given, jawLine);
  const { volume, presets } = state;
  const filter = volume.flat && FILTERS.includes(brightness) ? brightness : 'none';
  const { image, ...base } = WAYS[view](state, { offsetMm, filter, ...taking }, { ...(thicknessMm ? { thicknessMm } : {}), mode: projection === 'max' ? 'max' : 'mean' });
  const { pixel } = base;
  const whole = [image.width * pixel[0], image.height * pixel[1]];
  const part = whole.map((mm) => mm / zoom);
  const scale = SIDE / Math.max(...part);
  const at = base.project(base.place);
  // Up to the edge of the picture and not beyond it.
  const middle = whole.map((mm, axis) => Math.max(-(mm - part[axis]) / 2, Math.min((mm - part[axis]) / 2, at[axis])));
  const [width, height] = part.map((mm) => Math.round(mm * scale));
  const preset = presets[brightness] ? brightness : 'auto';
  const window = typeof brightness === 'object' ? { ...brightness, preset: null, invert: false } : { ...presets[preset], preset, invert: false };
  const crosshair = worldToIndex(volume, base.place);
  // Average tooth widths from the midline: a way to get around, not an identification.
  const teeth = (jaw) => Object.fromEntries(toothSitesOf(state, jaw).map(({ tooth, s }) => [tooth, Math.round(((s - (whole[0] / 2) - middle[0]) * scale) + (width / 2))]).filter(([, x]) => x >= 0 && x <= width));
  return {
    ...base, image, says: { ...base.says, ...(base.curved && volume.orientationKnown ? { teethAboutAtX: { upper: teeth('upper'), lower: teeth('lower') } } : {}) }, surface: { ...base, image }, width, height, scale, middle, window,
    toWorld: ([x, y]) => base.toWorld(middle[0] + ((x - (width / 2)) / scale), middle[1] + ((y - (height / 2)) / scale)),
    toPixel: (point) => { const [x, y, off] = base.project(point); return [((x - middle[0]) * scale) + (width / 2), ((y - middle[1]) * scale) + (height / 2), off]; },
    look: { ...base.look, crosshair, window, jaw: state.jaw, ...(base.frame ? { frames: { ...state.frames, [base.frame]: { zoom, x: middle[0], y: middle[1] } } } : {}), view: volume.flat || volume.planes[base.planeId] ? { zoom, centre: worldToIndex(volume, base.toWorld(...middle)) } : { zoom: 1, centre: volume.dimensions.map((size) => (size - 1) / 2) } },
  };
}
