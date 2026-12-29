import { useEffect, useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import { createWorkspaceState, workspaceReducer } from '../state/workspaceState.mjs';
import { buildWindowPresets } from '../volume/windowing.mjs';
import useStoredObjects from '../useStoredObjects';
import useStoredPlan from '../useStoredPlan';

/** The hand is shared: which tool it holds is known to the examination that is open. */
const reducer = (state, { hand, ...action }) => workspaceReducer(hand ? { ...state, ...hand } : state, action);

/**
 * What was drawn on the other examination, with its own history and saved with its own
 * study. Shows nothing itself; it hands its state to whoever does. Its implants and canals
 * are only looked at: they are planned with that examination open.
 */
export default function OtherExam({ exam, volume, onChange }) {
  const presets = useMemo(() => buildWindowPresets(volume), [volume]);
  const [state, dispatch] = useReducer(reducer, null, () => createWorkspaceState({ volume, presets, initialSliceIndex: exam.image.initialSliceIndex }));
  const { study } = exam;
  const planOnly = useMemo(() => ({ ...study, readOnly: true }), [study]);
  const { status, ready, retry } = useStoredObjects({ study, volume: state.volume, instance: exam.image.instance, objects: state.objects, dispatch });
  const plan = useStoredPlan({ study: planOnly, seriesUid: volume.calibrationKey || volume.seriesUid, volume: state.volume, objects: state.objects, dragging: state.dragging, dispatch });
  const retryRef = useRef(retry);
  retryRef.current = retry;
  const readOnly = Boolean(study.readOnly);
  useLayoutEffect(() => {
    onChange({ id: exam.id, state, dispatch, presets, status, ready: ready && plan.ready, retry: () => retryRef.current(), readOnly });
  }, [exam.id, onChange, plan.ready, presets, readOnly, ready, state, status]);
  useEffect(() => () => onChange(null), [onChange]);
  return null;
}
