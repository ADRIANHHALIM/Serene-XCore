import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import usePersistentAnnotations from '../hooks/usePersistentAnnotations';
import { isEditableEventTarget } from '../utils/viewerControls.mjs';
import useSourceVolume from './volume/useSourceVolume';
import { buildWindowLut, buildWindowPresets } from './volume/windowing.mjs';
import { createWorkspaceState, visiblePanes, workspaceReducer } from './state/workspaceState.mjs';
import { fromMeasurementRecord, toMeasurementRecord } from './state/measurements.mjs';
import { commandForEvent, getCommand } from './toolRegistry.mjs';
import { formatNumber, t } from './strings.id.mjs';
import { arrangePanes } from './volume/arrange.mjs';
import Glyph from './components/Glyph';
import SlicePane from './components/SlicePane';
import VolumePane from './components/VolumePane';
import Inspector from './components/Inspector';
import { CommandPalette, createHoverStore, Identity, ShortcutHelp, StatusBar, ToolRail, TopBar } from './components/Chrome';
import '@fontsource/b612/latin-400.css';
import '@fontsource/b612/latin-700.css';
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
        <Identity study={study} onBack={onBack} />
      </header>
      <main className="ws-message">
        {error ? (
          <>
            <Glyph of="warn" size={28} />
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

  const stageRef = useRef(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => setStage({ width, height }));
    observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, []);

  const panes = visiblePanes(state);
  const arrangement = arrangePanes(volume.planes, panes, stage);
  const toTracks = (sizes) => (sizes ? sizes.map((size) => `${Math.max(0, size)}px`).join(' ') : 'minmax(0, 1fr)');
  const tracks = { gridTemplateColumns: toTracks(arrangement.columns), gridTemplateRows: toTracks(arrangement.rows) };
  return (
    <div className="ws">
      <TopBar study={study} state={state} run={run} save={save} readOnly={readOnly} onBack={onBack} />
      <ToolRail state={state} run={run} readOnly={readOnly} />
      <main ref={stageRef} className="ws-stage" style={tracks}>
        {panes.map((pane) => (pane === 'volume'
          ? <VolumePane key={pane} state={state} dispatch={dispatch} />
          : <SlicePane key={pane} planeId={pane} state={state} dispatch={dispatch} lut={lut} fitScale={arrangement.scale} readOnly={readOnly} spaceHeld={spaceHeld} onHover={hover.set} />))}
      </main>
      {state.inspectorOpen && <Inspector state={state} dispatch={dispatch} lut={lut} readOnly={readOnly} startMeasuring={() => run(getCommand('distance'))} />}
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
