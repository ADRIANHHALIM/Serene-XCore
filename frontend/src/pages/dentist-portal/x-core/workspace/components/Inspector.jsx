import React, { useEffect, useMemo, useRef } from 'react';
import Glyph from './Glyph';
import WindowControl from './WindowControl';
import { isTextual, measure } from '../state/measurements.mjs';
import { assessImplant, DIAMETERS, LENGTHS } from '../state/plan.mjs';
import { openMatters } from '../state/guidance.mjs';
import { archPosition, crosshairWorld } from '../state/workspaceState.mjs';
import { formatMeasurement, formatNumber, t } from '../strings.id.mjs';

const SLAB_MAX_MM = 30;
const copy = t.inspector;
const ORDER = ['implant', 'nerve', 'arch', 'distance', 'angle', 'probe', 'arrow', 'text', 'keyview'];

/** What people call an object: their own words first, then what it is and where. */
export function nameOf(object, objects) {
  if (object.kind === 'implant') return object.tooth ? `${t.kinds.implant} ${object.tooth}` : `${t.kinds.implant} ${1 + objects.filter((o) => o.kind === 'implant').indexOf(object)}`;
  if (object.kind === 'nerve') return `${t.kinds.nerve} ${t.sides[object.side]}`;
  if (object.kind === 'arch') return t.kinds.arch;
  return object.label || `${t.kinds[object.kind]} ${1 + objects.filter((o) => o.kind === object.kind).indexOf(object)}`;
}

export function valueOf(object, volume) {
  if (object.kind === 'implant') return t.implantSize(object.diameter, object.length);
  if (object.kind === 'nerve') return copy.nervePoints(object.points.length);
  if (object.kind === 'arch' || object.kind === 'keyview' || isTextual(object.kind)) return '';
  return formatMeasurement(measure(object, volume));
}

/** One column: what still needs a look, what the case holds, how the image is shown. */
export default function Inspector({ state, dispatch, lut, readOnly, canPlan, run }) {
  const { layout } = state;
  return (
    <aside className="ws-inspector" aria-label={copy.label}>
      <Matters state={state} dispatch={dispatch} readOnly={readOnly} run={run} />
      <Contents state={state} dispatch={dispatch} readOnly={readOnly} canPlan={canPlan} run={run} />
      <Window state={state} dispatch={dispatch} lut={lut} />
      {layout === 'arch' && <ArchSettings state={state} dispatch={dispatch} />}
      {(layout === 'mpr' || layout === 'implant') && <Slab slab={state.slab} dispatch={dispatch} />}
      <Scan volume={state.volume} />
    </aside>
  );
}

/** Settles an open matter: every entry leads straight to the place where it can be done. */
export function settle(matter, action, { dispatch, run }) {
  if (action === 'acceptArch') dispatch({ type: 'acceptArch' });
  else if (action === 'editArch') run('arch');
  else if (action === 'traceNerve') { dispatch({ type: 'focus', id: matter.implant.id }); dispatch({ type: 'layout', layout: 'arch' }); run('nerve'); }
  else dispatch({ type: 'focus', id: matter.about });
}

export const matterText = (matter, objects) => t.matters[matter.text]({ ...matter, name: matter.implant ? nameOf(matter.implant, objects) : '' });

