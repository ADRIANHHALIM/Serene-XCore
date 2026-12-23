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
const isDrawn = ({ kind }) => !['implant', 'nerve', 'arch', 'keyview'].includes(kind);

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

function overview(state, loose) {
  const { volume } = state;
  const arch = activeArch(state);
  const text = loose.map((object) => { const { title, text: value } = findingOf(object, volume); return [title, value].filter(Boolean).join(': '); }).join('. ');
  if (!arch) return null;
  const perMm = (PAGE_WIDTH - 20) / arch.length;
  return {
    id: 'pano',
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

export function planFigures(state) {
  const { volume, objects } = state;
  const drawn = objects.filter(isDrawn);
  if (volume.flat) {
    const [width, height] = state.orientation.rotation % 180 ? [volume.dimensions[1], volume.dimensions[0]] : volume.dimensions;
    const wide = Math.min(PAGE_WIDTH, (560 * width) / height);
    const implants = objects.filter((o) => o.kind === 'implant');
    return numbered([{
      id: 'image', title: copy.pictureKinds[volume.modality] || copy.picture, teeth: teethOf(objects), objects: drawn,
      size: { width: Math.round(wide), height: Math.round((wide * height) / width) },
      parts: [{ view: { zoom: 1, centre: [(volume.dimensions[0] - 1) / 2, (volume.dimensions[1] - 1) / 2, 0] }, tight: true }],
      text: implants.map((implant) => `${[t.kinds.implant, implant.tooth].filter(Boolean).join(' ')}: ${implantText(state, implant)}`).join('\n'),
    }], state);
  }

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
  const figures = groups.filter(({ home }) => home.planeId !== 'implant').map((group) => ({
    id: group.objects[0].id, home: group.home, teeth: teethOf(group.objects), objects: group.objects,
    ...(group.home.planeId === 'sections' ? sectionFigure : planeFigure)(state, group.home, group.objects),
  }));
  objects.filter((o) => o.kind === 'keyview').forEach((view) => {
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
  return numbered([whole, ...figures].filter(Boolean), state);
}

/**
 * What is drawn on a picture: its own objects and the canals to judge them by. Implants have
 * pictures of their own; over a measurement they would cover what was measured.
 */
export const drawnOn = ({ objects: own, parts }, objects) => {
  const plan = parts.some(({ maximized }) => ['pano', 'across', 'along', undefined].includes(maximized));
  return objects.filter((object) => own.includes(object) || ['nerve', 'arch'].includes(object.kind) || (plan && ['implant', 'segment'].includes(object.kind)));
};

/** Numbers run through the whole report, so "3" is one thing on every page. */
function numbered(figures, state) {
  let next = 0;
  return figures.map(({ home, named, implant, at, ...figure }) => ({
    text: '', clean: false, ...figure,
    numbers: Object.fromEntries(figure.objects.map(({ id }) => { next += 1; return [id, next]; })),
    findings: figure.objects.map((object) => ({ object, ...findingOf(object, state.volume) })),
  }));
}

/** An object in words: what it is, and what was measured or noted. */
export function findingOf(object, volume) {
  const condition = conditionOf(object.condition)?.name || '';
  const teeth = object.tooth ? [object.tooth] : [];
  if (['arrow', 'text', 'brush', 'shape'].includes(object.kind)) {
    return object.label ? { teeth, title: condition, text: object.label } : { teeth, title: '', text: condition || copy.marked };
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
