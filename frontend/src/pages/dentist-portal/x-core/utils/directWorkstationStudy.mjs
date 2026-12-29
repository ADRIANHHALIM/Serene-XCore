import { formatGalleryStudy } from '../components/scan3DGalleryState.mjs';

function normalizeSeriesList(seriesCards) {
    return Array.isArray(seriesCards) ? seriesCards : [];
}

function studyMatchesId(study, targetId) {
    if (!study || targetId === null || targetId === undefined || targetId === '') return false;
    const expected = String(targetId);
    return String(study.id) === expected || (study.folderName && String(study.folderName) === expected);
}

/**
 * Find an already-hydrated study in the in-memory studies cache so direct
 * workstation navigation can open immediately without re-fetching.
 */
export function findCachedWorkstationStudy(cachedStudies, requestedStudyId) {
    if (!Array.isArray(cachedStudies) || !requestedStudyId) return null;
    const match = cachedStudies.find((study) => studyMatchesId(study, requestedStudyId));
    if (!match || !Array.isArray(match.series) || match.series.length === 0) return null;
    return match;
}

const WORKSTATION_SESSION_PREFIX = 'xcore.workstation.study.';

function workstationSessionKey(userId, studyId) {
    if (!studyId) return null;
    return `${WORKSTATION_SESSION_PREFIX}${userId || 'anon'}.${String(studyId)}`;
}

/**
 * Read last opened workstation study metadata from sessionStorage so hard refresh
 * opens directly into the workstation without waiting on a blocking study-list/disk scan.
 */
export function readCachedWorkstationSessionStudy(userId, studyId, sessionStore = typeof window !== 'undefined' ? window.sessionStorage : null) {
    const key = workstationSessionKey(userId, studyId);
    if (!key || !sessionStore || typeof sessionStore.getItem !== 'function') return null;
    try {
        const raw = sessionStore.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed?.id ? parsed : null;
    } catch {
        return null;
    }
}

export function writeCachedWorkstationSessionStudy(userId, study, sessionStore = typeof window !== 'undefined' ? window.sessionStorage : null) {
    const key = workstationSessionKey(userId, study?.id);
    if (!key || !sessionStore || typeof sessionStore.setItem !== 'function') return;
    try {
        sessionStore.setItem(key, JSON.stringify(study));
    } catch {
        // Ignore storage quota or private mode errors
    }
}

/**
 * Build the exact activeStudy payload expected by Viewer3D / AnalysisWorkspace
 * directly from GET /api/v1/x-core/studies/:id (or a cached study), bypassing Gallery.
 */
export function resolveDirectWorkstationStudy({
    studyPayload,
    seriesCards = null,
    totalSeries = null,
    requestedSeriesUid = null,
    requestedViewMode = null,
    isReadOnly = false,
}) {
    if (!studyPayload) return null;

    const formatted = formatGalleryStudy(studyPayload);
    const series = normalizeSeriesList(seriesCards ?? studyPayload.series);
    const matchedSeries = requestedSeriesUid
        ? series.find((item) => String(item.series_uid) === String(requestedSeriesUid))
        : (series.find((item) => item.status === 'ready') || series[0] || null);

    return {
        ...formatted,
        series,
        totalSeries: totalSeries ?? studyPayload.totalSeries ?? series.length,
        selectedSeriesUid: matchedSeries?.series_uid || requestedSeriesUid || null,
        selectedSeriesType: matchedSeries?.type || formatted.selectedSeriesType || null,
        classification: matchedSeries?.classification || formatted.classification || null,
        ...(requestedViewMode ? { preferredViewerType: requestedViewMode } : {}),
        readOnly: Boolean(isReadOnly),
    };
}
