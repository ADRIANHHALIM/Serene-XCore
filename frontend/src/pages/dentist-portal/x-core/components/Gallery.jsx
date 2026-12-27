import React, { useState, useRef, useEffect, useMemo } from 'react';
import AppIcon from '../../../../components/AppIcon';
import ModalPortal from '../../../../components/ui/ModalPortal';
import { getAccessToken } from '../../../../utils/auth/tokenStorage';
import { PY_API_BASE } from '../../../../config/api';
import useConversionSocket from '../hooks/useConversionSocket';
import { buildImagingUrl, buildStudyAssetParams } from '../utils/imagingUrl';
import { useToast } from '../../../../contexts/ToastContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { isStudentUser } from '../../../../utils/clinicRoles';
import AssignStudyPatientModal from './AssignStudyPatientModal';
import SubmitToDpjpModal from './SubmitToDpjpModal';
import { listStudentSupervisors } from '../utils/studentApprovalsApi';
import { galleryStudyDetails, formatGalleryStudy, scan3DGalleryState } from './scan3DGalleryState.mjs';
import { isScan3DMeshEnabled } from '../config/featureFlags';
import CaptureGalleryView, { CaptureThumb } from './CaptureGalleryView';
import { listAllCaptures } from '../utils/capturesApi';
import { getAnalysisCase, listAnalysisCases } from '../../../../features/x-core-analysis/api';

async function batchFetch(items, asyncFn, concurrency = 5) {
    const results = [];
    for (let i = 0; i < items.length; i += concurrency) {
        const chunk = items.slice(i, i + concurrency);
        const chunkResults = await Promise.allSettled(chunk.map(asyncFn));
        results.push(...chunkResults);
    }
    return results;
}

const SERIES_LOAD_STATE = {
    READY: 'ready',
    ORPHAN: 'orphan',
    SERVICE_ERROR: 'service-error'
};

const IMAGING_SERVICE_OFFLINE_MESSAGE = 'Cannot connect to the X-Core imaging service. Check the server and retry.';
const SERIES_CACHE_STALE_AFTER_MS = 5 * 60 * 1000;

function getStudyKey(study) {
    return study.folderName || study.id;
}

function hasAssignedPatient(study) {
    return study?.patientId !== null && study?.patientId !== undefined;
}

function extractErrorMessage(err, fallback = IMAGING_SERVICE_OFFLINE_MESSAGE) {
    if (!err) return fallback;
    if (typeof err === 'string') return err;
    if (typeof err.message === 'string') return err.message;
    if (typeof err.detail === 'string') return err.detail;
    if (typeof err.error === 'string') return err.error;
    if (typeof err.error === 'object' && err.error) {
        return extractErrorMessage(err.error, fallback);
    }
    if (typeof err.code === 'string') return `Service error: ${err.code}`;
    return fallback;
}

function getSeriesLoadErrorMessage(error) {
    if (!error) return IMAGING_SERVICE_OFFLINE_MESSAGE;
    if (typeof error === 'string') return error;
    const message = typeof error?.message === 'string' ? error.message : (typeof error?.detail === 'string' ? error.detail : '');
    if (
        error?.name === 'TypeError' ||
        message === 'Failed to fetch' ||
        message === 'Load failed' ||
        message.includes('NetworkError')
    ) {
        return IMAGING_SERVICE_OFFLINE_MESSAGE;
    }
    return message || extractErrorMessage(error, IMAGING_SERVICE_OFFLINE_MESSAGE);
}

function normalizeStudySeriesState(study) {
    if (!study) return study;

    const series = study.series || [];
    const totalSeries = study.totalSeries ?? series.length;
    const seriesCacheUpdatedAt = Number(
        study.seriesCacheUpdatedAt
        || study.cacheUpdatedAt
        || study.cachedAt
        || (series.length > 0 ? Date.now() : 0)
    ) || 0;

    if (study.seriesLoadState) {
        return {
            ...study,
            series,
            totalSeries,
            seriesLoadError: study.seriesLoadError ? extractErrorMessage(study.seriesLoadError, null) : null,
            seriesCacheUpdatedAt,
        };
    }

    if (series.length > 0) {
        return {
            ...study,
            series,
            totalSeries,
            seriesLoadState: SERIES_LOAD_STATE.READY,
            seriesLoadError: null,
            seriesCacheUpdatedAt,
        };
    }

    // Cached studies from older sessions may not have a load-state yet.
    // Default to service-error so failed fetches never masquerade as orphans.
    return {
        ...study,
        series,
        totalSeries,
        scanning: study.scanning || false,
        seriesLoadState: SERIES_LOAD_STATE.SERVICE_ERROR,
        seriesLoadError: extractErrorMessage(study.seriesLoadError, IMAGING_SERVICE_OFFLINE_MESSAGE),
        seriesCacheUpdatedAt,
    };
}

function expand3DScanStudy(study) {
    const scanState = scan3DGalleryState(study);
    const series = [{
        series_uid: `3d-mesh-${study.id}`,
        series_description: study.metadata?.scanScope ? `3D Dental Scan (${study.metadata.scanScope.toUpperCase()})` : '3D Dental Scan',
        title: study.metadata?.scanScope ? `3D Dental Scan (${study.metadata.scanScope.toUpperCase()})` : '3D Dental Scan',
        modality: '3D_SCAN',
        type: scanState.seriesType,
        num_slices: scanState.isReady ? 1 : 0,
        instances_count: scanState.isReady ? (study.metadata?.metrics?.vertexCount || 0) : 0,
        thumbnail_url: scanState.previewUrl,
        status: scanState.seriesStatus,
        conversionStage: scanState.isProcessing ? (study.metadata?.processingJob?.currentStage || study.status) : null,
        conversionProgress: scanState.isProcessing ? (study.metadata?.processingJob?.progressPercent ?? 0) : null,
        confidence: study.metadata?.confidence,
        engine: study.metadata?.metrics?.engine || study.metadata?.reconstructionEngine,
    }];
    return normalizeStudySeriesState({
        ...study,
        series,
        totalSeries: 1,
        scanning: scanState.isProcessing,
        seriesLoadState: SERIES_LOAD_STATE.READY,
        seriesLoadError: scanState.failureReason,
        seriesCacheUpdatedAt: Date.now(),
    });
}

async function fetchStudySeries(study) {
    if (study?.modality === '3D_SCAN') {
        return expand3DScanStudy(study);
    }

    const studyKey = getStudyKey(study);

    console.log('[Gallery] Fetching series for study:', {
        id: study.id,
        folderName: study.folderName,
        originalName: study.originalName,
        patientName: study.patientName,
        studyKey
    });

    try {
        const response = await fetch(buildImagingUrl(`/gallery/${studyKey}`, buildStudyAssetParams(study)));

        if (response.ok) {
            const data = await response.json();
            const series = data.series || [];

            return normalizeStudySeriesState({
                ...study,
                series,
                totalSeries: data.total_series || series.length,
                scanning: data.scanning || false,
                seriesLoadState: data.scanning ? SERIES_LOAD_STATE.READY : (series.length > 0 ? SERIES_LOAD_STATE.READY : SERIES_LOAD_STATE.ORPHAN),
                seriesLoadError: series.length > 0 || data.scanning ? null : 'No scan files found on disk.'
            });
        }

        let payload = null;
        try {
            payload = await response.json();
        } catch (_) {
            payload = null;
        }

        if (response.status === 404) {
            return normalizeStudySeriesState({
                ...study,
                series: [],
                totalSeries: 0,
                seriesLoadState: SERIES_LOAD_STATE.ORPHAN,
                seriesLoadError: 'Study folder not found on disk.'
            });
        }

        const rawErr = payload?.detail || payload?.error || payload;
        const errorMsg = extractErrorMessage(rawErr, `Imaging service returned ${response.status}.`);

        return normalizeStudySeriesState({
            ...study,
            series: [],
            totalSeries: 0,
            seriesLoadState: SERIES_LOAD_STATE.SERVICE_ERROR,
            seriesLoadError: errorMsg
        });
    } catch (error) {
        return normalizeStudySeriesState({
            ...study,
            series: [],
            totalSeries: 0,
            seriesLoadState: SERIES_LOAD_STATE.SERVICE_ERROR,
            seriesLoadError: getSeriesLoadErrorMessage(error)
        });
    }
}

function shouldRevalidateCachedStudies(cachedStudies, staleAfterMs = SERIES_CACHE_STALE_AFTER_MS) {
    const now = Date.now();
    return cachedStudies.some((study) => {
        const series = study?.series || [];
        if (study?.seriesLoadState === SERIES_LOAD_STATE.READY && series.length > 0) {
            const lastUpdatedAt = Number(study?.seriesCacheUpdatedAt || 0);
            return !lastUpdatedAt || (now - lastUpdatedAt) > staleAfterMs;
        }
        return true;
    });
}

function hasIncompleteSeries(study) {
    return (study?.series || []).some(
        (series) => series.status === 'converting' || series.status === 'pending'
    );
}

