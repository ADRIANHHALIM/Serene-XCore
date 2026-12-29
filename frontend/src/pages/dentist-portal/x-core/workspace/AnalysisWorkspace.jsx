import WorkspaceTooltip from './components/WorkspaceTooltip';
import { useAuth } from '../../../../contexts/AuthContext';
import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { isEditableEventTarget } from '../utils/viewerControls.mjs';
import useSourceVolume, { sourceKey } from './volume/useSourceVolume';
import { buildWindowLut, buildWindowPresets, windowAcross } from './volume/windowing.mjs';
import { through } from './volume/align.mjs';
import { causeOf } from './state/problem.mjs';
import { placeOf } from './state/changes.mjs';
import useComparison from './useComparison';
import CompareStage from './components/CompareStage';
import OtherExam from './components/OtherExam';
import { createWorkspaceState, crosshairWorld, lookOf, workspaceReducer } from './state/workspaceState.mjs';
import { FEWEST, variantByKey } from './state/measurements.mjs';
import { fromFlat, proposeArch } from './volume/arch.mjs';
import { readLocalPlan, settleLocalPlan } from './state/localPlan.mjs';
import { captureRegion } from './regionCapture.mjs';
import { createStudyCapture } from '../utils/capturesApi';
import { http } from '../../../../utils/httpClient';
import { createTalk } from './copilot/talk';
import { wordsFor } from './state/reportWords.mjs';
import useAlone from './useAlone';
import useApproval from './useApproval';
import useJoints from './useJoints';
import useSegmenter from './useSegmenter';
import useStoredObjects from './useStoredObjects';
import useStoredPlan from './useStoredPlan';
import useStudyImages from './useStudyImages';
import { commandForEvent, getCommand } from './toolRegistry.mjs';
import { formatNumber, t } from './strings.id.mjs';
import Glyph from './components/Glyph';
import { newId } from './ids.mjs';
import Report from './components/Report';
import RegionCaptureOverlay from '../components/RegionCaptureOverlay';
import CaptureCaseModal from '../components/CaptureCaseModal';
import Stage from './components/Stage';
import StudyStrip from './components/StudyStrip';
import SideRail, { PanelNavigation } from './components/SideRail';
import ToolRail from './components/ToolRail';
import { CommandPalette, createHoverStore, Identity, PlaceMenu, ShortcutHelp, StatusBar, TopBar } from './components/Chrome';
import './palette.css';
import './workspace.css';
import './glass.css';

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
  const alone = useAlone();
  const approval = useApproval({ study, submission, onSubmit });
  const images = useStudyImages(study);
  const [chosenKey, setChosenKey] = useState(null);
  // With the assistant, about the study: it goes on while one picture makes place for another.
  const talk = useMemo(createTalk, [study.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => talk.close(), [talk]);
  // A scan can load before the list is known. A radiograph waits: which picture of its
  // series it is decides where its measurements are kept.
  const known = images?.length ? images : null;
  const single = { key: study.selectedSeriesUid, seriesUid: study.selectedSeriesUid, flat, instance: null, name: '' };
  const image = known?.find(({ key }) => key === chosenKey)
    || known?.find(({ seriesUid }) => seriesUid === study.selectedSeriesUid)
    || (!flat || images ? single : null);
  const { key, volume, progress, error, retry } = useSourceVolume(study, image);
  const [slowWait, setSlowWait] = useState(false);
  const waitingForFirstByte = !volume && !error && !progress?.total;
  useEffect(() => {
    if (!waitingForFirstByte) {
      setSlowWait(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setSlowWait(true), 10000);
    return () => window.clearTimeout(timer);
  }, [waitingForFirstByte, study.id, image?.key]);
  const strip = known?.length > 1 ? <StudyStrip images={known} current={image} onChoose={setChosenKey} /> : null;
  const go = useCallback((step) => {
    const at = known?.findIndex(({ key }) => key === image?.key) ?? -1;
    const next = at < 0 ? null : known[at + step];
    if (next) setChosenKey(next.key);
  }, [image?.key, known]);

  // A cached scan can arrive first. Only a gapped stack needs the gallery's
  // acquisition index before initializing the workspace.
  if (volume && image && key === sourceKey(study, image) && (!volume.missingSlices || images)) {
    return <LoadedWorkspace key={`${study.id}|${image.key}`} study={study} image={image} images={known} volume={volume} strip={strip} go={go} openImage={setChosenKey} talk={talk} approval={approval} onBack={onBack} />;
  }

  const share = progress?.total ? (progress.done / progress.total) * 100 : 0;
  return (
    <div ref={alone} className="ws">
      <WorkspaceTooltip root={alone} />
      <header className="ws-top">
        <Identity study={study} onBack={onBack} flat={image?.flat ?? flat} />
      </header>
      <div className="ws-center is-alone">
        <main className="ws-message">
          {error ? (
            <>
              <span className="ws-problem"><Glyph of="warn" size={28} /></span>
              <h2 role="alert">{t.loadFailed}</h2>
              <p>{causeOf(error)}</p>
              <button type="button" className="ws-btn is-plate" onClick={retry}>{t.tryAgain}</button>
            </>
          ) : (
            <>
              <h2>{image?.flat || flat ? t.loading.picture : t.loading.title}</h2>
              <div
                className={`ws-progress${progress?.total ? '' : ' is-indeterminate'}`}
                role="progressbar"
                aria-valuenow={progress?.total ? Math.round(share) : undefined}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={t.loading.title}
              >
                <i style={progress?.total ? { width: `${share}%` } : undefined} />
              </div>
              <p>{progress?.total ? t.loading.of(toMegabytes(progress.done), toMegabytes(progress.total)) : t.loading.connecting}</p>
              {slowWait && (
                <>
                  <p>{t.loading.slowHint}</p>
                  <button type="button" className="ws-btn is-plate" onClick={retry}>{t.tryAgain}</button>
                </>
              )}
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

function LoadedWorkspace({ study, image, images, volume, strip, go, openImage, talk, approval, onBack }) {
  const { flat = false } = volume;
  const studyReadOnly = Boolean(study.readOnly);
  const { user } = useAuth();
  const presets = useMemo(() => buildWindowPresets(volume), [volume]);
  const resumeKey = `xcore.workspace.look.${study.id}.${image.key}`;
  const [resume] = useState(() => readStored(resumeKey));
  const [state, dispatch] = useReducer(workspaceReducer, null, () => createWorkspaceState({
    volume,
    initialSliceIndex: image.initialSliceIndex,
    presets,
    prefs: readStored(PREFS_KEY) || {},
    resume,
    layout: image.seriesUid === study.selectedSeriesUid ? ASKED_LAYOUT[study.preferredViewerType] : null,
    proposal: flat ? null : proposeArch(volume)?.map(([x, y]) => fromFlat(volume, [x, y, 0])) ?? null,
    proposals: talk.draftsOf(image.key),
    peerEditorId: study.xcoreAccessScope === 'shared_with_me' ? user?.id : null,
  }));
  const navigation = useRef(null);
  const [focusMode, setFocusMode] = useState(false);
  // A command opening an inspector should always reveal it. This transient
  // display mode never rewrites the saved panel choices.
  useEffect(() => { setFocusMode(false); }, [state.panel, state.copilot]);
  const [dialog, setDialog] = useState(null);
  const [regionCaptureActive, setRegionCaptureActive] = useState(false);
  const [captureDraft, setCaptureDraft] = useState(null);
  const [captureSaving, setCaptureSaving] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [menu, setMenu] = useState(null);
  const [message, setMessage] = useState(resume ? t.status.resumed : null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [peeking, setPeeking] = useState(false); // as long as the key is down
  const [covered, setCovered] = useState(false); // until it is switched back
  const bare = peeking || covered;
  const showLines = state.crosshairVisible && !peeking;
  const snapshotRef = useRef(null);
  const alone = useAlone();
  const hover = useMemo(createHoverStore, []);
  const lut = useMemo(() => buildWindowLut(volume, state.window), [state.window, volume]);
  const stateRef = useRef(state);
  stateRef.current = state;

  const notes = useStoredObjects({ study, volume: state.volume, instance: image.instance, objects: state.objects, dispatch });
  const plan = useStoredPlan({ study, seriesUid: volume.calibrationKey || volume.seriesUid, volume: state.volume, objects: state.objects, dragging: state.dragging, dispatch });
  useSegmenter({ volume, state, dispatch, setMessage });
  useJoints({ volume, state, dispatch, setMessage });
  const readOnly = studyReadOnly;
  const canPlan = !studyReadOnly && !plan.readOnly;

  const comparison = useComparison({ study, image, images, volume, readOnly });
  const [other, setOther] = useState(null); // what is drawn on the other examination
  const comparing = comparison.active;
  const comparisonRef = useRef(comparison);
  comparisonRef.current = comparison;
  const far = useOtherSide({ other: comparison.attached ? other : null, comparison, state, dispatch, presets, bare, showLines });
  const there = comparing ? far : null;
  const thereRef = useRef(there);
  thereRef.current = there;
  // Choosing something on one side lets go of what was chosen on the other.
  const releaseThere = there?.release;
  const dispatchHere = useCallback((action) => {
    if (CHOOSES.has(action.type) && action.id) releaseThere?.();
    if (action.type === 'focus' || action.type === 'adopt') setCovered(false);
    dispatch(action);
    // A saved view of two examinations opens both again; any other one is about this alone.
    const view = action.type === 'focus' && stateRef.current.objects.find(({ id, kind }) => id === action.id && kind === 'keyview');
    if (!view) return;
    const { exams, choose, close, setStacked } = comparisonRef.current;
    const wanted = view.look?.compare;
    if (!wanted) close();
    else if (exams.some(({ id }) => id === wanted.exam)) { setStacked(Boolean(wanted.stacked)); choose(wanted.exam); }
  }, [releaseThere]);
  // One step back is a step on the side where the last one was made.
  const lastSide = useRef('here');
  useEffect(() => { lastSide.current = 'here'; }, [state.past]);
  const pastThere = other?.state.past;
  useEffect(() => { if (pastThere?.length) lastSide.current = 'there'; }, [pastThere]);
  const steps = { past: state.past.length + (there?.state.past.length ?? 0), future: state.future.length + (there?.state.future.length ?? 0) };

  const changed = state.past.length > 0 || Boolean(other?.state.past.length);
  const save = useMemo(() => {
    const parts = [notes.status, { unread: 'failed', loading: 'idle' }[plan.phase] || plan.phase, other?.status];
    return {
      // Between a first change and the moment it is sent there is no "nothing changed".
      status: ['conflict', 'failed', 'saving', 'saved'].find((status) => parts.includes(status)) || (changed ? 'saving' : 'idle'),
      retry: () => { if (notes.status === 'failed') notes.retry(); if (['failed', 'unread'].includes(plan.phase)) plan.retry(); if (other?.status === 'failed') other.retry(); },
      reload: plan.reload,
    };
  }, [changed, notes, other, plan]);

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
    store(PREFS_KEY, { ...readStored(PREFS_KEY), ...(flat ? {} : { layout: state.layout }), glass: state.glass, panel: state.panel, lastPanel: state.lastPanel, panelWidth: state.panelWidth, copilot: state.copilot, copilotWidth: state.copilotWidth, copilotModel: state.copilotModel, copilotEffort: state.copilotEffort, splits: state.splits, lastUsed: state.lastUsed, barAt: state.barAt });
  }, [flat, state.barAt, state.copilot, state.copilotEffort, state.copilotModel, state.copilotWidth, state.glass, state.lastPanel, state.lastUsed, state.layout, state.panel, state.panelWidth, state.splits]);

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
    if (command.id === 'focusMode') { setFocusMode((value) => !value); return; }
    if (command.id === 'panel' && focusMode && stateRef.current.panel) {
      setFocusMode(false);
      return;
    }
    const beside = comparisonRef.current;
    // Another arrangement, or a tool that needs one, is the end of comparing.
    if (command.action?.type === 'layout' || ALONE.has(command.id)) beside.close();
    else if (command.kind === 'tool') beside.rest();
    if (command.id === 'compare') {
      setFocusMode(false);
      if (beside.active) { beside.close(); return; }
      if (!beside.open()) { setMessage(t.compare.none); return; }
      dispatch({ type: 'tool', tool: 'select' });
      dispatch({ type: 'maximize', pane: null });
      if (stateRef.current.panel !== 'compare') dispatch({ type: 'panel', panel: 'compare' });
      return;
    }
    if (command.id === 'clear') {
      dispatch({ type: 'tool', tool: 'select' }); // with whatever was half drawn
      dispatch({ type: 'clear', ids: command.ids });
      setMessage({ text: t.clear.done(command.ids.length), undo: true });
      return;
    }
    if (command.id === 'undo' || command.id === 'redo') {
      setMessage(null);
      const far = thereRef.current;
      const which = command.id === 'undo' ? 'past' : 'future';
      const farHas = Boolean(far?.state[which].length);
      if (farHas && (lastSide.current === 'there' || !stateRef.current[which].length)) far.dispatch(command.action);
      else dispatch(command.action);
      return;
    }
    if (command.id === 'imageBack' || command.id === 'imageNext') go(command.id === 'imageNext' ? 1 : -1);
    else if (command.kind === 'tool') {
      setMessage(null); // whatever was said was about something else
      if (command.writes) setCovered(false); // nobody draws on what they cannot see
      dispatch({ type: 'tool', tool: command.id, variant: variant ?? variantByKey({}, command.id) });
    } else if (command.id === 'peek') setCovered((now) => !now);
    else if (command.kind === 'action') dispatch(command.action);
    else if (command.id === 'capture') {
      const now = stateRef.current;
      const volumeImage = snapshotRef.current?.picture(560, 0.72)?.url ?? null;
      dispatch({
        type: 'add',
        object: {
          id: newId(), kind: 'keyview', planeId: null, points: [crosshairWorld(now)], label: '', locked: false,
          look: beside.active
            ? { ...lookOf(now), layout: now.volume.flat ? 'image' : 'mpr', compare: { exam: beside.exam.id, stacked: beside.stacked } }
            : { ...lookOf(now), splits: now.splits, volumeImage },
        },
      });
      setMessage(t.status.captured);
    } else if (command.id === 'regionCapture') {
      if (readOnly) {
        setMessage(t.readOnly);
      } else {
        setCaptureError('');
        setRegionCaptureActive((prev) => !prev);
      }
    } else setDialog(command.id);
  }, [focusMode, go, image?.seriesUid, readOnly, study?.id, study?.selectedSeriesUid]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (regionCaptureActive || captureDraft || event.defaultPrevented || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], .ws-report, .ws-menu')) return;
      const editing = isEditableEventTarget(event.target);
      const far = thereRef.current;
      if (event.key === 'Escape') {
        if (editing) event.target.blur();
        else if (focusMode && !stateRef.current.draft && !far?.state.draft) setFocusMode(false);
        else if (comparisonRef.current.nudging || comparisonRef.current.spotting) comparisonRef.current.rest();
        else if (far?.state.draft || (far?.state.selectedId && stateRef.current.tool === 'select')) far.dispatch({ type: 'cancel' });
        else dispatch({ type: 'cancel' });
        return;
      }
      if (editing && event.target.type !== 'range' && event.target.type !== 'checkbox') return;
      if (event.key === 'Enter' && FEWEST[stateRef.current.draft?.kind]) {
        event.preventDefault();
        dispatch({ type: 'finishDraft', id: newId() });
        return;
      }
      if (event.key === 'Enter' && FEWEST[far?.state.draft?.kind]) {
        event.preventDefault();
        far.dispatch({ type: 'finishDraft', id: newId() });
        return;
      }
      if (event.key === ' ' && !(event.target instanceof HTMLButtonElement) && event.target.type !== 'checkbox') {
        event.preventDefault();
        setSpaceHeld(true);
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !readOnly) {
        if (far?.state.selectedId && !stateRef.current.selectedId) { if (!far.readOnly) far.dispatch({ type: 'delete', id: far.state.selectedId }); }
        else dispatch({ type: 'delete', id: stateRef.current.selectedId });
        return;
      }
      const command = commandForEvent(event, { readOnly, canPlan, flat });
      if (command?.id === 'peek') { event.preventDefault(); setPeeking(true); return; }
      if (command) {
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
  }, [canPlan, flat, readOnly, run, regionCaptureActive, captureDraft, focusMode]);

  const closeDialog = useCallback(() => setDialog(null), []);
  const reviewWords = () => {
    closeDialog();
    if (!state.copilot) dispatch({ type: 'copilot' });
    requestAnimationFrame(() => {
      const group = [...document.querySelectorAll('#ws-copilot [data-review="report"]')].at(-1);
      if (!group) return;
      group.open = true;
      group.querySelector('summary').focus({ preventScroll: true });
      group.scrollIntoView({ block: 'start' });
    });
  };
  const closeMenu = useCallback(() => setMenu(null), []);
  // Moving the old plan over also answers the offer for good.
  const adopting = useRef(false);
  useEffect(() => {
    if (state.localPlan) adopting.current = true;
    else if (adopting.current && !plan.empty) settleLocalPlan(localPlanId);
  }, [localPlanId, plan.empty, state.localPlan]);

  const shared = { state, dispatch: dispatchHere, run, readOnly, canPlan };
  const compare = comparison.exams.length ? comparison : null;
  // Whatever a person can reach here, the assistant can: this is all it gets, as it is now.
  talk.sit({ ...shared, study, image, images, openImage, ready: notes.ready && plan.ready, covered, setCovered, dialog, setDialog, comparison, compare: comparison.exams.length > 0, other, there, saveScale, approval, report: () => wordsFor(study) });
  useEffect(() => () => talk.leave(image.key, stateRef.current.proposals), [image.key, talk]);
  const hint = (comparison.nudging && { name: t.compare.nudge, hint: t.compare.hint.nudge })
    || (comparison.spotting && { name: t.compare.spots, hint: t.compare.hint.spots(...nextSpot(comparison)) });
  // Pressed with the mouse, a button gives the keys back to the pictures: Space moves them again
  // instead of pressing it once more, and its name does not come up over them.
  const handBack = ({ detail }) => { if (detail > 0 && document.activeElement?.matches('.ws-tips button')) document.activeElement.blur(); };
  const shownHere = useMemo(() => (bare ? { ...state, hiddenIds: state.objects.map(({ id }) => id), crosshairVisible: showLines, bare } : state), [bare, showLines, state]);
  return (
    <div ref={alone} data-glass={state.glass} className={`ws${focusMode ? ' is-focused' : ''}`} onClick={handBack}>
      <WorkspaceTooltip root={alone} />
      <TopBar {...shared} study={study} save={save} approval={approval} focusMode={focusMode} onBack={onBack}>
        <PanelNavigation {...shared} navigation={navigation} compare={compare} approval={approval} />
      </TopBar>
      <ToolRail {...shared} state={shownHere} bare={bare} steps={steps} />
      <div className="ws-center">
        {comparing ? (
          <CompareStage
            here={{ state: shownHere, dispatch: dispatchHere, lut, readOnly, date: comparison.hereDate }}
            there={there}
            comparison={comparison}
            spaceHeld={spaceHeld}
            hover={hover}
            run={run}
            onMenu={setMenu}
            saveScale={saveScale}
            canPlan={canPlan}
          />
        ) : <Stage {...shared} state={shownHere} lut={lut} saveScale={saveScale} spaceHeld={spaceHeld} hover={hover} onMenu={setMenu} snapshotRef={snapshotRef} capturing={regionCaptureActive} />}
        {comparison.loaded && <OtherExam key={comparison.attached.id} exam={comparison.attached} volume={comparison.loaded} onChange={setOther} />}
        {strip}
        <StatusBar {...shared} compare={compare} focusMode={focusMode} waiting={plan.waiting} saveScale={saveScale} hover={hover} hint={hint} message={message} bare={bare} onShow={covered ? () => setCovered(false) : null} />
      </div>
      <SideRail {...shared} bare={bare} navigation={navigation} lut={lut} saveScale={saveScale} approval={approval} save={save} compare={compare} there={there} other={other} talk={talk} />
      {menu && <PlaceMenu {...shared} menu={menu} onClose={closeMenu} />}
      {dialog === 'palette' && <CommandPalette {...shared} onClose={closeDialog} />}
      {dialog === 'help' && <ShortcutHelp {...shared} onClose={closeDialog} />}
      {dialog === 'report' && <Report onReview={reviewWords} pendingWords={state.proposals.filter((o) => o.kind === 'words' && talk.get().turns.some((turn) => turn.about.includes(o.id))).length} study={study} state={state} comparison={comparison} far={far} instance={image.instance} saved={['saved', 'idle'].includes(save.status)} readOnly={readOnly} onClose={closeDialog} />}
      <RegionCaptureOverlay
        workstation
        aspectOnly
        active={regionCaptureActive}
        capturing={captureSaving}
        error={captureError}
        onCancel={() => { setRegionCaptureActive(false); setCaptureError(''); }}
        onCapture={(selection) => {
          try {
            const draft = captureRegion(alone.current, selection, state.volume, snapshotRef.current, comparing);
            setCaptureError('');
            setCaptureDraft(draft);
            setRegionCaptureActive(false);
          } catch (error) {
            setCaptureError(error.message === t.regionCapture.empty ? error.message : t.regionCapture.failed);
          }
        }}
      />
      <CaptureCaseModal
        workstation
        glass={state.glass}
        open={Boolean(captureDraft)}
        captureDraft={captureDraft}
        saving={captureSaving}
        error={captureError}
        onClose={() => { if (!captureSaving) { setCaptureDraft(null); setCaptureError(''); } }}
        onConfirm={async ({ title, createCase, caseId }) => {
          if (!captureDraft || !study?.id || readOnly || captureSaving) return;
          if (!captureDraft.captureMode) {
            const link = document.createElement('a');
            link.download = `${title}.png`;
            link.href = captureDraft.previewUrl;
            link.click();
            setCaptureDraft(null);
            return;
          }
          setCaptureSaving(true);
          setCaptureError('');
          try {
            await createStudyCapture({
              studyId: study.id, seriesUid: image?.seriesUid || study.selectedSeriesUid,
              imageBlob: await captureDraft.toBlob(), title, createCase, caseId,
              captureMode: captureDraft.captureMode, pixelSpacingMm: captureDraft.pixelSpacingMm,
              provenance: captureDraft.provenance, radiographType: captureDraft.radiographType,
            });
            setCaptureDraft(null);
            setMessage(t.regionCapture.saved);
          } catch (error) {
            setCaptureError(error.message || t.regionCapture.saveFailed);
          } finally {
            setCaptureSaving(false);
          }
        }}
      />
    </div>
  );
}

/** Tools that bring the panoramic layout with them. */
const ALONE = new Set(['arch', 'nerve', 'implant', 'joint']);

const nextSpot = ({ spots: { here, there }, date, hereDate }) => {
  const mine = here.length <= there.length;
  return [Math.min(here.length, there.length) + 1, mine ? hereDate : date];
};

/** What leaves something selected, so its bar comes up. */
const CHOOSES = new Set(['select', 'draftPoint', 'drawn', 'finishDraft', 'dragStart', 'focus', 'nervePoint', 'segmentSeed']);

/** What the other examination may change by itself; everything else is about how both are shown. */
const ITS_OWN = new Set(['draftPoint', 'drawn', 'finishDraft', 'dragStart', 'dragPoint', 'dragEnd', 'update', 'delete', 'toggleHidden', 'select', 'cancel', 'undo', 'redo']);

/**
 * The other examination as the pictures see it: its own drawings and greys, with the tool,
 * the window and the way of looking of the one that is open.
 */
function useOtherSide({ other, comparison, state, dispatch, presets, bare, showLines }) {
  const { tool, variants, keepTool, window: win } = state;
  const { back, date } = comparison;
  const hand = useMemo(() => ({ tool, variants, keepTool }), [keepTool, tool, variants]);
  const window = useMemo(() => (other ? windowAcross(win, presets, other.presets) : null), [other?.presets, presets, win]); // eslint-disable-line react-hooks/exhaustive-deps
  const lut = useMemo(() => (other ? buildWindowLut(other.state.volume, window) : null), [other?.state.volume.data, window]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef(null);
  latest.current = { other, hand, back };

  const act = useCallback((action) => {
    const { other: far, hand: held, back: home } = latest.current;
    if (!far) return;
    if (action.type === 'window') { dispatch({ ...action, patch: windowAcross(action.patch, far.presets, presets) }); return; }
    if (action.type === 'focus') {
      const object = [...far.state.objects, ...far.state.proposals].find(({ id }) => id === action.id);
      if (object && home) dispatch({ type: 'lookAt', point: through(home, placeOf(object)) });
      return;
    }
    if (action.type === 'stopDrawing') { far.dispatch(action); dispatch(action); return; }
    if (!ITS_OWN.has(action.type)) { dispatch(action); return; }
    if (CHOOSES.has(action.type) && action.id) dispatch({ type: 'select', id: null });
    far.dispatch({ ...action, hand: held });
    // Something finished frees the hand, and the hand is shared.
    const next = workspaceReducer({ ...far.state, ...held }, action);
    if (next.tool !== held.tool) dispatch({ type: 'tool', tool: next.tool, stay: true });
  }, [dispatch, presets]);
  const release = useCallback(() => { const { other: far } = latest.current; if (far?.state.selectedId) far.dispatch({ type: 'select', id: null }); }, []);

  return useMemo(() => {
    if (!other) return null;
    const { objects, hiddenIds } = other.state;
    return {
      state: { ...other.state, ...hand, window, crosshairVisible: showLines, bare, layout: 'mpr', hiddenIds: bare ? objects.map(({ id }) => id) : hiddenIds },
      dispatch: act,
      release,
      lut,
      readOnly: other.readOnly,
      date,
    };
  }, [act, bare, showLines, date, hand, lut, other?.readOnly, other?.state, release, window]); // eslint-disable-line react-hooks/exhaustive-deps
}
