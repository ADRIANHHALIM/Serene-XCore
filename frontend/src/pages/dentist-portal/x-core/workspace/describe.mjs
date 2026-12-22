import { isTextual, measure } from './state/measurements.mjs';
import { formatMeasurement, t } from './strings.id.mjs';

/** What people call an object: their own words first, then what it is and where. */
export function nameOf(object, objects) {
  const number = () => 1 + objects.filter((o) => o.kind === object.kind).findIndex((o) => o.id === object.id);
  if (object.kind === 'implant') return `${t.kinds.implant} ${object.tooth || number()}`;
  if (object.kind === 'nerve') return `${t.kinds.nerve} ${t.sides[object.side]}`;
  if (object.kind === 'arch') return t.kinds.arch;
  return object.label || `${t.kinds[object.kind]} ${number()}`;
}

export function valueOf(object, volume) {
  if (object.kind === 'implant') return t.implantSize(object.diameter, object.length);
  if (object.kind === 'nerve') return t.bar.nervePoints(object.points.length);
  if (object.kind === 'arch' || object.kind === 'keyview' || object.kind === 'shape' || isTextual(object.kind)) return '';
  return formatMeasurement(measure(object, volume));
}

export const matterText = (matter, objects) => t.matters[matter.text]({ ...matter, name: matter.implant ? nameOf(matter.implant, objects) : '' });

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
