import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Glyph from './Glyph';
import { nameOf, valueOf } from '../describe.mjs';
import { extentOf, placeBar, surfaceOrder } from '../state/barPlace.mjs';
import { CONDITIONS, isTooth } from '../state/dentalCodes.mjs';
import { HEALTHY_CREST_MM, isTextual, measure, VARIANTS } from '../state/measurements.mjs';
import { assessImplant, DIAMETERS, LENGTHS } from '../state/plan.mjs';
import { crosshairWorld, toothOfPoint } from '../state/workspaceState.mjs';
import { newId } from '../ids.mjs';
import { calibrate, isAbout, isPanoramic, isUprightLine, mmPerUnit } from '../volume/radiograph.mjs';
import { formatMm, formatNumber, t } from '../strings.id.mjs';

const copy = t.bar;
const RESTING_TOOL = 'select';
const ON_A_TOOTH = ['distance', 'path', 'angle', 'axes', 'perio', 'arrow', 'text'];

/** Pictures report here how to find a point on them, so the bar can follow what is drawn. */
export const createPlaces = () => ({ surfaces: new Map(), moved: null });

/**
 * What can be set on the selected object, beside the object itself: the eye does not have
 * to leave the picture. It is gone while something is drawn or dragged, and waits at the
 * lower edge when a tool is active or the object is on none of the pictures.
 */
export default function ObjectBar({ state, dispatch, readOnly, canPlan, run, saveScale, places, stageRef }) {
  const { selectedId, objects, calibrating, tool, draft, dragging, hiddenIds } = state;
  const object = objects.find(({ id }) => id === selectedId);
  const asking = Boolean(calibrating);
  if (VARIANTS[tool]) return <Floating key={tool} state={state} target={null} places={places} stageRef={stageRef} label={t.commands[tool][0]}><ToolOptions state={state} dispatch={dispatch} /></Floating>;
  if (!asking && (!object || draft || dragging)) return null;
  const target = asking ? { kind: 'line', points: calibrating } : object;
  const loose = !asking && (tool !== RESTING_TOOL || hiddenIds.includes(object.id));
  return (
    <Floating key={asking ? 'scale' : object.id} state={state} target={loose ? null : target} places={places} stageRef={stageRef} label={asking ? copy.askLength : nameOf(object, objects)}>
      {asking
        ? <AskLength line={calibrating} volume={state.volume} dispatch={dispatch} saveScale={saveScale} />
        : <Settings object={object} state={state} dispatch={dispatch} run={run} fixed={readOnly || (['implant', 'nerve'].includes(object.kind) && !canPlan)} />}
    </Floating>
  );
}

function Floating({ state, target, places, stageRef, label, children }) {
  const ref = useRef(null);
  // Runs after every change and is written straight to the element: position is not state.
  useLayoutEffect(() => {
    const position = () => {
      const bar = ref.current;
      const stage = stageRef.current?.getBoundingClientRect();
      if (!bar || !stage?.width) return;
      let box = null;
      let pane = null;
      const mm = mmPerUnit(state.volume);
      const here = crosshairWorld(state);
      if (target) {
        surfaceOrder([...places.surfaces.keys()], state.selectedOn).some((id) => {
          const { element, ...view } = places.surfaces.get(id);
          const extent = view.size.width > 0 && extentOf(target, { ...view, units: mm ? 1 / mm : 1, here });
          if (!extent) return false;
          const rect = element.getBoundingClientRect();
          const [dx, dy] = [rect.left - stage.left, rect.top - stage.top];
          box = { left: extent.left + dx, right: extent.right + dx, top: extent.top + dy, bottom: extent.bottom + dy };
          pane = { top: dy, bottom: dy + rect.height };
          return true;
        });
      }
      const { left, top } = placeBar({ box, pane, stage, bar: { width: bar.offsetWidth, height: bar.offsetHeight } });
      bar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    };
    position();
    places.moved = position;
    return () => { places.moved = null; };
  });
  return <div ref={ref} className="ws-bar" role="group" aria-label={label} onContextMenu={(event) => event.preventDefault()}>{children}</div>;
}

