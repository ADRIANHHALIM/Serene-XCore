import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  loadStudyAnnotations,
  normalizeAnnotationForPersistence,
  saveStudyAnnotations,
} from '../utils/annotationApi';
import {
  DRAFT_VERSION,
  OLD_DRAFT_VERSION,
  buildAnnotationDraftBackup,
  decisionSignature,
  getDeletedAnnotationIds,
  mergeAnnotationDraft,
  originAfterSave,
  readAnnotationDraftBackup,
  signaturesOf,
  withSent,
} from '../utils/annotationPersistence.mjs';

const SAVE_DEBOUNCE_MS = 500;
const CACHE_VERSION = 1;
const EMPTY_CLINICAL_RECORDS = [];

const studyIdForApi = (study) => {
  if (!study) return '';
  const candidate = study.id ?? '';
  return /^\d+$/.test(String(candidate)) ? String(candidate) : '';
};

const studyKeyForStorage = (study) => {
  if (!study || study.readOnly) return '';
  return String(study.id || study.folderName || study.studyKey || study.originalName || '').trim();
};

const defaultIsClinicalRecord = (record) => (
  record?.type === 'measurement'
  || record?.annotation_type === 'measurement'
  || record?.metadata?.clinical_record_type === 'measurement'
);

export default function usePersistentAnnotations({
  study,
  seriesUid,
  viewerType,
  annotations,
  setAnnotations,
  clinicalRecords = EMPTY_CLINICAL_RECORDS,
  onHydrateClinicalRecords = null,
  onSavedClinicalRecords = null,
  isClinicalRecord = defaultIsClinicalRecord,
  enabled,
  scope = {},
}) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  // A change is on its way as soon as it is made, not only once its request has left.
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState(null);
  const [hydrated, setHydrated] = useState(false);
  const hydratedRef = useRef(false);
  const loadKeyRef = useRef('');
  const saveTimerRef = useRef(null);
  const scopeRef = useRef(scope);
  // Shown here at some time, and on the server: missing now, they were deleted here.
  const knownIdsRef = useRef(new Set());
  const [adoptedRevision, setAdoptedRevision] = useState(0);
  const shownRevisionRef = useRef(0);
  // The version of the last change when server state was taken in, or null when what was
  // taken in is a draft the server does not have yet.
  const adoptedVersionRef = useRef(null);
  // Loaded state is on its way to a render. Until it is shown, the refs below hold what was
  // there before it, and saving that would delete everything that was loaded.
  const hydratingRef = useRef(false);
  const savedVersionRef = useRef(0);
  // What the records on screen are based on. A draft carries it along, to tell later what
  // was changed here from what somebody else did.
  const originRef = useRef({ base: {}, sent: {} });
  // The server could not be read: what is shown has to be compared with it before a save.
  const unreadRef = useRef(false);
  // By id, the forms in which a record was last known to be the same here and on the server.
  // A record that matches none of them was added or changed here.
  const settledRef = useRef(new Map());
  const settledSignaturesRef = useRef({ scope: null, of: new WeakMap() });
  // Sent without an answer, or restored from a draft: to be sent however it looks. Null while
  // it is not known which records those are.
  const unsettledRef = useRef(new Set());
  // Records are rewritten when they are shown. How the loaded ones came out is not an edit.
  const shownRef = useRef(null);
  const flushRef = useRef(() => Promise.resolve(null));
  const saveQueueRef = useRef(Promise.resolve());
  const changeVersionRef = useRef(0);
  const localWriteTimerRef = useRef(null);
  const annotationsRef = useRef(annotations);
  const clinicalRecordsRef = useRef(clinicalRecords);
  const foreignRef = useRef([]);
  const lastAnnotationsRef = useRef(annotations);
  const lastClinicalRecordsRef = useRef(clinicalRecords);
  const lastAnnotationHashRef = useRef('');
  const studyId = studyIdForApi(study);
  const canSaveToApi = Boolean(studyId && !study?.readOnly);
  const storageStudyKey = studyKeyForStorage(study);
  const instanceKey = scope?.source_instance_key
    || scope?.sourceInstanceKey
    || [
      scope?.sop_instance_uid || scope?.sopInstanceUid || '',
      scope?.frame_index ?? scope?.frameIndex ?? '',
      scope?.image_index ?? scope?.imageIndex ?? '',
    ].filter((part) => part !== '' && part !== null && part !== undefined).join(':')
    || '';
  const loadKey = `${storageStudyKey || studyId}__${seriesUid || ''}__${viewerType || ''}__${instanceKey}`;
  const draftStorageKey = storageStudyKey && seriesUid && viewerType
    ? `xcore.annotationDraft.${storageStudyKey}.${seriesUid}.${viewerType}.${instanceKey}`
    : '';
  const cacheStorageKey = storageStudyKey && seriesUid && viewerType
    ? `xcore.annotations.${storageStudyKey}.${seriesUid}.${viewerType}.${instanceKey}`
    : '';
  const persistedItems = useMemo(() => [
    ...(Array.isArray(annotations) ? annotations : []),
    ...(Array.isArray(clinicalRecords) ? clinicalRecords : []),
  ], [annotations, clinicalRecords]);
  const annotationHash = useMemo(() => (
    (persistedItems || []).map((annotation) => {
      const coordinatesPayload = JSON.stringify(annotation?.coordinates || {});
      const metadataPayload = JSON.stringify(annotation?.metadata || {});
      return `${annotation?.id || ''}:${annotation?.review_status || ''}:${annotation?.type || annotation?.annotation_type || ''}:${annotation?.label || ''}:${annotation?.color || ''}:${coordinatesPayload}:${metadataPayload}`;
    }).join('|')
  ), [persistedItems]);

  // What the render that shows server state changes is not an edit. This is settled here and
  // not in an effect: the page can be closed between the two.
  const versionBefore = changeVersionRef.current;
  const showsAdopted = shownRevisionRef.current !== adoptedRevision;
  const nothingToSave = showsAdopted && adoptedVersionRef.current === versionBefore;
  if (showsAdopted) {
    shownRevisionRef.current = adoptedRevision;
    hydratingRef.current = false;
  }
  if (lastAnnotationsRef.current !== annotations || lastClinicalRecordsRef.current !== clinicalRecords) {
    annotationsRef.current = annotations;
    clinicalRecordsRef.current = clinicalRecords;
    lastAnnotationsRef.current = annotations;
    lastClinicalRecordsRef.current = clinicalRecords;
    if (hydratedRef.current && lastAnnotationHashRef.current !== annotationHash) {
      changeVersionRef.current += 1;
    }
    lastAnnotationHashRef.current = annotationHash;
  }
  // A draft can differ from the server in nothing but a deletion, which shows no difference here.
  if (showsAdopted && adoptedVersionRef.current === null && versionBefore === changeVersionRef.current) changeVersionRef.current += 1;
  if (showsAdopted && shownRef.current === 'next') shownRef.current = [annotations, clinicalRecords];
  if (nothingToSave) savedVersionRef.current = changeVersionRef.current;

  // Marks state that is about to be set as what the server already has, so that showing it
  // does not save it back. An edit made before it is shown is still saved.
  const adoptState = useCallback((fromServer) => {
    adoptedVersionRef.current = fromServer ? changeVersionRef.current : null;
    setAdoptedRevision((value) => value + 1);
  }, []);

  const hydratePersistedItems = useCallback((items, fromServer) => {
    hydratingRef.current = true;
    shownRef.current = 'next';
    adoptState(fromServer);
    // The older viewers do not know workspace records. A record that is loaded and then
    // missing from a save counts as deleted, so they are set aside and saved back as is.
    const isForeign = (item) => isClinicalRecord === defaultIsClinicalRecord && item?.metadata?.record_schema === 'workspace/1';
    foreignRef.current = (Array.isArray(items) ? items : []).filter(isForeign);
    const normalizedItems = (Array.isArray(items) ? items : []).filter((item) => !isForeign(item));
    const nextClinicalRecords = [];
    const nextAnnotations = [];

    normalizedItems.forEach((item) => {
      if (isClinicalRecord?.(item)) {
        nextClinicalRecords.push(item);
      } else {
        nextAnnotations.push(item);
      }
    });

    setAnnotations(nextAnnotations);
    onHydrateClinicalRecords?.(nextClinicalRecords);
  }, [adoptState, isClinicalRecord, onHydrateClinicalRecords, setAnnotations]);

  const readDraftBackup = useCallback(() => {
    if (!draftStorageKey || typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(draftStorageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return readAnnotationDraftBackup(parsed, DRAFT_VERSION, OLD_DRAFT_VERSION);
    } catch (draftError) {
      console.warn('[X-Core] Annotation draft read failed:', draftError);
      return null;
    }
  }, [draftStorageKey]);

  const readLocalCache = useCallback(() => {
    if (!cacheStorageKey || typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(cacheStorageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return readAnnotationDraftBackup(parsed, CACHE_VERSION);
    } catch (cacheError) {
      console.warn('[X-Core] Annotation cache read failed:', cacheError);
      return null;
    }
  }, [cacheStorageKey]);

  const writeLocalCache = useCallback((annotationsToCache, deletedAnnotationIds = []) => {
    if (!cacheStorageKey || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(cacheStorageKey, JSON.stringify(buildAnnotationDraftBackup({
        version: CACHE_VERSION,
        annotations: Array.isArray(annotationsToCache) ? annotationsToCache : [],
        deletedAnnotationIds,
      })));
    } catch (cacheError) {
      console.warn('[X-Core] Annotation cache write failed:', cacheError);
    }
  }, [cacheStorageKey]);

  const writeDraftBackup = useCallback((snapshot) => {
    if (!draftStorageKey || typeof window === 'undefined' || !snapshot) return;
    try {
      window.localStorage.setItem(draftStorageKey, JSON.stringify(buildAnnotationDraftBackup({
        version: DRAFT_VERSION,
        annotations: snapshot.annotations,
        deletedAnnotationIds: snapshot.deletedAnnotationIds,
        origin: snapshot.origin,
        changedAnnotationIds: snapshot.changedAnnotationIds,
      })));
    } catch (draftError) {
      console.warn('[X-Core] Annotation draft write failed:', draftError);
    }
  }, [draftStorageKey]);

  const clearDraftBackup = useCallback(() => {
    if (!draftStorageKey || typeof window === 'undefined') return;
    try {
      window.localStorage.removeItem(draftStorageKey);
    } catch (draftError) {
      console.warn('[X-Core] Annotation draft cleanup failed:', draftError);
    }
  }, [draftStorageKey]);

  const cancelScheduledLocalWrite = useCallback(() => {
    if (!localWriteTimerRef.current || typeof window === 'undefined') return;
    const { id, type } = localWriteTimerRef.current;
    if (type === 'idle' && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(id);
    } else {
      window.clearTimeout(id);
    }
    localWriteTimerRef.current = null;
  }, []);

  const scheduleLocalSnapshotWrite = useCallback((snapshot) => {
    if (!snapshot || typeof window === 'undefined') return;
    cancelScheduledLocalWrite();
    const writeSnapshot = () => {
      localWriteTimerRef.current = null;
      writeDraftBackup(snapshot);
      writeLocalCache(snapshot.annotations, snapshot.deletedAnnotationIds);
    };

    if (typeof window.requestIdleCallback === 'function') {
      localWriteTimerRef.current = {
        id: window.requestIdleCallback(writeSnapshot, { timeout: 1000 }),
        type: 'idle',
      };
      return;
    }

    localWriteTimerRef.current = {
      id: window.setTimeout(writeSnapshot, 0),
      type: 'timeout',
    };
  }, [cancelScheduledLocalWrite, writeDraftBackup, writeLocalCache]);

  const buildSaveSnapshot = useCallback(() => {
    if (!seriesUid || !viewerType) return null;
    const itemsToPersist = [
      ...foreignRef.current,
      ...(Array.isArray(annotationsRef.current) ? annotationsRef.current : []),
      ...(Array.isArray(clinicalRecordsRef.current) ? clinicalRecordsRef.current : []),
    ];
    const normalize = (annotation) => normalizeAnnotationForPersistence(annotation, {
      ...scopeRef.current,
      seriesUid,
      viewerType,
    });
    const normalized = itemsToPersist.map(normalize);
    const settled = settledRef.current;
    if (Array.isArray(shownRef.current)) {
      shownRef.current.flat().filter((item) => settled.has(item?.id)).forEach((item) => {
        settled.get(item.id).push(item);
        knownIdsRef.current.add(item.id);
      });
      shownRef.current = null;
    }
    // Only what was on screen can be deleted here. A viewer leaves out what it cannot show.
    normalized.forEach(({ id }) => { if (settled.has(id)) knownIdsRef.current.add(id); });
    const unsettled = unsettledRef.current;
    const isChanged = (annotation) => {
      if (unsettled.has(annotation.id) || !settled.has(annotation.id)) return true;
      const signature = decisionSignature(annotation);
      return !settled.get(annotation.id).some((form) => {
        // While something is dragged this runs again and again; these do not change.
        const known = settledSignaturesRef.current;
        if (known.scope !== scopeRef.current) { known.scope = scopeRef.current; known.of = new WeakMap(); }
        if (!known.of.has(form)) known.of.set(form, decisionSignature(normalize(form)));
        return known.of.get(form) === signature;
      });
    };
    return {
      annotations: normalized,
      changedAnnotationIds: unsettled ? normalized.filter(isChanged).map(({ id }) => id) : undefined,
      deletedAnnotationIds: getDeletedAnnotationIds(new Set([...knownIdsRef.current, ...(unsettled || [])].filter(Boolean)), normalized),
      changeVersion: changeVersionRef.current,
      origin: originRef.current,
    };
  }, [seriesUid, viewerType]);

  /** Shows what the server has, with what this browser has not sent yet on top. */
  const takeServerRows = useCallback((rows, draft) => {
    const normalize = (annotation) => normalizeAnnotationForPersistence(annotation, {
      ...scopeRef.current,
      seriesUid,
      viewerType,
    });
    const serverAnnotations = rows.map(normalize);
    const signatures = signaturesOf(rows);
    const merged = draft
      ? mergeAnnotationDraft({ draft: { ...draft, annotations: draft.annotations.map(normalize) }, server: serverAnnotations, signatures })
      : { annotations: serverAnnotations, mine: [], removed: [], pending: false };
    originRef.current = { base: signatures, sent: {} };
    unreadRef.current = false;
    knownIdsRef.current = new Set();
    unsettledRef.current = new Set([...merged.mine, ...merged.removed]);
    settledRef.current = new Map(serverAnnotations.filter(({ id }) => !unsettledRef.current.has(id)).map((row) => [row.id, [row]]));
    hydratePersistedItems(merged.annotations, !merged.pending);
    writeLocalCache(serverAnnotations, []);
    if (!merged.pending) clearDraftBackup();
    return merged;
  }, [clearDraftBackup, hydratePersistedItems, seriesUid, viewerType, writeLocalCache]);

  const flushPendingSave = useCallback((options = {}) => {
    if (!enabled || !canSaveToApi || !seriesUid || !viewerType || !hydratedRef.current || hydratingRef.current) {
      return Promise.resolve(null);
    }

    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    // The page may be gone before an older save is answered and this one can leave.
    const leaves = ({ changedAnnotationIds: changed, deletedAnnotationIds: deleted }) => !changed || changed.length + deleted.length > 0;
    if (options.keepalive) {
      const left = buildSaveSnapshot();
      if (left && leaves(left)) writeDraftBackup(left);
    }

    const queuedSave = saveQueueRef.current.catch(() => null).then(async () => {
      // Another image is open by now, and so is what the refs hold. This edit is in its draft.
      if (loadKeyRef.current !== loadKey) return null;
      // Build after older saves complete so this request carries the latest revision.
      let snapshot = buildSaveSnapshot();
      if (!snapshot) return null;
      cancelScheduledLocalWrite();
      if (!unreadRef.current && !leaves(snapshot)) {
        // Only something that follows from other things is different, or nothing at all.
        savedVersionRef.current = snapshot.changeVersion;
        clearDraftBackup();
        if (!options.silent) setError(null);
        return null;
      }
      // Only what was added or changed here. The rest may have been changed elsewhere since.
      let outgoing = null;
      const markSent = () => {
        const changed = new Set(snapshot.changedAnnotationIds);
        outgoing = { annotations: snapshot.annotations.filter(({ id }) => changed.has(id)), deletedAnnotationIds: snapshot.deletedAnnotationIds };
        originRef.current = withSent(originRef.current, outgoing);
        snapshot.origin = originRef.current;
        // Until the answer is in, the server may have it or not.
        unsettledRef.current = new Set([...unsettledRef.current, ...changed, ...outgoing.deletedAnnotationIds]);
      };
      if (!unreadRef.current) markSent();
      writeDraftBackup(snapshot);
      writeLocalCache(snapshot.annotations, snapshot.deletedAnnotationIds);

      if (!options.silent) {
        setSaving(true);
        setError(null);
      }

      const saveSnapshot = (annotationsToSave) => saveStudyAnnotations(studyId, {
          seriesUid,
          viewerType,
          ...scopeRef.current,
          annotations: annotationsToSave,
          deletedAnnotationIds: outgoing.deletedAnnotationIds,
        }, { keepalive: options.keepalive });

      try {
        if (unreadRef.current) {
          // There is no time to compare while the page closes. The draft is compared next time.
          if (options.keepalive) return null;
          const rows = await loadStudyAnnotations(studyId, { seriesUid, viewerType, ...scopeRef.current });
          if (loadKeyRef.current !== loadKey) return null;
          const { annotations: compared, mine, removed, pending } = takeServerRows(rows, buildSaveSnapshot());
          if (!pending) return { annotations: rows };
          snapshot = {
            annotations: compared,
            changedAnnotationIds: mine,
            deletedAnnotationIds: removed,
            // Never the latest: showing it counts as a change, and the save after that settles it.
            changeVersion: null,
          };
          markSent();
          writeDraftBackup(snapshot);
        }
        let payload;
        try {
          payload = await saveSnapshot(outgoing.annotations);
        } catch (saveError) {
          // A debounced save and an explicit report capture can observe different
          // updated_at values. Rebase once on the authoritative server revision,
          // then retry the same local edit. We deliberately do not retry forever.
          if (saveError?.status !== 409) throw saveError;

          const currentRows = await loadStudyAnnotations(studyId, {
            seriesUid,
            viewerType,
            ...scopeRef.current,
          });
          const currentById = new Map((currentRows || []).map((row) => [row.id, row]));
          const rebasedAnnotations = outgoing.annotations.map((annotation) => {
            const current = currentById.get(annotation.id);
            return current?.updated_at
              ? { ...annotation, updated_at: current.updated_at }
              : annotation;
          });
          payload = await saveSnapshot(rebasedAnnotations);
        }
        if (loadKeyRef.current !== loadKey) return payload;
        const savedAnnotations = Array.isArray(payload?.annotations) ? payload.annotations : snapshot.annotations;
        // Only what was sent. The answer also has what others added or changed meanwhile, which is
        // not on this screen: taken as known, it would count as deleted or changed here.
        const answered = new Map((payload?.annotations || []).map((row) => [row.id, row]));
        const isSent = new Set(outgoing.annotations.map(({ id }) => id));
        onSavedClinicalRecords?.([...answered.values()].filter(row => isSent.has(row.id) && isClinicalRecord?.(row)));
        outgoing.annotations.filter(({ id }) => id).forEach((annotation) => {
          knownIdsRef.current.add(annotation.id);
          settledRef.current.set(annotation.id, [annotation, answered.get(annotation.id)].filter(Boolean));
        });
        outgoing.deletedAnnotationIds.forEach((id) => {
          knownIdsRef.current.delete(id);
          settledRef.current.delete(id);
        });
        unsettledRef.current = new Set([...unsettledRef.current].filter((id) => !isSent.has(id) && !outgoing.deletedAnnotationIds.includes(id)));
        originRef.current = originAfterSave(originRef.current, outgoing, payload?.annotations);
        const isLatestSave = snapshot.changeVersion === changeVersionRef.current;
        if (isLatestSave) {
          clearDraftBackup();
          writeLocalCache(savedAnnotations, []);
        }
        if (isLatestSave && Array.isArray(payload?.annotations)) {
          adoptState(true);
          const savedById = new Map(payload.annotations
            .filter((annotation) => isSent.has(annotation.id) && !isClinicalRecord?.(annotation))
            .map((annotation) => [annotation.id, annotation]));
          // Keep the mutable source in sync before the next queued save starts.
          // React state updates are asynchronous; without this, a second save can
          // submit an older updated_at and trigger the API's optimistic-lock check.
          const nextAnnotations = annotationsRef.current.map((annotation) => (
            savedById.get(annotation.id) || annotation
          ));
          annotationsRef.current = nextAnnotations;
          setAnnotations(nextAnnotations);
        }
        return payload;
      } catch (saveError) {
        console.warn('[X-Core] Annotation save failed:', saveError);
        if (!options.silent) setError(saveError);
        throw saveError;
      } finally {
        if (!options.silent) setSaving(false);
      }
    });
    saveQueueRef.current = queuedSave;
    const sent = () => { if (!saveTimerRef.current) setWaiting(false); };
    queuedSave.then(sent, sent);
    return queuedSave;
  }, [adoptState, buildSaveSnapshot, canSaveToApi, cancelScheduledLocalWrite, clearDraftBackup, enabled, isClinicalRecord, loadKey, onSavedClinicalRecords, seriesUid, setAnnotations, studyId, takeServerRows, viewerType, writeDraftBackup, writeLocalCache]);

  useEffect(() => {
    scopeRef.current = scope || {};
  }, [scope]);

  useEffect(() => {
    flushRef.current = flushPendingSave;
  }, [flushPendingSave]);

  useEffect(() => {
    hydratedRef.current = false;
    // The previous series must never be considered ready while this scope is
    // being hydrated. Report capture uses this state as a hard prerequisite.
    setHydrated(false);
    loadKeyRef.current = loadKey;
    unreadRef.current = false;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    if (!enabled || !seriesUid || !viewerType) {
      return undefined;
    }

    const hydrateFromLocalOnly = () => {
      const draft = readDraftBackup();
      const cache = readLocalCache();
      const localItems = Array.isArray(draft?.annotations)
        ? draft.annotations
        : Array.isArray(cache?.annotations)
          ? cache.annotations
          : null;
      if (!localItems) return false;
      const localAnnotations = localItems.map((annotation) => normalizeAnnotationForPersistence(annotation, {
        ...scopeRef.current,
        seriesUid,
        viewerType,
      }));
      const source = draft || cache;
      originRef.current = source.origin || { base: null, sent: {}, at: source.updatedAt };
      unsettledRef.current = source.changedAnnotationIds ? new Set([...source.changedAnnotationIds, ...source.deletedAnnotationIds]) : null;
      settledRef.current = new Map(localAnnotations.filter(({ id }) => !unsettledRef.current?.has(id)).map((item) => [item.id, [item]]));
      hydratePersistedItems(localAnnotations, true);
      hydratedRef.current = true;
      return true;
    };

    if (!studyId) {
      hydrateFromLocalOnly();
      hydratedRef.current = true;
      setHydrated(true);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    loadStudyAnnotations(studyId, { seriesUid, viewerType, ...scopeRef.current })
      .then((items) => {
        if (cancelled || loadKeyRef.current !== loadKey) return;
        takeServerRows(items, readDraftBackup());
        hydratedRef.current = true;
        setHydrated(true);
      })
      .catch((loadError) => {
        if (cancelled) return;
        console.warn('[X-Core] Annotation load failed:', loadError);
        setError(loadError);
        unreadRef.current = true;
        originRef.current = { base: {}, sent: {} };
        knownIdsRef.current = new Set();
        unsettledRef.current = new Set();
        settledRef.current = new Map();
        hydrateFromLocalOnly();
        hydratedRef.current = true;
        setHydrated(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, hydratePersistedItems, loadKey, readDraftBackup, readLocalCache, seriesUid, studyId, takeServerRows, viewerType]);

  useEffect(() => {
    if (!enabled || !seriesUid || !viewerType || !hydratedRef.current || hydratingRef.current) return undefined;
    if (changeVersionRef.current === savedVersionRef.current) {
      setWaiting(false);
      return undefined;
    }

    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }

    const snapshot = buildSaveSnapshot();
    if (snapshot) {
      scheduleLocalSnapshotWrite(snapshot);
    }

    if (canSaveToApi) {
      setWaiting(true);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        flushPendingSave().catch(() => {});
      }, SAVE_DEBOUNCE_MS);
    }

    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [adoptedRevision, annotationHash, buildSaveSnapshot, canSaveToApi, enabled, flushPendingSave, scheduleLocalSnapshotWrite, seriesUid, viewerType]);

  useEffect(() => {
    if (!enabled) return undefined;

    const flushForTermination = () => {
      // Closing a study that was only looked at must not write to it.
      if (changeVersionRef.current === savedVersionRef.current) return;
      flushRef.current({ keepalive: true, silent: true }).catch(() => {});
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushForTermination();
      }
    };

    window.addEventListener('pagehide', flushForTermination);
    window.addEventListener('beforeunload', flushForTermination);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      flushForTermination();
      cancelScheduledLocalWrite();
      window.removeEventListener('pagehide', flushForTermination);
      window.removeEventListener('beforeunload', flushForTermination);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [cancelScheduledLocalWrite, enabled]);

  return { loading, hydrated, saving, waiting, error, flushPendingSave };
}
