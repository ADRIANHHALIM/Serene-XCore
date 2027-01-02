const CLINICAL_STORAGE_PREFIXES = [
  'xcore.annotationDraft.',
  'xcore.annotations.',
  'xcore.annotationSessions.',
  'xcore.workspace.look.',
  'xcore.workspace.compared.',
  'xcore.workspace.fit.',
  'xcore.plan2d.',
  'xcore.localPlan.',
  'xcore.implants.',
  'xcore.nerve_canals.',
  'xcore.measurements3d.',
  'xcore.clipPlane.',
  'xcore.brushRadius.',
  'xcore.student.seenApprovalDecisions.',
  'xcore.patientSharePins.',
];

const CLINICAL_STORAGE_EXACT_KEYS = [
  'xcore.annotationCustomColor',
];

const CLINICAL_SESSION_KEYS = [
  'xcore.annotationQualityScore',
  'gallery-scroll',
  'xcore.auth.sessionProfile',
];

const CLINICAL_SESSION_PREFIXES = [
  'xcore.workstation.study.',
];

export function isClinicalStorageKey(key) {
  if (typeof key !== 'string') return false;
  return (
    CLINICAL_STORAGE_EXACT_KEYS.includes(key)
    || CLINICAL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

export function clearClinicalClientCache({
  storage = typeof window !== 'undefined' ? window.localStorage : null,
  sessionStore = typeof window !== 'undefined' ? window.sessionStorage : null,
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

  let removed = 0;

  if (sessionStore && typeof sessionStore.removeItem === 'function') {
    CLINICAL_SESSION_KEYS.forEach((key) => {
      try {
        if (typeof sessionStore.getItem !== 'function' || sessionStore.getItem(key) !== null) {
          sessionStore.removeItem(key);
          removed += 1;
        }
      } catch {
        // Ignore storage errors during logout cleanup
      }
    });
    if (typeof sessionStore.length === 'number' && typeof sessionStore.key === 'function') {
      const sessionPrefixed = [];
      for (let i = 0; i < sessionStore.length; i += 1) {
        const key = sessionStore.key(i);
        if (typeof key === 'string' && CLINICAL_SESSION_PREFIXES.some((prefix) => key.startsWith(prefix))) {
          sessionPrefixed.push(key);
        }
      }
      sessionPrefixed.forEach((key) => {
        try {
          sessionStore.removeItem(key);
          removed += 1;
        } catch {
          // Ignore storage errors during logout cleanup
        }
      });
    }
  }

  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') {
    return removed;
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
      removed += 1;
    } catch {
      // Ignore storage errors during logout cleanup
    }
  });
  return removed;
}