/** Ways of drawing with the tool in hand; out of the way at the lower edge. */
function ToolOptions({ state: { tool, variants, draft }, dispatch }) {
  return (
    <div className="ws-bar-row" role="radiogroup" aria-label={t.commands[tool][0]}>
      {Object.entries(VARIANTS[tool]).map(([variant, kind]) => (
        <button key={variant} type="button" role="radio" aria-checked={variants[tool] === variant} className="ws-btn" title={copy.variantHints[variant]} onClick={() => dispatch({ type: 'variant', tool, variant })}><Glyph of={kind} size={16} />{copy.variants[tool][variant]}</button>
      ))}
      {draft?.kind === 'path' && <button type="button" className="ws-btn is-outline" disabled={draft.points.length < 2} onClick={() => dispatch({ type: 'finishDraft', id: newId() })}>{copy.finish}</button>}
    </div>
  );
}

function Settings({ object, state, dispatch, run, fixed: notMine }) {
  const { id, kind, locked } = object;
  const { volume } = state;
  const fixed = notMine || locked;
  const update = (patch) => dispatch({ type: 'update', id, patch });
  const inWords = isTextual(kind) || kind === 'keyview';
  const [writing, setWriting] = useState(false);
  const noteRef = useRef(null);
  // A note without words is not finished: the caret waits where the words go.
  useEffect(() => { if (writing || (isTextual(kind) && !object.label && !fixed)) noteRef.current?.focus({ preventScroll: true }); }, [fixed, id, kind, writing]); // eslint-disable-line react-hooks/exhaustive-deps
  const value = valueOf(object, volume);
  const note = (
    <input ref={noteRef} type="text" className="ws-line-input ws-bar-note" aria-label={copy.note} value={object.label} placeholder={copy.notePlaceholder[kind] || copy.notePlaceholder.default} disabled={fixed || kind === 'shape'} maxLength={160} onChange={(event) => update({ label: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
  );
  const act = (glyph, label, onClick, props = {}) => <button type="button" className="ws-btn is-icon" aria-label={label} title={label} onClick={onClick} {...props}><Glyph of={glyph} size={16} /></button>;
  const plane = !volume.flat && ['distance', 'path', 'angle', 'axes', 'probe'].includes(kind) && t.planes[object.planeId];

  return (
    <>
      <div className="ws-bar-row">
        {kind === 'implant' ? <ImplantSize implant={object} state={state} fixed={fixed} update={update} /> : (
          <strong className="ws-bar-name" title={plane ? copy.onPlane(plane) : undefined}><Glyph of={kind} size={16} />{inWords ? null : value || nameOf(object, state.objects)}</strong>
        )}
        {inWords && note}
        {ON_A_TOOTH.includes(kind) && !isTextual(kind) && <ToothField object={object} state={state} fixed={fixed} update={update} />}
        <span className="ws-bar-acts">
          {kind === 'implant' && !volume.flat && state.layout !== 'implant' && act('layoutImplant', copy.align, () => dispatch({ type: 'layout', layout: 'implant' }))}
          {!inWords && !fixed && !['arch', 'shape'].includes(kind) && act('text', copy.note, () => setWriting((open) => !open), { 'aria-expanded': writing || Boolean(object.label) })}
          {!notMine && kind !== 'shape' && act('lock', locked ? copy.unlock : `${copy.lock}. ${copy.lockHint}`, () => update({ locked: !locked }), { 'aria-pressed': locked, 'aria-label': locked ? copy.unlock : copy.lock })}
          {!['arch', 'keyview'].includes(kind) && act('eye', copy.hide, () => { dispatch({ type: 'toggleHidden', id }); dispatch({ type: 'select', id: null }); })}
          {!notMine && kind !== 'shape' && act('trash', copy.remove, () => dispatch({ type: 'delete', id }), { disabled: locked })}
        </span>
      </div>
      {isTextual(kind) && (
        <div className="ws-bar-row">
          <ToothField object={object} state={state} fixed={fixed} update={update} />
          <select className="ws-select" aria-label={copy.condition} value={object.condition || ''} disabled={fixed} onChange={(event) => update({ condition: event.target.value })}>
            <option value="">{copy.noCondition}</option>
            {CONDITIONS.map(({ code, name }) => <option key={code} value={code}>{name} ({code})</option>)}
          </select>
        </div>
      )}
      {!inWords && (writing || object.label) && kind !== 'arch' && <div className="ws-bar-row">{note}</div>}
      {kind === 'implant' && <ImplantChecks implant={object} state={state} dispatch={dispatch} run={run} fixed={fixed} update={update} />}
      {kind === 'nerve' && <NerveCheck nerve={object} state={state} dispatch={dispatch} fixed={fixed} />}
      {kind === 'perio' && <BoneLoss object={object} volume={volume} />}
    </>
  );
}

/** FDI number of the tooth. Only a complete, existing number is kept; a guess has to be accepted. */
function ToothField({ object, state, fixed, update }) {
  const [typed, setTyped] = useState(null);
  const tooth = object.tooth || '';
  const label = object.kind === 'implant' ? copy.tooth : copy.toothOf;
  const guess = !tooth && !fixed && !state.volume.flat ? toothOfPoint(state, object.points[0]) : '';
  const type = (event) => {
    const next = event.target.value.replace(/[^1-8]/g, '');
    setTyped(next);
    if (!next || isTooth(next)) update({ tooth: next });
  };
  return (
    <span className="ws-bar-tooth">
      <label title={`${label} (FDI)`}><Glyph of={object.kind === 'implant' ? 'implant' : 'tooth'} size={16} /><input type="text" inputMode="numeric" maxLength={2} aria-label={label} placeholder="–" value={typed ?? tooth} disabled={fixed} onChange={type} onBlur={() => setTyped(null)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} /></label>
      {guess && typed === null && <button type="button" className="ws-link" title={copy.toothGuess(guess)} aria-label={copy.toothGuess(guess)} onClick={() => update({ tooth: guess })}>{guess}?</button>}
    </span>
  );
}

function ImplantSize({ implant, state, fixed, update }) {
  return (
    <>
      <ToothField object={implant} state={state} fixed={fixed} update={update} />
      <Stepper label={copy.diameter} sign="Ø" sizes={DIAMETERS} value={implant.diameter} digits={Number.isInteger(Math.round(implant.diameter * 1000) / 100) ? 1 : 2} disabled={fixed} onChange={(diameter) => update({ diameter })} />
      <Stepper label={copy.length} sign="↕" sizes={LENGTHS} value={implant.length} digits={Number.isInteger(implant.length) ? 0 : 1} disabled={fixed} onChange={(length) => update({ length })} />
    </>
  );
}

function Stepper({ label, sign, sizes, value, digits, disabled, onChange }) {
  const smaller = sizes.filter((size) => size < value - 0.01).at(-1);
  const larger = sizes.find((size) => size > value + 0.01);
  return (
    <div className="ws-stepper" role="group" aria-label={label} title={`${label}, mm`}>
      <button type="button" className="ws-btn" aria-label={`${label}: ${copy.smaller}`} disabled={disabled || smaller === undefined} onClick={() => onChange(smaller)}>−</button>
      <output><i aria-hidden="true">{sign}</i>{formatNumber(value, digits)}</output>
      <button type="button" className="ws-btn" aria-label={`${label}: ${copy.larger}`} disabled={disabled || larger === undefined} onClick={() => onChange(larger)}>+</button>
    </div>
  );
}

/** Distances that were worked out, and the one thing only a person can judge. */
function ImplantChecks({ implant, state, dispatch, run, fixed, update }) {
  const { checks, jaw } = useMemo(() => assessImplant(state, implant), [implant, state]);
  const { limits, volume } = state;
  const limitOf = { nerve: limits.nerveMm, implant: limits.implantMm };
  const trace = () => { if (!volume.flat && state.layout !== 'arch') dispatch({ type: 'layout', layout: 'arch' }); run('nerve'); };
  return (
    <>
      <div className="ws-bar-row ws-checks">
        <label className="ws-check" title={jaw === 'upper' ? copy.sinusChecked : copy.boneChecked}><input type="checkbox" checked={Boolean(implant.boneChecked)} disabled={fixed} onChange={(event) => update({ boneChecked: event.target.checked })} />{jaw === 'upper' ? copy.sinusSeen : copy.boneSeen}</label>
        {checks.filter(({ id }) => id !== 'bone').map(({ id, verdict, value, reason, side }) => (
          <span key={id} className={`is-${verdict}`} title={[limitOf[id] && t.limit(limitOf[id]), reason && t.reasons[reason]?.(t.sides[side]), volume.flat && copy.projection].filter(Boolean).join('. ') || undefined}>
            <Glyph of={verdict === 'fail' ? 'warn' : verdict} size={16} />{t.checks[id]} <b>{value !== null && verdict !== 'open' ? formatMm(value, isAbout(volume)) : t.verdicts[verdict]}</b>
            {id === 'nerve' && verdict === 'open' && !fixed && ['nerveMissing', 'nerveShort'].includes(reason) && <button type="button" className="ws-link" onClick={trace}>{t.settle.traceNerve}</button>}
          </span>
        ))}
        {volume.flat && <small>{copy.inPicture}</small>}
      </div>
    </>
  );
}

/** The unchecked point in front of the person, or else the next one. */
function NerveCheck({ nerve, state, dispatch, fixed }) {
  const here = crosshairWorld(state);
  const { unchecked, points } = nerve;
  if (!unchecked.length || fixed || points.length < 2) return null;
  const gap = (n) => Math.hypot(...points[n].map((value, axis) => value - here[axis]));
  const current = [...unchecked].sort((a, b) => gap(a) - gap(b))[0];
  const confirm = () => {
    dispatch({ type: 'nerveChecked', id: nerve.id, pointIndex: current });
    const next = unchecked.filter((n) => n !== current).sort((a, b) => a - b)[0];
    if (next !== undefined) dispatch({ type: 'focus', id: nerve.id, pointIndex: next });
  };
  return <p className="ws-bar-row" title={copy.nerveHint}>{copy.nerveOpen(current + 1, points.length)}<button type="button" className="ws-btn is-plate" onClick={confirm}>{copy.nerveRight}</button></p>;
}

function BoneLoss({ object, volume }) {
  const { lossMm, about } = measure(object, volume);
  return lossMm === null ? null : <p className="ws-bar-row ws-note">{copy.lossMm(lossMm, about)}{lossMm < HEALTHY_CREST_MM && `, ${copy.lossHealthy}`}</p>;
}

/** Two points are drawn; only the person knows how far apart they really are. */
function AskLength({ line, volume, dispatch, saveScale }) {
  const [text, setText] = useState('');
  const [label, setLabel] = useState('');
  const [problem, setProblem] = useState(null);
  const [saving, setSaving] = useState(false);
  // A panoramic stretches sideways differently at every tooth: only an upright length says
  // something about its other pictures.
  const { device, mayRemember } = volume.scaleInfo || {};
  const holdsElsewhere = !isPanoramic(volume.scaleInfo) || isUprightLine(line);
  const [remember, setRemember] = useState(true);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus({ preventScroll: true }); }, []);
  const submit = async (event) => {
    event.preventDefault();
    const lengthMm = Number(text.replace(',', '.'));
    const found = calibrate(line, lengthMm);
    if (found.problem) { setProblem(found.problem); return; }
    setSaving(true);
    const done = await saveScale({ mm: found.mm, label: label || `${text} mm`, lengthMm, remember: Boolean(mayRemember && holdsElsewhere && remember) });
    if (!done) { setSaving(false); setProblem('server'); }
  };
  return (
    <form className="ws-ask" onSubmit={submit}>
      <div className="ws-bar-row">
        <label htmlFor="ws-length">{copy.askLength}</label>
        <input id="ws-length" ref={inputRef} type="text" inputMode="decimal" className="ws-line-input" value={text} aria-describedby={problem ? 'ws-length-problem' : undefined} aria-invalid={Boolean(problem)} onChange={(event) => { setText(event.target.value); setLabel(''); setProblem(null); }} />
        <span>mm</span>
        <button type="submit" className="ws-btn is-plate" disabled={saving}>{copy.useScale}</button>
        <button type="button" className="ws-btn is-icon" aria-label={copy.cancel} title={copy.cancel} onClick={() => dispatch({ type: 'cancelCalibration' })}><Glyph of="close" size={14} /></button>
      </div>
      <div className="ws-choices">
        {copy.references.map(([name, mm]) => <button key={name} type="button" className="ws-btn" onClick={() => { setText(String(mm)); setLabel(name); setProblem(null); inputRef.current?.focus(); }}>{name}</button>)}
      </div>
      {mayRemember && (
        <label className="ws-bar-row ws-check">
          <input type="checkbox" checked={holdsElsewhere && remember} disabled={!holdsElsewhere} onChange={(event) => setRemember(event.target.checked)} />
          {holdsElsewhere ? (device ? copy.rememberDevice(device) : copy.rememberSize) : copy.rememberUpright}
        </label>
      )}
      {problem && <p id="ws-length-problem" className="ws-bar-row ws-problem" role="alert"><Glyph of="warn" size={16} />{copy.scaleProblem[problem]}</p>}
    </form>
  );
}
