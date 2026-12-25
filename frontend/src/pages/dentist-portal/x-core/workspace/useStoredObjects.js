import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import usePersistentAnnotations from '../hooks/usePersistentAnnotations';
import { nameOf, valueOf } from './describe.mjs';
import { fromRecord, toRecord } from './state/measurements.mjs';
import { fromPictureRecord, toPictureRecord } from './state/pictureRecords.mjs';

const NOTE_KINDS = ['joint', 'segment', 'ellipse', 'region', 'brush', 'distance', 'path', 'angle', 'axes', 'probe', 'perio', 'arrow', 'text', 'shape', 'arch', 'keyview'];
const everyRecord = () => true;

/**
 * Keeps workspace objects and the study's stored annotations in step. Records this
 * workspace cannot draw yet are carried along untouched, so saving never deletes them.
 */
export default function useStoredObjects({ study, volume, instance, objects, dispatch }) {
  const { flat } = volume;
  const [annotations, setAnnotations] = useState([]);
  const [carried, setCarried] = useState([]);
  const hydratedObjects = useRef(null);

  const onHydrate = useCallback((records) => {
    const pairs = records.map((record) => [record, (flat && fromPictureRecord(record, volume)) || fromRecord(record, volume)]);
    const restored = pairs.flatMap(([record, object]) => object ? [{ ...object, collaboration: record.metadata?.collaboration }] : []);
    const restoredIds = new Set(restored.map((object) => object.id));
    setCarried(pairs.filter(([, object]) => !object || !restoredIds.has(object.id)).map(([record]) => record));
    hydratedObjects.current = restored;
    dispatch({ type: 'hydrate', kinds: NOTE_KINDS, objects: restored });
    // The scale of a picture may change later; what is read here does not depend on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch, flat, volume.data]);

  const onSaved = useCallback((records) => {
    const entries = records.flatMap((record) => {
      const object = (flat && fromPictureRecord(record, volume)) || fromRecord(record, volume);
      return object && record.metadata?.collaboration ? [[object.id, record.metadata.collaboration]] : [];
    });
    if (entries.length) dispatch({ type: 'collaboration', byId: new Map(entries) });
  }, [dispatch, flat, volume]);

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
    onSavedClinicalRecords: onSaved,
    isClinicalRecord: everyRecord,
    enabled: true,
  });

  const [everSaved, setEverSaved] = useState(false);
  useEffect(() => { if (persistence.saving) setEverSaved(true); }, [persistence.saving]);

  let status = 'idle';
  if (persistence.error) status = 'failed';
  else if (persistence.saving || (persistence.waiting && everSaved)) status = 'saving';
  else if (everSaved) status = 'saved';
  return { status, ready: persistence.hydrated, retry: () => persistence.flushPendingSave().catch(() => {}) };
}
