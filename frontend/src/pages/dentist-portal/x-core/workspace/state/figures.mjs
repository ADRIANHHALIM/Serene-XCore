import { conditionOf } from './dentalCodes.mjs';
import { measure } from './measurements.mjs';
import { activeArch, archObject, assessImplant } from './plan.mjs';
import { openMatters } from './guidance.mjs';
import { applyLook, archPosition, crosshairWorld, toothOfPoint } from './workspaceState.mjs';
import { flatHeight, toFlat, SECTION_WIDTH_MM } from '../volume/arch.mjs';
import { fitScale } from '../volume/arrange.mjs';
import { implantFrames, intoFrame, sectionFrame } from '../volume/frames.mjs';
import { indexToPlane, PLANE_IDS, planeToIndex, sliceNumber, TILTED_MM } from '../volume/planes.mjs';
import { isAbout } from '../volume/radiograph.mjs';
import { cornersOf, widestPlane } from '../volume/mask.mjs';
import { worldToIndex } from '../volume/sourceVolume.mjs';
import { inOrder, seenFromHere } from './compared.mjs';
import { halfOf, jointAt, JOINT_PANES, jointPane, planesOf, readingOf } from './joints.mjs';
import { matterText, scaleText } from '../describe.mjs';
import { formatMeasurement, formatMm, formatNumber, t } from '../strings.id.mjs';

/**
 * The pictures of the report, chosen from the case itself: one for every plane in which
 * something was drawn, close enough to read, one for every implant, and those a person
 * saved. Each shows one plane, large, with numbers whose words stand beside the picture.
 *
 * `{ id, title, teeth, size, parts, objects, text }`, where a part is what changes in the
 * state of the workspace to draw it, and `objects` are those the picture gives a number.
 */
export const PAGE_WIDTH = 604; // the text column of an A4 page with margins of 3 and 2 cm
const NEAR = 0.6;
// Two pictures with their words fit on a page.
const PLANE_SIZE = { width: PAGE_WIDTH, height: 372 };
const SECTION_SIZE = { width: 298, height: 372 };
const GAP = 8;
const HALF = { width: (PAGE_WIDTH - GAP) / 2, height: 330 };
const THIRD = { width: (PAGE_WIDTH - (2 * GAP)) / 3, height: 200 };
const copy = t.report;

const extent = (points) => [0, 1].map((axis) => {
  const values = points.map((point) => point[axis]);
  return { middle: (Math.min(...values) + Math.max(...values)) / 2, span: Math.max(...values) - Math.min(...values) };
});
/** Middle of the picture, moved as little as needed to have no empty edge. */
const within = (middle, shown, whole) => { const spare = Math.max(0, (whole - shown) / 2); return Math.max(-spare, Math.min(spare, middle)); };
/** What a picture on paper leaves out, and how finely it is drawn. */
export const ON_PAPER = Object.freeze({ selectedId: null, tool: 'select', draft: null, calibrating: null, hiddenIds: [], crosshairVisible: false, slab: { thicknessMm: 0, mode: 'mean' }, density: 2.4 });
const teethOf = (objects) => [...new Set(objects.map(({ tooth }) => tooth).filter(Boolean))].sort();
const regionOf = (state, object) => object.tooth || toothOfPoint(state, object.points[0]);
const isDrawn = ({ kind }) => !['implant', 'nerve', 'arch', 'keyview', 'joint'].includes(kind);
const JOINT_SIZE = { width: HALF.width, height: 236 };

