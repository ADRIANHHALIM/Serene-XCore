import {
  buildAbutmentMeshData, buildHealingCapMeshData, buildScanBodyMeshData, buildSurgicalSleeveMeshData, buildVirtualCrownMeshData, resolveImplantAttachments,
} from '../../utils/implantGeometry.mjs';
import { flatDirection, toFlat } from './arch.mjs';
import { GENERIC_SHAPE } from './implantShape.mjs';

/**
 * What stands on an implant: crown, abutment, healing cap, scan body, and the sleeve of a
 * drill guide. The shapes and the names of the fields are those of the older 3D viewer, so
 * a plan reads the same in both. They show direction and room; they are nobody's product.
 */
const PARTS = Object.freeze({
  crown: { flag: 'crownEnabled', picture: 'crown', build: buildVirtualCrownMeshData },
  abutment: { flag: 'abutmentEnabled', picture: 'abutment', build: buildAbutmentMeshData },
  healingCap: { flag: 'healingCapEnabled', picture: 'healing_cap', build: buildHealingCapMeshData },
  scanBody: { flag: 'scanBodyEnabled', picture: 'scan_body', build: buildScanBodyMeshData },
  sleeve: { flag: 'sleeveEnabled', picture: 'guide_sleeve', build: buildSurgicalSleeveMeshData },
});
export const PART_IDS = Object.freeze(Object.keys(PARTS));
/** These sit in the same socket, so only one of them can. A crown goes with an abutment. */
const SOCKET = ['abutment', 'healingCap', 'scanBody'];

export const crownForTooth = (tooth) => ({ 1: 'incisor', 2: 'incisor', 3: 'canine', 4: 'premolar', 5: 'premolar' }[String(tooth || '')[1]] || 'molar');

const settingsOf = (implant) => {
  const fields = implant.parts?.fields || {};
  return { ...fields, crownType: fields.crownType || crownForTooth(implant.tooth), diameter: implant.diameter, length: implant.length, geometryType: GENERIC_SHAPE };
};
const resolved = (implant) => resolveImplantAttachments(settingsOf(implant));
const carries = (implant) => PART_IDS.some((id) => implant.parts?.fields?.[PARTS[id].flag]);

export const partsOn = (implant) => {
  if (!carries(implant)) return [];
  const top = resolved(implant);
  return PART_IDS.filter((id) => top[PARTS[id].flag]);
};
export const abutmentAngle = (implant) => resolved(implant).abutmentAngleDeg;

/** The change that puts a part on or takes it off; `angle` goes with an abutment. */
export function switchPart(implant, id, { on = !partsOn(implant).includes(id), angle } = {}) {
  const fields = { ...implant.parts?.fields, [PARTS[id].flag]: on };
  if (on && SOCKET.includes(id)) SOCKET.filter((other) => other !== id).forEach((other) => { fields[PARTS[other].flag] = false; });
  if (on && ['healingCap', 'scanBody'].includes(id)) fields.crownEnabled = false; // both are for the time before a crown
  if (on && id === 'crown') ['healingCap', 'scanBody'].forEach((other) => { fields[PARTS[other].flag] = false; });
  if (angle !== undefined) fields.abutmentAngleDeg = angle;
  return { parts: { diameter: implant.parts?.diameter ?? implant.diameter, fields } };
}

/** The 2D viewer keeps the same choices in one object with names of its own. */
export function fromPictureParts(fields) {
  const { attachments, ...rest } = fields;
  if (!attachments) return fields;
  return { ...rest, ...Object.fromEntries(PART_IDS.map((id) => [PARTS[id].flag, Boolean(attachments[PARTS[id].picture])])) };
}
export const toPictureParts = (fields) => ({
  ...fields, attachments: Object.fromEntries(PART_IDS.map((id) => [PARTS[id].picture, Boolean(fields[PARTS[id].flag])])),
});

