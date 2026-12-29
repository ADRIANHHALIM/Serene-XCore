import { clampIndex, indexToWorld, worldToIndex } from '../volume/sourceVolume.mjs';
import { centreOf, joined, outlined, painted } from '../volume/mask.mjs';
import { stepSlice } from '../volume/planes.mjs';
import { inspectionFrame, intoFrame, sectionFrame, implantFrames } from '../volume/frames.mjs';
import { flatHeight, fromFlat, toFlat } from '../volume/arch.mjs';
import { FILTERS, mmPerUnit, scaleFrom, UPRIGHT } from '../volume/radiograph.mjs';
import { FEWEST, kindDrawn, POINTS_NEEDED, reshapeEllipse, VARIANTS } from './measurements.mjs';
import {
  activeArch, archObject, DEFAULT_DIAMETER, implantFrom, insertAlongArch, jawOf, LIMITS, NERVE_DIAMETER, refitImplants, resizeImplant, sideOf, toothAt, toothSites,
} from './plan.mjs';
import { clampCopilot, COPILOT_WIDTH, panelFromPrefs, resizePanel } from '../panelRegistry.mjs';
import { familyOf } from '../toolRegistry.mjs';
import { centreOfJoint, halfOf, JOINT_PANES, jointAt, jointPane, shownJoint } from './joints.mjs';

/**
 * One reducer for the whole workspace. There is one active tool, one position in the
 * patient and one list of objects. Every picture follows that position, so choosing a
 * tooth, a measurement or a nerve point moves all of them together.
 */

export const LAYOUTS = Object.freeze({
  mpr: ['axial', 'volume', 'coronal', 'sagittal'],
  arch: ['axial', 'pano', 'volume', 'sections'],
  implant: ['axial', 'pano', 'across', 'along'],
  volume: ['volume'],
  tmj: ['axial', 'volume', 'jointRight', 'jointLeft', 'poleRight', 'poleLeft'],
  image: ['image'],
});

// Tools that need a picture the current layout may not show bring that layout with them.
const NEEDS_ARCH_VIEW = new Set(['arch', 'nerve', 'implant']);

const HISTORY_LIMIT = 80;
const RESTING_TOOL = 'select';
const ZOOM_RANGE = [0.5, 20];
const REST = Object.freeze({ zoom: 1, x: 0, y: 0 });

export const clampZoom = (zoom) => Math.max(ZOOM_RANGE[0], Math.min(ZOOM_RANGE[1], zoom));
function middle(volume, initialSliceIndex) {
  const index = volume.dimensions.map((size) => Math.floor(size / 2));
  // Gaps run along the acquisition axis, regardless of the displayed plane.
  if (volume.missingSlices > 0 && Number.isInteger(initialSliceIndex)
      && initialSliceIndex >= 0 && initialSliceIndex < volume.dimensions[2]) {
    index[2] = initialSliceIndex;
  }
  return index;
}
const wholeScan = (volume) => ({ zoom: 1, centre: volume.dimensions.map((size) => (size - 1) / 2) });
const freshFrames = () => ({ pano: REST, sections: REST, aligned: REST, joint: REST });

const isTriple = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

/** A spot on the stage, as shares of its size: it still makes sense in another window. */
const isPlace = (at) => Boolean(at) && [at.x, at.y].every((share) => Number.isFinite(share) && share >= 0 && share <= 1);

/** `resume` is what the same person last saw of this scan; anything odd in it is ignored. */
export function createWorkspaceState({ volume, presets, initialSliceIndex = null, prefs = {}, resume = null, layout = null, proposal = null, proposals = [], peerEditorId = null }) {
  const state = {
    peerEditorId,
    volume,
    presets,
    proposal,
    layout: volume.flat ? 'image' : (LAYOUTS[prefs.layout] && prefs.layout !== 'image' && prefs.layout) || 'mpr',
    orientation: UPRIGHT,
    filter: 'none',
    localPlan: null,
    calibrating: null, // the line someone drew, while its real length is being asked
    splits: prefs.splits && typeof prefs.splits === 'object' ? prefs.splits : {},
    maximized: null,
    tool: RESTING_TOOL,
    keepTool: false,
    variants: { distance: 'straight', angle: 'corner', segment: 'click', joint: 'click' },
    brushMm: 2, // radius of the ball that corrects a segment
    jointSearchIssue: null,
    seeking: null, // jaw joints being looked for: { id, point }, or { id } for both
    seeding: null, // what the segmenter is asked: { id, point } or { id, level }
    tunable: null, // the segment of the last click, whose tolerance can still be changed
    tuning: false,
    lastUsed: prefs.lastUsed && typeof prefs.lastUsed === 'object' ? prefs.lastUsed : {}, // by first member of a family
    barAt: isPlace(prefs.barAt) ? prefs.barAt : null, // where a person dragged the bar of the object
    initialSliceIndex,
    crosshair: middle(volume, initialSliceIndex),
    glass: prefs.glass !== false,
    crosshairVisible: true,
    window: { preset: 'auto', ...presets.auto, invert: false },
    slab: { thicknessMm: 0, mode: 'mean' },
    pano: { thicknessMm: 12, mode: 'mean' },
    sections: { gapMm: 1, thicknessMm: 1 },
    view: wholeScan(volume),
    frames: freshFrames(),
    resets: 0, // counts for the pictures that keep their own direction or slice
    facing: null, // { sides, at, zoom }: where the solid scan was asked to be seen from; turned by hand it goes its own way
    seeThrough: null, // null: solid until there is a plan inside the bone to look at
    jaw: 'lower',
    limits: LIMITS,
    nextImplant: { diameter: DEFAULT_DIAMETER },
    objects: [],
    proposals, // made by the assistant; nothing stores or reports them until a person takes them over
    hiddenIds: [],
    selectedId: null,
    selectedOn: null, // the picture it was picked in, so its bar appears there
    draft: null,
    drag: null,
    dragging: false,
    past: [],
    future: [],
    ...panelFromPrefs(prefs),
  };
  const begun = resume ? applyLook(state, resume) : state;
  return layout && !volume.flat ? { ...begun, layout, maximized: null } : begun;
}

