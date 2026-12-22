import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import usePersistentAnnotations from '../hooks/usePersistentAnnotations';
import { isEditableEventTarget } from '../utils/viewerControls.mjs';
import useSourceVolume from './volume/useSourceVolume';
import { buildWindowLut, buildWindowPresets } from './volume/windowing.mjs';
import { createWorkspaceState, crosshairWorld, lookOf, workspaceReducer } from './state/workspaceState.mjs';
import { fromRecord, toRecord } from './state/measurements.mjs';
import { fromFlat, proposeArch } from './volume/arch.mjs';
import useStoredPlan from './useStoredPlan';
import { commandForEvent, getCommand } from './toolRegistry.mjs';
import { formatNumber, t } from './strings.id.mjs';
import Glyph from './components/Glyph';
import { newId } from './components/ImagePane';
import Report from './components/Report';
import Stage from './components/Stage';
import Inspector from './components/Inspector';
import { CommandPalette, createHoverStore, Identity, PlaceMenu, ShortcutHelp, StatusBar, ToolRail, TopBar } from './components/Chrome';
import '@fontsource/b612/latin-400.css';
import '@fontsource/b612/latin-700.css';
import './workspace.css';

const PREFS_KEY = 'xcore.workspace.prefs';
const readStored = (key) => {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
};
const store = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode or full: only convenience is lost */ }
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
  const studyReadOnly = Boolean(study.readOnly);
  const presets = useMemo(() => buildWindowPresets(volume), [volume]);
  const resumeKey = `xcore.workspace.look.${study.id}.${volume.seriesUid}`;
  const [resume] = useState(() => readStored(resumeKey));
  const [state, dispatch] = useReducer(workspaceReducer, null, () => createWorkspaceState({
    volume,
    presets,
    prefs: readStored(PREFS_KEY) || {},
    resume,
    proposal: proposeArch(volume)?.map(([x, y]) => fromFlat(volume, [x, y, 0])) ?? null,
  }));
  const [dialog, setDialog] = useState(null);
  const [menu, setMenu] = useState(null);
  const [message, setMessage] = useState(resume ? t.status.resumed : null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const snapshotRef = useRef(null);
  const hover = useMemo(createHoverStore, []);
  const lut = useMemo(() => buildWindowLut(volume, state.window), [state.window, volume]);
  const stateRef = useRef(state);
  stateRef.current = state;

  const notes = useStoredObjects({ study, volume, objects: state.objects, dispatch });
  const plan = useStoredPlan({ study, seriesUid: volume.seriesUid, objects: state.objects, dragging: state.dragging, dispatch });
  const readOnly = studyReadOnly;
  const canPlan = !studyReadOnly && !plan.readOnly;
  const save = useMemo(() => {
    const parts = [notes.status, { unread: 'failed', loading: 'idle' }[plan.phase] || plan.phase];
    return {
      status: ['conflict', 'failed', 'saving', 'saved'].find((status) => parts.includes(status)) || 'idle',
      retry: () => { if (notes.status === 'failed') notes.retry(); if (['failed', 'unread'].includes(plan.phase)) plan.retry(); },
      reload: plan.reload,
    };
  }, [notes, plan]);

  useEffect(() => {
    store(PREFS_KEY, { layout: state.layout, inspectorOpen: state.inspectorOpen, splits: state.splits });
  }, [state.inspectorOpen, state.layout, state.splits]);

  // Work is interrupted all day: the same scan reopens exactly where it was left.
  const look = lookOf(state);
  const lookText = JSON.stringify(look);
  useEffect(() => {
    const timer = setTimeout(() => store(resumeKey, JSON.parse(lookText)), 300);
    return () => clearTimeout(timer);
  }, [lookText, resumeKey]);

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(timer);
  }, [message]);

  const run = useCallback((given) => {
    const command = typeof given === 'string' ? getCommand(given) : given;
    if (command.kind === 'tool') dispatch({ type: 'tool', tool: command.id });
    else if (command.kind === 'action') dispatch(command.action);
    else if (command.id === 'capture') {
      const now = stateRef.current;
      dispatch({
        type: 'add',
        object: {
          id: newId(), kind: 'keyview', planeId: null, points: [crosshairWorld(now)], label: '', locked: false,
          look: { ...lookOf(now), splits: now.splits, volumeImage: snapshotRef.current?.() || null },
        },
      });
      setMessage(t.status.captured);
    } else setDialog(command.id);
  }, []);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || document.querySelector('dialog[open], .ws-report, .ws-menu')) return;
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
      if (command && (canPlan || !['nerve', 'implant'].includes(command.id))) {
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
  }, [canPlan, readOnly, run]);

  const closeDialog = useCallback(() => setDialog(null), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const shared = { state, dispatch, run, readOnly, canPlan };
  return (
    <div className="ws">
      <TopBar study={study} state={state} run={run} save={save} readOnly={readOnly} onBack={onBack} />
      <ToolRail {...shared} />
      <Stage {...shared} lut={lut} spaceHeld={spaceHeld} hover={hover} onMenu={setMenu} snapshotRef={snapshotRef} />
      {state.inspectorOpen && <Inspector {...shared} lut={lut} />}
      <StatusBar state={state} dispatch={dispatch} hover={hover} message={message} />
      {menu && <PlaceMenu {...shared} menu={menu} onClose={closeMenu} />}
      {dialog === 'palette' && <CommandPalette {...shared} onClose={closeDialog} />}
      {dialog === 'help' && <ShortcutHelp onClose={closeDialog} />}
      {dialog === 'report' && <Report study={study} state={state} onClose={closeDialog} />}
    </div>
  );
}

const NOTE_KINDS = ['distance', 'angle', 'probe', 'arrow', 'text', 'arch', 'keyview'];
const everyRecord = () => true;

/**
 * Keeps workspace objects and the study's stored annotations in step. Records this
 * workspace cannot draw yet are carried along untouched, so saving never deletes them.
 */
function useStoredObjects({ study, volume, objects, dispatch }) {
  const [annotations, setAnnotations] = useState([]);
  const [carried, setCarried] = useState([]);
  const hydratedObjects = useRef(null);

  const onHydrate = useCallback((records) => {
    const pairs = records.map((record) => [record, fromRecord(record)]);
    const restored = pairs.map(([, object]) => object).filter(Boolean);
    const restoredIds = new Set(restored.map((object) => object.id));
    setCarried(pairs.filter(([, object]) => !object || !restoredIds.has(object.id)).map(([record]) => record));
    hydratedObjects.current = restored;
    dispatch({ type: 'hydrate', kinds: NOTE_KINDS, objects: restored });
  }, [dispatch, volume]);

  const clinicalRecords = useMemo(
    () => [...carried, ...objects.filter(({ kind }) => NOTE_KINDS.includes(kind)).map((object) => toRecord(object, volume))],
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
    isClinicalRecord: everyRecord,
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