/** The plane an object lies in, or null when the curve or implant it was drawn on has moved. */
function homeOf(state, object) {
  const { volume, objects } = state;
  const { points, planeId } = object;
  if (object.kind === 'segment') {
    const widest = widestPlane(object.mask, volume, points[0]);
    const at = Math.round(worldToIndex(volume, points[0])[volume.planes[widest].n.axis]);
    return { key: `${widest} ${at}`, planeId: widest, at };
  }
  if (planeId === 'oblique') {
    // Drawn while comparing, so a little tilted: it is shown on the slice it lies along.
    const [flattest] = PLANE_IDS.map((id) => {
      const { axis } = volume.planes[id].n;
      const n = points.map((point) => worldToIndex(volume, point)[axis]);
      const [low, high] = [Math.min(...n), Math.max(...n)];
      return { id, at: Math.round((low + high) / 2), off: ((high - low) / 2) * volume.planes[id].nSpacing };
    }).sort((a, b) => a.off - b.off);
    return flattest.off <= TILTED_MM ? { key: `${flattest.id} ${flattest.at}`, planeId: flattest.id, at: flattest.at } : null;
  }
  if (PLANE_IDS.includes(planeId)) {
    const plane = volume.planes[planeId];
    const n = points.map((point) => worldToIndex(volume, point)[plane.n.axis]);
    const at = Math.round(n[0]);
    return n.every((value) => Math.abs(value - at) * plane.nSpacing <= (plane.nSpacing / 2) + 1e-6) ? { key: `${planeId} ${at}`, planeId, at } : null;
  }
  const onJoint = jointPane(planeId);
  if (onJoint) {
    // Any slice beside the middle one will do, as long as all of it lies in that slice.
    const joint = jointAt(state, onJoint.side);
    const off = joint && points.map((point) => intoFrame(planesOf(volume, joint)[onJoint.cut], point)[2]);
    if (!off || Math.max(...off) - Math.min(...off) > NEAR) return null;
    const shift = Math.round(off[0] * 4) / 4;
    return { key: `${planeId} ${shift}`, planeId: 'joint', at: joint, pane: planeId, shift };
  }
  const arch = activeArch(state);
  if (!arch) return null;
  if (planeId === 'sections') {
    const { s } = arch.locate(toFlat(volume, points[0]));
    const frame = sectionFrame(volume, arch, s);
    return points.every((point) => Math.abs(intoFrame(frame, point)[2]) <= NEAR) ? { key: null, planeId, at: s, frame } : null;
  }
  const implant = objects.find((o) => o.kind === 'implant' && points.every((point) => Math.abs(intoFrame(implantFrames(volume, arch, { collar: o.points[0], apex: o.points[1] })[planeId], point)[2]) <= NEAR));
  return implant ? { key: implant.id, planeId: 'implant', at: implant } : null;
}

function planeFigure(state, { planeId, at }, objects) {
  const { volume } = state;
  const plane = volume.planes[planeId];
  const whole = [plane.width * plane.uSpacing, plane.height * plane.vSpacing];
  const flat = objects.flatMap((object) => (object.kind === 'segment' ? cornersOf(object.mask, volume) : object.points)).map((point) => { const { u, v } = indexToPlane(plane, worldToIndex(volume, point)); return [u * plane.uSpacing, v * plane.vSpacing]; });
  const [x, y] = extent(flat);
  const fit = fitScale(whole, PLANE_SIZE);
  // Enough of the surroundings to see where it is: at least 60 mm across.
  const perMm = Math.max(fit, Math.min(PLANE_SIZE.width / Math.max(60, x.span * 1.9), PLANE_SIZE.height / Math.max(42, y.span * 1.7)));
  const middle = [x, y].map(({ middle: m }, axis) => (whole[axis] / 2) + within(m - (whole[axis] / 2), [PLANE_SIZE.width, PLANE_SIZE.height][axis] / perMm, whole[axis]));
  const spot = planeToIndex(plane, middle[0] / plane.uSpacing, middle[1] / plane.vSpacing, at);
  const crosshair = [...worldToIndex(volume, objects[0].points[0])];
  crosshair[plane.n.axis] = at;
  return {
    title: `${t.planes[planeId]}, ${copy.slice(sliceNumber(plane, at), plane.depth)}`,
    size: PLANE_SIZE,
    parts: [{ layout: 'mpr', maximized: planeId, crosshair, view: { zoom: perMm / fit, centre: spot } }],
  };
}

