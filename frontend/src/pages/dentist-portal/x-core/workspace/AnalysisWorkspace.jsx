import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';
import usePersistentAnnotations from '../hooks/usePersistentAnnotations';
import { isEditableEventTarget } from '../utils/viewerControls.mjs';
import useSourceVolume from './volume/useSourceVolume';
import { buildWindowLut, buildWindowPresets } from './volume/windowing.mjs';
import { createWorkspaceState, visiblePanes, workspaceReducer } from './state/workspaceState.mjs';
import { fromMeasurementRecord, toMeasurementRecord } from './state/measurements.mjs';
import { commandForEvent, getCommand } from './toolRegistry.mjs';
import { formatNumber, t } from './strings.id.mjs';
import SlicePane from './components/SlicePane';
import VolumePane from './components/VolumePane';
import Inspector from './components/Inspector';
import { CommandPalette, createHoverStore, ShortcutHelp, StatusBar, ToolRail, TopBar } from './components/Chrome';
import './workspace.css';

const PREFS_KEY = 'xcore.workspace.prefs';
const readPrefs = () => {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; }
};
const toMegabytes = (bytes) => formatNumber(bytes / 1048576, 0);

export default function AnalysisWorkspace({ study, onBack }) {
  const { volume, progress, error, retry } = useSourceVolume(study);
  if (volume) return <LoadedWorkspace key={`${study.id}|${volume.seriesUid}`} study={study} volume={volume} onBack={onBack} />;

  const share = progress?.total ? (progress.done / progress.total) * 100 : 0;
  return (
    <div className="ws">
      <header className="ws-top">
        <div className="ws-identity">
          <button type="button" className="ws-btn is-icon" aria-label={t.back} onClick={onBack}><AppIcon name="ArrowLeft" size={18} /></button>
          <div className="ws-identity-text"><h1>{study.patient?.name || study.patientName || t.noPatient}</h1><p>{study.originalName}</p></div>
        </div>
      </header>
      <main className="ws-message">
        {error ? (
          <>
            <AppIcon name="TriangleAlert" size={24} />
            <h2>{t.loadFailed}</h2>
            <p>{error.message}</p>
            <button type="button" className="ws-btn is-primary" onClick={retry}>{t.tryAgain}</button>
          </>
        ) : (
          <>
            <h2>{t.loading.title}</h2>
            <div className="ws-progress" role="progressbar" aria-valuenow={Math.round(share)} aria-valuemin={0} aria-valuemax={100} aria-label={t.loading.title}><i style={{ width: `${share}%` }} /></div>
            <p>{progress?.total ? t.loading.of(toMegabytes(progress.done), toMegabytes(progress.total)) : '\u00a0'}</p>
          </>
        )}
      </main>
    </div>
  );
}

function LoadedWorkspace({ study, volume, onBack }) {
  const readOnly = Boolean(study.readOnly);
  const presets = useMemo(() => buildWindowPresets(volume), [volume]);
  const [state, dispatch] = useReducer(workspaceReducer, null, () => createWorkspaceState({ volume, presets, prefs: readPrefs() }));
  const [dialog, setDialog] = useState(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const hover = useMemo(createHoverStore, []);
  const lut = useMemo(() => buildWindowLut(volume, state.window), [state.window, volume]);

  const save = useStoredObjects({ study, volume, objects: state.objects, dispatch });

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ layout: state.layout, inspectorOpen: state.inspectorOpen }));
  }, [state.inspectorOpen, state.layout]);

  const run = useCallback((command) => {
    if (command.kind === 'tool') dispatch({ type: 'tool', tool: command.id });
    else if (command.kind === 'action') dispatch(command.action);
    else setDialog(command.id);
  }, []);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
      const editing = isEditableEventTarget(event.target);
      if (event.key === 'Escape') {
        if (editing) event.target.blur();
        else dispatch({ type: 'cancel' });
        return;
      }
      if (editing && event.target.type !== 'range' && event.target.type !== 'checkbox') return;
      if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        setSpaceHeld(true);
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !readOnly) {
        dispatch({ type: 'delete', id: stateRef.current.selectedId });
        return;
      }
      const command = commandForEvent(event, { readOnly });
      if (command) {
        event.preventDefault();
        run(command);
      }
    };
    const release = () => setSpaceHeld(false);
    const onKeyUp = (event) => { if (event.key === ' ') release(); };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
    };
  }, [readOnly, run]);
  const stateRef = useRef(state);
  stateRef.current = state;

  const panes = visiblePanes(state);
  return (
    <div className="ws">
      <TopBar study={study} state={state} dispatch={dispatch} save={save} readOnly={readOnly} onBack={onBack} onSearch={() => setDialog('palette')} />
      <ToolRail state={state} run={run} readOnly={readOnly} />
      <main className={`ws-stage${panes.length > 1 ? ' is-mpr' : ''}`}>
        {panes.map((pane) => (pane === 'volume'
          ? <VolumePane key={pane} state={state} dispatch={dispatch} />
          : <SlicePane key={pane} planeId={pane} state={state} dispatch={dispatch} lut={lut} readOnly={readOnly} spaceHeld={spaceHeld} onHover={hover.set} />))}
      </main>
      {state.inspectorOpen && <Inspector state={state} dispatch={dispatch} readOnly={readOnly} startMeasuring={() => run(getCommand('distance'))} />}
      <StatusBar state={state} dispatch={dispatch} hover={hover} />
      {dialog === 'palette' && <CommandPalette run={run} readOnly={readOnly} onClose={() => setDialog(null)} />}
      {dialog === 'help' && <ShortcutHelp onClose={() => setDialog(null)} />}
    </div>
  );
}

/**
 * Keeps workspace objects and the study's stored annotations in step. Records this
 * workspace cannot draw yet are carried along untouched, so saving never deletes them.
 */
function useStoredObjects({ study, volume, objects, dispatch }) {
  const [annotations, setAnnotations] = useState([]);
  const [carried, setCarried] = useState([]);
  const hydratedObjects = useRef(null);

  const onHydrate = useCallback((records) => {
    const pairs = records.map((record) => [record, fromMeasurementRecord(record)]);
    const restored = pairs.map(([, object]) => object).filter((object) => object && volume.planes[object.planeId]);
    const restoredIds = new Set(restored.map((object) => object.id));
    setCarried(pairs.filter(([, object]) => !object || !restoredIds.has(object.id)).map(([record]) => record));
    hydratedObjects.current = restored;
    dispatch({ type: 'hydrate', objects: restored });
  }, [dispatch, volume]);

  const clinicalRecords = useMemo(
    () => [...carried, ...objects.map((object) => toMeasurementRecord(object, volume))],
    [carried, objects, volume],
  );
  const persistence = usePersistentAnnotations({
    study,
    seriesUid: volume.seriesUid,
    viewerType: 'slice',
    annotations,
    setAnnotations,
    clinicalRecords,
    onHydrateClinicalRecords: onHydrate,
    enabled: true,
  });

  const [everSaved, setEverSaved] = useState(false);
  useEffect(() => { if (persistence.saving) setEverSaved(true); }, [persistence.saving]);

  let status = 'idle';
  if (persistence.error) status = 'failed';
  else if (persistence.saving) status = 'saving';
  else if (everSaved) status = 'saved';
  return { status, retry: () => persistence.flushPendingSave().catch(() => {}) };
}
