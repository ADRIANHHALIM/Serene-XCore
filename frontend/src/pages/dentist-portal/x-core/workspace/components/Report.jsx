import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import WorkspaceTooltip from './WorkspaceTooltip';
import { createPortal } from 'react-dom';
import Glyph from './Glyph';
import { StillPane } from './CompareStage';
import Stage from './Stage';
import { itemOf } from '../officialItem.mjs';
import useAlone from '../useAlone';
import { loadAccessibleCaseReport, makeReport, openCaseReportPdf, patientOf } from '../officialReport.mjs';
import { rasterize } from '../raster.mjs';
import { comparedNote, comparedOf, comparedRows, inOrder } from '../state/compared.mjs';
import { drawnOn, findingOf, ON_PAPER, openPoints, planFigures, renumbered, techniqueOf } from '../state/figures.mjs';
import { workspaceReducer } from '../state/workspaceState.mjs';
import { toRecord } from '../state/measurements.mjs';
import { toPictureRecord } from '../state/pictureRecords.mjs';
import { keepTyped, NO_WORDS, typedFor, wordsFor } from '../state/reportWords.mjs';
import { buildWindowLut } from '../volume/windowing.mjs';
import { t } from '../strings.id.mjs';

const copy = t.report;

/**
 * The report as a sheet of paper that can be written on. It has the order and the words of
 * the official PDF, which is made from exactly this: every number and picture is worked
 * out now, from the scan and the current plan.
 */
