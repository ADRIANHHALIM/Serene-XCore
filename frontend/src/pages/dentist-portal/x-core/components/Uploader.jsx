import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import AppIcon from '../../../../components/AppIcon';
import ModalPortal from '../../../../components/ui/ModalPortal';
import { getAccessToken } from '../../../../utils/auth/tokenStorage';
import { useToast } from '../../../../contexts/ToastContext';
import PatientSearchPicker from '../../components/PatientSearchPicker';
import {
    MAX_UPLOAD_BYTES,
    UPLOAD_STAGES,
    classifyUploadError,
    collectDroppedFiles,
    formatStorageSize,
    prepareUploadSelection,
} from '../utils/uploadValidation.mjs';

const STAGE_STEPS = [
    { key: UPLOAD_STAGES.VALIDATING, label: 'Validating' },
    { key: UPLOAD_STAGES.UPLOADING, label: 'Uploading' },
    { key: UPLOAD_STAGES.SCANNING, label: 'Scanning DICOM' },
    { key: UPLOAD_STAGES.READY, label: 'Ready' },
];

const STAGE_RANK = {
    [UPLOAD_STAGES.IDLE]: -1,
    [UPLOAD_STAGES.VALIDATING]: 0,
    [UPLOAD_STAGES.UPLOADING]: 1,
    [UPLOAD_STAGES.SCANNING]: 2,
    [UPLOAD_STAGES.READY]: 3,
};

