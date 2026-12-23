import { needsAttention } from './state/approval.mjs';
import { openMatters } from './state/guidance.mjs';

/**
 * What the rail on the right can open, one at a time. A new panel is one line here, its
 * name in the strings file and its component in `components/SideRail.jsx`.
 *
 * `badge`   what the sign shows while the panel is closed: a number for broken limits,
 *           a dot (0) for things not assessed, or nothing (null)
 * `needs`   what has to be there before the panel exists at all
 *
 * These open toward the pictures. The assistant is not one of them: it opens on the outer
 * side of the rail and may stand next to an open panel.
 */
export const PANELS = Object.freeze([
  { id: 'case', badge: caseBadge },
  { id: 'view' },
  { id: 'compare', needs: 'compare' },
  { id: 'info' },
  { id: 'approval', needs: 'approval', badge: (state, { approval }) => (needsAttention(approval.role, approval.submission) ? 0 : null) },
]);

/** Dragged narrower than half of `least`, the panel closes. */
export const PANEL_WIDTH = Object.freeze({ least: 240, start: 280, most: 480 });
/** The assistant takes a share of the screen (`.ws-copilot`) until someone gives it a width. */
export const COPILOT_WIDTH = Object.freeze({ least: 320, start: null, most: 1100 });
const OLD_START = 420; // was stored for everyone, so it says nothing about what anyone chose
const within = ({ least, most }) => (width) => Math.round(Math.max(least, Math.min(most, width)));
const clampWidth = within(PANEL_WIDTH);
export const clampCopilot = within(COPILOT_WIDTH);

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
    copilot: prefs.copilot === true,
    copilotWide: false,
    copilotModel: typeof prefs.copilotModel === 'string' ? prefs.copilotModel : null, // null: whatever the agent starts with
    copilotEffort: typeof prefs.copilotEffort === 'string' ? prefs.copilotEffort : null,
    copilotWidth: Number.isFinite(prefs.copilotWidth) && prefs.copilotWidth !== OLD_START ? clampCopilot(prefs.copilotWidth) : COPILOT_WIDTH.start,
  };
  if ('panel' in prefs) return { panel: isPanel(prefs.panel) ? prefs.panel : null, ...kept };
  return { panel: prefs.inspectorOpen === false ? null : FIRST_PANEL, ...kept };
}
