import { useEffect, useSyncExternalStore } from 'react';

/**
 * The one drawing under the hand, on a picture or in a list. Every place that shows it lights
 * up with it, so among drawings that lie close together it is plain which one a press picks.
 * Kept outside the state of the workspace, like everything that changes with every move.
 */
const listeners = new Set();
let shown = null;

export function point(id) {
  if (id === shown) return;
  shown = id;
  listeners.forEach((listener) => listener());
}
const leave = (id) => { if (shown === id) point(null); };
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };

export const usePointed = () => useSyncExternalStore(subscribe, () => shown);

/** For something in a list that stands for a drawing: whether it is lit, and what lights it, by mouse or by keys. */
export function usePointing(id) {
  const lit = useSyncExternalStore(subscribe, () => shown === id);
  useEffect(() => () => leave(id), [id]); // a row that is gone is not pointed at
  return [lit, { onPointerEnter: () => point(id), onPointerLeave: () => leave(id), onFocus: () => point(id), onBlur: () => leave(id) }];
}
