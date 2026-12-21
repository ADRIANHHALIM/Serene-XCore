const fallbackRequestFrame = (callback) => {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    return globalThis.requestAnimationFrame(callback);
  }
  return globalThis.setTimeout(() => callback(Date.now()), 16);
};

const fallbackCancelFrame = (frameId) => {
  if (typeof globalThis.cancelAnimationFrame === 'function') {
    globalThis.cancelAnimationFrame(frameId);
    return;
  }
  globalThis.clearTimeout(frameId);
};

const roundTo = (value, digits) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Number(number.toFixed(digits));
};

const compactNumberTuple = (tuple, expectedLength, digits) => {
  if (!Array.isArray(tuple) || tuple.length < expectedLength) return null;
  const values = tuple.slice(0, expectedLength).map((value) => roundTo(value, digits));
  return values.every((value) => value !== null) ? values : null;
};

export const INTERACTION_STATE = Object.freeze({
  IDLE: 'IDLE',
  INTERACTING: 'INTERACTING',
  SETTLING: 'SETTLING',
});

export const buildSurfaceAnchor = ({
  point,
  normal,
  cellId,
  barycentric,
  meshRevision,
  screenOffsetPx,
  confidence,
} = {}) => {
  const anchor = {};
  const surfacePoint = compactNumberTuple(point, 3, 3);
  const surfaceNormal = compactNumberTuple(normal, 3, 6);
  const barycentricTuple = compactNumberTuple(barycentric, 3, 6);
  const screenOffsetTuple = compactNumberTuple(screenOffsetPx, 2, 2);
  const placementConfidence = roundTo(confidence, 3);

  if (surfacePoint) anchor.surface_point = surfacePoint;
  if (surfaceNormal) anchor.surface_normal = surfaceNormal;
  if (Number.isInteger(cellId) && cellId >= 0) anchor.surface_cell_id = cellId;
  if (barycentricTuple) anchor.barycentric = barycentricTuple;
  if (typeof meshRevision === 'string' && meshRevision.trim()) {
    anchor.mesh_revision = meshRevision.trim();
  }
  if (screenOffsetTuple) anchor.screen_offset_px = screenOffsetTuple;
  if (placementConfidence !== null) anchor.placement_confidence = placementConfidence;

  return anchor;
};

export const createRafInputScheduler = ({
  requestFrame = fallbackRequestFrame,
  cancelFrame = fallbackCancelFrame,
} = {}) => {
  let frameId = 0;
  let latestSample = null;
  let latestHandler = null;

  const flush = (timestamp) => {
    frameId = 0;
    const sample = latestSample;
    const handler = latestHandler;
    latestSample = null;
    latestHandler = null;

    if (typeof handler === 'function') {
      handler(sample, timestamp);
    }
  };

  return {
    push(sample, handler) {
      latestSample = sample;
      latestHandler = handler;

      if (!frameId) {
        frameId = requestFrame(flush);
      }
      return frameId;
    },
    cancel() {
      if (frameId) {
        cancelFrame(frameId);
      }
      frameId = 0;
      latestSample = null;
      latestHandler = null;
    },
    isPending() {
      return Boolean(frameId);
    },
  };
};

export const createRenderCoalescer = ({
  render,
  requestFrame = fallbackRequestFrame,
  cancelFrame = fallbackCancelFrame,
} = {}) => {
  let frameId = 0;
  let lastReason = null;

  const flush = () => {
    frameId = 0;
    const reason = lastReason;
    lastReason = null;
    if (typeof render === 'function') {
      render(reason);
    }
  };

  return {
    requestRender(reason = 'interaction') {
      lastReason = reason;
      if (!frameId) {
        frameId = requestFrame(flush);
      }
      return frameId;
    },
    renderNow(reason = 'immediate') {
      if (frameId) {
        cancelFrame(frameId);
        frameId = 0;
      }
      lastReason = null;
      if (typeof render === 'function') {
        render(reason);
      }
    },
    cancel() {
      if (frameId) {
        cancelFrame(frameId);
        frameId = 0;
      }
      lastReason = null;
    },
    isPending() {
      return Boolean(frameId);
    },
  };
};

export function resolveOrbitQuality({ tier, safeMode, preset, bounds }) {
  if (safeMode || (tier !== 'high' && tier !== 'native') || preset === 'mip' || preset === 'xray') return null;
  if (bounds?.length !== 6 || !bounds.every(Number.isFinite)) return null;
  const lengths = [bounds[1] - bounds[0], bounds[3] - bounds[2], bounds[5] - bounds[4]];
  const diagonal = Math.hypot(...lengths);
  if (!Number.isFinite(diagonal) || diagonal <= 0 || lengths.some(length => length < 0)) return null;

  const maxSamplesPerRay = 1400;
  return {
    // Cover the full ray even on large native volumes, reserving four endpoint samples.
    sampleDistance: Math.max(0.18, diagonal / (maxSamplesPerRay - 4)),
    imageSampleDistance: 1.95,
    maxSamplesPerRay,
    autoAdjust: false,
  };
}

