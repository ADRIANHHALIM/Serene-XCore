import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import usePersistentAnnotations from '../hooks/usePersistentAnnotations';
import { isEditableEventTarget } from '../utils/viewerControls.mjs';
import useSourceVolume from './volume/useSourceVolume';
import { buildWindowLut, buildWindowPresets } from './volume/windowing.mjs';
import { createWorkspaceState, crosshairWorld, lookOf, workspaceReducer } from './state/workspaceState.mjs';
import { FEWEST, fromRecord, toRecord, variantByKey } from './state/measurements.mjs';
import { fromFlat, proposeArch } from './volume/arch.mjs';
import { fromPictureRecord, toPictureRecord } from './state/pictureRecords.mjs';
import { readLocalPlan, settleLocalPlan } from './state/localPlan.mjs';
import { http } from '../../../../utils/httpClient';
import useApproval from './useApproval';
import useSegmenter from './useSegmenter';
import useStoredPlan from './useStoredPlan';
import useStudyImages from './useStudyImages';
import { commandForEvent, getCommand } from './toolRegistry.mjs';
import { nameOf, valueOf } from './describe.mjs';
import { formatNumber, t } from './strings.id.mjs';
import Glyph from './components/Glyph';
import { newId } from './ids.mjs';
import Report from './components/Report';
import Stage from './components/Stage';
import StudyStrip from './components/StudyStrip';
import SideRail from './components/SideRail';
import ToolRail from './components/ToolRail';
import { CommandPalette, createHoverStore, Identity, PlaceMenu, ShortcutHelp, StatusBar, TopBar } from './components/Chrome';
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

/** One study, whatever is in it: scans and radiographs open in the same place. */
export default function AnalysisWorkspace({ study, flat = false, submission = null, onSubmit = null, onBack }) {
  const approval = useApproval({ study, submission, onSubmit });
  const images = useStudyImages(study);
  const [chosenKey, setChosenKey] = useState(null);
  // A scan can load before the list is known. A radiograph waits: which picture of its
  // series it is decides where its measurements are kept.
  const known = images?.length ? images : null;
  const single = { key: study.selectedSeriesUid, seriesUid: study.selectedSeriesUid, flat, instance: null, name: '' };
  const image = known?.find(({ key }) => key === chosenKey)
    || known?.find(({ seriesUid }) => seriesUid === study.selectedSeriesUid)
    || (!flat || images ? single : null);
  const { volume, progress, error, retry } = useSourceVolume(study, image);
  const strip = known?.length > 1 ? <StudyStrip images={known} current={image} onChoose={setChosenKey} /> : null;
  const go = useCallback((step) => {
    const at = known?.findIndex(({ key }) => key === image?.key) ?? -1;
    const next = at < 0 ? null : known[at + step];
    if (next) setChosenKey(next.key);
  }, [image?.key, known]);

  if (volume && image && volume.seriesUid === image.seriesUid) {
    return <LoadedWorkspace key={`${study.id}|${image.key}`} study={study} image={image} volume={volume} strip={strip} go={go} approval={approval} onBack={onBack} />;
  }

  const share = progress?.total ? (progress.done / progress.total) * 100 : 0;
  return (
    <div className="ws">
      <header className="ws-top">
        <Identity study={study} onBack={onBack} />
      </header>
      <div className="ws-center is-alone">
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
              <h2>{image?.flat || flat ? t.loading.picture : t.loading.title}</h2>
              <div className="ws-progress" role="progressbar" aria-valuenow={Math.round(share)} aria-valuemin={0} aria-valuemax={100} aria-label={t.loading.title}><i style={{ width: `${share}%` }} /></div>
              <p>{progress?.total ? t.loading.of(toMegabytes(progress.done), toMegabytes(progress.total)) : '\u00a0'}</p>
            </>
          )}
        </main>
        {strip}
      </div>
    </div>
  );
}

