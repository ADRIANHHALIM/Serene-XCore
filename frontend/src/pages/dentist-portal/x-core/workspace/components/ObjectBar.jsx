import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Glyph from './Glyph';
import Menu from './Menu';
import { nameOf, valueOf } from '../describe.mjs';
import { extentOf, placeBar, surfaceOrder } from '../state/barPlace.mjs';
import { CONDITIONS, isTooth } from '../state/dentalCodes.mjs';
import { HEALTHY_CREST_MM, isSegmentBrush, isTextual, kindDrawn, measure, VARIANTS } from '../state/measurements.mjs';
import { cornersOf } from '../volume/mask.mjs';
import { readingOf, SPACES } from '../state/joints.mjs';
import { assessImplant, DIAMETERS, LENGTHS } from '../state/plan.mjs';
import { abutmentAngle, PART_IDS, partsOn, switchPart } from '../volume/superstructure.mjs';
import { crosshairWorld, SEGMENT_COLOURS, toothOfPoint } from '../state/workspaceState.mjs';
import { calibrate, isAbout, isPanoramic, isUprightLine, mmPerUnit } from '../volume/radiograph.mjs';
import { formatMeasurement, formatMm, formatNumber, t } from '../strings.id.mjs';

const copy = t.bar;
const RESTING_TOOL = 'select';
const ON_A_TOOTH = ['distance', 'path', 'angle', 'axes', 'perio', 'ellipse', 'region', 'segment', 'arrow', 'text'];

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
  const keptRef = useRef(null);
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
          const extent = view.size.width > 0 && extentOf(target.kind === 'segment' ? { ...target, corners: cornersOf(target.mask, state.volume) } : target, { ...view, units: mm ? 1 / mm : 1, here });
          if (!extent) return false;
          const rect = element.getBoundingClientRect();
          const [dx, dy] = [rect.left - stage.left, rect.top - stage.top];
          box = { left: extent.left + dx, right: extent.right + dx, top: extent.top + dy, bottom: extent.bottom + dy };
          pane = { top: dy, bottom: dy + rect.height };
          return true;
        });
      }
      const placed = placeBar({ box, pane, stage, bar: { width: bar.offsetWidth, height: bar.offsetHeight } });
      const top = placed.docked && state.layout === 'volume' ? 10 : placed.top; // the views of 3D are along its lower edge
      let { left } = placed;
      // While only its own content changes, buttons must not walk away from under the hand.
      const where = JSON.stringify([box, stage.width, stage.height]);
      if (keptRef.current?.where === where) left = Math.min(keptRef.current.left, stage.width - bar.offsetWidth - 8);
      else keptRef.current = { where, left };
      bar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    };
    position();
    places.moved = position;
    return () => { places.moved = null; };
  });
  return <div ref={ref} className="ws-bar" role="group" aria-label={label} onContextMenu={(event) => event.preventDefault()}>{children}</div>;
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

  const { lossMm = null, about } = kind === 'perio' ? measure(object, volume) : {};
  return (
    <>
      <div className="ws-bar-row">
        {kind === 'implant' && <ImplantSize implant={object} state={state} dispatch={dispatch} run={run} fixed={fixed} update={update} />}
        {kind === 'nerve' && <NerveCheck nerve={object} state={state} dispatch={dispatch} fixed={fixed} />}
        {kind === 'segment' && <SegmentShape segment={object} state={state} dispatch={dispatch} fixed={fixed} update={update} />}
        {kind === 'joint' && <JointReading joint={object} volume={volume} fixed={fixed} update={update} />}
        {!['implant', 'nerve', 'segment', 'joint'].includes(kind) && (
          <strong className="ws-bar-name" title={plane ? copy.onPlane(plane) : undefined}>
            <Glyph of={kind} size={18} />{!inWords && (value || nameOf(object, state.objects))}
            {lossMm !== null && <small title={lossMm < HEALTHY_CREST_MM ? copy.lossHealthy : undefined}>{copy.lossMm(lossMm, about)}</small>}
          </strong>
        )}
        {inWords && note}
        {ON_A_TOOTH.includes(kind) && <ToothField object={object} state={state} fixed={fixed} update={update} />}
        {(isTextual(kind) || ['region', 'ellipse', 'segment'].includes(kind)) && <Condition value={object.condition} fixed={fixed} onChange={(condition) => update({ condition })} />}
        <span className="ws-bar-acts">
          {kind === 'implant' && !volume.flat && state.layout !== 'implant' && act('layoutImplant', copy.align, () => dispatch({ type: 'layout', layout: 'implant' }))}
          {!inWords && !fixed && !['arch', 'shape'].includes(kind) && act('text', copy.note, () => setWriting((open) => !open), { 'aria-expanded': writing })}
          {!notMine && kind !== 'shape' && act(locked ? 'lock' : 'unlock', locked ? copy.unlock : `${copy.lock}. ${copy.lockHint}`, () => update({ locked: !locked }), { 'aria-pressed': locked, 'aria-label': locked ? copy.unlock : copy.lock })}
          {!['arch', 'keyview'].includes(kind) && act('eye', copy.hide, () => { dispatch({ type: 'toggleHidden', id }); dispatch({ type: 'select', id: null }); })}
          {!notMine && kind !== 'shape' && act('trash', copy.remove, () => dispatch({ type: 'delete', id }), { disabled: locked })}
        </span>
      </div>
      {!inWords && writing && <div className="ws-bar-row">{note}</div>}
    </>
  );
}

