import React, { Suspense, lazy, useEffect, useLayoutEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import AppIcon from '../../../components/AppIcon';
import PageLoader from '../../../components/PageLoader';
import SideBar from '../ui/SideBar';
import Gallery from './components/Gallery';
import WorkstationMobileNotice, { useIsSmartphone } from './components/WorkstationMobileNotice';
import ErrorBoundary from './components/ErrorBoundary';
import { useAuth } from '../../../contexts/AuthContext';
import { resolveEmbedPermissions } from '../../../utils/auth/embedSession.mjs';
import { getCachedStudies, setCachedStudies } from '../../../utils/portalDataCache.mjs';
import { isDeepDentalAiEnabled } from './config/featureFlags';
import {
    findCachedWorkstationStudy,
    readCachedWorkstationSessionStudy,
    resolveDirectWorkstationStudy,
    writeCachedWorkstationSessionStudy,
} from './utils/directWorkstationStudy.mjs';

import { getAccessToken } from '../../../utils/auth/tokenStorage';
const Uploader = lazy(() => import('./components/Uploader'));
const loadViewer3D = () => import('./components/Viewer3D');
const loadAnalysisWorkspace = () => import('./workspace/AnalysisWorkspace');
const Viewer3D = lazy(loadViewer3D);
const ComparisonViewer = lazy(() => import('./components/ComparisonViewer'));

const XCore = ({
    section = 'gallery',
    withLayout = true,
    portal = 'dentist',
    SidebarComponent = SideBar,
    readOnly = false,
    studiesEndpoint = portal === 'clinic' ? '/api/v1/x-core/clinic/studies' : '/api/v1/x-core/studies',
    allowUpload = !readOnly,
}) => {
    const { user, isEmbedMode, embedScope } = useAuth();
    const isSmartphone = useIsSmartphone();
    const embedPermissions = resolveEmbedPermissions(isEmbedMode, embedScope);
    const { studyId: routeStudyId } = useParams();
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const returnApprovalId = searchParams.get('approvalId');
    const requestedStudyId = routeStudyId || searchParams.get('studyId') || embedPermissions.scopedStudyId;
    const reviewStudyId = !isEmbedMode && portal === 'dentist' && searchParams.get('readOnly') === '1'
        && /^[1-9][0-9]*$/.test(requestedStudyId || '') ? requestedStudyId : null;
    const effectiveReadOnly = Boolean(readOnly || embedPermissions.isReadOnly || reviewStudyId);
    const effectiveAllowUpload = Boolean(allowUpload && !effectiveReadOnly);

    const requestedSeriesUid = searchParams.get('seriesUid') || null;
    const requestedViewMode = searchParams.get('viewMode') || null;
    const [consumedInitialSeries, setConsumedInitialSeries] = useState(false);
    const [uploadContext, setUploadContext] = useState(null);
    const [uploadedStudyId, setUploadedStudyId] = useState(null);
    const [activeStudy, setActiveStudy] = useState(() => {
        if (isEmbedMode || section !== 'workstation' || !requestedStudyId) return null;
        const cached = readCachedWorkstationSessionStudy(user?.id, requestedStudyId);
        if (!cached) return null;
        return resolveDirectWorkstationStudy({
            studyPayload: cached,
            seriesCards: cached.series,
            totalSeries: cached.totalSeries,
            requestedSeriesUid,
            requestedViewMode,
            isReadOnly: Boolean(
                effectiveReadOnly || cached?.readOnly || (cached?.xcoreAccessScope === 'shared_with_me' && !cached?.canEditSharedStudy)
            ),
        });
    });
    const [comparisonStudies, setComparisonStudies] = useState(null);
    const studiesCacheKey = `${user?.id || 'anon'}:${studiesEndpoint}:${reviewStudyId || 'all'}`;
    const [studiesCache, setStudiesCacheState] = useState(() => getCachedStudies(studiesCacheKey));
    const setStudiesCache = (next) => {
        setCachedStudies(studiesCacheKey, next);
        setStudiesCacheState(next);
    };
    const [activeDerivedCapture, setActiveDerivedCapture] = useState(null);
    const [galleryReturnTarget, setGalleryReturnTarget] = useState(null);
    const [directStudyLoading, setDirectStudyLoading] = useState(false);
    const [directStudyError, setDirectStudyError] = useState(null);
    const [directStudyRetryCount, setDirectStudyRetryCount] = useState(0);
    const showStorageStats = !effectiveReadOnly && !isEmbedMode;
    const deepDentalAiEnabled = isDeepDentalAiEnabled();

    useEffect(() => {
        setStudiesCacheState(getCachedStudies(studiesCacheKey));
    }, [studiesCacheKey]);

    const effectiveActiveStudy = (isEmbedMode || section === 'workstation') ? activeStudy : null;

    const isStudyReadOnly = (study) => Boolean(
        effectiveReadOnly || study?.readOnly || (study?.xcoreAccessScope === 'shared_with_me' && !study?.canEditSharedStudy)
    );

    const buildWorkstationUrl = (study, opts = {}) => {
        const params = new URLSearchParams();
        const seriesUid = opts.seriesUid ?? study?.selectedSeriesUid;
        const viewMode = opts.viewMode ?? study?.preferredViewerType;
        if (seriesUid) params.set('seriesUid', seriesUid);
        if (viewMode) params.set('viewMode', viewMode);
        if (effectiveReadOnly || searchParams.get('readOnly') === '1') params.set('readOnly', '1');
        if (returnApprovalId) params.set('approvalId', returnApprovalId);
        const qs = params.toString();
        return `/x-core/workstation/${encodeURIComponent(study.id)}${qs ? `?${qs}` : ''}`;
    };

    // Keep internal view state synchronized before paint to avoid 1-frame flickers on route changes
    useLayoutEffect(() => {
        if (isEmbedMode) return;
        if (section === 'gallery') {
            setActiveStudy(null);
            setActiveDerivedCapture(null);
            setComparisonStudies(null);
            setGalleryReturnTarget(null);
            setConsumedInitialSeries(false);
        } else if (section === 'study' || section === 'captures') {
            setActiveStudy(null);
            setActiveDerivedCapture(null);
            setComparisonStudies(null);
            setConsumedInitialSeries(false);
            if (routeStudyId) {
                setGalleryReturnTarget({ studyId: routeStudyId, openCaptures: section === 'captures' });
            }
        } else if (section === 'workstation') {
            setConsumedInitialSeries(false);
            if (activeStudy && routeStudyId && String(activeStudy.id) !== String(routeStudyId)) {
                setActiveStudy(null);
                setActiveDerivedCapture(null);
            }
        }
    }, [section, routeStudyId, isEmbedMode]);

    const handleStudySelect = (study) => {
        setComparisonStudies(null);
        setConsumedInitialSeries(true);
        setGalleryReturnTarget(study?.id ? { studyId: study.id, openCaptures: false } : null);
        const nextStudy = study ? { ...study, readOnly: isStudyReadOnly(study) } : null;
        if (nextStudy?.id && !isEmbedMode) {
            writeCachedWorkstationSessionStudy(user?.id, nextStudy);
        }
        setActiveStudy(nextStudy);
        if (!isEmbedMode && study?.id) {
            const targetUrl = buildWorkstationUrl(study);
            if (section !== 'workstation' || String(routeStudyId) !== String(study.id)) {
                navigate(targetUrl);
            }
        }
    };

    const [storageStats, setStorageStats] = useState({ usage: 0, limit: 10 * 1024 * 1024 * 1024, percent: 0 });

    const fetchStorage = React.useCallback(async () => {
        if (!showStorageStats) return;
        try {
            const token = getAccessToken();
            const response = await fetch('/api/v1/x-core/storage', {
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });
            if (response.ok) {
                const data = await response.json();
                setStorageStats({
                    usage: Number(data.usage),
                    limit: Number(data.limit),
                    percent: data.percent
                });
            }
        } catch (error) {
            console.error("Failed to fetch storage stats", error);
        }
    }, [showStorageStats]);

    React.useEffect(() => {
        fetchStorage();
    }, [fetchStorage]);

    const formatBytes = (bytes) => {
        if (bytes === 0) return '0 GB';
        const gb = bytes / (1024 * 1024 * 1024);
        return `${gb.toFixed(2)} GB`;
    };

    const [refreshTrigger, setRefreshTrigger] = useState(0);

    const isWorkstationRequestedOnPhone = isSmartphone && (
        section === 'workstation'
        || Boolean(effectiveActiveStudy)
        || comparisonStudies?.length === 2
    );

    const isDirectWorkstationRoute = Boolean(
        !isEmbedMode
        && section === 'workstation'
        && requestedStudyId
        && !isWorkstationRequestedOnPhone
    );
    const isFullscreenWorkstation = Boolean(
        isDirectWorkstationRoute
        && searchParams.get('ws') !== '0'
        && !activeDerivedCapture
        && comparisonStudies?.length !== 2
    );

    // Direct workstation bootstrap: on hard refresh or deep link to /x-core/workstation/:studyId,
    // load ONLY the target study and preload Viewer3D + AnalysisWorkspace in parallel without
    // mounting Gallery or flashing Study Details first.
    useEffect(() => {
        if (!isDirectWorkstationRoute) {
            setDirectStudyLoading(false);
            setDirectStudyError(null);
            return undefined;
        }
        if (activeStudy && String(activeStudy.id) === String(requestedStudyId)) {
            setDirectStudyLoading(false);
            setDirectStudyError(null);
            return undefined;
        }

        let cancelled = false;
        const preloadChunks = () => Promise.all([
            loadViewer3D().catch(() => null),
            loadAnalysisWorkspace().catch(() => null),
        ]);

        const cachedMatch = findCachedWorkstationStudy(studiesCache, requestedStudyId)
            || readCachedWorkstationSessionStudy(user?.id, requestedStudyId);
        if (cachedMatch) {
            const resolved = resolveDirectWorkstationStudy({
                studyPayload: cachedMatch,
                seriesCards: cachedMatch.series,
                totalSeries: cachedMatch.totalSeries,
                requestedSeriesUid,
                requestedViewMode,
                isReadOnly: isStudyReadOnly(cachedMatch),
            });
            setConsumedInitialSeries(true);
            setGalleryReturnTarget({ studyId: cachedMatch.id, openCaptures: false });
            setActiveStudy(resolved);
            setDirectStudyLoading(false);
            setDirectStudyError(null);
            void preloadChunks();
            return () => { cancelled = true; };
        }

        const controller = new AbortController();
        setDirectStudyLoading(true);
        setDirectStudyError(null);

        (async () => {
            try {
                const token = getAccessToken();
                const studyDetailUrl = `/api/v1/x-core/studies/${encodeURIComponent(requestedStudyId)}`;
                const [response] = await Promise.all([
                    fetch(studyDetailUrl, {
                        headers: token ? { Authorization: `Bearer ${token}` } : {},
                        signal: controller.signal,
                    }),
                    preloadChunks(),
                ]);

                if (!response.ok) {
                    const errBody = await response.json().catch(() => ({}));
                    const detail = errBody?.error || errBody?.detail || `Studi tidak dapat dimuat (kode ${response.status}).`;
                    throw new Error(typeof detail === 'string' ? detail : `Studi tidak dapat dimuat (kode ${response.status}).`);
                }

                const payload = await response.json();
                const studyPayload = payload?.study || payload;
                if (!studyPayload?.id) {
                    throw new Error('Data studi tidak ditemukan.');
                }

                if (cancelled) return;
                const resolved = resolveDirectWorkstationStudy({
                    studyPayload,
                    seriesCards: payload?.series_cards ?? studyPayload?.series,
                    totalSeries: payload?.total_series,
                    requestedSeriesUid,
                    requestedViewMode,
                    isReadOnly: isStudyReadOnly(studyPayload),
                });
                writeCachedWorkstationSessionStudy(user?.id, resolved);
                setConsumedInitialSeries(true);
                setGalleryReturnTarget({ studyId: studyPayload.id, openCaptures: false });
                setActiveStudy(resolved);
                setDirectStudyLoading(false);
            } catch (err) {
                if (cancelled || err?.name === 'AbortError') return;
                setDirectStudyError(err?.message || 'Gagal memuat studi untuk workstation.');
                setDirectStudyLoading(false);
            }
        })();

        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [
        isDirectWorkstationRoute,
        requestedStudyId,
        requestedSeriesUid,
        requestedViewMode,
        directStudyRetryCount,
        studiesCache,
        effectiveReadOnly,
    ]);

    const handleExitWorkstation = () => {
        if (portal === 'dentist' && !isEmbedMode && /^[1-9][0-9]*$/.test(returnApprovalId || '')) {
            navigate(`/student-approvals?approvalId=${returnApprovalId}`, { replace: true });
            return;
        }
        const returnStudyId = effectiveActiveStudy?.id || galleryReturnTarget?.studyId || routeStudyId;
        const openedCaptures = Boolean(galleryReturnTarget?.openCaptures);
        setActiveStudy(null);
        setActiveDerivedCapture(null);
        setComparisonStudies(null);
        if (!isEmbedMode) {
            if (returnStudyId) {
                navigate(openedCaptures
                    ? `/x-core/studies/${encodeURIComponent(returnStudyId)}/captures`
                    : `/x-core/studies/${encodeURIComponent(returnStudyId)}`);
            } else {
                navigate('/x-core');
            }
        }
    };

    const mainArea = (
        <>
                <div className={`flex-1 overflow-y-auto ${isEmbedMode ? 'p-2 space-y-2' : 'p-4 sm:p-6 md:p-8 space-y-6 md:space-y-8'}`}>
                    {/* Header (compact embed bar vs standalone hero) */}
                    {isEmbedMode ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/95 px-3 py-2 text-white shrink-0">
                            <div className="flex items-center gap-2">
                                <AppIcon name="Cpu" size={16} className="text-cyan-400" />
                                <span className="text-xs font-semibold tracking-wide">X-Core Clinical Viewer</span>
                                {effectiveReadOnly && (
                                    <span className="rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-amber-200">
                                        Read-Only
                                    </span>
                                )}
                            </div>
                        </div>
                    ) : !isWorkstationRequestedOnPhone && !isFullscreenWorkstation && (
                        <div className="bg-gradient-to-r from-slate-900 to-slate-800 rounded-2xl md:rounded-3xl p-5 md:p-8 text-white relative overflow-hidden shadow-2xl shrink-0">
                            <div className="hidden sm:block absolute top-0 right-0 p-12 opacity-10">
                                <AppIcon name="Cpu" size={200} />
                            </div>
                            <div className="relative z-10 space-y-4">
                                <div className="flex items-center gap-3">
                                    <div className="p-2.5 md:p-3 bg-white/10 rounded-2xl backdrop-blur-md border border-white/20 shrink-0">
                                        <AppIcon name="Cpu" size={26} className="text-accent md:w-8 md:h-8" />
                                    </div>
                                    <div className="min-w-0">
                                        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-white">X-Core Series</h1>
                                        <p className="text-xs sm:text-sm text-slate-300">
                                            {deepDentalAiEnabled ? 'Advanced Imaging & AI Hub' : 'Clinical 2D & 3D CBCT Imaging Workspace'}
                                        </p>
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2.5 md:gap-4 pt-2 md:pt-4">
                                    {showStorageStats && (
                                        <div className={`inline-flex min-h-[42px] items-center gap-2 text-xs sm:text-sm px-3.5 py-2 rounded-lg border transition-colors ${storageStats.percent > 90 ? 'bg-red-500/10 border-red-500/30 text-red-200' : 'bg-white/5 border-white/10 text-slate-300'}`}>
                                            <AppIcon name="HardDrive" size={15} className={storageStats.percent > 90 ? 'text-red-400 shrink-0' : 'text-emerald-400 shrink-0'} />
                                            <span>Storage: {formatBytes(storageStats.usage)} / {formatBytes(storageStats.limit)} ({storageStats.percent}%)</span>
                                        </div>
                                    )}
                                    <div className="inline-flex min-h-[42px] items-center gap-2 text-xs sm:text-sm text-slate-300 bg-white/5 px-3.5 py-2 rounded-lg border border-white/10">
                                        <AppIcon name="Activity" size={15} className="text-accent shrink-0" />
                                        <span>{effectiveReadOnly ? 'Clinic Scope: Read-Only' : (deepDentalAiEnabled ? 'AI Engine: Online' : 'Imaging Engine: Online')}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Views */}
                    {isWorkstationRequestedOnPhone ? (
                        <WorkstationMobileNotice
                            studyLabel={
                                activeStudy?.patientName
                                || activeStudy?.description
                                || activeStudy?.originalName
                                || (comparisonStudies?.length === 2 ? 'Perbandingan 2 Studi Radiografi' : (routeStudyId ? `Study #${routeStudyId}` : ''))
                            }
                            modeLabel={
                                comparisonStudies?.length === 2
                                    ? 'Mode Perbandingan Studi Radiografi'
                                    : 'Workstation Radiografi 2D & CBCT 3D'
                            }
                            backLabel={
                                portal === 'dentist' && /^[1-9][0-9]*$/.test(returnApprovalId || '')
                                    ? 'Kembali ke Pengajuan Mahasiswa'
                                    : (activeStudy?.id || galleryReturnTarget?.studyId || routeStudyId)
                                        ? 'Kembali ke Detail Studi'
                                        : 'Kembali ke Galeri Studi'
                            }
                            onBack={handleExitWorkstation}
                        />
                    ) : comparisonStudies?.length === 2 ? (
                        <div className={isEmbedMode ? 'h-[calc(100vh-64px)]' : 'h-[calc(100vh-200px)]'}>
                            <ErrorBoundary onCleanup={() => { window.__volumeCache?.clear?.(); }}>
                                <Suspense fallback={<div className="h-full w-full rounded-3xl bg-[#0b1120]" />}>
                                    <ComparisonViewer
                                        studies={comparisonStudies.map((s) => ({ ...s, readOnly: isStudyReadOnly(s) }))}
                                        onExit={() => setComparisonStudies(null)}
                                    />
                                </Suspense>
                            </ErrorBoundary>
                        </div>
                    ) : !effectiveActiveStudy && isDirectWorkstationRoute ? (
                        <div className={isFullscreenWorkstation ? 'fixed inset-0 z-[60] bg-black' : (isEmbedMode ? 'h-[calc(100vh-64px)]' : 'h-[calc(100vh-200px)]')}>
                            <div className={isFullscreenWorkstation ? 'h-full w-full bg-black' : 'h-full w-full rounded-3xl border border-slate-800 bg-[#0b1120] shadow-2xl overflow-hidden'}>
                                {directStudyError ? (
                                    <PageLoader
                                        error
                                        variant="inline"
                                        surface="dark"
                                        title="Gagal Membuka Workstation"
                                        subtitle={directStudyError}
                                        scope="Workstation"
                                        onRetry={() => setDirectStudyRetryCount((c) => c + 1)}
                                        retryLabel="Coba Lagi"
                                        secondaryAction={{ label: 'Kembali ke Galeri', href: '/x-core' }}
                                    />
                                ) : null}
                            </div>
                        </div>
                    ) : !effectiveActiveStudy ? (
                        <ErrorBoundary>
                            <Gallery
                                onSelectStudy={handleStudySelect}
                                onUploadClick={(study = null) => {
                                    if (effectiveAllowUpload) setUploadContext({ study });
                                }}
                                refreshTrigger={refreshTrigger}
                                onStudyDeleted={() => {
                                    setStudiesCache(null);
                                    setRefreshTrigger(prev => prev + 1);
                                    fetchStorage();
                                }}
                                cachedStudies={studiesCache}
                                onStudiesLoaded={setStudiesCache}
                                initialStudyId={uploadedStudyId || requestedStudyId || galleryReturnTarget?.studyId || null}
                                initialSeriesUid={uploadedStudyId || consumedInitialSeries ? null : requestedSeriesUid}
                                initialViewMode={consumedInitialSeries ? null : requestedViewMode}
                                autoOpenWorkstation={!uploadedStudyId && section === 'workstation' && !consumedInitialSeries && !isSmartphone}
                                initialStudyCapturesId={section === 'captures' ? requestedStudyId : (galleryReturnTarget?.openCaptures ? galleryReturnTarget.studyId : null)}
                                onOpenStudyDetails={!isEmbedMode ? (study) => {
                                    if (study?.id) {
                                        const params = new URLSearchParams();
                                        if (effectiveReadOnly || searchParams.get('readOnly') === '1') params.set('readOnly', '1');
                                        if (returnApprovalId) params.set('approvalId', returnApprovalId);
                                        const qs = params.toString();
                                        navigate(`/x-core/studies/${encodeURIComponent(study.id)}${qs ? `?${qs}` : ''}`);
                                    }
                                } : null}
                                onToggleCaptures={!isEmbedMode ? (study, open) => {
                                    if (study?.id) {
                                        navigate(open
                                            ? `/x-core/studies/${encodeURIComponent(study.id)}/captures`
                                            : `/x-core/studies/${encodeURIComponent(study.id)}`);
                                    }
                                } : null}
                                onExitStudyDetails={!isEmbedMode ? () => {
                                    setUploadedStudyId(null);
                                    setGalleryReturnTarget(null);
                                    if (portal === 'dentist' && /^[1-9][0-9]*$/.test(returnApprovalId || '')) {
                                        navigate(`/student-approvals?approvalId=${returnApprovalId}`);
                                    } else {
                                        navigate('/x-core');
                                    }
                                } : null}
                                reviewStudyId={reviewStudyId}
                                studiesEndpoint={studiesEndpoint}
                                readOnly={effectiveReadOnly}
                                allowUpload={effectiveAllowUpload}
                                allowDelete={!effectiveReadOnly}
                                allowShare={!effectiveReadOnly}
                                onCompareSelected={(studies) => {
                                    setActiveStudy(null);
                                    setComparisonStudies(studies);
                                }}
                                onOpenCapture={(capture, study, sourceContext = null) => {
                                    setComparisonStudies(null);
                                    setGalleryReturnTarget(sourceContext || { studyId: capture.study_id, openCaptures: true });
                                    setActiveDerivedCapture(capture);
                                    const nextStudy = study ? { ...study, selectedSeriesUid: capture.series_uid, readOnly: isStudyReadOnly(study) } : null;
                                    setActiveStudy(nextStudy);
                                    if (!isEmbedMode && nextStudy?.id) {
                                        navigate(buildWorkstationUrl(nextStudy));
                                    }
                                }}
                                onOpenSourceView={(capture, study) => {
                                    setComparisonStudies(null);
                                    setGalleryReturnTarget({ studyId: capture.study_id, openCaptures: true });
                                    setActiveDerivedCapture(null);
                                    const nextStudy = study ? {
                                        ...study,
                                        selectedSeriesUid: capture.series_uid,
                                        preferredViewerType: capture.capture_mode === 'mpr_native' ? 'slice' : '3d',
                                        readOnly: isStudyReadOnly(study),
                                    } : null;
                                    setActiveStudy(nextStudy);
                                    if (!isEmbedMode && nextStudy?.id) {
                                        navigate(buildWorkstationUrl(nextStudy));
                                    }
                                }}
                                onCaptureDeleted={() => {
                                    fetchStorage();
                                }}
                            />
                        </ErrorBoundary>
                    ) : (
                        <div className={isFullscreenWorkstation ? 'fixed inset-0 z-[60] bg-black' : (isEmbedMode ? 'h-[calc(100vh-64px)]' : 'h-[calc(100vh-200px)]')}>
                            <ErrorBoundary onCleanup={() => { window.__volumeCache?.clear?.(); }}>
                                <Suspense fallback={<div className={isFullscreenWorkstation ? 'fixed inset-0 z-[60] bg-black' : 'h-full w-full rounded-3xl border border-slate-800 bg-[#0b1120]'} />}>
                                    <Viewer3D
                                        study={{ ...effectiveActiveStudy, readOnly: isStudyReadOnly(effectiveActiveStudy) }}
                                        initialDerivedCapture={activeDerivedCapture}
                                        openedFromGallery={Boolean(galleryReturnTarget)}
                                        onBack={() => {
                                            if (portal === 'dentist' && !isEmbedMode && /^[1-9][0-9]*$/.test(returnApprovalId || '')) {
                                                navigate(`/student-approvals?approvalId=${returnApprovalId}`, { replace: true });
                                                return;
                                            }
                                            const returnStudyId = activeStudy?.id || galleryReturnTarget?.studyId;
                                            const openedCaptures = Boolean(galleryReturnTarget?.openCaptures);
                                            setActiveStudy(null);
                                            setActiveDerivedCapture(null);
                                            if (!isEmbedMode) {
                                                if (returnStudyId) {
                                                    navigate(openedCaptures
                                                        ? `/x-core/studies/${encodeURIComponent(returnStudyId)}/captures`
                                                        : `/x-core/studies/${encodeURIComponent(returnStudyId)}`);
                                                } else {
                                                    navigate('/x-core');
                                                }
                                            }
                                        }}
                                    />
                                </Suspense>
                            </ErrorBoundary>
                        </div>
                    )}
                </div>

            {/* Uploader Modal */}
            {uploadContext && effectiveAllowUpload && (
                <Suspense fallback={null}>
                    <Uploader
                        storageQuota={storageStats}
                        sourceStudy={uploadContext.study}
                        onClose={() => setUploadContext(null)}
                        onUploadComplete={(createdStudy) => {
                            if (uploadContext.study && createdStudy?.id) {
                                if (isEmbedMode) setUploadedStudyId(createdStudy.id);
                                else navigate(`/x-core/studies/${encodeURIComponent(createdStudy.id)}`);
                            }
                            setStudiesCache(null);
                            setRefreshTrigger(prev => prev + 1);
                            fetchStorage();
                        }}
                    />
                </Suspense>
            )}
        </>
    );

    if (!withLayout) {
        return mainArea;
    }

    return (
        <div className="flex min-h-screen md:h-screen bg-background md:overflow-hidden">
            {!isEmbedMode && (
                <div className="hidden md:block flex-shrink-0 z-50 relative" style={{ width: 'var(--sidebar-width, 20rem)' }}>
                    <SidebarComponent />
                </div>
            )}
            <div className="flex-1 flex flex-col min-w-0 md:overflow-hidden">
                {mainArea}
            </div>
        </div>
    );
};

export default XCore;
