import { build2DMeasurementRecord, isPersistedMeasurementRecord, measurement2DFromRecord } from '../../utils/clinicalPersistenceRecords.mjs';
import { codesFor, isTooth } from './dentalCodes.mjs';
import { codesIn, ellipseEnds, measure, toRecord } from './measurements.mjs';

/**
 * Radiograph objects in the format the app has always stored them in: positions as a
 * share of the picture. Cases, reports and the older viewer read the same records, and
 * anything a record says that this workspace does not know is carried along unchanged.
 */

const BRUSH_PX = 14; // how wide the older viewer painted
const METHOD = { manual: 'manual', object: 'dicom_header', device: 'device_profile', borrowed: 'same_size', corrected: 'dicom_corrected', detector: 'dicom_detector', unstated: 'dicom_unstated' };
// Texts the older viewer wrote by itself. They would go stale, so they are not notes.
const AUTOMATIC_LABEL = /^-?[\d.,]+\s*(mm|px|°|deg)(?!\w)|^[\d.,]+% • /;

/** A tooth the older viewer wrote in another notation is not ours to erase. */
const codesOver = (object, known) => {
  const codes = codesFor(object);
  return codes.tooth_number || !known.tooth_number || isTooth(String(known.tooth_number)) ? codes : { ...codes, tooth_number: known.tooth_number };
};

/** The older review form asks for one of these two. */
function areaIn(object, volume) {
  const { value, unit } = object.kind === 'brush' ? { value: object.points.length * object.width, unit: 'px²' } : measure(object, volume);
  return unit === 'mm²' ? { lesion_area_mm2: value, lesion_area_px: undefined } : { lesion_area_px: value, lesion_area_mm2: undefined };
}

const toXY = ([x, y]) => ({ x, y });
const fromXY = ({ x, y }) => [Number(x), Number(y), 0];
const share = (volume) => ([x, y]) => ({
  x: Math.max(0, Math.min(1, x / volume.dimensions[0])),
  y: Math.max(0, Math.min(1, y / volume.dimensions[1])),
});
const unshare = (volume) => ({ x, y }) => [Number(x) * volume.dimensions[0], Number(y) * volume.dimensions[1], 0];
const isShare = (point) => Number.isFinite(Number(point?.x)) && Number.isFinite(Number(point?.y));

