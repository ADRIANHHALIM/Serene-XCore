export function safeVtkDelete(obj, deletedSet = null) {
  if (!obj || typeof obj !== 'object') return false;
  if (deletedSet?.has(obj)) return false;
  try {
    if (typeof obj.isDeleted === 'function' && obj.isDeleted()) {
      deletedSet?.add(obj);
      return false;
    }
  } catch (_) {
    return false;
  }
  deletedSet?.add(obj);
  try {
    if (typeof obj.delete === 'function') {
      obj.delete();
      return true;
    }
  } catch (_) {
    // Ignore already-deleted or partially-initialized VTK handles
  }
  return false;
}

export function safeUnsubscribe(sub) {
  if (!sub) return;
  try {
    if (typeof sub === 'function') {
      sub();
    } else if (typeof sub.unsubscribe === 'function') {
      sub.unsubscribe();
    } else if (typeof sub.remove === 'function') {
      sub.remove();
    }
  } catch (_) {
    // Ignore teardown errors
  }
}

/**
 * Binds `webglcontextlost` and `webglcontextrestored` listeners on a WebGL canvas
 * and returns an idempotent detach function.
 */
export function attachWebGLContextListeners(canvas, { onLost, onRestored } = {}) {
  if (!canvas || typeof canvas.addEventListener !== 'function') {
    return () => {};
  }

  let detached = false;
  const handleLost = (event) => {
    try {
      event?.preventDefault?.();
    } catch (_) { }
    if (!detached) {
      onLost?.(event);
    }
  };
  const handleRestored = (event) => {
    if (!detached) {
      onRestored?.(event);
    }
  };

  canvas.addEventListener('webglcontextlost', handleLost, false);
  canvas.addEventListener('webglcontextrestored', handleRestored, false);

  return () => {
    if (detached) return;
    detached = true;
    try {
      canvas.removeEventListener('webglcontextlost', handleLost, false);
      canvas.removeEventListener('webglcontextrestored', handleRestored, false);
    } catch (_) { }
  };
}

function disposeActorList(renderer, actors, deletedSet, onActorDisposed) {
  if (!Array.isArray(actors) || actors.length === 0) return;
  for (const actor of actors) {
    if (!actor || deletedSet.has(actor)) continue;
    try { renderer?.removeActor?.(actor); } catch (_) { }
    try {
      const mapper = actor.getMapper?.();
      safeVtkDelete(mapper, deletedSet);
    } catch (_) { }
    try {
      const prop = actor.getProperty?.();
      safeVtkDelete(prop, deletedSet);
    } catch (_) { }
    onActorDisposed?.(actor, deletedSet);
    safeVtkDelete(actor, deletedSet);
  }
}

/**
 * Deterministically and idempotently disposes a VTK.js rendering pipeline.
 *
 * CRITICAL INVARIANT: Never deletes `ctx.imageData` because parsed volumes are
 * owned by `volumeCache` (pin/unpin + LRU eviction).
 */
