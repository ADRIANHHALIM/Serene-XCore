import { computePerioBoneLoss } from '../../utils/annotationGeometry.mjs';
import { isAbout, knowsLength } from '../volume/radiograph.mjs';
import { codesFor, conditionOf, isTooth } from './dentalCodes.mjs';
import { extentOfMask, readMask, toText, volumeOf } from '../volume/mask.mjs';
import { sampleNearest, storedToNative, worldToIndex } from '../volume/sourceVolume.mjs';

/**
 * Tools that come in more than one way of drawing. A root canal is not straight, and the angles of
 * Schneider (canal curvature) and Winter (third molars) are between two separate lines,
 * not inside a corner.
 */
export const VARIANTS = Object.freeze({
  distance: { straight: 'distance', curve: 'path' },
  angle: { corner: 'angle', lines: 'axes' },
  joint: { click: 'joint', poles: 'jointPoles' },
  segment: { click: 'segment', outline: 'segmentOutline', paint: 'segmentPaint', erase: 'segmentErase' },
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

/** Points a kind needs before it is complete; a path has as many as the person wants. */
export const POINTS_NEEDED = Object.freeze({ path: Infinity, region: Infinity, segmentOutline: Infinity, brush: Infinity, ellipse: 2, axes: 4, distance: 2, angle: 3, probe: 1, arrow: 2, text: 1, implant: 2, perio: 3, calibrate: 2, jointPoles: 2 });

/** Kinds with as many points as the person wants, and the fewest that mean something. */
export const FEWEST = Object.freeze({ path: 2, region: 3, segmentOutline: 3, brush: 2 });
/** Drawn in one stroke with the button held down. An outline can also be clicked point by point. */
export const isStroke = (kind) => ['brush', 'region', 'segmentOutline', 'segmentPaint', 'segmentErase'].includes(kind);
/** Drawn as a closed line. */
export const isOutline = (kind) => kind === 'region' || kind === 'segmentOutline';
/** Works on the segment that is selected, a ball at a time. */
export const isSegmentBrush = (kind) => kind === 'segmentPaint' || kind === 'segmentErase';

/** An ellipse is kept as the ends of its two axes: [left, right, top, bottom]. */
export const ellipseEnds = ([x0, y0], [x1, y1]) => [[Math.min(x0, x1), (y0 + y1) / 2], [Math.max(x0, x1), (y0 + y1) / 2], [(x0 + x1) / 2, Math.min(y0, y1)], [(x0 + x1) / 2, Math.max(y0, y1)]];

/** Moving one end of an axis leaves the opposite end where it is and re-centres the other axis. */
export function reshapeEllipse(points, index, delta) {
  const across = points[index ^ 1];
  const axis = subtract(points[index], across);
  const long = length(axis) || 1;
  const by = axis.reduce((sum, value, i) => sum + (value * delta[i]), 0) / long;
  const reach = Math.max(0.5, long + by);
  const shift = axis.map((value) => (value / long) * (reach - long));
  const others = index < 2 ? [2, 3] : [0, 1];
  return points.map((point, i) => {
    if (i === index) return point.map((value, k) => value + shift[k]);
    return others.includes(i) ? point.map((value, k) => value + (shift[k] / 2)) : point;
  });
}

/** Fewer points, same line: a stroke has one every few pixels of the hand's way. */
export function thinned(points, tolerance) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points.at(-1)];
  const along = subtract(b, a);
  const long = length(along);
  let [far, at] = [0, 0];
  for (let i = 1; i < points.length - 1; i += 1) {
    const d = subtract(points[i], a);
    const t = long ? Math.max(0, Math.min(1, d.reduce((sum, value, k) => sum + (value * along[k]), 0) / (long * long))) : 0;
    const off = length(d.map((value, k) => value - (along[k] * t)));
    if (off > far) [far, at] = [off, i];
  }
  return far <= tolerance ? [a, b] : [...thinned(points.slice(0, at + 1), tolerance).slice(0, -1), ...thinned(points.slice(at), tolerance)];
}

/** What of a case the solid scan shows. */
export const solids = ({ objects, hiddenIds = [] }) => objects.filter((o) => (['implant', 'segment'].includes(o.kind) || (o.kind === 'nerve' && o.points.length > 1)) && !hiddenIds.includes(o.id));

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

/** Area inside a closed outline that lies in any plane. */
function areaOf(points) {
  const sum = [0, 0, 0];
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    for (let k = 0; k < 3; k += 1) sum[k] += ((p[(k + 1) % 3] || 0) * (q[(k + 2) % 3] || 0)) - ((p[(k + 2) % 3] || 0) * (q[(k + 1) % 3] || 0));
  });
  return length(sum) / 2;
}

/** Value of a measurement from its points; never stored without them. */
export function measure(object, volume = null) {
  const [a, b, c] = object.points;
  const about = isAbout(volume);
  if (object.kind === 'ellipse' || object.kind === 'region') {
    // An area needs a scale that holds in both directions; a panoramic often has it in one.
    const known = !volume?.flat || Boolean(volume.scale && !volume.scale.upright);
    const points = known ? object.points.map((point) => scaled(volume, point)) : object.points;
    const unit = known ? 'mm²' : 'px²';
    const sign = known && about ? { about } : {};
    if (object.kind === 'region') return { value: areaOf(points), unit, ...sign };
    const size = [length(subtract(points[1], points[0])), length(subtract(points[3], points[2]))];
    return { value: (Math.PI * size[0] * size[1]) / 4, unit, size, ...sign };
  }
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
  // Where the edge lies is a judgement, by a computer or by hand: the volume is an estimate.
  if (object.kind === 'segment') return { value: volumeOf(object.mask, volume), unit: 'mm³', extent: extentOfMask(object.mask, volume), about: true };
  if (object.kind === 'probe' && volume) {
    const stored = sampleNearest(volume, worldToIndex(volume, a));
    return { value: stored === null ? null : storedToNative(volume, stored), unit: 'GV' };
  }
  return { value: null, unit: '' };
}

