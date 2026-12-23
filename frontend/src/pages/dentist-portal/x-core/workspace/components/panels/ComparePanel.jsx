import React, { useMemo } from 'react';
import { nameOf } from '../../describe.mjs';
import { changeOf, changesBetween, placeOf } from '../../state/changes.mjs';
import { toolFor } from '../../state/measurements.mjs';
import { crosshairWorld } from '../../state/workspaceState.mjs';
import { isTrusted, leftNear, through } from '../../volume/align.mjs';
import { formatChange, formatMeasurement, formatMm, t } from '../../strings.id.mjs';

const copy = t.compare;

/** Which examination stands beside this one, how well they lie on each other, what changed. */
export default function ComparePanel({ state, dispatch, run, compare, there, readOnly }) {
  const { exams, exam, choose } = compare;
  return (
    <>
      {!exam && <p className="ws-note">{copy.pick}</p>}
      <ul className="ws-list" role="radiogroup" aria-label={copy.exams}>
        {exams.map((item) => (
          <li key={item.id} className={`ws-row${item.id === exam?.id ? ' is-selected' : ''}`}>
            <button type="button" role="radio" aria-checked={item.id === exam?.id} className="ws-row-main ws-exam" title={[item.date, item.image.name].join('. ')} onClick={() => choose(item.id)}>
              <img src={item.image.thumbnail} alt="" loading="lazy" draggable={false} /><span>{item.date}</span>{!item.own && <output>{item.image.modality || item.image.name}</output>}
            </button>
          </li>
        ))}
      </ul>
      {exam && (
        <>
          <section className="ws-group">
            <div className="ws-choices" role="radiogroup" aria-label={copy.how}>
              {[[false, copy.beside], [true, copy.stacked]].map(([value, name]) => <button key={name} type="button" role="radio" aria-checked={compare.stacked === value} className="ws-btn" onClick={() => compare.setStacked(value)}>{name}</button>)}
              <button type="button" className="ws-btn is-apart" onClick={compare.close}>{copy.close}</button>
            </div>
          </section>
          {compare.fit && <Fit state={state} compare={compare} />}
          {there && compare.back && <Changes state={state} dispatch={dispatch} run={run} compare={compare} there={there} readOnly={readOnly} />}
        </>
      )}
    </>
  );
}

function Fit({ state, compare }) {
  const { fit, like, left, by, busy, failed, nudging, spotting, whole, near, takeHand, rest } = compare;
  const { flat } = state.volume;
  const at = crosshairWorld(state);
  const here = flat ? null : leftNear(left, at);
  const trusted = flat || by === 'hand' || isTrusted({ like, left });
  const text = (busy && copy.aligning) || (Number.isFinite(here) && copy.left(formatMm(here))) || '';
  const word = (flat && (by === 'spots' || by === 'hand' ? null : copy.flatNote)) || (failed && copy.failed) || (!busy && !trusted && copy.untrusted) || (!busy && here > 1 && copy.moved) || null;
  const act = (name, hint, onClick, props = {}) => <button type="button" className="ws-btn" title={hint} onClick={onClick} {...props}>{name}</button>;
  return (
    <section className="ws-group" aria-busy={busy}>
      <h3 title={copy.leftHint}>{copy.fit}<span>{text}</span></h3>
      {word && <p className={`ws-note${trusted ? '' : ' is-warn'}`}>{word}</p>}
      <div className="ws-choices">
        {flat && act(copy.spots, copy.spotsHint, () => takeHand('spots'), { 'aria-pressed': spotting })}
        {!flat && act(copy.near, copy.nearHint, () => { rest(); near(fit, at); }, { disabled: busy })}
        {!flat && act(copy.whole, copy.wholeHint, () => { rest(); whole(); }, { disabled: busy })}
        {act(copy.nudge, copy.nudgeHint, () => takeHand('nudge'), { 'aria-pressed': nudging })}
      </div>
    </section>
  );
}

function Changes({ state, dispatch, run, compare, there, readOnly }) {
  const { back, olderFirst, date, hereDate } = compare;
  const { objects, volume } = state;
  const { objects: others, volume: other } = there.state;
  const rows = useMemo(() => changesBetween({ objects, volume }, { objects: others, volume: other }, back), [back, objects, other, others, volume]);
  const look = (point) => dispatch({ type: 'lookAt', point });
  const placeIn = ({ here, there: far }) => (here ? placeOf(here) : through(back, placeOf(far)));
  const show = (row) => {
    look(placeIn(row));
    if (row.here) dispatch({ type: 'select', id: row.here.id });
    else there.dispatch({ type: 'select', id: row.there.id });
  };
  const measure = (row) => { look(placeIn(row)); const { tool, variant } = toolFor((row.here || row.there).kind); run(tool, variant); };
  return (
    <section className="ws-group">
      <h3>{copy.changes}</h3>
      {rows.length === 0 && <p className="ws-note">{copy.nothing}</p>}
      <ul className="ws-list">
        {rows.map((row) => {
          const [older, newer] = olderFirst ? [row.values[1], row.values[0]] : row.values;
          const change = older && newer && changeOf(older, newer);
          const name = row.here ? nameOf(row.here, objects) : nameOf(row.there, others);
          const missing = row.here ? date : hereDate;
          const locked = row.here ? there.readOnly : readOnly;
          const mayMeasure = !(older && newer) && !locked && (row.here || row.there).kind !== 'segment';
          return (
            <li key={row.id} className="ws-row ws-change">
              <button type="button" className="ws-row-main" title={t.bar.goTo} onClick={() => show(row)}>
                <span>{name}</span>
                <small>{[older, newer].map((value) => (value ? formatMeasurement(value) : '–')).join(' → ')}</small>
                {change && <strong className={change.same ? 'is-same' : ''}>{change.same ? copy.same : formatChange(change)}</strong>}
              </button>
              {mayMeasure && <button type="button" className="ws-btn is-small" title={copy.measureHint(missing)} onClick={() => measure(row)}>{copy.measure}</button>}
            </li>
          );
        })}
      </ul>
      {rows.some(({ here, there: far }) => here && far) && <p className="ws-note">{copy.sameNote}</p>}
    </section>
  );
}
