/**
 * The only list of tools. Rail, tooltips, shortcut help, command search and key handling
 * are generated from it, so a shortcut cannot mean two things in two places. The sign for
 * each command is drawn in `components/Glyph.jsx` under the same id.
 *
 * The rail has groups with a line between them, and in a group families that share one
 * place. A family shows the member used last; the others unfold beside it. Only what is
 * chosen between shares a place: whatever a case is built from has a place of its own.
 *
 * `kind`     tool   = becomes the active tool; action = dispatches once;
 *            hold   = lasts as long as the key is down
 * `writes`   creates or changes clinical data, so it is off in read-only studies
 * `only`     'scan' (CBCT) or 'picture' (radiograph) when it means nothing in the other
 */

export const TOOL_GROUPS = Object.freeze([
  { id: 'look', families: [['select'], ['window', 'pan', 'zoom']] },
  { id: 'measure', families: [['distance', 'path'], ['angle', 'axes'], ['perio'], ['probe'], ['joint', 'jointPoles'], ['arrow', 'text'], ['ellipse', 'region', 'brush'], ['segment', 'segmentOutline', 'segmentPaint', 'segmentErase'], ['calibrate']] },
  { id: 'plan', families: [['arch'], ['nerve'], ['implant']] },
]);

/** Ways of working rather than tools: each is simply on or off. */
export const RAIL_MODES = Object.freeze(['keepTool', 'crosshairVisible', 'peek']);

/** Members of the family a tool shares its place with, or null when it stands alone. */
export const familyOf = (kind) => TOOL_GROUPS.flatMap(({ families }) => families).find((family) => family.length > 1 && family.includes(kind)) || null;