export default function Report({ study, state, comparison, far, instance, saved, readOnly, onClose, onReview, pendingWords = 0 }) {
  const { volume } = state;
  const [words, setWords] = useState(() => typedFor(study) || NO_WORDS);
  const [evidence, setEvidence] = useState(null);
  const [left, setLeft] = useState([]);
  const [work, setWork] = useState(null); // { step, all } | { version, url } | { problem }
  const [savedReport, setSavedReport] = useState({ caseId: null, reports: [], reportsDenied: false });
  const compared = useCompared({ state, comparison, far });
  const figures = useMemo(() => planFigures(state, compared), [compared, state]);
  const shown = useMemo(() => renumbered(figures.filter(({ id }) => !left.includes(id))), [figures, left]);
  const open = useMemo(() => openPoints(state), [state]);
  const technique = useMemo(() => techniqueOf(state), [state]);
  const alone = useAlone();
  const sheets = useRef(new Map());
  const patient = patientOf(study);
  const busy = Boolean(work?.all);
  const waiting = comparison.attached && !compared ? comparison.waiting || t.compare.aligning : null;

  useEffect(() => { if (words !== NO_WORDS) keepTyped(study, words); }, [study, words]);
  // What was written for an earlier version of the report of this study is still there.
  useEffect(() => {
    let current = true;
    if (readOnly) {
      loadAccessibleCaseReport(study)
        .then((bundle) => {
          if (!current) return;
          setWords(bundle.words);
          setSavedReport({ caseId: bundle.caseId, reports: bundle.reports, reportsDenied: bundle.reportsDenied });
        })
        .catch((error) => console.warn('[Laporan] Kasus tidak terbaca:', error));
    } else {
      wordsFor(study).then((before) => { if (current) setWords((now) => (now === NO_WORDS ? before : now)); }).catch((error) => console.warn('[Laporan] Isian sebelumnya tidak terbaca:', error));
    }
    return () => { current = false; };
  }, [readOnly, study]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || busy) return;
      event.stopPropagation();
      if (evidence) setEvidence(null);
      else if (event.target.tagName === 'TEXTAREA') event.target.blur();
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onClose, evidence]);
  useEffect(() => () => { if (work?.url) URL.revokeObjectURL(work.url); }, [work?.url]);

  const inWhich = (id) => { const at = shown.findIndex((figure) => figure.pairs?.some(({ here }) => here.id === id)); return (at < 0 ? shown.findIndex(({ objects }) => objects.some((object) => object.id === id)) : at) + 1 || null; };
  const numbers = Object.assign({}, ...shown.map((figure) => figure.numbers));
  const changes = compared ? comparedRows(compared, volume, { nameOf: (object) => findingOf(object, volume), numberOf: (id) => numbers[id], figureOf: inWhich }) : [];
  const [older, newer] = compared ? inOrder(compared, compared.dates.here, compared.dates.there) : [];
  const note = changes.length ? comparedNote(compared, volume) : null;

  const make = async () => {
    if (!saved) { setWork({ problem: copy.unsaved }); return; }
    setWork({ step: 0, all: shown.length });
    try {
      const record = (object) => (volume.flat ? toPictureRecord(object, volume) : toRecord(object, volume, study.id)).id;
      const items = shown.map((figure, i) => itemOf({ ...figure, findings: figure.findings.map((finding) => ({ ...finding, recordId: record(finding.object) })) }, i, { study, volume, instance }));
      const { version, pdf } = await makeReport({
        study,
        title: `${t.report.title} ${study.originalName || study.description || study.id}`.slice(0, 255),
        words: { ...words, technique, open_points: open, comparison: changes.length ? { study_id: Number(compared.study), older, newer, rows: changes.map(({ id, same, ...row }) => row), note } : null },
        items,
        figures: shown.map(({ id, title: name }) => `${id} ${name}`),
        pictures: async (i) => {
          const sheet = sheets.current.get(shown[i].id);
          return { ANNOTATED: await rasterize(sheet), ...(shown[i].clean ? { CLEAN: await rasterize(sheet, { marks: false }) } : {}) };
        },
        onStep: (step, all) => setWork({ step, all }),
      });
      setWork({ version, url: URL.createObjectURL(pdf) });
    } catch (error) {
      console.error('[Laporan] PDF gagal dibuat:', error);
      setWork({ problem: copy.failed });
    }
  };

  const write = (key, label) => <Written label={label} value={words[key]} readOnly={readOnly || busy} onChange={(value) => { setWork(null); setWords((now) => ({ ...now, [key]: value })); }} />;
  const facts = [
    [copy.patient, study.patient?.name || study.patientName || t.noPatient],
    [copy.date, new Intl.DateTimeFormat('id-ID', { dateStyle: 'long' }).format(new Date())],
    [copy.study, study.originalName || study.description],
    [copy.pictures, shown.length],
  ];
  const rows = shown.flatMap((figure, index) => [
    ...figure.text.split('\n').filter(Boolean).map((text) => ({ key: `${figure.id}${text}`, number: '–', teeth: figure.teeth, text, index })),
    ...figure.findings.map((finding) => ({ key: finding.object.id, number: figure.numbers[finding.object.id], ...finding, index })),
  ]);

  return createPortal(
    <div ref={alone} className="ws-report" data-glass={state.glass} role="dialog" aria-modal="true" aria-label={copy.title}>
      <WorkspaceTooltip root={alone} />
      <div className="ws-report-bar">
        <button type="button" className="ws-btn" disabled={busy} onClick={onClose}><Glyph of="back" size={16} />{copy.close}</button>
        {pendingWords > 0 && (
          <button type="button" className="ws-btn" disabled={busy} data-tip={copy.draftsHint} onClick={onReview}>
            <Glyph of="assistant" size={16} />{copy.reviewDrafts(pendingWords)}
          </button>
        )}
        <p role="status" className={work?.problem ? 'is-problem' : ''}>{work?.problem || (busy && copy.making(work.step, work.all)) || (work?.version && copy.made(work.version)) || waiting || (readOnly && savedReport.reportsDenied && 'Laporan PDF tidak disertakan dalam izin share ini.') || (!patient && !readOnly && copy.noPatient)}</p>
        <button type="button" className="ws-btn" disabled={busy} onClick={() => window.print()}>{copy.print}</button>
        {work?.url
          ? <a className="ws-btn is-plate" href={work.url} target="_blank" rel="noreferrer">{copy.open}</a>
          : readOnly && savedReport.caseId && savedReport.reports.length > 0
            ? <button type="button" className="ws-btn is-plate" onClick={() => openCaseReportPdf(savedReport.caseId, savedReport.reports[0].id).catch(() => setWork({ problem: copy.failed }))}>Buka PDF (v{savedReport.reports[0].version})</button>
            : !readOnly && <button type="button" className="ws-btn is-plate" disabled={busy || !patient || Boolean(waiting)} onClick={make}>{busy ? copy.busy : copy.make}</button>}
      </div>
      <article>
        <h1>{copy.heading} ({copy.draft})</h1>
        <dl className="ws-report-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>

        <h2>{copy.context}</h2>
        <dl className="ws-report-fields">
          <div><dt>{copy.complaint}</dt><dd>{write('chief_complaint', copy.complaint)}</dd></div>
          <div><dt>{copy.indication}</dt><dd>{write('clinical_indication', copy.indication)}</dd></div>
          <div><dt>{copy.history}</dt><dd>{write('clinical_notes', copy.history)}</dd></div>
          <div><dt>{copy.technique}</dt><dd>{technique}</dd></div>
        </dl>

        <h2>{copy.findings}</h2>
        {write('general_findings', copy.generalFindings)}
        {rows.length > 0 && (
          <table>
            <thead><tr><th>{copy.number}</th><th>{copy.place}</th><th>{copy.finding}</th><th>{copy.result}</th><th>{copy.figure}</th></tr></thead>
            <tbody>{rows.map(({ key, number, teeth, title, text, index, object }) => <tr key={key}><td>{number}</td><td>{Array.isArray(teeth) && teeth.length ? teeth.join(', ') : copy.general}</td>{title && isResult(text) ? <><td>{title}</td><td><strong>{text}</strong></td></> : <td colSpan={2}>{title && <strong>{title}</strong>}{text}</td>}<td>
              {object?.points?.length ? (
                <>
                  <button type="button" className="ws-evidence-link" disabled={busy} data-tip={copy.seeFigure(index + 1)}
                    aria-label={copy.seeFigure(index + 1) + ', ' + (title || text)}
                    onClick={() => setEvidence({ id: object.id, figure: index + 1, label: [title, text].filter(Boolean).join(' · ') })}>
                    {index + 1}<Glyph of="more" size={11} />
                  </button>
                  <span className="ws-figure-print">{index + 1}</span>
                </>
              ) : index + 1}
            </td></tr>)}</tbody>
          </table>
        )}
        {changes.length > 0 && (
          <>
            <h2>{copy.compared.heading}</h2>
            <table className="ws-report-compared">
              <thead><tr><th>{copy.number}</th><th>{copy.finding}</th><th>{older}</th><th>{newer}</th><th>{copy.compared.change}</th><th>{copy.figure}</th></tr></thead>
              <tbody>{changes.map((row) => <tr key={row.id}><td>{row.number ?? '–'}</td><td>{row.name}</td><td>{row.older}</td><td>{row.newer}</td><td>{row.same ? row.change : <strong>{row.change}</strong>}</td><td>{row.figure ?? '–'}</td></tr>)}</tbody>
            </table>
            <p className="ws-report-note">{note}</p>
          </>
        )}
        {!readOnly && !busy && comparison.exams.some(({ own }) => !own) && (
          <p className="ws-report-choice">
            {compared && !changes.length && !shown.some(({ parts }) => parts[0].side) && <span>{copy.compared.nothing}</span>}
            {comparison.exams.filter(({ id, own }) => !own && id !== comparison.attached?.id).map(({ id, date }) => <button key={id} type="button" className="ws-btn" onClick={() => { setWork(null); comparison.attach(id); }}>{copy.compared.include(date)}</button>)}
            {comparison.attached && <button type="button" className="ws-btn" onClick={() => { setWork(null); comparison.attach(null); }}>{copy.compared.leaveOut}</button>}
          </p>
        )}
        {open.length > 0 && <><h2>{copy.open_points}</h2><ol>{open.map((text) => <li key={text}>{text}</li>)}</ol></>}

        <h2>{copy.conclusion}</h2>
        {write('conclusion', copy.conclusion)}
        <h2>{copy.advice}</h2>
        {write('recommendation', copy.advice)}

        <h2 className="ws-report-figures">{copy.attachment}</h2>
        {shown.map((figure, index) => (
          <Figure key={figure.id} figure={figure} index={index} state={state} compared={compared} changes={changes} keep={(element) => { if (element) sheets.current.set(figure.id, element); else sheets.current.delete(figure.id); }} onLeave={readOnly || busy ? null : () => { setWork(null); setLeft((ids) => [...ids, figure.id]); }} />
        ))}
        {left.length > 0 && <button type="button" className="ws-btn ws-report-back" onClick={() => { setWork(null); setLeft([]); }}>{copy.putBack(left.length)}</button>}
      </article>
      {evidence && <Evidence state={state} evidence={evidence} onBack={() => setEvidence(null)} />}
    </div>,
    document.body,
  );
}

