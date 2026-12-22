import { clampIndex } from '../volume/sourceVolume.mjs';
import { stepSlice } from '../volume/planes.mjs';
import { POINTS_NEEDED } from './measurements.mjs';

/**
 * One reducer for the whole workspace. There is exactly one active tool, one crosshair
 * and one list of objects, so panes cannot disagree about mode or position.
 */

export const LAYOUTS = Object.freeze({
  mpr: ['axial', 'volume', 'coronal', 'sagittal'],
  axial: ['axial'],
  coronal: ['coronal'],
  sagittal: ['sagittal'],
  volume: ['volume'],
});

const HISTORY_LIMIT = 50;
const RESTING_TOOL = 'select';
const ZOOM_RANGE = [0.5, 20];

/** One view for all planes: a zoom and the voxel at the middle of every pane. */
const wholeScan = (volume) => ({ zoom: 1, centre: volume.dimensions.map((size) => (size - 1) / 2) });
export const clampZoom = (zoom) => Math.max(ZOOM_RANGE[0], Math.min(ZOOM_RANGE[1], zoom));

export function createWorkspaceState({ volume, presets, prefs = {} }) {
  const centre = volume.dimensions.map((size) => Math.floor(size / 2));
  return {
    volume,
    presets,
    layout: LAYOUTS[prefs.layout] ? prefs.layout : 'mpr',
    maximized: null,
    tool: RESTING_TOOL,
    keepTool: false,
    crosshair: centre,
    crosshairVisible: true,
    window: { preset: 'auto', ...presets.auto, invert: false },
    slab: { thicknessMm: 0, mode: 'mean' },
    view: wholeScan(volume),
    objects: [],
    hiddenIds: [],
    selectedId: null,
    draft: null,
    past: [],
    future: [],
    inspectorOpen: prefs.inspectorOpen !== false,
  };
}

const withObjects = (state, objects) => ({
  ...state,
  objects,
  past: [...state.past, state.objects].slice(-HISTORY_LIMIT),
  future: [],
});

const editable = (state, id) => {
  const object = state.objects.find((item) => item.id === id);
  return object && !object.locked ? object : null;
};

const keepSelection = (state, objects) => (objects.some((o) => o.id === state.selectedId) ? state.selectedId : null);

export function workspaceReducer(state, action) {
  switch (action.type) {
    case 'tool':
      return { ...state, tool: action.tool, draft: null };
    case 'keepTool':
      return { ...state, keepTool: action.value ?? !state.keepTool };
    case 'cancel': {
      // Escape peels one layer at a time: unfinished drawing, tool, selection, enlarged pane.
      if (state.draft) return { ...state, draft: null };
      if (state.tool !== RESTING_TOOL) return { ...state, tool: RESTING_TOOL };
      if (state.selectedId) return { ...state, selectedId: null };
      return state.maximized ? { ...state, maximized: null } : state;
    }
    case 'layout':
      return { ...state, layout: action.layout, maximized: null };
    case 'maximize':
      return { ...state, maximized: state.maximized === action.pane ? null : action.pane };

    case 'crosshair':
      return { ...state, crosshair: clampIndex(state.volume, action.index) };
    case 'crosshairVisible':
      return { ...state, crosshairVisible: !state.crosshairVisible };
    case 'scroll': {
      const plane = state.volume.planes[action.planeId];
      const crosshair = [...state.crosshair];
      crosshair[plane.n.axis] = stepSlice(plane, crosshair[plane.n.axis], action.step);
      return { ...state, crosshair };
    }
    case 'window':
      return { ...state, window: { ...state.window, ...action.patch, preset: action.patch.preset ?? null } };
    case 'windowPreset':
      return state.presets[action.preset]
        ? { ...state, window: { ...state.window, ...state.presets[action.preset], preset: action.preset } }
        : state;
    case 'invert':
      return { ...state, window: { ...state.window, invert: !state.window.invert } };
    case 'slab':
      return { ...state, slab: { ...state.slab, ...action.patch } };
    case 'view':
      return {
        ...state,
        view: {
          zoom: clampZoom(action.zoom ?? state.view.zoom),
          centre: clampIndex(state.volume, action.centre ?? state.view.centre),
        },
      };
    case 'resetViews':
      return {
        ...state,
        view: wholeScan(state.volume),
        window: { ...state.presets.auto, preset: 'auto', invert: false },
        slab: { thicknessMm: 0, mode: 'mean' },
      };

    case 'draftPoint': {
      const base = state.draft && state.draft.planeId === action.planeId && state.draft.kind === state.tool
        ? state.draft
        : { kind: state.tool, planeId: action.planeId, points: [] };
      const points = [...base.points, action.point];
      if (points.length < POINTS_NEEDED[state.tool]) return { ...state, draft: { ...base, points } };
      const object = { id: action.id, kind: base.kind, planeId: base.planeId, points, label: '', locked: false };
      return {
        ...withObjects(state, [...state.objects, object]),
        draft: null,
        selectedId: object.id,
        tool: state.keepTool ? state.tool : RESTING_TOOL,
      };
    }
    case 'select':
      return { ...state, selectedId: action.id };
    case 'update':
      return editable(state, action.id) || 'locked' in action.patch
        ? withObjects(state, state.objects.map((o) => (o.id === action.id ? { ...o, ...action.patch } : o)))
        : state;
    case 'dragStart':
      return editable(state, action.id) ? withObjects(state, state.objects) : state;
    case 'dragPoint':
      // Continues the entry opened by `dragStart`, so one drag is one undo step.
      return editable(state, action.id)
        ? {
          ...state,
          objects: state.objects.map((o) => (o.id === action.id
            ? { ...o, points: o.points.map((p, i) => (i === action.pointIndex ? action.point : p)) }
            : o)),
        }
        : state;
    case 'delete':
      return editable(state, action.id)
        ? { ...withObjects(state, state.objects.filter((o) => o.id !== action.id)), selectedId: null }
        : state;
    case 'toggleHidden':
      return {
        ...state,
        hiddenIds: state.hiddenIds.includes(action.id)
          ? state.hiddenIds.filter((id) => id !== action.id)
          : [...state.hiddenIds, action.id],
      };
    case 'showAll':
      return { ...state, hiddenIds: [] };
    case 'focus': {
      const object = state.objects.find((o) => o.id === action.id);
      if (!object) return state;
      const crosshair = clampIndex(state.volume, action.index);
      // When zoomed in, the object may be outside the panes: bring it to the middle.
      return { ...state, selectedId: object.id, crosshair, view: state.view.zoom > 1 ? { ...state.view, centre: crosshair } : state.view };
    }
    case 'hydrate':
      return { ...state, objects: action.objects, past: [], future: [], selectedId: null, draft: null };
    case 'undo': {
      if (!state.past.length) return state;
      const objects = state.past[state.past.length - 1];
      return {
        ...state, objects, past: state.past.slice(0, -1), future: [state.objects, ...state.future], selectedId: keepSelection(state, objects),
      };
    }
    case 'redo': {
      if (!state.future.length) return state;
      const [objects, ...future] = state.future;
      return { ...state, objects, past: [...state.past, state.objects], future, selectedId: keepSelection(state, objects) };
    }

    case 'inspector':
      return { ...state, inspectorOpen: action.open ?? !state.inspectorOpen };
    default:
      return state;
  }
}

export const visiblePanes = (state) => (state.maximized ? [state.maximized] : LAYOUTS[state.layout]);
export const hiddenCount = (state) => state.objects.filter((o) => state.hiddenIds.includes(o.id)).length;