function sectionFigure(state, { at, frame }, objects) {
  const { volume } = state;
  const tall = flatHeight(volume);
  const [x, y] = extent(objects.flatMap(({ points }) => points).map((point) => intoFrame(frame, point)));
  const perMm = Math.max(SECTION_SIZE.height / tall, Math.min(SECTION_SIZE.width / Math.max(24, x.span * 1.6), SECTION_SIZE.height / Math.max(32, y.span * 1.5)));
  const spot = [within(x.middle, SECTION_SIZE.width / perMm, SECTION_WIDTH_MM), within(y.middle, SECTION_SIZE.height / perMm, tall)];
  return {
    title: copy.section(regionOf(state, objects[0])),
    size: SECTION_SIZE,
    clean: true,
    parts: [{ layout: 'arch', maximized: 'sections', crosshair: worldToIndex(volume, objects[0].points[0]), single: perMm, frames: { ...state.frames, sections: { zoom: 1, x: spot[0], y: spot[1] } } }],
    at,
  };
}

/** What was worked out for an implant, in sentences; what was not is said as well. */
function implantText(state, implant) {
  const about = isAbout(state.volume);
  const { checks } = assessImplant(state, implant);
  const judged = checks.filter(({ id }) => id !== 'bone').map(({ id, verdict, value }) => {
    if (value === null || verdict === 'open') return copy.unjudged[id] || `${t.checks[id]}: ${t.verdicts[verdict].toLowerCase()}`;
    const limit = { nerve: state.limits.nerveMm, implant: state.limits.implantMm }[id];
    return `${copy.gapTo[id] || t.checks[id]} ${formatMm(value, about)}${verdict === 'fail' && limit ? `, ${copy.under(formatNumber(limit, 0))}` : ''}`;
  });
  return [`${t.implantSize(implant.diameter, implant.length)}`, ...judged, implant.boneChecked ? copy.boneSeen : copy.boneOpen, implant.label, !/simulasi/i.test(implant.label) && copy.simulated].filter(Boolean).map((part) => part.replace(/\.$/, '')).join('. ').concat('.');
}

const implantFigure = (state, implant, objects) => {
  const frames = { ...state.frames, aligned: { zoom: 1.25, x: 0, y: 0 } };
  return {
    title: copy.implantViews(implant.tooth),
    size: { width: PAGE_WIDTH, height: 340 },
    parts: ['across', 'along'].map((maximized) => ({ layout: 'implant', maximized, shownImplant: implant.id, frames })),
    objects,
    implant,
    text: implantText(state, implant),
  };
};

/** One picture on a plane of a joint, for what was drawn beside its middle. */
const besideJoint = (state, { pane, shift }, objects) => ({
  id: objects[0].id, title: `${t.planes[pane]}, ${shift > 0 ? '+' : '−'}${formatMm(Math.abs(shift))}`, teeth: teethOf(objects), objects, size: { width: 420, height: 332 },
  parts: [{ layout: 'tmj', maximized: pane, jointShift: shift, frames: { ...state.frames, joint: { zoom: 1, x: 0, y: 0 } } }],
});

/** Both joints side by side as on the screen: across the condyle above, along it below. */
function jointFigure(state, joints, on) {
  const sides = ['right', 'left'].filter((side) => jointAt(state, side));
  const known = state.volume.orientationKnown;
  const frames = { ...state.frames, joint: { zoom: 1.2, x: 0, y: 0 } };
  const parts = [0, 1].flatMap((row) => sides.map((side) => ({ layout: 'tmj', maximized: JOINT_PANES[side][row], frames })));
  return {
    id: 'joints', title: sides.length > 1 ? copy.joints.both(known) : copy.joints.one(t.joint.side(sides[0], known)), teeth: teethOf(on), objects: [...joints, ...on],
    size: JOINT_SIZE, tiled: true, rows: sides.length > 1 ? 2 : 1, parts,
    text: [joints.every(({ checked }) => checked) ? copy.joints.seen : copy.joints.unseen, joints.some((joint) => readingOf(state.volume, joint).where) && copy.joints.where].filter(Boolean).join(' '),
  };
}

function overview(state, loose) {
  const { volume } = state;
  const arch = activeArch(state);
  const text = loose.map((object) => { const { title, text: value } = findingOf(object, volume); return [title, value].filter(Boolean).join(': '); }).join('. ');
  if (!arch) return null;
  const perMm = (PAGE_WIDTH - 20) / arch.length;
  return {
    id: 'pano',
    teeth: teethOf(loose),
    title: archObject(state) ? copy.pano : copy.panoProposed,
    size: { width: PAGE_WIDTH, height: Math.min(440, Math.round((flatHeight(volume) * perMm) + 74)) },
    parts: [{ layout: 'arch', maximized: 'pano', frames: { ...state.frames, pano: { zoom: 1, x: 0, y: 0 } } }],
    objects: [],
    text: text && copy.moved(text),
  };
}