/** The part of the state that describes how things are looked at, not what was made. */
export const lookOf = ({ layout, maximized, crosshair, window, slab, pano, sections, view, frames, jaw, orientation, filter }) => ({
  layout, maximized: maximized === 'oblique' ? null : maximized, crosshair, window, slab, pano, sections, view, frames, jaw, orientation, filter,
});

export function applyLook(state, look) {
  const good = (value, test) => (value && test(value) ? value : null);
  const frame = (value) => value && [value.zoom, value.x, value.y].every(Number.isFinite);
  return {
    ...state,
    layout: !state.volume.flat && LAYOUTS[look.layout] && look.layout !== 'image' ? look.layout : state.layout,
    maximized: LAYOUTS[look.layout]?.includes(look.maximized) ? look.maximized : null,
    crosshair: isTriple(look.crosshair) ? clampIndex(state.volume, look.crosshair) : state.crosshair,
    window: good(look.window, ({ width, center }) => width > 0 && Number.isFinite(center)) || state.window,
    slab: good(look.slab, ({ thicknessMm }) => thicknessMm >= 0) || state.slab,
    pano: good(look.pano, ({ thicknessMm }) => thicknessMm > 0) || state.pano,
    sections: good(look.sections, ({ gapMm, thicknessMm }) => gapMm > 0 && thicknessMm > 0) || state.sections,
    view: good(look.view, ({ zoom, centre }) => zoom > 0 && isTriple(centre)) || state.view,
    frames: good(look.frames && { joint: REST, ...look.frames }, ({ pano, sections, aligned, joint }) => [pano, sections, aligned, joint].every(frame)) || state.frames,
    jaw: look.jaw === 'upper' ? 'upper' : 'lower',
    orientation: good(look.orientation, ({ rotation, mirrored }) => [0, 90, 180, 270].includes(rotation) && typeof mirrored === 'boolean') || state.orientation,
    filter: FILTERS.includes(look.filter) ? look.filter : state.filter,
  };
}

/** A step back holds what there was, and the proposals that this step took away, if any. */
const withObjects = (state, objects, settled = []) => ({
  ...state,
  objects,
  proposals: state.proposals.filter((o) => !settled.includes(o)),
  past: [...state.past, { objects: state.objects, settled }].slice(-HISTORY_LIMIT),
  future: [],
});

const find = (state, id) => state.objects.find((item) => item.id === id);
export function isPeerAnnotation(state, object) {
  const authorId = object?.collaboration?.createdById;
  return state.peerEditorId != null && authorId != null
    && object.kind !== 'implant' && object.kind !== 'nerve'
    && String(state.peerEditorId) !== String(authorId);
}

const editable = (state, id) => { const object = find(state, id); return object && !object.locked && !isPeerAnnotation(state, object) ? object : null; };
const keepSelection = (state, objects) => (objects.some((o) => o.id === state.selectedId) ? state.selectedId : null);
/** One use, then the hand is free: a tool that stays is drawn with by accident. */
const afterDrawing = (state) => (state.keepTool ? state.tool : RESTING_TOOL);
const plus = (a, b) => a.map((value, axis) => value + b[axis]);

export const crosshairWorld = (state) => indexToWorld(state.volume, state.crosshair);

/** Position along the arch of the point everything is looking at. */
export function archPosition(state) {
  const arch = activeArch(state);
  return arch ? arch.locate(toFlat(state.volume, crosshairWorld(state))) : null;
}

/** Moves the shared point along the arch, keeping its height and its depth in the jaw. */
function moveAlongArch(state, s, { keepDepth = true } = {}) {
  const arch = activeArch(state);
  if (!arch) return state;
  const flat = toFlat(state.volume, crosshairWorld(state));
  const { outside } = arch.locate(flat);
  const { point, outward } = arch.at(Math.max(0, Math.min(arch.length, s)));
  const depth = keepDepth && Math.abs(outside) < 12 ? outside : 0;
  return lookAt(state, fromFlat(state.volume, [point[0] + (outward[0] * depth), point[1] + (outward[1] * depth), flat[2]]));
}

/** Jaw layouts start on the jaw: a point far off the arch has no section worth showing. */
function intoJaw(state) {
  const position = archPosition(state);
  const elsewhere = !['arch', 'implant'].includes(state.layout) || !position || Math.abs(position.outside) < 12;
  return elsewhere ? state : moveAlongArch(state, activeArch(state).frontS, { keepDepth: false });
}

/** Puts the shared point somewhere; panes that are zoomed in follow so it stays in view. */
function lookAt(state, world) {
  const crosshair = clampIndex(state.volume, worldToIndex(state.volume, world));
  const next = { ...state, crosshair, view: state.view.zoom > 1 ? { ...state.view, centre: crosshair } : state.view };
  const arch = activeArch(next);
  if (!arch) return next;
  const flat = toFlat(state.volume, indexToWorld(state.volume, crosshair));
  const y = (flatHeight(state.volume) / 2) - flat[2];
  const { pano, sections } = state.frames;
  return {
    ...next,
    frames: {
      ...state.frames,
      pano: pano.zoom > 1 ? { ...pano, x: arch.locate(flat).s - (arch.length / 2), y } : pano,
      sections: sections.zoom > 1 ? { ...sections, y } : sections,
    },
  };
}

