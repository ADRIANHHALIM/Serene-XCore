import React, { Suspense, lazy, useEffect, useState, useCallback, useRef } from 'react';
import AppIcon from '../../../../components/AppIcon';
import PageLoader from '../../../../components/PageLoader';
import useSeriesList from '../hooks/useSeriesList';
import SeriesSidebar from './SeriesSidebar';
import SubmitToDpjpModal from './SubmitToDpjpModal';
import { listStudentSupervisors } from '../utils/studentApprovalsApi';
import { submissionOf } from '../workspace/state/approval.mjs';
import { useAuth } from '../../../../contexts/AuthContext';
import { useToast } from '../../../../contexts/ToastContext';
import { isStudentUser } from '../../../../utils/clinicRoles';
import { buildImagingUrl, buildStudyAssetParams } from '../utils/imagingUrl';
import { isScan3DMeshEnabled } from '../config/featureFlags';

const VolumeViewer3D = lazy(() => import('./VolumeViewer3D'));
const ImageViewer2D = lazy(() => import('./ImageViewer2D'));
const SliceViewer = lazy(() => import('./SliceViewer'));
const LinkedViewer = lazy(() => import('./LinkedViewer'));
const AnalysisWorkspace = lazy(() => import('../workspace/AnalysisWorkspace'));
const Scan3DMeshViewer = lazy(() => import('./3D/Scan3DMeshViewer'));

// The older viewer stays reachable with ?ws=0 while cases and comparison still depend on it.
const NEW_WORKSPACE = new URLSearchParams(window.location.search).get('ws') !== '0';

const isStudySeries3D = (studyObj) => {
    const seriesType = studyObj?.selectedSeriesType;
    if (seriesType === '3D Volume' || seriesType === '3D') return true;
    if (seriesType === '2D Image' || seriesType === '2D' || seriesType === 'Structured Report' || seriesType === 'Non-image') {
        return false;
    }
    return studyObj?.classification === '3D';
};

const resolveInitialViewMode = (activeStudy, analysisCaseContext, scan3DEnabled = isScan3DMeshEnabled()) => {
    const seriesType = activeStudy?.selectedSeriesType;
    const modality = activeStudy?.modality;
    const preferred = activeStudy?.preferredViewerType;

    if (scan3DEnabled && (modality === '3D_SCAN' || seriesType === '3D Mesh')) return '3d-scan';
    const is3D = isStudySeries3D(activeStudy);
    const is2D = !is3D || modality === 'Panoramic' || modality === 'Cephalometric' || modality === 'OPG';

    if (is3D && (preferred === '3d' || preferred === 'slice' || preferred === 'linked')) {
        return preferred;
    }
    if (preferred === '2d') return '2d';
    if (analysisCaseContext && is3D) return 'slice';
    if (is3D) return '3d';
    if (is2D) return '2d';
    return '2d';
};

