import { doubtsAbout, matterText, nameOf, offeredScale, scaleText, valueOf } from '../describe.mjs';
import { lastWord } from '../state/approval.mjs';
import { openMatters } from '../state/guidance.mjs';
import { archObject, assessImplant } from '../state/plan.mjs';
import { asIfTaken } from '../state/workspaceState.mjs';
import { formatMm, t } from '../strings.id.mjs';
import { isAbout } from '../volume/radiograph.mjs';
import { partsOn } from '../volume/superstructure.mjs';

/** The checks of an implant in words; those without a distance say only how they stand. */
const CHECKS = { nerve: 'jarak ke saraf', implant: 'jarak ke implan terdekat', edge: 'di dalam area pemindaian', bone: 'akar dan dinding tulang' };
const STANDS = { pass: 'batasnya terpenuhi', review: 'perlu dicek lagi', fail: 'melanggar batas', open: 'belum dinilai' };
/** The bone is judged by eye, and only a person can say that it was. */
const standing = (id, verdict) => (id === 'bone' && verdict === 'pass' ? 'sudah dilihat pengguna' : STANDS[verdict]);
const checksOf = (state, implant) => assessImplant(state, implant).checks.map(({ id, verdict, value }) => ({ what: CHECKS[id], verdict: standing(id, verdict), ...(Number.isFinite(value) ? { value: formatMm(value, isAbout(state.volume)) } : {}) }));

/** One object as the assistant knows it. */
export const itemOf = (state, object, objects, refOf) => ({
  ref: refOf(object.id),
  kind: t.kinds[object.kind],
  name: nameOf(object, objects),
  ...(valueOf(object, state.volume) ? { value: valueOf(object, state.volume) } : {}),
  ...(object.tooth ? { tooth: object.tooth } : {}),
  ...(['implant', 'nerve'].includes(object.kind) && object.label ? { note: object.label } : {}),
  ...(object.kind === 'words' ? { text: object.text } : {}),
  ...(object.locked ? { locked: true } : {}),
  ...(object.kind === 'implant' && partsOn(object).length ? { top: partsOn(object) } : {}),
  ...(object.kind === 'implant' ? { verdict: STANDS[assessImplant(state, object).verdict], checks: checksOf(state, object) } : {}),
});

/** A draft as the assistant knows it: also what it is meant to take the place of. */
export const draftOf = (state, object, refOf) => ({ ...itemOf(asIfTaken(state), object, [...state.objects, ...state.proposals], refOf), draft: true, ...(object.replaces && object.kind !== 'words' ? { [object.removes ? 'removes' : 'replaces']: refOf(object.replaces) } : {}) });

/** What the picture itself says about its sizes and how far to trust them. */
function pictureFacts(volume) {
  const doubts = doubtsAbout(volume);
  const mm = (values) => values.map((value) => Number(value.toFixed(2)));
  return {
    ...(volume.flat
      ? { kindOfPicture: t.info.pictureKinds[volume.modality] || volume.modality || undefined, sizePx: volume.dimensions.slice(0, 2), scale: [scaleText(volume), offeredScale(volume) && t.info.borrowScale].filter(Boolean).join(' ') }
      : { voxelMm: mm(volume.spacing), coverageMm: mm(volume.dimensions.map((count, axis) => count * volume.spacing[axis])), greys: volume.scalarStats?.is_true_hu ? t.info.trueHu : t.info.relative }),
    ...(doubts.length ? { doubts } : {}),
  };
}

/** Where a student's work stands with the supervisor. Who they are is not said. */
export const reviewOf = ({ role, submission }) => ({ by: role === 'student' ? 'mahasiswa' : 'DPJP', status: submission ? t.approval.status[submission.status] : 'belum dikirim', ...(lastWord(submission) ? { note: lastWord(submission) } : {}) });

/**
 * What the assistant is told about the open case: the kind of picture, what was drawn on
 * it with its values and the words people gave it, and what is still open. All of it is
 * computed here, by the same code that fills the panels, so the assistant has numbers to
 * repeat and none to work out.
 *
 * Built from a list of what may leave, never by removing what may not: no patient, no
 * study, no dates and no identifiers. They are of no use for looking at a picture.
 */
export function briefOf(state, refOf) {
  const { volume, limits, objects, proposals = [] } = state;
  const all = [...objects, ...proposals];
  // The line of the jaw is there from the start, worked out by the workspace, before anybody drew one.
  const found = !volume.flat && state.proposal && !archObject(state) ? [{ ref: refOf('arch'), kind: t.kinds.arch, name: t.casePanel.general.arch, automatic: true }] : [];
  return {
    picture: volume.flat ? 'foto 2D' : 'CBCT',
    lengths: volume.flat && !volume.scale ? 'piksel, skala belum diketahui' : 'milimeter',
    sidesKnown: volume.flat ? false : Boolean(volume.orientationKnown),
    limitsMm: { nerve: limits.nerveMm, implant: limits.implantMm },
    ...pictureFacts(volume),
    items: [...found, ...all.map((object) => (proposals.includes(object) ? draftOf(state, object, refOf) : itemOf(state, object, all, refOf)))],
    open: openMatters(state).map((matter) => ({
      ...(all.some(({ id }) => id === matter.about) ? { ref: refOf(matter.about) } : {}),
      broken: matter.tone === 'fail',
      text: matterText(matter, { objects, volume, limits }),
    })),
  };
}