/** The words other pages use for an arrangement, as in a link to one series. */
const ASKED_LAYOUT = { '3d': 'volume', slice: 'mpr', linked: 'mpr' };

function LoadedWorkspace({ study, image, volume, strip, go, approval, onBack }) {
  const { flat = false } = volume;
  const studyReadOnly = Boolean(study.readOnly);
  const presets = useMemo(() => buildWindowPresets(volume), [volume]);
  const resumeKey = `xcore.workspace.look.${study.id}.${image.key}`;
  const [resume] = useState(() => readStored(resumeKey));
  const [state, dispatch] = useReducer(workspaceReducer, null, () => createWorkspaceState({
    volume,
    presets,
    prefs: readStored(PREFS_KEY) || {},
    resume,
    layout: image.seriesUid === study.selectedSeriesUid ? ASKED_LAYOUT[study.preferredViewerType] : null,
    proposal: flat ? null : proposeArch(volume)?.map(([x, y]) => fromFlat(volume, [x, y, 0])) ?? null,
  }));
  const [dialog, setDialog] = useState(null);
  const [menu, setMenu] = useState(null);
  const [message, setMessage] = useState(resume ? t.status.resumed : null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [peeking, setPeeking] = useState(false); // as long as the key is down
  const [covered, setCovered] = useState(false); // until it is switched back
  const bare = peeking || covered;
  const [pointed, setPointed] = useState(null); // the tool under the pointer, explained in the status bar
  const snapshotRef = useRef(null);
  const hover = useMemo(createHoverStore, []);
  const lut = useMemo(() => buildWindowLut(volume, state.window), [state.window, volume]);
  const stateRef = useRef(state);
  stateRef.current = state;

  const notes = useStoredObjects({ study, volume: state.volume, instance: image.instance, objects: state.objects, dispatch });
  const plan = useStoredPlan({ study, seriesUid: volume.calibrationKey || volume.seriesUid, volume: state.volume, objects: state.objects, dragging: state.dragging, dispatch });
  useSegmenter({ volume, state, dispatch, setMessage });
  const readOnly = studyReadOnly;
  const canPlan = !studyReadOnly && !plan.readOnly;
  const changed = state.past.length > 0;
  const save = useMemo(() => {
    const parts = [notes.status, { unread: 'failed', loading: 'idle' }[plan.phase] || plan.phase];
    return {
      // Between a first change and the moment it is sent there is no "nothing changed".
      status: ['conflict', 'failed', 'saving', 'saved'].find((status) => parts.includes(status)) || (changed ? 'saving' : 'idle'),
      retry: () => { if (notes.status === 'failed') notes.retry(); if (['failed', 'unread'].includes(plan.phase)) plan.retry(); },
      reload: plan.reload,
    };
  }, [changed, notes, plan]);

  // A calibration belongs to the picture, not to the drawing on it, so it is saved apart.
  // `next`: a measured scale, one taken over (`sameSize`), `null` to clear, or `forget`
  // for the one remembered for the machine.
  const saveScale = useCallback(async (next) => {
    const base = `/x-core/studies/${study.id}`;
    const toDevice = (mm) => http.put(`${base}/device-scale`, {
      picture_key: volume.calibrationKey, mm_per_pixel: mm, reference_label: next?.label ?? null, reference_length_mm: next?.lengthMm ?? null,
    });
    let info = stateRef.current.volume.scaleInfo;
    try {
      if (next?.forget) {
        await toDevice(null);
        info = { ...info, deviceScale: null };
      } else {
        const { data } = await http.patch(`${base}/calibration`, {
          series_uid: volume.calibrationKey, mm_per_pixel: next?.mm ?? null, reference_label: next?.label ?? null, reference_length_mm: next?.lengthMm ?? null, same_size: Boolean(next?.sameSize),
        });
        info = { ...info, manualCalibration: next?.sameSize ? null : data.calibration, borrowedScale: next?.sameSize ? data.calibration : null };
      }
    } catch (error) {
      console.warn('[Workspace] Skala tidak tersimpan:', error);
      setMessage(t.bar.scaleProblem.server);
      return false;
    }
    if (next?.remember) {
      try {
        const { data } = await toDevice(next.mm);
        info = { ...info, deviceScale: data.device_scale };
        if (info.device) setMessage(t.status.remembered(info.device));
      } catch (error) {
        console.warn('[Workspace] Skala tidak diingat untuk alatnya:', error);
        setMessage(t.status.notRemembered);
      }
    }
    dispatch({ type: 'scale', info });
    return true;
  }, [study.id, volume]);

  const localPlanId = `${study.id}_${volume.seriesUid}_${image.instance?.sop_instance_uid || 'img'}`;
  const { scale } = state.volume;
  useEffect(() => {
    if (flat && canPlan && plan.empty) dispatch({ type: 'localPlan', objects: readLocalPlan(localPlanId, { ...volume, scale }) });
  }, [canPlan, flat, localPlanId, plan.empty, scale, volume]);

  useEffect(() => {
    store(PREFS_KEY, { ...readStored(PREFS_KEY), ...(flat ? {} : { layout: state.layout }), panel: state.panel, lastPanel: state.lastPanel, panelWidth: state.panelWidth, copilot: state.copilot, copilotWidth: state.copilotWidth, splits: state.splits, lastUsed: state.lastUsed, railNames: state.railNames });
  }, [flat, state.copilot, state.copilotWidth, state.lastPanel, state.lastUsed, state.layout, state.panel, state.panelWidth, state.railNames, state.splits]);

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

  const run = useCallback((given, variant) => {
    const command = typeof given === 'string' ? getCommand(given) : given;
    if (command.id === 'imageBack' || command.id === 'imageNext') go(command.id === 'imageNext' ? 1 : -1);
    else if (command.kind === 'tool') {
      if (command.writes) setCovered(false); // nobody draws on what they cannot see
      dispatch({ type: 'tool', tool: command.id, variant: variant ?? variantByKey({}, command.id) });
    } else if (command.id === 'peek') setCovered((now) => !now);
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
  }, [go]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], .ws-report, .ws-menu')) return;
      const editing = isEditableEventTarget(event.target);
      if (event.key === 'Escape') {
        if (editing) event.target.blur();
        else dispatch({ type: 'cancel' });
        return;
      }
      if (editing && event.target.type !== 'range' && event.target.type !== 'checkbox') return;
      if (event.key === 'Enter' && FEWEST[stateRef.current.draft?.kind]) {
        event.preventDefault();
        dispatch({ type: 'finishDraft', id: newId() });
        return;
      }
      if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        setSpaceHeld(true);
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !readOnly) {
        dispatch({ type: 'delete', id: stateRef.current.selectedId });
        return;
      }
      const command = commandForEvent(event, { readOnly, flat });
      if (command?.id === 'peek') { event.preventDefault(); setPeeking(true); return; }
      if (command && (canPlan || !['nerve', 'implant'].includes(command.id))) {
        event.preventDefault();
        run(command, variantByKey(stateRef.current, command.id));
      }
    };
    const release = () => { setSpaceHeld(false); setPeeking(false); };
    const onKeyUp = (event) => { if (event.key === ' ' || event.key.toLowerCase() === getCommand('peek').key) release(); };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
    };
  }, [canPlan, flat, readOnly, run]);

  const closeDialog = useCallback(() => setDialog(null), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Moving the old plan over also answers the offer for good.
  const adopting = useRef(false);
  useEffect(() => {
    if (state.localPlan) adopting.current = true;
    else if (adopting.current && !plan.empty) settleLocalPlan(localPlanId);
  }, [localPlanId, plan.empty, state.localPlan]);

  const shared = { state, dispatch, run, readOnly, canPlan };
  return (
    <div className={`ws${state.railNames ? ' has-names' : ''}`}>
      <TopBar study={study} state={state} dispatch={dispatch} run={run} save={save} readOnly={readOnly} approval={approval} onBack={onBack} />
      <ToolRail {...shared} bare={bare} onHint={setPointed} />
      <div className="ws-center">
        <Stage {...shared} lut={lut} saveScale={saveScale} spaceHeld={spaceHeld} bare={bare} hover={hover} onMenu={setMenu} snapshotRef={snapshotRef} />
        {strip}
        <StatusBar {...shared} waiting={plan.waiting} saveScale={saveScale} hover={hover} hint={pointed} message={message} bare={bare} onShow={covered ? () => setCovered(false) : null} />
      </div>
      <SideRail {...shared} lut={lut} saveScale={saveScale} approval={approval} save={save} />
      {menu && <PlaceMenu {...shared} menu={menu} onClose={closeMenu} />}
      {dialog === 'palette' && <CommandPalette {...shared} onClose={closeDialog} />}
      {dialog === 'help' && <ShortcutHelp flat={flat} onClose={closeDialog} />}
      {dialog === 'report' && <Report study={study} state={state} instance={image.instance} saved={['saved', 'idle'].includes(save.status)} readOnly={readOnly} onClose={closeDialog} />}
    </div>
  );
}

