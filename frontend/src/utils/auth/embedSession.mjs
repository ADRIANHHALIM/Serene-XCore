export const EMBED_SESSION_EXPIRED_EVENT = 'xcore:embed_session_expired';

/**
 * Pure URL parser for SereneApps iframe embed entrypoints:
 *   ?embed=true&embed_token=...&study_id=123&case_id=...&patient_ref=...
 * Strips `embed_token` from the cleaned query string so tokens never linger in history/Referer.
 */
export function parseEmbedUrlParams(search = '', existingEmbedSession = false) {
  const params = new URLSearchParams(search || '');
  const embedParam = params.get('embed');
  const embedToken = (params.get('embed_token') || '').trim();
  const patientRef = (params.get('patient_ref') || '').trim() || null;
  const studyIdParam = (params.get('study_id') || params.get('studyId') || '').trim() || null;
  const caseIdParam = (params.get('case_id') || params.get('caseId') || '').trim() || null;

  const isEmbed = (
    embedParam === 'true'
    || embedParam === '1'
    || Boolean(embedToken)
    || Boolean(existingEmbedSession)
  );

  let urlDirty = false;
  if (params.has('embed_token')) {
    params.delete('embed_token');
    urlDirty = true;
  }
  if (params.has('study_id')) {
    if (studyIdParam && !params.has('studyId')) {
      params.set('studyId', studyIdParam);
    }
    params.delete('study_id');
    urlDirty = true;
  }
  if (params.has('case_id')) {
    if (caseIdParam && !params.has('caseId')) {
      params.set('caseId', caseIdParam);
    }
    params.delete('case_id');
    urlDirty = true;
  }

  const nextSearch = params.toString();
  return {
    isEmbed,
    embedToken,
    patientRef,
    studyId: studyIdParam,
    caseId: caseIdParam,
    urlDirty,
    cleanSearch: nextSearch ? `?${nextSearch}` : '',
  };
}

/**
 * Resolves effective workspace capabilities from embed mode and backend `embed_scope`.
 * Fails closed to read-only when embed mode is active and scope is missing or readonly.
 */
export function resolveEmbedPermissions(isEmbedMode, embedScope = null) {
  const isReadOnly = Boolean(isEmbedMode && (!embedScope || embedScope.readonly !== false));
  return {
    isEmbedMode: Boolean(isEmbedMode),
    isReadOnly,
    canUpload: !isReadOnly,
    canDelete: !isReadOnly,
    canShare: !isReadOnly,
    canAnnotate: !isReadOnly,
    canManageCases: !isReadOnly,
    canEditPatients: !isReadOnly,
    scopedStudyId: embedScope?.study_id != null ? String(embedScope.study_id) : null,
    scopedCaseId: embedScope?.case_id != null ? String(embedScope.case_id) : null,
  };
}

/**
 * Determines how auth failures (401/expired token) should be handled.
 * In embed mode, NEVER redirect to /login and NEVER clear standalone localStorage tokens.
 */
export function classifyAuthFailure({ isEmbedMode = false, status = 401 } = {}) {
  if (isEmbedMode) {
    return {
      shouldRedirectToLogin: false,
      showEmbedExpiredState: true,
      clearStandaloneStorage: false,
      message: status === 403
        ? 'Embed token does not grant access to this resource.'
        : 'Embed session expired or invalid. Please reload this panel from the host application.',
    };
  }
  return {
    shouldRedirectToLogin: true,
    showEmbedExpiredState: false,
    clearStandaloneStorage: true,
    message: 'Your session has expired. Please log in again.',
  };
}
