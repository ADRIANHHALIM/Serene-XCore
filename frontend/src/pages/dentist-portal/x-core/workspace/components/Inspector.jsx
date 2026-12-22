import React from 'react';
import AppIcon from '../../../../../components/AppIcon';
import { measure } from '../state/measurements.mjs';
import { worldToIndex } from '../volume/sourceVolume.mjs';
import { getCommand } from '../toolRegistry.mjs';
import { formatMeasurement, formatNumber, t } from '../strings.id.mjs';

const SLAB_MAX_MM = 30;
const copy = t.inspector;
const kindIcon = (kind) => getCommand(kind).icon;
const displayName = (object, index) => object.label || `${t.kinds[object.kind]} ${index + 1}`;

export default function Inspector({ state, dispatch, readOnly, startMeasuring }) {
  const tab = state.inspectorTab;
  if (state.task === 'plan' || state.task === 'report') {
    return (
      <aside className="ws-inspector" aria-label="Panel detail">
        <div className="ws-empty"><h3>{t.tasks[state.task]}</h3><p className="ws-note">{t.taskSoon}</p></div>
      </aside>
    );
  }
  return (
    <aside className="ws-inspector" aria-label="Panel detail">
      <div className="ws-tabs" role="tablist">
        {['properties', 'objects'].map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className="ws-btn" onClick={() => dispatch({ type: 'inspector', open: true, tab: id })}>
            {copy[id]}{id === 'objects' && state.objects.length > 0 && ` (${state.objects.length})`}
          </button>
        ))}
      </div>
      <div className="ws-inspector-body" role="tabpanel">
        {tab === 'objects'
          ? <ObjectList state={state} dispatch={dispatch} readOnly={readOnly} startMeasuring={startMeasuring} />
          : <Properties state={state} dispatch={dispatch} readOnly={readOnly} />}
      </div>
    </aside>
  );
}

function Properties({ state, dispatch, readOnly }) {
  const index = state.objects.findIndex((object) => object.id === state.selectedId);
  return (
    <>
      {index >= 0 && <ObjectProperties object={state.objects[index]} index={index} state={state} dispatch={dispatch} readOnly={readOnly} />}
      <WindowBlock state={state} dispatch={dispatch} />
      <SlabBlock state={state} dispatch={dispatch} />
      <ScanBlock volume={state.volume} />
    </>
  );
}

function ObjectProperties({ object, index, state, dispatch, readOnly }) {
  const { id, locked } = object;
  return (
    <section className="ws-block">
      <h2>{displayName(object, index)}</h2>
      <p className="ws-result">{formatMeasurement(measure(object, state.volume))}</p>
      <dl className="ws-facts">
        <dt>{copy.planeOf}</dt><dd>{t.planes[object.planeId]}</dd>
        <dt>{copy.method}</dt><dd>{copy.methodSource}</dd>
      </dl>
      <label className="ws-field">
        {copy.note}
        <input type="text" value={object.label} placeholder={copy.notePlaceholder} disabled={readOnly || locked} maxLength={120} onChange={(event) => dispatch({ type: 'update', id, patch: { label: event.target.value } })} />
      </label>
      {!readOnly && (
        <div className="ws-segments">
          <button type="button" className="ws-btn" aria-pressed={locked} title={copy.lockHint} onClick={() => dispatch({ type: 'update', id, patch: { locked: !locked } })}>
            <AppIcon name={locked ? 'Lock' : 'LockOpen'} size={14} />{locked ? copy.unlock : copy.lock}
          </button>
          <button type="button" className="ws-btn is-danger" disabled={locked} onClick={() => dispatch({ type: 'delete', id })}><AppIcon name="Trash2" size={14} />{copy.remove}</button>
        </div>
      )}
    </section>
  );
}

