import assert from 'node:assert/strict';
import test from 'node:test';

import {
  classifyRecaptureEligibility,
  isItemNeedsRecapture,
  runStaleRecaptureQueue,
} from './staleRecaptureQueue.mjs';

test('isItemNeedsRecapture identifies STALE, MISSING, and LEGACY while excluding READY', () => {
  assert.equal(isItemNeedsRecapture({ render_status: { status: 'STALE', ready: false } }), true);
  assert.equal(isItemNeedsRecapture({ render_status: { status: 'MISSING', ready: false } }), true);
  assert.equal(isItemNeedsRecapture({ render_status: { status: 'LEGACY', ready: false } }), true);
  assert.equal(isItemNeedsRecapture({ render_status: { status: 'READY', ready: true } }), false);
  assert.equal(isItemNeedsRecapture({ render_status: { status: 'INVALID', ready: false } }), false);
});

test('classifyRecaptureEligibility distinguishes offscreen 2D/single-slice from manual 3D/quad/invalid items', () => {
  assert.deepEqual(
    classifyRecaptureEligibility({ viewer_type: '2d', render_status: { status: 'STALE' } }),
    { eligible: true, mode: 'offscreen_2d', reason: '' }
  );

  const sliceFromMeta = classifyRecaptureEligibility({
    viewer_type: 'slice',
    render_status: { status: 'STALE' },
    report_renders: {
      annotated: { render_metadata: { slice_axis: 'axial', slice_index: 120, view_mode: 'single' } },
    },
  });
  assert.equal(sliceFromMeta.eligible, true);
  assert.equal(sliceFromMeta.mode, 'offscreen_slice');
  assert.equal(sliceFromMeta.axis, 'axial');
  assert.equal(sliceFromMeta.sliceIndex, 120);

  const quadSlice = classifyRecaptureEligibility({
    viewer_type: 'slice',
    render_status: { status: 'STALE' },
    report_renders: {
      annotated: { render_metadata: { slice_axis: 'axial', slice_index: 120, view_mode: 'quad' } },
    },
  });
  assert.equal(quadSlice.eligible, false);
  assert.equal(quadSlice.mode, 'manual');

  const unpositionedSlice = classifyRecaptureEligibility({
    viewer_type: 'slice',
    render_status: { status: 'MISSING' },
  });
  assert.equal(unpositionedSlice.eligible, false);
  assert.equal(unpositionedSlice.mode, 'manual');

  const volume3d = classifyRecaptureEligibility({
    viewer_type: '3d',
    render_status: { status: 'STALE' },
  });
  assert.equal(volume3d.eligible, false);
  assert.equal(volume3d.mode, 'manual');

  const invalid = classifyRecaptureEligibility({
    viewer_type: '2d',
    render_status: { status: 'INVALID' },
  });
  assert.equal(invalid.eligible, false);
  assert.equal(invalid.mode, 'manual');

  const derivedCap = classifyRecaptureEligibility({
    viewer_type: '2d',
    source_instance_key: 'capture:11111111-2222-3333-4444-555555555555',
    render_status: { status: 'STALE' },
  });
  assert.equal(derivedCap.eligible, true);
  assert.equal(derivedCap.mode, 'offscreen_capture');
  assert.equal(derivedCap.captureId, '11111111-2222-3333-4444-555555555555');
});

test('runStaleRecaptureQueue executes sequentially in display_order, skips manual items, and survives errors', async () => {
  const executionLog = [];
  const progressLog = [];
  const items = [
    { id: 'item-ready', display_order: 0, viewer_type: '2d', render_status: { status: 'READY', ready: true } },
    { id: 'item-3d', display_order: 2, viewer_type: '3d', render_status: { status: 'STALE', ready: false } },
    { id: 'item-2d-a', display_order: 1, viewer_type: '2d', render_status: { status: 'STALE', ready: false } },
    { id: 'item-2d-fail', display_order: 3, viewer_type: '2d', render_status: { status: 'MISSING', ready: false } },
    { id: 'item-2d-b', display_order: 4, viewer_type: '2d', render_status: { status: 'LEGACY', ready: false } },
  ];

  const summary = await runStaleRecaptureQueue({
    items,
    onProgress: (ev) => progressLog.push(`${ev.current}/${ev.total}:${ev.item.id}:${ev.stage}`),
    captureItem: async ({ item }) => {
      executionLog.push(item.id);
      if (item.id === 'item-2d-fail') {
        throw new Error('Simulated 502 error');
      }
    },
  });

  assert.equal(summary.total, 4);
  assert.equal(summary.cancelled, false);
  assert.deepEqual(executionLog, ['item-2d-a', 'item-2d-fail', 'item-2d-b']);
  assert.equal(summary.succeeded.length, 2);
  assert.equal(summary.skippedManual.length, 1);
  assert.equal(summary.skippedManual[0].item.id, 'item-3d');
  assert.equal(summary.failed.length, 1);
  assert.equal(summary.failed[0].item.id, 'item-2d-fail');
  assert.ok(progressLog.includes('1/4:item-2d-a:succeeded'));
  assert.ok(progressLog.includes('2/4:item-3d:skipped_manual'));
});

test('runStaleRecaptureQueue stops cleanly when AbortController cancels mid-batch', async () => {
  const controller = new AbortController();
  const captured = [];
  const items = [
    { id: 'a', display_order: 0, viewer_type: '2d', render_status: { status: 'STALE', ready: false } },
    { id: 'b', display_order: 1, viewer_type: '2d', render_status: { status: 'STALE', ready: false } },
    { id: 'c', display_order: 2, viewer_type: '2d', render_status: { status: 'STALE', ready: false } },
  ];

  const summary = await runStaleRecaptureQueue({
    items,
    signal: controller.signal,
    captureItem: async ({ item }) => {
      captured.push(item.id);
      if (item.id === 'a') {
        controller.abort();
      }
    },
  });

  assert.equal(summary.cancelled, true);
  assert.deepEqual(captured, ['a']);
  assert.equal(summary.succeeded.length, 1);
});
