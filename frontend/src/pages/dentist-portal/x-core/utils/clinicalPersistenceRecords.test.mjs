import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMeasurementRecords, sliceMeasurementSpecFromRecord } from './clinicalPersistenceRecords.mjs';
import { getDeletedAnnotationIds } from './annotationPersistence.mjs';

const record = (id, axis, label = '') => ({
  id,
  type: 'measurement',
  slice_axis: axis,
  slice_index: 12,
  label,
  coordinates: { world_start: [0, 0, 0], world_end: [3, 4, 0], coordinate_space: 'world_mm' },
  metadata: { measurement_kind: 'distance_slice', clinical_record_type: 'measurement', measurement_source_id: id },
});

test('measurements parked for unmounted axes are not reported as deleted', () => {
  const parked = [record('m-axial', 'axial'), record('m-koronal', 'coronal')];
  const live = [record('m-sagital', 'sagittal')];
  const current = mergeMeasurementRecords(parked, live);
  assert.deepEqual(getDeletedAnnotationIds(new Set(['m-axial', 'm-koronal', 'm-sagital']), current), []);
});

test('a live measurement replaces its parked copy', () => {
  const merged = mergeMeasurementRecords([record('m1', 'axial', 'lama')], [record('m1', 'axial', 'baru')]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].label, 'baru');
});

test('a parked record can be turned back into the same measurement', () => {
  const spec = sliceMeasurementSpecFromRecord(record('m1', 'coronal'));
  assert.equal(spec.axis, 'coronal');
  assert.equal(spec.sliceIndex, 12);
  assert.deepEqual([spec.worldStart, spec.worldEnd], [[0, 0, 0], [3, 4, 0]]);
});