const Viewer3D = ({
    study,
    onBack,
    comparisonPaneId = null,
    comparisonSyncEnabled = false,
    analysisCaseContext = null,
    onCaptureForCase = null,
    onOpenAnalysisCase = null,
    initialDerivedCapture = null,
    openedFromGallery = false,
}) => {
    const { user } = useAuth();
    const toast = useToast();
    const [activeStudy, setActiveStudy] = useState(study);
    const { allSeries } = useSeriesList(activeStudy);
    const [showSeriesSelector, setShowSeriesSelector] = useState(false);
    const [viewMode, setViewMode] = useState(() => (initialDerivedCapture ? '2d' : resolveInitialViewMode(study, Boolean(analysisCaseContext))));
    const [linkedInitialCrosshairWorld, setLinkedInitialCrosshairWorld] = useState(null);
    const [activeCapture, setActiveCapture] = useState(initialDerivedCapture);
    const [restoreCameraProvenance, setRestoreCameraProvenance] = useState(null);
    const [dpjpModalOpen, setDpjpModalOpen] = useState(false);
    const [dpjpSubmission, setDpjpSubmission] = useState(null);
    const parentWrapperRef = useRef(null);
    const [isFullscreen, setIsFullscreen] = useState(false);

    const canSubmitToDpjp = Boolean(
        isStudentUser(user)
        && activeStudy?.id
        && !activeStudy?.readOnly
        && activeStudy?.xcoreAccessScope !== 'shared_with_me'
        && activeStudy?.xcoreAccessScope !== 'clinic'
        && comparisonPaneId === null
    );

    const refreshDpjpSubmission = useCallback(async () => {
        if (!canSubmitToDpjp || !activeStudy?.id) {
            setDpjpSubmission(null);
            return;
        }
        try {
            const assignments = await listStudentSupervisors();
            const match = submissionOf(assignments || [], activeStudy.id);
            setDpjpSubmission(match);
        } catch {
            // Keep existing state if transient network error
        }
    }, [canSubmitToDpjp, activeStudy?.id]);

    useEffect(() => {
        refreshDpjpSubmission();
    }, [refreshDpjpSubmission]);

    const openDpjpSubmitModal = canSubmitToDpjp ? () => setDpjpModalOpen(true) : null;

    const toggleFullscreen = useCallback(() => {
        const target = parentWrapperRef.current;
        if (!target) return;

        if (!(document.fullscreenElement || document.webkitFullscreenElement)) {
            const requestFS = target.requestFullscreen || target.webkitRequestFullscreen;
            if (requestFS) {
                Promise.resolve(requestFS.call(target)).catch(console.error);
            }
        } else {
            const exitFS = document.exitFullscreen || document.webkitExitFullscreen;
            if (exitFS) {
                Promise.resolve(exitFS.call(document)).catch(console.error);
            }
        }
    }, []);

    useEffect(() => {
        const handleFSChange = () => {
            setIsFullscreen(!!(document.fullscreenElement || document.webkitFullscreenElement));
        };
        document.addEventListener('fullscreenchange', handleFSChange);
        document.addEventListener('webkitfullscreenchange', handleFSChange);
        return () => {
            document.removeEventListener('fullscreenchange', handleFSChange);
            document.removeEventListener('webkitfullscreenchange', handleFSChange);
        };
    }, []);
    const [srReport, setSrReport] = useState(null);
    const [showSrPanel, setShowSrPanel] = useState(false);
    const studyKey = activeStudy?.folderName || activeStudy?.id || '';

    const prevStudyKeyRef = useRef(study?.id || study?.folderName || '');

    useEffect(() => {
        const nextKey = study?.id || study?.folderName || '';
        setActiveStudy(study);
        if (nextKey !== prevStudyKeyRef.current) {
            prevStudyKeyRef.current = nextKey;
            setActiveCapture(initialDerivedCapture || null);
            setRestoreCameraProvenance(null);
            setViewMode(initialDerivedCapture ? '2d' : resolveInitialViewMode(study, Boolean(analysisCaseContext)));
        } else if (initialDerivedCapture && initialDerivedCapture.id !== activeCapture?.id) {
            setActiveCapture(initialDerivedCapture);
            setViewMode('2d');
        }
    }, [study, analysisCaseContext, initialDerivedCapture, activeCapture?.id]);

    useEffect(() => {
        let cancelled = false;
        setSrReport(null);
        setShowSrPanel(false);

        const loadStructuredReport = async () => {
            if (!studyKey) return;
            try {
                const response = await fetch(buildImagingUrl(`/sr/${studyKey}`, buildStudyAssetParams(activeStudy)));
                if (!response.ok) return;
                const payload = await response.json();
                if (!cancelled && payload?.hasReport) {
                    setSrReport(payload);
                }
            } catch (error) {
                console.warn('[Viewer3D] Structured report unavailable:', error);
            }
        };

        loadStructuredReport();

        return () => {
            cancelled = true;
        };
    }, [activeStudy, studyKey]);

    const copyStructuredReport = useCallback(async () => {
        if (!srReport) return;
        const lines = [
            'DICOM Structured Report',
            '',
            'Measurements:',
            ...(srReport.measurements || []).map((item) => `${item.label}: ${item.value} ${item.unit || ''}`.trim()),
            '',
            'Findings:',
            ...(srReport.findings || []).map((item) => `${item.label}: ${item.text}`),
        ];
        try {
            await navigator.clipboard.writeText(lines.join('\n'));
        } catch (error) {
            console.warn('[Viewer3D] Failed to copy structured report:', error);
        }
    }, [srReport]);

    const renderWithStructuredReport = useCallback((content) => (
        <div className="relative h-full">
            {content}

            {srReport?.hasReport && (
                <button
                    onClick={() => setShowSrPanel((current) => !current)}
                    className="absolute right-4 top-4 z-40 inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-200 shadow-2xl backdrop-blur transition hover:bg-emerald-500/30"
                >
                    <AppIcon name="ClipboardList" size={16} />
                    Report
                </button>
            )}

            {showSrPanel && srReport?.hasReport && (
                <aside className="absolute right-0 top-0 z-50 flex h-full w-[320px] flex-col border-l border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
                    <div className="flex items-center justify-between border-b border-slate-700 px-4 py-3">
                        <div>
                            <h3 className="text-sm font-semibold text-white">DICOM SR</h3>
                            <p className="text-[11px] text-slate-400">Measurements and findings</p>
                        </div>
                        <button onClick={() => setShowSrPanel(false)} className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-white">
                            <AppIcon name="X" size={16} />
                        </button>
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto p-4">
                        <div className="mb-5">
                            <div className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-slate-400">Measurements</div>
                            {(srReport.measurements || []).length > 0 ? (
                                <div className="overflow-hidden rounded-xl border border-slate-700">
                                    {(srReport.measurements || []).map((item, index) => (
                                        <div key={`${item.label}-${index}`} className="grid grid-cols-[1fr_72px_52px] gap-2 border-b border-slate-800 px-3 py-2 text-xs last:border-b-0">
                                            <span className="text-slate-300">{item.label || 'Measurement'}</span>
                                            <span className="font-mono text-white">{item.value || '-'}</span>
                                            <span className="font-mono text-cyan-300">{item.unit || '-'}</span>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-500">No measurements found.</p>
                            )}
                        </div>

                        <div>
                            <div className="mb-2 text-[11px] font-semibold uppercase tracking-widest text-slate-400">Findings</div>
                            {(srReport.findings || []).length > 0 ? (
                                <div className="space-y-2">
                                    {(srReport.findings || []).map((item, index) => (
                                        <div key={`${item.label}-${index}`} className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2">
                                            <div className="text-[11px] uppercase tracking-wide text-slate-500">{item.label || 'Finding'}</div>
                                            <div className="mt-1 text-sm text-white">{item.text}</div>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-500">No findings found.</p>
                            )}
                        </div>
                    </div>

                    <div className="border-t border-slate-700 p-4">
                        <button
                            onClick={copyStructuredReport}
                            className="mb-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-cyan-500"
                        >
                            <AppIcon name="Copy" size={14} />
                            Copy Report
                        </button>
                        <p className="text-[11px] text-slate-500">Generated by: {srReport.manufacturer || 'Unknown'}</p>
                    </div>
                </aside>
            )}
        </div>
    ), [copyStructuredReport, showSrPanel, srReport]);

    // Handle series switching from any viewer component (strict 2D vs 3D classification)
    const handleSwitchSeries = useCallback((series) => {
        const nextIs3D = series.type === '3D Volume' || series.classification === '3D';
        const newStudy = {
            ...activeStudy,
            selectedSeriesUid: series.series_uid,
            selectedSeriesType: series.type,
            classification: series.classification || (nextIs3D ? '3D' : '2D'),
        };
        setActiveStudy(newStudy);
        setViewMode(nextIs3D ? '3d' : '2d');
    }, [activeStudy]);

    const isComparisonPane = comparisonPaneId !== null;
    const renderActiveViewer = () => {
        const seriesType = activeStudy?.selectedSeriesType;
        const is3D = isStudySeries3D(activeStudy);

        // 3D Surface Reconstruction Scan Viewer (gated behind VITE_ENABLE_3D_MESH)
        if (activeStudy?.modality === '3D_SCAN' || seriesType === '3D Mesh' || viewMode === '3d-scan') {
            if (!isScan3DMeshEnabled()) {
                return (
                    <div className="flex h-full flex-col items-center justify-center gap-4 bg-slate-950 p-8 text-center text-slate-200">
                        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-800 bg-slate-900 text-slate-400">
                            <AppIcon name="Box" size={26} />
                        </div>
                        <div className="max-w-sm space-y-1">
                            <h3 className="text-base font-semibold text-white">3D Surface Mesh Viewer Disabled</h3>
                            <p className="text-xs text-slate-400">
                                This workspace does not have the experimental 3D mesh module enabled.
                            </p>
                        </div>
                        {typeof onBack === 'function' && (
                            <button
                                type="button"
                                onClick={onBack}
                                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-700"
                            >
                                <AppIcon name="ArrowLeft" size={14} />
                                Back to Gallery
                            </button>
                        )}
                    </div>
                );
            }
            return (
                <Scan3DMeshViewer
                    study={activeStudy}
                    onBack={onBack}
                    isFullscreen={isFullscreen}
                    toggleFullscreen={toggleFullscreen}
                    analysisCaseContext={analysisCaseContext}
                    onCaptureForCase={onCaptureForCase}
                />
            );
        }

        const isPicture = !is3D && !['Structured Report', 'Non-image'].includes(seriesType);
        if (NEW_WORKSPACE && (is3D || isPicture) && !activeCapture && !isComparisonPane && !analysisCaseContext && viewMode !== '3d-scan') {
            return <AnalysisWorkspace key={activeStudy?.id} study={activeStudy} flat={isPicture} submission={dpjpSubmission} onSubmit={openDpjpSubmitModal} onBack={onBack} />;
        }

        // Strict guard: non-3D series (2D radiographs, SR) NEVER mount VolumeViewer3D, LinkedViewer, or SliceViewer
        if (!is3D || viewMode === '2d' || activeCapture) {
            const seriesInfo = allSeries.find(s => s.series_uid === activeStudy?.selectedSeriesUid) || {
                series_uid: activeStudy?.selectedSeriesUid,
                series_description: 'Panoramic Image',
                modality: 'OPG',
            };
            return (
                <ImageViewer2D
                    study={activeStudy}
                    seriesInfo={seriesInfo}
                    derivedCapture={activeCapture}
                    onReopenCaptureSource={activeCapture ? (cap) => {
                        setActiveCapture(null);
                        setRestoreCameraProvenance(cap);
                        setViewMode(cap.capture_mode === 'mpr_native' ? 'slice' : '3d');
                    } : null}
                    onOpenCapture={(cap) => {
                        setActiveCapture(cap);
                        setViewMode('2d');
                    }}
                    onOpenAnalysisCase={onOpenAnalysisCase}
                    onBack={(activeCapture && !openedFromGallery) ? () => {
                        setActiveCapture(null);
                        if (is3D) setViewMode('3d');
                    } : onBack}
                    onSwitchSeries={(series) => {
                        setActiveCapture(null);
                        handleSwitchSeries(series);
                    }}
                    comparisonPaneId={comparisonPaneId}
                    comparisonSyncEnabled={comparisonSyncEnabled}
                    isFullscreen={isFullscreen}
                    toggleFullscreen={toggleFullscreen}
                    analysisCaseContext={analysisCaseContext}
                    onCaptureForCase={onCaptureForCase}
                    onSubmitToDpjp={openDpjpSubmitModal}
                    dpjpSubmission={dpjpSubmission}
                />
            );
        }

        if (viewMode === '3d') {
            return (
                <VolumeViewer3D
                    study={activeStudy}
                    onBack={onBack}
                    onSwitchToSliceMode={() => setViewMode('slice')}
                    onSwitchToLinkedMode={(focusWorldPoint = null) => {
                        setLinkedInitialCrosshairWorld(
                            Array.isArray(focusWorldPoint) && focusWorldPoint.length >= 3
                                ? focusWorldPoint.slice(0, 3)
                                : null,
                        );
                        setViewMode('linked');
                    }}
                    onOpenCapture={(cap) => {
                        setActiveCapture(cap);
                        setViewMode('2d');
                    }}
                    restoreCameraProvenance={restoreCameraProvenance}
                    onSwitchSeries={handleSwitchSeries}
                    comparisonPaneId={comparisonPaneId}
                    comparisonSyncEnabled={comparisonSyncEnabled}
                    isFullscreen={isFullscreen}
                    toggleFullscreen={toggleFullscreen}
                    analysisCaseContext={analysisCaseContext}
                    onCaptureForCase={onCaptureForCase}
                    onSubmitToDpjp={openDpjpSubmitModal}
                    dpjpSubmission={dpjpSubmission}
                />
            );
        }

        if (viewMode === 'linked') {
            return (
                <LinkedViewer
                    study={activeStudy}
                    onBack={onBack}
                    onExit={() => {
                        setLinkedInitialCrosshairWorld(null);
                        setViewMode('3d');
                    }}
                    onSwitchSeries={handleSwitchSeries}
                    initialCrosshairWorld={linkedInitialCrosshairWorld}
                    isFullscreen={isFullscreen}
                    comparisonPaneId={comparisonPaneId}
                    onSubmitToDpjp={openDpjpSubmitModal}
                    dpjpSubmission={dpjpSubmission}
                />
            );
        }

        return (
            <SliceViewer
                study={activeStudy}
                onBack={onBack}
                onSwitchTo3D={() => setViewMode('3d')}
                onOpenCapture={(cap) => {
                    setActiveCapture(cap);
                    setViewMode('2d');
                }}
                initialSliceRestore={restoreCameraProvenance}
                onSwitchSeries={handleSwitchSeries}
                comparisonPaneId={comparisonPaneId}
                comparisonSyncEnabled={comparisonSyncEnabled}
                isFullscreen={isFullscreen}
                toggleFullscreen={toggleFullscreen}
                analysisCaseContext={analysisCaseContext}
                onCaptureForCase={onCaptureForCase}
                onSubmitToDpjp={openDpjpSubmitModal}
                dpjpSubmission={dpjpSubmission}
            />
        );
    };


    return (
        <div
            ref={parentWrapperRef}
            className={`h-full w-full bg-slate-950 transition-all duration-300 ${
                isComparisonPane
                    ? 'rounded-none border-none shadow-none'
                    : 'rounded-3xl border border-slate-800 shadow-2xl overflow-hidden'
            }`}
        >
            <Suspense
                fallback={
                    <PageLoader
                        surface="dark"
                        variant="inline"
                        title="Menyiapkan Modul Viewer"
                        subtitle="Memuat mesin tampilan radiografi…"
                        scope="Workstation"
                    />
                }
            >
                {renderWithStructuredReport(renderActiveViewer())}
            </Suspense>
            {canSubmitToDpjp && (
                <SubmitToDpjpModal
                    isOpen={dpjpModalOpen}
                    initialStudy={activeStudy}
                    initialAnalysisCase={analysisCaseContext?.caseId ? {
                        id: analysisCaseContext.caseId,
                        title: analysisCaseContext.label || 'Active Analysis Case',
                        patient_id: activeStudy?.patientId,
                    } : null}
                    existingSubmission={dpjpSubmission}
                    onClose={() => setDpjpModalOpen(false)}
                    onSubmitted={(assignment) => {
                        setDpjpSubmission(assignment || null);
                        refreshDpjpSubmission();
                        toast?.success?.(
                            assignment?.submissionVersion > 1
                                ? `Revisi kasus (v${assignment.submissionVersion}) berhasil dikirim ke DPJP.`
                                : 'Kasus berhasil dikirim ke DPJP (Pending Review).'
                        );
                    }}
                />
            )}
        </div>
    );
};

export default Viewer3D;
