/**
 * Serialized optimistic-concurrency sync controller for implant & nerve plans.
 * Ensures only one save is in-flight at a time, queues rapid edits without self-conflict,
 * and halts autosave on HTTP 409 conflict until the user explicitly reloads.
 */
export function createImplantSyncController({ saveFn, onStateChange }) {
  let version = 0;
  let inFlight = false;
  let conflictLocked = false;
  let dirty = false;
  let pendingPayload = null;
  let activeKey = null;

  const emit = (state, extra = {}) => {
    onStateChange?.({ state, version, dirty, conflictLocked, ...extra });
  };

  const reset = ({ key, initialVersion = 0, initialState = 'idle' }) => {
    activeKey = key;
    version = Number(initialVersion || 0);
    inFlight = false;
    conflictLocked = false;
    dirty = false;
    pendingPayload = null;
    emit(initialState);
  };

  const flushNext = async () => {
    if (inFlight || conflictLocked || !pendingPayload) return;
    const job = pendingPayload;
    pendingPayload = null;
    inFlight = true;
    emit('saving');
    try {
      const res = await saveFn({
        ...job,
        expectedVersion: version,
      });
      if (job.key !== activeKey) {
        inFlight = false;
        return;
      }
      version = Number(res?.version ?? version + 1);
      inFlight = false;
      if (!pendingPayload) {
        dirty = false;
        emit('saved');
      } else {
        await flushNext();
      }
    } catch (err) {
      inFlight = false;
      if (job.key !== activeKey) return;
      if (err?.status === 409 || err?.response?.status === 409) {
        conflictLocked = true;
        pendingPayload = null;
        emit('conflict');
      } else {
        emit('failed');
      }
    }
  };

  const enqueueSave = (payload) => {
    if (conflictLocked || payload.key !== activeKey) return;
    dirty = true;
    pendingPayload = payload;
    if (!inFlight) {
      flushNext();
    }
  };

  const getSnapshot = () => ({
    activeKey,
    version,
    inFlight,
    conflictLocked,
    dirty,
    hasPending: !!pendingPayload,
  });

  return { reset, enqueueSave, flushNext, getSnapshot };
}