export function toPictureRecord(object, volume) {
  const [sourceWidth, sourceHeight] = volume.dimensions;
  const known = object.record?.metadata || {};
  const kept = object.record ? { review_status: object.record.review_status, confidence_score: object.record.confidence_score } : {};
  if (['keyview', 'path', 'axes'].includes(object.kind)) return { ...toRecord(object, volume), viewer_type: '2d' };
  if (['distance', 'angle', 'perio'].includes(object.kind)) {
    // How it was calibrated then says nothing about now.
    const rest = { ...known, calibration_method: undefined, pixel_spacing_mm: undefined, persisted_annotation_id: undefined };
    const points = object.points.map(toXY);
    // What is not shown in millimetres is not stored in millimetres either.
    const found = measure(object, volume);
    const inMm = object.kind === 'perio' ? found.lossMm !== null : found.unit !== 'px';
    const record = build2DMeasurementRecord({
      id: object.id, kind: object.kind, label: object.label, points, start: points[0], end: points[1], metadata: { ...rest, ...codesOver(object, known), locked: Boolean(object.locked) },
    }, {
      viewerType: '2d', seriesUid: volume.seriesUid, sourceWidth, sourceHeight,
      pixelSpacing: (inMm && volume.scale?.mm[0]) || null, calibrationMethod: (inMm && METHOD[volume.scale?.source]) || 'uncalibrated',
    });
    // The stage is decided at the chair, from attachment loss; a picture cannot give it.
    if (object.kind === 'perio' && record) { record.label = object.label; delete record.metadata.perio_stage; }
    return record && { ...record, ...kept };
  }
  const points = object.points.map(share(volume));
  const base = {
    ...(object.record || {}),
    id: object.record?.id || `workspace-2d-${object.id}`,
    series_uid: volume.seriesUid,
    viewer_type: '2d',
    label: object.label,
    metadata: { finding_type: 'other', severity: 'S1', ...(known.severity ? {} : { severity_unset: true }), ...known, ...codesOver(object, known), source_width: sourceWidth, source_height: sourceHeight, locked: Boolean(object.locked) },
    review_status: 'draft',
    ...kept,
  };
  if (object.kind === 'text') return { ...base, type: 'text', coordinates: points[0] };
  if (object.kind === 'arrow') return { ...base, type: 'arrow', coordinates: { start: points[0], end: points[1] } };
  if (object.asRead && Object.entries(object.asRead).every(([key, value]) => object[key] === value)) return object.record;
  // Outlines in the older viewer's own form: it draws them, and what it drew opens here.
  if (object.kind === 'ellipse') {
    const [left, right, top, bottom] = points;
    return { ...base, type: 'circle', coordinates: { start: { x: left.x, y: top.y }, end: { x: right.x, y: bottom.y } }, metadata: { ...base.metadata, ...areaIn(object, volume) } };
  }
  if (object.kind === 'region') return { ...base, type: base.type === 'freehand' ? 'freehand' : 'region', coordinates: { ...base.coordinates, path: points }, metadata: { ...base.metadata, ...areaIn(object, volume) } };
  // A straight stroke is two points, and the format of these records asks for three.
  const stroke = points.length === 2 ? [points[0], { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 }, points[1]] : points;
  if (object.kind === 'brush') return { ...base, type: 'brush', coordinates: { ...base.coordinates, path: stroke }, metadata: { ...base.metadata, ...areaIn(object, volume), brush_width_px: object.width } };
  return object.record; // anything else from the older viewer: shown, never rewritten
}

/** What was only looked at goes back exactly as it came. */
const untouched = (object) => ({ ...object, asRead: Object.fromEntries(['points', 'label', 'locked', 'tooth', 'condition'].map((key) => [key, object[key]])) });

export function fromPictureRecord(record, volume) {
  if (record.metadata?.record_schema) return null; // written in the workspace's own form
  const base = {
    planeId: 'image',
    label: AUTOMATIC_LABEL.test(record.label || '') ? '' : record.label || '',
    locked: Boolean(record.metadata?.locked),
    ...codesIn(record.metadata),
    reviewStatus: record.review_status || 'draft',
    record,
  };
  if (isPersistedMeasurementRecord(record)) {
    const found = measurement2DFromRecord(record, { sourceWidth: volume.dimensions[0], sourceHeight: volume.dimensions[1] });
    if (!found) return null;
    return { ...base, id: found.id, kind: found.kind, points: (found.points || [found.start, found.end]).map(fromXY) };
  }
  const id = String(record.id).replace(/^workspace-2d-/, '');
  const { coordinates = {}, type } = record;
  const at = unshare(volume);
  if (type === 'text' && isShare(coordinates)) return { ...base, id, kind: 'text', points: [at(coordinates)] };
  if (isShare(coordinates.start) && isShare(coordinates.end)) {
    const [start, end] = [at(coordinates.start), at(coordinates.end)];
    if (type === 'arrow') return { ...base, id, kind: 'arrow', points: [start, end] };
    return untouched({ ...base, id, kind: 'ellipse', points: ellipseEnds(start, end).map(([x, y]) => [x, y, 0]) });
  }
  if (Array.isArray(coordinates.path) && coordinates.path.length > 1 && coordinates.path.every(isShare)) {
    const points = coordinates.path.map(at);
    if (type === 'brush') return untouched({ ...base, id, kind: 'brush', width: Number(record.metadata?.brush_width_px) || BRUSH_PX, points });
    if (points.length > 2) return untouched({ ...base, id, kind: 'region', points });
    return { ...base, id, kind: 'shape', shape: 'line', points };
  }
  return null;
}
