import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Glyph from './Glyph';
import Menu, { DropButton, Opens } from './Menu';
import { nameOf, valueOf } from '../describe.mjs';
import { extentOf, keepInside, placeBar, surfaceOrder } from '../state/barPlace.mjs';
import { CONDITIONS, isTooth } from '../state/dentalCodes.mjs';
import { isSegmentBrush, isTextual, kindDrawn, measure, VARIANTS } from '../state/measurements.mjs';
import { cornersOf } from '../volume/mask.mjs';
import { readingOf, SPACES } from '../state/joints.mjs';
import { activeArch, assessImplant, DIAMETERS, LENGTHS } from '../state/plan.mjs';
import { abutmentAngle, facing, PART_IDS, partsOn, partSurfaces, switchPart } from '../volume/superstructure.mjs';
import { crosshairWorld, isPeerAnnotation, SEGMENT_COLOURS, toothOfPoint } from '../state/workspaceState.mjs';
import { isAbout, mmPerUnit, scaleOf } from '../volume/radiograph.mjs';
import { formatMeasurement, formatMm, formatNumber, t } from '../strings.id.mjs';

const copy = t.bar;
const RESTING_TOOL = 'select';
const ON_A_TOOTH = ['distance', 'path', 'angle', 'axes', 'perio', 'ellipse', 'region', 'segment', 'arrow', 'text'];

/** Pictures report here how to find a point on them, so the bar can follow what is drawn. */
export const createPlaces = () => ({ surfaces: new Map(), moved: null });

/** A sign or a value; what it is called appears over it when it is pointed at. */
const Named = ({ name, tip = name, className = '', children }) => <span className={`ws-tool${className && ` ${className}`}`} role="group" aria-label={name} data-tip={tip}>{children}</span>;
const Line = () => <i className="ws-sep" aria-hidden="true" />;

/**
 * What can be set on the selected object, beside the object itself: the eye does not have
 * to leave the picture. It is gone while something is drawn or dragged, and waits at the
 * lower edge when a tool is active or the object is on none of the pictures. Dragged by its
 * grip it keeps that preference whenever the selection would remain visible.
 */
export default function ObjectBar({ state, dispatch, readOnly, canPlan, run, saveScale, places, stageRef }) {
  const { selectedId, objects, calibrating, draft, dragging, hiddenIds } = state;
  const object = objects.find(({ id }) => id === selectedId);
  const asking = Boolean(calibrating);
  if (!asking && (!object || draft || dragging)) return null;
  const target = asking ? { kind: 'line', points: calibrating } : object;
  const loose = !asking && hiddenIds.includes(object.id);
  return (
    <Floating key={asking ? 'scale' : object.id} state={state} target={loose ? null : target} places={places} stageRef={stageRef} dispatch={dispatch} label={asking ? copy.askLength : nameOf(object, objects)}>
      {asking
        ? <AskLength line={calibrating} volume={state.volume} dispatch={dispatch} saveScale={saveScale} />
        : <Settings object={object} state={state} dispatch={dispatch} run={run} fixed={readOnly || isPeerAnnotation(state, object) || (['implant', 'nerve'].includes(object.kind) && !canPlan)} />}
    </Floating>
  );
}

