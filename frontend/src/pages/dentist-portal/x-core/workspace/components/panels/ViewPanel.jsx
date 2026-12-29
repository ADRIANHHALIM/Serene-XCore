import React from 'react';
import Glyph from '../Glyph';
import WindowControl from '../WindowControl';
import { archPosition } from '../../state/workspaceState.mjs';
import { formatNumber, t } from '../../strings.id.mjs';

const SLAB_MAX_MM = 30;
const copy = t.view;

/**
 * Fine adjustment of how the pictures are shown; ready-made choices are in the top bar, in
 * one place only. Nothing here changes what is measured.
 */
export default function ViewPanel({ state, dispatch, lut, run }) {
  const { layout, volume } = state;
  return (
    <>
      <Window state={state} dispatch={dispatch} lut={lut} />
      {volume.flat && <Direction run={run} />}
      {layout === 'arch' && <ArchSettings state={state} dispatch={dispatch} />}
      {['mpr', 'implant', 'tmj'].includes(layout) && <Slab slab={state.slab} dispatch={dispatch} />}
      <label className="ws-glass-switch">
        <span>{copy.glass}</span>
        <input type="checkbox" role="switch" checked={state.glass}
          onChange={(event) => dispatch({ type: 'glass', value: event.target.checked })} />
      </label>
    </>
  );
}

const Choices = ({ label, options, chosen, onChoose }) => (
  <div className="ws-choices" role="radiogroup" aria-label={label}>
    {options.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={chosen === id} className="ws-btn" onClick={() => onChoose(id)}>{name}</button>)}
  </div>
);

function Window({ state, dispatch, lut }) {
  const { window: win, volume } = state;
  const step = Math.max(1, Math.round((volume.valueRange[1] - volume.valueRange[0]) / 200));
  const field = (key, label, min) => (
    <label className="ws-number">
      {label}
      <input type="number" step={step} min={min} value={Math.round(win[key])} onChange={(event) => { const value = event.target.valueAsNumber; if (Number.isFinite(value) && (min === undefined || value >= min)) dispatch({ type: 'window', patch: { [key]: value } }); }} />
    </label>
  );
  return (
    <section className="ws-group">
      <WindowControl volume={volume} window={win} lut={lut} dispatch={dispatch} />
      <div className="ws-numbers">{field('width', copy.width, 1)}{field('center', copy.center)}</div>
    </section>
  );
}

const Direction = ({ run }) => (
  <section className="ws-group">
    <h3>{copy.direction}</h3>
    <div className="ws-choices">
      {['rotateLeft', 'rotateRight', 'mirror'].map((id) => <button key={id} type="button" className="ws-btn is-icon" aria-label={t.commands[id][0]} title={t.commands[id].filter(Boolean).join('. ')} onClick={() => run(id)}><Glyph of={id} size={18} /></button>)}
    </div>
  </section>
);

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
      {row(copy.pano, pano.thicknessMm, 1, 30, 1, (thicknessMm) => dispatch({ type: 'pano', patch: { thicknessMm } }))}
      {row(copy.sectionGap, sections.gapMm, 0.5, 5, 0.5, (gapMm) => dispatch({ type: 'sections', patch: { gapMm } }))}
      {row(copy.sectionThickness, sections.thicknessMm, 0.5, 5, 0.5, (thicknessMm) => dispatch({ type: 'sections', patch: { thicknessMm } }))}
    </section>
  );
}

function Slab({ slab: { thicknessMm, mode }, dispatch }) {
  const text = thicknessMm > 0 ? `${formatNumber(thicknessMm, 1)} mm` : copy.slabSingle;
  return (
    <section className="ws-group">
      <h3>{copy.slab}<span>{text}</span></h3>
      <input type="range" className="ws-scale-input" aria-label={copy.slab} aria-valuetext={text} min={0} max={SLAB_MAX_MM} step={0.5} value={thicknessMm} onChange={(event) => dispatch({ type: 'slab', patch: { thicknessMm: Number(event.target.value) } })} />
      {thicknessMm > 0 && <Choices label={copy.slab} options={[['mean', copy.slabMean], ['max', copy.slabMax]]} chosen={mode} onChoose={(id) => dispatch({ type: 'slab', patch: { mode: id } })} />}
    </section>
  );
}