/** A view a person saved, reduced to the one plane it was about. */
function savedFigure(state, view) {
  const look = applyLook(state, view.look || {});
  const pane = look.maximized || { mpr: 'axial', arch: 'sections', implant: null, volume: 'volume' }[look.layout];
  if (!pane) return null;
  const image = pane === 'volume' ? view.look?.volumeImage : null;
  if (pane === 'volume' && !image) return null;
  const { layout, crosshair, window, slab, view: zoomed, frames, pano, sections, jaw } = look;
  return {
    pane,
    size: pane === 'sections' ? SECTION_SIZE : { ...PLANE_SIZE, height: pane === 'pano' ? 260 : PLANE_SIZE.height },
    parts: [{ layout, maximized: pane, crosshair, window, slab, view: zoomed, frames, pano, sections, jaw, volumeImage: image, ...(pane === 'sections' ? { single: SECTION_SIZE.height / Math.min(flatHeight(state.volume), 60) } : {}) }],
    look,
  };
}

const wholePicture = ({ dimensions }) => ({ zoom: 1, centre: [(dimensions[0] - 1) / 2, (dimensions[1] - 1) / 2, 0] });

/** The slice on which both can be shown, or null when they were not measured on one. */
function sharedHome(state, { here }) {
  const home = homeOf(state, here);
  if (home && PLANE_IDS.includes(home.planeId)) return home;
  return here.kind === 'segment' ? null : homeOf(state, { ...here, planeId: 'oblique' });
}

/**
 * The same place at both examinations, side by side and equally large, the older one on
 * the left. Each shows its own measurement under one number.
 */
function pairFigure(state, compared, { home, pairs }) {
  const { volume } = state;
  const plane = volume.planes[home.planeId];
  const whole = [plane.width * plane.uSpacing, plane.height * plane.vSpacing];
  const spots = (object, own) => (object.kind === 'segment' ? cornersOf(object.mask, own) : object.points);
  const mine = pairs.flatMap(({ here }) => spots(here, volume));
  const theirs = pairs.map(({ there }) => seenFromHere(compared, spots(there, compared.far.state.volume)));
  const [x, y] = extent([...mine, ...theirs.flat()].map((point) => { const { u, v } = indexToPlane(plane, worldToIndex(volume, point)); return [u * plane.uSpacing, v * plane.vSpacing]; }));
  const fit = fitScale(whole, HALF);
  const perMm = Math.max(fit, Math.min(HALF.width / Math.max(40, x.span * 1.9), HALF.height / Math.max(44, y.span * 1.7)));
  const middle = [x, y].map(({ middle: m }, axis) => (whole[axis] / 2) + within(m - (whole[axis] / 2), [HALF.width, HALF.height][axis] / perMm, whole[axis]));
  const view = { zoom: perMm / fit, centre: planeToIndex(plane, middle[0] / plane.uSpacing, middle[1] / plane.vSpacing, home.at) };
  const at = (n) => { const crosshair = [...worldToIndex(volume, mine[0])]; crosshair[plane.n.axis] = n; return crosshair; };
  // Measured by itself it may lie a slice or two further on; that slice is the one to show.
  const depth = theirs[0].map((point) => worldToIndex(volume, point)[plane.n.axis]);
  const own = pairs[0].there.kind === 'segment' ? home.at : Math.round((Math.min(...depth) + Math.max(...depth)) / 2);
  const part = (side, n) => ({ side, layout: 'mpr', maximized: home.planeId, crosshair: at(Math.max(0, Math.min(plane.depth - 1, n))), view, size: HALF });
  return {
    id: `pair-${pairs[0].id}`,
    title: `${t.planes[home.planeId]}, ${copy.compared.sides(...inOrder(compared, compared.dates.here, compared.dates.there))}`,
    teeth: teethOf(pairs.map(({ here }) => here)), objects: pairs.map(({ here }) => here), pairs,
    size: HALF, parts: inOrder(compared, part('here', home.at), part('there', own)),
  };
}

