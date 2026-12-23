import { isTrusted, leftNear, through } from '../volume/align.mjs';
import { formatChange, formatMeasurement, formatMm, t } from '../strings.id.mjs';
import { changeOf, changesBetween, placeOf } from './changes.mjs';

const copy = t.report.compared;

/**
 * Two examinations as the report needs them: the measurements that both have, and what
 * their pictures are made of. `far` is the other one as the comparison shows it.
 */
export function comparedOf(state, far, { attached, back, date, fit, hereDate, left = [], like, by, olderFirst }) {
  const { volume, objects } = state;
  const pairs = changesBetween({ objects, volume }, { objects: far.state.objects, volume: far.state.volume }, back).filter(({ here, there }) => here && there);
  return { id: attached.id, study: attached.study.id, far, fit, back, left, like, by, olderFirst, dates: { here: hereDate, there: date }, pairs };
}

/** From the older examination to the newer one, whichever of the two is open. */
export const inOrder = ({ olderFirst }, here, there) => (olderFirst ? [there, here] : [here, there]);

/** One line per thing measured at both; `figureOf` says in which picture it is seen. */
export function comparedRows(compared, volume, { nameOf, numberOf, figureOf }) {
  return compared.pairs.map((pair) => {
    const [older, newer] = inOrder(compared, ...pair.values);
    const change = changeOf(older, newer);
    const { teeth, title } = nameOf(pair.here);
    return {
      id: pair.id, number: numberOf(pair.here.id) ?? null, teeth, name: title,
      older: formatMeasurement(older), newer: formatMeasurement(newer),
      change: (!change && '–') || (change.same ? t.compare.same : formatChange(change)), same: Boolean(change?.same),
      figure: figureOf(pair.here.id),
    };
  });
}

/** How the two were laid on each other and from where on a difference is one. */
export function comparedNote({ pairs, left, like, by }, { flat = false }) {
  const measured = pairs.map(({ here }) => leftNear(left, placeOf(here))).filter(Number.isFinite);
  const laid = () => {
    if (flat) return by === 'spots' ? copy.bySpots : copy.notLaid;
    if (by === 'hand' || !isTrusted({ like, left })) return copy.doubtful;
    return copy.laid(measured.length ? formatMm(Math.max(...measured)) : null);
  };
  return [laid(), copy.limits].join(' ');
}

/** Where something drawn on the other examination lies in this one. */
export const seenFromHere = ({ back }, points) => points.map((point) => through(back, point.length > 2 ? point : [...point, 0]));
