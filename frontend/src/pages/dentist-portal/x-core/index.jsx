import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import AppIcon from '../../../components/AppIcon';
import SideBar from '../ui/SideBar';
import Gallery from './components/Gallery';
import Uploader from './components/Uploader';
import Viewer3D from './components/Viewer3D';
import ComparisonViewer from './components/ComparisonViewer';
import ErrorBoundary from './components/ErrorBoundary';
import { useAuth } from '../../../contexts/AuthContext';
import { getAccessToken } from '../../../utils/auth/tokenStorage';
import { resolveEmbedPermissions } from '../../../utils/auth/embedSession.mjs';
import AnalysisCaseWorkspace from '../../../features/x-core-analysis/AnalysisCaseWorkspace';
import { saveAnalysisRender } from '../../../features/x-core-analysis/api';
import { getCaptureDetail } from './utils/capturesApi';
import { isDeepDentalAiEnabled } from './config/featureFlags';

const XCore = ({
    section = 'gallery',
    portal = 'dentist',
    SidebarComponent = SideBar,
    readOnly = false,
    studiesEndpoint = portal === 'clinic' ? '/api/v1/x-core/clinic/studies' : '/api/v1/x-core/studies',
    allowUpload = !readOnly,
}) => {
    const { isEmbedMode, embedScope } = useAuth();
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
    const requestedCaseId = searchParams.get('caseId') || null;
    const [consumedInitialSeries, setConsumedInitialSeries] = useState(false);
    const [showUploader, setShowUploader] = useState(false);
    const [activeStudy, setActiveStudy] = useState(null);
    const [comparisonStudies, setComparisonStudies] = useState(null);
    const [studiesCache, setStudiesCache] = useState(null);
    const [showAnalysisCases, setShowAnalysisCases] = useState(section === 'cases');
    const [initialCaseId, setInitialCaseId] = useState(requestedCaseId);
    const [activeDerivedCapture, setActiveDerivedCapture] = useState(null);
    const [galleryReturnTarget, setGalleryReturnTarget] = useState(null);
    const [analysisContext, setAnalysisContext] = useState(null);
    const [returnToCaseId, setReturnToCaseId] = useState(null);
    const showStorageStats = !effectiveReadOnly && !isEmbedMode;
    const deepDentalAiEnabled = isDeepDentalAiEnabled();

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

    // Keep internal view state synchronized with URL route transitions (Back/Forward/Sidebar clicks)
    useEffect(() => {
        if (isEmbedMode) return;
        if (section === 'gallery') {
            setActiveStudy(null);
            setActiveDerivedCapture(null);
            setComparisonStudies(null);
            setShowAnalysisCases(false);
            setGalleryReturnTarget(null);
            setConsumedInitialSeries(false);
        } else if (section === 'study' || section === 'captures') {
            setActiveStudy(null);
            setActiveDerivedCapture(null);
            setComparisonStudies(null);
            setShowAnalysisCases(false);
            setConsumedInitialSeries(false);
            if (routeStudyId) {
                setGalleryReturnTarget({ studyId: routeStudyId, openCaptures: section === 'captures' });
            }
        } else if (section === 'cases') {
            setActiveStudy(null);
            setActiveDerivedCapture(null);
            setComparisonStudies(null);
            setInitialCaseId(requestedCaseId);
            setShowAnalysisCases(true);
        } else if (section === 'workstation') {
            setShowAnalysisCases(false);
            setConsumedInitialSeries(false);
            if (activeStudy && routeStudyId && String(activeStudy.id) !== String(routeStudyId)) {
                setActiveStudy(null);
                setActiveDerivedCapture(null);
            }
        }
    }, [section, routeStudyId, requestedCaseId, isEmbedMode]);

    const handleStudySelect = (study) => {
        setComparisonStudies(null);
        setReturnToCaseId(null);
        setConsumedInitialSeries(true);
        setGalleryReturnTarget(study?.id ? { studyId: study.id, openCaptures: false } : null);
        setActiveStudy(study ? { ...study, readOnly: isStudyReadOnly(study) } : null);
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

    return (
        <div className="flex h-screen bg-background theme-transition overflow-hidden">
            {/* Sidebar (hidden completely in iframe embed mode) */}
            {!isEmbedMode && (
                <div className="flex-shrink-0 z-50 transition-all duration-300 relative" style={{ width: 'var(--sidebar-width, 20rem)' }}>
                    <SidebarComponent />
                </div>
            )}

            {/* Main Content */}
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
                <div className={`flex-1 overflow-y-auto ${isEmbedMode ? 'p-2 space-y-2' : 'p-6 md:p-8 space-y-8'}`}>
                    {/* Header (compact embed bar vs standalone hero) */}
                    {isEmbedMode ? (
                        <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/95 px-3 py-2 text-white shrink-0">
                            <div className="flex items-center gap-2">
                                <AppIcon name="Cpu" size={16} className="text-cyan-400" />
                                <span className="text-xs font-semibold tracking-wide">X-Core Clinical Viewer</span>
                                {effectiveReadOnly && (
                                    <span className="rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-amber-200">
                                        Read-Only
                                    </span>
                                )}
                            </div>
                            {!effectiveReadOnly && (
                                <button
                                    type="button"
                                    onClick={() => setShowAnalysisCases(true)}
                                    className="flex items-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-2.5 py-1 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-400/20"
                                >
                                    <AppIcon name="Files" size={13} />
                                    Analysis Cases
                                </button>
                            )}
                        </div>
                    ) : (
                        <div className="bg-gradient-to-r from-slate-900 to-slate-800 rounded-3xl p-8 text-white relative overflow-hidden shadow-2xl shrink-0">
                            <div className="absolute top-0 right-0 p-12 opacity-10">
                                <AppIcon name="Cpu" size={200} />
                            </div>
                            <div className="relative z-10 space-y-4">
                                <div className="flex items-center gap-3">
                                    <div className="p-3 bg-white/10 rounded-2xl backdrop-blur-md border border-white/20">
                                        <AppIcon name="Cpu" size={32} className="text-accent" />
                                    </div>
                                    <div>
                                        <h1 className="text-3xl font-bold tracking-tight">X-Core Series</h1>
                                        <p className="text-slate-300">
                                            {deepDentalAiEnabled ? 'Advanced Imaging & AI Hub' : 'Clinical 2D & 3D CBCT Imaging Workspace'}
                                        </p>
                                    </div>
                                </div>

                                <div className="flex gap-6 pt-4">
                                    {!effectiveReadOnly && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!isEmbedMode) navigate('/x-core/cases');
                                                else setShowAnalysisCases(true);
                                            }}
                                            className="flex items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-sm font-semibold text-cyan-100 transition hover:bg-cyan-400/20"
                                        >
                                            <AppIcon name="Files" size={16} />
                                            Analysis Cases
                                        </button>
                                    )}
                                    {showStorageStats && (
                                        <div className={`flex items-center gap-2 text-sm px-4 py-2 rounded-lg border transition-colors ${storageStats.percent > 90 ? 'bg-red-500/10 border-red-500/30 text-red-200' : 'bg-white/5 border-white/10 text-slate-300'}`}>
                                            <AppIcon name="HardDrive" size={16} className={storageStats.percent > 90 ? "text-red-400" : "text-emerald-400"} />
                                            <span>Storage: {formatBytes(storageStats.usage)} / {formatBytes(storageStats.limit)} ({storageStats.percent}%)</span>
                                        </div>
                                    )}
                                    <div className="flex items-center gap-2 text-sm text-slate-300 bg-white/5 px-4 py-2 rounded-lg border border-white/10">
                                        <AppIcon name="Activity" size={16} className="text-accent" />
                                        <span>{effectiveReadOnly ? 'Clinic Scope: Read-Only' : (deepDentalAiEnabled ? 'AI Engine: Online' : 'Imaging Engine: Online')}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Views */}
                    {comparisonStudies?.length === 2 ? (
                        <div className={isEmbedMode ? 'h-[calc(100vh-64px)]' : 'h-[calc(100vh-200px)]'}>
                            <ErrorBoundary onCleanup={() => { window.__volumeCache?.clear?.(); }}>
                                <ComparisonViewer
                                    studies={comparisonStudies.map((s) => ({ ...s, readOnly: isStudyReadOnly(s) }))}
                                    onExit={() => setComparisonStudies(null)}
                                />
                            </ErrorBoundary>
                        </div>
                    ) : !activeStudy ? (
                        <ErrorBoundary>
                            <Gallery
                                onSelectStudy={handleStudySelect}
                                onUploadClick={() => {
                                    if (effectiveAllowUpload) setShowUploader(true);
                                }}
                                refreshTrigger={refreshTrigger}
                                onStudyDeleted={() => {
                                    setStudiesCache(null);
                                    setRefreshTrigger(prev => prev + 1);
                                    fetchStorage();
                                }}
                                cachedStudies={studiesCache}
                                onStudiesLoaded={setStudiesCache}
                                initialStudyId={requestedStudyId || galleryReturnTarget?.studyId || null}
                                initialSeriesUid={consumedInitialSeries ? null : requestedSeriesUid}
                                initialViewMode={consumedInitialSeries ? null : requestedViewMode}
                                autoOpenWorkstation={section === 'workstation' && !consumedInitialSeries}
                                initialStudyCapturesId={section === 'captures' ? requestedStudyId : (galleryReturnTarget?.openCaptures ? galleryReturnTarget.studyId : null)}
                                onOpenStudyDetails={(study) => {
                                    if (!isEmbedMode && study?.id) {
                                        const params = new URLSearchParams();
                                        if (effectiveReadOnly || searchParams.get('readOnly') === '1') params.set('readOnly', '1');
                                        if (returnApprovalId) params.set('approvalId', returnApprovalId);
                                        const qs = params.toString();
                                        navigate(`/x-core/studies/${encodeURIComponent(study.id)}${qs ? `?${qs}` : ''}`);
                                    }
                                }}
                                onToggleCaptures={(study, open) => {
                                    if (!isEmbedMode && study?.id) {
                                        navigate(open
                                            ? `/x-core/studies/${encodeURIComponent(study.id)}/captures`
                                            : `/x-core/studies/${encodeURIComponent(study.id)}`);
                                    }
                                }}
                                onExitStudyDetails={() => {
                                    setGalleryReturnTarget(null);
                                    if (!isEmbedMode) {
                                        if (portal === 'dentist' && /^[1-9][0-9]*$/.test(returnApprovalId || '')) {
                                            navigate(`/student-approvals?approvalId=${returnApprovalId}`);
                                        } else {
                                            navigate('/x-core');
                                        }
                                    }
                                }}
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
                                onOpenAnalysisCase={(caseId) => {
                                    setInitialCaseId(caseId);
                                    if (!isEmbedMode) navigate(`/x-core/cases${caseId ? `?caseId=${encodeURIComponent(caseId)}` : ''}`);
                                    else setShowAnalysisCases(true);
                                }}
                                onCaptureDeleted={() => {
                                    fetchStorage();
                                }}
                            />
                        </ErrorBoundary>
                    ) : (
                        <div className={isEmbedMode ? 'h-[calc(100vh-64px)]' : 'h-[calc(100vh-200px)]'}>
                            <ErrorBoundary onCleanup={() => { window.__volumeCache?.clear?.(); }}>
                                <Viewer3D
                                    study={{ ...activeStudy, readOnly: isStudyReadOnly(activeStudy) }}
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
                                        if ((analysisContext || returnToCaseId) && !effectiveReadOnly) {
                                            if (returnToCaseId) setInitialCaseId(returnToCaseId);
                                            if (!isEmbedMode) {
                                                navigate(`/x-core/cases${returnToCaseId ? `?caseId=${encodeURIComponent(returnToCaseId)}` : ''}`);
                                            } else {
                                                setShowAnalysisCases(true);
                                            }
                                            return;
                                        }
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
                                    onOpenAnalysisCase={!effectiveReadOnly ? (caseId) => {
                                        setInitialCaseId(caseId);
                                        if (!isEmbedMode) navigate(`/x-core/cases${caseId ? `?caseId=${encodeURIComponent(caseId)}` : ''}`);
                                        else setShowAnalysisCases(true);
                                    } : null}
                                    analysisCaseContext={effectiveReadOnly || isStudyReadOnly(activeStudy) ? null : analysisContext}
                                    onCaptureForCase={!effectiveReadOnly && !isStudyReadOnly(activeStudy) && analysisContext ? async (renders) => {
                                        const render = await saveAnalysisRender(analysisContext.caseId, analysisContext.itemId, renders);
                                        setAnalysisContext((current) => ({ ...current, render }));
                                        return render;
                                    } : null}
                                />
                            </ErrorBoundary>
                        </div>
                    )}
                </div>
            </div>

            {/* Uploader Modal */}
            {showUploader && effectiveAllowUpload && (
                <Uploader
                    storageQuota={storageStats}
                    onClose={() => setShowUploader(false)}
                    onUploadComplete={() => {
                        setStudiesCache(null);
                        setRefreshTrigger(prev => prev + 1);
                        fetchStorage();
                    }}
                />
            )}
            {showAnalysisCases && !effectiveReadOnly && (
                <AnalysisCaseWorkspace
                    studies={studiesCache || []}
                    studiesEndpoint={studiesEndpoint}
                    initialCaseId={initialCaseId}
                    onClose={() => {
                        setShowAnalysisCases(false);
                        setInitialCaseId(null);
                        setReturnToCaseId(null);
                        if (!isEmbedMode && section === 'cases') {
                            navigate('/x-core');
                        }
                    }}
                    onOpenItem={async (analysisCase, item, study, options = {}) => {
                        if (!study) return;
                        const itemReadOnly = Boolean(effectiveReadOnly || options?.readOnly || study?.xcoreAccessScope === 'shared_with_me');
                        let captureDetail = null;
                        const srcKey = String(item?.source_instance_key || '');
                        if (srcKey.startsWith('capture:') && srcKey.length > 'capture:'.length) {
                            const capId = srcKey.slice('capture:'.length);
                            captureDetail = await getCaptureDetail(capId).catch(() => null);
                        }
                        setActiveDerivedCapture(captureDetail);
                        setReturnToCaseId(analysisCase.id);
                        setAnalysisContext(itemReadOnly ? null : {
                            caseId: analysisCase.id,
                            itemId: item.id,
                            label: item.title || item.radiograph_type,
                            structuredFindings: item.structured_findings || [],
                            renderStatus: item.render_status || null,
                            viewerType: item.viewer_type,
                            sopInstanceUid: item.sop_instance_uid,
                            instanceNumber: item.instance_number,
                            frameIndex: item.frame_index,
                            imageIndex: item.image_index,
                            sourceInstanceKey: item.source_instance_key,
                        });
                        setShowAnalysisCases(false);
                        setInitialCaseId(null);
                        const nextStudy = {
                            ...study,
                            readOnly: itemReadOnly,
                            selectedSeriesUid: item.series_uid,
                            selectedSeriesType: item.viewer_type === '2d' ? '2D Image' : '3D Volume',
                        };
                        setActiveStudy(nextStudy);
                        if (!isEmbedMode && study?.id) {
                            navigate(buildWorkstationUrl(nextStudy, {
                                seriesUid: item.series_uid,
                                viewMode: item.viewer_type === '2d' ? '2d' : '3d',
                            }));
                        }
                    }}
                />
            )}
        </div>
    );
};

export default XCore;
