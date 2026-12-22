/**
 * The only list of tools. Rail, tooltips, shortcut help, command search and key handling
 * are generated from it, so a shortcut cannot mean two things in two places. The sign for
 * each command is drawn in `components/Glyph.jsx` under the same id.
 *
 * `kind`     tool   = becomes the active tool; action = dispatches once
 * `writes`   creates or changes clinical data, so it is off in read-only studies
 * `ready`    false until the tool exists; it then appears nowhere in the interface
 */

export const TOOL_GROUPS = Object.freeze([
  { id: 'select', tools: ['select'] },
  { id: 'window', tools: ['window'] },
  { id: 'navigate', tools: ['pan', 'zoom'] },
  { id: 'measure', tools: ['distance', 'angle', 'probe'] },
  { id: 'annotate', tools: ['arrow', 'freehand', 'text'] },
  { id: 'arch', tools: ['arch'] },
  { id: 'nerve', tools: ['nerve'] },
  { id: 'implant', tools: ['implant'] },
  { id: 'capture', tools: ['capture'] },
]);

export const COMMANDS = Object.freeze([
  { id: 'select', kind: 'tool', key: 'v', ready: true },
  { id: 'window', kind: 'tool', key: 'w', ready: true },
  { id: 'pan', kind: 'tool', key: 'h', ready: true },
  { id: 'zoom', kind: 'tool', key: 'z', ready: true },
  { id: 'distance', kind: 'tool', key: 'd', writes: true, ready: true },
  { id: 'angle', kind: 'tool', key: 'a', writes: true, ready: true },
  { id: 'probe', kind: 'tool', key: 'g', writes: true, ready: true },
  { id: 'arrow', kind: 'tool', key: 'p', writes: true, ready: false },
  { id: 'freehand', kind: 'tool', key: 'b', writes: true, ready: false },
  { id: 'text', kind: 'tool', key: 't', writes: true, ready: false },
  { id: 'arch', kind: 'tool', key: 'l', writes: true, ready: false },
  { id: 'nerve', kind: 'tool', key: 'n', writes: true, ready: false },
  { id: 'implant', kind: 'tool', key: 'm', writes: true, ready: false },
  { id: 'capture', kind: 'tool', key: 's', writes: true, ready: false },

  { id: 'undo', kind: 'action', key: 'mod+z', writes: true, ready: true, action: { type: 'undo' } },
  { id: 'redo', kind: 'action', key: 'mod+shift+z', writes: true, ready: true, action: { type: 'redo' } },
  { id: 'keepTool', kind: 'action', key: 'k', ready: true, action: { type: 'keepTool' } },
  { id: 'invert', kind: 'action', key: 'i', ready: true, action: { type: 'invert' } },
  { id: 'crosshairVisible', kind: 'action', key: 'x', ready: true, action: { type: 'crosshairVisible' } },
  { id: 'resetViews', kind: 'action', key: 'r', ready: true, action: { type: 'resetViews' } },
  { id: 'layoutMpr', kind: 'action', key: '1', ready: true, action: { type: 'layout', layout: 'mpr' } },
  { id: 'layoutAxial', kind: 'action', key: '2', ready: true, action: { type: 'layout', layout: 'axial' } },
  { id: 'layoutCoronal', kind: 'action', key: '3', ready: true, action: { type: 'layout', layout: 'coronal' } },
  { id: 'layoutSagittal', kind: 'action', key: '4', ready: true, action: { type: 'layout', layout: 'sagittal' } },
  { id: 'layoutVolume', kind: 'action', key: '5', ready: true, action: { type: 'layout', layout: 'volume' } },
  { id: 'inspector', kind: 'action', key: '\\', ready: true, action: { type: 'inspector' } },
  { id: 'palette', kind: 'ui', key: 'mod+k', ready: true },
  { id: 'help', kind: 'ui', key: '?', ready: true },
]);

const BY_ID = new Map(COMMANDS.map((command) => [command.id, command]));
export const getCommand = (id) => BY_ID.get(id);

export const isAvailable = (command, { readOnly = false } = {}) => command.ready && !(readOnly && command.writes);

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