function Floating({ state, target, places, stageRef, dispatch, label, children }) {
  const ref = useRef(null);
  const heldRef = useRef(null); // while it is dragged: where the pointer took hold of it
  const put = (bar, { left, top }) => {
    bar.classList.toggle('is-high', top < 40); // no room above for names
    bar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };

  // The crown is set from this bar, so the bar must not stand on it.
  const perUnit = mmPerUnit(state.volume);
  const tops = useMemo(
    () => (target?.kind === 'implant' && target.parts ? partSurfaces(target, facing(state.volume, activeArch(state), target), perUnit ? 1 / perUnit : 1).map(({ points }) => points) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [target, state.volume, state.objects, state.proposal, perUnit],
  );
  // Runs after every change and is written straight to the element: position is not state.
  useLayoutEffect(() => {
    const position = () => {
      const bar = ref.current;
      const stage = stageRef.current?.getBoundingClientRect();
      if (!bar || !stage?.width || heldRef.current) return;
      const size = { stage, bar: { width: bar.offsetWidth, height: bar.offsetHeight } };
      const boxes = [];
      if (target) {
        const here = crosshairWorld(state);
        const subject = target.kind === 'segment' ? { ...target, corners: cornersOf(target.mask, state.volume) } : { ...target, tops };
        const home = target.planeId === 'sections' ? 'section0' : target.planeId;
        for (const id of surfaceOrder([...places.surfaces.keys()], state.selectedOn ?? home)) {
          const { element, ...view } = places.surfaces.get(id);
          if (!view.size.width) continue;
          const extent = extentOf(subject, { ...view, units: perUnit ? 1 / perUnit : 1, here });
          // The other MPR slices may show only a crosshair at the same finding.
          const linked = state.inspection && state.volume.planes[id] && state.crosshairVisible;
          if (!extent && !linked) continue;
          const rect = element.getBoundingClientRect();
          if (linked) {
            const [x, y] = view.toScreen(here);
            if (x >= 0 && x <= rect.width && y >= 0 && y <= rect.height) {
              const cx = rect.left + x - stage.left;
              const cy = rect.top + y - stage.top;
              boxes.push({ left: cx - 14, right: cx + 14, top: cy - 14, bottom: cy + 14 });
            }
          }
          if (!extent) continue;
          const words = element.querySelector('.ws-overlay .is-selected > .ws-label rect')?.getBoundingClientRect();
          boxes.push({
            left: Math.min(rect.left + extent.left, words?.left ?? Infinity) - stage.left,
            right: Math.max(rect.left + extent.right, words?.right ?? -Infinity) - stage.left,
            top: Math.min(rect.top + extent.top, words?.top ?? Infinity) - stage.top,
            bottom: Math.max(rect.top + extent.bottom, words?.bottom ?? -Infinity) - stage.top,
          });
        }
      }
      const controls = stageRef.current.querySelector('.ws-views')?.getBoundingClientRect();
      const avoid = controls && {
        left: controls.left - stage.left, right: controls.right - stage.left,
        top: controls.top - stage.top, bottom: controls.bottom - stage.top,
      };
      const preferred = state.barAt && { left: state.barAt.x * stage.width, top: state.barAt.y * stage.height };
      const reviewing = Boolean(state.inspection) || state.tool !== RESTING_TOOL;
      put(bar, placeBar({ boxes, ...size, preferred, reviewing, avoid, topDock: state.layout === 'volume' }));
    };
    position();
    places.moved = position;
    return () => { places.moved = null; };
  });

  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => places.moved?.());
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [places]);

  /** Where the bar would be after moving it, and the same as shares of the stage. */
  const moved = (dx, dy, from = null) => {
    const stage = stageRef.current.getBoundingClientRect();
    const own = ref.current.getBoundingClientRect();
    const at = keepInside({ left: (from?.left ?? own.left - stage.left) + dx, top: (from?.top ?? own.top - stage.top) + dy }, { stage, bar: own });
    return { ...at, share: { x: at.left / stage.width, y: at.top / stage.height } };
  };
  const grip = {
    onPointerDown: (event) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      heldRef.current = { x: event.clientX, y: event.clientY, ...moved(0, 0), went: false };
    },
    onPointerMove: (event) => {
      const held = heldRef.current;
      if (!held || (!held.went && Math.hypot(event.clientX - held.x, event.clientY - held.y) < 3)) return;
      held.went = true;
      put(ref.current, moved(event.clientX - held.x, event.clientY - held.y, held));
    },
    onPointerUp: () => {
      const went = heldRef.current?.went;
      heldRef.current = null;
      if (went) dispatch({ type: 'barAt', at: moved(0, 0).share });
    },
    onPointerCancel: () => { heldRef.current = null; places.moved?.(); },
    onDoubleClick: () => dispatch({ type: 'barAt', at: null }),
    onKeyDown: (event) => {
      const step = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key];
      if (!step) return;
      event.preventDefault();
      event.stopPropagation();
      dispatch({ type: 'barAt', at: moved(...step).share });
    },
  };
  return (
    <div ref={ref} className="ws-bar ws-tips" role="group" aria-label={label} onContextMenu={(event) => event.preventDefault()}>
      <span className="ws-tool"><button type="button" className="ws-grip" aria-label={copy.move} data-tip="" {...grip}><Glyph of="grip" size={16} /></button></span>
      <div className="ws-bar-body">{children}</div>
      {!state.calibrating && (
        <button type="button" className="ws-btn is-icon ws-deselect" aria-label={copy.deselect} data-tip="" data-tip-keys="Esc"
          onClick={() => dispatch({ type: 'select', id: null })}>
          <Glyph of="close" size={16} />
        </button>
      )}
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
  const lockable = !notMine && kind !== 'shape';
  // Used now and then: one press away, under a name that says there is more.
  const more = [
    kind === 'implant' && !volume.flat && state.layout !== 'implant' && { id: 'align', glyph: 'layoutImplant', name: copy.align, onPress: () => dispatch({ type: 'layout', layout: 'implant', keepSelection: true }) },
    !inWords && !fixed && !['arch', 'shape'].includes(kind) && { id: 'note', glyph: 'text', name: copy.note, onPress: () => setWriting((open) => !open) },
    lockable && !locked && { id: 'lock', glyph: 'lock', name: copy.lock, hint: copy.lockHint, onPress: () => update({ locked: true }) },
    state.barAt && { id: 'moveBack', glyph: 'restore', name: copy.moveBack, onPress: () => dispatch({ type: 'barAt', at: null }) },
    !['arch', 'keyview'].includes(kind) && { id: 'hide', glyph: 'eyeOff', name: copy.hide, onPress: () => { dispatch({ type: 'toggleHidden', id }); dispatch({ type: 'select', id: null }); } },
  ].filter(Boolean);
  const acts = (
    <span className="ws-bar-acts">
      {more.length > 0 && <DropButton sign glyph="dots" label={copy.more} items={more} className="is-icon is-quiet" />}
      {/* While it is locked, the key that unlocks explains why nothing else answers. */}
      {lockable && (locked
        ? <button type="button" className="ws-btn" data-tip={copy.lockTip} aria-description={copy.lockHint} onClick={() => update({ locked: false })}><Glyph of="lock" size={16} />{copy.unlock}</button>
        : <span className="ws-tool"><button type="button" className="ws-btn is-icon is-quiet" aria-label={copy.remove} data-tip="" onClick={() => dispatch({ type: 'delete', id })}><Glyph of="trash" size={18} /></button></span>)}
    </span>
  );
  const plane = !volume.flat && ['distance', 'path', 'angle', 'axes', 'probe'].includes(kind) && t.planes[object.planeId];

  const { lossMm = null, about } = kind === 'perio' ? measure(object, volume) : {};
  const words = !inWords && writing && <div className="ws-bar-row">{note}</div>;
  if (kind === 'implant') return <><ImplantSettings implant={object} state={state} dispatch={dispatch} run={run} fixed={fixed} update={update} acts={acts} />{words}</>;
  return (
    <>
      <div className="ws-bar-row">
        {kind === 'nerve' && <NerveCheck nerve={object} state={state} dispatch={dispatch} fixed={fixed} />}
        {kind === 'segment' && <SegmentShape segment={object} state={state} dispatch={dispatch} fixed={fixed} update={update} />}
        {kind === 'joint' && <JointReading joint={object} volume={volume} fixed={fixed} update={update} />}
        {!['nerve', 'segment', 'joint'].includes(kind) && (
          <strong className="ws-bar-name" data-tip={plane ? copy.onPlane(plane) : undefined}>
            <Glyph of={kind} size={18} />{!inWords && (value || nameOf(object, state.objects))}
            {lossMm !== null && <small>{copy.lossMm(lossMm, about)}</small>}
          </strong>
        )}
        {inWords && note}
        {ON_A_TOOTH.includes(kind) && <Line />}
        {ON_A_TOOTH.includes(kind) && <ToothField object={object} state={state} fixed={fixed} update={update} />}
        {(isTextual(kind) || ['region', 'ellipse', 'segment'].includes(kind)) && <Condition value={object.condition} fixed={fixed} onChange={(condition) => update({ condition })} />}
        {acts}
      </div>
      {words}
    </>
  );
}