const Uploader = ({ onClose, onUploadComplete, storageQuota: initialQuota = null }) => {
    const toast = useToast();
    const [dragActive, setDragActive] = useState(false);
    const [rawFiles, setRawFiles] = useState([]);
    const [detectedFolderName, setDetectedFolderName] = useState(null);
    const [selectedPatient, setSelectedPatient] = useState(null);
    const [quotaDetail, setQuotaDetail] = useState(initialQuota);
    const [stage, setStage] = useState(UPLOAD_STAGES.IDLE);
    const [progress, setProgress] = useState(0);
    const [bytesSent, setBytesSent] = useState(0);
    const [uploadError, setUploadError] = useState(null);
    const [readingFolder, setReadingFolder] = useState(false);

    const fileInputRef = useRef(null);
    const xhrRef = useRef(null);
    const closeTimerRef = useRef(null);

    useEffect(() => {
        let cancelled = false;
        const loadQuota = async () => {
            try {
                const token = getAccessToken();
                if (!token) return;
                const response = await fetch('/api/v1/x-core/storage', {
                    headers: { Authorization: `Bearer ${token}` },
                });
                if (!response.ok || cancelled) return;
                const data = await response.json();
                if (!cancelled) {
                    const usage = Number(data.usage) || 0;
                    const limit = Number(data.limit) || 0;
                    const remaining = Number.isFinite(Number(data.remaining))
                        ? Number(data.remaining)
                        : Math.max(0, limit - usage);
                    setQuotaDetail({ usage, limit, remaining, percent: data.percent });
                }
            } catch (_) {
                // Keep initialQuota fallback if quota endpoint is temporarily unreachable
            }
        };
        loadQuota();
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => () => {
        if (closeTimerRef.current) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
        if (xhrRef.current) {
            try {
                xhrRef.current.abort();
            } catch (_) { }
            xhrRef.current = null;
        }
    }, []);

    const quotaRemainingBytes = useMemo(() => {
        if (!quotaDetail) return null;
        if (Number.isFinite(Number(quotaDetail.remaining))) {
            return Math.max(0, Number(quotaDetail.remaining));
        }
        if (Number.isFinite(Number(quotaDetail.limit)) && Number.isFinite(Number(quotaDetail.usage))) {
            return Math.max(0, Number(quotaDetail.limit) - Number(quotaDetail.usage));
        }
        return null;
    }, [quotaDetail]);

    const selection = useMemo(
        () => prepareUploadSelection(rawFiles, {
            detectedFolderName,
            maxBytes: MAX_UPLOAD_BYTES,
            quotaRemainingBytes,
        }),
        [rawFiles, detectedFolderName, quotaRemainingBytes]
    );

    const isBusy = stage === UPLOAD_STAGES.VALIDATING
        || stage === UPLOAD_STAGES.UPLOADING
        || stage === UPLOAD_STAGES.SCANNING;

    const handleDrag = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isBusy) return;
        if (e.type === 'dragenter' || e.type === 'dragover') {
            setDragActive(true);
        } else if (e.type === 'dragleave') {
            setDragActive(false);
        }
    };

    const applySelectedFiles = useCallback((filesList, folderOverride = null) => {
        setRawFiles(filesList);
        setDetectedFolderName(folderOverride);
        setUploadError(null);
        setProgress(0);
        setBytesSent(0);
        setStage(UPLOAD_STAGES.IDLE);
    }, []);

    const handleDrop = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setDragActive(false);
        if (isBusy) return;

        setReadingFolder(true);
        try {
            const { files, detectedFolderName: droppedFolder } = await collectDroppedFiles(e.dataTransfer);
            applySelectedFiles(files, droppedFolder);
        } finally {
            setReadingFolder(false);
        }
    };

    const handleFileChange = (e) => {
        const picked = e.target.files ? Array.from(e.target.files) : [];
        if (picked.length > 0) {
            applySelectedFiles(picked, null);
        }
        // Reset input value so re-selecting the same folder triggers onChange
        e.target.value = '';
    };

    const handleCancelUpload = useCallback(() => {
        if (xhrRef.current) {
            const activeXhr = xhrRef.current;
            xhrRef.current = null;
            try {
                activeXhr.abort();
            } catch (_) { }
        }
        if (closeTimerRef.current) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
        setProgress(0);
        setBytesSent(0);
        setUploadError(null);
        setStage(UPLOAD_STAGES.CANCELLED);
    }, []);

    const handleRequestClose = useCallback(() => {
        if (isBusy) return;
        onClose();
    }, [isBusy, onClose]);

    const startUpload = useCallback(() => {
        setUploadError(null);
        setStage(UPLOAD_STAGES.VALIDATING);

        const validated = prepareUploadSelection(rawFiles, {
            detectedFolderName,
            maxBytes: MAX_UPLOAD_BYTES,
            quotaRemainingBytes,
        });

        if (!validated.ok) {
            setUploadError(validated.errorMessage);
            setStage(UPLOAD_STAGES.ERROR);
            return;
        }

        const token = getAccessToken();
        if (!token) {
            const msg = classifyUploadError(401);
            setUploadError(msg);
            setStage(UPLOAD_STAGES.ERROR);
            toast.error(msg);
            return;
        }

        const formData = new FormData();
        validated.validFiles.forEach((file) => {
            const relPath = file.webkitRelativePath || file.relativePath || file.name;
            formData.append('files', file, relPath);
        });
        formData.append('originalFolderName', validated.folderName);
        if (selectedPatient?.id) {
            formData.append('patientId', selectedPatient.id);
        }

        const xhr = new XMLHttpRequest();
        xhrRef.current = xhr;
        setProgress(0);
        setBytesSent(0);
        setStage(UPLOAD_STAGES.UPLOADING);

        xhr.open('POST', '/api/v1/x-core/upload', true);
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);

        xhr.upload.onprogress = (event) => {
            if (xhrRef.current !== xhr) return;
            if (event.lengthComputable && event.total > 0) {
                const loaded = Math.min(event.loaded, event.total);
                const pct = Math.min(100, Math.round((loaded / event.total) * 100));
                setBytesSent(Math.min(loaded, validated.totalBytes));
                setProgress(pct);
                if (loaded >= event.total) {
                    setStage(UPLOAD_STAGES.SCANNING);
                }
            }
        };

        xhr.upload.onload = () => {
            if (xhrRef.current !== xhr) return;
            setBytesSent(validated.totalBytes);
            setProgress(100);
            setStage(UPLOAD_STAGES.SCANNING);
        };

        xhr.onload = () => {
            if (xhrRef.current !== xhr) return;
            xhrRef.current = null;

            let payload = null;
            try {
                payload = JSON.parse(xhr.responseText);
            } catch (_) {
                payload = null;
            }

            if (xhr.status >= 200 && xhr.status < 300) {
                setBytesSent(validated.totalBytes);
                setProgress(100);
                setStage(UPLOAD_STAGES.READY);
                closeTimerRef.current = setTimeout(() => {
                    onUploadComplete();
                    onClose();
                }, 900);
                return;
            }

            const message = classifyUploadError(xhr.status, payload, false);
            setUploadError(message);
            setStage(UPLOAD_STAGES.ERROR);
            toast.error(message);
        };

        xhr.onerror = () => {
            if (xhrRef.current !== xhr) return;
            xhrRef.current = null;
            const message = classifyUploadError(0, null, true);
            setUploadError(message);
            setStage(UPLOAD_STAGES.ERROR);
            toast.error(message);
        };

        xhr.onabort = () => {
            if (xhrRef.current === xhr) {
                xhrRef.current = null;
            }
            setProgress(0);
            setBytesSent(0);
            setStage(UPLOAD_STAGES.CANCELLED);
        };

        try {
            xhr.send(formData);
        } catch (sendError) {
            xhrRef.current = null;
            const message = sendError?.message || 'Unable to start upload.';
            setUploadError(message);
            setStage(UPLOAD_STAGES.ERROR);
        }
    }, [detectedFolderName, onClose, onUploadComplete, quotaRemainingBytes, rawFiles, selectedPatient?.id, toast]);

    const currentRank = STAGE_RANK[stage] ?? -1;
    const showActiveProgress = isBusy || stage === UPLOAD_STAGES.READY;
    const validationBanner = rawFiles.length > 0 && !selection.ok ? selection.errorMessage : null;
    const activeErrorBanner = uploadError || validationBanner;

    return (
        <ModalPortal>
            <div
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
                onClick={handleRequestClose}
            >
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="xcore-upload-title"
                    className="bg-surface-elevated w-full max-w-2xl rounded-3xl border border-primary/10 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
                    onClick={(e) => e.stopPropagation()}
                >
                    {/* Header */}
                    <div className="p-6 border-b border-primary/10 flex justify-between items-center">
                        <h2 id="xcore-upload-title" className="text-xl font-bold text-primary flex items-center gap-2">
                            <AppIcon name="UploadCloud" size={24} className="text-accent" />
                            Upload Study Folder
                        </h2>
                        <button
                            type="button"
                            onClick={handleRequestClose}
                            disabled={isBusy}
                            aria-label="Close upload"
                            className="p-2 hover:bg-primary/5 rounded-full text-muted disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            <AppIcon name="X" size={20} />
                        </button>
                    </div>

                    {/* Content */}
                    <div className="p-6 flex-1 overflow-y-auto space-y-5">
                        {!showActiveProgress && (
                            <section className="rounded-2xl border border-primary/10 bg-surface p-4">
                                <div className="mb-3">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h3 className="font-semibold text-primary">Assign to patient</h3>
                                        <span className="rounded-full border border-primary/10 bg-surface-elevated px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted">
                                            Optional
                                        </span>
                                    </div>
                                    <p className="mt-1 text-xs text-secondary">
                                        Upload directly to Gallery and assign a patient later, or search and create a patient inline now.
                                    </p>
                                </div>
                                <PatientSearchPicker
                                    selectedPatient={selectedPatient}
                                    onSelect={setSelectedPatient}
                                />
                            </section>
                        )}

                        {!showActiveProgress ? (
                            <div
                                className={`relative border-2 border-dashed rounded-2xl p-10 text-center transition-all duration-200 ${
                                    dragActive ? 'border-accent bg-accent/5' : 'border-primary/20 hover:border-accent/50'
                                }`}
                                onDragEnter={handleDrag}
                                onDragLeave={handleDrag}
                                onDragOver={handleDrag}
                                onDrop={handleDrop}
                            >
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    multiple
                                    webkitdirectory=""
                                    directory=""
                                    className="hidden"
                                    onChange={handleFileChange}
                                />

                                <div className="flex flex-col items-center gap-3.5">
                                    <div className="w-14 h-14 rounded-2xl bg-accent/10 flex items-center justify-center text-accent">
                                        <AppIcon name={readingFolder ? 'Loader2' : 'FolderPlus'} size={28} className={readingFolder ? 'animate-spin' : ''} />
                                    </div>
                                    <div>
                                        <h3 className="text-base font-semibold text-primary">
                                            {readingFolder ? 'Reading folder contents…' : 'Drag & Drop Study Folder Here'}
                                        </h3>
                                        <p className="text-secondary text-xs mt-1">
                                            DICOM series, Morita .vol, or 2D radiographs • Max {formatStorageSize(MAX_UPLOAD_BYTES)} per study
                                            {quotaRemainingBytes !== null ? ` • ${formatStorageSize(quotaRemainingBytes)} quota remaining` : ''}
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => fileInputRef.current?.click()}
                                        disabled={readingFolder}
                                        className="px-5 py-2.5 bg-surface border border-primary/20 hover:bg-primary/5 rounded-xl text-sm font-medium text-primary transition disabled:opacity-50"
                                    >
                                        {rawFiles.length > 0 ? 'Choose Different Folder' : 'Select Folder'}
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-6 py-4">
                                {/* 4-Stage Stepper */}
                                <div className="grid grid-cols-4 gap-2">
                                    {STAGE_STEPS.map((step, index) => {
                                        const isDone = currentRank > index || stage === UPLOAD_STAGES.READY;
                                        const isCurrent = currentRank === index && stage !== UPLOAD_STAGES.READY;
                                        return (
                                            <div
                                                key={step.key}
                                                className={`rounded-xl border px-3 py-2.5 text-center transition ${
                                                    isDone
                                                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                                                        : isCurrent
                                                            ? 'border-accent/50 bg-accent/10 text-accent'
                                                            : 'border-primary/10 bg-surface text-muted'
                                                }`}
                                            >
                                                <div className="flex items-center justify-center gap-1.5 text-xs font-semibold">
                                                    <AppIcon
                                                        name={isDone ? 'CheckCircle2' : isCurrent ? 'Loader2' : 'Circle'}
                                                        size={14}
                                                        className={isCurrent ? 'animate-spin' : ''}
                                                    />
                                                    <span className="truncate">{step.label}</span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* Progress Bar & Transfer Readout */}
                                <div className="rounded-2xl border border-primary/10 bg-surface p-5 space-y-3">
                                    <div className="flex items-center justify-between gap-3 text-sm">
                                        <div className="min-w-0">
                                            <p className="font-semibold text-primary truncate">{selection.folderName}</p>
                                            <p className="text-xs text-secondary mt-0.5">
                                                {stage === UPLOAD_STAGES.VALIDATING && 'Checking files, size limits, and storage quota…'}
                                                {stage === UPLOAD_STAGES.UPLOADING && `Transferring ${selection.validFiles.length} files to server…`}
                                                {stage === UPLOAD_STAGES.SCANNING && 'All bytes uploaded — scanning DICOM headers and indexing series…'}
                                                {stage === UPLOAD_STAGES.READY && 'Study indexed and ready in Gallery.'}
                                            </p>
                                        </div>
                                        <span className="shrink-0 font-mono text-sm font-bold text-accent">
                                            {stage === UPLOAD_STAGES.SCANNING ? 'Scanning…' : `${progress}%`}
                                        </span>
                                    </div>

                                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-primary/10">
                                        <div
                                            className={`h-full rounded-full transition-all duration-200 ${
                                                stage === UPLOAD_STAGES.READY
                                                    ? 'bg-emerald-500'
                                                    : stage === UPLOAD_STAGES.SCANNING
                                                        ? 'bg-accent animate-pulse'
                                                        : 'bg-accent'
                                            }`}
                                            style={{ width: `${stage === UPLOAD_STAGES.VALIDATING ? 8 : progress}%` }}
                                        />
                                    </div>

                                    <div className="flex items-center justify-between text-xs text-muted font-mono">
                                        <span>
                                            {formatStorageSize(bytesSent)} / {formatStorageSize(selection.totalBytes)}
                                        </span>
                                        <span>{selection.validFiles.length} valid files</span>
                                    </div>
                                </div>
                            </div>
                        )}

                        {stage === UPLOAD_STAGES.CANCELLED && (
                            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
                                <AppIcon name="AlertCircle" size={16} className="mt-0.5 shrink-0" />
                                <span>Upload cancelled. Your selected files are preserved if you want to start again.</span>
                            </div>
                        )}

                        {activeErrorBanner && !showActiveProgress && (
                            <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
                                <AppIcon name="AlertTriangle" size={16} className="mt-0.5 shrink-0" />
                                <span>{activeErrorBanner}</span>
                            </div>
                        )}

                        {/* Selection Summary */}
                        {rawFiles.length > 0 && !showActiveProgress && (
                            <div className="bg-surface rounded-2xl border border-primary/10 p-4 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="min-w-0">
                                        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">
                                            Study Folder: <span className="text-primary normal-case">{selection.folderName}</span>
                                        </h4>
                                        <p className="text-xs text-secondary mt-0.5">
                                            {selection.validFiles.length} valid file{selection.validFiles.length === 1 ? '' : 's'} • {formatStorageSize(selection.totalBytes)}
                                            {selection.ignoredFiles.length > 0 && (
                                                <span className="text-muted"> ({selection.ignoredFiles.length} OS system file{selection.ignoredFiles.length === 1 ? '' : 's'} ignored)</span>
                                            )}
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => applySelectedFiles([], null)}
                                        className="text-xs font-medium text-muted hover:text-primary transition"
                                    >
                                        Clear
                                    </button>
                                </div>
                                {selection.validFiles.length > 0 && (
                                    <ul className="space-y-1 max-h-28 overflow-y-auto pt-1 border-t border-primary/10">
                                        {selection.validFiles.slice(0, 5).map((f, i) => (
                                            <li key={`${f.name}-${i}`} className="text-xs text-secondary truncate flex items-center justify-between gap-2">
                                                <span className="flex items-center gap-2 truncate">
                                                    <AppIcon name="File" size={12} className="shrink-0 text-muted" />
                                                    <span className="truncate">{f.webkitRelativePath || f.relativePath || f.name}</span>
                                                </span>
                                                <span className="shrink-0 font-mono text-[11px] text-muted">{formatStorageSize(f.size)}</span>
                                            </li>
                                        ))}
                                        {selection.validFiles.length > 5 && (
                                            <li className="text-xs text-muted italic">
                                                …and {selection.validFiles.length - 5} more files
                                            </li>
                                        )}
                                    </ul>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Footer */}
                    <div className="p-6 border-t border-primary/10 bg-surface/50 flex justify-end gap-3">
                        {isBusy ? (
                            <button
                                type="button"
                                onClick={handleCancelUpload}
                                className="px-5 py-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 text-sm font-medium transition"
                            >
                                Cancel Upload
                            </button>
                        ) : stage === UPLOAD_STAGES.READY ? (
                            <span className="text-xs font-medium text-emerald-400 flex items-center gap-1.5">
                                <AppIcon name="CheckCircle2" size={16} />
                                Upload complete
                            </span>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    onClick={handleRequestClose}
                                    className="px-5 py-2.5 rounded-xl hover:bg-primary/5 text-secondary font-medium transition"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={startUpload}
                                    disabled={!selection.ok || readingFolder}
                                    className="px-6 py-2.5 bg-accent text-white rounded-xl hover:bg-accent-hover transition font-medium shadow-lg shadow-accent/20 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {stage === UPLOAD_STAGES.ERROR ? 'Retry Upload' : 'Start Upload'}
                                </button>
                            </>
                        )}
                    </div>
                </div>
            </div>
        </ModalPortal>
    );
};

export default Uploader;
