import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Glyph from './Glyph';
import Stage from './Stage';
import { itemOf } from '../officialItem.mjs';
import { findCase, makeReport, patientOf } from '../officialReport.mjs';
import { rasterize } from '../raster.mjs';
import { drawnOn, ON_PAPER, openPoints, planFigures, techniqueOf } from '../state/figures.mjs';
import { toRecord } from '../state/measurements.mjs';
import { toPictureRecord } from '../state/pictureRecords.mjs';
import { buildWindowLut } from '../volume/windowing.mjs';
import { t } from '../strings.id.mjs';

const copy = t.report;
const WORDS = ['chief_complaint', 'clinical_indication', 'clinical_notes', 'general_findings', 'conclusion', 'recommendation'];
const NO_WORDS = Object.fromEntries(WORDS.map((key) => [key, '']));
// Text that was typed outlives the sheet for as long as the app is open. It is about a
// patient, so it is not written to the browser's storage.
const typed = new Map();

/**
 * The report as a sheet of paper that can be written on. It has the order and the words of
 * the official PDF, which is made from exactly this: every number and picture is worked
 * out now, from the scan and the current plan.
 */
export default function Report({ study, state, instance, saved, readOnly, onClose }) {
  const { volume } = state;
  const [words, setWords] = useState(() => typed.get(study.id) || NO_WORDS);
  const [left, setLeft] = useState([]);
  const [work, setWork] = useState(null); // { step, all } | { version, url } | { problem }
  const figures = useMemo(() => planFigures(state), [state]);
  const shown = useMemo(() => renumbered(figures.filter(({ id }) => !left.includes(id))), [figures, left]);
  const open = useMemo(() => openPoints(state), [state]);
  const technique = useMemo(() => techniqueOf(state), [state]);
  const sheets = useRef(new Map());
  const patient = patientOf(study);
  const busy = Boolean(work?.all);

  useEffect(() => { if (words !== NO_WORDS) typed.set(study.id, words); }, [study.id, words]);
  // What was written for an earlier version of the report of this study is still there.
  useEffect(() => {
    if (!patient || readOnly || typed.has(study.id)) return undefined;
    let current = true;
    findCase(study).then((known) => {
      if (!current || !known) return;
      const before = { ...known.clinical_data, conclusion: known.conclusion };
      setWords((now) => (now === NO_WORDS ? Object.fromEntries(WORDS.map((key) => [key, String(before[key] || '')])) : now));
    }).catch((error) => console.warn('[Laporan] Isian sebelumnya tidak terbaca:', error));
    return () => { current = false; };
  }, [patient, readOnly, study]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || busy) return;
      event.stopPropagation();
      if (event.target.tagName === 'TEXTAREA') event.target.blur();
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onClose]);
  useEffect(() => () => { if (work?.url) URL.revokeObjectURL(work.url); }, [work?.url]);

  const make = async () => {
    if (!saved) { setWork({ problem: copy.unsaved }); return; }
    setWork({ step: 0, all: shown.length });
    try {
      const record = (object) => (volume.flat ? toPictureRecord(object, volume) : toRecord(object, volume, study.id)).id;
      const items = shown.map((figure, i) => itemOf({ ...figure, findings: figure.findings.map((finding) => ({ ...finding, recordId: record(finding.object) })) }, i, { study, volume, instance }));
      const { version, pdf } = await makeReport({
        study,
        title: `${t.report.title} ${study.originalName || study.description || study.id}`.slice(0, 255),
        words: { ...words, technique, open_points: open },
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
    <div className="ws-report" role="dialog" aria-modal="true" aria-label={copy.title}>
      <div className="ws-report-bar">
        <button type="button" disabled={busy} onClick={onClose}><Glyph of="back" size={16} />{copy.close}</button>
        <p role="status" className={work?.problem ? 'is-problem' : ''}>{work?.problem || (busy && copy.making(work.step, work.all)) || (work?.version && copy.made(work.version)) || (!patient && !readOnly && copy.noPatient)}</p>
        <button type="button" disabled={busy} onClick={() => window.print()}>{copy.print}</button>
        {work?.url
          ? <a className="is-main" href={work.url} target="_blank" rel="noreferrer">{copy.open}</a>
          : !readOnly && <button type="button" className="is-main" disabled={busy || !patient} onClick={make}>{copy.make}</button>}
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
            <tbody>{rows.map(({ key, number, teeth, title, text, index }) => <tr key={key}><td>{number}</td><td>{teeth.join(', ') || copy.general}</td>{title && isResult(text) ? <><td>{title}</td><td><strong>{text}</strong></td></> : <td colSpan={2}>{title && <strong>{title}</strong>}{text}</td>}<td>{index + 1}</td></tr>)}</tbody>
          </table>
        )}
        {open.length > 0 && <><h2>{copy.open_points}</h2><ol>{open.map((text) => <li key={text}>{text}</li>)}</ol></>}

        <h2>{copy.conclusion}</h2>
        {write('conclusion', copy.conclusion)}
        <h2>{copy.advice}</h2>
        {write('recommendation', copy.advice)}

        <h2 className="ws-report-figures">{copy.attachment}</h2>
        {shown.map((figure, index) => (
          <Figure key={figure.id} figure={figure} index={index} state={state} keep={(element) => { if (element) sheets.current.set(figure.id, element); else sheets.current.delete(figure.id); }} onLeave={readOnly || busy ? null : () => { setWork(null); setLeft((ids) => [...ids, figure.id]); }} />
        ))}
        {left.length > 0 && <button type="button" className="ws-report-back" onClick={() => { setWork(null); setLeft([]); }}>{copy.putBack(left.length)}</button>}
      </article>
    </div>,
    document.body,
  );
}