/** What a radiograph can show at a tooth, in the words of SATUSEHAT. */
function Condition({ value, fixed, onChange }) {
  const chosen = CONDITIONS.find(({ code }) => code === value);
  const items = [{ id: 'none', name: copy.noCondition, checked: !chosen, onPress: () => onChange('') }, null, ...CONDITIONS.map(({ code, name }) => ({ id: code, name, checked: code === value, onPress: () => onChange(code) }))];
  return <DropButton label={chosen?.name || copy.condition} hint={copy.condition} items={items} className="ws-bar-condition" disabled={fixed} />;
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
    <Named name={`${label} (FDI)`}>
      <span className="ws-bar-tooth">
        <input type="text" inputMode="numeric" maxLength={2} aria-label={label} placeholder={copy.toothEmpty} value={typed ?? tooth} disabled={fixed} onChange={type} onBlur={() => setTyped(null)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
        {guess && typed === null && <button type="button" className="ws-btn" data-tip={copy.toothTip(guess)} aria-label={copy.toothGuess(guess)} onClick={() => update({ tooth: guess })}>{guess}?</button>}
      </span>
    </Named>
  );
}

/** The three spaces of a joint and where its head stands; what could not be read says so. */
function JointReading({ joint, volume, fixed, update }) {
  const reading = readingOf(volume, joint);
  return (
    <>
      <strong className="ws-bar-name"><Glyph of="joint" size={18} /></strong>
      <span className="ws-bar-spaces" data-tip={copy.spacesTip} aria-description={copy.spacesHint} aria-busy={Boolean(joint.pending)}>
        {SPACES.map((space) => <span key={space} data-tip={reading[space] === null && !joint.pending ? copy.noSpace : undefined}><small>{copy.spaces[space]}</small> <output>{formatNumber(reading[space], 1)}</output></span>)}
        <small>mm</small>
      </span>
      {reading.where && <span className="ws-bar-where" data-tip={copy.whereTip} aria-description={copy.whereHint}>{t.joint.where(reading.where, reading.share)}</span>}
      <span className="ws-tool"><button type="button" className="ws-btn is-icon" aria-pressed={joint.checked} aria-label={copy.axisChecked} data-tip={joint.checked ? copy.uncheck : copy.axisTip} disabled={fixed || joint.pending} onClick={() => update({ checked: !joint.checked })}><Glyph of={joint.checked ? 'pass' : 'open'} size={18} /></button></span>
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
  const hand = (variant) => { const kind = VARIANTS.segment[variant]; return <span className="ws-tool"><button type="button" className="ws-btn is-icon is-hand" aria-label={t.kinds[kind]} data-tip="" aria-pressed={inHand === kind} disabled={fixed || segment.locked} onClick={take(variant)}><Glyph of={kind} size={18} /></button></span>; };
  const done = () => dispatch({ type: 'segmentTuned' });
  // Whatever ended the sliding, a moment of rest is the end of it.
  useEffect(() => { if (!state.tuning || seeding) return undefined; const timer = setTimeout(done, 700); return () => clearTimeout(timer); }); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <strong className="ws-bar-name" data-tip={copy.segmentSize(extent.map((mm) => formatNumber(mm, 1)).join(' × '))} style={{ '--ws-wax': SEGMENT_COLOURS[segment.colour % SEGMENT_COLOURS.length] }}><Glyph of="segment" size={18} />{formatMeasurement({ value, unit: 'mm³', about: true })}</strong>
      {own && own.last > own.first && (
        <input type="range" className="ws-bar-range" aria-label={copy.tolerance} data-tip={copy.tolerance} min={own.first} max={own.last} value={own.level} aria-busy={Boolean(seeding)} onChange={(event) => dispatch({ type: 'segmentTune', id: segment.id, level: Number(event.target.value) })} onPointerUp={done} onKeyUp={done} />
      )}
      <Line />
      <span className="ws-bar-hands">{hand('paint')}{hand('erase')}{hand('outline')}</span>
      {isSegmentBrush(inHand) && (
        <span className="ws-stepper" role="group" aria-label={copy.brushSize} data-tip={copy.brushSize} data-tip-keys="[ ]">
          <button type="button" className="ws-btn" aria-label={`${copy.brushSize}: ${copy.smaller}`} onClick={() => dispatch({ type: 'brushSize', by: -1 })}>−</button>
          <output>{formatNumber(brushMm * 2, 0)} mm</output>
          <button type="button" className="ws-btn" aria-label={`${copy.brushSize}: ${copy.larger}`} onClick={() => dispatch({ type: 'brushSize', by: 1 })}>+</button>
        </span>
      )}
      <span className="ws-tool"><button type="button" className="ws-btn is-icon" aria-pressed={segment.checked} aria-label={copy.edgeChecked} data-tip={segment.checked ? copy.uncheck : copy.edgeTip} disabled={fixed} onClick={() => update({ checked: !segment.checked })}><Glyph of={segment.checked ? 'pass' : 'open'} size={18} /></button></span>
    </>
  );
}

