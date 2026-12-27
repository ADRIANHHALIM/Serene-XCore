import React, { Suspense, lazy, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import AppIcon from '../../../components/AppIcon';
import PageLoader from '../../../components/PageLoader';
import SideBar from '../ui/SideBar';
import Gallery from './components/Gallery';
import WorkstationMobileNotice, { useIsSmartphone } from './components/WorkstationMobileNotice';
import ErrorBoundary from './components/ErrorBoundary';
import { useAuth } from '../../../contexts/AuthContext';
import { isDentistUser, isStudentUser } from '../../../utils/clinicRoles';
import {
    APPROVALS_UPDATED_EVENT,
    countStudentAttentionItems,
    listDpjpApprovals,
    listStudentSupervisors,
} from './utils/studentApprovalsApi';
import { getAccessToken } from '../../../utils/auth/tokenStorage';
import { resolveEmbedPermissions } from '../../../utils/auth/embedSession.mjs';
import { saveAnalysisRender } from '../../../features/x-core-analysis/api';
import { getCaptureDetail } from './utils/capturesApi';
import { isDeepDentalAiEnabled } from './config/featureFlags';

const Uploader = lazy(() => import('./components/Uploader'));
const Viewer3D = lazy(() => import('./components/Viewer3D'));
const ComparisonViewer = lazy(() => import('./components/ComparisonViewer'));
const AnalysisCaseWorkspace = lazy(() => import('../../../features/x-core-analysis/AnalysisCaseWorkspace'));

const XCore = ({
    section = 'gallery',
    portal = 'dentist',
    SidebarComponent = SideBar,
    readOnly = false,
    studiesEndpoint = portal === 'clinic' ? '/api/v1/x-core/clinic/studies' : '/api/v1/x-core/studies',
    allowUpload = !readOnly,
}) => {
    const { user, isEmbedMode, embedScope, logout } = useAuth();
    const isDentist = isDentistUser(user);
    const isStudent = isStudentUser(user);
    const isSmartphone = useIsSmartphone();
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
    const [mobileApprovalsCount, setMobileApprovalsCount] = useState(0);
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
    const [uploadContext, setUploadContext] = useState(null);
    const [uploadedStudyId, setUploadedStudyId] = useState(null);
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

    React.useEffect(() => {
        if (isEmbedMode || (!isDentist && !isStudent)) return undefined;
        let alive = true;
        const loadCount = async () => {
            try {
                if (isDentist) {
                    const res = await listDpjpApprovals('pending');
                    if (alive) setMobileApprovalsCount(Number(res.pendingCount || 0));
                } else if (isStudent) {
                    const items = await listStudentSupervisors();
                    if (alive) setMobileApprovalsCount(countStudentAttentionItems(items, user?.id));
                }
            } catch {
                // Ignore transient badge load errors
            }
        };
        loadCount();
        window.addEventListener(APPROVALS_UPDATED_EVENT, loadCount);
        return () => {
            alive = false;
            window.removeEventListener(APPROVALS_UPDATED_EVENT, loadCount);
        };
    }, [isEmbedMode, isDentist, isStudent, user?.id]);

    const formatBytes = (bytes) => {
        if (bytes === 0) return '0 GB';
        const gb = bytes / (1024 * 1024 * 1024);
        return `${gb.toFixed(2)} GB`;
    };

    const [refreshTrigger, setRefreshTrigger] = useState(0);

    const isWorkstationRequestedOnPhone = isSmartphone && (
        section === 'workstation'
        || Boolean(activeStudy)
        || comparisonStudies?.length === 2
    );

    const handleExitWorkstation = () => {
        if (portal === 'dentist' && !isEmbedMode && /^[1-9][0-9]*$/.test(returnApprovalId || '')) {
            navigate(`/student-approvals?approvalId=${returnApprovalId}`, { replace: true });
            return;
        }
        const returnStudyId = activeStudy?.id || galleryReturnTarget?.studyId || routeStudyId;
        const openedCaptures = Boolean(galleryReturnTarget?.openCaptures);
        setActiveStudy(null);
        setActiveDerivedCapture(null);
        setComparisonStudies(null);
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
    };

    const toggleMobileTheme = () => {
        const nextDark = !document.documentElement.classList.contains('dark');
        document.documentElement.classList.toggle('dark', nextDark);
        try {
            localStorage.setItem('xcore.theme', nextDark ? 'dark' : 'light');
        } catch {
            // Ignore storage errors
        }
    };

    return (
        <div className="flex min-h-screen md:h-screen bg-background theme-transition md:overflow-hidden">
            {/* Desktop Sidebar (hidden on smartphones and in iframe embed mode) */}
            {!isEmbedMode && (
                <div className="hidden md:block flex-shrink-0 z-50 transition-all duration-300 relative" style={{ width: 'var(--sidebar-width, 20rem)' }}>
                    <SidebarComponent />
                </div>
            )}

            {/* Main Content */}
            <div className="flex-1 flex flex-col min-w-0 md:overflow-hidden">
                {/* Mobile Portal Top Bar + Drawer (< md) */}
                {!isEmbedMode && (
                    <div className="md:hidden border-b border-primary bg-surface-elevated px-4 py-3">
                        <div className="flex items-center justify-between gap-2">
                            <button
                                type="button"
                                onClick={() => navigate('/x-core')}
                                className="flex items-center gap-2.5 text-left min-w-0"
                            >
                                <img src="/serene-logo.png" alt="Serene X-Core" className="h-8 w-8 object-contain shrink-0" />
                                <div className="min-w-0">
                                    <div className="text-sm font-semibold text-primary truncate">Serene X-Core</div>
                                    <div className="text-[11px] text-secondary truncate">
                                        {isStudent ? 'Student Workspace' : 'Dentist Workspace'}
                                    </div>
                                </div>
                            </button>

                            <div className="flex items-center gap-2 shrink-0">
                                {(isDentist || isStudent) && (
                                    <button
                                        type="button"
                                        onClick={() => navigate('/student-approvals')}
                                        aria-label={isDentist ? 'Student Approval' : 'My Submissions'}
                                        className="relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-primary bg-surface text-primary"
                                    >
                                        <AppIcon name="ClipboardCheck" size={18} />
                                        {mobileApprovalsCount > 0 && (
                                            <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-[10px] font-bold text-white flex items-center justify-center">
                                                {mobileApprovalsCount > 99 ? '99+' : mobileApprovalsCount}
                                            </span>
                                        )}
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setMobileMenuOpen((prev) => !prev)}
                                    aria-expanded={mobileMenuOpen}
                                    aria-label="Menu navigasi"
                                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-primary bg-surface text-primary"
                                >
                                    <AppIcon name={mobileMenuOpen ? 'X' : 'Menu'} size={18} />
                                </button>
                            </div>
                        </div>

                        {mobileMenuOpen && (
                            <div className="mt-3 rounded-2xl border border-primary bg-surface p-3 space-y-2">
                                <button
                                    type="button"
                                    onClick={() => { setMobileMenuOpen(false); navigate('/x-core'); }}
                                    className="w-full min-h-[44px] flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-primary hover:bg-surface-hover"
                                >
                                    <AppIcon name="Cpu" size={18} className="text-accent" />
                                    <span>X-Core Gallery</span>
                                </button>
                                {(isDentist || isStudent) && (
                                    <button
                                        type="button"
                                        onClick={() => { setMobileMenuOpen(false); navigate('/student-approvals'); }}
                                        className="w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm font-medium text-primary hover:bg-surface-hover"
                                    >
                                        <span className="flex items-center gap-3">
                                            <AppIcon name="ClipboardCheck" size={18} className="text-accent" />
                                            <span>{isDentist ? 'Student Approval' : 'My Submissions'}</span>
                                        </span>
                                        {mobileApprovalsCount > 0 && (
                                            <span className="rounded-full bg-red-500 px-2 py-0.5 text-xs font-bold text-white">
                                                {mobileApprovalsCount}
                                            </span>
                                        )}
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => { toggleMobileTheme(); setMobileMenuOpen(false); }}
                                    className="w-full min-h-[44px] flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-secondary hover:bg-surface-hover hover:text-primary"
                                >
                                    <AppIcon name="SunMoon" size={18} />
                                    <span>Ganti Tema (Light / Dark)</span>
                                </button>
                                <div className="border-t border-primary pt-2 flex items-center justify-between gap-3 px-2">
                                    <div className="min-w-0">
                                        <div className="text-xs font-semibold text-primary truncate">{user?.name || user?.email}</div>
                                        <div className="text-[11px] text-secondary truncate">{user?.email}</div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setMobileMenuOpen(false);
                                            logout();
                                            navigate('/login');
                                        }}
                                        className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 text-xs font-semibold text-red-600 dark:text-red-400"
                                    >
                                        <AppIcon name="LogOut" size={14} />
                                        <span>Sign Out</span>
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                )}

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
                    ) : !isWorkstationRequestedOnPhone && (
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
                                    {!effectiveReadOnly && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (!isEmbedMode) navigate('/x-core/cases');
                                                else setShowAnalysisCases(true);
                                            }}
                                            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3.5 py-2 text-xs sm:text-sm font-semibold text-cyan-100 transition hover:bg-cyan-400/20"
                                        >
                                            <AppIcon name="Files" size={16} />
                                            Analysis Cases
                                        </button>
                                    )}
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
                                <Suspense
                                    fallback={
                                        <PageLoader
                                            variant="inline"
                                            surface="dark"
                                            title="Menyiapkan Mode Perbandingan"
                                            subtitle="Mengunduh modul tampilan komparasi studi…"
                                            scope="Workstation"
                                        />
                                    }
                                >
                                    <ComparisonViewer
                                        studies={comparisonStudies.map((s) => ({ ...s, readOnly: isStudyReadOnly(s) }))}
                                        onExit={() => setComparisonStudies(null)}
                                    />
                                </Suspense>
                            </ErrorBoundary>
                        </div>
                    ) : !activeStudy ? (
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
                                    setUploadedStudyId(null);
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
                                <Suspense
                                    fallback={
                                        <PageLoader
                                            variant="inline"
                                            surface="dark"
                                            title="Menyiapkan Workstation Radiografi"
                                            subtitle="Mengunduh modul tampilan 2D dan CBCT 3D…"
                                            scope="Workstation"
                                        />
                                    }
                                >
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
                                </Suspense>
                            </ErrorBoundary>
                        </div>
                    )}
                </div>
            </div>

            {/* Uploader Modal */}
            {uploadContext && effectiveAllowUpload && (
                <Suspense
                    fallback={
                        <PageLoader
                            variant="overlay"
                            title="Menyiapkan Pengunggah Studi"
                            subtitle="Memuat modul validasi dan unggah berkas DICOM…"
                            scope="Unggah DICOM"
                        />
                    }
                >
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
            {showAnalysisCases && !effectiveReadOnly && (
                <Suspense
                    fallback={
                        <PageLoader
                            variant="overlay"
                            title="Menyiapkan Kasus Analisis"
                            subtitle="Memuat ruang kerja kasus dan laporan klinis…"
                            scope="Kasus Analisis"
                        />
                    }
                >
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
                </Suspense>
            )}
        </div>
    );
};

export default XCore;