/** A result is a value, not a sentence. Kept the same as in the PDF. */
const isResult = (text) => text.length <= 20 && /^[\d≈±-]/.test(text);

/** Without the pictures left out the numbers still run on. */
function renumbered(figures) {
  let next = 0;
  return figures.map((figure) => ({ ...figure, numbers: Object.fromEntries(figure.objects.map(({ id }) => { next += 1; return [id, next]; })) }));
}

function Written({ label, value, readOnly, onChange }) {
  const ref = useRef(null);
  // As tall as what is written in it, so the sheet reads like the page it becomes.
  useEffect(() => { ref.current.style.height = 'auto'; ref.current.style.height = `${ref.current.scrollHeight}px`; }, [value]);
  return <textarea ref={ref} rows={1} aria-label={label} placeholder={readOnly ? '' : copy.write} value={value} readOnly={readOnly} onChange={(event) => onChange(event.target.value)} />;
}

function Figure({ figure, index, state, keep, onLeave }) {
  const { width, height } = figure.size;
  const measured = useCallback((element) => keep(element), []); // eslint-disable-line react-hooks/exhaustive-deps
  const objects = useMemo(() => drawnOn(figure, state.objects), [figure, state.objects]);
  const wide = figure.parts.length > 1 ? (width - (8 * (figure.parts.length - 1))) / figure.parts.length : width;
  return (
    <figure>
      <div className="ws-figure">
        <div ref={measured} className="ws ws-print" style={{ width, height }}>
          {figure.parts.map((part) => <div key={part.maximized || 'image'} style={{ width: wide, height }}><Part state={state} objects={objects} part={part} numbers={figure.numbers} /></div>)}
        </div>
        {onLeave && <button type="button" aria-label={`${copy.leaveOut}: ${figure.title}`} title={copy.leaveOut} onClick={onLeave}><Glyph of="close" size={14} /></button>}
      </div>
      <figcaption>
        <strong>{copy.figure} {index + 1}. {figure.title}</strong>
        {figure.text && <p>{figure.text}</p>}
        {figure.findings.map(({ object, title, text }) => <span key={object.id}><b>{figure.numbers[object.id]}</b>{[title, text.length <= 48 || !title ? text : ''].filter(Boolean).join(': ')}</span>)}
      </figcaption>
    </figure>
  );
}

function Part({ state, objects, part, numbers }) {
  const seen = useMemo(() => ({ ...state, ...ON_PAPER, splits: {}, ...part, objects, numbers }), [numbers, objects, part, state]);
  const lut = useMemo(() => buildWindowLut(state.volume, seen.window), [seen.window, state.volume]);
  return <Stage still readOnly state={seen} dispatch={() => {}} run={() => {}} lut={lut} />;
}