/** What the implant is, how far it stays from everything, and what can be done: one row. */
function ImplantSettings({ implant, state, dispatch, run, fixed, update, acts }) {
  const { checks, jaw } = useMemo(() => assessImplant(state, implant), [implant, state]);
  const seen = Boolean(implant.boneChecked);
  const meaning = jaw === 'upper' ? copy.sinusChecked : copy.boneChecked;
  return (
    <div className="ws-bar-row">
      <ToothField object={implant} state={state} fixed={fixed} update={update} />
      <Line />
      <Stepper label={copy.diameter} glyph="diameter" sizes={DIAMETERS} value={implant.diameter} digits={Number.isInteger(Math.round(implant.diameter * 1000) / 100) ? 1 : 2} disabled={fixed} onChange={(diameter) => update({ diameter })} />
      <Stepper label={copy.length} glyph="length" sizes={LENGTHS} value={implant.length} digits={Number.isInteger(implant.length) ? 0 : 1} disabled={fixed} onChange={(length) => update({ length })} />
      <Line />
      <ImplantChecks checks={checks} state={state} dispatch={dispatch} run={run} fixed={fixed} />
      <Line />
      <ImplantTop implant={implant} fixed={fixed} update={update} />
      {acts}
      <span className="ws-tool"><button type="button" className="ws-btn is-icon is-quiet" aria-pressed={seen} data-tip={seen ? copy.uncheck : jaw === 'upper' ? copy.sinusTip : copy.boneTip} aria-label={`${seen ? copy.wasSeen : copy.seen}. ${meaning}`} disabled={fixed} onClick={() => update({ boneChecked: !seen })}><Glyph of={seen ? 'pass' : 'open'} size={18} /></button></span>
    </div>
  );
}