/** Two radiographs side by side. What was measured has its number from the picture itself. */
function photoPair(state, compared) {
  const [width, height] = state.orientation.rotation % 180 ? [state.volume.dimensions[1], state.volume.dimensions[0]] : state.volume.dimensions;
  const size = { width: HALF.width, height: Math.min(420, Math.round((HALF.width * height) / width)) };
  const part = (side) => ({ side, layout: 'image', view: wholePicture(state.volume), tight: true, size });
  return {
    id: 'pair-image', title: `${copy.pictureKinds[state.volume.modality] || copy.picture}, ${copy.compared.sides(...inOrder(compared, compared.dates.here, compared.dates.there))}`,
    teeth: [], objects: [], pairs: compared.pairs, size, parts: inOrder(compared, part('here'), part('there')),
  };
}

/** A view of both examinations that a person saved while comparing. */
function savedPair(state, compared, view) {
  const { compare, maximized, crosshair, view: zoomed, slab } = view.look;
  if (compared?.id !== compare.exam) return null;
  const { flat } = state.volume;
  const planes = flat ? ['image'] : PLANE_IDS.filter((id) => id === maximized);
  const shown = planes.length ? planes : PLANE_IDS;
  const [older, newer] = inOrder(compared, compared.dates.here, compared.dates.there);
  const aspect = flat ? state.volume.dimensions[1] / state.volume.dimensions[0] : null;
  const one = compare.stacked ? { width: PAGE_WIDTH, height: flat ? Math.min(440, Math.round(PAGE_WIDTH * aspect)) : PLANE_SIZE.height } : { width: HALF.width, height: flat ? Math.min(420, Math.round(HALF.width * aspect)) : HALF.height };
  const size = shown.length > 1 ? THIRD : one;
  const part = (side) => (id) => ({ side, layout: flat ? 'image' : 'mpr', maximized: flat ? undefined : id, crosshair, view: zoomed, slab, size });
  const parts = compare.stacked ? shown.map(part('over')) : inOrder(compared, 'here', 'there').flatMap((side) => shown.map(part(side)));
  const how = (compare.stacked && copy.compared.stacked) || (shown.length > 1 ? copy.compared.rows : copy.compared.sides);
  const names = flat ? t.planes.image : shown.map((id) => t.planes[id]).join(', ');
  return { id: view.id, title: [view.label, `${names}. ${how(older, newer)}`].filter(Boolean).join('. '), teeth: [], objects: [], size, parts, rows: compare.stacked || shown.length === 1 ? 1 : 2 };
}
const savedPairs = (state, compared) => state.objects.filter((o) => o.kind === 'keyview' && o.look?.compare).map((view) => savedPair(state, compared, view)).filter(Boolean);

