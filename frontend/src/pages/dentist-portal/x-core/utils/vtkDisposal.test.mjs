import test from 'node:test';
import assert from 'node:assert/strict';

import {
  attachWebGLContextListeners,
  disposeVtkPipeline,
  safeVtkDelete,
} from './vtkDisposal.mjs';

function makeMockVtkObj(name, log = []) {
  let deleted = false;
  return {
    name,
    isDeleted: () => deleted,
    delete() {
      if (deleted) throw new Error(`Double delete on ${name}`);
      deleted = true;
      log.push(name);
    },
  };
}

test('safeVtkDelete is idempotent and safely ignores null, already-deleted, or throwing objects', () => {
  const log = [];
  const obj = makeMockVtkObj('mapper', log);
  const deletedSet = new Set();

  assert.equal(safeVtkDelete(null, deletedSet), false);
  assert.equal(safeVtkDelete(obj, deletedSet), true);
  assert.equal(safeVtkDelete(obj, deletedSet), false);
  assert.deepEqual(log, ['mapper']);

  const broken = {
    delete() {
      throw new Error('WebGL already gone');
    },
  };
  assert.doesNotThrow(() => safeVtkDelete(broken));
});

test('disposeVtkPipeline tears down all per-instance VTK resources idempotently without deleting cached imageData', () => {
  const deletedLog = [];
  let unsubscribedCount = 0;
  let observerDisconnected = false;
  let webglDetached = false;
  let aborted = false;
  let interactorUnbound = false;
  let containerDetached = false;

  const sharedOverlayActor = {
    ...makeMockVtkObj('implantActor', deletedLog),
    getMapper: () => makeMockVtkObj('implantMapper', deletedLog),
    getProperty: () => makeMockVtkObj('implantProp', deletedLog),
  };

  const volumeProp = makeMockVtkObj('volumeProperty', deletedLog);
  const cachedImageData = makeMockVtkObj('cachedImageData', deletedLog);
  const openGLRenderWindow = {
    ...makeMockVtkObj('openGLRenderWindow', deletedLog),
    setContainer(val) {
      if (val === null) containerDetached = true;
    },
  };
  const interactor = {
    ...makeMockVtkObj('interactor', deletedLog),
    unbindEvents() {
      interactorUnbound = true;
    },
  };
  const renderer = {
    ...makeMockVtkObj('renderer', deletedLog),
    removeActor() {},
    removeVolume() {},
    removeLight() {},
  };

  const ctx = {
    imageData: cachedImageData,
    detachWebGLContextListeners: () => { webglDetached = true; },
    abortControllers: [{ abort: () => { aborted = true; } }],
    resizeObserver: { disconnect: () => { observerDisconnected = true; } },
    interactionQualitySubs: [
      { unsubscribe: () => { unsubscribedCount += 1; } },
      { unsubscribe: () => { unsubscribedCount += 1; } },
    ],
    clipWidget: {
      subscription: { unsubscribe: () => { unsubscribedCount += 1; } },
      widgetManager: {
        ...makeMockVtkObj('clipWidgetManager', deletedLog),
        removeWidgets() {},
      },
      planeWidget: makeMockVtkObj('clipPlaneWidget', deletedLog),
    },
    orientMarker: {
      ...makeMockVtkObj('orientMarker', deletedLog),
      setEnabled() {},
    },
    orientationCube: makeMockVtkObj('orientationCube', deletedLog),
    sharedPicker: makeMockVtkObj('sharedPicker', deletedLog),
    clipPlane: makeMockVtkObj('clipPlane', deletedLog),
    slabPlanes: [makeMockVtkObj('slab0', deletedLog), makeMockVtkObj('slab1', deletedLog)],
    cropPlanes: [makeMockVtkObj('crop0', deletedLog)],
    surfacePickActor: {
      ...makeMockVtkObj('surfacePickActor', deletedLog),
      getMapper: () => makeMockVtkObj('surfacePickMapper', deletedLog),
    },
    // Same actor intentionally present in both implantActors and overlayActors to test dedup
    implantActors: [sharedOverlayActor],
    overlayActors: [sharedOverlayActor],
    nerveActor: makeMockVtkObj('nerveActor', deletedLog),
    lights: [makeMockVtkObj('keyLight', deletedLog), makeMockVtkObj('fillLight', deletedLog)],
    actor: {
      ...makeMockVtkObj('volumeActor', deletedLog),
      getProperty: () => volumeProp,
    },
    mapper: {
      ...makeMockVtkObj('volumeMapper', deletedLog),
      removeAllClippingPlanes() {},
    },
    ctfun: makeMockVtkObj('ctfun', deletedLog),
    ofun: makeMockVtkObj('ofun', deletedLog),
    renderer,
    interactor,
    openGLRenderWindow,
    renderWindow: makeMockVtkObj('renderWindow', deletedLog),
    fullScreenRenderer: makeMockVtkObj('fullScreenRenderer', deletedLog),
  };

  assert.equal(disposeVtkPipeline(ctx), true);
  // Second invocation must be an idempotent no-op
  assert.equal(disposeVtkPipeline(ctx), false);

  assert.equal(webglDetached, true);
  assert.equal(aborted, true);
  assert.equal(observerDisconnected, true);
  assert.equal(unsubscribedCount, 3);
  assert.equal(interactorUnbound, true);
  assert.equal(containerDetached, true);

  // CRITICAL INVARIANT: cached imageData must NEVER be deleted by pipeline teardown
  assert.equal(cachedImageData.isDeleted(), false);
  assert.ok(!deletedLog.includes('cachedImageData'));

  // Key per-instance VTK resources must all be deleted once
  for (const expected of [
    'clipWidgetManager',
    'orientMarker',
    'surfacePickActor',
    'implantActor',
    'nerveActor',
    'keyLight',
    'fillLight',
    'volumeProperty',
    'volumeActor',
    'volumeMapper',
    'ctfun',
    'ofun',
    'openGLRenderWindow',
    'fullScreenRenderer',
  ]) {
    assert.equal(
      deletedLog.filter((item) => item === expected).length,
      1,
      `${expected} must be deleted exactly once`
    );
  }
});

test('attachWebGLContextListeners prevents default on context loss and detaches cleanly', () => {
  const listeners = new Map();
  const mockCanvas = {
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
  };

  let lostCalled = 0;
  let restoredCalled = 0;
  let defaultPrevented = false;

  const detach = attachWebGLContextListeners(mockCanvas, {
    onLost: () => { lostCalled += 1; },
    onRestored: () => { restoredCalled += 1; },
  });

  listeners.get('webglcontextlost')({ preventDefault: () => { defaultPrevented = true; } });
  assert.equal(defaultPrevented, true);
  assert.equal(lostCalled, 1);

  listeners.get('webglcontextrestored')({});
  assert.equal(restoredCalled, 1);

  detach();
  detach(); // idempotent
  assert.equal(listeners.size, 0);
});