export function disposeVtkPipeline(ctx, options = {}) {
  if (!ctx || typeof ctx !== 'object' || ctx._vtkDisposed) {
    return false;
  }
  ctx._vtkDisposed = true;

  const deletedSet = new Set();
  const { disposeExtraActors = null, onActorDisposed = null } = options;

  // 1. Detach WebGL context listeners, abort controllers, timers, observers, and subscriptions
  try { ctx.detachWebGLContextListeners?.(); } catch (_) { }
  ctx.detachWebGLContextListeners = null;

  if (Array.isArray(ctx.abortControllers)) {
    ctx.abortControllers.forEach((ctrl) => {
      try { ctrl?.abort?.(); } catch (_) { }
    });
    ctx.abortControllers = [];
  }

  if (ctx.sharpenTimer) {
    try { clearTimeout(ctx.sharpenTimer); } catch (_) { }
    ctx.sharpenTimer = null;
  }
  if (Array.isArray(ctx.timers)) {
    ctx.timers.forEach((id) => {
      try { clearTimeout(id); } catch (_) { }
    });
    ctx.timers = [];
  }
  if (Array.isArray(ctx.rafIds)) {
    ctx.rafIds.forEach((id) => {
      try { cancelAnimationFrame(id); } catch (_) { }
    });
    ctx.rafIds = [];
  }

  try { ctx.resizeObserver?.disconnect?.(); } catch (_) { }
  ctx.resizeObserver = null;

  if (Array.isArray(ctx.interactionQualitySubs)) {
    ctx.interactionQualitySubs.forEach(safeUnsubscribe);
    ctx.interactionQualitySubs = [];
  }
  if (Array.isArray(ctx.subscriptions)) {
    ctx.subscriptions.forEach(safeUnsubscribe);
    ctx.subscriptions = [];
  }

  // 2. Widgets & orientation markers
  safeUnsubscribe(ctx.clipWidget?.subscription);
  try { ctx.clipWidget?.widgetManager?.removeWidgets?.(); } catch (_) { }
  safeVtkDelete(ctx.clipWidget?.widgetManager, deletedSet);
  safeVtkDelete(ctx.clipWidget?.planeWidget, deletedSet);
  ctx.clipWidget = null;

  try { ctx.widgetManager?.removeWidgets?.(); } catch (_) { }
  safeVtkDelete(ctx.widgetManager, deletedSet);
  ctx.widgetManager = null;

  try { ctx.orientMarker?.setEnabled?.(false); } catch (_) { }
  safeVtkDelete(ctx.orientMarker, deletedSet);
  safeVtkDelete(ctx.orientationCube, deletedSet);
  safeVtkDelete(ctx.axesActor, deletedSet);
  ctx.orientMarker = null;
  ctx.orientationCube = null;
  ctx.axesActor = null;

  safeVtkDelete(ctx.sharedPicker, deletedSet);
  ctx.sharedPicker = null;

  // 3. Clipping planes
  try { ctx.mapper?.removeAllClippingPlanes?.(); } catch (_) { }
  safeVtkDelete(ctx.clipPlane, deletedSet);
  ctx.clipPlane = null;
  if (Array.isArray(ctx.slabPlanes)) {
    ctx.slabPlanes.forEach((plane) => safeVtkDelete(plane, deletedSet));
    ctx.slabPlanes = [];
  }
  if (Array.isArray(ctx.cropPlanes)) {
    ctx.cropPlanes.forEach((plane) => safeVtkDelete(plane, deletedSet));
    ctx.cropPlanes = [];
  }

  // 4. Custom extra resource disposal (e.g. WeakMap polyData/marching/tube sources)
  if (typeof disposeExtraActors === 'function') {
    try { disposeExtraActors(ctx, deletedSet); } catch (_) { }
  }

  // 5. Off-screen pick actor and all overlay actors
  if (ctx.surfacePickActor) {
    disposeActorList(ctx.renderer, [ctx.surfacePickActor], deletedSet, onActorDisposed);
    ctx.surfacePickActor = null;
  }

  const actorGroups = [
    'committedMeasurementActors',
    'draftMeasurementActors',
    'implantActors',
    'implantSafetyActors',
    'surfaceAnnotationActors',
    'snapshotSurfaceAnnotationActors',
    'brushPreviewActors',
    'labelActors',
    'overlayActors',
  ];
  for (const groupKey of actorGroups) {
    if (Array.isArray(ctx[groupKey])) {
      disposeActorList(ctx.renderer, ctx[groupKey], deletedSet, onActorDisposed);
      ctx[groupKey] = [];
    }
  }
  if (ctx.nerveActor) {
    disposeActorList(ctx.renderer, [ctx.nerveActor], deletedSet, onActorDisposed);
    ctx.nerveActor = null;
  }
  if (ctx.roiWireframeActor) {
    disposeActorList(ctx.renderer, [ctx.roiWireframeActor], deletedSet, onActorDisposed);
    ctx.roiWireframeActor = null;
  }

  // 6. Lights
  if (Array.isArray(ctx.lights)) {
    ctx.lights.forEach((light) => {
      try { ctx.renderer?.removeLight?.(light); } catch (_) { }
      safeVtkDelete(light, deletedSet);
    });
    ctx.lights = [];
  }

  // 7. Primary volume / slice actor, property, transfer functions, mapper (NEVER ctx.imageData)
  if (ctx.actor) {
    try { ctx.renderer?.removeVolume?.(ctx.actor); } catch (_) { }
    try { ctx.renderer?.removeActor?.(ctx.actor); } catch (_) { }
    try {
      const prop = ctx.actor.getProperty?.();
      safeVtkDelete(prop, deletedSet);
    } catch (_) { }
    safeVtkDelete(ctx.actor, deletedSet);
    ctx.actor = null;
  }

  safeVtkDelete(ctx.mapper, deletedSet);
  ctx.mapper = null;
  safeVtkDelete(ctx.ctfun, deletedSet);
  ctx.ctfun = null;
  safeVtkDelete(ctx.ofun, deletedSet);
  ctx.ofun = null;
  safeVtkDelete(ctx.interactorStyle, deletedSet);
  ctx.interactorStyle = null;

  // 8. Interactor, OpenGL render window, wrapper, renderer, renderWindow
  const interactor = ctx.interactor
    || ctx.renderWindow?.getInteractor?.()
    || ctx.fullScreenRenderer?.getInteractor?.()
    || ctx.grw?.getInteractor?.()
    || null;
  try { interactor?.unbindEvents?.(); } catch (_) { }

  const openGLRenderWindow = ctx.openGLRenderWindow
    || ctx.apiSpecificRenderWindow
    || ctx.fullScreenRenderer?.getOpenGLRenderWindow?.()
    || ctx.fullScreenRenderer?.getApiSpecificRenderWindow?.()
    || ctx.grw?.getOpenGLRenderWindow?.()
    || ctx.grw?.getApiSpecificRenderWindow?.()
    || ctx.renderWindow?.getViews?.()?.[0]
    || null;

  // Explicitly release the browser WebGL context & VRAM so repeated viewer mounts
  // (3D/MPR/Linked switches or HMR) never exhaust the browser's WebGL context limit.
  try {
    const gl = openGLRenderWindow?.getContext?.();
    gl?.getExtension?.('WEBGL_lose_context')?.loseContext?.();
  } catch (_) { }

  try { ctx.grw?.setContainer?.(null); } catch (_) { }
  try { openGLRenderWindow?.setContainer?.(null); } catch (_) { }

  safeVtkDelete(ctx.fullScreenRenderer, deletedSet);
  safeVtkDelete(ctx.grw, deletedSet);
  safeVtkDelete(openGLRenderWindow, deletedSet);
  safeVtkDelete(interactor, deletedSet);
  safeVtkDelete(ctx.renderer, deletedSet);
  safeVtkDelete(ctx.renderWindow, deletedSet);

  ctx.fullScreenRenderer = null;
  ctx.grw = null;
  ctx.openGLRenderWindow = null;
  ctx.apiSpecificRenderWindow = null;
  ctx.interactor = null;
  ctx.renderer = null;
  ctx.renderWindow = null;

  return true;
}
