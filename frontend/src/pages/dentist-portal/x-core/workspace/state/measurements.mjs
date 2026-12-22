import { computePerioBoneLoss } from '../../utils/annotationGeometry.mjs';
import { isAbout, knowsLength } from '../volume/radiograph.mjs';
import { codesFor, conditionOf, isTooth } from './dentalCodes.mjs';
import { sampleNearest, storedToNative, worldToIndex } from '../volume/sourceVolume.mjs';

/**
 * Two tools come in two ways of drawing. A root canal is not straight, and the angles of
 * Schneider (canal curvature) and Winter (third molars) are between two separate lines,
 * not inside a corner.
 */
export const VARIANTS = Object.freeze({
  distance: { straight: 'distance', curve: 'path' },
  angle: { corner: 'angle', lines: 'axes' },
});
export const kindDrawn = ({ tool, variants }) => VARIANTS[tool]?.[variants[tool]] || tool;

/** The tool, and the way of using it, that draws a kind: the reverse of `kindDrawn`. */
export function toolFor(kind) {
  const [tool, ways] = Object.entries(VARIANTS).find(([, kinds]) => Object.values(kinds).includes(kind)) || [kind, {}];
  return { tool, variant: Object.keys(ways).find((variant) => ways[variant] === kind) };
}

/** A shortcut always starts the same way; pressed again, it goes on to the next one. */
export function variantByKey({ tool, variants }, pressed) {
  const ways = Object.keys(VARIANTS[pressed] || {});
  return tool === pressed ? ways[(ways.indexOf(variants[pressed]) + 1) % ways.length] : ways[0];
}

/** Crest up to this far below the enamel edge is found at healthy teeth as well. */
export const HEALTHY_CREST_MM = 2;

/** Points a kind needs before it is complete; a path has as many as the person wants. */
export const POINTS_NEEDED = Object.freeze({ path: Infinity, axes: 4, distance: 2, angle: 3, probe: 1, arrow: 2, text: 1, implant: 2, perio: 3, calibrate: 2 });

/** Notes say something in words; they have no value to compute. */
export const isTextual = (kind) => kind === 'arrow' || kind === 'text';

const subtract = (a, b) => a.map((value, axis) => value - b[axis]);
const length = (vector) => Math.hypot(...vector);

/** Lengths of a picture in millimetres, or in pixels while nobody knows its scale. */
const scaled = (volume, vector) => (volume?.flat ? vector.map((value, axis) => value * (volume.scale?.mm[axis] ?? 1)) : vector);

function angleBetween(u, w) {
  const size = length(u) * length(w);
  if (size === 0) return 0;
  const cosine = u.reduce((sum, value, axis) => sum + (value * w[axis]), 0) / size;
  return (Math.acos(Math.max(-1, Math.min(1, cosine))) * 180) / Math.PI;
}

