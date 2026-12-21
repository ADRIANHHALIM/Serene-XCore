const clonePlacements = (placements) => JSON.parse(JSON.stringify(Array.isArray(placements) ? placements : []));

export const createImplantHistory = (scopeKey = 'default', maxEntries = 50) => ({
  scopeKey: String(scopeKey || 'default'),
  maxEntries: Math.max(1, Number(maxEntries) || 50),
  past: [],
  future: [],
});

export const pushImplantSnapshot = (history, previousPlacements) => {
  const past = [...(history?.past || []), clonePlacements(previousPlacements)];
  const trimmed = past.length > (history?.maxEntries || 50)
    ? past.slice(past.length - (history?.maxEntries || 50))
    : past;
  return {
    ...history,
    past: trimmed,
    future: [],
  };
};

export const canUndoImplant = (history) => Array.isArray(history?.past) && history.past.length > 0;
export const canRedoImplant = (history) => Array.isArray(history?.future) && history.future.length > 0;

export const undoImplantHistory = (history, currentPlacements) => {
  if (!canUndoImplant(history)) {
    return { history, placements: currentPlacements, changed: false };
  }
  const previous = history.past[history.past.length - 1];
  return {
    history: {
      ...history,
      past: history.past.slice(0, -1),
      future: [clonePlacements(currentPlacements), ...(history.future || [])],
    },
    placements: clonePlacements(previous),
    changed: true,
  };
};

export const redoImplantHistory = (history, currentPlacements) => {
  if (!canRedoImplant(history)) {
    return { history, placements: currentPlacements, changed: false };
  }
  const [next, ...restFuture] = history.future;
  return {
    history: {
      ...history,
      past: [...(history.past || []), clonePlacements(currentPlacements)],
      future: restFuture,
    },
    placements: clonePlacements(next),
    changed: true,
  };
};
