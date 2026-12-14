import { getAccessToken } from '../../../../utils/auth/tokenStorage';

const API_BASE = '/api/v1/x-core';

const authHeaders = () => {
  const token = getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export async function listAllCaptures() {
  const res = await fetch(`${API_BASE}/captures`, {
    headers: authHeaders(),
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data?.captures) ? data.captures : [];
}

export async function updateCapture(captureId, { title, notes } = {}) {
  if (!captureId) throw new Error('captureId is required');
  const payload = {};
  if (typeof title === 'string') payload.title = title;
  if (typeof notes === 'string') payload.notes = notes;
  const res = await fetch(`${API_BASE}/captures/${captureId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || data?.error || `Failed to update capture (HTTP ${res.status})`);
  }
  return data?.capture || null;
}

export async function listStudyCaptures(studyId) {
  if (!studyId || !/^\d+$/.test(String(studyId))) return [];
  const res = await fetch(`${API_BASE}/studies/${studyId}/captures`, {
    headers: authHeaders(),
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data?.captures) ? data.captures : [];
}

export async function getCaptureDetail(captureId) {
  if (!captureId) return null;
  const res = await fetch(`${API_BASE}/captures/${captureId}`, {
    headers: authHeaders(),
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return data?.capture || null;
}

export async function createStudyCapture({
  studyId,
  imageBlob,
  seriesUid,
  title,
  captureMode,
  pixelSpacingMm,
  provenance,
  createCase = true,
  caseId = null,
  radiographType = 'OTHER',
  toothNumbers = [],
}) {
  const form = new FormData();
  form.append('image', imageBlob, 'capture.png');
  form.append(
    'payload',
    JSON.stringify({
      series_uid: seriesUid,
      title,
      capture_mode: captureMode,
      pixel_spacing_mm: pixelSpacingMm,
      provenance: provenance || {},
      create_case: Boolean(createCase),
      case_id: caseId || null,
      radiograph_type: radiographType,
      tooth_numbers: toothNumbers,
    }),
  );

  const res = await fetch(`${API_BASE}/studies/${studyId}/captures`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || data?.error || `Failed to save capture (HTTP ${res.status})`);
  }
  return data;
}

export async function deleteCapture(captureId) {
  if (!captureId) return false;
  const res = await fetch(`${API_BASE}/captures/${captureId}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  return res.ok;
}

/**
 * Fetches an authenticated capture image (WebP lossless, HTTP ETag/immutable cached)
 * and returns a local object URL. Caller MUST call `URL.revokeObjectURL(url)` on cleanup.
 */
export async function fetchAuthenticatedCaptureBlobUrl(imageUrl, signal = null) {
  const res = await fetch(imageUrl, {
    headers: authHeaders(),
    signal: signal || undefined,
  });
  if (!res.ok) {
    throw new Error(`Failed to load capture image (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
