import { computePerioBoneLoss } from '../../utils/annotationGeometry.mjs';
import { isAbout, knowsLength } from '../volume/radiograph.mjs';
import { sampleNearest, storedToNative, worldToIndex } from '../volume/sourceVolume.mjs';

/** Points a tool needs before the object is complete. */
export const POINTS_NEEDED = Object.freeze({ distance: 2, angle: 3, probe: 1, arrow: 2, text: 1, implant: 2, perio: 3, calibrate: 2 });

/** Notes say something in words; they have no value to compute. */
export const isTextual = (kind) => kind === 'arrow' || kind === 'text';

const subtract = (a, b) => a.map((value, axis) => value - b[axis]);
const length = (vector) => Math.hypot(...vector);

/** Lengths of a picture in millimetres, or in pixels while nobody knows its scale. */
const scaled = (volume, vector) => (volume?.flat ? vector.map((value, axis) => value * (volume.scale?.mm[axis] ?? 1)) : vector);

/** Value of a measurement from its points; never stored without them. */
export function measure(object, volume = null) {
  const [a, b, c] = object.points;
  const about = isAbout(volume);
  if (object.kind === 'distance') {
    return knowsLength(volume, [a, b])
      ? { value: length(scaled(volume, subtract(b, a))), unit: 'mm', ...(about ? { about } : {}) }
      : { value: length(subtract(b, a)), unit: 'px' };
  }
  if (object.kind === 'angle') {
    const u = scaled(volume, subtract(a, b));
    const w = scaled(volume, subtract(c, b));
    const denominator = length(u) * length(w);
    if (denominator === 0) return { value: 0, unit: '°' };
    const cosine = u.reduce((sum, value, axis) => sum + (value * w[axis]), 0) / denominator;
    return { value: (Math.acos(Math.max(-1, Math.min(1, cosine))) * 180) / Math.PI, unit: '°' };
  }
  if (object.kind === 'perio') {
    // A share of the root length: right with or without a scale.
    const [cej, crest, apex] = object.points.map((point) => { const [x, y] = scaled(volume, point); return { x, y }; });
    const loss = computePerioBoneLoss(cej, crest, apex);
    return { value: loss.valid ? loss.percentage : null, unit: '%', lossMm: volume?.scale && loss.valid && knowsLength(volume, [a, c]) ? loss.lossPx : null, ...(about ? { about } : {}) };
  }
  if (object.kind === 'probe' && volume) {
    const stored = sampleNearest(volume, worldToIndex(volume, a));
    return { value: stored === null ? null : storedToNative(volume, stored), unit: '' };
  }
  return { value: null, unit: '' };
}

const RECORD_KIND = { distance: 'distance_slice', angle: 'angle_slice', probe: 'probe_slice', arrow: 'note_arrow', text: 'note_text', arch: 'arch_curve', keyview: 'key_view' };
const OBJECT_KIND = Object.fromEntries(Object.entries(RECORD_KIND).map(([kind, record]) => [record, kind]));
// The database accepts a fixed set of types; what the record means is in its metadata.
const RECORD_TYPE = { arrow: 'arrow', text: 'text', arch: 'freehand', keyview: 'region' };
const RECORD_PREFIX = 'measurement-slice-';

/** Workspace object to the record stored with the study's annotations. */
export function toRecord(object, volume) {
  const { value, unit } = measure(object, volume);
  const plane = volume.planes[object.planeId];
  const sliceIndex = plane ? Math.round(worldToIndex(volume, object.points[0])[plane.n.axis]) : null;
  const type = RECORD_TYPE[object.kind] || 'measurement';
  const coordinates = object.kind === 'distance'
    ? { world_start: object.points[0], world_end: object.points[1] }
    : { world_points: object.points };
  return {
    id: `${RECORD_PREFIX}${object.id}`,
    type,
    series_uid: volume.seriesUid,
    viewer_type: 'slice',
    slice_axis: plane ? object.planeId : null,
    slice_index: sliceIndex,
    label: object.label || '',
    color: null,
    coordinates: { ...coordinates, coordinate_space: 'world_mm' },
    metadata: {
      record_schema: 'workspace/1', // tells the server to check the geometry in millimetres
      clinical_record_type: type === 'measurement' ? 'measurement' : 'workspace_object',
      measurement_kind: RECORD_KIND[object.kind],
      measurement_source_id: object.id,
      finding_type: type === 'measurement' ? 'measurement' : 'other',
      severity: 'S1',
      axis: object.planeId,
      slice_index: sliceIndex,
      coordinate_system: 'world_mm',
      unit: unit === '°' ? 'degree' : unit || (object.kind === 'probe' ? 'grey_value' : null),
      distance_mm: object.kind === 'distance' ? value : null,
      angle_degrees: object.kind === 'angle' ? value : null,
      grey_value: object.kind === 'probe' ? value : null,
      // How the number was obtained, so it can be judged or recomputed later.
      measured_on: 'source_volume',
      dimensions: volume.dimensions,
      spacing: volume.spacing,
      locked: Boolean(object.locked),
      ...(object.kind === 'keyview' ? { look: object.look } : {}),
      ...(object.kind === 'arch' ? { midline_mm: object.midline ?? null } : {}),
    },
    review_status: object.reviewStatus || 'draft',
    confidence_score: 0.95,
  };
}

const isPoint = (point) => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);

/** Inverse of `toRecord`; returns `null` for records it cannot represent. */
export function fromRecord(record) {
  const kind = OBJECT_KIND[record?.metadata?.measurement_kind];
  if (!kind) return null;
  const { world_start: start, world_end: end, world_points: many = [] } = record.coordinates || {};
  const all = kind === 'distance' ? [start, end] : many;
  const points = kind === 'arch' ? all : all.slice(0, POINTS_NEEDED[kind] || 1);
  if (points.length < (kind === 'arch' ? 3 : POINTS_NEEDED[kind] || 1) || !points.every(isPoint)) return null;
  const { metadata } = record;
  const prefixed = String(record.id || '');
  return {
    id: metadata.measurement_source_id || (prefixed.startsWith(RECORD_PREFIX) ? prefixed.slice(RECORD_PREFIX.length) : prefixed),
    kind,
    planeId: record.slice_axis || metadata.axis,
    points,
    label: /^[\d.,]+\s*(mm|deg)$/.test(record.label || '') ? '' : record.label || '',
    locked: Boolean(metadata.locked),
    reviewStatus: record.review_status || 'draft',
    ...(kind === 'keyview' ? { look: metadata.look } : {}),
    ...(kind === 'arch' ? { midline: metadata.midline_mm ?? null } : {}),
  };
}
