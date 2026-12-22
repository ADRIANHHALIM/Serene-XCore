import { indexToWorld, sampleNearest, storedToNative, worldToIndex } from '../volume/sourceVolume.mjs';

/** Points a tool needs before the object is complete. */
export const POINTS_NEEDED = Object.freeze({ distance: 2, angle: 3, probe: 1 });

const subtract = (a, b) => a.map((value, axis) => value - b[axis]);
const length = (vector) => Math.hypot(...vector);

/** Value of a measurement from its millimetre points; never stored without them. */
export function measure(object, volume = null) {
  const [a, b, c] = object.points;
  if (object.kind === 'distance') return { value: length(subtract(b, a)), unit: 'mm' };
  if (object.kind === 'angle') {
    const u = subtract(a, b);
    const w = subtract(c, b);
    const denominator = length(u) * length(w);
    if (denominator === 0) return { value: 0, unit: '°' };
    const cosine = u.reduce((sum, value, axis) => sum + (value * w[axis]), 0) / denominator;
    return { value: (Math.acos(Math.max(-1, Math.min(1, cosine))) * 180) / Math.PI, unit: '°' };
  }
  if (object.kind === 'probe' && volume) {
    const stored = sampleNearest(volume, worldToIndex(volume, a));
    return { value: stored === null ? null : storedToNative(volume, stored), unit: '' };
  }
  return { value: null, unit: '' };
}

const RECORD_KIND = { distance: 'distance_slice', angle: 'angle_slice', probe: 'probe_slice' };
const OBJECT_KIND = Object.fromEntries(Object.entries(RECORD_KIND).map(([kind, record]) => [record, kind]));
const RECORD_PREFIX = 'measurement-slice-';

/** Workspace object to the measurement record stored with the study's annotations. */
export function toMeasurementRecord(object, volume) {
  const { value, unit } = measure(object, volume);
  const plane = volume.planes[object.planeId];
  const sliceIndex = Math.round(worldToIndex(volume, object.points[0])[plane.n.axis]);
  const coordinates = object.kind === 'distance'
    ? { world_start: object.points[0], world_end: object.points[1] }
    : { world_points: object.points };
  return {
    id: `${RECORD_PREFIX}${object.id}`,
    type: 'measurement',
    series_uid: volume.seriesUid,
    viewer_type: 'slice',
    slice_axis: object.planeId,
    slice_index: sliceIndex,
    label: object.label || '',
    color: null,
    coordinates: { ...coordinates, coordinate_space: 'world_mm' },
    metadata: {
      clinical_record_type: 'measurement',
      measurement_kind: RECORD_KIND[object.kind],
      measurement_source_id: object.id,
      finding_type: 'measurement',
      severity: 'S1',
      axis: object.planeId,
      slice_index: sliceIndex,
      coordinate_system: 'world_mm',
      unit: unit === '°' ? 'degree' : unit || 'grey_value',
      distance_mm: object.kind === 'distance' ? value : null,
      angle_degrees: object.kind === 'angle' ? value : null,
      grey_value: object.kind === 'probe' ? value : null,
      // How the number was obtained, so it can be judged or recomputed later.
      measured_on: 'source_volume',
      dimensions: volume.dimensions,
      spacing: volume.spacing,
      locked: Boolean(object.locked),
    },
    review_status: object.reviewStatus || 'draft',
    confidence_score: 0.95,
  };
}

const isPoint = (point) => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);

/** Inverse of `toMeasurementRecord`; returns `null` for records it cannot represent. */
export function fromMeasurementRecord(record) {
  const kind = OBJECT_KIND[record?.metadata?.measurement_kind];
  if (!kind) return null;
  const { world_start: start, world_end: end, world_points: many } = record.coordinates || {};
  const points = kind === 'distance' ? [start, end] : (many || []).slice(0, POINTS_NEEDED[kind]);
  if (points.length !== POINTS_NEEDED[kind] || !points.every(isPoint)) return null;
  const prefixed = String(record.id || '');
  return {
    id: record.metadata.measurement_source_id
      || (prefixed.startsWith(RECORD_PREFIX) ? prefixed.slice(RECORD_PREFIX.length) : prefixed),
    kind,
    planeId: record.slice_axis || record.metadata.axis,
    points,
    label: /^[\d.,]+\s*(mm|deg)$/.test(record.label || '') ? '' : record.label || '',
    locked: Boolean(record.metadata.locked),
    reviewStatus: record.review_status || 'draft',
  };
}

/** True when an object belongs to the slice being shown (within half a slice). */
export function isOnSlice(object, volume, plane, n) {
  return object.planeId === plane.id
    && object.points.some((point) => Math.abs(worldToIndex(volume, point)[plane.n.axis] - n) <= 0.5);
}

export const pointToWorld = indexToWorld;