const RECORD_KIND = { joint: 'jaw_joint', segment: 'segment_volume', ellipse: 'ellipse_slice', region: 'region_slice', brush: 'brush_slice', path: 'path_slice', axes: 'axes_slice', distance: 'distance_slice', angle: 'angle_slice', probe: 'probe_slice', arrow: 'note_arrow', text: 'note_text', arch: 'arch_curve', keyview: 'key_view' };
const OBJECT_KIND = Object.fromEntries(Object.entries(RECORD_KIND).map(([kind, record]) => [record, kind]));
// The database accepts a fixed set of types; what the record means is in its metadata.
const RECORD_TYPE = { segment: 'region', ellipse: 'circle', region: 'region', brush: 'brush', arrow: 'arrow', text: 'text', arch: 'freehand', keyview: 'region' };
const RECORD_PREFIX = 'measurement-slice-';
export const BRUSH_MM = 1.5;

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
    coordinates: { ...coordinates, coordinate_space: 'world_mm', ...(object.kind === 'segment' ? { mask: { ...object.mask, runs: toText(object.mask.runs) } } : {}) },
    metadata: {
      record_schema: 'workspace/1', // tells the server to check the geometry in millimetres
      clinical_record_type: type === 'measurement' ? 'measurement' : 'workspace_object',
      measurement_kind: RECORD_KIND[object.kind],
      measurement_source_id: object.id,
      finding_type: type === 'measurement' ? 'measurement' : 'other',
      severity: 'S1', // asked for by the format of the record, chosen by nobody
      severity_unset: true,
      axis: object.planeId,
      ...(object.sliceAxes ? { slice_axes: object.sliceAxes } : {}),
      slice_index: sliceIndex,
      coordinate_system: 'world_mm',
      unit: unit === '°' ? 'degree' : (object.kind === 'probe' ? 'grey_value' : unit || null),
      distance_mm: unit === 'mm' ? value : null,
      angle_degrees: unit === '°' ? value : null,
      grey_value: object.kind === 'probe' ? value : null,
      // How the number was obtained, so it can be judged or recomputed later.
      measured_on: 'source_volume',
      dimensions: volume.dimensions,
      spacing: volume.spacing,
      locked: Boolean(object.locked),
      ...codesFor(object),
      ...(unit === 'mm²' ? { lesion_area_mm2: value } : {}),
      ...(object.kind === 'brush' ? { brush_width_mm: object.width } : {}),
      ...(object.kind === 'segment' ? { volume_mm3: value, extent_mm: extentOfMask(object.mask, volume), edge_checked: Boolean(object.checked), outlines: object.keys, colour: object.colour } : {}),
      ...(object.kind === 'joint' ? { joint: { side: object.side, spaces: object.spaces, checked: Boolean(object.checked) } } : {}),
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

/** A joint has two poles and two points for each space it names; anything else is not one. */
function readJoint(stored, points) {
  const spaces = Array.isArray(stored?.spaces) ? stored.spaces : [];
  const known = spaces.every((space, i) => ['front', 'top', 'back'].includes(space) && spaces.indexOf(space) === i);
  return known && points.length === 2 + (2 * spaces.length) ? { planeId: null, side: stored?.side || 'unknown', spaces, checked: Boolean(stored?.checked) } : null;
}

/** Inverse of `toRecord`; returns `null` for records it cannot represent. */
export function fromRecord(record, volume = null) {
  const kind = OBJECT_KIND[record?.metadata?.measurement_kind];
  if (!kind) return null;
  const { world_start: start, world_end: end, world_points: many = [] } = record.coordinates || {};
  const all = kind === 'distance' ? [start, end] : many;
  const fewest = { arch: 3, ellipse: 4, joint: 2, ...FEWEST }[kind] || POINTS_NEEDED[kind] || 1;
  const points = ['arch', 'joint'].includes(kind) || FEWEST[kind] ? all : all.slice(0, fewest);
  if (points.length < fewest || !points.every(isPoint)) return null;
  const { metadata } = record;
  const joint = kind === 'joint' ? readJoint(metadata.joint, points) : null;
  if (kind === 'joint' && !joint) return null;
  const mask = kind === 'segment' ? readMask(record.coordinates.mask, volume) : null;
  if (kind === 'segment' && !mask) return null;
  const prefixed = String(record.id || '');
  return {
    id: metadata.measurement_source_id || (prefixed.startsWith(RECORD_PREFIX) ? prefixed.slice(RECORD_PREFIX.length) : prefixed),
    kind,
    planeId: record.slice_axis || metadata.axis,
    ...(Array.isArray(metadata.slice_axes) && metadata.slice_axes.length === 2 && metadata.slice_axes.every(isPoint)
      ? { sliceAxes: metadata.slice_axes } : {}),
    points,
    label: /^[\d.,]+\s*(mm|deg)$/.test(record.label || '') ? '' : record.label || '',
    locked: Boolean(metadata.locked),
    ...codesIn(metadata),
    reviewStatus: record.review_status || 'draft',
    ...(joint || {}),
    ...(kind === 'keyview' ? { look: metadata.look } : {}),
    ...(kind === 'segment' ? { planeId: null, mask, checked: Boolean(metadata.edge_checked), keys: metadata.outlines || null, colour: Number(metadata.colour) || 0 } : {}),
    ...(kind === 'brush' ? { width: Number(metadata.brush_width_mm) || BRUSH_MM } : {}),
    ...(kind === 'arch' ? { midline: metadata.midline_mm ?? null } : {}),
  };
}