function WindowBlock({ state, dispatch }) {
  const { window: win, presets, volume } = state;
  const range = volume.valueRange[1] - volume.valueRange[0];
  const field = (key, label, min) => (
    <label className="ws-field">
      {label}
      <input type="number" step={Math.max(1, Math.round(range / 200))} min={min} value={Math.round(win[key])} onChange={(event) => { const value = event.target.valueAsNumber; if (Number.isFinite(value) && (min === undefined || value >= min)) dispatch({ type: 'window', patch: { [key]: value } }); }} />
    </label>
  );
  return (
    <section className="ws-block">
      <h2>{copy.windowTitle}</h2>
      <div className="ws-segments" role="radiogroup" aria-label={copy.windowTitle}>
        {Object.keys(presets).map((preset) => (
          <button key={preset} type="button" role="radio" aria-checked={win.preset === preset} className="ws-btn" onClick={() => dispatch({ type: 'windowPreset', preset })}>{t.presets[preset]}</button>
        ))}
      </div>
      <div className="ws-pair">{field('width', copy.width, 1)}{field('center', copy.center)}</div>
      <label className="ws-check"><input type="checkbox" checked={win.invert} onChange={() => dispatch({ type: 'invert' })} />{copy.invert}</label>
    </section>
  );
}

function SlabBlock({ state, dispatch }) {
  const { thicknessMm, mode } = state.slab;
  return (
    <section className="ws-block">
      <h2>{copy.slabTitle}</h2>
      <label className="ws-field">
        {thicknessMm > 0 ? `${formatNumber(thicknessMm, 1)} mm` : copy.slabSingle}
        <input type="range" min={0} max={SLAB_MAX_MM} step={0.5} value={thicknessMm} onChange={(event) => dispatch({ type: 'slab', patch: { thicknessMm: Number(event.target.value) } })} />
      </label>
      <div className="ws-segments" role="radiogroup" aria-label={copy.slabTitle}>
        {[['mean', copy.slabMean], ['max', copy.slabMax]].map(([id, label]) => (
          <button key={id} type="button" role="radio" aria-checked={mode === id} disabled={thicknessMm === 0} className="ws-btn" onClick={() => dispatch({ type: 'slab', patch: { mode: id } })}>{label}</button>
        ))}
      </div>
    </section>
  );
}

function ScanBlock({ volume }) {
  const trueHu = Boolean(volume.scalarStats?.is_true_hu);
  return (
    <section className="ws-block">
      <h2>{copy.scan}</h2>
      <dl className="ws-facts">
        <dt>{copy.voxel}</dt><dd>{volume.spacing.map((value) => formatNumber(value, 2)).join(' × ')} mm</dd>
        <dt>{copy.matrix}</dt><dd>{volume.dimensions.join(' × ')}</dd>
        <dt>{copy.orientation}</dt><dd>{volume.orientationKnown ? copy.orientationKnown : 'Tidak diketahui'}</dd>
        <dt>{copy.greyScale}</dt><dd>{trueHu ? copy.trueHu : copy.relative}</dd>
      </dl>
      {!trueHu && <p className="ws-note">{copy.relativeNote}</p>}
    </section>
  );
}

function ObjectList({ state, dispatch, readOnly, startMeasuring }) {
  if (state.objects.length === 0) {
    return (
      <div className="ws-empty">
        <h3>{copy.emptyTitle}</h3>
        <p className="ws-note">{copy.emptyBody}</p>
        {!readOnly && <button type="button" className="ws-btn is-primary" onClick={startMeasuring}><AppIcon name="Ruler" size={15} />{copy.emptyAction}</button>}
      </div>
    );
  }
  return (
    <ul className="ws-list">
      {state.objects.map((object, index) => {
        const hidden = state.hiddenIds.includes(object.id);
        const name = displayName(object, index);
        return (
          <li key={object.id} className={`ws-row${object.id === state.selectedId ? ' is-selected' : ''}${hidden ? ' is-hidden' : ''}`}>
            <button type="button" className="ws-btn ws-row-main" title={copy.goTo} onClick={() => dispatch({ type: 'focus', id: object.id, index: worldToIndex(state.volume, object.points[0]) })}>
              <AppIcon name={kindIcon(object.kind)} size={15} /><span>{name}</span><span>{formatMeasurement(measure(object, state.volume))}</span>
            </button>
            {object.locked && <AppIcon name="Lock" size={13} aria-label={copy.lock} />}
            <button type="button" className="ws-btn is-icon" aria-pressed={hidden} aria-label={`${hidden ? copy.show : copy.hide}: ${name}`} title={hidden ? copy.show : copy.hide} onClick={() => dispatch({ type: 'toggleHidden', id: object.id })}>
              <AppIcon name={hidden ? 'EyeOff' : 'Eye'} size={15} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