/** Which canal a point belongs to, also in a scan that does not say which side is right. */
export const half = (state, point) => { if (state.volume.flat) return sideOf(state.volume, point); return toFlat(state.volume, point)[0] < ((state.volume.planes.axial.width - 1) * state.volume.planes.axial.uSpacing) / 2 ? 'right' : 'left'; };

/** A canal belongs to one side; clicking on the other side starts, or continues, that one. */
function addNervePoint(state, { point, checked: seen, id }) {
  const checked = seen || state.volume.flat; // a picture has no sections to check against
  const side = half(state, point);
  const nerve = state.objects.find((o) => o.kind === 'nerve' && half(state, o.points[0]) === side);
  if (nerve?.locked) return state;
  if (!nerve) {
    const made = { id, kind: 'nerve', planeId: null, side: sideOf(state.volume, point), points: [point], diameter: NERVE_DIAMETER, unchecked: checked ? [] : [0], label: '', locked: false };
    return { ...withObjects(state, [...state.objects, made]), selectedId: id };
  }
  const at = insertAlongArch(state, nerve.points, point);
  const unchecked = nerve.unchecked.map((n) => (n >= at ? n + 1 : n)).concat(checked ? [] : [at]);
  const next = { ...nerve, points: [...nerve.points.slice(0, at), point, ...nerve.points.slice(at)], unchecked };
  return { ...withObjects(state, state.objects.map((o) => (o === nerve ? next : o))), selectedId: nerve.id };
}

/** The proposal becomes a real object the moment a person accepts or corrects it. */
function ownArch(state) {
  if (archObject(state) || !state.proposal) return state;
  return withObjects(state, [...state.objects, { id: 'arch', kind: 'arch', planeId: 'axial', points: state.proposal, label: '', locked: false, midline: null }]);
}

export const toothSitesOf = (state, jaw = state.jaw) => toothSites(state.volume, activeArch(state), jaw, archObject(state)?.midline ?? null);

export function toothOfPoint(state, point, jaw = state.jaw) {
  const arch = activeArch(state);
  return arch ? toothAt(toothSitesOf(state, jaw), arch.locate(toFlat(state.volume, point)).s) : '';
}

function dragged(state, object, { pointIndex, delta, checked }) {
  const { points } = state.drag;
  if (object.kind === 'implant' && pointIndex !== null) {
    const [collar, apex] = points.map((point, i) => (i === pointIndex ? plus(point, delta) : point));
    const next = implantFrom(collar, apex, { ...object, mm: mmPerUnit(state.volume) ?? 1 });
    return next ? { ...object, points: next.points } : object;
  }
  if (object.kind === 'ellipse' && pointIndex !== null) return { ...object, points: reshapeEllipse(points, pointIndex, delta) };
  if (object.kind === 'joint') {
    const moved = points.map((point, i) => (i === pointIndex ? plus(point, delta) : point));
    // Another axis is another slice: what was measured in the old one is read again.
    return pointIndex < 2 ? { ...object, points: moved.slice(0, 2), spaces: [], pending: true, checked: false } : { ...object, points: moved, checked: false };
  }
  const next = { ...object, points: points.map((point, i) => (pointIndex === null || i === pointIndex ? plus(point, delta) : point)) };
  return object.kind === 'nerve' && checked ? { ...next, unchecked: object.unchecked.filter((n) => n !== pointIndex) } : next;
}

/** A finished drawing: selected, so its bar appears, and the hand is free again. */
function drawn(state, { kind, planeId, surfaceId }, { id, points, width }) {
  if (kind === 'segmentOutline') return outlineSegment(state, { planeId, points, id });
  const object = { id, kind, planeId, points, label: '', locked: false, ...(width ? { width } : {}) };
  return { ...withObjects(state, [...state.objects, object]), draft: null, selectedId: id, selectedOn: surfaceId, tool: afterDrawing(state) };
}

export const SEGMENT_COLOURS = Object.freeze(['#5cc8e8', '#b79cf2', '#8fd17a', '#f29ac0', '#e8a66b']);
const nextColour = ({ objects }) => objects.filter((o) => o.kind === 'segment').length % SEGMENT_COLOURS.length;
/** The segment a brush or an outline works on: the selected one, if it may be changed. */
export const heldSegment = ({ objects, selectedId }) => objects.find((o) => o.id === selectedId && o.kind === 'segment' && !o.locked) || null;

/** Puts a new shape in place. Whoever changes a shape has not looked at all of its edge yet. */
function reshape(state, id, patch) {
  const known = state.objects.find((o) => o.id === id);
  const { mask } = patch;
  if (!mask) return known ? { ...withObjects(state, state.objects.filter((o) => o !== known)), selectedId: null } : state;
  const object = {
    id, kind: 'segment', planeId: null, label: '', tooth: '', locked: false, keys: null, colour: nextColour(state),
    ...known, ...patch, checked: false, points: [centreOf(mask, state.volume)],
  };
  return { ...withObjects(state, known ? state.objects.map((o) => (o === known ? object : o)) : [...state.objects, object]), selectedId: id };
}

/** A shape takes several outlines, a few slices apart: it stays selected, so the next one joins it. */
function outlineSegment(state, { planeId, points, id }) {
  const plane = state.volume.planes[planeId];
  if (!plane) return { ...state, draft: null };
  const held = heldSegment(state);
  const { axis } = plane.n;
  const n = Math.round(worldToIndex(state.volume, points[0])[axis]);
  const keys = held?.keys?.axis === axis ? held.keys.at : [];
  const next = outlined(held?.mask || null, state.volume, { axis, n, polygon: points }, keys);
  return { ...reshape(state, held?.id || id, { mask: next.mask, keys: { axis, at: next.keys } }), draft: null, tunable: null, tool: afterDrawing(state) };
}

