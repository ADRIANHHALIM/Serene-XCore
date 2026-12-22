// One instance per mounted resource. A reset invalidates every outstanding callback.
export function createImplantSyncController({ saveFn, readFn, onStateChange, delay = 0 }) {
  let generation = 0, activeKey, version, timer, pending, inFlight, state, readOnly;
  const getSnapshot = () => ({
    activeKey, version, state, inFlight, dirty: Boolean(pending || inFlight),
    conflictLocked: state === 'conflict', hasPending: Boolean(pending),
  });
  function emit(next) {
    state = next;
    onStateChange?.(getSnapshot());
  }
  function reset({ key, initialVersion = 0, initialState = 'idle', locked = false }) {
    generation++;
    clearTimeout(timer);
    activeKey = key;
    version = initialVersion;
    pending = null;
    inFlight = false;
    readOnly = locked;
    emit(initialState);
  }
  function fail(error, job) {
    inFlight = false;
    pending ??= job;
    const code = error?.response?.status ?? error?.status;
    if (code === 401 || code === 403) {
      pending = null;
      readOnly = true;
      emit('denied');
    } else emit(code === 409 ? 'conflict' : 'failed');
  }
  async function flushNext(keepalive = false) {
    if (readOnly || inFlight || !pending || state !== 'saving') return;
    clearTimeout(timer);
    const id = generation;
    const job = pending;
    pending = null;
    inFlight = true;
    try {
      const result = await saveFn({ ...job, expectedVersion: version }, keepalive);
      if (id !== generation) return;
      if (!Number.isSafeInteger(result?.version) || result.version !== version + 1)
        throw Error('Unconfirmed plan version');
      version = result.version;
      inFlight = false;
      emit(pending ? 'saving' : 'saved');
      if (pending) await flushNext(keepalive);
    } catch (error) {
      if (id === generation) fail(error, job);
    }
  }
  function enqueueSave(job) {
    if (readOnly || job.key !== activeKey || state === 'conflict') return;
    pending = job;
    if (state === 'failed') return;
    emit('saving');
    clearTimeout(timer);
    if (delay) timer = setTimeout(flushNext, delay);
    else void flushNext();
  }
  async function retry() {
    if (inFlight || !pending || state !== 'failed') return;
    const id = generation;
    inFlight = true;
    try {
      const plan = await readFn();
      if (id !== generation) return;
      if (plan.readOnly) throw { status: 403 };
      if (plan.version !== version) throw { status: 409 };
      inFlight = false;
      emit('saving');
      await flushNext();
    } catch (error) {
      if (id === generation) fail(error);
    }
  }
  return { reset, enqueueSave, flushNext, retry, getSnapshot };
}
