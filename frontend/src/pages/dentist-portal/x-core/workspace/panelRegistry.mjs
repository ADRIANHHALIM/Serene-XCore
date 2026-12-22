import { openMatters } from './state/guidance.mjs';

/**
 * What the rail on the right can open, one at a time. A new panel is one line here, its
 * name in the strings file and its component in `components/SideRail.jsx`.
 *
 * `group`   panels of a later group stand below a line (an assistant, for example)
 * `badge`   what the sign shows while the panel is closed: a number for broken limits,
 *           a dot (0) for things not assessed, or nothing (null)
 *
 * A panel that cannot do anything yet is not listed: a sign that leads nowhere is noise.
 */
export const PANELS = Object.freeze([
  { id: 'case', group: 'case', badge: caseBadge },
  { id: 'view', group: 'case' },
  { id: 'info', group: 'case' },
]);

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
  const last = isPanel(prefs.lastPanel) ? prefs.lastPanel : FIRST_PANEL;
  if ('panel' in prefs) return { panel: isPanel(prefs.panel) ? prefs.panel : null, lastPanel: last };
  return { panel: prefs.inspectorOpen === false ? null : FIRST_PANEL, lastPanel: last };
}