/** Joints that were found or marked. Each side has one; a new one takes the place of the old. */
function withJoints(state, joints) {
  const { volume } = state;
  const free = joints.filter(({ points }) => !jointAt(state, halfOf(volume, centreOfJoint({ points })))?.locked);
  if (!free.length) return state;
  const made = free.map(({ id, points, spaces, pending = false }) => {
    const centre = centreOfJoint({ points });
    const old = jointAt(state, halfOf(volume, centre));
    return { id: old?.id ?? id, kind: 'joint', planeId: null, label: old?.label ?? '', locked: false, side: sideOf(volume, centre), points, spaces, checked: false, ...(pending ? { pending } : {}) };
  });
  const ids = made.map(({ id }) => id);
  const next = withObjects(state, [...state.objects.filter(({ id }) => !ids.includes(id)), ...made]);
  const [first] = made;
  const one = made.length === 1;
  return {
    ...lookAt(next, centreOfJoint(first)), layout: 'tmj', maximized: null, draft: null, tool: afterDrawing(state),
    selectedId: one ? first.id : null, selectedOn: one ? JOINT_PANES[halfOf(volume, centreOfJoint(first))][0] : null,
  };
}

/** The joint layout starts at a joint, if there is one and the pictures are somewhere else. */
function intoJoint(state) {
  if (state.layout !== 'tmj') return state;
  const joints = state.objects.filter((o) => o.kind === 'joint').map(centreOfJoint);
  const here = crosshairWorld(state);
  const near = joints.some((centre) => Math.hypot(...centre.map((mm, axis) => mm - here[axis])) < 20);
  return joints.length && !near ? lookAt(state, joints[0]) : state;
}

/** Where a layout begins: at the implant it shows, at a joint, at the front of the jaw. */
function intoPlace(state) {
  const implant = state.layout === 'implant' && chosenImplant(state);
  return implant ? lookAt(state, middleOf(implant.points)) : intoJoint(intoJaw(state));
}

/** The rail keeps showing the member of a family that was used last. */
function remember(state, tool = state.tool) {
  const kind = kindDrawn({ ...state, tool });
  const family = familyOf(kind);
  return family && state.lastUsed[family[0]] !== kind ? { ...state, lastUsed: { ...state.lastUsed, [family[0]]: kind } } : state;
}

export function workspaceReducer(state, action) {
  let next = reduceWorkspace(state, action);
  if (next.inspection && (next.inspection.id !== next.selectedId || ['layout', 'look', 'resetViews'].includes(action.type))) {
    // A new layout ends review. Aligning an implant from its editor keeps it selected.
    const release = action.type === 'resetViews' || (action.type === 'layout' && !action.keepSelection);
    next = {
      ...next, inspection: null, maximized: next.maximized === 'oblique' ? null : next.maximized,
      ...(release && { selectedId: null, selectedOn: null }),
    };
  }
  if (state.selectedId && !next.selectedId && state.layout === 'implant' && find(state, state.selectedId)?.kind === 'implant') {
    // Closing the editor must not switch the aligned slices to another implant.
    next = { ...next, lastImplantId: state.selectedId };
  }
  if (state.peerEditorId == null || next.objects === state.objects
      || action.type === 'hydrate' || action.type === 'collaboration') return next;
  const preserved = new Set(next.objects);
  return state.objects.some(object => isPeerAnnotation(state, object) && !preserved.has(object))
    ? state : next;
}

