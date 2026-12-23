/**
 * The hand of the assistant on the screen: a pointer of its own that takes a tool from the
 * rail, goes to the picture and puts the points down one by one, so a person sees what is
 * being done instead of finding it there. It only shows; the person's own tool, selection
 * and drawing are never touched, and the proposal itself is made by whoever asked for this.
 *
 * Kept outside the state of the workspace: it changes with every frame, and only the few
 * things that show it need to know.
 */
const listeners = new Set();
let shown = null; // { at: [x, y] in the window, tool, clicks, stroke: { pane, volume, kind, points in the patient, pointer on the pane } }
let turn = 0;

export const hand = {
  surfaces: new Set(), // the panes on the screen: { id, volume, element, surface, toScreen }
  guides: false, // whether it may bring the pictures along; no longer once a person moves them
  get: () => shown,
  subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
};
const show = (next) => { shown = next; listeners.forEach((listener) => listener()); };
const change = (patch) => show({ at: null, tool: null, clicks: 0, stroke: null, ...shown, ...patch });
export const rest = () => { turn += 1; hand.guides = false; if (shown) show(null); };

// A page that is not looked at draws no frames; the work goes on regardless.
const frame = () => new Promise((resolve) => { const late = setTimeout(resolve, 80); requestAnimationFrame(() => { clearTimeout(late); resolve(); }); });
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const unseen = () => typeof document === 'undefined' || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const middleOf = (element) => { const box = element?.getBoundingClientRect(); return box?.width ? [box.left + (box.width / 2), box.top + (box.height / 2)] : null; };

/** Where a place in the patient is on a pane, or null when that pane does not show it. */
function spotOn({ element, surface, toScreen }, point, near) {
  const [x, y, off = 0] = toScreen(point);
  if (!surface.curved && Math.abs(off) > Math.max(near, surface.near)) return null;
  return x >= 0 && y >= 0 && x <= element.clientWidth && y <= element.clientHeight ? [x, y] : null;
}

const surfaceOf = (id, volume) => [...hand.surfaces].find((one) => one.id === id && one.volume === volume) ?? null;
function paneOf({ kind, points, planeId, volume, near = 0 }) {
  const panes = [...hand.surfaces].filter((one) => one.volume === volume && Boolean(one.surface.curved) === (kind === 'nerve' && !volume.flat));
  const first = planeId === 'sections' ? 'section0' : planeId;
  return panes.sort((a, b) => (b.id === first) - (a.id === first)).find((one) => points.every((point) => spotOn(one, point, near)))?.id ?? null;
}

/** Moves to wherever `target` is at that moment. False when something newer took over. */
async function glide(target, ms, own, stroke = null) {
  const from = shown?.at || middleOf(document.querySelector('[data-panel="copilot"]')) || [window.innerWidth / 2, window.innerHeight / 2];
  const start = performance.now();
  for (;;) {
    const to = target();
    if (own !== turn || !to) return false;
    const part = Math.min(1, (performance.now() - start) / ms);
    const eased = part * part * (3 - (2 * part));
    const at = from.map((value, axis) => value + ((to[axis] - value) * eased));
    change({ at, ...(stroke ? { stroke: stroke(at) } : {}) });
    if (part === 1) return true;
    await frame(); // eslint-disable-line no-await-in-loop
  }
}

/** Brings the pane that shows `what` on the screen, when the hand may do that. */
async function reach(what, dispatch) {
  if (!hand.guides) return paneOf(what);
  dispatch({ type: 'look', look: what.look, id: what.look.id }); // some planes are those of one object
  await frame();
  for (let i = 0; i < 20; i += 1) {
    await frame(); // eslint-disable-line no-await-in-loop
    const id = paneOf(what);
    if (id) return id;
  }
  return null;
}

/** Follows the assistant to what it looks at. Nothing waits for this. */
export async function follow(what, dispatch) {
  if (!hand.guides || unseen()) return;
  turn += 1;
  const own = turn;
  const pane = await reach(what, dispatch);
  const spot = () => { const on = surfaceOf(pane, what.volume); const at = on && spotOn(on, what.points[0], what.near ?? 0); const box = at && on.element.getBoundingClientRect(); return at && [box.left + at[0], box.top + at[1]]; };
  if (pane && own === turn) { change({ tool: null, stroke: null }); await glide(spot, 260, own); }
}

/** Draws `points` of a `kind` before the eyes of whoever is there. Over at once when nobody can see it. */
export async function perform(what, dispatch, signal) {
  if (unseen()) return;
  turn += 1;
  const own = turn;
  const stopped = () => own !== turn || signal?.aborted;
  const pane = await reach(what, dispatch);
  if (!pane || stopped()) return;
  const { kind, points, volume } = what;
  const box = () => surfaceOf(pane, volume)?.element.getBoundingClientRect();
  const spot = (point) => () => { const on = surfaceOf(pane, volume); if (!on || signal?.aborted) return null; const [x, y] = on.toScreen(point); const { left, top } = box(); return [left + x, top + y]; };
  const press = () => change({ clicks: shown.clicks + 1 });

  change({ tool: null, stroke: null });
  const cell = [...document.querySelectorAll('.ws-rail.is-tools [data-kinds]')].find((one) => one.dataset.kinds.split(' ').includes(kind));
  if (cell && await glide(() => (signal?.aborted ? null : middleOf(cell.querySelector('.ws-cell'))), 380, own)) { change({ tool: kind }); press(); await wait(160); }

  const each = Math.max(60, Math.min(420, 1500 / Math.max(1, points.length - 1)));
  for (let i = 0; i < points.length && !stopped(); i += 1) {
    const placed = points.slice(0, i);
    const stroke = i ? (at) => { const { left, top } = box(); return { pane, volume, kind, points: placed, diameter: what.diameter, pointer: [at[0] - left, at[1] - top] }; } : null;
    if (!await glide(spot(points[i]), i ? each : 420, own, stroke)) break; // eslint-disable-line no-await-in-loop
    press();
    change({ stroke: { pane, volume, kind, points: points.slice(0, i + 1), diameter: what.diameter, pointer: null } });
  }
  if (!stopped()) await wait(180);
}

/** The drawing is there for good now, or will not come: what the hand showed of it goes. */
export const putDown = () => { if (shown) change({ tool: null, stroke: null }); };
