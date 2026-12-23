import { COMMANDS, getCommand, isAvailable } from '../toolRegistry.mjs';
import { PANELS } from '../panelRegistry.mjs';
import { LAYOUTS } from '../state/workspaceState.mjs';
import { SIDES } from '../volume/planes.mjs';
import { FILTERS } from '../volume/radiograph.mjs';
import { solids } from '../state/measurements.mjs';

const LAYOUT_OF = Object.fromEntries(COMMANDS.filter(({ action }) => action?.type === 'layout').map((command) => [command.action.layout, command]));
const flag = { is: 'true atau false', fits: (value) => typeof value === 'boolean' };
const within = (least, most) => ({ is: `${least} sampai ${most}`, fits: (value) => Number.isFinite(value) && value >= least && value <= most });
const one = (list) => ({ is: list, fits: (value) => list.includes(value) });
/** One of them, or a list of several. */
const some = (list) => ({ is: list, fits: (value) => [value].flat().length > 0 && [value].flat().every((each) => list.includes(each)) });
const orNone = ({ is, fits }) => ({ is: [...is, null], fits: (value) => value === null || fits(value) });

/**
 * Everything about the screen that can be set, a line each: what it can be (`can`), how it is
 * (`now`), and what makes it so (`set`). The assistant reads all of it as `screen` and gives back
 * only what should be different, so a new setting of the workspace is one more line here.
 * `only`: a scan or a radiograph, for what means nothing in the other.
 */
const SETTINGS = {
  reset: { can: () => ({ is: 'true: pembesaran, posisi, arah 3D, kecerahan, dan tebal irisan ke awal', fits: (value) => value === true }), now: () => false, set: ({ run }) => run('resetViews') },
  layout: { only: 'scan', can: () => one(Object.keys(LAYOUT_OF)), now: ({ state }) => state.layout, set: ({ run }, layout) => run(LAYOUT_OF[layout]) },
  enlarged: { only: 'scan', can: ({ state }, { layout = state.layout }) => orNone(one(LAYOUTS[layout] || [])), now: ({ state }) => state.maximized, set: ({ dispatch }, to) => dispatch({ type: 'maximize', to }) },
  brightness: { can: ({ state }) => { const { is, fits } = one(Object.keys(state.presets)); return { is: [...is, '{width, center}'], fits: (value) => fits(value) || (value?.width > 0 && Number.isFinite(value.center)) }; }, now: ({ state: { window: { preset, width, center } } }) => preset ?? { width: Math.round(width), center: Math.round(center) }, set: ({ dispatch }, value) => dispatch(typeof value === 'string' ? { type: 'windowPreset', preset: value } : { type: 'window', patch: { width: value.width, center: value.center } }) },
  inverted: { can: () => flag, now: ({ state }) => Boolean(state.window.invert), set: ({ dispatch }, value) => dispatch({ type: 'invert', value }) },
  slabMm: { only: 'scan', can: () => within(0, 30), now: ({ state }) => state.slab.thicknessMm, set: ({ dispatch }, thicknessMm) => dispatch({ type: 'slab', patch: { thicknessMm } }) },
  slabShows: { only: 'scan', can: () => one(['mean', 'max']), now: ({ state }) => state.slab.mode, set: ({ dispatch }, mode) => dispatch({ type: 'slab', patch: { mode } }) },
  panoramicMm: { only: 'scan', can: () => within(1, 30), now: ({ state }) => state.pano.thicknessMm, set: ({ dispatch }, thicknessMm) => dispatch({ type: 'pano', patch: { thicknessMm } }) },
  sectionMm: { only: 'scan', can: () => within(0.5, 5), now: ({ state }) => state.sections.thicknessMm, set: ({ dispatch }, thicknessMm) => dispatch({ type: 'sections', patch: { thicknessMm } }) },
  sectionEveryMm: { only: 'scan', can: () => within(0.5, 5), now: ({ state }) => state.sections.gapMm, set: ({ dispatch }, gapMm) => dispatch({ type: 'sections', patch: { gapMm } }) },
  from3d: { only: 'scan', can: () => some(Object.keys(SIDES)), now: ({ state }) => state.facing?.sides ?? null, set: ({ dispatch }, sides) => dispatch({ type: 'face', sides: [sides].flat() }) },
  seeThrough3d: { only: 'scan', can: () => flag, now: ({ state }) => state.seeThrough ?? solids(state).length > 0, set: ({ dispatch }, value) => dispatch({ type: 'seeThrough', value }) },
  positionLines: { only: 'scan', can: () => flag, now: ({ state }) => state.crosshairVisible, set: ({ dispatch }, value) => dispatch({ type: 'crosshairVisible', value }) },
  filter: { only: 'picture', can: () => one(FILTERS), now: ({ state }) => state.filter, set: ({ dispatch }, filter) => dispatch({ type: 'filter', filter }) },
  mirrored: { only: 'picture', can: () => flag, now: ({ state }) => state.orientation.mirrored, set: ({ dispatch }, value) => dispatch({ type: 'mirror', value }) },
  turned: { only: 'picture', can: () => one([0, 90, 180, 270]), now: ({ state }) => state.orientation.rotation, set: ({ dispatch }, to) => dispatch({ type: 'rotate', to }) },
  drawings: { can: () => flag, now: ({ covered = false }) => !covered, set: ({ setCovered }, value) => setCovered(!value) },
  hidden: { can: (desk, wanted, { refOf }) => ({ is: 'daftar ref objek', fits: (value) => Array.isArray(value) && value.every((ref) => desk.state.objects.some(({ id }) => refOf(id) === ref)) }), now: ({ state }, { refOf }) => state.hiddenIds.map(refOf), set: ({ state, dispatch }, refs, wanted, { refOf }) => dispatch({ type: 'hidden', ids: state.objects.map(({ id }) => id).filter((id) => refs.includes(refOf(id))) }) },
  panel: { can: (desk) => orNone(one(PANELS.filter(({ needs }) => !needs || desk[needs]).map(({ id }) => id))), now: ({ state }) => state.panel, set: ({ dispatch }, to) => dispatch({ type: 'panel', to }) },
  page: { can: () => orNone(one(['report', 'help', 'palette'])), now: ({ dialog = null }) => dialog, set: ({ run, setDialog }, page) => (page ? run(page) : setDialog(null)) },
  tool: { can: (desk) => one(COMMANDS.filter((command) => command.kind === 'tool' && isAvailable(command, { readOnly: desk.readOnly, canPlan: desk.canPlan, flat: desk.state.volume.flat })).map(({ id }) => id)), now: ({ state }) => state.tool, set: ({ run }, tool) => run(getCommand(tool)) },
  toolStays: { can: () => flag, now: ({ state }) => state.keepTool, set: ({ dispatch }, value) => dispatch({ type: 'keepTool', value }) },
  toolNames: { can: () => flag, now: ({ state }) => state.railNames, set: ({ dispatch }, value) => dispatch({ type: 'railNames', value }) },
};