/** The sheet stays mounted. Navigating the source never edits the study or the report. */
function Evidence({ state, evidence, onBack }) {
  const alone = useAlone();
  const [view, dispatch] = useReducer(workspaceReducer, state, (initial) =>
    workspaceReducer({ ...initial, ...ON_PAPER, proposals: [], hiddenIds: initial.hiddenIds.filter(id => id !== evidence.id) },
      { type: 'focus', id: evidence.id }));
  const lut = useMemo(() => buildWindowLut(view.volume, view.window), [view.volume, view.window]);
  useEffect(() => { alone.current.querySelector('button').focus({ preventScroll: true }); }, [alone]);
  return createPortal(
    <div className="ws ws-evidence" ref={alone} role="dialog" aria-modal="true" aria-label={copy.seeFigure(evidence.figure)}>
      <WorkspaceTooltip root={alone} />
      <div className="ws-evidence-bar">
        <button type="button" className="ws-btn" onClick={onBack}><Glyph of="back" size={16} />{copy.backToReport}</button>
        <strong>{copy.figure} {evidence.figure}</strong>
        <span>{evidence.label}</span>
      </div>
      <Stage state={view} dispatch={dispatch} lut={lut} readOnly review />
    </div>,
    document.body,
  );
}

/** A result is a value, not a sentence. Kept the same as in the PDF. */
const isResult = (text) => text.length <= 20 && /^[\d≈±-]/.test(text);

