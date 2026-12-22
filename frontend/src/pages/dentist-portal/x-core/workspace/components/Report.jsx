import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import Stage from './Stage';
import { matterText, nameOf, valueOf } from './Inspector';
import { isTextual } from '../state/measurements.mjs';
import { assessImplant } from '../state/plan.mjs';
import { openMatters } from '../state/guidance.mjs';
import { applyLook } from '../state/workspaceState.mjs';
import { buildWindowLut } from '../volume/windowing.mjs';
import { formatNumber, t } from '../strings.id.mjs';

const copy = t.report;

/**
 * The case on paper. Every number and picture is worked out now, from the scan and the
 * current plan, so the page cannot show a distance that has since changed. What is not
 * finished comes first, not last.
 */
export default function Report({ study, state, onClose }) {
  const { objects, volume, hiddenIds } = state;
  const of = (...kinds) => objects.filter(({ kind }) => kinds.includes(kind));
  const implants = of('implant').map((implant) => ({ implant, ...assessImplant(state, implant) }));
  const measurements = of('distance', 'angle', 'perio', 'probe');
  const notes = objects.filter((object) => (isTextual(object.kind) || object.kind === 'shape') && object.label);
  const matters = openMatters(volume.flat ? { ...state, localPlan: null } : { ...state, layout: 'arch' }).filter((matter) => matter.id !== 'arch' || implants.length);
  const hidden = objects.filter(({ id }) => hiddenIds.includes(id)).map((object) => nameOf(object, objects));

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const check = (checks, id) => {
    const found = checks.find((entry) => entry.id === id);
    if (!found) return copy.notApplicable;
    if (found.verdict === 'open') return copy.notAssessed;
    const text = found.value === null ? t.verdicts[found.verdict] : `${formatNumber(found.value, 1)} mm`;
    return found.verdict === 'pass' ? text : <strong>{text}, {t.verdicts[found.verdict].toLowerCase()}</strong>;
  };

  return createPortal(
    <div className="ws-report" role="dialog" aria-modal="true" aria-label={copy.title}>
      <div className="ws-report-bar">
        <button type="button" onClick={onClose}>{copy.close}</button>
        <button type="button" className="is-main" onClick={() => window.print()}>{copy.print}</button>
      </div>
      <article>
        <header>
          <h1>{copy.title}</h1>
          <dl>
            <div><dt>{copy.patient}</dt><dd>{study.patient?.name || study.patientName || t.noPatient}</dd></div>
            <div><dt>{copy.study}</dt><dd>{study.originalName || study.description}</dd></div>
            <div><dt>{copy.made}</dt><dd>{new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeStyle: 'short' }).format(new Date())}</dd></div>
            {volume.flat && <div><dt>{copy.scale}</dt><dd>{volume.scale ? `${t.inspector.scaleOf(volume.scale.mm[0])}. ${volume.scale.source === 'manual' ? t.inspector.scaleManual(volume.scale.label) : t.inspector.scaleFrom[volume.scale.source]}` : copy.scaleNone}</dd></div>}
          </dl>
          <p>{t.simulation}</p>
        </header>

        {objects.length === 0 && <p>{copy.empty}</p>}
        {matters.length > 0 && (
          <section className="is-open"><h2>{copy.openTitle}</h2><ul>{matters.map((matter) => <li key={matter.id}>{matterText(matter, objects)}</li>)}</ul></section>
        )}
        {implants.length > 0 && (
          <section>
            <h2>{copy.implants}</h2>
            <table>
              <thead><tr><th>{t.inspector.tooth}</th><th>{copy.size}</th><th>{copy.toNerve}</th><th>{copy.toImplant}</th><th>{copy.byEye}</th><th>{t.inspector.note}</th></tr></thead>
              <tbody>
                {implants.map(({ implant, checks }) => (
                  <tr key={implant.id}>
                    <td>{implant.tooth || '–'}</td><td>{t.implantSize(implant.diameter, implant.length)}</td>
                    <td>{check(checks, 'nerve')}</td><td>{check(checks, 'implant')}</td>
                    <td>{implant.boneChecked ? copy.seen : copy.notSeen}</td><td>{implant.label}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {measurements.length > 0 && (
          <section>
            <h2>{copy.measurements}</h2>
            <table><tbody>{measurements.map((object) => <tr key={object.id}><td>{nameOf(object, objects)}</td>{!volume.flat && <td>{t.planes[object.planeId]}</td>}<td>{valueOf(object, volume)}</td></tr>)}</tbody></table>
          </section>
        )}
        {notes.length > 0 && <section><h2>{copy.notes}</h2><ul>{notes.map((note) => <li key={note.id}>{note.label}</li>)}</ul></section>}
        {of('keyview').length > 0 && (
          <section>
            <h2>{copy.views}</h2>
            {of('keyview').map((view) => <SavedView key={view.id} view={view} state={state} title={nameOf(view, objects)} />)}
          </section>
        )}
        <footer>
          {hidden.length > 0 && <p>{copy.hiddenNote(hidden.join(', '))}</p>}
          <p>{volume.flat ? copy.pictureMethod : copy.method}{!volume.flat && !volume.scalarStats?.is_true_hu && ` ${t.inspector.relativeNote}`}</p>
          {volume.scale?.source === 'detector' && <p><strong>{t.status.detectorScale}.</strong></p>}
          {!volume.flat && !volume.orientationKnown && <p><strong>{t.status.orientationUnknown}.</strong></p>}
        </footer>
      </article>
    </div>,
    document.body,
  );
}

function SavedView({ view, state, title }) {
  const seen = useMemo(() => ({ ...applyLook({ ...state, splits: view.look?.splits || {} }, view.look || {}), selectedId: null, tool: 'select', draft: null, hiddenIds: [], volumeImage: view.look?.volumeImage }), [state, view.look]);
  const lut = useMemo(() => buildWindowLut(state.volume, seen.window), [seen.window, state.volume]);
  return <figure><div className="ws ws-print"><Stage still readOnly state={seen} dispatch={() => {}} run={() => {}} lut={lut} /></div><figcaption>{title}</figcaption></figure>;
}
