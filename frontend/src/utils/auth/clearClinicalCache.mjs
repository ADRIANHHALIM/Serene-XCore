const CLINICAL_STORAGE_PREFIXES = [
  'xcore.annotationDraft.',
  'xcore.annotations.',
  'xcore.workspace.look.',
  'xcore.plan2d.',
  'xcore.localPlan.',
];

export function isClinicalStorageKey(key) {
  return typeof key === 'string' && CLINICAL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export function clearClinicalClientCache({
  storage = typeof window !== 'undefined' ? window.localStorage : null,
  volumeCache = typeof window !== 'undefined' ? window.__volumeCache : null,
  onClearMemory = null,
} = {}) {
  try {
    onClearMemory?.();
  } catch {
    // Best-effort cleanup
  }
  try {
    volumeCache?.clear?.();
  } catch {
    // Best-effort cleanup
  }
  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') {
    return 0;
  }
  const toRemove = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (isClinicalStorageKey(key)) {
      toRemove.push(key);
    }
  }
  toRemove.forEach((key) => {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore storage errors during logout cleanup
    }
  });
  return toRemove.length;
}