/**
 * The other examination, once it is there and lies on this one. The one that was looked
 * at last, or that a saved view is about, comes along by itself.
 */
function useCompared({ state, comparison, far }) {
  const { attached, exams, attach, recalled, loaded, fit, back, left, like, by, busy, olderFirst, date, hereDate } = comparison;
  const saved = state.objects.find(({ kind, look }) => kind === 'keyview' && look?.compare)?.look.compare.exam;
  useEffect(() => {
    if (attached) return;
    const wanted = [recalled(), saved].find((id) => exams.some((exam) => exam.id === id));
    if (wanted) attach(wanted);
    // Only when the list arrives: leaving it out again is a decision that stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exams]);
  const ready = attached && loaded && far && fit && !busy;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (ready ? comparedOf(state, far, { attached, back, date, fit, hereDate, left, like, by, olderFirst }) : null), [ready, state, far, fit, left, date, hereDate]);
}

function Written({ label, value, readOnly, onChange }) {
  const ref = useRef(null);
  // As tall as what is written in it, so the sheet reads like the page it becomes.
  useEffect(() => { ref.current.style.height = 'auto'; ref.current.style.height = `${ref.current.scrollHeight + 2}px`; }, [value]); // and its two borders
  return <textarea ref={ref} rows={1} aria-label={label} placeholder={readOnly ? '' : copy.write} value={value} readOnly={readOnly} onChange={(event) => onChange(event.target.value)} />;
}

function Figure({ figure, index, state, compared, changes, keep, onLeave }) {
  const { width, height } = figure.size;
  const measured = useCallback((element) => keep(element), []); // eslint-disable-line react-hooks/exhaustive-deps
  const objects = useMemo(() => drawnOn(figure, state.objects), [figure, state.objects]);
  const beside = Boolean(figure.parts[0].side);
  const wide = figure.parts.length > 1 ? (width - (8 * (figure.parts.length - 1))) / figure.parts.length : width;
  const columns = figure.parts.length / (figure.rows || 1);
  const frame = beside || figure.tiled ? { width: (columns * width) + (8 * (columns - 1)), flexWrap: 'wrap' } : { width, height };
  return (
    <figure>
      <div className="ws-figure">
        <div ref={measured} className="ws ws-print" style={frame}>
          {beside
            ? figure.parts.map((part) => <div key={`${part.side}${part.maximized || ''}`} style={{ width, height }}><SidePart state={state} compared={compared} objects={objects} part={part} figure={figure} /></div>)
            : figure.parts.map((part) => <div key={part.maximized || 'image'} style={{ width: figure.tiled ? width : wide, height }}><Part state={state} objects={objects} part={part} numbers={figure.numbers} /></div>)}
        </div>
        {onLeave && <button type="button" className="ws-btn is-icon" aria-label={`${copy.leaveOut}: ${figure.title}`} data-tip={copy.leaveOut} onClick={onLeave}><Glyph of="close" size={14} /></button>}
      </div>
      <figcaption>
        <strong>{copy.figure} {index + 1}. {figure.title}</strong>
        {figure.text && <p>{figure.text}</p>}
        {figure.findings.map(({ object, title, text }) => {
          // Two marks with one number: say what each of them measures.
          const both = beside && changes.find(({ id }) => id === object.id);
          const value = both ? copy.compared.became(both.older, both.newer) : text;
          return <span key={object.id}><b>{figure.numbers[object.id]}</b>{[title, value.length <= 48 || !title ? value : ''].filter(Boolean).join(': ')}</span>;
        })}
      </figcaption>
    </figure>
  );
}

function Part({ state, objects, part, numbers }) {
  const seen = useMemo(() => ({ ...state, ...ON_PAPER, splits: {}, ...part, objects, numbers }), [numbers, objects, part, state]);
  const lut = useMemo(() => buildWindowLut(state.volume, seen.window), [seen.window, state.volume]);
  return <Stage still readOnly state={seen} dispatch={() => {}} run={() => {}} lut={lut} />;
}

/** One of the two examinations in a figure that shows both. */
function SidePart({ state, compared, objects, part, figure: { numbers, numbersThere, pairs = [] } }) {
  const { side, maximized = 'image', ...look } = part;
  const { far, fit, back, dates } = compared;
  const here = useMemo(() => {
    const seen = { ...state, ...ON_PAPER, splits: {}, ...look, maximized: null, objects, numbers };
    return { state: seen, dispatch: () => {}, lut: buildWindowLut(state.volume, seen.window), date: dates.here };
    // `look` is what is left of `part`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dates.here, numbers, objects, part, state]);
  const there = useMemo(() => ({
    ...far, state: { ...far.state, ...ON_PAPER, objects: pairs.map((pair) => pair.there), numbers: numbersThere }, dispatch: () => {}, date: dates.there,
  }), [dates.there, far, numbersThere, pairs]);
  return <StillPane side={side} planeId={maximized} here={here} there={there} fit={fit} back={back} near={pairs.length ? 6 : null} />;
}
