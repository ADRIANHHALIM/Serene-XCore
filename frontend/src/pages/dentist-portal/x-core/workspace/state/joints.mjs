import { fromFlat, toFlat } from '../volume/arch.mjs';
import { inScan, jointFrames, turnOf } from '../volume/joint.mjs';

/**
 * A jaw joint of the case: `points` are the two poles of the condyle, the patient's right one
 * first, and then two for every space in `spaces`, on the head and on the socket. Whatever
 * is said about the joint is worked out from these points and never stored.
 */
export const SPACES = Object.freeze(['front', 'top', 'back']);
/** Up to this share the head counts as in the middle (Pullinger and Hollender 1986). */
export const MIDDLE_SHARE = 12;
export const JOINT_PANES = Object.freeze({ right: ['jointRight', 'poleRight'], left: ['jointLeft', 'poleLeft'] });
const PANE = { jointRight: ['right', 'across'], poleRight: ['right', 'along'], jointLeft: ['left', 'across'], poleLeft: ['left', 'along'] };
/** Which joint a picture is about, and how it cuts it; null for every other picture. */
export const jointPane = (id) => (PANE[id] ? { side: PANE[id][0], cut: PANE[id][1] } : null);

const middle = ([a, b]) => a.map((value, axis) => (value + b[axis]) / 2);
/** The half of the axial picture it is on: known even when the scan does not say which side is right. */
export const halfOf = (volume, point) => (toFlat(volume, point)[0] < ((volume.planes.axial.width - 1) * volume.planes.axial.uSpacing) / 2 ? 'right' : 'left');
export const jointAt = ({ objects, volume }, side) => objects.find((o) => o.kind === 'joint' && halfOf(volume, middle(o.points)) === side) || null;
/** The one whose planes are on the screen. One that is only proposed is seen when it is selected, or alone. */
export function shownJoint({ objects, proposals = [], volume, selectedId }, side) {
  const [mine, draft] = [objects, proposals].map((list) => jointAt({ objects: list, volume }, side));
  return draft && (!mine || draft.id === selectedId) ? draft : mine;
}
export const centreOfJoint = ({ points }) => middle(points);

/** The planes of a joint in the scan's own millimetres. */
export function planesOf(volume, { points: [one, other] }, sizeMm) {
  const frames = jointFrames([toFlat(volume, one), toFlat(volume, other)], sizeMm);
  return { across: inScan(volume, frames.across), along: inScan(volume, frames.along) };
}

const apart = (a, b) => Math.hypot(...a.map((value, axis) => value - b[axis]));
/** The ends of one space, or null when it was not found. */
export const endsOf = ({ points, spaces }, space) => { const at = spaces.indexOf(space); return at < 0 ? null : points.slice(2 + (at * 2), 4 + (at * 2)); };

/** Everything that is read off a joint, in millimetres and degrees. */
export function readingOf(volume, joint) {
  const spaces = Object.fromEntries(SPACES.map((space) => { const ends = endsOf(joint, space); return [space, ends && apart(...ends)]; }));
  const { front, back } = spaces;
  // Positive when there is more room behind the head than in front of it: it stands forward.
  const share = front !== null && back !== null && front + back > 0 ? ((back - front) / (front + back)) * 100 : null;
  const poles = joint.points.slice(0, 2).map((point) => toFlat(volume, point));
  return {
    ...spaces, share,
    where: share === null ? null : (Math.abs(share) <= MIDDLE_SHARE && 'middle') || (share > 0 ? 'front' : 'back'),
    wide: apart(...poles), turn: turnOf(poles, halfOf(volume, middle(joint.points))),
    outer: (halfOf(volume, middle(joint.points)) === 'right') === (poles[0][0] < poles[1][0]) ? 0 : 1, // which pole is the outer one
  };
}

/** What was found, in flat and frame millimetres, as points of the scan. */
export function pointsOf(volume, poles, frame, found) {
  const spaces = SPACES.filter((space) => found?.[space]);
  const place = ([x, y]) => frame.centre.map((value, axis) => value + (frame.u[axis] * x) + (frame.v[axis] * y));
  return { points: [...poles, ...spaces.flatMap((space) => found[space].map(place))].map((point) => fromFlat(volume, point)), spaces };
}
