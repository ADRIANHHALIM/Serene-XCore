import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildAnnotationSavePayload,
  buildAnnotationSnapshotPayload,
  buildCaseCreatePayload,
  normalizeAnnotationForPersistence,
  toIntegerId,
  toWireAnnotation,
} from './wireFormat.mjs';
import { buildSharedStudy } from './sharedStudy.mjs';

const contract = (name) => JSON.parse(
  readFileSync(new URL(`../../../../../../contracts/${name}`, import.meta.url), 'utf8'),
);

// Shape produced by AnnotationCanvas, including the camelCase and alias leftovers
// that used to reach the server and trigger "duplicate field" rejections.
const uiAnnotation = {
  id: 'annotation-kontrak-1',
  type: 'circle',
  annotation_type: 'circle',
  coordinates: { start: { x: 0.7965, y: 0.6507 }, end: { x: 0.828, y: 0.7101 } },
  color: '#EF9F27',
  label: 'Gigi 38 impaksi',
  metadata: { coordinate_system: 'normalized_image', tooth_number: '38', notes: 'impaksi' },
  reviewStatus: 'draft',
  seriesUid: 'series-kontrak',
};
const scope = { seriesUid: 'series-kontrak', viewerType: '2d', sourceWidth: 2000, sourceHeight: 942 };

test('annotation save payload matches the contract the server is tested against', () => {
  const normalized = normalizeAnnotationForPersistence(uiAnnotation, scope);
  const payload = buildAnnotationSavePayload({ ...scope, annotations: [normalized] });
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), contract('annotation-save.json'));
});

test('annotation snapshot payload matches the contract', () => {
  const normalized = normalizeAnnotationForPersistence(uiAnnotation, scope);
  const payload = buildAnnotationSnapshotPayload({
    seriesUid: scope.seriesUid, note: 'sesi uji', annotations: [normalized], featureState: { zoom: 1 },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), contract('annotation-snapshot.json'));
});

test('case create payload sends integer ids even when the UI holds strings', () => {
  const payload = buildCaseCreatePayload({
    patientId: '900000001',
    title: 'Analisis kontrak',
    items: [{
      id: '551961c9-3a64-4ab9-abad-f20df31487e4',
      study_id: '900000002',
      series_id: null,
      series_uid: 'series-kontrak',
      instance_number: 1,
      image_index: 0,
      source_instance_key: 'series:series-kontrak:image:0',
      source_kind: 'STATIC_PNG',
      viewer_type: '2d',
      radiograph_type: 'PANORAMIC',
      tooth_numbers: ['38'],
      structured_findings: [],
    }],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), contract('analysis-case-create.json'));
});

test('wire annotations never carry alias pairs', () => {
  const wire = toWireAnnotation({ ...uiAnnotation, series_uid: 'a', viewer_type: '2d', review_status: 'draft' });
  for (const alias of ['annotation_type', 'seriesUid', 'viewerType', 'reviewStatus', 'confidenceScore', 'sliceAxis']) {
    assert.equal(alias in wire, false, alias);
  }
});

test('toIntegerId rejects values that are not integers', () => {
  assert.equal(toIntegerId('12'), 12);
  assert.equal(toIntegerId(7), 7);
  for (const bad of ['', null, undefined, 'abc', '1.5', NaN]) assert.equal(toIntegerId(bad), null);
});

test('shared study is built from the nested share payload and the gallery series', () => {
  const study = buildSharedStudy(
    { study: { id: 4, folderName: 'study_x', originalName: 'Panoramik' }, expiresAt: '2027-01-01T00:00:00Z' },
    [{ series_uid: 'sr', type: 'Structured Report' }, { series_uid: 'pan', type: '2D Image' }],
    'token-uji',
  );
  assert.equal(study.id, 4);
  assert.equal(study.selectedSeriesUid, 'pan');
  assert.deepEqual(study.series.map((s) => s.series_uid), ['pan']);
  assert.equal(study.readOnly, true);
  assert.equal(study.patientName, '');
});