export const COMMANDS = Object.freeze([
  { id: 'select', kind: 'tool', key: 'v' },
  { id: 'window', kind: 'tool', key: 'w' },
  { id: 'pan', kind: 'tool', key: 'h' },
  { id: 'zoom', kind: 'tool', key: 'z' },
  { id: 'distance', kind: 'tool', key: 'd', writes: true },
  { id: 'angle', kind: 'tool', key: 'a', writes: true },
  { id: 'perio', kind: 'tool', key: 'b', writes: true, only: 'picture' },
  { id: 'probe', kind: 'tool', key: 'g', writes: true, only: 'scan' },
  { id: 'calibrate', kind: 'tool', key: 'c', writes: true, only: 'picture' },
  { id: 'arrow', kind: 'tool', key: 'p', writes: true },
  { id: 'text', kind: 'tool', key: 't', writes: true },
  { id: 'ellipse', kind: 'tool', key: 'e', writes: true },
  { id: 'region', kind: 'tool', key: 'j', writes: true },
  { id: 'brush', kind: 'tool', key: 'u', writes: true },
  { id: 'segment', kind: 'tool', key: 'y', writes: true, only: 'scan' },
  { id: 'joint', kind: 'tool', key: 'c', writes: true, only: 'scan' },
  { id: 'arch', kind: 'tool', key: 'l', writes: true, only: 'scan' },
  { id: 'nerve', kind: 'tool', key: 'n', writes: true },
  { id: 'implant', kind: 'tool', key: 'm', writes: true },

  { id: 'capture', kind: 'ui', key: 's', writes: true },
  { id: 'regionCapture', kind: 'ui', writes: true },
  { id: 'layoutMpr', kind: 'action', key: '1', only: 'scan', action: { type: 'layout', layout: 'mpr' } },
  { id: 'layoutArch', kind: 'action', key: '2', only: 'scan', action: { type: 'layout', layout: 'arch' } },
  { id: 'layoutImplant', kind: 'action', key: '3', only: 'scan', action: { type: 'layout', layout: 'implant' } },
  { id: 'layoutVolume', kind: 'action', key: '4', only: 'scan', action: { type: 'layout', layout: 'volume' } },
  { id: 'layoutTmj', kind: 'action', key: '6', only: 'scan', action: { type: 'layout', layout: 'tmj' } },
  { id: 'compare', kind: 'ui', key: '5' },
  { id: 'archBack', kind: 'action', key: ',', only: 'scan', action: { type: 'archStep', mm: -1 } },
  { id: 'archNext', kind: 'action', key: '.', only: 'scan', action: { type: 'archStep', mm: 1 } },
  { id: 'rotateLeft', kind: 'action', key: '[', only: 'picture', action: { type: 'rotate', by: -90 } },
  { id: 'rotateRight', kind: 'action', key: ']', only: 'picture', action: { type: 'rotate', by: 90 } },
  { id: 'brushSmaller', kind: 'action', key: '[', only: 'scan', writes: true, action: { type: 'brushSize', by: -1 } },
  { id: 'brushLarger', kind: 'action', key: ']', only: 'scan', writes: true, action: { type: 'brushSize', by: 1 } },
  { id: 'mirror', kind: 'action', key: 'f', only: 'picture', action: { type: 'mirror' } },
  { id: 'imageBack', kind: 'ui', key: 'PageUp' },
  { id: 'imageNext', kind: 'ui', key: 'PageDown' },
  { id: 'undo', kind: 'action', key: 'mod+z', writes: true, action: { type: 'undo' } },
  { id: 'redo', kind: 'action', key: 'mod+shift+z', writes: true, action: { type: 'redo' } },
  { id: 'keepTool', kind: 'action', key: 'k', action: { type: 'keepTool' } },
  { id: 'invert', kind: 'action', key: 'i', action: { type: 'invert' } },
  { id: 'crosshairVisible', kind: 'action', key: 'x', only: 'scan', action: { type: 'crosshairVisible' } },
  { id: 'resetViews', kind: 'action', key: 'r', action: { type: 'resetViews' } },
  { id: 'seeThrough', kind: 'action', key: 'o', only: 'scan', action: { type: 'seeThrough' } },
  { id: 'peek', kind: 'hold', key: 'q' },
  { id: 'panel', kind: 'action', key: '\\', action: { type: 'panel' } },
  { id: 'report', kind: 'ui', key: 'mod+p' },
  { id: 'focusMode', kind: 'ui', key: 'F8' },
  { id: 'palette', kind: 'ui', key: 'mod+k' },
  { id: 'help', kind: 'ui', key: '?' },
]);

const BY_ID = new Map(COMMANDS.map((command) => [command.id, command]));
export const getCommand = (id) => BY_ID.get(id);

/** Implants and canals belong to the plan of the case, which can be closed to somebody who may draw. */
const PLANS = ['nerve', 'implant'];
export const isAvailable = (command, { readOnly = false, canPlan = true, flat = false } = {}) => (
  !(readOnly && command.writes) && (canPlan || !PLANS.includes(command.id)) && (!command.only || command.only === (flat ? 'picture' : 'scan'))
);

/** Normalises a keyboard event to the notation used by `key` above. */
export function keyOf(event) {
  const key = event.key?.length === 1 ? event.key.toLowerCase() : event.key;
  const mod = event.ctrlKey || event.metaKey;
  if (event.altKey) return null;
  if (!mod) return key;
  return `mod+${event.shiftKey ? 'shift+' : ''}${key}`;
}

export function commandForEvent(event, context) {
  const key = keyOf(event);
  if (!key) return null;
  // A key can mean something else on a radiograph than on a scan, never two things on one.
  return COMMANDS.find((item) => item.key === key && isAvailable(item, context)) || null;
}

/** Shortcut as printed on a key cap. */
export const formatKey = (key, isMac = false) => key
  .split('+')
  .map((part) => ({ mod: isMac ? '⌘' : 'Ctrl', shift: 'Shift', PageUp: 'PgUp', PageDown: 'PgDn' }[part] || part.toUpperCase()))
  .join(isMac ? '' : '+');
