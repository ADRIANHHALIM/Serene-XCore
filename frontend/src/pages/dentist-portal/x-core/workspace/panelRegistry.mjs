import { openMatters } from './state/guidance.mjs';

/**
 * What the rail on the right can open, one at a time. A new panel is one line here, its
 * name in the strings file and its component in `components/SideRail.jsx`.
 *
 * `group`   'case' stands at the top of the rail, 'help' at the bottom
 * `badge`   what the sign shows while the panel is closed: a number for broken limits,
 *           a dot (0) for things not assessed, or nothing (null)
 * `soon`    a preview: it says so in its name and in the panel, and nothing in it can be
 *           pressed. Anything else that does nothing yet is not listed.
 */
export const PANELS = Object.freeze([
  { id: 'case', group: 'case', badge: caseBadge },
  { id: 'view', group: 'case' },
  { id: 'info', group: 'case' },
  { id: 'assistant', group: 'help', soon: true },
]);

/** Dragged narrower than half of `least`, the panel closes. */
export const PANEL_WIDTH = Object.freeze({ least: 240, start: 280, most: 480 });
const clampWidth = (width) => Math.round(Math.max(PANEL_WIDTH.least, Math.min(PANEL_WIDTH.most, width)));

/** `from`: the width the drag began with, which is the one to come back to after closing. */
export const resizePanel = (state, { width, from }) => (width < PANEL_WIDTH.least / 2
  ? { ...state, panel: null, panelWidth: clampWidth(from ?? state.panelWidth) }
  : { ...state, panelWidth: clampWidth(width) });

export const FIRST_PANEL = 'case';
export const isPanel = (id) => PANELS.some((panel) => panel.id === id);

/** Cleared by settling the matter, never by looking at the panel. */
function caseBadge(state) {
  const matters = openMatters(state);
  const failing = matters.filter(({ tone }) => tone === 'fail').length;
  if (failing) return failing;
  return matters.length ? 0 : null;
}

/** Which panel was open; also understands what was stored before there were several. */
export function panelFromPrefs(prefs = {}) {
  const kept = {
    lastPanel: isPanel(prefs.lastPanel) ? prefs.lastPanel : FIRST_PANEL,
    panelWidth: Number.isFinite(prefs.panelWidth) ? clampWidth(prefs.panelWidth) : PANEL_WIDTH.start,
  };
  if ('panel' in prefs) return { panel: isPanel(prefs.panel) ? prefs.panel : null, ...kept };
  return { panel: prefs.inspectorOpen === false ? null : FIRST_PANEL, ...kept };
}