function reduceWorkspace(state, action) {
  switch (action.type) {
    case 'tool': {
      const elsewhere = !action.stay && !state.volume.flat && NEEDS_ARCH_VIEW.has(action.tool) && !['arch', 'implant'].includes(state.layout);
      const variants = VARIANTS[action.tool]?.[action.variant] ? { ...state.variants, [action.tool]: action.variant } : state.variants;
      const next = remember({
        ...state, tool: action.tool, variants, draft: null, calibrating: null,
        jointSearchIssue: action.tool === 'joint' ? null : state.jointSearchIssue,
      });
      return elsewhere ? intoJaw({ ...next, layout: 'arch', maximized: null }) : next;
    }
    case 'keepTool':
      return { ...state, keepTool: action.value ?? !state.keepTool };
    case 'handled':
      // Brightness, moving and enlarging are done when the button comes up.
      return { ...state, tool: afterDrawing(state) };
    case 'cancel': {
      // Escape peels one layer at a time: unfinished drawing, tool, selection, enlarged pane.
      if (state.calibrating) return { ...state, calibrating: null };
      if (state.draft) return { ...state, draft: null };
      if (state.tool !== RESTING_TOOL) return { ...state, tool: RESTING_TOOL };
      if (state.selectedId) return { ...state, selectedId: null, selectedOn: null };
      return state.maximized ? { ...state, maximized: null } : state;
    }
    case 'layout':
      return intoJoint(intoJaw({ ...state, layout: action.layout, maximized: null, facing: null }));
    case 'split':
      return { ...state, splits: { ...state.splits, [state.layout]: action.split } };
    case 'maximize':
      return { ...state, maximized: action.to === undefined ? (state.maximized !== action.pane && action.pane) || null : action.to };

    case 'crosshair': {
      // After a click, planes that are zoomed in show the spot; during a drag they stand still.
      const crosshair = clampIndex(state.volume, action.index);
      return { ...state, crosshair, view: action.settled && state.view.zoom > 1 ? { ...state.view, centre: crosshair } : state.view };
    }
    case 'lookAt':
      return lookAt(state, action.point);
    case 'glass':
      return { ...state, glass: action.value };
    case 'crosshairVisible':
      return { ...state, crosshairVisible: action.value ?? !state.crosshairVisible };
    case 'scroll': {
      const plane = state.volume.planes[action.planeId];
      const crosshair = [...state.crosshair];
      crosshair[plane.n.axis] = stepSlice(plane, crosshair[plane.n.axis], action.step);
      return { ...state, crosshair };
    }
    case 'archTo':
      return moveAlongArch(state, action.s, { keepDepth: action.keepDepth });
    case 'archStep': {
      const position = archPosition(state);
      return position ? moveAlongArch(state, position.s + action.mm) : state;
    }
    case 'scale': {
      const volume = { ...state.volume, scaleInfo: action.info, scale: scaleFrom(action.info) };
      return { ...state, volume, calibrating: null, objects: refitImplants(volume, state.objects), proposals: refitImplants(volume, state.proposals) };
    }
    case 'rotate':
      return { ...state, orientation: { ...state.orientation, rotation: action.to ?? (state.orientation.rotation + action.by + 360) % 360 }, view: wholeScan(state.volume) };
    case 'mirror':
      if (action.value === state.orientation.mirrored) return state;
      // Mirroring what is on screen: a turned picture then has to turn the other way.
      return { ...state, orientation: { rotation: (360 - state.orientation.rotation) % 360, mirrored: !state.orientation.mirrored }, view: wholeScan(state.volume) };
    case 'localPlan':
      return { ...state, localPlan: action.objects };
    case 'adoptLocalPlan':
      return state.localPlan ? { ...withObjects(state, [...state.objects, ...state.localPlan]), localPlan: null } : state;
    case 'cancelCalibration':
      return { ...state, calibrating: null };
    case 'filter':
      return { ...state, filter: action.filter };
    case 'jaw':
      return { ...state, jaw: action.jaw };
    case 'window':
      return { ...state, window: { ...state.window, ...action.patch, preset: action.patch.preset ?? null } };
    case 'windowPreset':
      return state.presets[action.preset]
        ? { ...state, window: { ...state.window, ...state.presets[action.preset], preset: action.preset } }
        : state;
    case 'invert':
      return { ...state, window: { ...state.window, invert: action.value ?? !state.window.invert } };
    case 'slab':
      return { ...state, slab: { ...state.slab, ...action.patch } };
    case 'pano':
      return { ...state, pano: { ...state.pano, ...action.patch } };
    case 'sections':
      return { ...state, sections: { ...state.sections, ...action.patch } };
    case 'seeThrough':
      return { ...state, seeThrough: action.value ?? !(state.seeThrough ?? state.objects.some((o) => ['implant', 'nerve', 'segment'].includes(o.kind))) };
    case 'view':
      return {
        ...state,
        view: {
          zoom: clampZoom(action.zoom ?? state.view.zoom),
          centre: clampIndex(state.volume, action.centre ?? state.view.centre),
        },
      };
    case 'frame':
      return { ...state, frames: { ...state.frames, [action.frame]: action.view } };
    case 'inspectionView':
      return state.inspection?.frame ? { ...state, inspection: { ...state.inspection, view: action.view } } : state;
    case 'resetViews':
      return intoPlace({
        ...state,
        crosshair: middle(state.volume, state.initialSliceIndex),
        view: wholeScan(state.volume),
        frames: freshFrames(),
        resets: state.resets + 1,
        facing: null,
        splits: { ...state.splits, [state.layout]: undefined },
        maximized: null,
        window: { ...state.presets.auto, preset: 'auto', invert: false },
        slab: { thicknessMm: 0, mode: 'mean' },
        orientation: UPRIGHT,
        filter: 'none',
      });
    case 'look':
      return { ...applyLook(state, action.look), facing: action.look.facing ?? null, selectedId: action.id ?? state.selectedId };
    case 'face':
      return { ...state, facing: { sides: action.sides } };

    case 'draftPoint': {
      const kind = kindDrawn(state);
      const base = state.draft && state.draft.surfaceId === action.surfaceId && state.draft.planeId === action.planeId && state.draft.kind === kind
        ? state.draft
        : { kind, surfaceId: action.surfaceId, planeId: action.planeId, points: [] };
      const points = [...base.points, action.point];
      if (points.length < POINTS_NEEDED[kind]) return { ...state, draft: { ...base, points } };
      const object = { id: action.id, kind: base.kind, planeId: base.planeId, points, label: '', locked: false };
      if (base.kind === 'jointPoles') return withJoints(state, [{ id: action.id, points, spaces: [], pending: true }]);
      if (base.kind === 'calibrate') return { ...state, draft: null, tool: RESTING_TOOL, calibrating: points };
      if (base.kind === 'implant') {
        const placed = implantFrom(points[0], points[1], { ...state.nextImplant, mm: mmPerUnit(state.volume) ?? 1 });
        if (!placed) return state;
        Object.assign(object, placed, { boneChecked: false });
        const jaw = jawOf(state.volume, object);
        object.tooth = toothOfPoint(state, object.points[0], jaw);
        return { ...withObjects(state, [...state.objects, object]), jaw, draft: null, selectedId: object.id, selectedOn: action.surfaceId, tool: afterDrawing(state) };
      }
      return { ...withObjects(state, [...state.objects, object]), draft: null, selectedId: object.id, selectedOn: action.surfaceId, tool: afterDrawing(state) };
    }
    case 'variant':
      return VARIANTS[action.tool]?.[action.variant] ? remember({ ...state, variants: { ...state.variants, [action.tool]: action.variant }, draft: null }, action.tool) : state;
    case 'finishDraft': {
      // Ends when the person says so; too few points are not a thing yet.
      const { draft } = state;
      if (!draft || !(draft.points.length >= FEWEST[draft.kind])) return state;
      return drawn(state, draft, { id: action.id, points: draft.points });
    }
    case 'drawn':
      // Finished in one go: a stroke, or an ellipse between two corners.
      return drawn(state, action, action);
    case 'jointSeek':
      return { ...state, jointSearchIssue: null, seeking: { id: action.id, point: action.point ?? null } };
    case 'jointsFound':
      if (state.seeking?.id !== action.id) return state;
      if (action.joints.length) return withJoints({ ...state, seeking: null }, action.joints);
      // Keep the automatic search outcome next to the controls until the next attempt.
      return { ...state, seeking: null, jointSearchIssue: state.seeking.point ? null : (action.failed ? 'failed' : 'nothing') };
    case 'jointSpaces':
      // The answer to a moved axis; it belongs to that step and is not one of its own.
      return { ...state, objects: state.objects.map((o) => { if (o !== action.of) return o; return { ...o, pending: false, points: action.points, spaces: action.spaces }; }) };
    case 'segmentSeed':
      return { ...state, seeding: { id: action.id, point: action.point, on: action.on, to: (action.add && heldSegment(state)?.id) || null } };
    case 'segmentFound':
      if (state.seeding?.id !== action.id) return state;
      if (!action.mask) return { ...state, seeding: null };
      if (state.seeding.to) {
        // A part that looks a little different is clicked as well, and becomes one with the rest.
        const known = editable(state, state.seeding.to);
        return known ? { ...reshape(state, known.id, { mask: joined(known.mask, action.mask, state.volume) }), seeding: null, tunable: null, tool: afterDrawing(state) } : { ...state, seeding: null };
      }
      // All planes go to the spot that was clicked, so the edge can be judged in each of them.
      return { ...lookAt(reshape(state, action.id, { mask: action.mask }), state.seeding.point), selectedOn: state.seeding.on ?? null, seeding: null, tunable: { id: action.id, ...action.tolerance }, tool: afterDrawing(state) };
    case 'segmentTune':
      // Dragging the tolerance asks again and again; the answers together are one step back.
      return state.tunable?.id === action.id ? { ...state, tunable: { ...state.tunable, level: action.level }, seeding: { id: action.id, level: action.level } } : state;
    case 'segmentShape': {
      const { seeding } = state;
      if (seeding?.id !== action.id || seeding.level !== action.level || !action.mask || !editable(state, action.id)) return { ...state, seeding: null };
      const next = reshape(state, action.id, { mask: action.mask });
      return { ...next, past: state.tuning ? state.past : next.past, seeding: null, tuning: true };
    }
    case 'segmentTuned':
      return { ...state, tuning: false };
    case 'segmentPaint': {
      const held = heldSegment(state);
      const tool = afterDrawing(state);
      if (!held && !action.value) return { ...state, tool };
      const mask = painted(held?.mask || null, state.volume, action.points, state.brushMm, action.value);
      if (!held && !mask) return { ...state, tool };
      return { ...reshape(state, held?.id || action.id, { mask }), tunable: null, tool };
    }
    case 'brushSize':
      return { ...state, brushMm: Math.max(0.5, Math.min(12, Math.round((state.brushMm + (action.by * (state.brushMm < 3 ? 0.5 : 1))) * 2) / 2)) };
    case 'stopDrawing':
      return { ...state, draft: null, calibrating: null, seeding: null, seeking: null, tool: RESTING_TOOL };
    case 'nervePoint': {
      const next = addNervePoint(state, action);
      return next === state ? state : lookAt(next, action.point);
    }
    case 'nerveChecked': {
      const nerve = editable(state, action.id);
      if (!nerve) return state;
      const unchecked = nerve.unchecked.filter((n) => n !== action.pointIndex);
      return withObjects(state, state.objects.map((o) => (o === nerve ? { ...nerve, unchecked } : o)));
    }
    case 'acceptArch':
      return ownArch(state);
    case 'archPoint': {
      const next = ownArch(state);
      const own = archObject(next);
      if (!own || own.locked) return state;
      const at = insertAlongArch(next, own.points, action.point);
      const points = [...own.points.slice(0, at), action.point, ...own.points.slice(at)];
      return { ...withObjects(state, next.objects.map((o) => (o === own ? { ...own, points } : o))), selectedId: 'arch' };
    }
    case 'midline': {
      const next = ownArch(state);
      return { ...next, past: [...state.past, { objects: state.objects, settled: [] }].slice(-HISTORY_LIMIT), future: [], objects: next.objects.map((o) => (o.kind === 'arch' ? { ...o, midline: action.s } : o)) };
    }

    case 'select':
      return { ...state, selectedId: action.id, selectedOn: action.on ?? null };
    case 'update': {
      const object = find(state, action.id);
      if (!object || (object.locked && !('locked' in action.patch))) return state;
      const resizes = object.kind === 'implant' && ('diameter' in action.patch || 'length' in action.patch);
      const next = resizes ? resizeImplant(object, action.patch, mmPerUnit(state.volume) ?? 1) : { ...object, ...action.patch };
      return {
        ...withObjects(state, state.objects.map((o) => (o === object ? next : o))),
        nextImplant: 'diameter' in action.patch ? { diameter: action.patch.diameter } : state.nextImplant,
      };
    }
    case 'dragStart': {
      const base = action.id === 'arch' ? ownArch(state) : state;
      const object = editable(base, action.id);
      return object ? { ...base, dragging: true, drag: { id: action.id, points: object.points, began: base !== state } } : state;
    }
    case 'dragPoint': {
      // The first movement opens one history entry; the rest of the drag continues it.
      const object = editable(state, action.id);
      if (!object || state.drag?.id !== action.id) return state;
      const objects = state.objects.map((o) => (o === object ? dragged(state, object, action) : o));
      return state.drag.began ? { ...state, objects } : { ...withObjects(state, objects), drag: { ...state.drag, began: true } };
    }
    case 'dragEnd':
      return state.dragging ? { ...state, dragging: false } : state;
    case 'delete':
      return editable(state, action.id)
        ? { ...withObjects(state, state.objects.filter((o) => o.id !== action.id)), selectedId: null }
        : state;
    case 'add':
      return withObjects(state, [...state.objects, action.object]);
    case 'propose':
      // Under a known id it is the same proposal, drawn better.
      return { ...state, proposals: state.proposals.some(({ id }) => id === action.object.id) ? state.proposals.map((o) => (o.id === action.object.id ? action.object : o)) : [...state.proposals, action.object] };
    case 'adopt': {
      // However many there are, it is one step to undo.
      const taken = state.proposals.filter(({ id, replaces }) => action.ids.includes(id) && !(replaces && find(state, replaces)?.locked));
      if (!taken.length) return state;
      const objects = taken.reduce((all, { replaces, removes, ...made }) => {
        // One that is meant for something already there takes its place, or only takes it away.
        const old = replaces && all.find(({ id }) => id === replaces);
        if (removes) return all.filter(({ id }) => id !== replaces);
        if (old) return all.map((o) => (o === old ? { ...old, ...made, id: old.id } : o));
        return [...all, made.kind === 'arch' ? { ...made, id: 'arch' } : made]; // a scan has one, always called that
      }, state.objects);
      const next = withObjects(state, objects, taken);
      // From here on it is theirs: a single one is selected, so its bar is there to correct it with.
      const mine = find(next, taken[0].id) || find(next, taken[0].replaces);
      return taken.length > 1 || !mine ? next : focusOn(next, mine);
    }
    case 'clear': {
      // Drawings and proposals alike, and however many: one step to undo. What is locked stays.
      const settled = state.proposals.filter(({ id }) => action.ids.includes(id)); // the lock of a proposal begins when it is taken over
      const objects = state.objects.filter(object => object.locked || isPeerAnnotation(state, object) || !action.ids.includes(object.id));
      if (!settled.length && objects.length === state.objects.length) return state;
      return { ...withObjects(state, objects, settled), selectedId: action.ids.includes(state.selectedId) ? null : state.selectedId };
    }
    case 'discard': {
      const removed = state.proposals.some(({ id }) => id === state.selectedId && (!action.id || action.id === id));
      return { ...state, selectedId: removed ? null : state.selectedId, proposals: action.id ? state.proposals.filter(({ id }) => id !== action.id) : [] };
    }
    case 'toggleHidden':
      return {
        ...state,
        hiddenIds: state.hiddenIds.includes(action.id)
          ? state.hiddenIds.filter((id) => id !== action.id)
          : [...state.hiddenIds, action.id],
      };
    case 'showAll':
      return { ...state, hiddenIds: [] };
    case 'hidden':
      return { ...state, hiddenIds: action.ids };
    case 'focus': {
      const object = find(state, action.id);
      if (object) return focusOn(state, object, action.pointIndex);
      const proposal = state.proposals.find(({ id }) => id === action.id);
      // The planes along an implant follow the ones of the plan; a proposal is seen in the section.
      if (!proposal?.points) return state; // words for the report are in no place
      return focusOn(state, proposal.kind === 'implant' ? { ...proposal, kind: 'distance' } : proposal);
    }
    case 'collaboration': {
      return {
        ...state,
        objects: state.objects.map(object => action.byId.has(object.id)
          ? { ...object, collaboration: action.byId.get(object.id) }
          : object),
      };
    }
    case 'hydrate': {
      const kept = state.objects.filter((o) => !action.kinds.includes(o.kind));
      return { ...state, objects: refitImplants(state.volume, [...kept, ...action.objects]), past: [], future: [], selectedId: null, draft: null };
    }
    case 'undo': {
      if (!state.past.length) return state;
      const { objects: before, settled } = state.past.at(-1);
      const objects = refitImplants(state.volume, before);
      return { ...state, objects, proposals: [...state.proposals, ...refitImplants(state.volume, settled)], past: state.past.slice(0, -1), future: [{ objects: state.objects, settled }, ...state.future], selectedId: keepSelection(state, objects) };
    }
    case 'redo': {
      if (!state.future.length) return state;
      const [again, ...future] = state.future;
      const objects = refitImplants(state.volume, again.objects);
      const settled = state.proposals.filter(({ id }) => again.settled.some((o) => o.id === id));
      return { ...state, objects, proposals: state.proposals.filter((o) => !settled.includes(o)), past: [...state.past, { objects: state.objects, settled }], future, selectedId: keepSelection(state, objects) };
    }

    case 'panel': {
      // The same sign opens and closes; without a name it is the panel used last.
      const panel = action.panel ?? state.panel ?? state.lastPanel;
      const next = action.to === undefined ? (state.panel !== panel && panel) || null : action.to;
      return { ...state, panel: next, lastPanel: next ?? state.lastPanel };
    }
    case 'panelWidth':
      return resizePanel(state, action);
    case 'copilot':
      return { ...state, copilot: !state.copilot, copilotWide: false };
    case 'copilotWide':
      return { ...state, copilotWide: !state.copilotWide };
    case 'copilotModel':
      return { ...state, copilotModel: action.model };
    case 'copilotEffort':
      return { ...state, copilotEffort: action.effort };
    case 'copilotWidth':
      if (action.width === COPILOT_WIDTH.start) return { ...state, copilotWide: false, copilotWidth: action.width };
      return action.width < COPILOT_WIDTH.least / 2 ? { ...state, copilot: false } : { ...state, copilotWide: false, copilotWidth: clampCopilot(action.width) };
    case 'barAt':
      return { ...state, barAt: isPlace(action.at) ? action.at : null };
    default:
      return state;
  }
}