const settingsFor = ({ state: { volume } }) => Object.entries(SETTINGS).filter(([, { only }]) => !only || only === (volume.flat ? 'picture' : 'scan'));

/** How the screen is, and what each of it can be. */
export const screenOf = (desk, naming) => ({
  screen: Object.fromEntries(settingsFor(desk).map(([name, { now }]) => [name, now(desk, naming)])),
  screenCanBe: Object.fromEntries(settingsFor(desk).map(([name, { can }]) => [name, can(desk, {}, naming).is])),
});

/** Makes the screen as wanted; all of it or, when something cannot be, nothing and the reason. */
export function setScreen(desk, wanted, naming) {
  const known = Object.fromEntries(settingsFor(desk));
  const wrong = Object.entries(wanted).map(([name, value]) => {
    if (!known[name]) return `${name} tidak ada. Yang bisa diatur: ${Object.keys(known).join(', ')}.`;
    const { is, fits } = known[name].can(desk, wanted, naming);
    return !fits(value) && `${name} harus ${Array.isArray(is) ? `salah satu dari ${is.join(', ')}` : is}.`;
  }).filter(Boolean);
  // In the order of the list: a reset comes before everything, a layout before what is enlarged in it, and mirroring, which turns as well, before turning.
  if (!wrong.length) Object.keys(known).filter((name) => name in wanted).forEach((name) => known[name].set(desk, wanted[name], wanted, naming));
  return wrong.join(' ') || null;
}
