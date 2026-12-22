import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { http } from '../../../../utils/httpClient';
import { createImplantSyncController } from '../utils/implantSync.mjs';
import { fromStoredPlan, toStoredPlan } from './state/plan.mjs';

const KINDS = ['implant', 'nerve'];
const WAIT_MS = 400;

/**
 * Implants and canals live in the study's versioned plan. Saving sends the version it
 * started from; if someone else saved in between, nothing is overwritten and the person
 * is asked to reload. A plan that could not be read is never saved over.
 */
export default function useStoredPlan({ study, seriesUid, flat = false, objects, dragging, dispatch }) {
  const [phase, setPhase] = useState('loading');
  const [readOnly, setReadOnly] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const savedRef = useRef(null);
  const url = `/x-core/studies/${study.id}/implant-plan`;
  const stored = /^\d+$/.test(String(study.id ?? ''));

  const sync = useMemo(() => createImplantSyncController({
    saveFn: async ({ plan, expectedVersion }) => {
      const { data } = await http.put(url, { series_uid: seriesUid, ...plan, expected_version: expectedVersion });
      return data;
    },
    onStateChange: ({ state }) => setPhase((now) => (now === 'loading' && state === 'idle' ? now : state)),
  }), [seriesUid, url]);

  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    if (!stored) { setPhase('idle'); return undefined; }
    http.get(url, { params: { series_uid: seriesUid } })
      .then(({ data }) => {
        if (cancelled) return;
        const found = fromStoredPlan(data);
        savedRef.current = JSON.stringify(toStoredPlan(found, { flat }));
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

  const plan = useMemo(() => toStoredPlan(objects, { flat }), [flat, objects]);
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
  const retry = useCallback(() => {
    if (phase === 'unread') reload();
    else { savedRef.current = ''; pushRef.current(); }
  }, [phase, reload]);
  return { empty: phase !== 'loading' && phase !== 'unread' && !plan.implants.length && !plan.nerve_canals.length, phase: pending ? 'saving' : phase, readOnly, retry, reload };
}