const ANGLES = [0, 15, 30];
/** Crown, abutment and what else can stand on the implant. The crown follows the tooth number. */
function ImplantTop({ implant, fixed, update }) {
  const [anchor, setAnchor] = useState(null);
  const on = partsOn(implant);
  const angle = on.includes('abutment') ? abutmentAngle(implant) : null;
  const items = PART_IDS.flatMap((id) => (id === 'abutment'
    ? ANGLES.map((degrees) => ({ id: `abutment-${degrees}`, name: copy.abutment(degrees), checked: angle === degrees, onPress: () => update(switchPart(implant, 'abutment', { on: angle !== degrees, angle: degrees })) }))
    : [{ id, name: copy.parts[id], checked: on.includes(id), onPress: () => update(switchPart(implant, id)) }]));
  const label = [copy.top, on.map((id) => (id === 'abutment' ? copy.abutment(angle) : copy.parts[id])).join(', ')].filter(Boolean).join(': ');
  return (
    <>
      <span className="ws-tool"><button type="button" className="ws-btn is-sign is-quiet" aria-haspopup="menu" aria-expanded={Boolean(anchor)} aria-label={label} aria-description={copy.topHint} data-tip={copy.topTip} disabled={fixed} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}><Glyph of="crown" size={18} /><Opens /></button></span>
      {anchor && <Menu label={copy.top} anchor={anchor} onClose={() => setAnchor(null)} items={items} />}
    </>
  );
}

function Stepper({ label, glyph, sizes, value, digits, disabled, onChange }) {
  const smaller = sizes.filter((size) => size < value - 0.01).at(-1);
  const larger = sizes.find((size) => size > value + 0.01);
  return (
    <Named name={`${label}, mm`}>
      <span className="ws-stepper">
        <button type="button" className="ws-btn" aria-label={`${label}: ${copy.smaller}`} disabled={disabled || smaller === undefined} onClick={() => onChange(smaller)}>−</button>
        <output><Glyph of={glyph} size={14} />{formatNumber(value, digits)}</output>
        <button type="button" className="ws-btn" aria-label={`${label}: ${copy.larger}`} disabled={disabled || larger === undefined} onClick={() => onChange(larger)}>+</button>
      </span>
    </Named>
  );
}

