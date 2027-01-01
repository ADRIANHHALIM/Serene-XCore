import React, { Suspense, lazy, useEffect, useState, useCallback, useRef } from 'react';
import AppIcon from '../../../../components/AppIcon';
import SubmitToDpjpModal from './SubmitToDpjpModal';
import { listStudentSupervisors } from '../utils/studentApprovalsApi';
import { submissionOf } from '../workspace/state/approval.mjs';
import { useAuth } from '../../../../contexts/AuthContext';
import { useToast } from '../../../../contexts/ToastContext';
import { isStudentUser } from '../../../../utils/clinicRoles';
import { buildImagingUrl, buildStudyAssetParams } from '../utils/imagingUrl';

const AnalysisWorkspace = lazy(() => import('../workspace/AnalysisWorkspace'));

const isStudySeries3D = (studyObj) => {
    const seriesType = studyObj?.selectedSeriesType;
    if (seriesType === '3D Volume' || seriesType === '3D') return true;
    if (seriesType === '2D Image' || seriesType === '2D' || seriesType === 'Structured Report' || seriesType === 'Non-image') {
        return false;
    }
    return studyObj?.classification === '3D';
};

const Viewer3D = ({
    study,
    onBack,
}) => {
    const { user } = useAuth();
    const toast = useToast();
    const [activeStudy, setActiveStudy] = useState(study);
    const [dpjpModalOpen, setDpjpModalOpen] = useState(false);
    const [dpjpSubmission, setDpjpSubmission] = useState(null);
    const parentWrapperRef = useRef(null);
    const [srReport, setSrReport] = useState(null);
    const [showSrPanel, setShowSrPanel] = useState(false);
    const studyKey = activeStudy?.folderName || activeStudy?.id || '';

    useEffect(() => {
        setActiveStudy(study);
    }, [study]);

    const canSubmitToDpjp = Boolean(
        isStudentUser(user)
        && activeStudy?.id
        && !activeStudy?.readOnly
        && activeStudy?.xcoreAccessScope !== 'shared_with_me'
        && activeStudy?.xcoreAccessScope !== 'clinic'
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
                    className="fixed right-4 top-16 z-[70] inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-200 shadow-2xl backdrop-blur transition hover:bg-emerald-500/30"
                >
                    <AppIcon name="ClipboardList" size={16} />
                    Report
                </button>
            )}

            {showSrPanel && srReport?.hasReport && (
                <aside className="fixed right-0 top-0 z-[75] flex h-full w-[320px] flex-col border-l border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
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

    const renderActiveViewer = () => {
        const seriesType = activeStudy?.selectedSeriesType;
        const is3D = isStudySeries3D(activeStudy);
        const isUnsupported = activeStudy?.modality === '3D_SCAN'
            || seriesType === '3D Mesh'
            || seriesType === 'Structured Report'
            || seriesType === 'Non-image';

        if (isUnsupported) {
            return (
                <div className="flex h-full flex-col items-center justify-center gap-4 bg-slate-950 p-8 text-center text-slate-200">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-800 bg-slate-900 text-slate-400">
                        <AppIcon name="FileText" size={26} />
                    </div>
                    <div className="max-w-sm space-y-1">
                        <h3 className="text-base font-semibold text-white">Seri Tidak Didukung di Workstation</h3>
                        <p className="text-xs text-slate-400">
                            Workstation mendukung radiografi 2D dan volume CBCT 3D. Pilih seri radiografi lain dari galeri studi.
                        </p>
                    </div>
                    {typeof onBack === 'function' && (
                        <button
                            type="button"
                            onClick={onBack}
                            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-700"
                        >
                            <AppIcon name="ArrowLeft" size={14} />
                            Kembali ke Galeri
                        </button>
                    )}
                </div>
            );
        }

        return (
            <AnalysisWorkspace
                key={activeStudy?.id}
                study={activeStudy}
                flat={!is3D}
                submission={dpjpSubmission}
                onSubmit={openDpjpSubmitModal}
                onBack={onBack}
            />
        );
    };

    return (
        <div
            ref={parentWrapperRef}
            className="h-full w-full bg-slate-950 transition-all duration-300 rounded-3xl border border-slate-800 shadow-2xl overflow-hidden"
        >
            <Suspense fallback={<div className="fixed inset-0 z-[60] bg-black" />}>
                {renderWithStructuredReport(renderActiveViewer())}
            </Suspense>
            {canSubmitToDpjp && (
                <SubmitToDpjpModal
                    isOpen={dpjpModalOpen}
                    initialStudy={activeStudy}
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
