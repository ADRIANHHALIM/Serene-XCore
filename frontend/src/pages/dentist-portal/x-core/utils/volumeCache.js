const VOLUME_CACHE_VERSION = 4;
const VOLUME_CACHE_MAX_ENTRIES = 2;
const VOLUME_CACHE_MAX_BYTES = 150 * 1024 * 1024; // 150 MB hard ceiling
const VIEW_STATE_CACHE_MAX_ENTRIES = 8;

export function buildVolumeCacheKey(studyKey, seriesUid = '', quality = 'standard') {
  return `${studyKey || ''}:${seriesUid || 'default'}:${quality || 'standard'}`;
}

export function buildViewStateKey(studyKey, seriesUid = '') {
  return `${studyKey || ''}:${seriesUid || 'default'}`;
}

export function estimateImageDataBytes(imageData) {
  if (!imageData) return 0;
  try {
    const data = imageData.getPointData?.()?.getScalars?.()?.getData?.();
    if (data && Number.isFinite(data.byteLength) && data.byteLength > 0) {
      return data.byteLength;
    }
    const dims = imageData.getDimensions?.();
    if (Array.isArray(dims) && dims.length >= 3) {
      return Math.max(0, dims[0] * dims[1] * dims[2] * 4);
    }
  } catch (_) {
    // Fallback below
  }
  return 0;
}

function safeDisposeImageData(entry) {
  try {
    entry?.imageData?.delete?.();
  } catch (_) {
    // Ignore already-disposed VTK objects
  }
}

export function createVolumeLRUCache({
  maxEntries = VOLUME_CACHE_MAX_ENTRIES,
  maxBytes = VOLUME_CACHE_MAX_BYTES,
} = {}) {
  const map = new Map();
  const pinnedCounts = new Map();
  let totalBytes = 0;

  const isPinned = (key) => (pinnedCounts.get(key) || 0) > 0;

  const removeKey = (key, { dispose = true } = {}) => {
    const existing = map.get(key);
    if (!existing) return false;
    map.delete(key);
    totalBytes = Math.max(0, totalBytes - (existing.byteLength || 0));
    if (dispose && !isPinned(key)) {
      safeDisposeImageData(existing);
    }
    return true;
  };

  const evictIfNeeded = (incomingKey = null) => {
    while (map.size > maxEntries || (totalBytes > maxBytes && map.size > 1)) {
      let victimKey = null;
      for (const candidateKey of map.keys()) {
        if (candidateKey === incomingKey) continue;
        if (!isPinned(candidateKey)) {
          victimKey = candidateKey;
          break;
        }
      }
      if (!victimKey) break;
      removeKey(victimKey, { dispose: true });
    }
  };

  return {
    has: (key) => map.has(key),
    getEntry(key) {
      if (!map.has(key)) return undefined;
      const entry = map.get(key);
      map.delete(key);
      map.set(key, entry);
      return entry;
    },
    // Backward-compatible getter returning vtkImageData directly.
    get(key) {
      const entry = this.getEntry(key);
      return entry ? entry.imageData : undefined;
    },
    set(key, imageData, meta = {}) {
      if (!key || !imageData) return;
      const prev = map.get(key);
      if (prev) {
        const sameObject = prev.imageData === imageData;
        removeKey(key, { dispose: !sameObject });
      }
      const byteLength = Number.isFinite(meta.byteLength)
        ? meta.byteLength
        : estimateImageDataBytes(imageData);
      const entry = {
        imageData,
        scalarStats: meta.scalarStats || null,
        dimensions: meta.dimensions || imageData.getDimensions?.() || null,
        spacing: meta.spacing || imageData.getSpacing?.() || null,
        origin: meta.origin || imageData.getOrigin?.() || null,
        byteLength,
        cachedAt: Date.now(),
      };
      map.set(key, entry);
      totalBytes += byteLength;
      evictIfNeeded(key);
    },
    updateMeta(key, patch = {}) {
      const entry = map.get(key);
      if (!entry) return;
      Object.assign(entry, patch);
    },
    pin(key) {
      if (!key) return;
      pinnedCounts.set(key, (pinnedCounts.get(key) || 0) + 1);
    },
    unpin(key) {
      if (!key) return;
      const next = (pinnedCounts.get(key) || 0) - 1;
      if (next <= 0) {
        pinnedCounts.delete(key);
      } else {
        pinnedCounts.set(key, next);
      }
    },
    delete(key) {
      return removeKey(key, { dispose: true });
    },
    clear() {
      for (const key of [...map.keys()]) {
        removeKey(key, { dispose: true });
      }
      pinnedCounts.clear();
      totalBytes = 0;
    },
    getStats() {
      return {
        entries: map.size,
        totalBytes,
        maxEntries,
        maxBytes,
      };
    },
    get size() {
      return map.size;
    },
    keys: () => map.keys(),
  };
}

export function createViewStateCache(maxEntries = VIEW_STATE_CACHE_MAX_ENTRIES) {
  const map = new Map();
  return {
    has: (key) => map.has(key),
    get(key) {
      if (!map.has(key)) return null;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, state) {
      if (!key || !state) return;
      if (map.has(key)) map.delete(key);
      if (map.size >= maxEntries) {
        map.delete(map.keys().next().value);
      }
      map.set(key, { ...state, savedAt: Date.now() });
    },
    delete: (key) => map.delete(key),
    clear: () => map.clear(),
    get size() {
      return map.size;
    },
  };
}

const browserWindow = typeof window !== 'undefined' ? window : null;
const fallbackVolumeCache = createVolumeLRUCache();
const fallbackViewStateCache = createViewStateCache();

if (browserWindow && (!browserWindow.__volumeCache || browserWindow.__volumeCacheVersion !== VOLUME_CACHE_VERSION)) {
  try { browserWindow.__volumeCache?.clear?.(); } catch (_) { }
  browserWindow.__volumeCache = createVolumeLRUCache();
  browserWindow.__volumeViewStateCache = createViewStateCache();
  browserWindow.__volumeCacheVersion = VOLUME_CACHE_VERSION;
}

const volumeCache = browserWindow ? browserWindow.__volumeCache : fallbackVolumeCache;
const volumeViewStateCache = browserWindow
  ? (browserWindow.__volumeViewStateCache || (browserWindow.__volumeViewStateCache = createViewStateCache()))
  : fallbackViewStateCache;

export {
  VOLUME_CACHE_MAX_BYTES,
  VOLUME_CACHE_MAX_ENTRIES,
  VOLUME_CACHE_VERSION,
  volumeCache,
  volumeViewStateCache,
};
