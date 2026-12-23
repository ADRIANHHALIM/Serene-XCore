import { conditionOf } from './state/dentalCodes.mjs';
import { readingOf } from './state/joints.mjs';
import { isTextual, measure } from './state/measurements.mjs';
import { formatMeasurement, formatMm, t } from './strings.id.mjs';
import { isAbout, offeredScale } from './volume/radiograph.mjs';

/** How the parts of the report that are written by hand are called on the sheet. */
const WORDS_AS = { chief_complaint: 'complaint', clinical_indication: 'indication', clinical_notes: 'history', general_findings: 'generalFindings', conclusion: 'conclusion', recommendation: 'advice' };

/** What people call an object: their own words first, then what it is and where. */
export function nameOf(object, objects) {
  if (object.removes) return t.copilot.removal(nameOf(objects.find(({ id }) => id === object.replaces) || { ...object, removes: false }, objects));
  if (object.kind === 'words') return t.report[WORDS_AS[object.part]];
  if (object.kind === 'calibrate') return t.kinds.calibrate;
  const number = () => 1 + objects.filter((o) => o.kind === object.kind).findIndex((o) => o.id === object.id);
  if (object.kind === 'implant') return `${t.kinds.implant} ${object.tooth || number()}`;
  if (object.kind === 'nerve') return `${t.kinds.nerve} ${t.sides[object.side]}`;
  if (object.kind === 'joint') return object.label || t.joint.name(t.sides[object.side]);
  if (object.kind === 'arch') return t.kinds.arch;
  // The tooth comes first: it is what people look for, and a narrow list cuts off the end.
  const condition = conditionOf(object.condition)?.name;
  if (condition && !object.label) return `${condition}${object.tooth ? ` ${object.tooth}` : ''}`;
  const what = object.label ? `${object.label}${condition ? ` (${condition})` : ''}` : `${t.kinds[object.kind]} ${number()}`;
  return object.tooth ? t.bar.toothNamed(object.tooth, object.label ? what : `${what[0].toLowerCase()}${what.slice(1)}`) : what;
}

export function valueOf(object, volume) {
  if (object.removes || object.kind === 'words') return '';
  if (object.kind === 'calibrate') return object.offered ? t.info.scaleOf(object.offered.mm) : formatMm(object.lengthMm);
  if (object.kind === 'implant') return t.implantSize(object.diameter, object.length);
  if (object.kind === 'nerve') return t.bar.nervePoints(object.points.length);
  if (object.kind === 'joint') return t.joint.values(readingOf(volume, object));
  if (object.kind === 'arch' || object.kind === 'keyview' || object.kind === 'shape' || object.kind === 'brush' || isTextual(object.kind)) return '';
  return formatMeasurement(measure(object, volume));
}

export const matterText = (matter, { objects, volume, limits }) => t.matters[matter.text]({
  ...matter,
  name: matter.implant || matter.segment || matter.joint ? nameOf(matter.implant || matter.segment || matter.joint, objects) : '',
  about: isAbout(volume),
  limit: { implantFail_nerve: limits.nerveMm, implantFail_implant: limits.implantMm }[matter.text],
});

/** The same on screen, where plain words come before the ones a report uses. */
export const matterShown = (matter, state) => t.mattersOnScreen[matter.text] || matterText(matter, state);

/** Where the scale of a picture comes from and what that means for its lengths. */
export function scaleText({ scale }) {
  if (!scale) return t.status.noScaleHint;
  const parts = [t.info.scaleFrom[scale.source](scale.label)];
  if (scale.upright) parts.push(t.info.scaleUpright);
  else if (scale.exact) parts.push(t.info.scaleHint);
  else parts.push(scale.source === 'manual' || scale.source === 'object' ? t.info.panoHint : t.info.scaleAbout);
  return parts.join(' ');
}
export { offeredScale };

/** What about this picture changes how far it can be trusted, a sentence each. */
export const doubtsAbout = (volume) => [
  !volume.spacingKnown && t.status.placeholderScale,
  !volume.flat && !volume.orientationKnown && t.status.orientationUnknown,
  !volume.uniformSliceSpacing && t.status.unevenSlices,
  volume.missingSlices > 0 && t.status.missingSlices(volume.missingSlices),
].filter(Boolean);

/** Settles an open matter: every entry leads straight to the place where it can be done. */
export function settle(matter, action, { dispatch, run, flat }) {
  if (action === 'calibrate') run('calibrate');
  else if (action === 'adoptLocalPlan') dispatch({ type: 'adoptLocalPlan' });
  else if (action === 'acceptArch') dispatch({ type: 'acceptArch' });
  else if (action === 'editArch') run('arch');
  else if (action === 'traceNerve') {
    dispatch({ type: 'focus', id: matter.implant.id });
    if (!flat) dispatch({ type: 'layout', layout: 'arch' });
    run('nerve');
  }
  else dispatch({ type: 'focus', id: matter.about });
}
