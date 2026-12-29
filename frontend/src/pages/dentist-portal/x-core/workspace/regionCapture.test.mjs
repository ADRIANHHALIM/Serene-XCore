import assert from 'node:assert/strict';
import test from 'node:test';
import { captureGeometry } from './regionCapture.mjs';

const box = { left: 20, right: 220, top: 10, bottom: 110, width: 200, height: 100 };
const pane = { id: 'axial', mmPerPx: 0.4, source: { width: 400, height: 200 }, box, bounds: box };
const selection = { rect: { x: 40, y: 30, width: 80, height: 60 }, panes: [pane], density: 2, spacingKnown: true };

test('MPR output spacing follows zoom and display pixel density', () => {
  const capture = captureGeometry(selection);
  assert.equal(capture.captureMode, 'mpr_native');
  assert.equal(capture.pixelSpacingMm, 0.2);
  assert.equal(capture.widthPx * capture.pixelSpacingMm, 32);
  assert.deepEqual(capture.layers[0].args, [40, 40, 160, 120, 0, 0, 160, 120]);
  const zoomed = captureGeometry({ ...selection, panes: [{ ...pane, mmPerPx: 0.2 }] });
  assert.equal(zoomed.pixelSpacingMm, 0.1);
});

test('a 3D pane inside an MPR layout uses the clipped camera viewport', () => {
  const volume = { ...pane, id: 'volume', bounds: { ...box, left: -80, width: 400 } };
  const capture = captureGeometry({ ...selection, panes: [volume] });
  assert.equal(capture.captureMode, 'ortho_3d');
  assert.equal(capture.layers[0].args[0], 120);
});

test('invalid and mixed scales never acquire a fabricated gallery calibration', () => {
  for (const options of [{ panes: [pane, pane] }, { comparing: true }, { spacingKnown: false }, { panes: [{ ...pane, mmPerPx: NaN }] }]) {
    const capture = captureGeometry({ ...selection, ...options });
    assert.equal(capture.captureMode, null);
    assert.equal(capture.pixelSpacingMm, null);
  }
  assert.throws(() => captureGeometry({ ...selection, panes: [] }), /citra/);
});