/** Distances that were worked out, beside the sign of what is near. Only a person can judge the bone. */
const CHECK_SIGNS = { nerve: 'nerve', implant: 'implant' };
function ImplantChecks({ checks, state, dispatch, run, fixed }) {
  const { limits, volume } = state;
  const limitOf = { nerve: limits.nerveMm, implant: limits.implantMm };
  const trace = () => { if (!volume.flat && state.layout !== 'arch') dispatch({ type: 'layout', layout: 'arch' }); run('nerve'); };
  return (
    <span className="ws-checks">
      {checks.filter(({ id }) => id !== 'bone').map(({ id, verdict, value, reason, side }) => (
        <Named key={id} className={`is-${verdict}`}
          tip={reason && t.reasons[reason]
            ? t.reasons[reason](t.sides[side])
            : [copy.checks[id], t.verdicts[verdict], limitOf[id] && t.limit(limitOf[id])].filter(Boolean).join(' · ')}
          name={[`${copy.checks[id]}: ${[t.verdicts[verdict].toLowerCase(), limitOf[id] && t.limit(limitOf[id])].filter(Boolean).join(', ')}`, reason && t.reasons[reason]?.(t.sides[side]), volume.flat && copy.projection].filter(Boolean).join('. ')}>
          {id === 'nerve' && verdict === 'open' && !fixed && ['nerveMissing', 'nerveShort'].includes(reason)
            ? <button type="button" className="ws-btn" onClick={trace}>{t.settle.traceNerve}</button>
            : <b>{CHECK_SIGNS[id] && <Glyph of={CHECK_SIGNS[id]} size={18} />}{verdict !== 'pass' && <Glyph of={verdict === 'fail' ? 'warn' : verdict} size={16} />}{!CHECK_SIGNS[id] ? copy.checks[id] : value !== null && verdict !== 'open' ? formatMm(value, isAbout(volume)) : t.verdicts[verdict]}</b>}
        </Named>
      ))}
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
      <strong className="ws-bar-name" data-tip={copy.nerveOpen(current + 1, points.length)}><Glyph of="nerve" size={18} />{current + 1}/{points.length}</strong>
      <button type="button" className="ws-btn is-plate" data-tip={copy.nerveHint} onClick={confirm}>{copy.nerveRight}</button>
    </>
  );
}

/** Two points are drawn; only the person knows how far apart they really are. */
function AskLength({ line, volume, dispatch, saveScale }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus({ preventScroll: true }); }, []);
  const submit = async (event) => {
    event.preventDefault();
    const next = scaleOf(volume, line, Number(text.replace(',', '.')), copy.reference(text));
    if (next.problem) { setProblem(next.problem); return; }
    setSaving(true);
    const done = await saveScale(next);
    if (!done) { setSaving(false); setProblem('server'); }
  };
  return (
    <form className="ws-ask" onSubmit={submit}>
      <div className="ws-bar-row">
        <label className="ws-bar-name" htmlFor="ws-true-length"><Glyph of="calibrate" size={18} />{copy.askLength}</label>
        <input ref={inputRef} id="ws-true-length" type="text" inputMode="decimal" className="ws-line-input" value={text} aria-describedby={problem ? 'ws-length-problem' : undefined} aria-invalid={Boolean(problem)} onChange={(event) => { setText(event.target.value); setProblem(null); }} />
        <span>mm</span>
        <button type="submit" className="ws-btn is-icon is-plate" aria-label={copy.useScale} data-tip={copy.useScale} disabled={saving}><Glyph of="pass" size={16} /></button>
        <button type="button" className="ws-btn is-icon" aria-label={copy.cancel} data-tip={copy.cancel} onClick={() => dispatch({ type: 'cancelCalibration' })}><Glyph of="close" size={14} /></button>
      </div>
      {problem && <p id="ws-length-problem" className="ws-bar-row ws-problem" role="alert"><Glyph of="warn" size={16} />{copy.scaleProblem[problem]}</p>}
    </form>
  );
}
