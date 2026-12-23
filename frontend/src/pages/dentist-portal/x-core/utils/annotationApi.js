import { getAccessToken } from '../../../../utils/auth/tokenStorage';
import {
  buildAnnotationSavePayload,
  buildAnnotationSnapshotPayload,
  normalizeAnnotationForPersistence,
} from './wireFormat.mjs';

const API_BASE = '/api/v1/x-core';
export const ANNOTATION_KEEPALIVE_MAX_BYTES = 60000;

const authHeaders = () => {
  const token = getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export { buildAnnotationSavePayload, normalizeAnnotationForPersistence };

export const loadStudyAnnotations = async (
  studyId,
  { seriesUid, viewerType, sourceInstanceKey, source_instance_key, sopInstanceUid, sop_instance_uid, tooth, reviewStatus } = {}
) => {
  if (!studyId || !seriesUid || !viewerType) return [];

  const params = new URLSearchParams({
    series_uid: seriesUid,
    viewer_type: viewerType,
  });
  const key = sourceInstanceKey || source_instance_key;
  const sop = sopInstanceUid || sop_instance_uid;
  if (key) params.set('source_instance_key', String(key));
  if (sop) params.set('sop_instance_uid', String(sop));
  if (tooth) params.set('tooth', String(tooth));
  if (reviewStatus) params.set('review_status', reviewStatus);

  const response = await fetch(`${API_BASE}/studies/${encodeURIComponent(studyId)}/annotations?${params}`, {
    headers: authHeaders(),
  });

  if (!response.ok) {
    throw new Error(`Annotation load failed (${response.status})`);
  }

  const payload = await response.json();
  return Array.isArray(payload.annotations) ? payload.annotations : [];
};

export const saveStudyAnnotations = async (
  studyId,
  { seriesUid, viewerType, sourceInstanceKey, source_instance_key, annotations, deletedAnnotationIds = [] },
  options = {}
) => {
  if (!studyId || !seriesUid || !viewerType) return null;

  const body = JSON.stringify(buildAnnotationSavePayload({
    seriesUid,
    viewerType,
    sourceInstanceKey: sourceInstanceKey || source_instance_key,
    annotations,
    deletedAnnotationIds,
  }));
  const useKeepalive = Boolean(options.keepalive) && body.length <= ANNOTATION_KEEPALIVE_MAX_BYTES;

  const response = await fetch(`${API_BASE}/studies/${encodeURIComponent(studyId)}/annotations`, {
    method: 'POST',
    headers: {
      ...authHeaders(),
      'Content-Type': 'application/json',
    },
    body,
    keepalive: useKeepalive,
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload.error || `Annotation save failed (${response.status})`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return response.json();
};

export const saveAnnotationSnapshot = async (studyId, { seriesUid, note, annotations, featureState = {} }) => {
  if (!studyId || !seriesUid) return null;

  const response = await fetch(`${API_BASE}/studies/${encodeURIComponent(studyId)}/annotation-snapshots`, {
    method: 'POST',
    headers: {
      ...authHeaders(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(buildAnnotationSnapshotPayload({ seriesUid, note, annotations, featureState })),
  });

  if (!response.ok) {
    throw new Error(`Annotation snapshot save failed (${response.status})`);
  }

  return response.json();
};

export const loadAnnotationSnapshots = async (studyId, { seriesUid } = {}) => {
  if (!studyId || !seriesUid) return [];

  const params = new URLSearchParams({ series_uid: seriesUid });
  const response = await fetch(`${API_BASE}/studies/${encodeURIComponent(studyId)}/annotation-snapshots?${params}`, {
    headers: authHeaders(),
  });

  if (!response.ok) {
    throw new Error(`Annotation snapshot load failed (${response.status})`);
  }

  const payload = await response.json();
  return Array.isArray(payload.snapshots) ? payload.snapshots : [];
};

export const deleteAnnotationSnapshot = async (studyId, snapshotId) => {
  if (!studyId || !snapshotId) return null;

  const response = await fetch(`${API_BASE}/studies/${encodeURIComponent(studyId)}/annotation-snapshots/${encodeURIComponent(snapshotId)}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });

  if (!response.ok) {
    throw new Error(`Annotation snapshot delete failed (${response.status})`);
  }

  return response.json();
};

export const reviewStudyAnnotations = async (studyId, { annotationIds, seriesUid, viewerType, reviewStatus, reviewerComment }) => {
  if (!studyId || !reviewStatus) return null;

  const response = await fetch(`${API_BASE}/studies/${encodeURIComponent(studyId)}/annotations/review`, {
    method: 'POST',
    headers: {
      ...authHeaders(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      annotation_ids: Array.isArray(annotationIds) ? annotationIds : [],
      series_uid: seriesUid,
      viewer_type: viewerType,
      review_status: reviewStatus,
      reviewer_comment: reviewerComment || '',
    }),
  });

  if (!response.ok) {
    throw new Error(`Annotation review update failed (${response.status})`);
  }

  return response.json();
};
