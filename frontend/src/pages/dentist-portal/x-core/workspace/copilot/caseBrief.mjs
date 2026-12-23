import { matterText, nameOf, valueOf } from '../describe.mjs';
import { openMatters } from '../state/guidance.mjs';
import { assessImplant } from '../state/plan.mjs';
import { formatMm, t } from '../strings.id.mjs';
import { isAbout } from '../volume/radiograph.mjs';

/** The checks of an implant in words; those without a distance say only how they stand. */
const CHECKS = { nerve: 'jarak ke saraf', implant: 'jarak ke implan terdekat', edge: 'di dalam area pemindaian', bone: 'akar dan dinding tulang dilihat sendiri' };
const checksOf = (state, implant) => assessImplant(state, implant).checks.map(({ id, verdict, value }) => ({ what: CHECKS[id], verdict, ...(Number.isFinite(value) ? { value: formatMm(value, isAbout(state.volume)) } : {}) }));

/** One object as the assistant knows it. */
export const itemOf = (state, object, objects, refOf) => ({
  ref: refOf(object.id),
  kind: t.kinds[object.kind],
  name: nameOf(object, objects),
  ...(valueOf(object, state.volume) ? { value: valueOf(object, state.volume) } : {}),
  ...(object.tooth ? { tooth: object.tooth } : {}),
  ...(['implant', 'nerve'].includes(object.kind) && object.label ? { note: object.label } : {}),
  ...(object.kind === 'implant' ? { verdict: assessImplant(state, object).verdict, checks: checksOf(state, object) } : {}),
});

/** For its own proposals the other proposals count as well: an implant next to a canal it traced itself. */
export const withProposals = (state) => ({ ...state, objects: [...state.objects.filter(({ id }) => !state.proposals.some(({ replaces }) => replaces === id)), ...state.proposals] });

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
  const planned = proposals.length ? withProposals(state) : state;
  return {
    picture: volume.flat ? 'foto 2D' : 'CBCT',
    lengths: volume.flat && !volume.scale ? 'piksel, skala belum diketahui' : 'milimeter',
    sidesKnown: volume.flat ? false : Boolean(volume.orientationKnown),
    limitsMm: { nerve: limits.nerveMm, implant: limits.implantMm },
    items: all.filter(({ kind }) => kind !== 'keyview').map((object) => (proposals.includes(object)
      ? { ...itemOf(planned, object, all, refOf), draft: true, ...(object.replaces ? { replaces: refOf(object.replaces) } : {}) }
      : itemOf(state, object, all, refOf))),
    open: openMatters(state).map((matter) => ({
      ...(all.some(({ id }) => id === matter.about) ? { ref: refOf(matter.about) } : {}),
      broken: matter.tone === 'fail',
      text: matterText(matter, { objects, volume, limits }),
    })),
  };
}