const NOTE_KINDS = ['segment', 'ellipse', 'region', 'brush', 'distance', 'path', 'angle', 'axes', 'probe', 'perio', 'arrow', 'text', 'shape', 'arch', 'keyview'];
const everyRecord = () => true;

/**
 * Keeps workspace objects and the study's stored annotations in step. Records this
 * workspace cannot draw yet are carried along untouched, so saving never deletes them.
 */
function useStoredObjects({ study, volume, instance, objects, dispatch }) {
  const { flat } = volume;
  const [annotations, setAnnotations] = useState([]);
  const [carried, setCarried] = useState([]);
  const hydratedObjects = useRef(null);

  const onHydrate = useCallback((records) => {
    const pairs = records.map((record) => [record, (flat && fromPictureRecord(record, volume)) || fromRecord(record, volume)]);
    const restored = pairs.map(([, object]) => object).filter(Boolean);
    const restoredIds = new Set(restored.map((object) => object.id));
    setCarried(pairs.filter(([, object]) => !object || !restoredIds.has(object.id)).map(([record]) => record));
    hydratedObjects.current = restored;
    dispatch({ type: 'hydrate', kinds: NOTE_KINDS, objects: restored });
    // The scale of a picture may change later; what is read here does not depend on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch, flat, volume.data]);

  const clinicalRecords = useMemo(
    () => [...carried, ...objects.filter(({ kind }) => NOTE_KINDS.includes(kind)).map((object) => {
      const record = flat ? toPictureRecord(object, volume) : toRecord(object, volume, study.id);
      // For lists outside the workspace. A record that goes back as it came stays as it came.
      return record && record !== object.record ? { ...record, metadata: { ...record.metadata, summary: [nameOf(object, objects), valueOf(object, volume)].filter(Boolean).join(', ') } } : record;
    }).filter(Boolean)],
    [carried, flat, objects, study.id, volume],
  );
  const scope = useMemo(() => (flat ? {
    sourceWidth: volume.dimensions[0],
    sourceHeight: volume.dimensions[1],
    source_instance_key: instance?.source_instance_key || null,
    sop_instance_uid: instance?.sop_instance_uid || null,
    instance_number: instance?.instance_number ?? null,
    frame_index: instance?.frame_index ?? null,
    image_index: instance?.image_index ?? null,
  } : {}), [flat, instance, volume.dimensions]);
  const persistence = usePersistentAnnotations({
    study,
    seriesUid: volume.seriesUid,
    viewerType: flat ? '2d' : 'slice',
    scope,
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
