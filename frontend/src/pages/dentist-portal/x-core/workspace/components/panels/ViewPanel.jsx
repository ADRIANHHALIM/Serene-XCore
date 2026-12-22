import React from 'react';
import Glyph from '../Glyph';
import WindowControl from '../WindowControl';
import { archPosition } from '../../state/workspaceState.mjs';
import { FILTERS } from '../../volume/radiograph.mjs';
import { formatNumber, t } from '../../strings.id.mjs';

const SLAB_MAX_MM = 30;
const copy = t.view;

/** How the pictures are shown. Nothing here changes what is measured. */
export default function ViewPanel({ state, dispatch, lut, run }) {
  const { layout, volume } = state;
  return (
    <>
      <Window state={state} dispatch={dispatch} lut={lut} />
      {volume.flat && <PictureSettings state={state} dispatch={dispatch} run={run} />}
      {layout === 'arch' && <ArchSettings state={state} dispatch={dispatch} />}
      {(layout === 'mpr' || layout === 'implant') && <Slab slab={state.slab} dispatch={dispatch} />}
    </>
  );
}

const Choices = ({ label, options, chosen, onChoose, children = null }) => (
  <div className="ws-choices" role="radiogroup" aria-label={label}>
    {options.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={chosen === id} className="ws-btn" onClick={() => onChoose(id)}>{name}</button>)}
    {children}
  </div>
);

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
      <WindowControl volume={volume} window={win} lut={lut} dispatch={dispatch} />
      <div className="ws-numbers">{field('width', copy.width, 1)}{field('center', copy.center)}</div>
      <Choices label={copy.window} options={Object.keys(presets).map((id) => [id, t.presets[id]])} chosen={win.preset} onChoose={(preset) => dispatch({ type: 'windowPreset', preset })}>
        <button type="button" className="ws-btn" aria-pressed={win.invert} onClick={() => dispatch({ type: 'invert' })}><Glyph of="invert" size={14} />{copy.invert}</button>
      </Choices>
    </section>
  );
}

function PictureSettings({ state: { filter }, dispatch, run }) {
  return (
    <>
      <section className="ws-group">
        <h3 title={copy.filterHint}>{copy.filter}</h3>
        <Choices label={copy.filter} options={FILTERS.map((id) => [id, copy.filters[id]])} chosen={filter} onChoose={(id) => dispatch({ type: 'filter', filter: id })} />
      </section>
      <section className="ws-group">
        <h3>{copy.direction}</h3>
        <div className="ws-choices">
          {['rotateLeft', 'rotateRight', 'mirror'].map((id) => <button key={id} type="button" className="ws-btn is-icon" aria-label={t.commands[id][0]} title={t.commands[id].filter(Boolean).join('. ')} onClick={() => run(id)}><Glyph of={id} size={18} /></button>)}
        </div>
      </section>
    </>
  );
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