export const createInteractionQualityController = ({
  getMapper,
  getInteractiveProfile,
  applyBaseQuality,
  render,
  interactiveSampleDistance = 1.4,
  interactiveImageSampleDistance = 1.8,
  interactiveMaxSamplesPerRay = 360,
  settleDelayMs = 0,
  scheduleTimeout = (callback, ms) => globalThis.setTimeout(callback, ms),
  cancelTimeout = (timerId) => globalThis.clearTimeout(timerId),
} = {}) => {
  let state = INTERACTION_STATE.IDLE;
  let settleTimerId = null;
  const stateListeners = new Set();

  const notifyState = () => {
    stateListeners.forEach((listener) => {
      try {
        listener(state);
      } catch (_) {}
    });
  };

  const renderNow = () => {
    if (typeof render === 'function') {
      render();
    }
  };

  const restoreBaseQuality = () => {
    if (settleTimerId) {
      cancelTimeout(settleTimerId);
      settleTimerId = null;
    }
    state = INTERACTION_STATE.IDLE;
    if (typeof applyBaseQuality === 'function') {
      applyBaseQuality();
    }
    notifyState();
  };

  return {
    begin({ skipRender = false } = {}) {
      if (settleTimerId) {
        cancelTimeout(settleTimerId);
        settleTimerId = null;
      }

      if (state === INTERACTION_STATE.IDLE) {
        const mapper = typeof getMapper === 'function' ? getMapper() : null;
        const profile = typeof getInteractiveProfile === 'function' ? getInteractiveProfile() : null;
        const sampleDist = profile?.sampleDistance ?? interactiveSampleDistance;
        const imageSampleDist = profile?.imageSampleDistance ?? interactiveImageSampleDistance;
        const maxSamples = profile?.maxSamplesPerRay ?? interactiveMaxSamplesPerRay;
        if (mapper?.setAutoAdjustSampleDistances) {
          mapper.setAutoAdjustSampleDistances(profile?.autoAdjust ?? true);
        }
        if (mapper?.setSampleDistance) {
          mapper.setSampleDistance(sampleDist);
        }
        if (mapper?.setImageSampleDistance) {
          mapper.setImageSampleDistance(imageSampleDist);
        }
        if (mapper?.setMaximumSamplesPerRay) {
          mapper.setMaximumSamplesPerRay(maxSamples);
        }
        state = INTERACTION_STATE.INTERACTING;
        notifyState();
        if (!skipRender) {
          renderNow();
        }
        return;
      }

      if (state === INTERACTION_STATE.SETTLING) {
        // Mapper already uses interactive profile; just keep it active without churning properties.
        state = INTERACTION_STATE.INTERACTING;
        notifyState();
      }
      if (!skipRender) {
        renderNow();
      }
    },
    end({ immediate = false, delayMs = settleDelayMs } = {}) {
      if (state === INTERACTION_STATE.IDLE && !settleTimerId) return;

      if (settleTimerId) {
        cancelTimeout(settleTimerId);
        settleTimerId = null;
      }

      const effectiveDelay = immediate ? 0 : Math.max(0, Number(delayMs) || 0);

      if (effectiveDelay === 0) {
        restoreBaseQuality();
        return;
      }

      state = INTERACTION_STATE.SETTLING;
      notifyState();
      settleTimerId = scheduleTimeout(() => {
        settleTimerId = null;
        restoreBaseQuality();
      }, effectiveDelay);
    },
    settleNow() {
      if (state === INTERACTION_STATE.IDLE) return;
      restoreBaseQuality();
    },
    cancel() {
      if (settleTimerId) {
        cancelTimeout(settleTimerId);
        settleTimerId = null;
      }
      state = INTERACTION_STATE.IDLE;
      notifyState();
    },
    isActive() {
      return state !== INTERACTION_STATE.IDLE;
    },
    getState() {
      return state;
    },
    subscribe(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
  };
};

export const createProjectionCache = () => {
  let currentKey = '';
  const cache = new Map();

  return {
    get(cameraKey, pointKey) {
      if (currentKey !== cameraKey) {
        currentKey = cameraKey;
        cache.clear();
        return undefined;
      }
      return cache.get(pointKey);
    },
    set(cameraKey, pointKey, value) {
      if (currentKey !== cameraKey) {
        currentKey = cameraKey;
        cache.clear();
      }
      cache.set(pointKey, value);
    },
    clear() {
      currentKey = '';
      cache.clear();
    },
    getKey() {
      return currentKey;
    },
  };
};
