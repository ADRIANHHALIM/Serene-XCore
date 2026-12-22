/**
 * The only list of tools. Rail, tooltips, shortcut help, command search and key handling
 * are generated from it, so a shortcut cannot mean two things in two places. The sign for
 * each command is drawn in `components/Glyph.jsx` under the same id.
 *
 * `kind`     tool   = becomes the active tool; action = dispatches once
 * `writes`   creates or changes clinical data, so it is off in read-only studies
 */

export const TOOL_GROUPS = Object.freeze([
  { id: 'select', tools: ['select'] },
  { id: 'navigate', tools: ['window', 'pan', 'zoom'] },
  { id: 'measure', tools: ['distance', 'angle', 'probe'] },
  { id: 'annotate', tools: ['arrow', 'text'] },
  { id: 'plan', tools: ['arch', 'nerve', 'implant'] },
]);

export const COMMANDS = Object.freeze([
  { id: 'select', kind: 'tool', key: 'v' },
  { id: 'window', kind: 'tool', key: 'w' },
  { id: 'pan', kind: 'tool', key: 'h' },
  { id: 'zoom', kind: 'tool', key: 'z' },
  { id: 'distance', kind: 'tool', key: 'd', writes: true },
  { id: 'angle', kind: 'tool', key: 'a', writes: true },
  { id: 'probe', kind: 'tool', key: 'g', writes: true },
  { id: 'arrow', kind: 'tool', key: 'p', writes: true },
  { id: 'text', kind: 'tool', key: 't', writes: true },
  { id: 'arch', kind: 'tool', key: 'l', writes: true },
  { id: 'nerve', kind: 'tool', key: 'n', writes: true },
  { id: 'implant', kind: 'tool', key: 'm', writes: true },

  { id: 'capture', kind: 'ui', key: 's', writes: true },
  { id: 'layoutMpr', kind: 'action', key: '1', action: { type: 'layout', layout: 'mpr' } },
  { id: 'layoutArch', kind: 'action', key: '2', action: { type: 'layout', layout: 'arch' } },
  { id: 'layoutImplant', kind: 'action', key: '3', action: { type: 'layout', layout: 'implant' } },
  { id: 'layoutVolume', kind: 'action', key: '4', action: { type: 'layout', layout: 'volume' } },
  { id: 'archBack', kind: 'action', key: ',', action: { type: 'archStep', mm: -1 } },
  { id: 'archNext', kind: 'action', key: '.', action: { type: 'archStep', mm: 1 } },
  { id: 'undo', kind: 'action', key: 'mod+z', writes: true, action: { type: 'undo' } },
  { id: 'redo', kind: 'action', key: 'mod+shift+z', writes: true, action: { type: 'redo' } },
  { id: 'keepTool', kind: 'action', key: 'k', action: { type: 'keepTool' } },
  { id: 'invert', kind: 'action', key: 'i', action: { type: 'invert' } },
  { id: 'crosshairVisible', kind: 'action', key: 'x', action: { type: 'crosshairVisible' } },
  { id: 'resetViews', kind: 'action', key: 'r', action: { type: 'resetViews' } },
  { id: 'seeThrough', kind: 'action', key: 'o', action: { type: 'seeThrough' } },
  { id: 'inspector', kind: 'action', key: '\\', action: { type: 'inspector' } },
  { id: 'report', kind: 'ui', key: 'mod+p' },
  { id: 'palette', kind: 'ui', key: 'mod+k' },
  { id: 'help', kind: 'ui', key: '?' },
]);

const BY_ID = new Map(COMMANDS.map((command) => [command.id, command]));
export const getCommand = (id) => BY_ID.get(id);

export const isAvailable = (command, { readOnly = false } = {}) => !(readOnly && command.writes);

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
  const command = COMMANDS.find((item) => item.key === key);
  return command && isAvailable(command, context) ? command : null;
}

/** Shortcut as printed on a key cap. */
export const formatKey = (key, isMac = false) => key
  .split('+')
  .map((part) => ({ mod: isMac ? '⌘' : 'Ctrl', shift: 'Shift' }[part] || part.toUpperCase()))
  .join(isMac ? '' : '+');
