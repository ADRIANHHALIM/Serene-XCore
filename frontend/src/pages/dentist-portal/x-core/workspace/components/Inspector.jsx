import React from 'react';
import Glyph from './Glyph';
import WindowControl from './WindowControl';
import { measure } from '../state/measurements.mjs';
import { worldToIndex } from '../volume/sourceVolume.mjs';
import { formatMeasurement, formatNumber, t } from '../strings.id.mjs';

const SLAB_MAX_MM = 30;
const copy = t.inspector;
const displayName = (object, index) => object.label || `${t.kinds[object.kind]} ${index + 1}`;

/** One column, no tabs: what was measured, how the image is shown, what was scanned. */
export default function Inspector({ state, dispatch, lut, readOnly, startMeasuring }) {
  return (
    <aside className="ws-inspector" aria-label={copy.label}>
      <Objects state={state} dispatch={dispatch} readOnly={readOnly} startMeasuring={startMeasuring} />
      <Window state={state} dispatch={dispatch} lut={lut} />
      <Slab slab={state.slab} dispatch={dispatch} />
      <Scan volume={state.volume} />
    </aside>
  );
}

function Objects({ state, dispatch, readOnly, startMeasuring }) {
  const { objects, hiddenIds, selectedId, volume } = state;
  return (
    <section className="ws-group">
      <h2>{copy.objects}{objects.length > 0 && <span>{objects.length}</span>}</h2>
      {objects.length === 0 && (
        <p className="ws-note">
          {copy.empty}
          {!readOnly && <> <button type="button" className="ws-link" onClick={startMeasuring}>{copy.emptyAction}</button></>}
        </p>
      )}
      <ul className="ws-list">
        {objects.map((object, index) => {
          const hidden = hiddenIds.includes(object.id);
          const selected = object.id === selectedId;
          const name = displayName(object, index);
          return (
            <li key={object.id} className={`${selected ? 'is-selected' : ''}${hidden ? ' is-hidden' : ''}`}>
              <div className="ws-row">
                <button type="button" className="ws-row-main" title={copy.goTo} aria-expanded={selected} onClick={() => dispatch({ type: 'focus', id: object.id, index: worldToIndex(volume, object.points[0]) })}>
                  <Glyph of={object.kind} size={16} /><span>{name}</span><output>{formatMeasurement(measure(object, volume))}</output>
                </button>
                {object.locked && <Glyph of="lock" size={14} />}
                <button type="button" className="ws-btn is-icon is-quiet" aria-pressed={hidden} aria-label={`${hidden ? copy.show : copy.hide}: ${name}`} title={hidden ? copy.show : copy.hide} onClick={() => dispatch({ type: 'toggleHidden', id: object.id })}>
                  <Glyph of={hidden ? 'eyeOff' : 'eye'} size={16} />
                </button>
              </div>
              {selected && <ObjectDetail object={object} dispatch={dispatch} readOnly={readOnly} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ObjectDetail({ object, dispatch, readOnly }) {
  const { id, locked } = object;
  return (
    <div className="ws-detail">
      <p className="ws-note">{copy.onPlane(t.planes[object.planeId])}</p>
      <input type="text" className="ws-line-input" aria-label={copy.note} value={object.label} placeholder={copy.notePlaceholder} disabled={readOnly || locked} maxLength={120} onChange={(event) => dispatch({ type: 'update', id, patch: { label: event.target.value } })} />
      {!readOnly && (
        <div className="ws-choices">
          <button type="button" className="ws-btn" aria-pressed={locked} title={copy.lockHint} onClick={() => dispatch({ type: 'update', id, patch: { locked: !locked } })}>{locked ? copy.unlock : copy.lock}</button>
          <button type="button" className="ws-btn" disabled={locked} onClick={() => dispatch({ type: 'delete', id })}>{copy.remove}</button>
        </div>
      )}
    </div>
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
