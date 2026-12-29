/**
 * Anatomical planes derived from the volume's patient-space axes.
 *
 * DICOM patient space is LPS: +x left, +y posterior, +z superior. Every pane is laid
 * out in the radiological convention (patient right on screen left, head up), whatever
 * order or direction the scanner stored its voxels in. Side letters come only from the
 * recorded orientation; when it is missing the letters stay empty and the UI says so.
 */

export const PLANE_IDS = Object.freeze(['axial', 'coronal', 'sagittal']);

/**
 * Something drawn while two examinations are compared lies along the planes of the other one,
 * so in its own scan it is a little tilted. It still belongs to a slice this close by.
 */
export const TILTED_MM = 1.5;

/** The overlay and its toolbar must agree on which projections actually contain a mark. */
export function liesOnSlice(object, points, surface) {
  const tilted = object.planeId === 'oblique' && !object.sliceAxes && surface.planeId !== 'oblique';
  const near = tilted ? Math.max(TILTED_MM, surface.near) : surface.near;
  return !surface.curved && points.every(([, , off]) => Math.abs(off) <= near);
}

const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const PERMUTATIONS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

// Patient axis (0 = L, 1 = P, 2 = S) and sign for screen right, screen down and scroll-up.
const PLANE_LAYOUT = {
  axial: { right: [0, 1], down: [1, 1], normal: [2, 1] },
  coronal: { right: [0, 1], down: [2, -1], normal: [1, 1] },
  sagittal: { right: [1, 1], down: [2, -1], normal: [0, 1] },
};

const LETTERS = [['R', 'L'], ['A', 'P'], ['I', 'S']];
const OBLIQUE_THRESHOLD = 0.35; // sine of about 20 degrees

/** Letters for a patient-space direction, strongest first ("S", or "SA" when oblique). */
export function directionLetters(vector) {
  return vector
    .map((component, axis) => ({ magnitude: Math.abs(component), letter: LETTERS[axis][component > 0 ? 1 : 0] }))
    .filter(({ magnitude }) => magnitude > OBLIQUE_THRESHOLD)
    .sort((a, b) => b.magnitude - a.magnitude)
    .map(({ letter }) => letter)
    .join('');
}

/** The same for a direction in the frame of the scan; nothing when it is not known how the patient lay in it. */
export const lettersIn = ({ direction }, vector) => (direction ? directionLetters([0, 1, 2].map((axis) => vector.reduce((sum, value, i) => sum + (value * direction[i][axis]), 0))) : '');

/** For each patient axis: which volume axis follows it best, and in which sense. */
export function matchPatientAxes(direction) {
  let best = null;
  PERMUTATIONS.forEach((permutation) => {
    const score = permutation.reduce((sum, volumeAxis, patientAxis) => (
      sum + Math.abs(direction[volumeAxis][patientAxis])
    ), 0);
    if (!best || score > best.score + 1e-9) best = { score, permutation };
  });
  return best.permutation.map((volumeAxis, patientAxis) => ({
    volumeAxis,
    sign: direction[volumeAxis][patientAxis] < 0 ? -1 : 1,
  }));
}

export function buildPlanes({ dimensions, spacing, direction }) {
  const known = Array.isArray(direction);
  const axes = known ? direction : IDENTITY;
  const patient = matchPatientAxes(axes);

  const resolve = ([patientAxis, sense]) => {
    const { volumeAxis, sign } = patient[patientAxis];
    return { axis: volumeAxis, sign: sign * sense };
  };
  const letters = ({ axis, sign }) => (known ? directionLetters(axes[axis].map((c) => c * sign)) : '');
  const opposite = ({ axis, sign }) => ({ axis, sign: -sign });

  return Object.fromEntries(PLANE_IDS.map((id) => {
    const layout = PLANE_LAYOUT[id];
    const u = resolve(layout.right);
    const v = resolve(layout.down);
    const n = resolve(layout.normal);
    return [id, {
      id,
      u,
      v,
      n,
      width: dimensions[u.axis],
      height: dimensions[v.axis],
      depth: dimensions[n.axis],
      uSpacing: spacing[u.axis],
      vSpacing: spacing[v.axis],
      nSpacing: spacing[n.axis],
      labels: {
        right: letters(u),
        left: letters(opposite(u)),
        bottom: letters(v),
        top: letters(opposite(v)),
      },
    }];
  }));
}

const flip = (value, size, sign) => (sign > 0 ? value : size - 1 - value);

/** Pane pixel (u, v; pixel centres on integers) at volume slice `n` to voxel index. */
export function planeToIndex(plane, u, v, n) {
  const index = [0, 0, 0];
  index[plane.u.axis] = flip(u, plane.width, plane.u.sign);
  index[plane.v.axis] = flip(v, plane.height, plane.v.sign);
  index[plane.n.axis] = n;
  return index;
}

export function indexToPlane(plane, index) {
  return {
    u: flip(index[plane.u.axis], plane.width, plane.u.sign),
    v: flip(index[plane.v.axis], plane.height, plane.v.sign),
    n: index[plane.n.axis],
  };
}

/** Slice number shown to people: 1 is the most inferior, anterior or right slice. */
export const sliceNumber = (plane, n) => Math.round(flip(n, plane.depth, plane.n.sign)) + 1;

/** Moves along the plane normal in the anatomical sense (positive = S, P or L). */
export const stepSlice = (plane, n, step) => (
  Math.max(0, Math.min(plane.depth - 1, Math.round(n) + (step * plane.n.sign)))
);

const SCALE_STEPS_MM = [1, 2, 5, 10, 20, 50, 100];

/** Longest round length that fits; its width is always the true length at this zoom. */
export function scaleBarFor(pxPerMm, maxPx = 130) {
  const lengthMm = SCALE_STEPS_MM.filter((mm) => mm * pxPerMm <= maxPx).pop() ?? SCALE_STEPS_MM[0];
  return { lengthMm, widthPx: lengthMm * pxPerMm };
}

/** Where the solid scan can be looked at from (LPS), and which way is up on the screen then. */
export const SIDES = Object.freeze({
  front: [0, -1, 0], back: [0, 1, 0], right: [-1, 0, 0], left: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1],
});
/** Two or three sides together are the direction between them: front and left is from the front left. */
export function towards(sides) {
  const from = [0, 1, 2].map((axis) => sides.reduce((sum, side) => sum + SIDES[side][axis], 0));
  return { from, up: from[0] || from[1] ? [0, 0, 1] : [0, -1, 0] };
}