const middleOf = (points) => points[0].map((_, axis) => points.reduce((sum, point) => sum + point[axis], 0) / points.length);

/** A result can be opened after a pan at any zoom. Keep the magnification only
 * while the whole drawing fits, with room around its endpoints. */
function frameSelection(state, points) {
  const { volume, view } = state;
  const indices = points.map((point) => worldToIndex(volume, point));
  let span = 0;
  const centre = volume.dimensions.map((size, axis) => {
    const values = indices.map((p) => p[axis]);
    const [a, b] = [Math.min(...values), Math.max(...values)];
    span = Math.max(span, (b - a) / size);
    return (a + b) / 2;
  });
  const next = lookAt(state, indexToWorld(volume, centre));
  // Small pointers need enough space to distinguish their tip from their tail.
  const minimum = span ? Math.min(3, 0.15 / span) : 1;
  const zoom = Math.min(Math.max(minimum, view.zoom), span ? 0.85 / span : view.zoom);
  return { ...next, view: zoom > 1 ? { zoom, centre } : wholeScan(volume) };
}

/** Goes to an object, in a layout that can show it. The current layout stays if it can. */
function focusOn(state, object, pointIndex = null) {
  const { id, planeId, points } = object;
  const chosen = {
    ...state, selectedId: id, selectedOn: null, inspection: { id },
    hiddenIds: state.hiddenIds.filter((hidden) => hidden !== id),
  };
  if (object.kind === 'keyview') return object.look ? { ...applyLook(chosen, object.look), selectedId: object.id } : lookAt(chosen, object.points[0]);
  if (state.volume.flat) return frameSelection(chosen, points);
  const within = (...layouts) => (layouts.includes(state.layout) ? { maximized: null } : { layout: layouts[0], maximized: null });
  if (object.kind === 'arch') return { ...chosen, ...within('arch', 'implant') };
  if (object.kind === 'implant') return { ...lookAt(chosen, middleOf(object.points)), ...within('implant', 'arch'), jaw: jawOf(state.volume, object) };
  if (object.kind === 'nerve') {
    const at = pointIndex ?? object.unchecked[0] ?? Math.floor(object.points.length / 2);
    return { ...lookAt(chosen, object.points[at]), ...within('arch') };
  }
  if (object.kind === 'joint') return { ...lookAt(chosen, centreOfJoint(object)), ...within('tmj') };
  if (object.kind === 'segment') return { ...lookAt(chosen, object.points[0]), ...within('mpr', 'arch', 'implant', 'volume') };
  const next = frameSelection(chosen, points);
  const { volume } = state;
  const fits = (frame) => frame && points.every((p) => Math.abs(intoFrame(frame, p)[2]) <= 0.6);
  if (planeId === 'sections') {
    const position = archPosition(next);
    if (position && fits(sectionFrame(volume, activeArch(next), position.s))) {
      return { ...next, ...within('arch'), frames: { ...next.frames, sections: REST } };
    }
  } else if (planeId === 'across' || planeId === 'along') {
    const implant = chosenImplant(next);
    if (implant && fits(implantFrames(volume, activeArch(next), { collar: implant.points[0], apex: implant.points[1] })[planeId])) {
      return { ...next, ...within('implant'), frames: { ...next.frames, aligned: REST } };
    }
  } else if (jointPane(planeId)) {
    return { ...next, ...within('tmj'), frames: { ...next.frames, joint: REST } };
  } else if (!planeId || volume.planes[planeId]) {
    return { ...next, ...(planeId === 'axial' ? within('mpr', 'arch', 'implant') : within('mpr')) };
  }
  // An arbitrary cut (or a section whose reference has since moved) cannot
  // generally be shown by changing the crosshair on three standard slices.
  const frame = inspectionFrame(volume, object);
  return { ...next, ...within('mpr'), inspection: { id, frame, view: REST } };
}

