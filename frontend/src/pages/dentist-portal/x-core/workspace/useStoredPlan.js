import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { http } from '../../../../utils/httpClient';
import { createImplantSyncController } from '../utils/implantSync.mjs';
import { fromStoredPlan, toStoredPlan, unreadIn } from './state/plan.mjs';

const KINDS = ['implant', 'nerve'];
const WAIT_MS = 400;
const NOTHING = Object.freeze({ implants: [], nerve_canals: [] });
const joined = (plan, unread) => ({ implants: [...plan.implants, ...unread.implants], nerve_canals: [...plan.nerve_canals, ...unread.nerve_canals] });

/**
 * Implants and canals live in the study's versioned plan. Saving sends the version it
 * started from; if someone else saved in between, nothing is overwritten and the person
 * is asked to reload. A plan that could not be read is never saved over, and an entry that
 * cannot be drawn here is sent back untouched.
 */
export default function useStoredPlan({ study, seriesUid, volume, objects, dragging, dispatch }) {
  const { flat = false } = volume;
  const [phase, setPhase] = useState('loading');
  const [readOnly, setReadOnly] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [unread, setUnread] = useState(NOTHING);
  const savedRef = useRef(null);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const mm = flat ? volume.scale?.mm[0] ?? null : null;
  const readAtRef = useRef(null); // the scale the plan was read with
  const url = `/x-core/studies/${study.id}/implant-plan`;
  const stored = /^\d+$/.test(String(study.id ?? ''));

  const sync = useMemo(() => createImplantSyncController({
    saveFn: async ({ plan, expectedVersion }) => {
      const { data } = await http.put(url, { series_uid: seriesUid, ...plan, expected_version: expectedVersion });
      const byId = new Map([...data.implants, ...data.nerveCanals]
        .filter(item => item.id != null && item.collaboration)
        .map(item => [String(item.id), item.collaboration]));
      if (byId.size) dispatch({ type: 'collaboration', byId });
      return data;
    },
    onStateChange: ({ state }) => setPhase((now) => (now === 'loading' && state === 'idle' ? now : state)),
  }), [dispatch, seriesUid, url]);

  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    if (!stored) { setPhase('idle'); return undefined; }
    http.get(url, { params: { series_uid: seriesUid } })
      .then(({ data }) => {
        if (cancelled) return;
        const now = volumeRef.current;
        const found = fromStoredPlan(data, now);
        const left = unreadIn(data, found);
        readAtRef.current = now.scale?.mm[0] ?? null;
        savedRef.current = JSON.stringify(joined(toStoredPlan(found, { flat }), left));
        setUnread(left);
        sync.reset({ key: seriesUid, initialVersion: data.version });
        dispatch({ type: 'hydrate', kinds: KINDS, objects: found });
        setReadOnly(Boolean(data.readOnly || study.readOnly));
        setPhase('idle');
      })
      .catch((error) => {
        if (cancelled) return;
        // Shared without the plan: there is nothing to show and nothing to save.
        setReadOnly(true);
        setPhase([401, 403, 404].includes(error.response?.status) ? 'idle' : 'unread');
      });
    return () => { cancelled = true; };
  }, [attempt, dispatch, flat, seriesUid, stored, study.readOnly, sync, url]);

  const plan = useMemo(() => joined(toStoredPlan(objects, { flat }), unread), [flat, objects, unread]);
  const text = useMemo(() => JSON.stringify(plan), [plan]);
  const pending = savedRef.current !== null && text !== savedRef.current && !readOnly;
  const push = useCallback(() => {
    if (savedRef.current === null || savedRef.current === text || readOnly) return;
    savedRef.current = text;
    sync.enqueueSave({ key: seriesUid, plan });
  }, [plan, readOnly, seriesUid, sync, text]);
  const pushRef = useRef(push);
  pushRef.current = push;

  useEffect(() => {
    if (!pending || dragging) return undefined;
    const timer = setTimeout(push, WAIT_MS);
    return () => clearTimeout(timer);
  }, [dragging, pending, push]);
  useEffect(() => () => pushRef.current(), []);

  const unsaved = pending || phase === 'saving' || phase === 'failed';
  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = (event) => { pushRef.current(); event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  // An implant that waited for a scale can be drawn as soon as the picture has one.
  const waiting = unread.implants.length;
  useEffect(() => {
    if (waiting && mm && readAtRef.current !== mm && !pending && !dragging && ['idle', 'saved'].includes(phase)) reload();
  }, [dragging, mm, pending, phase, reload, waiting]);
  const retry = useCallback(() => {
    if (phase === 'unread') reload();
    else { savedRef.current = ''; pushRef.current(); }
  }, [phase, reload]);
  return { empty: phase !== 'loading' && phase !== 'unread' && !plan.implants.length && !plan.nerve_canals.length, phase: pending ? 'saving' : phase, ready: phase !== 'loading', readOnly, retry, reload, waiting };
}
