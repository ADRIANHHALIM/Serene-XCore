/**
 * The only list of tools. Rail, menus, tooltips, shortcut help, command search and key
 * handling are generated from it, so a shortcut cannot mean two things in two places.
 *
 * `kind`     tool   = becomes the active tool; action = dispatches once
 * `writes`   creates or changes clinical data, so it is off in read-only studies
 * `ready`    false until the tool exists; shown disabled so the layout stays honest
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
  { id: 'select', kind: 'tool', icon: 'MousePointer2', key: 'v', ready: true },
  { id: 'window', kind: 'tool', icon: 'Contrast', key: 'w', ready: true },
  { id: 'pan', kind: 'tool', icon: 'Hand', key: 'h', ready: true },
  { id: 'zoom', kind: 'tool', icon: 'ZoomIn', key: 'z', ready: true },
  { id: 'distance', kind: 'tool', icon: 'Ruler', key: 'd', writes: true, ready: true },
  { id: 'angle', kind: 'tool', icon: 'TriangleRight', key: 'a', writes: true, ready: true },
  { id: 'probe', kind: 'tool', icon: 'Pipette', key: 'g', writes: true, ready: true },
  { id: 'arrow', kind: 'tool', icon: 'MoveUpRight', key: 'p', writes: true, ready: false },
  { id: 'freehand', kind: 'tool', icon: 'PenLine', key: 'b', writes: true, ready: false },
  { id: 'text', kind: 'tool', icon: 'Type', key: 't', writes: true, ready: false },
  { id: 'arch', kind: 'tool', icon: 'Spline', key: 'l', writes: true, ready: false },
  { id: 'nerve', kind: 'tool', icon: 'Waypoints', key: 'n', writes: true, ready: false },
  { id: 'implant', kind: 'tool', icon: 'Bolt', key: 'm', writes: true, ready: false },
  { id: 'capture', kind: 'tool', icon: 'Camera', key: 's', writes: true, ready: false },

  { id: 'undo', kind: 'action', icon: 'Undo2', key: 'mod+z', writes: true, ready: true, action: { type: 'undo' } },
  { id: 'redo', kind: 'action', icon: 'Redo2', key: 'mod+shift+z', writes: true, ready: true, action: { type: 'redo' } },
  { id: 'keepTool', kind: 'action', icon: 'Repeat', key: 'k', ready: true, action: { type: 'keepTool' } },
  { id: 'invert', kind: 'action', icon: 'SunMoon', key: 'i', ready: true, action: { type: 'invert' } },
  { id: 'crosshairVisible', kind: 'action', icon: 'Crosshair', key: 'x', ready: true, action: { type: 'crosshairVisible' } },
  { id: 'resetViews', kind: 'action', icon: 'RotateCcw', key: 'r', ready: true, action: { type: 'resetViews' } },
  { id: 'layoutMpr', kind: 'action', icon: 'LayoutGrid', key: '1', ready: true, action: { type: 'layout', layout: 'mpr' } },
  { id: 'layoutAxial', kind: 'action', icon: 'Square', key: '2', ready: true, action: { type: 'layout', layout: 'axial' } },
  { id: 'layoutCoronal', kind: 'action', icon: 'Square', key: '3', ready: true, action: { type: 'layout', layout: 'coronal' } },
  { id: 'layoutSagittal', kind: 'action', icon: 'Square', key: '4', ready: true, action: { type: 'layout', layout: 'sagittal' } },
  { id: 'layoutVolume', kind: 'action', icon: 'Box', key: '5', ready: true, action: { type: 'layout', layout: 'volume' } },
  { id: 'inspector', kind: 'action', icon: 'PanelRight', key: '\\', ready: true, action: { type: 'inspector' } },
  { id: 'palette', kind: 'ui', icon: 'Search', key: 'mod+k', ready: true },
  { id: 'help', kind: 'ui', icon: 'Keyboard', key: '?', ready: true },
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