/** `compared`: another examination the report speaks of as well, from `comparedOf`. */
export function planFigures(state, compared = null) {
  const { volume, objects } = state;
  if (volume.flat) {
    const drawn = objects.filter(isDrawn);
    const [width, height] = state.orientation.rotation % 180 ? [volume.dimensions[1], volume.dimensions[0]] : volume.dimensions;
    const wide = Math.min(PAGE_WIDTH, (560 * width) / height);
    const implants = objects.filter((o) => o.kind === 'implant');
    return numbered([{
      id: 'image', title: copy.pictureKinds[volume.modality] || copy.picture, teeth: teethOf(objects), objects: drawn,
      size: { width: Math.round(wide), height: Math.round((wide * height) / width) },
      parts: [{ view: { zoom: 1, centre: [(volume.dimensions[0] - 1) / 2, (volume.dimensions[1] - 1) / 2, 0] }, tight: true }],
      text: implants.map((implant) => `${[t.kinds.implant, implant.tooth].filter(Boolean).join(' ')}: ${implantText(state, implant)}`).join('\n'),
    }, compared?.pairs.length && photoPair(state, compared), ...savedPairs(state, compared)].filter(Boolean), state);
  }

  // What both examinations have is shown on both, and not once more by itself.
  const beside = [];
  (compared?.pairs || []).forEach((pair) => {
    const home = sharedHome(state, pair);
    if (!home) return;
    const same = beside.find((group) => group.home.key === home.key);
    if (same) same.pairs.push(pair);
    else beside.push({ home, pairs: [pair] });
  });
  const paired = new Set(beside.flatMap(({ pairs }) => pairs.map(({ here }) => here)));
  const drawn = objects.filter((object) => isDrawn(object) && !paired.has(object));

  const groups = [];
  const loose = [];
  drawn.forEach((object) => {
    const home = homeOf(state, object);
    if (!home) { loose.push(object); return; }
    const same = groups.find((group) => group.home.planeId === home.planeId && (home.planeId === 'sections' ? Math.abs(group.home.at - home.at) <= NEAR : group.home.key === home.key));
    if (same) same.objects.push(object);
    else groups.push({ home, objects: [object] });
  });

  const whole = overview(state, loose);
  const joints = objects.filter((o) => o.kind === 'joint').sort((a, b) => (halfOf(volume, a.points[0]) === 'right' ? 0 : 1) - (halfOf(volume, b.points[0]) === 'right' ? 0 : 1));
  const onJoints = groups.filter(({ home }) => home.planeId === 'joint');
  const middle = onJoints.filter(({ home }) => Math.abs(home.shift) <= NEAR).flatMap((group) => group.objects);
  const both = joints.length > 0 ? jointFigure(state, joints, middle) : null;
  const figures = groups.filter(({ home }) => !['implant', 'joint'].includes(home.planeId)).map((group) => ({
    id: group.objects[0].id, home: group.home, teeth: teethOf(group.objects), objects: group.objects,
    ...(group.home.planeId === 'sections' ? sectionFigure : planeFigure)(state, group.home, group.objects),
  }));
  objects.filter((o) => o.kind === 'keyview' && !o.look?.compare).forEach((view) => {
    if (both && view.look?.layout === 'tmj' && (!view.look.maximized || jointPane(view.look.maximized))) {
      // The joints are in the report as they are; what a person called that view is their title.
      if (view.label && !both.named) { both.title = `${view.label}. ${both.title}`; both.named = true; }
      return;
    }
    const saved = savedFigure(state, view);
    if (!saved) return;
    // A saved view of a plane that already has its picture gives that picture its name.
    const shows = ({ home }) => {
      if (home.planeId === 'sections') return saved.look.layout === 'arch' && Math.abs((archPosition(saved.look)?.s ?? Infinity) - home.at) <= NEAR;
      return Math.round(saved.look.crosshair[volume.planes[home.planeId].n.axis]) === home.at;
    };
    // The jaw as a whole is already there: that is what such a view is about.
    const known = figures.find((figure) => figure.home && shows(figure)) || (saved.look.layout === 'arch' && !saved.look.maximized && whole && !whole.named ? whole : null);
    if (known) { if (view.label && !known.named) { known.title = `${view.label}. ${known.title}`; known.named = true; } return; }
    const place = saved.pane === 'sections' ? copy.section(toothOfPoint(saved.look, crosshairWorld(saved.look))) : t.planes[saved.pane];
    figures.push({ id: view.id, title: view.label ? `${view.label}. ${place}` : place, teeth: [], objects: [], size: saved.size, parts: saved.parts });
  });
  objects.filter((o) => o.kind === 'implant').forEach((implant) => {
    const on = groups.find(({ home }) => home.planeId === 'implant' && home.at.id === implant.id);
    figures.push({ id: implant.id, teeth: implant.tooth ? [implant.tooth] : [], ...implantFigure(state, implant, on?.objects || []) });
  });
  const asideJoints = onJoints.filter(({ home }) => Math.abs(home.shift) > NEAR).map((group) => besideJoint(state, group.home, group.objects));
  return numbered([whole, ...beside.map((group) => pairFigure(state, compared, group)), ...savedPairs(state, compared), both, ...asideJoints, ...figures].filter(Boolean), state);
}

/**
 * What is drawn on a picture: its own objects and the canals to judge them by. Implants have
 * pictures of their own; over a measurement they would cover what was measured.
 */