const Gallery = ({
    onSelectStudy,
    onUploadClick,
    refreshTrigger,
    onStudyDeleted,
    cachedStudies,
    onStudiesLoaded,
    onCompareSelected,
    onOpenCapture = null,
    onOpenSourceView = null,
    onOpenAnalysisCase = null,
    onCaptureDeleted = null,
    onOpenStudyDetails = null,
    onToggleCaptures = null,
    onExitStudyDetails = null,
    reviewStudyId = null,
    initialStudyId = null,
    initialSeriesUid = null,
    initialViewMode = null,
    autoOpenWorkstation = false,
    initialStudyCapturesId = null,
    studiesEndpoint = '/api/v1/x-core/studies',
    readOnly = false,
    allowUpload = true,
    allowDelete = true,
    allowShare = true,
}) => {
    const toast = useToast();
    const { user } = useAuth();
    const isStudent = isStudentUser(user);
    const [viewMode, setViewMode] = useState('grid');
    const [scopeFilter, setScopeFilter] = useState('all'); // 'all' | 'mine' | 'shared_with_me'
    const [searchQuery, setSearchQuery] = useState('');
    const [studies, setStudies] = useState([]);
    const [studiesWithSeries, setStudiesWithSeries] = useState([]); // Studies with expanded series cards
    const [loading, setLoading] = useState(true);
    const [fetchingSeries, setFetchingSeries] = useState(false);
    const [error, setError] = useState(null);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deletingStudyId, setDeletingStudyId] = useState(null);
    const [patientAssignTarget, setPatientAssignTarget] = useState(null);
    const [dpjpSubmitTarget, setDpjpSubmitTarget] = useState(null);
    const [studentApprovalsByStudy, setStudentApprovalsByStudy] = useState({});
    const [sharedAnalysisCases, setSharedAnalysisCases] = useState([]);
    const [openingSharedCaseId, setOpeningSharedCaseId] = useState(null);
    const [shareTarget, setShareTarget] = useState(null);
    const [shareLoading, setShareLoading] = useState(false);
    const [shareError, setShareError] = useState(null);
    const [shareResult, setShareResult] = useState(null);
    const [shareEmail, setShareEmail] = useState('');
    const [shareEditChoice, setShareEditChoice] = useState(null);
    const [shareGrants, setShareGrants] = useState(null);
    const activeShare = shareGrants?.find(grant => grant.email.toLowerCase() === shareEmail.trim().toLowerCase());
    const shareCanEdit = shareEditChoice ?? activeShare?.canEdit ?? false;
    const [recentShareDentists, setRecentShareDentists] = useState([]);
    const [compareMode, setCompareMode] = useState(false);
    const [selectedCompareIds, setSelectedCompareIds] = useState([]);
    const [selectedStudyDetails, setSelectedStudyDetails] = useState(null);
    const [studyCapturesOpen, setStudyCapturesOpen] = useState(false);
    const [allCaptures, setAllCaptures] = useState([]);
    const selectedStudy = useMemo(() => {
        if (!selectedStudyDetails) return null;
        return studiesWithSeries.find(s => s.id === selectedStudyDetails.id) || selectedStudyDetails;
    }, [selectedStudyDetails, studiesWithSeries]);
    const details = selectedStudy ? galleryStudyDetails(selectedStudy) : null;
    const selectedStudyCaptures = useMemo(() => {
        if (!selectedStudy?.id) return [];
        return allCaptures.filter((cap) => Number(cap.study_id) === Number(selectedStudy.id));
    }, [allCaptures, selectedStudy?.id]);

    useEffect(() => {
        if (!initialStudyCapturesId || studiesWithSeries.length === 0) return;
        const matched = studiesWithSeries.find((s) => Number(s.id) === Number(initialStudyCapturesId));
        if (matched) {
            setSelectedStudyDetails(matched);
            setStudyCapturesOpen(true);
        }
    }, [initialStudyCapturesId, studiesWithSeries]);

    useEffect(() => {
        if (initialStudyCapturesId && Number(selectedStudyDetails?.id) === Number(initialStudyCapturesId)) {
            return;
        }
        setStudyCapturesOpen(false);
    }, [initialStudyCapturesId, selectedStudyDetails?.id]);

    useEffect(() => {
        let cancelled = false;
        listAllCaptures()
            .then((rows) => {
                if (!cancelled) setAllCaptures(Array.isArray(rows) ? rows : []);
            })
            .catch(() => {
                if (!cancelled) setAllCaptures([]);
            });
        return () => {
            cancelled = true;
        };
    }, [refreshTrigger, selectedStudyDetails?.id]);
    const scrollRef = useRef(null);
    const onStudiesLoadedRef = useRef(onStudiesLoaded);
    const openedInitialStudyIdRef = useRef(null);
    const openedInitialSeriesKeyRef = useRef(null);
    const fetchGenerationRef = useRef(0);
    const deletedStudyIdsRef = useRef(new Set());
    const { latestEvent, connectionStatus } = useConversionSocket();

    useEffect(() => {
        onStudiesLoadedRef.current = onStudiesLoaded;
    }, [onStudiesLoaded]);

    useEffect(() => {
        if (!initialStudyId) {
            openedInitialStudyIdRef.current = null;
            openedInitialSeriesKeyRef.current = null;
            setSelectedStudyDetails(null);
            setStudyCapturesOpen(false);
            return;
        }
        const matchingStudy = studiesWithSeries.find(
            (study) => String(study.id) === String(initialStudyId) || String(getStudyKey(study)) === String(initialStudyId),
        );
        if (!matchingStudy) return;

        if (openedInitialStudyIdRef.current !== String(initialStudyId)) {
            setSelectedStudyDetails(matchingStudy);
            openedInitialStudyIdRef.current = String(initialStudyId);
        }

        const shouldAutoOpenSeries = Boolean(initialSeriesUid || autoOpenWorkstation);
        if (shouldAutoOpenSeries && Array.isArray(matchingStudy.series) && matchingStudy.series.length > 0) {
            const matchedSeries = initialSeriesUid
                ? matchingStudy.series.find((s) => String(s.series_uid) === String(initialSeriesUid))
                : (matchingStudy.series.find((s) => s.status === 'ready') || matchingStudy.series[0]);
            const resolvedSeriesUid = matchedSeries?.series_uid || initialSeriesUid || '';
            const seriesKey = `${initialStudyId}:${resolvedSeriesUid}:${initialViewMode || ''}`;
            if (matchedSeries && openedInitialSeriesKeyRef.current !== seriesKey && typeof onSelectStudy === 'function') {
                openedInitialSeriesKeyRef.current = seriesKey;
                onSelectStudy({
                    ...matchingStudy,
                    selectedSeriesUid: matchedSeries.series_uid,
                    selectedSeriesType: matchedSeries.type,
                    classification: matchedSeries.classification || matchingStudy.classification,
                    ...(initialViewMode ? { preferredViewerType: initialViewMode } : {}),
                });
            }
        }
    }, [initialStudyId, initialSeriesUid, initialViewMode, autoOpenWorkstation, onSelectStudy, studiesWithSeries]);

    useEffect(() => {
        return () => {
            if (scrollRef.current) {
                sessionStorage.setItem('gallery-scroll', scrollRef.current.scrollTop);
            }
        };
    }, []);

    // Fetch Studies from Backend
    const restoreScrollPosition = () => {
        setTimeout(() => {
            if (scrollRef.current) {
                scrollRef.current.scrollTo(0, parseInt(sessionStorage.getItem('gallery-scroll') || '0', 10));
            }
        }, 0);
    };

    const fetchSeriesForStudies = async (studies, options = {}) => {
        const { showSpinner = true, preserveCurrentScans = false } = options;
        const generation = ++fetchGenerationRef.current;
        const activeInput = (studies || []).filter(
            (study) => !deletedStudyIdsRef.current.has(String(study.id)),
        );
        if (showSpinner) setFetchingSeries(true);
        const results = await batchFetch(activeInput, fetchStudySeries);
        if (generation !== fetchGenerationRef.current) {
            if (showSpinner) setFetchingSeries(false);
            return studiesRef.current;
        }
        const studiesWithSeriesData = results
            .map((r, i) => (
                r.status === 'fulfilled'
                    ? normalizeStudySeriesState(r.value)
                    : normalizeStudySeriesState({
                        ...activeInput[i],
                        series: [],
                        totalSeries: 0,
                        seriesLoadState: SERIES_LOAD_STATE.SERVICE_ERROR,
                        seriesLoadError: IMAGING_SERVICE_OFFLINE_MESSAGE,
                    })
            ))
            .filter((study) => !deletedStudyIdsRef.current.has(String(study.id)));
        const currentScans = new Map((studiesRef.current || [])
            .filter((study) => study.modality === '3D_SCAN')
            .map((study) => [String(study.id), study]));
        const updatedStudies = preserveCurrentScans
            ? studiesWithSeriesData.map((study) => study.modality === '3D_SCAN'
                ? (currentScans.get(String(study.id)) || study)
                : study)
            : studiesWithSeriesData;
        setStudiesWithSeries(updatedStudies);
        if (onStudiesLoaded) onStudiesLoaded(updatedStudies);
        if (showSpinner) setFetchingSeries(false);
        restoreScrollPosition();
        return updatedStudies;
    };

    const handleRetrySeriesLoad = async () => {
        const sourceStudies = studies.length > 0
            ? studies
            : (studiesRef.current.length > 0 ? studiesRef.current : []);

        if (sourceStudies.length === 0) return;
        await fetchSeriesForStudies(sourceStudies);
    };

    React.useEffect(() => {
        const fetchStudies = async () => {
            const start = Date.now();
            if (cachedStudies) {
                const scan3DAllowed = isScan3DMeshEnabled();
                const normalizedCache = cachedStudies
                    .filter((study) => scan3DAllowed || study?.modality !== '3D_SCAN')
                    .map(normalizeStudySeriesState);
                setStudies(normalizedCache);
                setStudiesWithSeries(normalizedCache);
                setLoading(false);
                restoreScrollPosition();

                if (shouldRevalidateCachedStudies(normalizedCache)) {
                    fetchSeriesForStudies(normalizedCache, { showSpinner: false, preserveCurrentScans: true }).catch((err) => {
                        console.error('[Gallery] Background revalidation failed:', err);
                    });
                }
                return;
            }
            setLoading(true);
            try {
                const token = getAccessToken();
                const response = await fetch(reviewStudyId ? studiesEndpoint + '/' + reviewStudyId : studiesEndpoint, {
                    headers: {
                        'Authorization': `Bearer ${token}`
                    }
                });

                if (!response.ok) {
                    throw new Error(`Something went wrong on our end. Please try again in a few minutes.`);
                }

                const text = await response.text();
                try {
                    const payload = JSON.parse(text);
                    const data = reviewStudyId ? [payload.study] : payload;
                    const scan3DAllowed = isScan3DMeshEnabled();
                    const formattedStudies = data
                        .map(formatGalleryStudy)
                        .filter((study) => scan3DAllowed || study.modality !== '3D_SCAN')
                        .filter((study) => !deletedStudyIdsRef.current.has(String(study.id)));
                    setStudies(formattedStudies);
                    setSelectedStudyDetails((prev) => (
                        prev && formattedStudies.some((s) => String(s.id) === String(prev.id))
                            ? prev
                            : null
                    ));

                    // Fetch series information for each study
                    await fetchSeriesForStudies(formattedStudies);
                } catch (e) {
                    throw new Error(`Failed to parse studies data. Please try refreshing the page.`);
                }

            } catch (error) {
                console.error("[Gallery] Failed to fetch studies:", error.message);
                setError(error.message);
            } finally {
                const elapsed = Date.now() - start;
                const remaining = 900 - elapsed;
                if (remaining > 0) {
                    setTimeout(() => setLoading(false), remaining);
                } else {
                    setLoading(false);
                }
            }
        };
        fetchStudies();
    }, [refreshTrigger, studiesEndpoint, cachedStudies, reviewStudyId]);

    // Keep a ref to current studies so polling doesn't cause infinite re-renders
    const studiesRef = useRef(studiesWithSeries);
    useEffect(() => {
        studiesRef.current = studiesWithSeries;
    }, [studiesWithSeries]);

    const scan3DMeshEnabled = isScan3DMeshEnabled();
    const scanStudyIds = useMemo(() => (scan3DMeshEnabled
        ? studiesWithSeries
            .filter((study) => study.modality === '3D_SCAN')
            .map((study) => String(study.id))
            .sort()
            .join(',')
        : ''), [scan3DMeshEnabled, studiesWithSeries]);

    // 3D scans live in the Node study store, not the Python DICOM progress stream.
    // Re-read the authorized study list so retries and failures replace cached cards.
    useEffect(() => {
        if (!scanStudyIds) return undefined;
        let cancelled = false;
        const refreshScans = async () => {
            try {
                const response = await fetch(studiesEndpoint, {
                    headers: { Authorization: `Bearer ${getAccessToken()}` },
                });
                if (!response.ok) throw new Error(`Study status request failed (${response.status})`);
                const records = await response.json();
                if (!Array.isArray(records)) throw new Error('Invalid study status response');
                if (cancelled) return;
                const latestScans = new Map(records
                    .filter((record) => record.modality === '3D_SCAN')
                    .map((record) => [String(record.id), formatGalleryStudy(record)]));
                setStudiesWithSeries((current) => {
                    let changed = false;
                    const next = current.flatMap((study) => {
                        if (study.modality !== '3D_SCAN') return [study];
                        const latest = latestScans.get(String(study.id));
                        if (!latest) {
                            changed = true;
                            return [];
                        }
                        if (latest.updatedAt === study.updatedAt
                            && latest.status === study.status
                            && String(latest.patientId) === String(study.patientId)
                            && !study.scanStatusUnavailable) return [study];
                        changed = true;
                        return [expand3DScanStudy(latest)];
                    });
                    if (changed && onStudiesLoadedRef.current) onStudiesLoadedRef.current(next);
                    return changed ? next : current;
                });
                setStudies((current) => {
                    let changed = false;
                    const next = current.flatMap((study) => {
                        if (study.modality !== '3D_SCAN') return [study];
                        const latest = latestScans.get(String(study.id));
                        if (!latest) { changed = true; return []; }
                        if (latest.updatedAt === study.updatedAt
                            && latest.status === study.status
                            && String(latest.patientId) === String(study.patientId)) return [study];
                        changed = true;
                        return [latest];
                    });
                    return changed ? next : current;
                });
            } catch (error) {
                console.warn('[Gallery] 3D scan status refresh failed:', error);
                if (cancelled) return;
                setStudiesWithSeries((current) => current.map((study) => study.modality === '3D_SCAN'
                    ? expand3DScanStudy({ ...study, scanStatusUnavailable: true, statusDisplay: 'Status Unavailable' })
                    : study));
            }
        };
        if (cachedStudies) refreshScans();
        const interval = setInterval(refreshScans, 12000);
        return () => { cancelled = true; clearInterval(interval); };
    }, [scanStudyIds, studiesEndpoint]);

    useEffect(() => {
        if (!latestEvent?.studyId) return;

        let shouldRefreshStudy = false;
        setStudiesWithSeries((currentStudies) => {
            const nextStudies = currentStudies.map((study) => {
                if (String(getStudyKey(study)) !== String(latestEvent.studyId)) return study;

                if (latestEvent.status === 'complete') {
                    shouldRefreshStudy = true;
                    return study;
                }

                const nextSeries = (study.series || []).map((series) => {
                    if (latestEvent.seriesUid && series.series_uid !== latestEvent.seriesUid) {
                        return series;
                    }

                    if (latestEvent.status === 'started') {
                        return series.status === 'ready' ? series : { ...series, status: 'converting' };
                    }

                    if (latestEvent.status === 'processing') {
                        return { ...series, status: 'converting', conversionStage: latestEvent.stage, conversionProgress: latestEvent.progress };
                    }

                    if (latestEvent.status === 'ready') {
                        return { ...series, status: 'ready', has_vti: true, conversionStage: null, conversionProgress: 100 };
                    }

                    return series;
                });

                return { ...study, series: nextSeries };
            });

            if (onStudiesLoadedRef.current) onStudiesLoadedRef.current(nextStudies);
            return nextStudies;
        });

        if (shouldRefreshStudy) {
            const matchingStudy = studiesRef.current.find((study) => String(getStudyKey(study)) === String(latestEvent.studyId));
            if (matchingStudy) {
                fetchStudySeries(matchingStudy).then((updatedStudy) => {
                    setStudiesWithSeries((currentStudies) => {
                        const nextStudies = currentStudies.map((study) =>
                            String(getStudyKey(study)) === String(latestEvent.studyId) ? updatedStudy : study
                        );
                        if (onStudiesLoadedRef.current) onStudiesLoadedRef.current(nextStudies);
                        return nextStudies;
                    });
                }).catch((error) => console.error('[Gallery] WebSocket completion refresh failed:', error));
            }
        }
    }, [latestEvent]);

    const fallbackPollingKey = useMemo(() => (
        studiesWithSeries
            .map((study) => `${getStudyKey(study)}:${(study.series || []).map((series) => `${series.series_uid}:${series.status}`).join(',')}`)
            .join('|')
    ), [studiesWithSeries]);

    // Fallback live progress while disconnected from the WebSocket.
    useEffect(() => {
        if (connectionStatus === 'connected') return undefined;
        const convertingStudies = studiesRef.current.filter(
            (study) => study.modality !== '3D_SCAN' && hasIncompleteSeries(study)
        );

        if (convertingStudies.length === 0) return undefined;

        if (typeof EventSource !== 'undefined') {
            const sources = convertingStudies.map((study) => {
                const studyKey = getStudyKey(study);
                const url = buildImagingUrl(
                    `/segmentation-progress/${studyKey}`,
                    buildStudyAssetParams(study)
                );
                const source = new EventSource(url);

                source.onmessage = (event) => {
                    let payload = null;
                    try {
                        payload = JSON.parse(event.data);
                    } catch (_) {
                        payload = null;
                    }
                    if (!payload?.studyId) return;

                    if (payload.status === 'ready' || payload.status === 'complete') {
                        const matchingStudy = studiesRef.current.find((item) => String(getStudyKey(item)) === String(payload.studyId));
                        if (matchingStudy) {
                            fetchStudySeries(matchingStudy).then((updatedStudy) => {
                                setStudiesWithSeries((currentStudies) => {
                                    const nextStudies = currentStudies.map((item) =>
                                        String(getStudyKey(item)) === String(payload.studyId) ? updatedStudy : item
                                    );
                                    if (onStudiesLoadedRef.current) onStudiesLoadedRef.current(nextStudies);
                                    return nextStudies;
                                });
                            }).catch((error) => console.error('[Gallery] SSE completion refresh failed:', error));
                        }
                        source.close();
                        return;
                    }

                    setStudiesWithSeries((currentStudies) => {
                        const nextStudies = currentStudies.map((item) => {
                            if (String(getStudyKey(item)) !== String(payload.studyId)) return item;
                            const nextSeries = (item.series || []).map((series) => {
                                if (payload.seriesUid && series.series_uid !== payload.seriesUid) return series;
                                return {
                                    ...series,
                                    status: payload.status === 'processing' || payload.status === 'started' ? 'converting' : series.status,
                                    conversionStage: payload.stage || series.conversionStage,
                                    conversionProgress: payload.progress ?? series.conversionProgress,
                                };
                            });
                            return { ...item, series: nextSeries };
                        });
                        if (onStudiesLoadedRef.current) onStudiesLoadedRef.current(nextStudies);
                        return nextStudies;
                    });
                };

                source.onerror = () => {
                    source.close();
                };

                return source;
            });

            return () => sources.forEach((source) => source.close());
        }

        const interval = setInterval(async () => {
            const current = studiesRef.current;
            if (!current.some(hasIncompleteSeries)) {
                clearInterval(interval);
                return;
            }

            const updated = await Promise.all(
                current.map(async (study) => {
                    if (!hasIncompleteSeries(study)) return study;

                    return fetchStudySeries(study);
                })
            );

            setStudiesWithSeries(updated);
            if (onStudiesLoadedRef.current) onStudiesLoadedRef.current(updated);

            if (!updated.some(hasIncompleteSeries)) {
                clearInterval(interval);
            }
        }, 10000);

        return () => clearInterval(interval);
    }, [connectionStatus, fallbackPollingKey]);

    const refreshStudentSubmissions = useMemo(() => () => {
        if (!isStudent) return;
        listStudentSupervisors()
            .then((assignments) => {
                const map = {};
                (assignments || []).forEach((entry) => {
                    if (entry?.studyId && !map[String(entry.studyId)]) {
                        map[String(entry.studyId)] = entry;
                    }
                });
                setStudentApprovalsByStudy(map);
            })
            .catch(() => { });
    }, [isStudent]);

    useEffect(() => {
        refreshStudentSubmissions();
    }, [refreshStudentSubmissions, refreshTrigger]);

    useEffect(() => {
        if (isStudent || !user?.id) {
            setSharedAnalysisCases([]);
            return undefined;
        }
        let cancelled = false;
        listAnalysisCases()
            .then((rows) => {
                if (cancelled) return;
                const shared = (Array.isArray(rows) ? rows : []).filter(
                    (entry) => Number(entry.created_by) !== Number(user.id)
                );
                setSharedAnalysisCases(shared);
            })
            .catch(() => {
                if (!cancelled) setSharedAnalysisCases([]);
            });
        return () => {
            cancelled = true;
        };
    }, [isStudent, user?.id, refreshTrigger]);

    const handleOpenSharedCaseInWorkstation = async (caseEntry) => {
        if (!caseEntry?.id || openingSharedCaseId) return;
        setOpeningSharedCaseId(caseEntry.id);
        try {
            const detail = await getAnalysisCase(caseEntry.id);
            const firstItem = detail?.items?.[0];
            if (!firstItem) {
                onOpenAnalysisCase?.(caseEntry.id);
                return;
            }
            let matchedStudy = studiesWithSeries.find(
                (s) => Number(s.id) === Number(firstItem.study_id)
            );
            if (!matchedStudy) {
                const token = getAccessToken();
                const res = await fetch(`${studiesEndpoint}/${firstItem.study_id}`, {
                    headers: { Authorization: `Bearer ${token}` },
                }).catch(() => null);
                if (res?.ok) {
                    const payload = await res.json().catch(() => null);
                    if (Number(payload?.study?.id) === Number(firstItem.study_id)) {
                        matchedStudy = formatGalleryStudy(payload.study);
                    }
                }
            }
            if (!matchedStudy) {
                onOpenAnalysisCase?.(caseEntry.id);
                return;
            }
            onSelectStudy?.({
                ...matchedStudy,
                selectedSeriesUid: firstItem.series_uid,
                selectedSeriesType: firstItem.viewer_type === '2d' ? '2D Image' : '3D Volume',
                readOnly: true,
                xcoreAccessScope: 'shared_with_me',
            });
        } catch (err) {
            toast.error(err?.message || 'Gagal membuka kasus yang dibagikan.');
        } finally {
            setOpeningSharedCaseId(null);
        }
    };

    const sharedStudiesCount = useMemo(
        () => studiesWithSeries.filter((s) => s.xcoreAccessScope === 'shared_with_me').length,
        [studiesWithSeries]
    );
    const sharedFilterCount = sharedStudiesCount + sharedAnalysisCases.length;
    const ownedStudiesCount = useMemo(
        () => studiesWithSeries.filter((s) => s.xcoreAccessScope !== 'shared_with_me').length,
        [studiesWithSeries]
    );

    const filteredStudies = studiesWithSeries.filter(s => {
        if (scopeFilter === 'shared_with_me' && s.xcoreAccessScope !== 'shared_with_me') return false;
        if (scopeFilter === 'mine' && s.xcoreAccessScope === 'shared_with_me') return false;
        return (scan3DMeshEnabled || s.modality !== '3D_SCAN') && (
            s.patientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
            s.patientIdDisplay.toLowerCase().includes(searchQuery.toLowerCase())
        );
    });

    const serviceErrorStudies = filteredStudies.filter(study => study.seriesLoadState === SERIES_LOAD_STATE.SERVICE_ERROR);
    const orphanStudies = filteredStudies.filter(study => study.seriesLoadState === SERIES_LOAD_STATE.ORPHAN);
    const healthyStudies = filteredStudies.filter(
        study => study.seriesLoadState === SERIES_LOAD_STATE.READY && study.series && study.series.length > 0
    );

    // Flatten to series cards for gallery display (Smart Series Grouping)
    const seriesCards = healthyStudies.flatMap(study =>
        (study.series || [])
            .filter(series => scan3DMeshEnabled || (study.modality !== '3D_SCAN' && series.modality !== '3D_SCAN'))
            .map(series => {
                const thumbnailPath = series.thumbnail_url || `/thumbnail/${study.folderName || study.id}/${series.series_uid}`;
                const is3DScan = study.modality === '3D_SCAN' || series.modality === '3D_SCAN';
                const thumbnailUrl = is3DScan
                    ? (series.thumbnail_url || `/api/v1/x-core/3d-scans/${encodeURIComponent(study.id)}/assets/preview.png`)
                    : buildImagingUrl(thumbnailPath, buildStudyAssetParams(study));

                return {
                    ...series,
                    study: study,
                    // Use series info to build card
                    id: `${study.id}-${series.series_uid}`,
                    patientName: study.patientName,
                    patientIdDisplay: study.patientIdDisplay,
                    dateDisplay: study.dateDisplay,
                    statusDisplay: study.statusDisplay,
                    thumbnailUrl
                };
            })
    );

    const formatBytes = (bytes) => {
        if (!bytes) return '0 MB';
        const num = Number(bytes);
        if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
        if (num < 1024 * 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(1)} MB`;
        return `${(num / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    };

    const getStudyThumbnail = (study) => {
        if (study.modality === '3D_SCAN') {
            return scan3DGalleryState(study).previewUrl;
        }
        const seriesList = study.series || [];
        const panSeries = seriesList.find(s => s.classification === '2D');
        const targetSeries = panSeries || seriesList[0];
        if (!targetSeries) return null;
        const thumbnailPath = targetSeries.thumbnail_url || `/thumbnail/${study.folderName || study.id}/${targetSeries.series_uid}`;
        return buildImagingUrl(thumbnailPath, buildStudyAssetParams(study));
    };

    const getStudyModalities = (study) => {
        const seriesList = study.series || [];
        const modalities = new Set();
        seriesList.forEach(s => {
            const mod = s.modality;
            if (mod === 'CBCT') {
                modalities.add('3D CBCT');
            } else if (mod === 'Panoramic') {
                modalities.add('2D Panoramik');
            } else if (mod === 'Cephalometric') {
                modalities.add('2D Sefalometri');
            } else if (mod === 'Intraoral Periapical') {
                modalities.add('Periapikal');
            } else if (mod === 'Intraoral Bitewing') {
                modalities.add('Bitewing');
            } else if (mod === 'Intraoral Occlusal') {
                modalities.add('Oklusal');
            } else if (mod === 'Intraoral') {
                modalities.add('Intraoral');
            } else {
                if (s.type === '3D Volume' || s.classification === '3D') {
                    modalities.add('3D CBCT');
                } else {
                    modalities.add(s.modality || '2D Panoramik');
                }
            }
        });
        return Array.from(modalities);
    };

    const getModalityBadgeClass = (mod) => {
        if (mod === '3D_SCAN' || mod === '3D Scan') return 'bg-gradient-to-r from-cyan-600 to-indigo-600 border border-cyan-400/40 text-white shadow-sm';
        if (mod.includes('3D') || mod === 'CBCT') return 'bg-indigo-600/85 border border-indigo-500/30';
        if (mod.includes('Panoramik') || mod === 'Panoramic') return 'bg-emerald-600/85 border border-emerald-500/30';
        if (mod.includes('Sefalometri') || mod === 'Cephalometric') return 'bg-cyan-600/85 border border-cyan-500/30';
        if (['Periapikal', 'Bitewing', 'Oklusal', 'Intraoral'].some(k => mod.includes(k))) return 'bg-amber-600/85 border border-amber-500/30';
        return 'bg-slate-600/85 border border-slate-500/30';
    };


    const renderAccessBadge = (scope) => {
        switch (scope) {
            case 'clinic':
                return (
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 rounded-md backdrop-blur-sm">
                        <AppIcon name="Hospital" size={10} className="stroke-[2.5]" />
                        <span>Klinik</span>
                    </span>
                );
            case 'shared_with_me':
                return (
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-cyan-500/10 text-cyan-600 border border-cyan-500/20 rounded-md backdrop-blur-sm">
                        <AppIcon name="Share2" size={10} className="stroke-[2.5]" />
                        <span>Dibagikan</span>
                    </span>
                );
            default:
                return (
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-indigo-500/10 text-indigo-600 border border-indigo-500/20 rounded-md backdrop-blur-sm">
                        <AppIcon name="Lock" size={10} className="stroke-[2.5]" />
                        <span>Pribadi</span>
                    </span>
                );
        }
    };


    const selectedCompareCards = seriesCards.filter((card) => selectedCompareIds.includes(card.id));
    const buildStudyFromCard = (card) => ({
        ...card.study,
        selectedSeriesUid: card.series_uid,
        selectedSeriesType: card.type,
        comparisonTitle: card.title,
        comparisonPatientName: card.patientName,
    });
    const toggleCompareSelection = (card) => {
        if (card.status !== 'ready') return;
        setSelectedCompareIds((current) => {
            if (current.includes(card.id)) {
                return current.filter((id) => id !== card.id);
            }
            if (current.length >= 2) {
                return [current[1], card.id];
            }
            return [...current, card.id];
        });
    };
    const handleCompareSelected = () => {
        if (selectedCompareCards.length !== 2 || !onCompareSelected) return;
        onCompareSelected(selectedCompareCards.map(buildStudyFromCard));
    };

    const emptyState = (() => {
        if (serviceErrorStudies.length > 0) {
            return {
                icon: 'AlertCircle',
                title: 'Study previews unavailable',
                description: 'We found study records, but the imaging service could not load them. Start the X-Core Python service and retry.'
            };
        }

        if (orphanStudies.length > 0) {
            return {
                icon: 'FileWarning',
                title: 'No viewable studies available',
                description: 'Only orphan study records matched this view. Delete them to free storage or upload a new study.'
            };
        }

        if (searchQuery) {
            return {
                icon: 'SearchX',
                title: 'No matching results',
                description: `We couldn't find any studies matching "${searchQuery}". Try adjusting your filters.`
            };
        }

        return {
            icon: 'FolderOpen',
            title: 'No studies found',
            description: 'Upload a DICOM study or J. Morita dataset folder to your secure X-Core Gallery. Patient assignment can be completed later.'
        };
    })();

    const removeStudyLocally = (studyId) => {
        const idStr = String(studyId);
        fetchGenerationRef.current += 1;
        deletedStudyIdsRef.current.add(idStr);
        setStudies((prev) => prev.filter((s) => String(s.id) !== idStr));
        setStudiesWithSeries((prev) => prev.filter((s) => String(s.id) !== idStr));
        setSelectedStudyDetails((prev) => (prev && String(prev.id) === idStr ? null : prev));
        setSelectedCompareIds((prev) => prev.filter((id) => String(id) !== idStr));
        setShareTarget((prev) => (prev && String(prev.id) === idStr ? null : prev));
        setPatientAssignTarget((prev) => (prev && String(prev.id) === idStr ? null : prev));
        if (onStudyDeleted) onStudyDeleted();
    };

    const handleDelete = async (study) => {
        if (!study || deletingStudyId === study.id) return;
        setDeletingStudyId(study.id);
        try {
            const token = getAccessToken();
            const response = await fetch(`/api/v1/x-core/studies/${study.id}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });

            if (response.status === 202) {
                const data = await response.json().catch(() => ({}));
                removeStudyLocally(study.id);
                toast.warning(
                    data.message
                    || 'Catatan studi telah dihapus, tetapi pembersihan berkas di penyimpanan aktif belum tuntas. Hubungi admin untuk retry pembersihan.',
                );
            } else if (response.ok) {
                removeStudyLocally(study.id);
                toast.success('Studi dihapus dari penyimpanan aktif. Salinan cadangan (backup) mengikuti siklus kedaluwarsa operator.');
            } else if (response.status === 404) {
                // Study was already deleted on the server; clear stale UI state immediately.
                removeStudyLocally(study.id);
                toast.success('Study was already removed; gallery refreshed.');
            } else {
                const data = await response.json().catch(() => ({}));
                const msg = data.error || data.message || `Server returned ${response.status}`;
                console.error("[Gallery] Delete failed:", msg);
                toast.error(`Gagal menghapus studi: ${msg}`);
            }
        } catch (error) {
            console.error("Delete failed", error);
            toast.error("Failed to delete study. Please check your connection.");
        } finally {
            setDeletingStudyId((current) => (current === study.id ? null : current));
        }
    };

    const shareTargetId = shareTarget?.id;
    useEffect(() => {
        if (!shareTargetId) return undefined;
        const controller = new AbortController();
        fetch(`/api/v1/x-core/studies/${shareTargetId}/share/recent-dentists`, {
            signal: controller.signal,
            headers: { Authorization: `Bearer ${getAccessToken()}` },
        })
            .then(response => response.ok ? response.json() : null)
            .then(data => {
                if (controller.signal.aborted) return;
                if (!Array.isArray(data?.dentists) || !Array.isArray(data?.activeGrants)) {
                    throw new Error('Izin aktif gagal dimuat. Tutup dialog lalu coba lagi.');
                }
                setRecentShareDentists(data.dentists);
                setShareGrants(data.activeGrants);
            })
            .catch(error => {
                if (!controller.signal.aborted) setShareError(error.message);
            });
        return () => controller.abort();
    }, [shareTargetId]);

    const openShareModal = (study) => {
        setShareTarget(study);
        setShareError(null);
        setShareResult(null);
        setShareEmail('');
        setShareEditChoice(null);
        setShareGrants(null);
        setRecentShareDentists([]);
    };

    const canManageStudy = (study) => (
        !readOnly
        && study?.xcoreAccessScope !== 'clinic'
        && study?.xcoreAccessScope !== 'shared_with_me'
    );

    const handlePatientAssigned = (assignedStudy) => {
        const targetStudyId = String(assignedStudy.id);
        const applyAssignment = (study) => {
            if (String(study.id) !== targetStudyId) return study;
            return formatGalleryStudy({ ...study, patientId: assignedStudy.patientId, patient: assignedStudy.patient });
        };

        setStudies((current) => current.map(applyAssignment));
        setStudiesWithSeries((current) => {
            const next = current.map(applyAssignment);
            if (onStudiesLoadedRef.current) onStudiesLoadedRef.current(next);
            return next;
        });
        setSelectedStudyDetails((current) => current ? applyAssignment(current) : current);
        setPatientAssignTarget(null);
        toast.success('X-Core study assigned to the selected patient.');
    };

    const handleCreateShare = async () => {
        if (!shareTarget || !shareGrants) return;

        try {
            setShareLoading(true);
            setShareError(null);
            setShareResult(null);

            const email = shareEmail.trim();
            if (!email) throw new Error('Enter a registered dentist email address.');

            const token = getAccessToken();
            const response = await fetch(`/api/v1/x-core/studies/${shareTarget.id}/share`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ email, canEdit: shareCanEdit }),
            });

            const payload = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(payload.error || `Share request failed (${response.status})`);
            }

            if (typeof payload.share?.canEdit !== 'boolean') {
                throw new Error('Backend belum mengonfirmasi izin akses. Jalankan backend terbaru lalu simpan ulang izin.');
            }
            if (payload.share.canEdit !== shareCanEdit) {
                throw new Error('Izin yang tersimpan berbeda dari pilihan. Perubahan izin belum terkonfirmasi.');
            }
            setShareGrants(current => [
                ...current.filter(grant => grant.email.toLowerCase() !== email.toLowerCase()),
                {
                    recipientDentistId: payload.share.recipientDentistId,
                    email,
                    canEdit: payload.share.canEdit,
                },
            ]);
            setShareEditChoice(null);
            setShareResult(payload);
        } catch (nextError) {
            console.error('[Gallery] Share failed:', nextError);
            setShareError(nextError.message || 'Failed to share study');
        } finally {
            setShareLoading(false);
        }
    };

    const handleRevokeDirectShare = async () => {
        if (!shareTarget || !activeShare?.recipientDentistId || shareLoading) return;
        try {
            setShareLoading(true);
            setShareError(null);
            const token = getAccessToken();
            const response = await fetch(
                `/api/v1/x-core/studies/${shareTarget.id}/shares/dentists/${activeShare.recipientDentistId}`,
                {
                    method: 'DELETE',
                    headers: { Authorization: `Bearer ${token}` },
                },
            );
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(payload.error || payload.message || 'Gagal mencabut akses berbagi');
            }
            setShareGrants(current =>
                (current || []).filter(grant => grant.email.toLowerCase() !== activeShare.email.toLowerCase()),
            );
            setShareEditChoice(null);
            setShareResult({ revoked: true, ...payload });
        } catch (nextError) {
            setShareError(nextError.message || 'Gagal mencabut akses berbagi');
        } finally {
            setShareLoading(false);
        }
    };

    return (
        <div className="space-y-6" ref={scrollRef}>
            {selectedStudy !== null ? (
                /* Patient Sub-Gallery Page */
                <div className="space-y-6 animate-fade-in">
                    {/* Sub-Gallery Header: Back button and Patient Metadata */}
                    <div className="flex flex-col sm:flex-row justify-between items-start gap-4 pb-6 border-b border-primary/10">
                        <div className="space-y-3 min-w-0 flex-1">
                            <button
                                onClick={() => {
                                    setSelectedStudyDetails(null);
                                    setStudyCapturesOpen(false);
                                    onExitStudyDetails?.();
                                }}
                                className="flex items-center gap-2 text-sm text-accent hover:text-accent-hover font-semibold transition group"
                            >
                                <AppIcon name="ArrowLeft" size={16} className="transition-transform group-hover:-translate-x-1" />
                                <span>Kembali ke Galeri</span>
                            </button>
                            <div>
                                <div className="flex flex-wrap items-center gap-3">
                                    <h2 className="text-2xl font-bold text-primary">{selectedStudy.patientName}</h2>
                                    <span className="px-2.5 py-1 text-xs font-mono font-medium rounded-lg bg-primary/5 border border-primary/10 text-secondary">
                                        ID: {selectedStudy.patientIdDisplay}
                                    </span>
                                    {renderAccessBadge(selectedStudy.xcoreAccessScope)}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-2 text-xs text-secondary font-medium">
                                    <div className="flex items-center gap-1">
                                        <AppIcon name="Calendar" size={14} className="text-muted" />
                                        <span>Tanggal Scan: {selectedStudy.dateDisplay}</span>
                                    </div>
                                    <span className="text-muted">•</span>
                                    <div className="flex items-center gap-1">
                                        <AppIcon name="HardDrive" size={14} className="text-muted" />
                                        <span>Ukuran Data: {formatBytes(selectedStudy.sizeInBytes)}</span>
                                    </div>
                                    {selectedStudy.metadata?.InstitutionName && (
                                        <>
                                            <span className="text-muted">•</span>
                                            <div className="flex items-center gap-1">
                                                <AppIcon name="Hospital" size={14} className="text-muted" />
                                                <span>Fasilitas: {selectedStudy.metadata.InstitutionName}</span>
                                            </div>
                                        </>
                                    )}
                                </div>

                                {selectedStudy.modality === '3D_SCAN' && (
                                    <p className="mt-2 text-xs text-secondary">{selectedStudy.originalName}</p>
                                )}

                                {/* Extended DICOM & Acquisition Metadata Panel */}
                                <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4 bg-primary/5 rounded-2xl border border-primary/10 p-4 animate-fade-in max-w-4xl">
                                    {/* Patient Clinical Info */}
                                    <div className="space-y-1">
                                        <span className="text-[10px] font-bold uppercase tracking-wider text-muted">Informasi Pasien</span>
                                        <div className="text-xs text-secondary space-y-1">
                                            <p className="flex items-center gap-1.5">
                                                <span className="font-semibold text-primary">Tgl Lahir:</span>
                                                <span>{details.birthDate}</span>
                                            </p>
                                            <p className="flex items-center gap-1.5">
                                                <span className="font-semibold text-primary">Jenis Kelamin:</span>
                                                <span>{details.gender}</span>
                                            </p>
                                        </div>
                                    </div>

                                    {/* Study details */}
                                    <div className="space-y-1">
                                        <span className="text-[10px] font-bold uppercase tracking-wider text-muted">Detail Pemindaian</span>
                                        <div className="text-xs text-secondary space-y-1">
                                            <p className="flex items-center gap-1.5">
                                                <span className="font-semibold text-primary">Deskripsi:</span>
                                                <span className="truncate" title={details.description}>{details.description}</span>
                                            </p>
                                            <p className="flex items-center gap-1.5">
                                                <span className="font-semibold text-primary">Total Seri:</span>
                                                <span>{selectedStudy.series?.length || 0} seri</span>
                                            </p>
                                        </div>
                                    </div>

                                    {/* Acquisition Device Details */}
                                    <div className="space-y-1">
                                        <span className="text-[10px] font-bold uppercase tracking-wider text-muted">Informasi Perangkat</span>
                                        <div className="text-xs text-secondary space-y-1">
                                            <p className="flex items-center gap-1.5">
                                                <span className="font-semibold text-primary">Produsen:</span>
                                                <span className="truncate text-accent font-medium" title={details.manufacturer}>{details.manufacturer}</span>
                                            </p>
                                            <p className="flex items-center gap-1.5">
                                                <span className="font-semibold text-primary">Model Alat:</span>
                                                <span className="truncate" title={details.model}>{details.model}</span>
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            </div>

                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                            {isStudent && canManageStudy(selectedStudy) && (() => {
                                const sub = studentApprovalsByStudy[String(selectedStudy.id)];
                                const statusText = sub?.status === 'approved'
                                    ? 'DPJP Approved'
                                    : sub?.status === 'rejected'
                                        ? 'DPJP Rejected'
                                        : sub?.status === 'revision_requested'
                                            ? 'Revision Requested'
                                            : sub?.status === 'pending'
                                                ? 'Pending DPJP Review'
                                                : null;
                                return (
                                    <button
                                        type="button"
                                        onClick={() => setDpjpSubmitTarget(selectedStudy)}
                                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/15 px-3.5 text-xs font-semibold text-sky-700 dark:text-sky-200 whitespace-nowrap transition hover:bg-sky-500/25"
                                    >
                                        <AppIcon name="Send" size={14} />
                                        <span>{statusText ? `${statusText} · Submit` : 'Submit to DPJP'}</span>
                                    </button>
                                );
                            })()}
                            {canManageStudy(selectedStudy) && (
                                <button
                                    onClick={() => setPatientAssignTarget(selectedStudy)}
                                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-blue-500/25 bg-blue-500/10 px-3.5 text-xs font-semibold text-blue-700 whitespace-nowrap transition hover:bg-blue-500/20"
                                >
                                    <AppIcon name="UserRoundPen" size={14} />
                                    <span>{hasAssignedPatient(selectedStudy) ? 'Change Patient' : 'Assign Patient'}</span>
                                </button>
                            )}
                            {allowShare && !isStudent && canManageStudy(selectedStudy) && (
                                <button
                                    onClick={() => openShareModal(selectedStudy)}
                                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3.5 text-xs font-semibold text-emerald-700 whitespace-nowrap transition hover:bg-emerald-500/20"
                                >
                                    <AppIcon name="Share2" size={14} />
                                    <span>Bagikan</span>
                                </button>
                            )}
                            {allowDelete && canManageStudy(selectedStudy) && (
                                <button
                                    onClick={() => setDeleteTarget(selectedStudy)}
                                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3.5 text-xs font-semibold text-rose-700 whitespace-nowrap transition hover:bg-rose-500/20"
                                >
                                    <AppIcon name="Trash2" size={14} />
                                    <span>Hapus</span>
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Sub-Gallery Scan Grid or Study Captures */}
                    {studyCapturesOpen ? (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setStudyCapturesOpen(false);
                                        onToggleCaptures?.(selectedStudy, false);
                                    }}
                                    className="inline-flex items-center gap-2 text-xs font-semibold text-accent hover:underline"
                                >
                                    <AppIcon name="ArrowLeft" size={14} />
                                    <span>Kembali ke Study Scans</span>
                                </button>
                                <span className="text-xs font-bold uppercase tracking-wider text-muted">
                                    2D Captures ({selectedStudyCaptures.length})
                                </span>
                            </div>
                            <CaptureGalleryView
                                studyId={selectedStudy.id}
                                readOnly={readOnly || selectedStudy?.xcoreAccessScope === 'shared_with_me'}
                                refreshTrigger={refreshTrigger}
                                onOpenCapture={(cap) => onOpenCapture?.(cap, selectedStudy, { tab: 'studies', studyId: selectedStudy.id, openCaptures: true })}
                                onOpenSourceView={(cap) => onOpenSourceView?.(cap, selectedStudy)}
                                onOpenAnalysisCase={onOpenAnalysisCase}
                                onDeleted={(cap) => {
                                    setAllCaptures((prev) => prev.filter((item) => item.id !== cap.id));
                                    onCaptureDeleted?.(cap);
                                }}
                            />
                        </div>
                    ) : (
                        <div className="space-y-6">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <h3 className="text-xs font-bold uppercase tracking-wider text-muted flex items-center gap-2">
                                    <AppIcon name="FolderOpen" size={14} />
                                    <span>{selectedStudy.modality === '3D_SCAN' ? 'Status Pemindaian 3D' : (hasAssignedPatient(selectedStudy) ? 'Hasil Pemindaian Pasien' : 'Study Scans')} ({(selectedStudy.series?.length || 0) + 1})</span>
                                </h3>
                                {allowUpload && canManageStudy(selectedStudy) && (
                                    <button
                                        type="button"
                                        onClick={() => onUploadClick?.(selectedStudy)}
                                        className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                    >
                                        <AppIcon name="UploadCloud" size={17} />
                                        Unggah studi pasien
                                    </button>
                                )}
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                {(selectedStudy.series || []).map((series) => {
                                    const is3DScan = series.modality === '3D_SCAN' || selectedStudy.modality === '3D_SCAN';
                                    const isReady = series.status === 'ready';
                                    const isConverting = series.status === 'converting' || series.status === 'pending';
                                    const isFailed = series.status === 'failed';
                                    const isUnavailable = series.status === 'unavailable';
                                    const scanState = is3DScan ? scan3DGalleryState(selectedStudy) : null;
                                    const canOpen = isReady || is3DScan;
                                    const thumbnailPath = series.thumbnail_url || `/thumbnail/${selectedStudy.folderName || selectedStudy.id}/${series.series_uid}`;
                                    const thumbnailUrl = is3DScan
                                        ? (series.thumbnail_url || `/api/v1/x-core/3d-scans/${encodeURIComponent(selectedStudy.id)}/assets/preview.png`)
                                        : buildImagingUrl(thumbnailPath, buildStudyAssetParams(selectedStudy));
                                    const is3D = series.type === '3D Volume' || series.classification === '3D' || is3DScan;

                                    return (
                                        <div
                                            key={series.series_uid}
                                            className={`group relative bg-surface-elevated rounded-2xl border border-primary/10 overflow-hidden flex flex-col justify-between transition hover:shadow-theme-lg hover:border-primary/20 ${canOpen ? 'cursor-pointer' : ''}`}
                                            onClick={() => {
                                                if (canOpen) {
                                                    onSelectStudy(buildStudyFromCard({ study: selectedStudy, ...series }));
                                                }
                                            }}
                                        >
                                            <div className="space-y-4">
                                                {/* Thumbnail / Scan cover */}
                                                <div className="aspect-video bg-gray-900 flex items-center justify-center relative overflow-hidden">
                                                    {isReady ? (
                                                        <img
                                                            src={thumbnailUrl}
                                                            alt={series.title}
                                                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-102"
                                                            onError={(e) => {
                                                                e.target.style.display = 'none';
                                                            }}
                                                        />
                                                    ) : isFailed || isUnavailable ? (
                                                        <div className="absolute inset-0 bg-red-950/60 flex flex-col items-center justify-center gap-2 px-5 text-center text-white">
                                                            <AppIcon name="AlertCircle" size={28} className="text-red-300" />
                                                            <span className="text-xs font-semibold">{isUnavailable ? 'Status scan tidak tersedia' : (scanState?.isInsufficient ? 'Mesh belum memadai' : 'Rekonstruksi gagal')}</span>
                                                        </div>
                                                    ) : (
                                                        <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                                                            {scanState?.isCapturePending
                                                                ? <span className="text-xs font-semibold text-white">Menunggu rekaman video</span>
                                                                : <AppIcon name="Loader2" size={32} className="text-accent animate-spin" />}
                                                        </div>
                                                    )}

                                                    {/* Modality Tag */}
                                                    <span className={`absolute top-3 left-3 px-2.5 py-1 text-white text-[10px] font-bold uppercase rounded-md backdrop-blur-md flex items-center gap-1 ${getModalityBadgeClass(series.modality)}`}>
                                                        <AppIcon name={is3D ? 'Box' : 'Image'} size={12} />
                                                        {series.modality === 'CBCT' ? '3D CBCT' : series.modality === '3D_SCAN' ? (isReady ? 'Mesh 3D Eksperimental' : 'Rekaman Scan 3D') : series.modality === 'Panoramic' ? 'Panoramik' : series.modality === 'Cephalometric' ? 'Sefalometri' : series.modality}
                                                    </span>

                                                    {/* Modality raw description */}
                                                    <span className="absolute top-3 right-3 px-2 py-0.5 bg-black/55 text-white text-[10px] rounded-md backdrop-blur-md font-medium">
                                                        {series.modality === '3D_SCAN' ? (isReady ? 'STL/OBJ' : 'VIDEO') : series.modality}
                                                    </span>

                                                    {/* Inherited Series-level Access Badge */}
                                                    <div className="absolute bottom-3 left-3 z-10">
                                                        {renderAccessBadge(selectedStudy.xcoreAccessScope)}
                                                    </div>

                                                    {series.num_slices > 1 && (
                                                        <span className="absolute bottom-3 right-3 px-2 py-1 bg-black/55 text-white text-[10px] rounded-md backdrop-blur-md font-semibold text-cyan-400">
                                                            {series.num_slices} slices
                                                        </span>
                                                    )}
                                                </div>

                                                {/* Series description */}
                                                <div className="px-5 pb-3 space-y-1.5">
                                                    <h4 className="font-bold text-primary text-sm line-clamp-1 group-hover:text-accent transition-colors">
                                                        {series.title || (is3DScan ? 'Dental 3D Surface Mesh' : is3D ? 'Volume 3D CBCT' : `Scan 2D ${series.modality}`)}
                                                    </h4>
                                                    <p className="text-xs text-secondary leading-relaxed">
                                                        {is3DScan ? (isReady ? 'Mesh eksperimental; cakupan gigi belum diverifikasi' : (isUnavailable ? 'Hubungan ke server perlu diperiksa' : (isFailed ? 'Belum ada mesh yang dapat dilihat' : (scanState?.isCapturePending ? 'Menunggu unggahan video' : 'Video sedang diproses')))) : is3D ? '3D CBCT Volumetric Scan' : `2D ${series.modality} Scan`}
                                                    </p>

                                                    {(isFailed || isUnavailable) && is3DScan && (
                                                        <p role="alert" className="text-xs text-red-600 leading-relaxed">{scanState?.failureReason}</p>
                                                    )}

                                                    {/* Series Metadata row */}
                                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-secondary font-medium pt-1 border-t border-primary/5">
                                                        <span className="flex items-center gap-1">
                                                            <AppIcon name="Fingerprint" size={10} className="text-muted" />
                                                            <span>UID: {series.series_uid.substring(0, 8)}...</span>
                                                        </span>
                                                        {is3DScan && series.confidence && (
                                                            <>
                                                                <span className="text-muted">•</span>
                                                                <span className="text-emerald-500 font-bold">
                                                                    Conf: {Math.round(series.confidence * 100)}%
                                                                </span>
                                                            </>
                                                        )}
                                                        {series.num_slices > 0 && !is3DScan && (
                                                            <>
                                                                <span className="text-muted">•</span>
                                                                <span className="flex items-center gap-1">
                                                                    <AppIcon name="Layers" size={10} className="text-muted" />
                                                                    <span>{series.num_slices} slices</span>
                                                                </span>
                                                            </>
                                                        )}
                                                    </div>

                                                    {isConverting && (!is3DScan || scanState?.isProcessing) && (
                                                        <div className="pt-3 space-y-1.5">
                                                            <div className="flex justify-between text-[10px] text-accent font-semibold uppercase tracking-wider">
                                                                <span>{series.conversionStage?.replace('_', ' ') || 'Memproses Rekonstruksi'}</span>
                                                                {series.conversionProgress > 0 && <span>{series.conversionProgress}%</span>}
                                                            </div>
                                                            <div className="h-1.5 w-full bg-primary/10 rounded-full overflow-hidden">
                                                                <div
                                                                    className="h-full bg-accent transition-all duration-300"
                                                                    style={{ width: `${series.conversionProgress || 5}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Action button */}
                                            <div className="p-5 pt-0">
                                                {canOpen ? (
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            onSelectStudy(buildStudyFromCard({ study: selectedStudy, ...series }));
                                                        }}
                                                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-accent hover:bg-accent-hover text-white rounded-xl text-xs font-semibold transition shadow-sm hover:shadow-accent/20"
                                                    >
                                                        <AppIcon name="ExternalLink" size={14} />
                                                        <span>{is3DScan ? (isReady ? 'Buka Viewer 3D Scan' : (isFailed ? 'Lihat Kegagalan Scan' : 'Lihat Status Scan')) : 'Buka Viewer'}</span>
                                                    </button>
                                                ) : (
                                                    <div className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-primary/5 border border-primary/10 text-muted rounded-xl text-xs font-semibold italic cursor-not-allowed">
                                                        <AppIcon name="Loader2" size={14} className="animate-spin" />
                                                        <span>Memproses...</span>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}

                                {/* Single Captures Folder Card — expands all captures in this study */}
                                <div
                                    onClick={() => {
                                        setStudyCapturesOpen(true);
                                        onToggleCaptures?.(selectedStudy, true);
                                    }}
                                    className="group relative bg-surface-elevated rounded-2xl border border-primary/10 overflow-hidden flex flex-col justify-between transition hover:shadow-theme-lg hover:border-accent/40 cursor-pointer"
                                >
                                    <div className="space-y-4">
                                        <div className="aspect-video bg-slate-950 flex items-center justify-center relative overflow-hidden">
                                            {selectedStudyCaptures[0]?.image_url ? (
                                                <CaptureThumb
                                                    imageUrl={selectedStudyCaptures[0].image_url}
                                                    alt={selectedStudyCaptures[0].title}
                                                />
                                            ) : (
                                                <div className="flex flex-col items-center gap-2 text-slate-500">
                                                    <AppIcon name="Camera" size={28} />
                                                    <span className="text-[11px]">Belum ada capture</span>
                                                </div>
                                            )}
                                            <span className="absolute top-3 left-3 px-2.5 py-1 bg-emerald-600/90 text-white text-[10px] font-bold uppercase rounded-md backdrop-blur-md flex items-center gap-1">
                                                <AppIcon name="Camera" size={12} />
                                                CAPTURES
                                            </span>
                                            <span className="absolute bottom-3 right-3 px-2 py-0.5 bg-black/70 text-emerald-300 text-[10px] font-mono font-semibold rounded-md backdrop-blur-sm">
                                                {selectedStudyCaptures.length} {selectedStudyCaptures.length === 1 ? 'capture' : 'captures'}
                                            </span>
                                        </div>
                                        <div className="px-5">
                                            <h4 className="font-bold text-primary text-sm truncate">2D Region Captures</h4>
                                            <p className="text-xs text-secondary mt-0.5">
                                                {selectedStudyCaptures.length > 0
                                                    ? `${selectedStudyCaptures.length} hasil tangkapan terkalibrasi • klik untuk kelola & rename`
                                                    : 'Buka viewer 3D/MPR dan klik Capture (S) untuk menyimpan area'}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="p-5 pt-4">
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setStudyCapturesOpen(true);
                                                onToggleCaptures?.(selectedStudy, true);
                                            }}
                                            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-accent hover:bg-accent-hover text-white rounded-xl text-xs font-semibold transition shadow-sm"
                                        >
                                            <AppIcon name="Images" size={14} />
                                            <span>Buka Captures ({selectedStudyCaptures.length})</span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            ) : (
                <>
                    {/* Header Actions */}
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                            <div className="relative flex-1 min-w-[200px] sm:max-w-md">
                                <AppIcon name="Search" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                                <input
                                    type="text"
                                    placeholder="Search details..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-primary/20 bg-surface text-sm focus:ring-2 focus:ring-accent outline-none"
                                />
                            </div>
                            <div className="flex flex-wrap items-center rounded-xl border border-primary/15 bg-surface p-1 text-xs gap-1">
                                <button
                                    type="button"
                                    onClick={() => setScopeFilter('all')}
                                    className={`min-h-[36px] rounded-lg px-3 py-1.5 font-semibold transition ${scopeFilter === 'all'
                                            ? 'bg-accent text-white'
                                            : 'text-secondary hover:text-primary'
                                        }`}
                                >
                                    Semua ({studiesWithSeries.length})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setScopeFilter('mine')}
                                    className={`min-h-[36px] rounded-lg px-3 py-1.5 font-semibold transition ${scopeFilter === 'mine'
                                            ? 'bg-accent text-white'
                                            : 'text-secondary hover:text-primary'
                                        }`}
                                >
                                    Milik Saya ({ownedStudiesCount})
                                </button>
                                {!isStudent && (
                                    <button
                                        type="button"
                                        onClick={() => setScopeFilter('shared_with_me')}
                                        className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${scopeFilter === 'shared_with_me'
                                                ? 'bg-cyan-600 text-white'
                                                : 'text-secondary hover:text-primary'
                                            }`}
                                    >
                                        <AppIcon name="Share2" size={12} />
                                        <span>Shared With Me ({sharedFilterCount})</span>
                                    </button>
                                )}
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {connectionStatus === 'connected' && (
                                <div className="flex min-h-[40px] items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-600">
                                    <span className="h-2 w-2 rounded-full bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.15)]" />
                                    Live
                                </div>
                            )}
                            <button
                                onClick={() => setViewMode('grid')}
                                aria-label="Grid view"
                                className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center p-2 rounded-lg border ${viewMode === 'grid' ? 'bg-accent/10 border-accent text-accent' : 'border-primary/20 text-muted'}`}
                            >
                                <AppIcon name="LayoutGrid" size={18} />
                            </button>
                            <button
                                onClick={() => setViewMode('list')}
                                aria-label="List view"
                                className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center p-2 rounded-lg border ${viewMode === 'list' ? 'bg-accent/10 border-accent text-accent' : 'border-primary/20 text-muted'}`}
                            >
                                <AppIcon name="List" size={18} />
                            </button>
                            <button
                                onClick={() => {
                                    setCompareMode((current) => !current);
                                    setSelectedCompareIds([]);
                                }}
                                className={`min-h-[40px] flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition ${compareMode ? 'border-cyan-500 bg-cyan-500/10 text-cyan-600' : 'border-primary/20 text-muted hover:text-primary'}`}
                            >
                                <AppIcon name="Columns2" size={17} />
                                <span>Compare</span>
                            </button>
                            {compareMode && selectedCompareCards.length === 2 && (
                                <button
                                    onClick={handleCompareSelected}
                                    className="min-h-[40px] flex items-center gap-2 rounded-xl bg-cyan-600 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-cyan-500"
                                >
                                    <AppIcon name="GitCompare" size={17} />
                                    <span>Compare Selected</span>
                                </button>
                            )}
                            {allowUpload && (
                                <button
                                    onClick={() => onUploadClick?.()}
                                    className="min-h-[40px] flex items-center gap-2 px-4 py-2 bg-accent text-white rounded-xl hover:bg-accent-hover transition shadow-sm text-sm font-medium"
                                >
                                    <AppIcon name="UploadCloud" size={18} />
                                    <span>New Scan</span>
                                </button>
                            )}
                        </div>
                    </div>

                    {loading || fetchingSeries ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                            {Array.from({
                                length: studies && studies.length > 0
                                    ? studies.length
                                    : cachedStudies && cachedStudies.length > 0
                                        ? cachedStudies.length
                                        : 3
                            }).map((_, idx) => (
                                <div key={idx} className="bg-surface-elevated rounded-2xl border border-primary/10 overflow-hidden animate-pulse">
                                    {/* Cover placeholder with overlay badges */}
                                    <div className="aspect-video bg-slate-900 relative overflow-hidden flex items-center justify-center">
                                        <AppIcon name="FolderOpen" size={48} className="text-slate-800 dark:text-slate-700" />

                                        {/* Modality tags placeholder */}
                                        <div className="absolute top-2 left-2 flex gap-1.5">
                                            <div className="w-16 h-4 bg-slate-800 dark:bg-slate-700 rounded" />
                                        </div>

                                        {/* Access badge placeholder */}
                                        <div className="absolute top-2 right-2">
                                            <div className="w-14 h-4 bg-slate-800 dark:bg-slate-700 rounded" />
                                        </div>

                                        {/* Scan count badge placeholder */}
                                        <span className="absolute bottom-2 left-2 px-2 py-1 bg-black/55 text-cyan-400/50 text-[10px] rounded backdrop-blur-sm font-semibold flex items-center gap-1">
                                            <AppIcon name="Layers" size={10} className="stroke-[2.5]" />
                                            <div className="w-8 h-2.5 bg-cyan-400/20 rounded" />
                                        </span>

                                        {/* Folder size badge placeholder */}
                                        <span className="absolute bottom-2 right-2 px-2 py-1 bg-black/55 text-white/50 text-[10px] rounded backdrop-blur-sm font-medium">
                                            <div className="w-12 h-2.5 bg-white/20 rounded" />
                                        </span>
                                    </div>

                                    {/* Info placeholder */}
                                    <div className="p-4 space-y-2">
                                        <div className="flex justify-between items-start">
                                            <div className="min-w-0 flex-1">
                                                <div className="h-3.5 bg-slate-200 dark:bg-slate-700 rounded w-3/4" />
                                                <div className="h-2.5 bg-slate-200/80 dark:bg-slate-700/80 rounded w-1/3 mt-1.5" />
                                                <div className="h-2 bg-slate-200/60 dark:bg-slate-700/60 rounded w-2/3 mt-1.5" />
                                            </div>
                                            <AppIcon name="ChevronRight" size={16} className="text-slate-300 dark:text-slate-700 mt-0.5" />
                                        </div>

                                        <div className="pt-2 border-t border-primary/10 flex justify-between items-center text-xs text-secondary">
                                            <div className="h-2.5 bg-slate-200/70 dark:bg-slate-700/70 rounded w-16" />
                                            <div className="flex items-center gap-2">
                                                <div className="h-2.5 bg-slate-200/80 dark:bg-slate-700/80 rounded w-12" />
                                                <div className="p-1 rounded text-slate-300 dark:text-slate-700">
                                                    <AppIcon name="Share2" size={14} />
                                                </div>
                                                <div className="p-1 rounded text-slate-300 dark:text-slate-700">
                                                    <AppIcon name="Trash2" size={14} />
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : error ? (
                        <div className="flex justify-center py-20">
                            <div className="flex flex-col items-center gap-4 text-red-500 bg-red-50 p-6 rounded-xl border border-red-100">
                                <AppIcon name="AlertCircle" size={40} />
                                <p className="font-medium">Failed to load studies</p>
                                <p className="text-sm opacity-80 max-w-md text-center">{extractErrorMessage(error, 'An unexpected error occurred.')}</p>
                                <button
                                    onClick={handleRetrySeriesLoad}
                                    className="text-xs underline hover:text-red-700 mt-2"
                                >
                                    Retry
                                </button>
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {serviceErrorStudies.length > 0 && (
                                <div className="bg-red-50 border border-red-200 rounded-2xl p-4">
                                    <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                                        <div className="flex items-center gap-2">
                                            <AppIcon name="AlertCircle" size={18} className="text-red-500" />
                                            <span className="font-semibold text-red-700 text-sm">
                                                {serviceErrorStudies.length} study {serviceErrorStudies.length === 1 ? 'preview' : 'previews'} unavailable
                                            </span>
                                            <span className="text-xs text-red-500">— The imaging service could not be reached or returned an error.</span>
                                        </div>
                                        <button
                                            onClick={handleRetrySeriesLoad}
                                            className="text-xs font-medium text-red-600 underline hover:text-red-700"
                                        >
                                            Retry
                                        </button>
                                    </div>
                                    <div className="space-y-2">
                                        {serviceErrorStudies.map(study => (
                                            <div key={study.id} className="bg-white rounded-lg px-4 py-3 border border-red-100">
                                                <div className="flex items-start gap-3">
                                                    <AppIcon name="AlertCircle" size={16} className="text-red-400 mt-0.5" />
                                                    <div className="min-w-0">
                                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                                            <span className="text-sm font-medium text-primary">{study.patientName}</span>
                                                            <span className="text-xs text-secondary">{study.patientIdDisplay}</span>
                                                            <span className="text-xs text-red-500">({study.folderName})</span>
                                                        </div>
                                                        <p className="text-xs text-red-500 mt-1">{extractErrorMessage(study.seriesLoadError, IMAGING_SERVICE_OFFLINE_MESSAGE)}</p>
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Orphan Studies Warning — DB records with missing files */}
                            {orphanStudies.length > 0 && (
                                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4">
                                    <div className="flex items-center gap-2 mb-3">
                                        <AppIcon name="AlertTriangle" size={18} className="text-amber-500" />
                                        <span className="font-semibold text-amber-700 text-sm">
                                            {orphanStudies.length} orphan {orphanStudies.length === 1 ? 'study' : 'studies'} found
                                        </span>
                                        <span className="text-xs text-amber-500">— No scan files found on disk. Delete record to free storage.</span>
                                    </div>
                                    <div className="space-y-2">
                                        {orphanStudies.map(study => (
                                            <div key={study.id} className="flex items-center justify-between bg-white rounded-lg px-4 py-2 border border-amber-100">
                                                <div className="flex items-center gap-3">
                                                    <AppIcon name="FileWarning" size={16} className="text-amber-400" />
                                                    <div>
                                                        <span className="text-sm font-medium text-primary">{study.patientName}</span>
                                                        <span className="text-xs text-secondary ml-2">{study.patientIdDisplay}</span>
                                                        <span className="text-xs text-amber-500 ml-2">({study.folderName})</span>
                                                    </div>
                                                </div>
                                                {allowDelete && canManageStudy(study) && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); setDeleteTarget(study); }}
                                                        className="flex items-center gap-1.5 px-3 py-1.5 bg-red-500 hover:bg-red-600 text-white rounded-lg text-xs font-medium transition"
                                                    >
                                                        <AppIcon name="Trash2" size={14} />
                                                        Delete Record
                                                    </button>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {scopeFilter === 'shared_with_me' && !isStudent && sharedAnalysisCases.length > 0 && (
                                <div className="rounded-2xl border border-cyan-500/30 bg-surface-elevated p-4 space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-400 flex items-center gap-2">
                                            <AppIcon name="Files" size={14} />
                                            <span>Shared Complete Cases — Read-Only ({sharedAnalysisCases.length})</span>
                                        </h3>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                        {sharedAnalysisCases.map((sharedCase) => (
                                            <div key={sharedCase.id} className="rounded-xl border border-primary/15 bg-surface p-4 flex flex-col justify-between gap-3">
                                                <div className="space-y-1.5">
                                                    <div className="flex items-start justify-between gap-2">
                                                        <h4 className="font-semibold text-sm text-primary line-clamp-1">{sharedCase.title}</h4>
                                                        <span className="shrink-0 rounded border border-cyan-500/35 bg-cyan-500/10 px-1.5 py-0.5 text-[9px] font-bold uppercase text-cyan-400">
                                                            Read-Only
                                                        </span>
                                                    </div>
                                                    <p className="text-xs text-secondary truncate">Pasien: {sharedCase.patient_name}</p>
                                                    {sharedCase.creator_name && (
                                                        <p className="text-[11px] text-secondary truncate">Dari: {sharedCase.creator_name}</p>
                                                    )}
                                                    <div className="flex flex-wrap gap-1.5 pt-1 text-[10px]">
                                                        <span className="rounded bg-primary/5 px-1.5 py-0.5 text-secondary">
                                                            {sharedCase.item_count} citra
                                                        </span>
                                                        <span className={`rounded px-1.5 py-0.5 font-semibold ${sharedCase.shared_include_implant_plan === false ? 'bg-slate-700/40 text-muted' : 'bg-emerald-500/10 text-emerald-500'}`}>
                                                            Implant &amp; Nerve: {sharedCase.shared_include_implant_plan === false ? 'Tidak' : 'Ya'}
                                                        </span>
                                                        <span className={`rounded px-1.5 py-0.5 font-semibold ${sharedCase.shared_include_reports === false ? 'bg-slate-700/40 text-muted' : 'bg-emerald-500/10 text-emerald-500'}`}>
                                                            PDF: {sharedCase.shared_include_reports === false ? 'Tidak' : `${sharedCase.report_count} file`}
                                                        </span>
                                                    </div>
                                                </div>
                                                <div className="flex flex-wrap gap-2">
                                                    <button
                                                        type="button"
                                                        disabled={openingSharedCaseId === sharedCase.id}
                                                        onClick={() => handleOpenSharedCaseInWorkstation(sharedCase)}
                                                        className="flex-1 rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                                                    >
                                                        {openingSharedCaseId === sharedCase.id ? 'Membuka…' : 'Buka Workstation (Read-Only)'}
                                                    </button>
                                                    {onOpenAnalysisCase && (
                                                        <button
                                                            type="button"
                                                            onClick={() => onOpenAnalysisCase(sharedCase.id)}
                                                            className="rounded-lg border border-primary/20 px-3 py-2 text-xs font-semibold text-primary hover:bg-primary/5"
                                                        >
                                                            Detail &amp; PDF
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {viewMode === 'grid' ? (
                                compareMode ? (
                                    // Series Grid (For Comparison Mode)
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                                        {seriesCards.length === 0 ? (
                                            <div className="col-span-full flex flex-col items-center justify-center py-24 px-4 text-center rounded-3xl border-2 border-dashed border-primary/10 bg-surface/50">
                                                <div className="w-20 h-20 bg-accent/10 rounded-full flex items-center justify-center mb-6 ring-8 ring-accent/5">
                                                    <AppIcon name={emptyState.icon} size={40} className="text-accent" />
                                                </div>
                                                <h3 className="text-xl font-semibold text-primary mb-2">
                                                    {emptyState.title}
                                                </h3>
                                                <p className="text-secondary max-w-sm mb-8 text-sm leading-relaxed">
                                                    {emptyState.description}
                                                </p>
                                            </div>
                                        ) : seriesCards.map(card => {
                                            const isReady = card.status === 'ready';
                                            const isFailed = card.status === 'failed';
                                            const isUnavailable = card.status === 'unavailable';
                                            const isCompareSelected = selectedCompareIds.includes(card.id);

                                            return (
                                                <div
                                                    key={card.id}
                                                    onClick={() => {
                                                        if (!isReady) return;
                                                        toggleCompareSelection(card);
                                                    }}
                                                    className={`group relative bg-surface-elevated rounded-2xl border overflow-hidden transition ${isCompareSelected ? 'border-cyan-500 ring-2 ring-cyan-500/20' : 'border-primary/10'} ${isReady
                                                        ? 'hover:shadow-theme-lg cursor-pointer'
                                                        : 'opacity-75 cursor-not-allowed'
                                                        }`}
                                                >
                                                    <div className="absolute right-3 top-3 z-20 rounded-xl border border-white/20 bg-black/65 p-2 backdrop-blur">
                                                        <input
                                                            type="checkbox"
                                                            checked={isCompareSelected}
                                                            readOnly
                                                            className="h-4 w-4 accent-cyan-500"
                                                            aria-label="Select for comparison"
                                                        />
                                                    </div>
                                                    {/* Series Thumbnail */}
                                                    <div className="aspect-video bg-gray-900 flex items-center justify-center relative overflow-hidden">
                                                        {isReady ? (
                                                            <>
                                                                <img
                                                                    src={card.thumbnailUrl}
                                                                    alt={card.title}
                                                                    className="w-full h-full object-cover"
                                                                    onError={(e) => {
                                                                        e.target.style.display = 'none';
                                                                        e.target.nextSibling.style.display = 'flex';
                                                                    }}
                                                                />
                                                                <div className="absolute inset-0 items-center justify-center hidden">
                                                                    <AppIcon name={card.type === '3D Volume' ? 'Box' : 'Image'} size={48} className="text-gray-700" />
                                                                </div>
                                                            </>
                                                        ) : isFailed || isUnavailable ? (
                                                            <div className="absolute inset-0 bg-red-950/60 flex flex-col items-center justify-center gap-2 text-white">
                                                                <AppIcon name="AlertCircle" size={24} className="text-red-300" />
                                                                <span className="text-xs font-semibold">{isUnavailable ? 'Status tidak tersedia' : 'Rekonstruksi gagal'}</span>
                                                            </div>
                                                        ) : (
                                                            <div className="absolute inset-0 bg-black/60 flex items-center justify-center px-6">
                                                                <div className="flex flex-col items-center gap-3 w-full">
                                                                    <AppIcon name="Loader2" size={24} className="text-accent animate-spin" />
                                                                    <div className="w-full space-y-1.5">
                                                                        <div className="flex justify-between text-[10px] text-white font-medium uppercase tracking-wider">
                                                                            <span>{card.conversionStage?.replace('_', ' ') || (card.status === 'converting' ? 'Processing' : 'Queued')}</span>
                                                                            {card.conversionProgress > 0 && <span>{card.conversionProgress}%</span>}
                                                                        </div>
                                                                        <div className="h-1 w-full bg-white/20 rounded-full overflow-hidden">
                                                                            <div
                                                                                className="h-full bg-accent transition-all duration-500 ease-out shadow-[0_0_8px_rgba(var(--accent-rgb),0.5)]"
                                                                                style={{ width: `${card.conversionProgress || 5}%` }}
                                                                            />
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        )}

                                                        {/* Type Badge */}
                                                        <span className="absolute top-2 left-2 px-2 py-1 bg-black/70 text-white text-xs rounded-md backdrop-blur-sm flex items-center gap-1">
                                                            <AppIcon name={card.type === '3D Volume' ? 'Box' : 'Image'} size={12} />
                                                            {card.type}
                                                        </span>

                                                        {/* Modality Badge */}
                                                        <span className="absolute top-2 right-2 px-2 py-1 bg-black/50 text-white text-xs rounded-md backdrop-blur-sm">
                                                            {card.modality}
                                                        </span>

                                                        {card.num_slices > 1 && (
                                                            <span className="absolute bottom-2 right-2 px-2 py-1 bg-cyan-500/80 text-white text-xs rounded-md backdrop-blur-sm font-medium">
                                                                {card.num_slices} slices
                                                            </span>
                                                        )}
                                                    </div>

                                                    <div className="p-4 space-y-2">
                                                        <div className="flex justify-between items-start">
                                                            <div>
                                                                <h3 className="font-semibold text-primary">{card.patientName}</h3>
                                                                <p className="text-xs text-cyan-500 font-medium">{card.title}</p>
                                                                <p className="text-xs text-secondary">{card.patientIdDisplay}</p>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    // Patient Study Grid (Default Gallery Mode)
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                                        {healthyStudies.length === 0 ? (
                                            <div className="col-span-full flex flex-col items-center justify-center py-24 px-4 text-center rounded-3xl border-2 border-dashed border-primary/10 bg-surface/50">
                                                <div className="w-20 h-20 bg-accent/10 rounded-full flex items-center justify-center mb-6 ring-8 ring-accent/5">
                                                    <AppIcon name={emptyState.icon} size={40} className="text-accent" />
                                                </div>
                                                <h3 className="text-xl font-semibold text-primary mb-2">
                                                    {emptyState.title}
                                                </h3>
                                                <p className="text-secondary max-w-sm mb-8 text-sm leading-relaxed">
                                                    {emptyState.description}
                                                </p>
                                                {!searchQuery && allowUpload && (
                                                    <button
                                                        onClick={() => onUploadClick?.()}
                                                        className="flex items-center gap-2 px-6 py-3 bg-accent text-white rounded-xl hover:bg-accent-hover transition shadow-lg shadow-accent/20 hover:shadow-accent/40 hover:-translate-y-0.5"
                                                    >
                                                        <AppIcon name="UploadCloud" size={20} />
                                                        <span>Upload First Study</span>
                                                    </button>
                                                )}
                                            </div>
                                        ) : healthyStudies.map(study => {
                                            const studyModalities = getStudyModalities(study);
                                            const thumbnailUrl = getStudyThumbnail(study);
                                            const folderSize = formatBytes(study.sizeInBytes);
                                            const isConverting = hasIncompleteSeries(study);

                                            return (
                                                <div
                                                    key={study.id}
                                                    onClick={() => {
                                                        setSelectedStudyDetails(study);
                                                        onOpenStudyDetails?.(study);
                                                    }}
                                                    className="group relative bg-surface-elevated rounded-2xl border border-primary/10 overflow-hidden transition hover:shadow-theme-lg cursor-pointer"
                                                >
                                                    {/* Study Cover Image */}
                                                    <div className="aspect-video bg-gray-900 flex items-center justify-center relative overflow-hidden">
                                                        {thumbnailUrl ? (
                                                            <img
                                                                src={thumbnailUrl}
                                                                alt={study.patientName}
                                                                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-102"
                                                            />
                                                        ) : (
                                                            <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                                                                <AppIcon name="FolderOpen" size={48} className="text-gray-700" />
                                                            </div>
                                                        )}

                                                        {/* Modalities badges list */}
                                                        <div className="absolute top-2 left-2 flex flex-wrap gap-1.5 z-10">
                                                            {studyModalities.map(mod => (
                                                                <span
                                                                    key={mod}
                                                                    className={`px-2 py-0.5 text-[10px] font-semibold rounded backdrop-blur-sm text-white ${getModalityBadgeClass(mod)}`}
                                                                >
                                                                    {mod}
                                                                </span>
                                                            ))}
                                                        </div>

                                                        {/* Access Badge */}
                                                        <div className="absolute top-2 right-2 z-10">
                                                            {renderAccessBadge(study.xcoreAccessScope)}
                                                        </div>

                                                        {/* Series / Scan Count Badge */}
                                                        <span className="absolute bottom-2 left-2 px-2 py-1 bg-black/55 text-cyan-400 text-[10px] rounded backdrop-blur-sm font-semibold flex items-center gap-1">
                                                            <AppIcon name="Layers" size={10} className="stroke-[2.5]" />
                                                            <span>{study.series?.length || 0} Scan</span>
                                                        </span>

                                                        {/* Folder Size Badge */}
                                                        <span className="absolute bottom-2 right-2 px-2 py-1 bg-black/55 text-white text-[10px] rounded backdrop-blur-sm font-medium">
                                                            {folderSize}
                                                        </span>
                                                    </div>

                                                    <div className="p-4 space-y-2">
                                                        <div className="flex justify-between items-start">
                                                            <div className="min-w-0 flex-1">
                                                                <h3 className="font-semibold text-primary truncate group-hover:text-accent transition-colors">{study.patientName}</h3>
                                                                <p className="text-xs text-secondary mt-0.5">{study.patientIdDisplay}</p>
                                                                <p className="text-[11px] text-muted truncate mt-1">Folder: {study.originalName}</p>
                                                                {study.metadata?.InstitutionName && (
                                                                    <p className="text-[10px] text-secondary flex items-center gap-1 mt-1 font-medium truncate">
                                                                        <AppIcon name="Hospital" size={10} className="text-muted shrink-0" />
                                                                        <span className="truncate">{study.metadata.InstitutionName}</span>
                                                                    </p>
                                                                )}
                                                            </div>
                                                            <AppIcon name="ChevronRight" size={16} className="text-muted group-hover:text-accent transition-transform group-hover:translate-x-1 mt-0.5" />
                                                        </div>


                                                        <div className="pt-2 border-t border-primary/10 flex justify-between items-center text-xs text-secondary">
                                                            <span>{study.dateDisplay}</span>
                                                            <div className="flex items-center gap-2">
                                                                <span className={
                                                                    isConverting
                                                                        ? 'text-blue-500 font-medium'
                                                                        : study.statusDisplay === 'Analyzed'
                                                                            ? 'text-emerald-500 font-medium'
                                                                            : 'text-amber-500'
                                                                }>
                                                                    {isConverting ? 'Processing' : study.statusDisplay}
                                                                </span>
                                                                {isStudent && canManageStudy(study) && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            setDpjpSubmitTarget(study);
                                                                        }}
                                                                        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-1 font-semibold text-sky-700 dark:text-sky-300 transition hover:bg-sky-500/20"
                                                                        title="Submit Study to DPJP"
                                                                    >
                                                                        <AppIcon name="Send" size={12} />
                                                                        <span>{studentApprovalsByStudy[String(study.id)]?.status === 'pending' ? 'Pending' : 'Submit DPJP'}</span>
                                                                    </button>
                                                                )}
                                                                {canManageStudy(study) && (
                                                                    <button
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            setPatientAssignTarget(study);
                                                                        }}
                                                                        className={hasAssignedPatient(study)
                                                                            ? 'rounded p-1 text-muted transition hover:bg-blue-50 hover:text-blue-600'
                                                                            : 'inline-flex items-center gap-1 rounded-lg border border-blue-500/20 bg-blue-500/10 px-2 py-1 font-semibold text-blue-700 transition hover:bg-blue-500/20'}
                                                                        title={hasAssignedPatient(study) ? 'Change Patient' : 'Assign Patient'}
                                                                        aria-label={hasAssignedPatient(study) ? 'Change patient assignment' : 'Assign study to patient'}
                                                                    >
                                                                        <AppIcon name="UserRoundPen" size={14} />
                                                                        {!hasAssignedPatient(study) && <span>Assign</span>}
                                                                    </button>
                                                                )}
                                                                {allowShare && !isStudent && canManageStudy(study) && (
                                                                    <button
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            openShareModal(study);
                                                                        }}
                                                                        className="p-1 hover:bg-emerald-50 hover:text-emerald-600 rounded transition text-muted"
                                                                        title="Share Study"
                                                                    >
                                                                        <AppIcon name="Share2" size={14} />
                                                                    </button>
                                                                )}
                                                                {allowDelete && canManageStudy(study) && (
                                                                    <button
                                                                        onClick={(e) => { e.stopPropagation(); setDeleteTarget(study); }}
                                                                        className="p-1 hover:bg-red-50 hover:text-red-500 rounded transition text-muted"
                                                                        title="Delete Study"
                                                                    >
                                                                        <AppIcon name="Trash2" size={14} />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )
                            ) : (
                                compareMode ? (
                                    // Series List Table (For Comparison Mode)
                                    <div className="bg-surface-elevated rounded-2xl border border-primary/10 overflow-hidden">
                                        <table className="w-full text-left text-sm">
                                            <thead className="bg-surface border-b border-primary/10">
                                                <tr>
                                                    <th className="px-6 py-4 font-medium text-secondary">Status</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Patient</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Series</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Type</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Modality</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Slices</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Access</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Date</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Action</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-primary/5">
                                                {seriesCards.map(card => {
                                                    const isCompareSelected = selectedCompareIds.includes(card.id);
                                                    return (
                                                        <tr key={card.id} className="hover:bg-primary/5 transition">
                                                            <td className="px-6 py-4">
                                                                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${card.statusDisplay === 'Analyzed' ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600'
                                                                    }`}>
                                                                    <span className={`w-1.5 h-1.5 rounded-full ${card.statusDisplay === 'Analyzed' ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`}></span>
                                                                    {card.statusDisplay}
                                                                </span>
                                                            </td>
                                                            <td className="px-6 py-4 font-medium text-primary">{card.patientName}</td>
                                                            <td className="px-6 py-4 text-cyan-600 font-medium text-xs">{card.title}</td>
                                                            <td className="px-6 py-4">
                                                                <span className="flex items-center gap-1 text-xs">
                                                                    <AppIcon name={card.type === '3D Volume' ? 'Box' : 'Image'} size={14} className="text-accent" />
                                                                    {card.type}
                                                                </span>
                                                            </td>
                                                            <td className="px-6 py-4">
                                                                <span className="px-2 py-1 rounded bg-secondary/10 text-secondary text-xs">{card.modality}</span>
                                                            </td>
                                                            <td className="px-6 py-4 text-secondary">{card.num_slices}</td>
                                                            <td className="px-6 py-4">
                                                                {renderAccessBadge(card.study?.xcoreAccessScope)}
                                                            </td>
                                                            <td className="px-6 py-4 text-secondary">{card.dateDisplay}</td>
                                                            <td className="px-6 py-4">
                                                                <button
                                                                    onClick={() => toggleCompareSelection(card)}
                                                                    className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${isCompareSelected ? 'bg-cyan-500 text-white' : 'bg-slate-100 text-slate-600 hover:bg-cyan-50 hover:text-cyan-600'}`}
                                                                >
                                                                    <AppIcon name={isCompareSelected ? 'CheckSquare' : 'Square'} size={16} />
                                                                    Select
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>

                                        </table>
                                    </div>
                                ) : (
                                    // Patient Study Table (Default Gallery Mode)
                                    <div className="bg-surface-elevated rounded-2xl border border-primary/10 overflow-hidden">
                                        <table className="w-full text-left text-sm">
                                            <thead className="bg-surface border-b border-primary/10">
                                                <tr>
                                                    <th className="px-6 py-4 font-medium text-secondary">Status</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Patient</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Modality</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Folder Size</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Scans</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Access</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Date</th>
                                                    <th className="px-6 py-4 font-medium text-secondary">Action</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-primary/5">
                                                {healthyStudies.map(study => {
                                                    const studyModalities = getStudyModalities(study);
                                                    const folderSize = formatBytes(study.sizeInBytes);

                                                    return (
                                                        <tr
                                                            key={study.id}
                                                            className="hover:bg-primary/5 transition cursor-pointer"
                                                            onClick={() => {
                                                                setSelectedStudyDetails(study);
                                                                onOpenStudyDetails?.(study);
                                                            }}
                                                        >
                                                            <td className="px-6 py-4">
                                                                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${study.statusDisplay === 'Analyzed' ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600'
                                                                    }`}>
                                                                    <span className={`w-1.5 h-1.5 rounded-full ${study.statusDisplay === 'Analyzed' ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`}></span>
                                                                    {study.statusDisplay}
                                                                </span>
                                                            </td>
                                                            <td className="px-6 py-4 font-medium text-primary">
                                                                <div>
                                                                    <span className="text-sm font-semibold">{study.patientName}</span>
                                                                    <span className="text-xs text-secondary block">{study.patientIdDisplay}</span>
                                                                </div>
                                                            </td>
                                                            <td className="px-6 py-4">
                                                                <div className="flex gap-1">
                                                                    {studyModalities.map(mod => (
                                                                        <span key={mod} className={`px-2 py-0.5 rounded text-[10px] font-semibold text-white ${getModalityBadgeClass(mod)}`}>{mod}</span>
                                                                    ))}
                                                                </div>
                                                            </td>
                                                            <td className="px-6 py-4 text-secondary">{folderSize}</td>
                                                            <td className="px-6 py-4 text-secondary">
                                                                <div className="flex flex-col">
                                                                    <span className="font-medium">{study.series?.length || 0} scans</span>
                                                                    {study.metadata?.InstitutionName && (
                                                                        <span className="text-[10px] text-muted flex items-center gap-0.5 mt-0.5 max-w-[150px] truncate" title={study.metadata.InstitutionName}>
                                                                            <AppIcon name="Hospital" size={8} />
                                                                            <span className="truncate">{study.metadata.InstitutionName}</span>
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>
                                                            <td className="px-6 py-4">
                                                                {renderAccessBadge(study.xcoreAccessScope)}
                                                            </td>
                                                            <td className="px-6 py-4 text-secondary">{study.dateDisplay}</td>
                                                            <td className="px-6 py-4" onClick={e => e.stopPropagation()}>
                                                                <button
                                                                    onClick={() => {
                                                                        setSelectedStudyDetails(study);
                                                                        onOpenStudyDetails?.(study);
                                                                    }}
                                                                    className="p-1.5 hover:bg-accent/10 rounded text-accent transition"
                                                                    title="Open Folder Details"
                                                                >
                                                                    <AppIcon name="FolderOpen" size={18} />
                                                                </button>
                                                                {isStudent && canManageStudy(study) && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setDpjpSubmitTarget(study)}
                                                                        className="ml-2 p-1.5 hover:bg-sky-50 hover:text-sky-600 rounded text-sky-600 transition"
                                                                        title="Submit to DPJP"
                                                                    >
                                                                        <AppIcon name="Send" size={18} />
                                                                    </button>
                                                                )}
                                                                {canManageStudy(study) && (
                                                                    <button
                                                                        onClick={() => setPatientAssignTarget(study)}
                                                                        className="ml-2 p-1.5 hover:bg-blue-50 hover:text-blue-600 rounded text-muted transition"
                                                                        title={hasAssignedPatient(study) ? 'Change Patient' : 'Assign Patient'}
                                                                        aria-label={hasAssignedPatient(study) ? 'Change patient assignment' : 'Assign study to patient'}
                                                                    >
                                                                        <AppIcon name="UserRoundPen" size={18} />
                                                                    </button>
                                                                )}
                                                                {allowShare && !isStudent && canManageStudy(study) && (
                                                                    <button
                                                                        onClick={() => openShareModal(study)}
                                                                        className="ml-2 p-1.5 hover:bg-emerald-50 hover:text-emerald-600 rounded text-muted transition"
                                                                        title="Share Study"
                                                                    >
                                                                        <AppIcon name="Share2" size={18} />
                                                                    </button>
                                                                )}
                                                                {allowDelete && canManageStudy(study) && (
                                                                    <button
                                                                        onClick={() => setDeleteTarget(study)}
                                                                        className="ml-2 p-1.5 hover:bg-red-50 hover:text-red-500 rounded text-muted transition"
                                                                        title="Delete Study"
                                                                    >
                                                                        <AppIcon name="Trash2" size={18} />
                                                                    </button>
                                                                )}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                )
                            )}
                        </div>
                    )}

                </>
            )}

            {/* Delete Confirmation Modal */}
            {deleteTarget !== null && (
                <ModalPortal>
                    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={() => setDeleteTarget(null)}>
                        <div className="bg-white rounded-3xl border border-primary/10 shadow-2xl p-6 w-full max-w-sm" onClick={e => e.stopPropagation()}>
                            <h3 className="text-xl font-bold text-gray-900 mb-2">Delete Study</h3>
                            <p className="text-gray-600 mb-6 font-medium">
                                Are you sure you want to delete {deleteTarget.patientName}'s study? This action cannot be undone.
                            </p>
                            <div className="flex justify-end gap-3">
                                <button
                                    onClick={() => setDeleteTarget(null)}
                                    className="px-5 py-2.5 rounded-xl font-semibold text-gray-700 hover:bg-gray-100 transition"
                                >
                                    Cancel
                                </button>
                                <button
                                    disabled={deletingStudyId !== null}
                                    onClick={() => {
                                        const target = deleteTarget;
                                        setDeleteTarget(null);
                                        handleDelete(target);
                                    }}
                                    className="px-5 py-2.5 rounded-xl font-semibold bg-red-600 text-white hover:bg-red-700 shadow-sm shadow-red-500/20 transition disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {deletingStudyId !== null ? 'Deleting...' : 'Delete'}
                                </button>
                            </div>
                        </div>
                    </div>
                </ModalPortal>
            )}

            {shareTarget !== null && (
                <ModalPortal>
                    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => { if (!shareLoading) setShareTarget(null); }}>
                        <div className="w-full max-w-md rounded-3xl border border-primary/10 bg-white p-6 shadow-2xl" onClick={(event) => event.stopPropagation()}>
                            <div className="mb-5 flex items-start justify-between gap-4">
                                <div>
                                    <h3 className="text-xl font-bold text-gray-900">Share Study</h3>
                                    <p className="mt-1 text-sm text-gray-600">
                                        Bagikan {shareTarget.patientName || 'studi ini'} kepada dokter terdaftar dan pilih izin aksesnya.
                                    </p>
                                </div>
                                <button
                                    onClick={() => { if (!shareLoading) setShareTarget(null); }}
                                    className="rounded-lg p-2 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
                                >
                                    <AppIcon name="X" size={18} />
                                </button>
                            </div>

                            <div className="space-y-4">
                                <div>
                                    {recentShareDentists.length > 0 && (
                                        <label className="mb-3 block text-xs font-semibold text-gray-700">
                                            Pilih dokter yang pernah menerima share
                                            <select
                                                className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-800"
                                                value={recentShareDentists.some(dentist => dentist.email === shareEmail) ? shareEmail : ''}
                                                onChange={event => { setShareEmail(event.target.value); setShareEditChoice(null); setShareResult(null); }}
                                                disabled={shareLoading}
                                            >
                                                <option value="">Pilih dokter atau masukkan email</option>
                                                {recentShareDentists.map(dentist => (
                                                    <option key={dentist.id} value={dentist.email}>{dentist.name} · {dentist.email}</option>
                                                ))}
                                            </select>
                                        </label>
                                    )}
                                    <label className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                                        Dentist's Registered Email
                                    </label>
                                    <input
                                        type="email"
                                        placeholder="dentist@example.com"
                                        value={shareEmail}
                                        onChange={event => { setShareEmail(event.target.value); setShareEditChoice(null); setShareResult(null); }}
                                        disabled={shareLoading}
                                        className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-800 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400"
                                    />
                                    <p className="mt-2 text-xs text-gray-500">
                                        Pilih penerima sebelumnya atau masukkan email dokter yang terdaftar.
                                    </p>
                                </div>

                                <label className="block text-xs font-semibold text-gray-700">
                                    Akses penerima
                                    <select
                                        value={shareCanEdit ? 'edit' : 'view'}
                                        onChange={event => {
                                            setShareEditChoice(event.target.value === 'edit');
                                            setShareResult(null);
                                            setShareError(null);
                                        }}
                                        disabled={shareLoading || !shareGrants}
                                        className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm"
                                    >
                                        <option value="view">Hanya lihat</option>
                                        <option value="edit">Boleh edit hasil</option>
                                    </select>
                                </label>
                                <p className="text-xs text-gray-500">
                                    {!shareGrants && !shareError ? (
                                        <span className="inline-flex items-center gap-1.5">
                                            <AppIcon name="Loader2" size={12} className="animate-spin text-[#483AA0]" />
                                            <span>Memuat izin penerima…</span>
                                        </span>
                                    ) : activeShare
                                        ? `Izin tersimpan saat ini · ${activeShare.canEdit ? 'Boleh edit hasil' : 'Hanya lihat'}`
                                        : 'Izin diterapkan setelah Anda menekan Share Study.'}
                                </p>
                                <p className="rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-xs leading-relaxed text-gray-600">
                                    Nama dan email Anda tampil bersama hasil berbagi. Pencabutan akses menghentikan akses berikutnya melalui aplikasi, tidak membatalkan berbagi lewat kasus analisis terpisah, dan tidak dapat menarik berkas atau tangkapan layar yang sudah diunduh penerima.
                                </p>
                                {shareError && (
                                    <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600">
                                        {extractErrorMessage(shareError, 'Failed to share study')}
                                    </div>
                                )}

                                {shareResult?.revoked && (
                                    <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-xs leading-relaxed text-amber-900">
                                        <div className="mb-1 font-semibold">Akses berbagi langsung dicabut</div>
                                        {Array.isArray(shareResult.stillSharedByCases) && shareResult.stillSharedByCases.length > 0 && (
                                            <p className="mb-1">
                                                <strong>Akses kasus masih aktif:</strong> studi ini tetap dibagikan kepada penerima melalui kasus {shareResult.stillSharedByCases.join(', ')}.
                                            </p>
                                        )}
                                        <p>{shareResult.downloadNotice || 'Salinan atau gambar yang sebelumnya diunduh tidak dapat ditarik dari perangkat penerima.'}</p>
                                    </div>
                                )}

                                {shareResult?.share && (
                                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-4">
                                        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-emerald-700">Shared</div>
                                        <p className="text-sm text-emerald-800">
                                            {shareResult.share.recipientName || 'Dokter penerima'} ({shareResult.share.recipientEmail || shareEmail}) · {shareResult.share.canEdit ? 'Boleh edit hasil' : 'Hanya lihat'}
                                        </p>
                                    </div>
                                )}
                            </div>

                            <div className="mt-6 flex flex-wrap justify-end gap-3">
                                {activeShare?.recipientDentistId && (
                                    <button
                                        type="button"
                                        onClick={handleRevokeDirectShare}
                                        disabled={shareLoading}
                                        className="mr-auto rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                        Cabut akses
                                    </button>
                                )}
                                <button
                                    onClick={() => { if (!shareLoading) setShareTarget(null); }}
                                    className="rounded-xl px-4 py-2.5 font-semibold text-gray-700 transition hover:bg-gray-100"
                                >
                                    Close
                                </button>
                                <button
                                    onClick={handleCreateShare}
                                    disabled={shareLoading || !shareGrants || !shareEmail.trim()}
                                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                    <AppIcon name={shareLoading ? 'Loader2' : 'Share2'} size={16} className={shareLoading ? 'animate-spin' : ''} />
                                    <span>{shareLoading ? 'Sharing...' : 'Share Study'}</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </ModalPortal>
            )}

            <AssignStudyPatientModal
                study={patientAssignTarget}
                onClose={() => setPatientAssignTarget(null)}
                onAssigned={(assigned) => {
                    handlePatientAssigned(assigned);
                    refreshStudentSubmissions();
                }}
            />

            {isStudent && (
                <SubmitToDpjpModal
                    isOpen={Boolean(dpjpSubmitTarget)}
                    initialStudy={dpjpSubmitTarget}
                    onClose={() => setDpjpSubmitTarget(null)}
                    onSubmitted={() => {
                        refreshStudentSubmissions();
                        toast.success('Kasus berhasil dikirim ke DPJP (Pending Review).');
                    }}
                />
            )}
        </div>
    );
};

export default Gallery;