/** Without a joint there is one place that says how to get them, instead of four empty pictures. */
export const visiblePanes = (state) => {
  if (state.maximized) return [state.maximized];
  if (state.layout === 'mpr' && state.inspection?.frame && !state.density) return ['axial', 'oblique', 'coronal', 'sagittal'];
  return state.layout === 'tmj' && !['right', 'left'].some((side) => shownJoint(state, side)) ? ['axial', 'volume', 'joints'] : LAYOUTS[state.layout];
};
/** The implant whose planes are shown: the one that is asked for or selected, also when it is only proposed, or else the last. */
export const chosenImplant = ({ objects, proposals = [], selectedId, lastImplantId, shownImplant = selectedId ?? lastImplantId }) => [...objects, ...proposals].find((o) => o.id === shownImplant && o.kind === 'implant') || objects.filter((o) => o.kind === 'implant').at(-1) || null;

/** The case as it would be with every proposal taken over: what a proposal has to be judged by. */
export const asIfTaken = (state) => ({ ...state, objects: [...state.objects.filter(({ id }) => !state.proposals.some(({ replaces }) => replaces === id)), ...state.proposals.filter(({ removes }) => !removes)] });

const PLANNED = ['implant', 'nerve'];
/**
 * What can be cleared from the pictures at once, by group. The line of the jaw and saved views
 * are no drawings. What is locked stays, and is counted so that this can be said.
 */
export function clearable({ objects, proposals }, canPlan) {
  const drawn = objects.filter(({ kind }) => !['arch', 'keyview'].includes(kind) && (canPlan || !PLANNED.includes(kind)));
  const free = drawn.filter(({ locked }) => !locked);
  const groups = {
    marks: free.filter(({ kind }) => !PLANNED.includes(kind)),
    ...Object.fromEntries(PLANNED.map((plan) => [plan, free.filter(({ kind }) => kind === plan)])),
    drafts: proposals,
  };
  return {
    groups: Object.entries(groups).filter(([, list]) => list.length > 0).map(([id, list]) => ({ id, ids: list.map((one) => one.id) })),
    locked: drawn.length - free.length,
  };
}
export const hiddenCount = (state) => state.objects.filter((o) => state.hiddenIds.includes(o.id)).length;