export const drawnOn = ({ objects: own, pairs = [], parts }, objects) => {
  // Beside another examination only what both have: a canal on one of them would look new.
  if (parts[0].side) return pairs.map(({ here }) => here);
  const plan = parts.some(({ maximized }) => ['pano', 'across', 'along', undefined].includes(maximized));
  return objects.filter((object) => own.includes(object) || ['nerve', 'arch'].includes(object.kind) || (plan && ['implant', 'segment'].includes(object.kind)));
};

/** Numbers run through the whole report, so "3" is one thing on every page. */
const numbered = (figures, state) => renumbered(figures.map(({ home, named, implant, at, ...figure }) => ({
  text: '', clean: false, ...figure, findings: figure.objects.map((object) => ({ object, ...findingOf(object, state.volume) })),
})));

/** Without the pictures left out the numbers still run on. A pair has one number for both. */
export function renumbered(figures) {
  let next = 0;
  const all = {};
  figures.forEach(({ objects }) => objects.forEach(({ id }) => { next += 1; all[id] = next; }));
  const some = (entries) => Object.fromEntries(entries.filter(([, number]) => number));
  return figures.map((figure) => ({
    ...figure,
    numbers: some([...figure.objects, ...(figure.pairs || []).map(({ here }) => here)].map(({ id }) => [id, all[id]])),
    numbersThere: some((figure.pairs || []).map(({ here, there }) => [there.id, all[here.id]])),
  }));
}

/** An object in words: what it is, and what was measured or noted. */
export function findingOf(object, volume) {
  const condition = conditionOf(object.condition)?.name || '';
  const teeth = object.tooth ? [object.tooth] : [];
  if (['arrow', 'text', 'brush', 'shape'].includes(object.kind)) {
    return object.label ? { teeth, title: condition, text: object.label } : { teeth, title: '', text: condition || copy.marked };
  }
  if (object.kind === 'joint') {
    const reading = readingOf(volume, object);
    return { teeth, title: object.label || t.joint.long(object.side), text: copy.joints.values(reading) };
  }
  const value = formatMeasurement(measure(object, volume));
  if (object.kind === 'segment') {
    const size = measure(object, volume).extent.map((mm) => formatNumber(mm, 1)).join(' × ');
    return { teeth, title: `${[object.label || t.kinds.segment, condition].filter(Boolean).join(', ')} (${size} mm)`, text: value };
  }
  const { lossMm = null } = object.kind === 'perio' ? measure(object, volume) : {};
  const area = object.kind === 'ellipse' || object.kind === 'region';
  return {
    teeth,
    title: [object.label || (area ? condition || copy.marked : t.kinds[object.kind]), object.label && condition].filter(Boolean).join(', '),
    text: [value, lossMm !== null && copy.fromCej(formatMm(lossMm, isAbout(volume)))].filter(Boolean).join(', '),
  };
}

/** How the pictures were made, from the scan itself. */
export function techniqueOf(state) {
  const { volume } = state;
  if (volume.flat) {
    return [`${copy.pictureKinds[volume.modality] || copy.picture}, ${volume.dimensions.slice(0, 2).join(' × ')} px`, volume.scaleInfo?.device, volume.scale ? `${t.info.scaleOf(volume.scale.mm[0])}. ${scaleText(volume)}` : copy.scaleNone, copy.pictureMethod].filter(Boolean).map((part) => part.replace(/\.$/, '')).join('. ').concat('.');
  }
  const cubic = new Set(volume.spacing.map((value) => value.toFixed(3))).size === 1;
  const voxel = (cubic ? volume.spacing.slice(0, 1) : volume.spacing).map((value) => formatNumber(value, 2)).join(' × ');
  const size = volume.dimensions.map((count, axis) => formatNumber(count * volume.spacing[axis], 0)).join(' × ');
  return [copy.volume(voxel, size, volume.planes.axial.depth), !volume.scalarStats?.is_true_hu && copy.relative, !volume.orientationKnown && `${t.status.orientationUnknown}.`].filter(Boolean).join(' ');
}

export function openPoints(state) {
  const planned = state.objects.some((o) => o.kind === 'implant');
  return openMatters(state.volume.flat ? { ...state, localPlan: null } : { ...state, layout: 'arch' })
    .filter((matter) => matter.id !== 'arch' || planned || activeArch(state))
    .map((matter) => matterText(matter, state));
}