const minus = (a, b) => a.map((value, axis) => value - b[axis]);
const dot = (a, b) => a.reduce((sum, value, axis) => sum + (value * b[axis]), 0);
const cross = (a, b) => [(a[1] * b[2]) - (a[2] * b[1]), (a[2] * b[0]) - (a[0] * b[2]), (a[0] * b[1]) - (a[1] * b[0])];
const unit = (a) => { const size = Math.hypot(...a) || 1; return a.map((value) => value / size); };

/**
 * Which way is out of the mouth and which way is to the midline at this implant. Without
 * an arch the shape is turned to face the front, which is right for a front tooth only.
 */
export function facing(volume, arch, implant) {
  const [collar] = implant.points;
  if (volume.flat) return { out: [0, 0, 1], mesial: null };
  if (!arch) return { out: flatDirection(volume, [0, -1, 0]), mesial: null };
  const { s } = arch.locate(toFlat(volume, collar));
  const { tangent, outward } = arch.at(s);
  const towards = s <= arch.frontS ? 1 : -1;
  return { out: flatDirection(volume, [...outward, 0]), mesial: flatDirection(volume, [tangent[0] * towards, tangent[1] * towards, 0]) };
}

/**
 * The parts as surfaces in the units of the implant's own points. `units`: how many of
 * those units make a millimetre, which is 1 in a scan and pixels per millimetre in a picture.
 */
export function partSurfaces(implant, { out, mesial }, units = 1) {
  const [collar, apex] = implant.points;
  const middle = collar.map((value, axis) => (value + apex[axis]) / 2);
  const down = unit(minus(apex, collar));
  // Local axes of the shapes: x to the midline, y to the cheek or lip, z to the tip.
  const straight = minus(out, down.map((value) => value * dot(out, down)));
  const cheek = unit(Math.hypot(...straight) > 1e-3 ? straight : cross(down, Math.abs(down[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]));
  let across = cross(cheek, down);
  const mirrored = Boolean(mesial) && dot(across, mesial) < 0;
  if (mirrored) across = across.map((value) => -value);
  const settings = settingsOf(implant);
  return partsOn(implant).map((id) => {
    const { points, polys } = PARTS[id].build(settings, { radialSegments: 32 });
    const placed = [];
    for (let i = 0; i < points.length; i += 3) placed.push(middle.map((value, axis) => value + (units * ((points[i] * across[axis]) + (points[i + 1] * cheek[axis]) + (points[i + 2] * down[axis])))));
    // Cells as VTK keeps them: how many corners, then the corners.
    const triangles = [];
    for (let i = 0; i < polys.length; i += polys[i] + 1) {
      for (let k = 2; k < polys[i]; k += 1) triangles.push(mirrored ? [polys[i + 1], polys[i + k + 1], polys[i + k]] : [polys[i + 1], polys[i + k], polys[i + k + 1]]);
    }
    return { id, points: placed, triangles };
  });
}

/** Where a picture cuts a surface: pairs of points on the screen. */
export function cutSurface({ points, triangles }, toScreen) {
  const seen = points.map(toScreen);
  const cuts = [];
  triangles.forEach((corners) => {
    const ends = [];
    corners.forEach((corner, i) => {
      const [a, b] = [seen[corner], seen[corners[(i + 1) % 3]]];
      if ((a[2] <= 0) === (b[2] <= 0)) return;
      const f = a[2] / (a[2] - b[2]);
      ends.push([a[0] + ((b[0] - a[0]) * f), a[1] + ((b[1] - a[1]) * f)]);
    });
    if (ends.length === 2) cuts.push(ends);
  });
  return cuts;
}

/** The outline of its shadow, for pictures that look through the whole jaw. */
export function shadowOf({ points }, toScreen) {
  const seen = points.map(toScreen).map(([x, y]) => [x, y]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => ((a[0] - o[0]) * (b[1] - o[1])) - ((a[1] - o[1]) * (b[0] - o[0]));
  const half = (list) => list.reduce((hull, point) => {
    while (hull.length > 1 && turn(hull.at(-2), hull.at(-1), point) <= 0) hull.pop();
    return [...hull, point];
  }, []).slice(0, -1);
  return [...half(seen), ...half([...seen].reverse())];
}