/** Value of a measurement from its points; never stored without them. */
export function measure(object, volume = null) {
  const [a, b, c] = object.points;
  const about = isAbout(volume);
  if (object.kind === 'distance') {
    return knowsLength(volume, [a, b])
      ? { value: length(scaled(volume, subtract(b, a))), unit: 'mm', ...(about ? { about } : {}) }
      : { value: length(subtract(b, a)), unit: 'px' };
  }
  if (object.kind === 'path') {
    const pairs = object.points.slice(1).map((point, i) => [object.points[i], point]);
    const known = pairs.every((pair) => knowsLength(volume, pair));
    const value = pairs.reduce((sum, [from, to]) => sum + length(known ? scaled(volume, subtract(to, from)) : subtract(to, from)), 0);
    return known ? { value, unit: 'mm', ...(about ? { about } : {}) } : { value, unit: 'px' };
  }
  if (object.kind === 'axes') {
    // Between the directions in which both lines were drawn, crown to apex.
    return { value: angleBetween(scaled(volume, subtract(b, a)), scaled(volume, subtract(object.points[3], c))), unit: '°' };
  }
  if (object.kind === 'angle') {
    return { value: angleBetween(scaled(volume, subtract(a, b)), scaled(volume, subtract(c, b))), unit: '°' };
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

const RECORD_KIND = { path: 'path_slice', axes: 'axes_slice', distance: 'distance_slice', angle: 'angle_slice', probe: 'probe_slice', arrow: 'note_arrow', text: 'note_text', arch: 'arch_curve', keyview: 'key_view' };
const OBJECT_KIND = Object.fromEntries(Object.entries(RECORD_KIND).map(([kind, record]) => [record, kind]));
// The database accepts a fixed set of types; what the record means is in its metadata.
const RECORD_TYPE = { arrow: 'arrow', text: 'text', arch: 'freehand', keyview: 'region' };
const RECORD_PREFIX = 'measurement-slice-';

/**
 * Record ids are unique in the whole database, not in a study. Drawn objects have their
 * own; the one arch of a scan is always called 'arch' here, so its record adds whose it is.
 */
const recordId = ({ id }, volume, studyId) => `${RECORD_PREFIX}${id === 'arch' ? `arch-${studyId}-${volume.seriesUid}` : id}`;

/** Workspace object to the record stored with the study's annotations. */
export function toRecord(object, volume, studyId = null) {
  const { value, unit } = measure(object, volume);
  const plane = volume.planes[object.planeId];
  const sliceIndex = plane ? Math.round(worldToIndex(volume, object.points[0])[plane.n.axis]) : null;
  const type = RECORD_TYPE[object.kind] || 'measurement';
  const coordinates = object.kind === 'distance'
    ? { world_start: object.points[0], world_end: object.points[1] }
    : { world_points: object.points };
  return {
    id: recordId(object, volume, studyId),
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
      distance_mm: unit === 'mm' ? value : null,
      angle_degrees: unit === '°' ? value : null,
      grey_value: object.kind === 'probe' ? value : null,
      // How the number was obtained, so it can be judged or recomputed later.
      measured_on: 'source_volume',
      dimensions: volume.dimensions,
      spacing: volume.spacing,
      locked: Boolean(object.locked),
      ...codesFor(object),
      ...(object.kind === 'keyview' ? { look: object.look } : {}),
      ...(object.kind === 'arch' ? { midline_mm: object.midline ?? null } : {}),
    },
    review_status: object.reviewStatus || 'draft',
    confidence_score: 0.95,
  };
}

/** Tooth and condition as they were chosen, from any record that carries them. */
export const codesIn = ({ tooth_number: tooth, condition_code: condition } = {}) => ({
  tooth: isTooth(String(tooth ?? '')) ? String(tooth) : '',
  condition: conditionOf(condition) ? condition : '',
});

const isPoint = (point) => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);

/** Inverse of `toRecord`; returns `null` for records it cannot represent. */
export function fromRecord(record) {
  const kind = OBJECT_KIND[record?.metadata?.measurement_kind];
  if (!kind) return null;
  const { world_start: start, world_end: end, world_points: many = [] } = record.coordinates || {};
  const all = kind === 'distance' ? [start, end] : many;
  const fewest = { arch: 3, path: 2 }[kind] || POINTS_NEEDED[kind] || 1;
  const points = kind === 'arch' || kind === 'path' ? all : all.slice(0, fewest);
  if (points.length < fewest || !points.every(isPoint)) return null;
  const { metadata } = record;
  const prefixed = String(record.id || '');
  return {
    id: metadata.measurement_source_id || (prefixed.startsWith(RECORD_PREFIX) ? prefixed.slice(RECORD_PREFIX.length) : prefixed),
    kind,
    planeId: record.slice_axis || metadata.axis,
    points,
    label: /^[\d.,]+\s*(mm|deg)$/.test(record.label || '') ? '' : record.label || '',
    locked: Boolean(metadata.locked),
    ...codesIn(metadata),
    reviewStatus: record.review_status || 'draft',
    ...(kind === 'keyview' ? { look: metadata.look } : {}),
    ...(kind === 'arch' ? { midline: metadata.midline_mm ?? null } : {}),
  };
}
