/**
 * Single place that turns UI objects into the JSON the Rust API accepts.
 *
 * The server deserializes strictly: ids are integers, and an alias pair such as
 * `type` + `annotation_type` counts as a duplicate field and rejects the whole
 * request. Payloads are therefore built from an explicit field list, never by
 * spreading UI state. `contracts/*.json` pins the result for both test suites.
 */

export const toIntegerId = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
};

const optionalInteger = (value) => (
  value === undefined || value === null || value === '' || !Number.isFinite(Number(value))
    ? null
    : Math.trunc(Number(value))
);

const optionalText = (value) => (value === undefined || value === null || value === '' ? null : String(value));

export const annotationTypeOf = (annotation) => annotation?.type || annotation?.annotation_type || '';

export const normalizeAnnotationForPersistence = (annotation, scope = {}) => {
  const metadata = { ...(annotation.metadata || {}) };
  const type = annotationTypeOf(annotation);

  if (scope.sourceWidth && !metadata.source_width) metadata.source_width = scope.sourceWidth;
  if (scope.sourceHeight && !metadata.source_height) metadata.source_height = scope.sourceHeight;
  if (type && type !== 'text') {
    metadata.finding_type = metadata.finding_type || (type === 'measurement' ? 'measurement' : 'other');
    metadata.severity = metadata.severity || 'S1';
  }

  const { annotation_type: _alias, ...rest } = annotation;
  return {
    ...rest,
    series_uid: annotation.series_uid || scope.seriesUid || scope.series_uid || '',
    viewer_type: annotation.viewer_type || scope.viewerType || scope.viewer_type || '',
    slice_axis: annotation.slice_axis ?? scope.sliceAxis ?? scope.slice_axis ?? null,
    slice_index: annotation.slice_index ?? scope.sliceIndex ?? scope.slice_index ?? null,
    type,
    metadata,
    review_status: annotation.review_status || annotation.reviewStatus || 'draft',
    reviewed_by: annotation.reviewed_by ?? annotation.reviewedBy ?? null,
    reviewed_at: annotation.reviewed_at || annotation.reviewedAt || null,
    reviewer_comment: annotation.reviewer_comment || annotation.reviewerComment || null,
    confidence_score: annotation.confidence_score ?? annotation.confidenceScore ?? 0.7,
    created_at: annotation.created_at || annotation.createdAt || new Date().toISOString(),
  };
};

export const toWireAnnotation = (annotation) => ({
  id: optionalText(annotation.id),
  type: annotationTypeOf(annotation),
  coordinates: annotation.coordinates ?? {},
  label: optionalText(annotation.label),
  color: optionalText(annotation.color),
  metadata: annotation.metadata && typeof annotation.metadata === 'object' ? annotation.metadata : {},
  series_uid: optionalText(annotation.series_uid ?? annotation.seriesUid),
  viewer_type: optionalText(annotation.viewer_type ?? annotation.viewerType),
  slice_axis: optionalText(annotation.slice_axis ?? annotation.sliceAxis),
  slice_index: optionalInteger(annotation.slice_index ?? annotation.sliceIndex),
  sop_instance_uid: optionalText(annotation.sop_instance_uid ?? annotation.sopInstanceUid),
  instance_number: optionalInteger(annotation.instance_number ?? annotation.instanceNumber),
  frame_index: optionalInteger(annotation.frame_index ?? annotation.frameIndex),
  image_index: optionalInteger(annotation.image_index ?? annotation.imageIndex),
  source_instance_key: optionalText(annotation.source_instance_key ?? annotation.sourceInstanceKey),
  review_status: annotation.review_status || annotation.reviewStatus || 'draft',
  confidence_score: Number(annotation.confidence_score ?? annotation.confidenceScore ?? 0.7),
});

const toWireAnnotations = (annotations) => (Array.isArray(annotations) ? annotations.map(toWireAnnotation) : []);

export const buildAnnotationSavePayload = ({
  seriesUid,
  viewerType,
  sourceInstanceKey,
  source_instance_key,
  annotations,
  deletedAnnotationIds = [],
}) => {
  const key = sourceInstanceKey || source_instance_key;
  return {
    series_uid: seriesUid,
    viewer_type: viewerType,
    ...(key ? { source_instance_key: String(key) } : {}),
    annotations: toWireAnnotations(annotations),
    deleted_annotation_ids: Array.isArray(deletedAnnotationIds) ? deletedAnnotationIds.map(String) : [],
  };
};

export const buildAnnotationSnapshotPayload = ({ seriesUid, note, annotations, featureState = {} }) => ({
  series_uid: seriesUid,
  note: note || '',
  annotations: toWireAnnotations(annotations),
  feature_state: featureState && typeof featureState === 'object' ? featureState : {},
});

const toWireFinding = (finding) => ({
  id: String(finding.id),
  marker_number: Number(finding.marker_number ?? finding.markerNumber),
  annotation_id: String(finding.annotation_id ?? finding.annotationId ?? ''),
  measurement_id: optionalText(finding.measurement_id ?? finding.measurementId),
  region: optionalText(finding.region),
  tooth_numbers: (finding.tooth_numbers ?? finding.toothNumbers ?? []).map(String),
  title: optionalText(finding.title),
  description: finding.description || '',
  annotation_type: optionalText(finding.annotation_type ?? finding.annotationType),
  display_order: optionalInteger(finding.display_order ?? finding.displayOrder),
});

export const toWireCaseItem = (item, displayOrder = item.display_order) => ({
  id: optionalText(item.id),
  study_id: toIntegerId(item.study_id),
  series_id: toIntegerId(item.series_id),
  series_uid: item.series_uid,
  sop_instance_uid: optionalText(item.sop_instance_uid),
  instance_number: optionalInteger(item.instance_number),
  frame_index: optionalInteger(item.frame_index),
  image_index: optionalInteger(item.image_index),
  source_kind: item.source_kind || null,
  viewer_type: item.viewer_type,
  radiograph_type: item.radiograph_type,
  tooth_numbers: (item.tooth_numbers || []).map(String),
  display_order: optionalInteger(displayOrder),
  title: item.title || '',
  findings: item.findings || '',
  structured_findings: (item.structured_findings || []).map(toWireFinding),
});

export const toWireCaseItems = (items) => (items || []).map((item, index) => toWireCaseItem(item, index));

export const buildCaseCreatePayload = ({ patientId, title, clinicalData = {}, conclusion = '', items = [] }) => ({
  patient_id: toIntegerId(patientId),
  title,
  clinical_data: clinicalData,
  conclusion,
  items: toWireCaseItems(items),
});