/** What a radiograph can show at a tooth, in the words of SATUSEHAT. */
function Condition({ value, fixed, onChange }) {
  const [anchor, setAnchor] = useState(null);
  const box = anchor?.getBoundingClientRect();
  const chosen = CONDITIONS.find(({ code }) => code === value);
  return (
    <>
      <button type="button" className={`ws-btn ws-bar-condition${chosen ? '' : ' is-quiet'}`} aria-haspopup="menu" aria-expanded={Boolean(anchor)} disabled={fixed} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>{chosen?.name || copy.condition}<Glyph of="more" size={9} /></button>
      {anchor && <Menu label={copy.condition} left={box.left} top={box.bottom + 5} anchor={anchor} onClose={() => setAnchor(null)} items={[{ id: 'none', name: copy.noCondition, checked: !chosen, onPress: () => onChange('') }, null, ...CONDITIONS.map(({ code, name }) => ({ id: code, name, checked: code === value, onPress: () => onChange(code) }))]} />}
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

/** The three spaces of a joint and where its head stands; what could not be read says so. */
function JointReading({ joint, volume, fixed, update }) {
  const reading = readingOf(volume, joint);
  return (
    <>
      <strong className="ws-bar-name"><Glyph of="joint" size={18} /></strong>
      <span className="ws-bar-spaces" title={copy.spacesHint} aria-busy={Boolean(joint.pending)}>
        {SPACES.map((space) => <span key={space} title={reading[space] === null && !joint.pending ? copy.noSpace : undefined}><small>{copy.spaces[space]}</small> <output>{formatNumber(reading[space], 1)}</output></span>)}
        <small>mm</small>
      </span>
      {reading.where && <span className="ws-bar-where" title={copy.whereHint}>{t.joint.where(reading.where, reading.share)}</span>}
      <button type="button" className="ws-btn is-icon" aria-pressed={joint.checked} aria-label={copy.axisChecked} title={copy.axisChecked} disabled={fixed || joint.pending} onClick={() => update({ checked: !joint.checked })}><Glyph of={joint.checked ? 'pass' : 'open'} size={16} /></button>
    </>
  );
}

/** How far a click reached, and the hands that correct it. All of them work on this segment. */
function SegmentShape({ segment, state, dispatch, fixed, update }) {
  const { tunable, brushMm, tool, volume, seeding } = state;
  const inHand = tool === 'segment' ? kindDrawn(state) : null;
  const { value, extent } = measure(segment, volume);
  const own = !fixed && !segment.locked && tunable?.id === segment.id ? tunable : null;
  const take = (variant) => () => dispatch({ type: 'tool', tool: inHand === VARIANTS.segment[variant] ? 'select' : 'segment', variant });
  const hand = (variant) => { const kind = VARIANTS.segment[variant]; return <button type="button" className="ws-btn is-icon" aria-label={t.kinds[kind]} title={t.kinds[kind]} aria-pressed={inHand === kind} disabled={fixed || segment.locked} onClick={take(variant)}><Glyph of={kind} size={17} /></button>; };
  const done = () => dispatch({ type: 'segmentTuned' });
  // Whatever ended the sliding, a moment of rest is the end of it.
  useEffect(() => { if (!state.tuning || seeding) return undefined; const timer = setTimeout(done, 700); return () => clearTimeout(timer); }); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <strong className="ws-bar-name" title={copy.segmentSize(extent.map((mm) => formatNumber(mm, 1)).join(' × '))} style={{ '--ws-wax': SEGMENT_COLOURS[segment.colour % SEGMENT_COLOURS.length] }}><Glyph of="segment" size={18} />{formatMeasurement({ value, unit: 'mm³', about: true })}</strong>
      {own && own.last > own.first && (
        <input type="range" className="ws-bar-range" aria-label={copy.tolerance} title={copy.tolerance} min={own.first} max={own.last} value={own.level} aria-busy={Boolean(seeding)} onChange={(event) => dispatch({ type: 'segmentTune', id: segment.id, level: Number(event.target.value) })} onPointerUp={done} onKeyUp={done} />
      )}
      <span className="ws-bar-hands">{hand('paint')}{hand('erase')}{hand('outline')}</span>
      {isSegmentBrush(inHand) && (
        <span className="ws-stepper" role="group" aria-label={copy.brushSize} title={`${copy.brushSize} ([ ])`}>
          <button type="button" className="ws-btn" aria-label={`${copy.brushSize}: ${copy.smaller}`} onClick={() => dispatch({ type: 'brushSize', by: -1 })}>−</button>
          <output>{formatNumber(brushMm * 2, 0)} mm</output>
          <button type="button" className="ws-btn" aria-label={`${copy.brushSize}: ${copy.larger}`} onClick={() => dispatch({ type: 'brushSize', by: 1 })}>+</button>
        </span>
      )}
      <button type="button" className="ws-btn is-icon" aria-pressed={segment.checked} aria-label={copy.edgeChecked} title={copy.edgeChecked} disabled={fixed} onClick={() => update({ checked: !segment.checked })}><Glyph of={segment.checked ? 'pass' : 'open'} size={16} /></button>
    </>
  );
}

function ImplantSize({ implant, state, dispatch, run, fixed, update }) {
  return (
    <>
      <ToothField object={implant} state={state} fixed={fixed} update={update} />
      <Stepper label={copy.diameter} sign="Ø" sizes={DIAMETERS} value={implant.diameter} digits={Number.isInteger(Math.round(implant.diameter * 1000) / 100) ? 1 : 2} disabled={fixed} onChange={(diameter) => update({ diameter })} />
      <Stepper label={copy.length} sign="↕" sizes={LENGTHS} value={implant.length} digits={Number.isInteger(implant.length) ? 0 : 1} disabled={fixed} onChange={(length) => update({ length })} />
      <ImplantTop implant={implant} fixed={fixed} update={update} />
      <ImplantChecks implant={implant} state={state} dispatch={dispatch} run={run} fixed={fixed} update={update} />
    </>
  );
}

const ANGLES = [0, 15, 30];
/** Crown, abutment and what else can stand on the implant. The crown follows the tooth number. */
function ImplantTop({ implant, fixed, update }) {
  const [anchor, setAnchor] = useState(null);
  const box = anchor?.getBoundingClientRect();
  const on = partsOn(implant);
  const angle = on.includes('abutment') ? abutmentAngle(implant) : null;
  const items = PART_IDS.flatMap((id) => (id === 'abutment'
    ? ANGLES.map((degrees) => ({ id: `abutment-${degrees}`, name: copy.abutment(degrees), checked: angle === degrees, onPress: () => update(switchPart(implant, 'abutment', { on: angle !== degrees, angle: degrees })) }))
    : [{ id, name: copy.parts[id], checked: on.includes(id), onPress: () => update(switchPart(implant, id)) }]));
  const label = [copy.top, on.map((id) => (id === 'abutment' ? copy.abutment(angle) : copy.parts[id])).join(', ')].filter(Boolean).join(': ');
  return (
    <>
      <button type="button" className="ws-btn is-icon" aria-haspopup="menu" aria-expanded={Boolean(anchor)} aria-pressed={on.length > 0} aria-label={label} title={`${label}. ${copy.topHint}`} disabled={fixed} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}><Glyph of="crown" size={16} /></button>
      {anchor && <Menu label={copy.top} left={box.left} top={box.bottom + 5} anchor={anchor} onClose={() => setAnchor(null)} items={items} />}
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
  const seen = jaw === 'upper' ? copy.sinusChecked : copy.boneChecked;
  return (
    <span className="ws-checks">
      {checks.filter(({ id }) => id !== 'bone').map(({ id, verdict, value, reason, side }) => (
        <span key={id} className={`is-${verdict}`} title={[t.checks[id], limitOf[id] && t.limit(limitOf[id]), reason && t.reasons[reason]?.(t.sides[side]), volume.flat && copy.projection].filter(Boolean).join('. ')}>
          <Glyph of={verdict === 'fail' ? 'warn' : verdict} size={16} /><i>{t.checks[id]}</i>
          {id === 'nerve' && verdict === 'open' && !fixed && ['nerveMissing', 'nerveShort'].includes(reason)
            ? <button type="button" className="ws-link" onClick={trace}>{t.settle.traceNerve}</button>
            : <b>{value !== null && verdict !== 'open' ? formatMm(value, isAbout(volume)) : t.verdicts[verdict]}</b>}
        </span>
      ))}
      <button type="button" className="ws-btn is-icon" aria-pressed={Boolean(implant.boneChecked)} aria-label={seen} title={seen} disabled={fixed} onClick={() => update({ boneChecked: !implant.boneChecked })}><Glyph of={implant.boneChecked ? 'pass' : 'tooth'} size={16} /></button>
    </span>
  );
}

/** The unchecked point in front of the person, or else the next one. */
function NerveCheck({ nerve, state, dispatch, fixed }) {
  const here = crosshairWorld(state);
  const { unchecked, points } = nerve;
  const name = <strong className="ws-bar-name"><Glyph of="nerve" size={18} />{copy.nervePoints(points.length)}</strong>;
  if (!unchecked.length || fixed || points.length < 2) return name;
  const gap = (n) => Math.hypot(...points[n].map((value, axis) => value - here[axis]));
  const current = [...unchecked].sort((a, b) => gap(a) - gap(b))[0];
  const confirm = () => {
    dispatch({ type: 'nerveChecked', id: nerve.id, pointIndex: current });
    const next = unchecked.filter((n) => n !== current).sort((a, b) => a - b)[0];
    if (next !== undefined) dispatch({ type: 'focus', id: nerve.id, pointIndex: next });
  };
  return (
    <>
      <strong className="ws-bar-name" title={copy.nerveOpen(current + 1, points.length)}><Glyph of="nerve" size={18} />{current + 1}/{points.length}</strong>
      <button type="button" className="ws-btn is-plate" title={copy.nerveHint} onClick={confirm}>{copy.nerveRight}</button>
    </>
  );
}

/** Two points are drawn; only the person knows how far apart they really are. */
function AskLength({ line, volume, dispatch, saveScale }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState(null);
  const [saving, setSaving] = useState(false);
  // One calibration serves every picture of the machine, without a question about it. Not on
  // a panoramic along a level line: it stretches sideways differently at every tooth.
  const { mayRemember } = volume.scaleInfo || {};
  const holdsElsewhere = !isPanoramic(volume.scaleInfo) || isUprightLine(line);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus({ preventScroll: true }); }, []);
  const submit = async (event) => {
    event.preventDefault();
    const lengthMm = Number(text.replace(',', '.'));
    const found = calibrate(line, lengthMm);
    if (found.problem) { setProblem(found.problem); return; }
    setSaving(true);
    const done = await saveScale({ mm: found.mm, label: copy.reference(text), lengthMm, remember: Boolean(mayRemember && holdsElsewhere) });
    if (!done) { setSaving(false); setProblem('server'); }
  };
  return (
    <form className="ws-ask" onSubmit={submit}>
      <div className="ws-bar-row">
        <span className="ws-bar-name"><Glyph of="calibrate" size={18} /></span>
        <input ref={inputRef} type="text" inputMode="decimal" className="ws-line-input" aria-label={copy.askLength} title={copy.askLength} placeholder="5" value={text} aria-describedby={problem ? 'ws-length-problem' : undefined} aria-invalid={Boolean(problem)} onChange={(event) => { setText(event.target.value); setProblem(null); }} />
        <span>mm</span>
        <button type="submit" className="ws-btn is-icon is-plate" aria-label={copy.useScale} title={copy.useScale} disabled={saving}><Glyph of="pass" size={16} /></button>
        <button type="button" className="ws-btn is-icon" aria-label={copy.cancel} title={copy.cancel} onClick={() => dispatch({ type: 'cancelCalibration' })}><Glyph of="close" size={14} /></button>
      </div>
      {problem && <p id="ws-length-problem" className="ws-bar-row ws-problem" role="alert"><Glyph of="warn" size={16} />{copy.scaleProblem[problem]}</p>}
    </form>
  );
}