function Matters({ state, dispatch, readOnly, run }) {
  const matters = useMemo(() => openMatters(state), [state]);
  if (!matters.length || readOnly) return null;
  return (
    <section className="ws-group ws-matters">
      <h2>{copy.matters}<span>{matters.length}</span></h2>
      <ul>
        {matters.map((matter) => (
          <li key={matter.id} className={matter.tone === 'fail' ? 'is-fail' : ''}>
            <Glyph of={matter.tone === 'fail' ? 'warn' : 'open'} size={16} />
            <p>
              {matterText(matter, state.objects)}{' '}
              {[...matter.actions, ...(matter.id === 'arch' ? ['editArch'] : [])].map((action) => (
                <button key={action} type="button" className="ws-link" onClick={() => settle(matter, action, { dispatch, run })}>{t.settle[action]}</button>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Contents({ state, dispatch, readOnly, canPlan, run }) {
  const { objects, hiddenIds, selectedId, volume } = state;
  const listed = useMemo(() => [...objects].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)), [objects]);
  return (
    <section className="ws-group">
      <h2>{copy.contents}{objects.length > 0 && <span>{objects.length}</span>}</h2>
      {objects.length === 0 && (
        <p className="ws-note">
          {copy.empty}
          {!readOnly && [['distance', t.commands.distance[0]], ['implant', t.commands.implant[0]]].filter(([id]) => id !== 'implant' || canPlan).map(([id, label]) => (
            <React.Fragment key={id}> <button type="button" className="ws-link" onClick={() => run(id)}>{label}</button></React.Fragment>
          ))}
        </p>
      )}
      <ul className="ws-list">
        {listed.map((object) => {
          const hidden = hiddenIds.includes(object.id);
          const selected = object.id === selectedId;
          const name = nameOf(object, objects);
          return (
            <li key={object.id} className={`${selected ? 'is-selected' : ''}${hidden ? ' is-hidden' : ''}`}>
              <div className="ws-row">
                <button type="button" className="ws-row-main" title={copy.goTo} aria-expanded={selected} onClick={() => dispatch({ type: 'focus', id: object.id })}>
                  <Glyph of={object.kind} size={16} /><span>{name}</span><output>{valueOf(object, volume)}</output>
                </button>
                {object.locked && <Glyph of="lock" size={14} />}
                {object.kind !== 'keyview' && object.kind !== 'arch' && (
                  <button type="button" className="ws-btn is-icon is-quiet" aria-pressed={hidden} aria-label={`${hidden ? copy.show : copy.hide}: ${name}`} title={hidden ? copy.show : copy.hide} onClick={() => dispatch({ type: 'toggleHidden', id: object.id })}>
                    <Glyph of={hidden ? 'eyeOff' : 'eye'} size={16} />
                  </button>
                )}
              </div>
              {selected && <Detail object={object} state={state} dispatch={dispatch} readOnly={readOnly || (['implant', 'nerve'].includes(object.kind) && !canPlan)} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Detail({ object, state, dispatch, readOnly }) {
  const { id, locked, kind } = object;
  const fixed = readOnly || locked;
  const inputRef = useRef(null);
  // A note without words is not finished: the caret waits where the words go.
  useEffect(() => { if (isTextual(kind) && !object.label && !fixed) inputRef.current?.focus(); }, [fixed, id, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const update = (patch) => dispatch({ type: 'update', id, patch });
  const plane = t.planes[object.planeId];
  return (
    <div className="ws-detail">
      {plane && ['distance', 'angle', 'probe'].includes(kind) && <p className="ws-note">{copy.onPlane(plane)}</p>}
      {kind === 'implant' && <ImplantDetail implant={object} state={state} dispatch={dispatch} fixed={fixed} update={update} />}
      {kind === 'nerve' && <NerveDetail nerve={object} state={state} dispatch={dispatch} fixed={fixed} />}
      {kind !== 'arch' && (
        <input ref={inputRef} type="text" className="ws-line-input" aria-label={copy.note} value={object.label} placeholder={copy.notePlaceholder[kind] || copy.notePlaceholder.default} disabled={fixed} maxLength={160} onChange={(event) => update({ label: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
      )}
      {!readOnly && (
        <div className="ws-choices">
          {kind === 'implant' && state.layout !== 'implant' && <button type="button" className="ws-btn" onClick={() => dispatch({ type: 'layout', layout: 'implant' })}>{copy.align}</button>}
          <button type="button" className="ws-btn" aria-pressed={locked} title={copy.lockHint} onClick={() => update({ locked: !locked })}>{locked ? copy.unlock : copy.lock}</button>
          <button type="button" className="ws-btn" disabled={locked} onClick={() => dispatch({ type: 'delete', id })}>{copy.remove}</button>
        </div>
      )}
    </div>
  );
}

function ImplantDetail({ implant, state, fixed, update }) {
  const { checks, jaw } = useMemo(() => assessImplant(state, implant), [implant, state]);
  return (
    <>
      <div className="ws-sizes">
        <label className="ws-number">{copy.tooth}<input type="text" inputMode="numeric" maxLength={2} value={implant.tooth} disabled={fixed} onChange={(event) => update({ tooth: event.target.value.replace(/[^1-8]/g, '') })} /></label>
        <Stepper label={copy.diameter} sizes={DIAMETERS} value={implant.diameter} digits={Number.isInteger(Math.round(implant.diameter * 1000) / 100) ? 1 : 2} disabled={fixed} onChange={(diameter) => update({ diameter })} />
        <Stepper label={copy.length} sizes={LENGTHS} value={implant.length} digits={Number.isInteger(implant.length) ? 0 : 1} disabled={fixed} onChange={(length) => update({ length })} />
      </div>
      <dl className="ws-checks">
        {checks.filter(({ id }) => id !== 'bone').map(({ id, verdict, value }) => (
          <div key={id} className={`is-${verdict}`}>
            <dt><Glyph of={verdict === 'fail' ? 'warn' : verdict} size={16} />{t.checks[id]}</dt>
            <dd>{value !== null && verdict !== 'open' ? `${formatNumber(value, 1)} mm` : t.verdicts[verdict]}<small>{id === 'edge' ? '' : t.limit(id === 'nerve' ? state.limits.nerveMm : state.limits.implantMm)}</small></dd>
          </div>
        ))}
      </dl>
      <label className="ws-check"><input type="checkbox" checked={Boolean(implant.boneChecked)} disabled={fixed} onChange={(event) => update({ boneChecked: event.target.checked })} />{jaw === 'upper' ? copy.sinusChecked : copy.boneChecked}</label>
    </>
  );
}

function Stepper({ label, sizes, value, digits, disabled, onChange }) {
  const smaller = sizes.filter((size) => size < value - 0.01).at(-1);
  const larger = sizes.find((size) => size > value + 0.01);
  return (
    <div className="ws-stepper" role="group" aria-label={label}>
      <span>{label}</span>
      <button type="button" className="ws-btn" aria-label={`${label}: ${copy.smaller}`} disabled={disabled || smaller === undefined} onClick={() => onChange(smaller)}>−</button>
      <output>{formatNumber(value, digits)}</output>
      <button type="button" className="ws-btn" aria-label={`${label}: ${copy.larger}`} disabled={disabled || larger === undefined} onClick={() => onChange(larger)}>+</button>
    </div>
  );
}

/** The unchecked point in front of the person, or else the next one. */
function NerveDetail({ nerve, state, dispatch, fixed }) {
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
  return <p className="ws-note">{copy.nerveOpen(current + 1, points.length)} <button type="button" className="ws-link" onClick={confirm}>{copy.nerveRight}</button></p>;
}

function ArchSettings({ state, dispatch }) {
  const { pano, sections } = state;
  if (!archPosition(state)) return null;
  const row = (label, value, min, max, step, onChange) => (
    <label className="ws-slider-row">
      <span>{label}</span><output>{formatNumber(value, step % 1 ? 1 : 0)} mm</output>
      <input type="range" className="ws-scale-input" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
  return (
    <section className="ws-group">
      <h2>{t.commands.layoutArch[0]}</h2>
      {row(copy.pano, pano.thicknessMm, 1, 30, 1, (thicknessMm) => dispatch({ type: 'pano', patch: { thicknessMm } }))}
      {row(copy.sectionGap, sections.gapMm, 0.5, 5, 0.5, (gapMm) => dispatch({ type: 'sections', patch: { gapMm } }))}
      {row(copy.sectionThickness, sections.thicknessMm, 0.5, 5, 0.5, (thicknessMm) => dispatch({ type: 'sections', patch: { thicknessMm } }))}
    </section>
  );
}

function Window({ state, dispatch, lut }) {
  const { window: win, presets, volume } = state;
  const step = Math.max(1, Math.round((volume.valueRange[1] - volume.valueRange[0]) / 200));
  const field = (key, label, min) => (
    <label className="ws-number">
      {label}
      <input type="number" step={step} min={min} value={Math.round(win[key])} onChange={(event) => { const value = event.target.valueAsNumber; if (Number.isFinite(value) && (min === undefined || value >= min)) dispatch({ type: 'window', patch: { [key]: value } }); }} />
    </label>
  );
  return (
    <section className="ws-group">
      <h2>{copy.window}</h2>
      <WindowControl volume={volume} window={win} lut={lut} dispatch={dispatch} />
      <div className="ws-numbers">{field('width', copy.width, 1)}{field('center', copy.center)}</div>
      <div className="ws-choices" role="radiogroup" aria-label={copy.window}>
        {Object.keys(presets).map((preset) => (
          <button key={preset} type="button" role="radio" aria-checked={win.preset === preset} className="ws-btn" onClick={() => dispatch({ type: 'windowPreset', preset })}>{t.presets[preset]}</button>
        ))}
        <button type="button" className="ws-btn" aria-pressed={win.invert} onClick={() => dispatch({ type: 'invert' })}><Glyph of="invert" size={14} />{copy.invert}</button>
      </div>
    </section>
  );
}

function Slab({ slab: { thicknessMm, mode }, dispatch }) {
  return (
    <section className="ws-group">
      <h2>{copy.slab}<span>{thicknessMm > 0 ? `${formatNumber(thicknessMm, 1)} mm` : copy.slabSingle}</span></h2>
      <input type="range" className="ws-scale-input" aria-label={copy.slab} aria-valuetext={thicknessMm > 0 ? `${formatNumber(thicknessMm, 1)} mm` : copy.slabSingle} min={0} max={SLAB_MAX_MM} step={0.5} value={thicknessMm} onChange={(event) => dispatch({ type: 'slab', patch: { thicknessMm: Number(event.target.value) } })} />
      <div className="ws-scale-numbers" aria-hidden="true">{[0, 10, 20, 30].map((mm) => <span key={mm}>{mm}</span>)}</div>
      {thicknessMm > 0 && (
        <div className="ws-choices" role="radiogroup" aria-label={copy.slab}>
          {[['mean', copy.slabMean], ['max', copy.slabMax]].map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={mode === id} className="ws-btn" onClick={() => dispatch({ type: 'slab', patch: { mode: id } })}>{label}</button>
          ))}
        </div>
      )}
    </section>
  );
}

function Scan({ volume }) {
  const trueHu = Boolean(volume.scalarStats?.is_true_hu);
  const cubic = new Set(volume.spacing.map((value) => value.toFixed(3))).size === 1;
  const voxel = (cubic ? volume.spacing.slice(0, 1) : volume.spacing).map((value) => formatNumber(value, 2)).join(' × ');
  const size = volume.dimensions.map((count, axis) => formatNumber(count * volume.spacing[axis], 0)).join(' × ');
  return (
    <section className="ws-group">
      <h2>{copy.scan}</h2>
      <dl className="ws-facts">
        <div><dt>{copy.voxel}</dt><dd>{voxel} mm</dd></div>
        <div><dt>{copy.coverage}</dt><dd>{size} mm</dd></div>
        <div><dt>{copy.orientation}</dt><dd>{volume.orientationKnown ? copy.orientationKnown : copy.orientationUnknown}</dd></div>
        <div><dt>{copy.greyScale}</dt><dd>{trueHu ? copy.trueHu : copy.relative}</dd></div>
      </dl>
      {!trueHu && <p className="ws-note">{copy.relativeNote}</p>}
    </section>
  );
}
