import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';
import Dropdown, { DropdownItem, DropdownDivider } from '../../../../components/ui/Dropdown';
import { useAuth } from '../../../../contexts/AuthContext';
import { getAccessToken } from '../../../../utils/auth/tokenStorage';
import {
    createDeepDentalClient,
    resolveDeepDentalConfig,
} from '../../ai/components/deepDentalClient.mjs';
import { buildAnnotatedImageDataUrl } from '../../ai/components/deepDentalSchemas.mjs';
import useStudyMetadata from '../hooks/useStudyMetadata';
import usePersistentAnnotations from '../hooks/usePersistentAnnotations';
import AnnotationCanvas from './AnnotationCanvas';
import RadiographImplant2DOverlay from './RadiographImplant2DOverlay';
import ImplantPlanner from './ImplantPlanner';
import { WorkstationSubmitButton } from './SubmitToDpjpModal';
import { getStudyImplantPlan, saveStudyImplantPlan } from '../utils/studentApprovalsApi';
import { createImplantSyncController } from '../utils/implantSync.mjs';
import {
    canMutateImage2DPlan,
    createUncalibratedImage2DState,
    createImage2DImplantRecord,
    createImage2DNerveLine,
    getSharedImplantCatalog2D,
    createImage2DHistory,
    pushImage2DSnapshot,
    undoImage2DHistory,
    redoImage2DHistory,
    saveImage2DPlanToStorage,
    loadImage2DPlanFromStorage,
    buildImage2DExportSummary,
    drawImage2DPlan,
} from '../utils/radiographImplant2d.mjs';
import AnnotationHistoryPanel from './AnnotationHistoryPanel';
import AnnotationSessionModal from './AnnotationSessionModal';
import ReportExportModal from './ReportExportModal';
import XCoreAiAnalysisPanel from './XCoreAiAnalysisPanel';
import { isDeepDentalAiEnabled } from '../config/featureFlags';
import { exportAnnotationsJson, exportPdfReport, drawAnnotations } from '../utils/reportUtils';
import {
    deleteAnnotationSnapshot,
    loadAnnotationSnapshots,
    normalizeAnnotationForPersistence,
    reviewStudyAnnotations,
    saveAnnotationSnapshot,
} from '../utils/annotationApi';
import { captureAnalysisCaseItem } from '../../../../features/x-core-analysis/captureAnalysisCaseItem';
import {
    deleteLocalAnnotationSession,
    loadLocalAnnotationSessions,
    mergeAnnotationSessions,
    saveLocalAnnotationSession,
} from '../utils/annotationSessions.mjs';
import {
    build2DMeasurementRecord,
    isPersistedMeasurementRecord,
    measurement2DFromRecord,
} from '../utils/clinicalPersistenceRecords.mjs';
import { getAnnotationReviewIssues } from '../utils/annotationQuality';
import { buildImagingUrl, buildStudyAssetParams } from '../utils/imagingUrl';
import {
    analyzeXCore2DSource,
    buildXCore2DAnalysisContext,
    getXCore2DAnalysisErrorMessage,
} from '../services/xCore2dAiAnalysis.mjs';
import ShortcutHelpButton from './ShortcutHelpButton';
import SeriesSidebar from './SeriesSidebar';
import { buildCanonical2DReportRenders } from '../../../../features/x-core-analysis/canonicalReportRender.mjs';
import {
    CLINICAL_2D_PRESETS,
    CLINICAL_2D_PRESET_LIST,
    applyUnsharpMask,
    enhanceRadiographPixels,
    isIdentityEnhancement,
    resolveEnhancementConfig,
} from '../utils/radiographEnhancement.mjs';
import {
    DEFAULT_IMAGE_ORIENTATION,
    buildCounterOrientationSvgTransform,
    applyOrientationToCanvas,
    buildOrientationCssTransform,
    computeLoupeSourceRect,
    displayToImageNormalized,
    isIdentityOrientation,
    rotateOrientationCCW,
    rotateOrientationCW,
    toggleOrientationFlipH,
    toggleOrientationFlipV,
} from '../utils/imageOrientation.mjs';
import {
    CALIBRATION_REFERENCE_PRESETS,
    computeCalibratedPixelSpacing,
    extractSeriesManualCalibration,
} from '../utils/calibrationPresets.mjs';
import { capturePixelToWorldXyz } from '../utils/captureFrustumMath.mjs';
import { fetchAuthenticatedCaptureBlobUrl } from '../utils/capturesApi';
import {
    clamp,
    computePhysicalScaleBar,
    computeWindowLevelDelta,
    computeZoomTowardCursor,
    IMAGE_VIEWER_SHORTCUTS,
    isEditableEventTarget,
    resolve2DCalibration,
    VIEWER_WL_LIMITS,
    VIEWER_ZOOM_LIMITS,
} from '../utils/viewerControls.mjs';
import {
    computePerioBoneLoss,
    computeThreePointAngle,
    createScopedHistory,
    resolveNonOverlappingLabelRects,
} from '../utils/annotationGeometry.mjs';

const MEASUREMENT_COLOR = '#1D9E75';
const SCALE_BAR_OPTIONS_MM = [1, 2, 5, 10, 20, 25, 50, 100];
const MEASUREMENT_HIT_RADIUS_SCREEN_PX = 14;
const MEASUREMENT_DRAG_THRESHOLD_SCREEN_PX = 5;

const distanceBetweenPoints = (a, b) => Math.hypot((b?.x || 0) - (a?.x || 0), (b?.y || 0) - (a?.y || 0));

const distancePointToSegment = (point, start, end) => {
    const dx = (end?.x || 0) - (start?.x || 0);
    const dy = (end?.y || 0) - (start?.y || 0);
    const lenSq = (dx * dx) + (dy * dy);
    if (!lenSq) return distanceBetweenPoints(point, start);
    const t = clamp((((point?.x || 0) - (start?.x || 0)) * dx + (((point?.y || 0) - (start?.y || 0)) * dy)) / lenSq, 0, 1);
    return distanceBetweenPoints(point, {
        x: (start?.x || 0) + (dx * t),
        y: (start?.y || 0) + (dy * t),
    });
};

const buildDentistName = (user) => [user?.profile?.title, user?.name].filter(Boolean).join(' ').trim();

const drawMeasurementOverlay = (ctx, measurements, pixelSpacing) => {
    ctx.save();
    measurements.forEach((measurement) => {
        if ((measurement.kind === 'angle' || measurement.kind === 'perio') && Array.isArray(measurement.points) && measurement.points.length === 3) {
            const [p0, p1, p2] = measurement.points;
            if (measurement.kind === 'angle') {
                const angle = computeThreePointAngle(p0, p1, p2);
                const strokeColor = measurement.color || '#38bdf8';
                ctx.strokeStyle = strokeColor;
                ctx.fillStyle = strokeColor;
                ctx.lineWidth = 1.4;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(p0.x, p0.y);
                ctx.lineTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();

                if (angle.valid) {
                    const arcR = Math.max(14, Math.min(34, Math.min(angle.arm1Length, angle.arm2Length) * 0.32));
                    ctx.beginPath();
                    ctx.arc(p1.x, p1.y, arcR, angle.startAngle, angle.endAngle, !angle.sweepClockwise);
                    ctx.stroke();
                }

                [p0, p1, p2].forEach((pt) => {
                    ctx.beginPath();
                    ctx.arc(pt.x, pt.y, 2.8, 0, Math.PI * 2);
                    ctx.fill();
                });

                const label = angle.label;
                const pillWidth = Math.max(54, label.length * 7.2 + 14);
                const lx = p1.x + ((angle.bisector?.x || 0) * 32);
                const ly = p1.y + ((angle.bisector?.y || -1) * 32);
                ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
                ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.roundRect(lx - (pillWidth / 2), ly - 10, pillWidth, 20, 10);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = '#ffffff';
                ctx.font = '600 11px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(label, lx, ly + 0.5);
                return;
            }

            const perio = computePerioBoneLoss(p0, p1, p2, pixelSpacing);
            // Full root axis (CEJ -> Apex)
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.9)';
            ctx.lineWidth = 1.25;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.stroke();
            ctx.setLineDash([]);

            // Bone loss segment (CEJ -> projected crest)
            if (perio.projectedCrest) {
                ctx.strokeStyle = perio.color;
                ctx.lineWidth = 2.2;
                ctx.beginPath();
                ctx.moveTo(p0.x, p0.y);
                ctx.lineTo(perio.projectedCrest.x, perio.projectedCrest.y);
                ctx.stroke();

                ctx.strokeStyle = perio.color;
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(perio.projectedCrest.x, perio.projectedCrest.y);
                ctx.stroke();
            }

            [p0, p1, p2].forEach((pt, idx) => {
                ctx.fillStyle = idx === 1 ? perio.color : '#f8fafc';
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 2.8, 0, Math.PI * 2);
                ctx.fill();
            });

            const label = perio.label;
            const pillWidth = Math.max(82, label.length * 6.8 + 16);
            const midX = (p0.x + p1.x) / 2;
            const midY = (p0.y + p1.y) / 2;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
            ctx.strokeStyle = perio.color;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.roundRect(midX - (pillWidth / 2), midY - 24, pillWidth, 20, 10);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.font = '600 11px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, midX, midY - 13.5);
            return;
        }

        if (!measurement.start || !measurement.end) return;
        ctx.strokeStyle = MEASUREMENT_COLOR;
        ctx.fillStyle = MEASUREMENT_COLOR;
        ctx.lineWidth = 1.25;
        ctx.lineCap = 'round';

        ctx.beginPath();
        ctx.moveTo(measurement.start.x, measurement.start.y);
        ctx.lineTo(measurement.end.x, measurement.end.y);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(measurement.start.x, measurement.start.y, 2.5, 0, Math.PI * 2);
        ctx.arc(measurement.end.x, measurement.end.y, 2.5, 0, Math.PI * 2);
        ctx.fill();

        const dx = measurement.end.x - measurement.start.x;
        const dy = measurement.end.y - measurement.start.y;
        const distancePx = Math.sqrt((dx * dx) + (dy * dy));
        const distanceMm = pixelSpacing ? distancePx * pixelSpacing : null;
        const label = distanceMm != null ? `${distanceMm.toFixed(2)} mm` : `${distancePx.toFixed(1)} px`;
        const midX = (measurement.start.x + measurement.end.x) / 2;
        const midY = (measurement.start.y + measurement.end.y) / 2;
        const pillWidth = Math.max(60, label.length * 7 + 14);

        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.strokeStyle = 'rgba(29, 158, 117, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(midX - (pillWidth / 2), midY - 24, pillWidth, 20, 10);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = '600 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, midX, midY - 13);
    });
    ctx.restore();
};

const getScaleBar = (imageWidth, imageHeight, zoom, pixelSpacing) => {
    if (!imageWidth || !imageHeight || !pixelSpacing || pixelSpacing <= 0 || !zoom) return null;
    const maxImagePx = Math.min(imageWidth * 0.28, 180 / Math.max(zoom, 0.1));
    const selectedMm = SCALE_BAR_OPTIONS_MM.find((mm) => (mm / pixelSpacing) >= 48 && (mm / pixelSpacing) <= maxImagePx)
        || SCALE_BAR_OPTIONS_MM.find((mm) => (mm / pixelSpacing) >= 24)
        || SCALE_BAR_OPTIONS_MM[0];
    const lengthPx = selectedMm / pixelSpacing;
    return {
        label: `${selectedMm} mm`,
        lengthPx,
        x: 18,
        y: Math.max(30, imageHeight - 28),
    };
};

const drawScaleBar = (ctx, scaleBar) => {
    if (!scaleBar) return;
    const { x, y, lengthPx, label } = scaleBar;
    ctx.save();
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + lengthPx, y);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + lengthPx, y);
    ctx.stroke();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
    ctx.fillRect(x - 4, y - 26, Math.max(54, label.length * 8), 18);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 12px monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 3, y - 17);
    ctx.restore();
};

const resolveStateUpdate = (updater, current) => (
    typeof updater === 'function' ? updater(current) : updater
);

const listHasSameItems = (a = [], b = []) => (
    Array.isArray(a)
    && Array.isArray(b)
    && a.length === b.length
    && a.every((item, index) => item === b[index])
);

const ImageViewer2D = ({
    study,
    seriesInfo,
    onBack,
    onSwitchSeries,
    activeToothContext = null,
    isFullscreen: passedIsFullscreen,
    toggleFullscreen: passedToggleFullscreen,
    comparisonPaneId = null,
    analysisCaseContext = null,
    onCaptureForCase = null,
    derivedCapture = null,
    onReopenCaptureSource = null,
    onOpenCapture = null,
    onOpenAnalysisCase = null,
    onSubmitToDpjp = null,
    dpjpSubmission = null,
}) => {
    const { user } = useAuth();
    const containerRef = useRef(null);
    const wrapperRef = useRef(null);
    const imgRef = useRef(null);
    const enhancedCanvasRef = useRef(null);
    const enhancePopoverRef = useRef(null);
    const loupeCanvasRef = useRef(null);

    const [showSeriesPanel, setShowSeriesPanel] = useState(false);
    const [enhancePopoverOpen, setEnhancePopoverOpen] = useState(false);
    const [enhancementPreset, setEnhancementPreset] = useState('normal');
    const [claheStrength, setClaheStrength] = useState(0);
    const [sharpenAmount, setSharpenAmount] = useState(0);
    const [enhancementProcessing, setEnhancementProcessing] = useState(false);
    const [enhancedCanvasReady, setEnhancedCanvasReady] = useState(false);
    const [orientation, setOrientation] = useState(DEFAULT_IMAGE_ORIENTATION);
    const [loupeActive, setLoupeActive] = useState(false);
    const [loupeMagnification, setLoupeMagnification] = useState(3);
    const [loupeLocalInvert, setLoupeLocalInvert] = useState(false);
    const [loupeLocalSharpen, setLoupeLocalSharpen] = useState(false);
    const [loupePointer, setLoupePointer] = useState(null);
    const [captureBlobUrl, setCaptureBlobUrl] = useState('');
    const [cursorWorldXyz, setCursorWorldXyz] = useState(null);

    const [zoom, setZoom] = useState(1);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [spacePanning, setSpacePanning] = useState(false);
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
    const [windowCenter, setWindowCenter] = useState(VIEWER_WL_LIMITS.defaultCenter2D);
    const [windowWidth, setWindowWidth] = useState(VIEWER_WL_LIMITS.defaultWidth2D);
    const [windowLevelDrag, setWindowLevelDrag] = useState(null);
    const [wlHudVisible, setWlHudVisible] = useState(false);
    const wlHudTimerRef = useRef(null);
    const spacePanningRef = useRef(false);
    const [seriesInstances, setSeriesInstances] = useState([]);
    const [activeInstanceIndex, setActiveInstanceIndex] = useState(0);
    const [inverted, setInverted] = useState(false);
    const [localIsFullscreen, setLocalIsFullscreen] = useState(false);
    const isFullscreen = passedIsFullscreen !== undefined ? passedIsFullscreen : localIsFullscreen;
    const [imageLoaded, setImageLoaded] = useState(false);
    const [imageError, setImageError] = useState(false);
    const [retryCount, setRetryCount] = useState(0);
    const [measureMode, setMeasureMode] = useState(false);
    const [measureTool, setMeasureTool] = useState('distance');
    const [pendingPoints, setPendingPoints] = useState([]);
    const [annotateMode, setAnnotateMode] = useState(false);
    const [annotationTool, setAnnotationTool] = useState('arrow');
    const [annotations, setAnnotations] = useState([]);
    const [annotationsUndoCount, setAnnotationsUndoCount] = useState(0);
    const [annotationsRedoCount, setAnnotationsRedoCount] = useState(0);
    const [pixelSpacing, setPixelSpacing] = useState(null);
    const [calibrationFactor, setCalibrationFactor] = useState(null);
    const [calibrationRefLabel, setCalibrationRefLabel] = useState(null);
    const [calibrationPresetId, setCalibrationPresetId] = useState('implant_10mm');
    const [calibrationSaving, setCalibrationSaving] = useState(false);
    const [calibrationError, setCalibrationError] = useState('');
    const [calibrationMode, setCalibrationMode] = useState(false);
    const [calibrationDraft, setCalibrationDraft] = useState(null);
    const [calibrationDialog, setCalibrationDialog] = useState(null);
    const [calibrationLengthInput, setCalibrationLengthInput] = useState('10');
    const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
    const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
    const [imageBounds, setImageBounds] = useState(null);
    const [measurements, setMeasurements] = useState([]);
    const [measurementsUndoCount, setMeasurementsUndoCount] = useState(0);
    const [measurementsRedoCount, setMeasurementsRedoCount] = useState(0);
    const [pendingPoint, setPendingPoint] = useState(null);
    const [selectedMeasurementId, setSelectedMeasurementId] = useState(null);
    const [measurementDragState, setMeasurementDragState] = useState(null);
    const [previewPoint, setPreviewPoint] = useState(null);
    const [reportModalOpen, setReportModalOpen] = useState(false);
    const [exportingReport, setExportingReport] = useState(false);
    const [caseCaptureState, setCaseCaptureState] = useState('idle');
    const [caseCaptureError, setCaseCaptureError] = useState('');
    const [historyOpen, setHistoryOpen] = useState(false);
    const [snapshots, setSnapshots] = useState([]);
    const [snapshotsLoading, setSnapshotsLoading] = useState(false);
    const [snapshotOverlay, setSnapshotOverlay] = useState(null);
    const [sessionModalMode, setSessionModalMode] = useState(null);
    const [sessionSaving, setSessionSaving] = useState(false);
    const [sessionError, setSessionError] = useState('');
    const [reviewError, setReviewError] = useState('');
    const [aiAnalysis, setAiAnalysis] = useState(null);
    const [aiAnalysisError, setAiAnalysisError] = useState('');
    const [aiPanelOpen, setAiPanelOpen] = useState(false);
    const [aiOverlayVisible, setAiOverlayVisible] = useState(false);
    const [isAiAnalyzing, setIsAiAnalyzing] = useState(false);
    const aiAnalysisAbortRef = useRef(null);
    const annotationsRef = useRef([]);
    const annotationsScopedHistoryRef = useRef(createScopedHistory(50));
    const measurementsRef = useRef([]);
    const measurementsScopedHistoryRef = useRef(createScopedHistory(50));
    // Guard against concurrent capture calls (race condition fix)
    const captureInProgressRef = useRef(false);
    const reviewMode = useMemo(() => new URLSearchParams(window.location.search).get('mode') === 'review', []);

    const studyKey = study?.folderName || study?.id || '';
    const seriesUid = seriesInfo?.series_uid
        || study?.selectedSeriesUid
        || study?.series_uid
        || study?.seriesUid
        || study?.selectedSeries?.series_uid
        || study?.series?.[0]?.series_uid
        || study?.seriesList?.[0]?.series_uid
        || '';
    const { metadata } = useStudyMetadata(study, { enabled: !!studyKey && !!seriesUid });
    const showBack = typeof onBack === 'function';
    const allowSeriesSwitch = !study?.readOnly && typeof onSwitchSeries === 'function';

    const explicitSopInstanceUid = analysisCaseContext?.sopInstanceUid || analysisCaseContext?.sop_instance_uid || null;
    const activeInstance = seriesInstances[activeInstanceIndex] || null;
    const sopInstanceUid = explicitSopInstanceUid || activeInstance?.sop_instance_uid || null;
    const imageEndpoint = (() => {
        const params = new URLSearchParams();
        if (sopInstanceUid) params.set('sop_instance_uid', sopInstanceUid);
        if (activeInstance?.frame_index != null && !explicitSopInstanceUid) {
            params.set('frame', String(activeInstance.frame_index));
        }
        const qs = params.toString();
        return qs ? `/image/${studyKey}/${seriesUid}?${qs}` : `/image/${studyKey}/${seriesUid}`;
    })();
    const imageUrl = buildImagingUrl(
        imageEndpoint,
        buildStudyAssetParams(study, { retry: retryCount })
    );
    const deepDentalAiEnabled = isDeepDentalAiEnabled();
    const aiClient = useMemo(() => {
        if (!deepDentalAiEnabled) return null;
        return createDeepDentalClient({
            config: resolveDeepDentalConfig({
                VITE_DEEPDENTAL_PROXY_BASE_URL: import.meta.env.VITE_DEEPDENTAL_PROXY_BASE_URL,
            }),
            getAccessToken,
            retries: 0,
        });
    }, [deepDentalAiEnabled]);
    const canUseBackendSessions = useMemo(() => /^\d+$/.test(String(study?.id || '')), [study?.id]);
    const sessionScope = useMemo(() => ({
        study,
        studyKey,
        seriesUid,
        viewerType: '2d',
    }), [seriesUid, study, studyKey]);
    const seriesTitle = seriesInfo?.series_description || seriesInfo?.title || 'Panoramic Image';
    const modality = seriesInfo?.modality || 'OPG';
    const dentistName = useMemo(() => buildDentistName(user), [user]);
    const patientName = metadata?.PatientName || study?.patientName || study?.originalName || 'Patient';
    const clinicName = user?.profile?.clinic_name || metadata?.InstitutionName || 'Dental Clinic';
    const derivedCaptureSpacing = Number(derivedCapture?.pixel_spacing_mm);
    const effectiveCalibrationFactor = calibrationFactor
        || (Number.isFinite(derivedCaptureSpacing) && derivedCaptureSpacing > 0 ? derivedCaptureSpacing : null);
    const calibrationInfo = useMemo(() => resolve2DCalibration({
        calibrationFactor: effectiveCalibrationFactor,
        pixelSpacing,
        seriesUid,
    }), [effectiveCalibrationFactor, pixelSpacing, seriesUid]);
    const effectivePixelSpacing = calibrationInfo.mmPerPixel;
    const calibrationMethod = calibrationInfo.method;
    const calibrationNeedsReview = !calibrationInfo.isCalibrated;
    const is2DPlanReadOnly = !canMutateImage2DPlan({ readOnly: Boolean(study?.readOnly) });
    const image2dId = `${study?.id || study?.study_id || 'study'}_${seriesUid || 'series'}_${sopInstanceUid || 'img'}`;
    const calibration2d = useMemo(() => {
        if (calibrationInfo.isCalibrated && Number.isFinite(effectivePixelSpacing) && effectivePixelSpacing > 0) {
            return {
                calibrationId: calibrationRefLabel || 'manual_2d',
                imageId: image2dId,
                coordinateSpace: 'image-2d',
                isCalibrated: true,
                mmPerPx: effectivePixelSpacing,
                pxPerMm: Number((1 / effectivePixelSpacing).toFixed(6)),
                statusLabel: 'Calibrated',
            };
        }
        return createUncalibratedImage2DState(image2dId);
    }, [calibrationInfo.isCalibrated, calibrationRefLabel, effectivePixelSpacing, image2dId]);

    const [implant2dBarOpen, setImplant2dBarOpen] = useState(false);
    const [clinicalTagsOpen, setClinicalTagsOpen] = useState(false);
    const [implant2dPlaceMode, setImplant2dPlaceMode] = useState(false);
    const [nerve2dTraceMode, setNerve2dTraceMode] = useState(false);
    const [implant2dBrand, setImplant2dBrand] = useState('Straumann');
    const [implant2dGeometryType, setImplant2dGeometryType] = useState('tapered');
    const [implant2dAttachment, setImplant2dAttachment] = useState('none');
    const [implant2dSafetyVisible, setImplant2dSafetyVisible] = useState(false);
    const [implant2dDiameter, setImplant2dDiameter] = useState(4.1);
    const [implant2dLength, setImplant2dLength] = useState(10.0);
    const implant2dCatalog = useMemo(() => getSharedImplantCatalog2D(implant2dGeometryType), [implant2dGeometryType]);
    const [implants2d, setImplants2d] = useState([]);
    const [nerveLines2d, setNerveLines2d] = useState([]);
    const [selectedImplant2dId, setSelectedImplant2dId] = useState(null);
    const [history2d, setHistory2d] = useState(() => createImage2DHistory(image2dId));
    const plan2dSeriesUid = useMemo(() => (seriesUid?.trim() || 'default'), [seriesUid]);
    const plan2dSyncKey = `${canUseBackendSessions ? study.id : 'local'}:${plan2dSeriesUid}:${image2dId}`;
    const plan2dHydratedKeyRef = useRef('');
    const plan2dSkipNextSyncRef = useRef(false);
    const plan2dSyncRef = useRef(null);
    if (!plan2dSyncRef.current) {
        plan2dSyncRef.current = createImplantSyncController({
            delay: 250,
            saveFn: (job) => saveStudyImplantPlan(Number(study.id), {
                seriesUid: job.seriesUid,
                implants: job.implants,
                nerveCanals: job.nerveCanals,
                expectedVersion: job.expectedVersion,
            }),
            readFn: () => getStudyImplantPlan(Number(study.id), plan2dSeriesUid),
        });
    }

    useEffect(() => {
        let cancelled = false;
        plan2dHydratedKeyRef.current = '';
        plan2dSkipNextSyncRef.current = true;
        setSelectedImplant2dId(null);
        setHistory2d(createImage2DHistory(image2dId));

        const hydrate = async () => {
            if (canUseBackendSessions) {
                try {
                    const remote = await getStudyImplantPlan(Number(study.id), plan2dSeriesUid);
                    if (cancelled) return;
                    const locked = Boolean(is2DPlanReadOnly || remote?.readOnly);
                    if (remote?.exists) {
                        const remoteImplants = Array.isArray(remote.implants) ? remote.implants : [];
                        const remoteNerves = Array.isArray(remote.nerveCanals) ? remote.nerveCanals : [];
                        plan2dSyncRef.current.reset({
                            key: plan2dSyncKey,
                            initialVersion: Number(remote.version || 0),
                            initialState: locked ? 'readonly' : 'saved',
                            locked,
                        });
                        plan2dSkipNextSyncRef.current = true;
                        plan2dHydratedKeyRef.current = plan2dSyncKey;
                        setImplants2d(remoteImplants);
                        setNerveLines2d(remoteNerves);
                        if (!locked) {
                            saveImage2DPlanToStorage(image2dId, { implants2d: remoteImplants, nerveLines2d: remoteNerves });
                        }
                        return;
                    }
                    if (locked) {
                        plan2dSyncRef.current.reset({ key: plan2dSyncKey, initialVersion: 0, initialState: 'readonly', locked: true });
                        plan2dSkipNextSyncRef.current = true;
                        plan2dHydratedKeyRef.current = plan2dSyncKey;
                        setImplants2d([]);
                        setNerveLines2d([]);
                        return;
                    }
                    const loadedLocal = loadImage2DPlanFromStorage(image2dId);
                    const localImplants = loadedLocal.implants2d || [];
                    const localNerves = loadedLocal.nerveLines2d || [];
                    plan2dSyncRef.current.reset({ key: plan2dSyncKey, initialVersion: 0, initialState: 'idle', locked: false });
                    plan2dHydratedKeyRef.current = plan2dSyncKey;
                    plan2dSkipNextSyncRef.current = localImplants.length === 0 && localNerves.length === 0;
                    setImplants2d(localImplants);
                    setNerveLines2d(localNerves);
                    return;
                } catch {
                    if (cancelled) return;
                    if (is2DPlanReadOnly) {
                        plan2dSyncRef.current.reset({ key: plan2dSyncKey, initialVersion: 0, initialState: 'denied', locked: true });
                        plan2dSkipNextSyncRef.current = true;
                        plan2dHydratedKeyRef.current = plan2dSyncKey;
                        setImplants2d([]);
                        setNerveLines2d([]);
                        return;
                    }
                }
            }

            if (cancelled) return;
            const loaded = is2DPlanReadOnly ? { implants2d: [], nerveLines2d: [] } : loadImage2DPlanFromStorage(image2dId);
            plan2dSyncRef.current.reset({ key: plan2dSyncKey, initialVersion: 0, initialState: is2DPlanReadOnly ? 'readonly' : 'idle', locked: is2DPlanReadOnly });
            plan2dSkipNextSyncRef.current = true;
            plan2dHydratedKeyRef.current = plan2dSyncKey;
            setImplants2d(loaded.implants2d || []);
            setNerveLines2d(loaded.nerveLines2d || []);
        };

        hydrate();
        return () => {
            cancelled = true;
            plan2dSyncRef.current?.flushNext?.(true);
        };
    }, [canUseBackendSessions, image2dId, is2DPlanReadOnly, plan2dSeriesUid, plan2dSyncKey, study?.id]);

    useEffect(() => {
        if (is2DPlanReadOnly) return;
        if (plan2dHydratedKeyRef.current !== plan2dSyncKey) return;
        saveImage2DPlanToStorage(image2dId, { implants2d, nerveLines2d });
        if (plan2dSkipNextSyncRef.current) {
            plan2dSkipNextSyncRef.current = false;
            return;
        }
        if (canUseBackendSessions) {
            plan2dSyncRef.current?.enqueueSave({
                key: plan2dSyncKey,
                seriesUid: plan2dSeriesUid,
                implants: implants2d,
                nerveCanals: nerveLines2d,
            });
        }
    }, [canUseBackendSessions, image2dId, implants2d, is2DPlanReadOnly, nerveLines2d, plan2dSeriesUid, plan2dSyncKey]);

    const commit2DPlanChange = useCallback((nextImplants, nextNerves) => {
        if (is2DPlanReadOnly) return;
        setHistory2d((h) => pushImage2DSnapshot(h, { implants2d, nerveLines2d }));
        setImplants2d(nextImplants);
        setNerveLines2d(nextNerves);
    }, [implants2d, is2DPlanReadOnly, nerveLines2d]);

    const handleUndo2DPlan = useCallback(() => {
        if (is2DPlanReadOnly) return;
        setHistory2d((h) => {
            const res = undoImage2DHistory(h, { implants2d, nerveLines2d });
            if (res.changed) {
                setImplants2d(res.state.implants2d);
                setNerveLines2d(res.state.nerveLines2d);
            }
            return res.history;
        });
    }, [implants2d, is2DPlanReadOnly, nerveLines2d]);

    const handleRedo2DPlan = useCallback(() => {
        if (is2DPlanReadOnly) return;
        setHistory2d((h) => {
            const res = redoImage2DHistory(h, { implants2d, nerveLines2d });
            if (res.changed) {
                setImplants2d(res.state.implants2d);
                setNerveLines2d(res.state.nerveLines2d);
            }
            return res.history;
        });
    }, [implants2d, is2DPlanReadOnly, nerveLines2d]);

    const handleImplant2DDragStart = useCallback(() => {
        if (is2DPlanReadOnly) return;
        setHistory2d((h) => pushImage2DSnapshot(h, { implants2d, nerveLines2d }));
    }, [implants2d, is2DPlanReadOnly, nerveLines2d]);

    const handleUpdateImplant2D = useCallback((id, updated) => {
        if (is2DPlanReadOnly) return;
        setImplants2d((prev) => prev.map((item) => (item.id === id ? updated : item)));
    }, [is2DPlanReadOnly]);

    const handleExport2DOverlay = useCallback(() => {
        const summary = buildImage2DExportSummary({
            imageId: image2dId,
            calibration: calibration2d,
            implants2d,
            nerveLines2d,
        });
        const blob = new Blob([JSON.stringify({ summary, calibration: calibration2d, implants2d, nerveLines2d }, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `xcore_2d_implant_plan_${image2dId}.json`;
        a.click();
        URL.revokeObjectURL(url);
    }, [calibration2d, image2dId, implants2d, nerveLines2d]);
    const scaleBar = useMemo(
        () => (calibrationInfo.isCalibrated ? getScaleBar(imageSize.width, imageSize.height, zoom, effectivePixelSpacing) : null),
        [calibrationInfo.isCalibrated, effectivePixelSpacing, imageSize.height, imageSize.width, zoom]
    );
    const screenScaleBar = useMemo(() => computePhysicalScaleBar({
        mmPerScreenPx: effectivePixelSpacing ? effectivePixelSpacing / Math.max(zoom, VIEWER_ZOOM_LIMITS.min) : null,
        isCalibrated: calibrationInfo.isCalibrated,
    }), [calibrationInfo.isCalibrated, effectivePixelSpacing, zoom]);
    const aiAnnotatedImageUrl = useMemo(
        () => (aiAnalysis ? buildAnnotatedImageDataUrl(aiAnalysis) : ''),
        [aiAnalysis]
    );
    const displayedImageUrl = aiOverlayVisible && aiAnnotatedImageUrl
        ? aiAnnotatedImageUrl
        : (derivedCapture ? captureBlobUrl : imageUrl);

    useEffect(() => {
        if (!derivedCapture?.image_url) {
            setCaptureBlobUrl('');
            return undefined;
        }
        let cancelled = false;
        let activeObjectUrl = '';
        const controller = new AbortController();
        setImageLoaded(false);
        setImageError(false);

        fetchAuthenticatedCaptureBlobUrl(derivedCapture.image_url, controller.signal)
            .then((blobUrl) => {
                if (cancelled) {
                    URL.revokeObjectURL(blobUrl);
                    return;
                }
                activeObjectUrl = blobUrl;
                setCaptureBlobUrl(blobUrl);
            })
            .catch((err) => {
                if (!cancelled && err?.name !== 'AbortError') {
                    console.warn('[ImageViewer2D] Failed to load derived capture image:', err);
                    setImageError(true);
                }
            });

        return () => {
            cancelled = true;
            controller.abort();
            if (activeObjectUrl) {
                URL.revokeObjectURL(activeObjectUrl);
            }
        };
    }, [derivedCapture?.id, derivedCapture?.image_url, retryCount]);

    // Auto-lock calibrated pixel spacing from derived capture provenance
    useEffect(() => {
        const capSpacing = Number(derivedCapture?.pixel_spacing_mm);
        if (Number.isFinite(capSpacing) && capSpacing > 0) {
            setCalibrationFactor(capSpacing);
            const modeLabel = derivedCapture.capture_mode === 'mpr_native'
                ? 'MPR Native'
                : derivedCapture.capture_mode === 'xray_slab'
                    ? 'X-Ray Slab'
                    : '3D Ortho';
            setCalibrationRefLabel(modeLabel);
        }
    }, [derivedCapture?.capture_mode, derivedCapture?.id, derivedCapture?.pixel_spacing_mm]);

    const reportInitialValues = useMemo(() => ({
        dentistName,
        patientName,
        clinicalNotes: '',
        includeScreenshot: true,
        includeMetadataSummary: true,
    }), [dentistName, patientName]);
    const annotationPersistenceScope = useMemo(() => ({
        sourceWidth: imageSize.width,
        sourceHeight: imageSize.height,
        source_instance_key: derivedCapture?.id
            ? `capture:${derivedCapture.id}`
            : (analysisCaseContext?.sourceInstanceKey || analysisCaseContext?.source_instance_key || activeInstance?.source_instance_key || null),
        sop_instance_uid: sopInstanceUid || null,
        instance_number: analysisCaseContext?.instanceNumber ?? analysisCaseContext?.instance_number ?? activeInstance?.instance_number ?? null,
        frame_index: analysisCaseContext?.frameIndex ?? analysisCaseContext?.frame_index ?? activeInstance?.frame_index ?? null,
        image_index: analysisCaseContext?.imageIndex ?? analysisCaseContext?.image_index ?? activeInstance?.image_index ?? null,
    }), [activeInstance, analysisCaseContext, imageSize.height, imageSize.width, sopInstanceUid]);

    useEffect(() => {
        annotationsRef.current = annotations;
    }, [annotations]);

    useEffect(() => {
        measurementsRef.current = measurements;
    }, [measurements]);

    const cancelAiAnalysis = useCallback(() => {
        aiAnalysisAbortRef.current?.abort();
        aiAnalysisAbortRef.current = null;
        setIsAiAnalyzing(false);
    }, []);

    const handleAiAnalyze = useCallback(async () => {
        if (!deepDentalAiEnabled || !aiClient || !imageLoaded || isAiAnalyzing) return;

        setShowSeriesPanel(false);
        setAiPanelOpen(true);
        setAiAnalysisError('');
        setAiOverlayVisible(false);

        if (!aiClient.config.isConfigured) {
            setAiAnalysisError(aiClient.config.configurationError || 'DeepDental proxy belum dikonfigurasi.');
            return;
        }

        aiAnalysisAbortRef.current?.abort();
        const controller = new AbortController();
        aiAnalysisAbortRef.current = controller;
        setIsAiAnalyzing(true);

        try {
            const result = await analyzeXCore2DSource({
                client: aiClient,
                imageUrl,
                context: buildXCore2DAnalysisContext({ modality, seriesTitle }),
                signal: controller.signal,
            });
            if (aiAnalysisAbortRef.current !== controller || controller.signal.aborted) return;
            setAiAnalysis(result);
            setAiAnalysisError('');
        } catch (error) {
            if (controller.signal.aborted) return;
            console.warn('[ImageViewer2D] AI analysis failed:', error?.code || error?.message || error);
            setAiAnalysisError(getXCore2DAnalysisErrorMessage(error));
        } finally {
            if (aiAnalysisAbortRef.current === controller) {
                aiAnalysisAbortRef.current = null;
                setIsAiAnalyzing(false);
            }
        }
    }, [aiClient, deepDentalAiEnabled, imageLoaded, imageUrl, isAiAnalyzing, modality, seriesTitle]);

    const handleCloseAiPanel = useCallback(() => {
        if (isAiAnalyzing) cancelAiAnalysis();
        setAiPanelOpen(false);
    }, [cancelAiAnalysis, isAiAnalyzing]);

    const instanceScopeKey = useMemo(() => (
        `${studyKey}::${seriesUid}::2d::${annotationPersistenceScope.source_instance_key || sopInstanceUid || activeInstanceIndex}`
    ), [activeInstanceIndex, annotationPersistenceScope.source_instance_key, seriesUid, sopInstanceUid, studyKey]);
    const instanceScopeKeyRef = useRef(instanceScopeKey);
    instanceScopeKeyRef.current = instanceScopeKey;

    const syncHistoryCounts = useCallback((scopeKey = instanceScopeKeyRef.current) => {
        const ann = annotationsScopedHistoryRef.current.getCounts(scopeKey);
        const meas = measurementsScopedHistoryRef.current.getCounts(scopeKey);
        setAnnotationsUndoCount(ann.undoCount);
        setAnnotationsRedoCount(ann.redoCount);
        setMeasurementsUndoCount(meas.undoCount);
        setMeasurementsRedoCount(meas.redoCount);
    }, []);

    useEffect(() => {
        syncHistoryCounts(instanceScopeKey);
    }, [instanceScopeKey, syncHistoryCounts]);

    const replaceAnnotationsState = useCallback((updater, { clearHistory = false } = {}) => {
        const next = resolveStateUpdate(updater, annotationsRef.current);
        annotationsRef.current = Array.isArray(next) ? next : [];
        if (clearHistory) {
            annotationsScopedHistoryRef.current.clearScope(instanceScopeKeyRef.current);
        }
        setAnnotations(annotationsRef.current);
        syncHistoryCounts();
    }, [syncHistoryCounts]);

    const replaceMeasurementsState = useCallback((updater, { clearHistory = false } = {}) => {
        const next = resolveStateUpdate(updater, measurementsRef.current);
        measurementsRef.current = Array.isArray(next) ? next : [];
        if (clearHistory) {
            measurementsScopedHistoryRef.current.clearScope(instanceScopeKeyRef.current);
        }
        setMeasurements(measurementsRef.current);
        syncHistoryCounts();
    }, [syncHistoryCounts]);

    const measurementClinicalRecords = useMemo(() => (
        measurements
            .map((measurement) => build2DMeasurementRecord(measurement, {
                seriesUid,
                viewerType: '2d',
                sourceWidth: imageSize.width,
                sourceHeight: imageSize.height,
                pixelSpacing: effectivePixelSpacing,
                calibrationMethod,
            }))
            .filter(Boolean)
    ), [calibrationMethod, effectivePixelSpacing, imageSize.height, imageSize.width, measurements, seriesUid]);

    const handleHydrateClinicalRecords = useCallback((records) => {
        const nextMeasurements = (records || [])
            .filter(isPersistedMeasurementRecord)
            .map((record) => measurement2DFromRecord(record, {
                sourceWidth: imageSize.width || record?.metadata?.source_width,
                sourceHeight: imageSize.height || record?.metadata?.source_height,
            }))
            .filter(Boolean);
        replaceMeasurementsState(nextMeasurements);
    }, [imageSize.height, imageSize.width, replaceMeasurementsState]);

    const annotationPersistence = usePersistentAnnotations({
        study,
        seriesUid,
        viewerType: '2d',
        annotations,
        setAnnotations,
        clinicalRecords: measurementClinicalRecords,
        onHydrateClinicalRecords: handleHydrateClinicalRecords,
        enabled: imageLoaded && imageSize.width > 0 && imageSize.height > 0,
        scope: annotationPersistenceScope,
    });

    const pushAnnotationsState = useCallback((updater) => {
        const current = annotationsRef.current;
        const next = resolveStateUpdate(updater, current);
        if (!Array.isArray(next) || next === current || listHasSameItems(current, next)) return;

        annotationsScopedHistoryRef.current.push(instanceScopeKeyRef.current, current);
        annotationsRef.current = next;
        setAnnotations(next);
        syncHistoryCounts();
    }, [syncHistoryCounts]);

    const pushMeasurementsState = useCallback((updater) => {
        const current = measurementsRef.current;
        const next = resolveStateUpdate(updater, current);
        if (!Array.isArray(next) || next === current || listHasSameItems(current, next)) return;

        measurementsScopedHistoryRef.current.push(instanceScopeKeyRef.current, current);
        measurementsRef.current = next;
        setMeasurements(next);
        syncHistoryCounts();
    }, [syncHistoryCounts]);

    const pushMeasurementsHistorySnapshot = useCallback((previous) => {
        const current = measurementsRef.current;
        if (!Array.isArray(previous) || previous === current || listHasSameItems(previous, current)) return;

        measurementsScopedHistoryRef.current.push(instanceScopeKeyRef.current, previous);
        syncHistoryCounts();
    }, [syncHistoryCounts]);

    const undoAnnotationsState = useCallback(() => {
        const result = annotationsScopedHistoryRef.current.undo(
            instanceScopeKeyRef.current,
            annotationsRef.current
        );
        if (!result) return;
        annotationsRef.current = result.state;
        setAnnotations(result.state);
        syncHistoryCounts();
    }, [syncHistoryCounts]);

    const redoAnnotationsState = useCallback(() => {
        const result = annotationsScopedHistoryRef.current.redo(
            instanceScopeKeyRef.current,
            annotationsRef.current
        );
        if (!result) return;
        annotationsRef.current = result.state;
        setAnnotations(result.state);
        syncHistoryCounts();
    }, [syncHistoryCounts]);

    const undoMeasurementsState = useCallback(() => {
        const result = measurementsScopedHistoryRef.current.undo(
            instanceScopeKeyRef.current,
            measurementsRef.current
        );
        if (!result) return;
        measurementsRef.current = result.state;
        setMeasurements(result.state);
        syncHistoryCounts();
    }, [syncHistoryCounts]);

    const redoMeasurementsState = useCallback(() => {
        const result = measurementsScopedHistoryRef.current.redo(
            instanceScopeKeyRef.current,
            measurementsRef.current
        );
        if (!result) return;
        measurementsRef.current = result.state;
        setMeasurements(result.state);
        syncHistoryCounts();
    }, [syncHistoryCounts]);

    const handleUndoMeasurement = useCallback(() => {
        if (pendingPoints.length > 0) {
            setPendingPoints((prev) => prev.slice(0, -1));
            setPreviewPoint(null);
            return;
        }
        if (pendingPoint) {
            setPendingPoint(null);
            setPreviewPoint(null);
            setMeasurementDragState(null);
            return;
        }

        setSelectedMeasurementId(null);
        undoMeasurementsState();
    }, [pendingPoint, pendingPoints.length, undoMeasurementsState]);

    const handleRedoMeasurement = useCallback(() => {
        setSelectedMeasurementId(null);
        redoMeasurementsState();
    }, [redoMeasurementsState]);

    const handleUndoAnnotation = useCallback(() => {
        undoAnnotationsState();
    }, [undoAnnotationsState]);

    const handleRedoAnnotation = useCallback(() => {
        redoAnnotationsState();
    }, [redoAnnotationsState]);

    const handleClearMeasurements = useCallback(() => {
        pushMeasurementsState([]);
        setPendingPoint(null);
        setPendingPoints([]);
        setSelectedMeasurementId(null);
        setMeasurementDragState(null);
        setPreviewPoint(null);
    }, [pushMeasurementsState]);

    const imageFilter = useMemo(() => {
        const brightness = windowCenter / 0.5;
        const contrast = 1 / windowWidth;
        return [
            `brightness(${brightness.toFixed(2)})`,
            `contrast(${contrast.toFixed(2)})`,
            inverted ? 'invert(1)' : '',
        ].filter(Boolean).join(' ');
    }, [inverted, windowCenter, windowWidth]);

    const syncImageBounds = useCallback(() => {
        const viewport = containerRef.current;
        const image = imgRef.current;
        if (!viewport || !image) {
            setImageBounds(null);
            return;
        }

        const viewportRect = viewport.getBoundingClientRect();
        const imageRect = image.getBoundingClientRect();
        if (!viewportRect.width || !viewportRect.height || !imageRect.width || !imageRect.height) {
            setImageBounds(null);
            return;
        }

        const nextBounds = {
            x: imageRect.left - viewportRect.left,
            y: imageRect.top - viewportRect.top,
            width: imageRect.width,
            height: imageRect.height,
        };

        setImageBounds((current) => {
            if (
                current
                && Math.abs(current.x - nextBounds.x) < 0.5
                && Math.abs(current.y - nextBounds.y) < 0.5
                && Math.abs(current.width - nextBounds.width) < 0.5
                && Math.abs(current.height - nextBounds.height) < 0.5
            ) {
                return current;
            }
            return nextBounds;
        });
    }, []);

    useEffect(() => {
        aiAnalysisAbortRef.current?.abort();
        aiAnalysisAbortRef.current = null;
        setRetryCount(0);
        setImageLoaded(false);
        setImageError(false);
        setPixelSpacing(null);
        setCalibrationFactor(null);
        setCalibrationRefLabel(null);
        setCalibrationPresetId('implant_10mm');
        setCalibrationError('');
        setCalibrationMode(false);
        setCalibrationDraft(null);
        setCalibrationDialog(null);
        setCalibrationLengthInput('10');
        annotationsScopedHistoryRef.current.clearAll();
        measurementsScopedHistoryRef.current.clearAll();
        replaceMeasurementsState([], { clearHistory: true });
        setPendingPoint(null);
        setPendingPoints([]);
        setSelectedMeasurementId(null);
        setMeasurementDragState(null);
        setPreviewPoint(null);
        setMeasureMode(false);
        setMeasureTool('distance');
        setAnnotateMode(false);
        setAnnotationTool('arrow');
        replaceAnnotationsState([], { clearHistory: true });
        setImageBounds(null);
        setWindowCenter(VIEWER_WL_LIMITS.defaultCenter2D);
        setWindowWidth(VIEWER_WL_LIMITS.defaultWidth2D);
        setWindowLevelDrag(null);
        setWlHudVisible(false);
        setOrientation(DEFAULT_IMAGE_ORIENTATION);
        setLoupePointer(null);
        setSeriesInstances([]);
        setActiveInstanceIndex(0);
        setReportModalOpen(false);
        setHistoryOpen(false);
        setSnapshots([]);
        setSnapshotOverlay(null);
        setAiAnalysis(null);
        setAiAnalysisError('');
        setAiPanelOpen(false);
        setAiOverlayVisible(false);
        setIsAiAnalyzing(false);
    }, [replaceAnnotationsState, replaceMeasurementsState, studyKey, seriesUid]);

    useEffect(() => () => {
        aiAnalysisAbortRef.current?.abort();
        if (wlHudTimerRef.current) {
            clearTimeout(wlHudTimerRef.current);
            wlHudTimerRef.current = null;
        }
    }, []);

    useEffect(() => {
        const expectedCount = Number(seriesInfo?.slice_count ?? seriesInfo?.num_slices ?? 1);
        if (!studyKey || !seriesUid || explicitSopInstanceUid || expectedCount <= 1) {
            setSeriesInstances([]);
            setActiveInstanceIndex(0);
            return undefined;
        }

        let cancelled = false;
        const controller = new AbortController();
        const url = buildImagingUrl(
            `/instances/${studyKey}/${seriesUid}`,
            buildStudyAssetParams(study)
        );
        fetch(url, { signal: controller.signal })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (cancelled || !Array.isArray(data?.instances)) return;
                setSeriesInstances(data.instances);
                setActiveInstanceIndex(0);
            })
            .catch(() => {});

        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [explicitSopInstanceUid, seriesInfo?.num_slices, seriesInfo?.slice_count, seriesUid, study, studyKey]);

    useEffect(() => {
        const img = imgRef.current;
        if (img && img.complete && img.naturalWidth > 0) {
            setImageLoaded(true);
            setImageError(false);
            setImageSize({
                width: img.naturalWidth,
                height: img.naturalHeight,
            });
            window.requestAnimationFrame?.(syncImageBounds);
        }
    }, [displayedImageUrl, syncImageBounds]);

    useEffect(() => {
        if (measureMode) return;
        setPendingPoint(null);
        setPendingPoints([]);
        setPreviewPoint(null);
        setSelectedMeasurementId(null);
        setMeasurementDragState(null);
    }, [measureMode]);

    useEffect(() => {
        if (!selectedMeasurementId) return;
        if (!measurements.some((measurement) => measurement.id === selectedMeasurementId)) {
            setSelectedMeasurementId(null);
        }
    }, [measurements, selectedMeasurementId]);

    useEffect(() => {
        if (!measureMode || !selectedMeasurementId) return undefined;

        const handleKeyDown = (event) => {
            if (event.key !== 'Delete' && event.key !== 'Backspace') return;
            if (isEditableEventTarget(event.target, document.activeElement)) return;
            event.preventDefault();
            pushMeasurementsState((current) => current.filter((measurement) => measurement.id !== selectedMeasurementId));
            setSelectedMeasurementId(null);
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [measureMode, pushMeasurementsState, selectedMeasurementId]);

    useEffect(() => {
        let cancelled = false;

        const fetchSpacingHeader = async () => {
            if (!studyKey || !seriesUid) return;

            try {
                const response = await fetch(imageUrl, { method: 'HEAD' });
                if (!response.ok) return;

                const spacingHeader = response.headers.get('X-Pixel-Spacing');
                const nextSpacing = spacingHeader ? Number.parseFloat(spacingHeader) : Number.NaN;

                if (!cancelled && Number.isFinite(nextSpacing) && nextSpacing > 0) {
                    setPixelSpacing(nextSpacing);
                }
            } catch (error) {
                console.warn('[ImageViewer2D] Failed to read image headers:', error);
            }
        };

        fetchSpacingHeader();

        return () => {
            cancelled = true;
        };
    }, [imageUrl, seriesUid, studyKey]);

    useEffect(() => {
        if ((pixelSpacing == null || pixelSpacing <= 0) && metadata?.pixel_spacing > 0) {
            setPixelSpacing(metadata.pixel_spacing);
        }
    }, [metadata, pixelSpacing]);

    // Auto-restore persisted manual calibration for this series from backend metadata / study
    useEffect(() => {
        const saved = extractSeriesManualCalibration(study, seriesUid, metadata);
        if (saved && saved.mmPerPixel > 0) {
            setCalibrationFactor(saved.mmPerPixel);
            setCalibrationRefLabel(saved.referenceLabel);
        }
    }, [metadata, seriesUid, study]);

    const persistSeriesCalibration = useCallback(async ({ mmPerPixel, referenceLabel = null, referenceLengthMm = null }) => {
        if (study?.readOnly || !canUseBackendSessions || !seriesUid) return true;
        setCalibrationSaving(true);
        setCalibrationError('');
        try {
            const token = getAccessToken();
            const res = await fetch(`/api/v1/x-core/studies/${study.id}/calibration`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({
                    series_uid: seriesUid,
                    mm_per_pixel: mmPerPixel,
                    reference_label: referenceLabel,
                    reference_length_mm: referenceLengthMm,
                }),
            });
            if (!res.ok) {
                const payload = await res.json().catch(() => ({}));
                throw new Error(payload?.message || payload?.error || `HTTP ${res.status}`);
            }
            return true;
        } catch (err) {
            setCalibrationError(err?.message || 'Failed to save calibration');
            return false;
        } finally {
            setCalibrationSaving(false);
        }
    }, [canUseBackendSessions, seriesUid, study?.id, study?.readOnly]);

    useEffect(() => {
        const element = containerRef.current;
        if (!element) return undefined;

        const syncViewportSize = () => {
            setViewportSize({
                width: element.clientWidth,
                height: element.clientHeight,
            });
        };

        syncViewportSize();

        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(syncViewportSize);
            observer.observe(element);
            return () => observer.disconnect();
        }

        window.addEventListener('resize', syncViewportSize);
        return () => window.removeEventListener('resize', syncViewportSize);
    }, []);

    useLayoutEffect(() => {
        if (!imageLoaded) {
            setImageBounds(null);
            return;
        }

        syncImageBounds();
    }, [
        imageLoaded,
        imageSize.height,
        imageSize.width,
        orientation.flipH,
        orientation.flipV,
        orientation.rotation,
        pan.x,
        pan.y,
        syncImageBounds,
        viewportSize.height,
        viewportSize.width,
        zoom,
    ]);

    const handleWheel = useCallback((event) => {
        if (event.target?.closest?.('[data-xcore-ui="true"]')) return;
        event.preventDefault();

        // If there is significant horizontal scroll, pan horizontally
        if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
            setPan((current) => ({
                ...current,
                x: current.x - event.deltaX,
            }));
            return;
        }

        const rect = containerRef.current?.getBoundingClientRect();
        const cursorOffsetX = rect ? (event.clientX - rect.left) - (rect.width / 2) : 0;
        const cursorOffsetY = rect ? (event.clientY - rect.top) - (rect.height / 2) : 0;
        const next = computeZoomTowardCursor({
            currentZoom: zoom,
            currentPan: pan,
            deltaY: event.deltaY,
            cursorOffsetX,
            cursorOffsetY,
        });
        if (!next.changed) return;
        setZoom(next.zoom);
        setPan(next.pan);
    }, [pan, zoom]);

    const zoomIn = useCallback(() => {
        setZoom((current) => clamp(Number((current + VIEWER_ZOOM_LIMITS.buttonStep).toFixed(3)), VIEWER_ZOOM_LIMITS.min, VIEWER_ZOOM_LIMITS.max));
    }, []);
    const zoomOut = useCallback(() => {
        setZoom((current) => clamp(Number((current - VIEWER_ZOOM_LIMITS.buttonStep).toFixed(3)), VIEWER_ZOOM_LIMITS.min, VIEWER_ZOOM_LIMITS.max));
    }, []);
    const fitToScreen = useCallback(() => {
        setZoom(1);
        setPan({ x: 0, y: 0 });
    }, []);
    const enhancementConfig = useMemo(() => resolveEnhancementConfig({
        presetId: enhancementPreset,
        claheStrength,
        sharpenAmount,
    }), [claheStrength, enhancementPreset, sharpenAmount]);
    const enhancementActive = useMemo(
        () => !isIdentityEnhancement(enhancementConfig),
        [enhancementConfig],
    );

    const selectEnhancementPreset = useCallback((presetId) => {
        const preset = CLINICAL_2D_PRESETS[presetId] || CLINICAL_2D_PRESETS.normal;
        setEnhancementPreset(preset.id);
        setClaheStrength(preset.claheStrength);
        setSharpenAmount(preset.sharpenAmount);
    }, []);

    useEffect(() => {
        if (!enhancePopoverOpen) return undefined;
        const onDocClick = (event) => {
            if (enhancePopoverRef.current && !enhancePopoverRef.current.contains(event.target)) {
                setEnhancePopoverOpen(false);
            }
        };
        document.addEventListener('mousedown', onDocClick);
        return () => document.removeEventListener('mousedown', onDocClick);
    }, [enhancePopoverOpen]);

    // Compute CLAHE + Unsharp Mask offscreen only when image or enhancement params change (never on pan/zoom)
    useEffect(() => {
        if (!enhancementActive || !imageLoaded || !imageSize.width || !imageSize.height) {
            setEnhancedCanvasReady(false);
            setEnhancementProcessing(false);
            return undefined;
        }
        const img = imgRef.current;
        const targetCanvas = enhancedCanvasRef.current;
        if (!img || !targetCanvas || !img.complete || img.naturalWidth <= 0) {
            return undefined;
        }

        let cancelled = false;
        setEnhancementProcessing(true);
        const timer = setTimeout(() => {
            if (cancelled) return;
            try {
                const w = img.naturalWidth;
                const h = img.naturalHeight;
                const scratch = document.createElement('canvas');
                scratch.width = w;
                scratch.height = h;
                const sctx = scratch.getContext('2d', { willReadFrequently: true });
                sctx.drawImage(img, 0, 0, w, h);
                const imageDataObj = sctx.getImageData(0, 0, w, h);
                const enhancedBytes = enhanceRadiographPixels(imageDataObj.data, w, h, enhancementConfig);
                if (cancelled) return;
                targetCanvas.width = w;
                targetCanvas.height = h;
                const tctx = targetCanvas.getContext('2d');
                tctx.putImageData(new ImageData(enhancedBytes, w, h), 0, 0);
                setEnhancedCanvasReady(true);
            } catch (err) {
                console.warn('[ImageViewer2D] Offscreen enhancement failed:', err);
                setEnhancedCanvasReady(false);
            } finally {
                if (!cancelled) setEnhancementProcessing(false);
            }
        }, 45);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [displayedImageUrl, enhancementActive, enhancementConfig, imageLoaded, imageSize.height, imageSize.width]);

    const resetView = useCallback(() => {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        setWindowCenter(VIEWER_WL_LIMITS.defaultCenter2D);
        setWindowWidth(VIEWER_WL_LIMITS.defaultWidth2D);
        setInverted(false);
        setOrientation(DEFAULT_IMAGE_ORIENTATION);
        selectEnhancementPreset('normal');
    }, [selectEnhancementPreset]);

    const showTransientWlHud = useCallback(() => {
        setWlHudVisible(true);
        if (wlHudTimerRef.current) {
            clearTimeout(wlHudTimerRef.current);
        }
        wlHudTimerRef.current = setTimeout(() => {
            setWlHudVisible(false);
            wlHudTimerRef.current = null;
        }, 1200);
    }, []);

    const updateWindowLevelFromDrag = useCallback((event, dragState) => {
        const next = computeWindowLevelDelta({
            startCenter: dragState.startCenter,
            startWidth: dragState.startWidth,
            dx: event.clientX - dragState.startX,
            dy: event.clientY - dragState.startY,
        });
        setWindowCenter(next.center);
        setWindowWidth(next.width);
        showTransientWlHud();
    }, [showTransientWlHud]);

    const handleMouseDown = useCallback((event) => {
        if (event.button === 2) {
            event.preventDefault();
            event.stopPropagation();
            setIsDragging(false);
            setWindowLevelDrag({
                startX: event.clientX,
                startY: event.clientY,
                startCenter: windowCenter,
                startWidth: windowWidth,
            });
            setWlHudVisible(true);
            return;
        }

        const isQuickPan = event.button === 1 || (event.button === 0 && spacePanningRef.current);
        if (isQuickPan) {
            event.preventDefault();
            event.stopPropagation();
            setIsDragging(true);
            setDragStart({ x: event.clientX - pan.x, y: event.clientY - pan.y });
            return;
        }

        if (measureMode || annotateMode || calibrationMode) return;
        if (event.button !== 0) return;
        setIsDragging(true);
        setDragStart({ x: event.clientX - pan.x, y: event.clientY - pan.y });
    }, [annotateMode, calibrationMode, measureMode, pan, windowCenter, windowWidth]);

    const handleMouseMove = useCallback((event) => {
        if (windowLevelDrag) {
            event.preventDefault();
            updateWindowLevelFromDrag(event, windowLevelDrag);
            return;
        }

        if ((loupeActive || derivedCapture?.provenance) && imageLoaded && imageBounds && containerRef.current && !isDragging) {
            const vpRect = containerRef.current.getBoundingClientRect();
            const vx = event.clientX - vpRect.left;
            const vy = event.clientY - vpRect.top;
            const du = (vx - imageBounds.x) / Math.max(1, imageBounds.width);
            const dv = (vy - imageBounds.y) / Math.max(1, imageBounds.height);
            if (du >= 0 && du <= 1 && dv >= 0 && dv <= 1) {
                const orig = displayToImageNormalized({ x: du, y: dv }, orientation);
                if (loupeActive) {
                    setLoupePointer({ viewportX: vx, viewportY: vy, normX: orig.x, normY: orig.y });
                }
                if (derivedCapture?.provenance && imageSize.width > 0 && imageSize.height > 0) {
                    const xyz = capturePixelToWorldXyz(
                        orig.x * imageSize.width,
                        orig.y * imageSize.height,
                        imageSize.width,
                        imageSize.height,
                        derivedCapture.provenance,
                    );
                    setCursorWorldXyz(xyz);
                }
            } else {
                if (loupeActive) setLoupePointer(null);
                if (derivedCapture?.provenance) setCursorWorldXyz(null);
            }
        }

        if (!isDragging) return;
        setPan({
            x: event.clientX - dragStart.x,
            y: event.clientY - dragStart.y,
        });
    }, [derivedCapture?.provenance, dragStart, imageBounds, imageLoaded, imageSize.height, imageSize.width, isDragging, loupeActive, orientation, updateWindowLevelFromDrag, windowLevelDrag]);

    useEffect(() => {
        if (!loupeActive || !loupePointer || isDragging || windowLevelDrag || !imageLoaded || !imageSize.width || !imageSize.height) {
            return;
        }
        const canvas = loupeCanvasRef.current;
        const source = (enhancementActive && enhancedCanvasReady && !aiOverlayVisible && enhancedCanvasRef.current)
            ? enhancedCanvasRef.current
            : imgRef.current;
        if (!canvas || !source) return;

        const diameter = 184;
        const rect = computeLoupeSourceRect({
            cursorNorm: { x: loupePointer.normX, y: loupePointer.normY },
            imageWidth: imageSize.width,
            imageHeight: imageSize.height,
            zoom,
            loupeDiameterPx: diameter,
            magnification: loupeMagnification,
        });
        if (!rect) return;

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        ctx.save();
        ctx.clearRect(0, 0, diameter, diameter);
        ctx.fillStyle = '#020617';
        ctx.fillRect(0, 0, diameter, diameter);

        const brightness = windowCenter / 0.5;
        const contrast = 1 / windowWidth;
        const effectiveInvert = loupeLocalInvert ? !inverted : inverted;
        ctx.filter = [
            `brightness(${brightness.toFixed(2)})`,
            `contrast(${contrast.toFixed(2)})`,
            effectiveInvert ? 'invert(1)' : '',
        ].filter(Boolean).join(' ');

        // Apply active orientation centered in the loupe lens so magnified pixels match viewport
        ctx.translate(diameter / 2, diameter / 2);
        if (orientation.rotation !== 0) {
            ctx.rotate((orientation.rotation * Math.PI) / 180);
        }
        if (orientation.flipH || orientation.flipV) {
            ctx.scale(orientation.flipH ? -1 : 1, orientation.flipV ? -1 : 1);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
            source,
            rect.sx,
            rect.sy,
            rect.sw,
            rect.sh,
            -diameter / 2,
            -diameter / 2,
            diameter,
            diameter,
        );
        ctx.restore();

        if (loupeLocalSharpen) {
            try {
                const imgData = ctx.getImageData(0, 0, diameter, diameter);
                const data = imgData.data;
                const luma = new Float32Array(diameter * diameter);
                for (let i = 0, p = 0; i < luma.length; i += 1, p += 4) {
                    luma[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
                }
                const sharp = applyUnsharpMask(luma, diameter, diameter, { amount: 0.9, threshold: 3 });
                for (let i = 0, p = 0; i < luma.length; i += 1, p += 4) {
                    const delta = sharp[i] - luma[i];
                    data[p] = Math.max(0, Math.min(255, Math.round(data[p] + delta)));
                    data[p + 1] = Math.max(0, Math.min(255, Math.round(data[p + 1] + delta)));
                    data[p + 2] = Math.max(0, Math.min(255, Math.round(data[p + 2] + delta)));
                }
                ctx.putImageData(imgData, 0, 0);
            } catch (_) {
                // Ignore tainted canvas errors if any
            }
        }
    }, [
        aiOverlayVisible,
        enhancedCanvasReady,
        enhancementActive,
        imageLoaded,
        imageSize.height,
        imageSize.width,
        inverted,
        isDragging,
        loupeActive,
        loupeLocalInvert,
        loupeLocalSharpen,
        loupeMagnification,
        loupePointer,
        orientation.flipH,
        orientation.flipV,
        orientation.rotation,
        windowCenter,
        windowLevelDrag,
        windowWidth,
        zoom,
    ]);

    const handleMouseUp = useCallback(() => {
        setIsDragging(false);
        setWindowLevelDrag(null);
    }, []);

    useEffect(() => {
        const element = containerRef.current;
        if (!element) return undefined;
        element.addEventListener('wheel', handleWheel, { passive: false });
        return () => element.removeEventListener('wheel', handleWheel);
    }, [handleWheel]);

    useEffect(() => {
        document.addEventListener('mouseup', handleMouseUp);
        return () => document.removeEventListener('mouseup', handleMouseUp);
    }, [handleMouseUp]);

    useEffect(() => {
        if (!windowLevelDrag) return undefined;

        const handleDocumentMouseMove = (event) => {
            event.preventDefault();
            updateWindowLevelFromDrag(event, windowLevelDrag);
        };

        const handleDocumentMouseUp = () => {
            setWindowLevelDrag(null);
        };

        document.addEventListener('mousemove', handleDocumentMouseMove);
        document.addEventListener('mouseup', handleDocumentMouseUp);

        return () => {
            document.removeEventListener('mousemove', handleDocumentMouseMove);
            document.removeEventListener('mouseup', handleDocumentMouseUp);
        };
    }, [updateWindowLevelFromDrag, windowLevelDrag]);

    useEffect(() => {
        const handleFullscreenChange = () => setLocalIsFullscreen(!!document.fullscreenElement);
        document.addEventListener('fullscreenchange', handleFullscreenChange);
        return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
    }, []);

    const toggleFullscreen = useCallback(() => {
        if (passedToggleFullscreen) {
            passedToggleFullscreen();
            return;
        }

        if (!wrapperRef.current) return;
        if (!document.fullscreenElement) {
            wrapperRef.current.requestFullscreen().catch(console.error);
            return;
        }
        document.exitFullscreen();
    }, [passedToggleFullscreen]);

    const cancelActiveTool = useCallback(() => {
        setPendingPoint(null);
        setPendingPoints([]);
        setPreviewPoint(null);
        setMeasurementDragState(null);
        setSelectedMeasurementId(null);
        setCalibrationDraft(null);
        setCalibrationDialog(null);
        setCalibrationMode(false);
        setMeasureMode(false);
        setAnnotateMode(false);
    }, []);

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (isEditableEventTarget(event.target, document.activeElement)) return;
            const viewerFocused = wrapperRef.current?.contains(document.activeElement);
            if (document.activeElement !== document.body && !viewerFocused) return;

            if (event.code === 'Space' && !event.ctrlKey && !event.metaKey && !event.altKey) {
                event.preventDefault();
                if (!spacePanningRef.current) {
                    spacePanningRef.current = true;
                    setSpacePanning(true);
                }
                return;
            }

            const key = event.key.toLowerCase();
            const isUndoShortcut = (event.ctrlKey || event.metaKey) && key === 'z' && !event.shiftKey;
            const isRedoShortcut = (event.ctrlKey || event.metaKey) && ((key === 'z' && event.shiftKey) || key === 'y');
            if (isUndoShortcut || isRedoShortcut) {
                if (!annotateMode && !measureMode) return;
                event.preventDefault();
                if (annotateMode) {
                    if (isRedoShortcut) {
                        handleRedoAnnotation();
                    } else {
                        handleUndoAnnotation();
                    }
                } else {
                    if (isRedoShortcut) {
                        handleRedoMeasurement();
                    } else {
                        handleUndoMeasurement();
                    }
                }
                return;
            }

            if (event.ctrlKey || event.metaKey || event.altKey) return;

            if (key === 'escape') {
                if (implant2dPlaceMode || nerve2dTraceMode) {
                    event.preventDefault();
                    setImplant2dPlaceMode(false);
                    setNerve2dTraceMode(false);
                } else if (measureMode || annotateMode || calibrationMode || pendingPoint || calibrationDraft || calibrationDialog) {
                    event.preventDefault();
                    cancelActiveTool();
                }
            } else if (key === '+' || key === '=') {
                event.preventDefault();
                zoomIn();
            } else if (key === '-') {
                event.preventDefault();
                zoomOut();
            } else if (key === '0') {
                event.preventDefault();
                fitToScreen();
            } else if (key === 'f') {
                event.preventDefault();
                toggleFullscreen();
            } else if (key === 'r') {
                event.preventDefault();
                resetView();
            } else if (key === 'i') {
                event.preventDefault();
                setInverted((current) => !current);
            } else if (key === 'm') {
                event.preventDefault();
                setLoupeActive((current) => {
                    if (current) setLoupePointer(null);
                    return !current;
                });
            } else if ((key === 'arrowup' || key === '[') && seriesInstances.length > 1) {
                event.preventDefault();
                setActiveInstanceIndex((current) => clamp(current - 1, 0, seriesInstances.length - 1));
            } else if ((key === 'arrowdown' || key === ']') && seriesInstances.length > 1) {
                event.preventDefault();
                setActiveInstanceIndex((current) => clamp(current + 1, 0, seriesInstances.length - 1));
            } else if (key === 'arrowleft') {
                event.preventDefault();
                setPan((current) => ({ ...current, x: current.x + 30 }));
            } else if (key === 'arrowright') {
                event.preventDefault();
                setPan((current) => ({ ...current, x: current.x - 30 }));
            } else if (key === 'arrowup') {
                event.preventDefault();
                setPan((current) => ({ ...current, y: current.y + 30 }));
            } else if (key === 'arrowdown') {
                event.preventDefault();
                setPan((current) => ({ ...current, y: current.y - 30 }));
            }
        };

        const handleKeyUp = (event) => {
            if (event.code === 'Space' && spacePanningRef.current) {
                spacePanningRef.current = false;
                setSpacePanning(false);
            }
        };

        const handleWindowBlur = () => {
            if (spacePanningRef.current) {
                spacePanningRef.current = false;
                setSpacePanning(false);
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        document.addEventListener('keyup', handleKeyUp);
        window.addEventListener('blur', handleWindowBlur);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            document.removeEventListener('keyup', handleKeyUp);
            window.removeEventListener('blur', handleWindowBlur);
        };
    }, [
        implant2dPlaceMode,
        nerve2dTraceMode,
        annotateMode,
        calibrationDialog,
        calibrationDraft,
        calibrationMode,
        cancelActiveTool,
        fitToScreen,
        handleRedoAnnotation,
        handleRedoMeasurement,
        handleUndoAnnotation,
        handleUndoMeasurement,
        measureMode,
        pendingPoint,
        resetView,
        seriesInstances.length,
        toggleFullscreen,
        zoomIn,
        zoomOut,
    ]);

    const captureCurrentViewDataUrl = useCallback(() => {
        const viewport = containerRef.current;
        const img = imgRef.current;

        if (!viewport || !img || !imageLoaded || !imageSize.width || !imageSize.height) {
            return null;
        }

        const width = viewport.clientWidth;
        const height = viewport.clientHeight;
        const scale = Math.max(window.devicePixelRatio || 1, 2);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext('2d');
        ctx.scale(scale, scale);
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, width, height);

        const useEnhanced = enhancementActive && enhancedCanvasReady && !aiOverlayVisible && enhancedCanvasRef.current;
        const pixelSource = useEnhanced ? enhancedCanvasRef.current : img;

        // Same transform chain as the on-screen layer: pan, zoom, then rotate/flip about the centre.
        ctx.save();
        ctx.translate((width / 2) + pan.x, (height / 2) + pan.y);
        ctx.scale(zoom, zoom);
        applyOrientationToCanvas(ctx, orientation);
        ctx.translate(-imageSize.width / 2, -imageSize.height / 2);
        ctx.save();
        ctx.filter = aiOverlayVisible ? 'none' : imageFilter;
        ctx.drawImage(pixelSource, 0, 0, imageSize.width, imageSize.height);
        ctx.restore();
        drawMeasurementOverlay(ctx, measurements, effectivePixelSpacing);
        drawAnnotations(ctx, annotations, imageSize.width, imageSize.height);
        drawImage2DPlan(ctx, { implants2d, nerveLines2d, calibration: calibration2d, imageWidth: imageSize.width });
        if (isIdentityOrientation(orientation)) drawScaleBar(ctx, scaleBar);
        ctx.restore();

        return canvas.toDataURL('image/png');
    }, [
        aiOverlayVisible,
        annotations,
        calibration2d,
        effectivePixelSpacing,
        enhancedCanvasReady,
        enhancementActive,
        imageFilter,
        imageLoaded,
        imageSize.height,
        imageSize.width,
        implants2d,
        measurements,
        nerveLines2d,
        orientation,
        pan.x,
        pan.y,
        scaleBar,
        zoom,
    ]);

    const captureScreenshot = useCallback(() => {
        const dataUrl = captureCurrentViewDataUrl();
        if (!dataUrl) return;

        const link = document.createElement('a');
        link.download = `xcore-2d-${Date.now()}.png`;
        link.href = dataUrl;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }, [captureCurrentViewDataUrl]);

    const captureForAnalysisCase = useCallback(async (forcedAnnotations) => {
        if (!onCaptureForCase) return;
        captureInProgressRef.current = true;
        setCaseCaptureState('saving');
        setCaseCaptureError('');
        try {
            await captureAnalysisCaseItem({
                imgRef,
                annotations,
                measurementClinicalRecords,
                measurements,
                findings: analysisCaseContext?.structuredFindings || analysisCaseContext?.structured_findings || [],
                persistence: annotationPersistence,
                onCaptureForCase,
                analysisCaseContext,
                study,
                seriesUid,
                // imageFilter already encodes window/level and invert exactly as displayed.
                effectiveImageFilter: imageFilter,
                effectivePixelSpacing,
                windowCenter,
                windowWidth,
                inverted,
                drawAnnotations,
                drawMeasurements: drawMeasurementOverlay,
                drawScaleBar,
                getScaleBar,
                forcedAnnotations,
            });
            setCaseCaptureState('saved');
        } catch (error) {
            console.error('[ImageViewer2D] Case snapshot failed:', error);
            setCaseCaptureState('error');
            setCaseCaptureError(error?.message || 'Gambar laporan gagal disimpan.');
        } finally {
            captureInProgressRef.current = false;
        }
    }, [
        analysisCaseContext,
        annotationPersistence,
        annotations,
        drawMeasurementOverlay,
        drawScaleBar,
        effectivePixelSpacing,
        getScaleBar,
        imageFilter,
        inverted,
        measurements,
        measurementClinicalRecords,
        onCaptureForCase,
        seriesUid,
        study,
        windowCenter,
        windowWidth,
    ]);
 
    // Mark render as stale when annotations/measurements/filter change.
    // We do NOT auto-retrigger capture here — the drg must explicitly click
    // "Perbarui Gambar Laporan".
    useEffect(() => {
        if (analysisCaseContext && caseCaptureState === 'saved') {
            setCaseCaptureState('stale');
        }
    }, [annotations, measurements, imageFilter, inverted, windowCenter, windowWidth]); // eslint-disable-line react-hooks/exhaustive-deps
 
    const handleBack = useCallback(() => {
        // Report capture is explicit: leaving a viewer must never start a competing save.
        onBack?.();
    }, [onBack]);

    const getMeasurementPoint = useCallback((event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const du = (event.clientX - rect.left) / Math.max(1, rect.width);
        const dv = (event.clientY - rect.top) / Math.max(1, rect.height);
        const orig = displayToImageNormalized({ x: du, y: dv }, orientation);
        return {
            x: orig.x * imageSize.width,
            y: orig.y * imageSize.height,
        };
    }, [imageSize.height, imageSize.width, orientation]);

    const measurementHitRadius = useMemo(
        () => MEASUREMENT_HIT_RADIUS_SCREEN_PX / Math.max(zoom, 0.1),
        [zoom]
    );
    const measurementDragThreshold = useMemo(
        () => MEASUREMENT_DRAG_THRESHOLD_SCREEN_PX / Math.max(zoom, 0.1),
        [zoom]
    );

    const updateMeasurementById = useCallback((measurementId, updater) => {
        const nextMeasurements = measurementsRef.current.map((measurement) => (
            measurement.id === measurementId ? updater(measurement) : measurement
        ));
        measurementsRef.current = nextMeasurements;
        setMeasurements(nextMeasurements);
    }, []);

    const getMeasurementHit = useCallback((point) => {
        for (let index = measurements.length - 1; index >= 0; index -= 1) {
            const measurement = measurements[index];
            if ((measurement.kind === 'angle' || measurement.kind === 'perio') && Array.isArray(measurement.points) && measurement.points.length === 3) {
                for (let ptIdx = 0; ptIdx < 3; ptIdx += 1) {
                    if (distanceBetweenPoints(point, measurement.points[ptIdx]) <= measurementHitRadius) {
                        return { measurement, handle: `point-${ptIdx}`, pointIndex: ptIdx };
                    }
                }
                const [p0, p1, p2] = measurement.points;
                const d1 = distancePointToSegment(point, p0, p1);
                const d2 = measurement.kind === 'angle'
                    ? distancePointToSegment(point, p1, p2)
                    : distancePointToSegment(point, p0, p2);
                if (Math.min(d1, d2) <= measurementHitRadius) {
                    return { measurement, handle: 'move' };
                }
                continue;
            }
            if (!measurement.start || !measurement.end) continue;
            if (distanceBetweenPoints(point, measurement.start) <= measurementHitRadius) {
                return { measurement, handle: 'start' };
            }
            if (distanceBetweenPoints(point, measurement.end) <= measurementHitRadius) {
                return { measurement, handle: 'end' };
            }
            if (distancePointToSegment(point, measurement.start, measurement.end) <= measurementHitRadius) {
                return { measurement, handle: 'move' };
            }
        }
        return null;
    }, [measurementHitRadius, measurements]);

    const commitThreePointMeasurement = useCallback((kind, pts) => {
        if (!Array.isArray(pts) || pts.length !== 3) return false;
        const [p0, p1, p2] = pts;
        if (kind === 'angle') {
            const calc = computeThreePointAngle(p0, p1, p2);
            if (!calc.valid) return false;
            pushMeasurementsState((current) => [
                ...current,
                {
                    id: `angle-${Date.now()}-${current.length}`,
                    kind: 'angle',
                    points: [p0, p1, p2],
                    color: '#38bdf8',
                    metadata: {
                        measurement_kind: 'angle_2d',
                        angle_deg: Number(calc.degrees.toFixed(2)),
                    },
                },
            ]);
            return true;
        }
        const perio = computePerioBoneLoss(p0, p1, p2, effectivePixelSpacing);
        if (!perio.valid) return false;
        pushMeasurementsState((current) => [
            ...current,
            {
                id: `perio-${Date.now()}-${current.length}`,
                kind: 'perio',
                points: [p0, p1, p2],
                color: perio.color,
                metadata: {
                    measurement_kind: 'perio_bone_loss_2d',
                    bone_loss_pct: Number(perio.percentage.toFixed(2)),
                    perio_stage: perio.stage,
                    calibration_method: calibrationMethod,
                    pixel_spacing_mm: effectivePixelSpacing,
                },
            },
        ]);
        return true;
    }, [calibrationMethod, effectivePixelSpacing, pushMeasurementsState]);

    const commitMeasurement = useCallback((start, end) => {
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        if (Math.hypot(dx, dy) < 3) return false;

        pushMeasurementsState((current) => [
            ...current,
            {
                id: `${Date.now()}-${current.length}`,
                start,
                end,
                metadata: {
                    calibration_method: calibrationMethod,
                    pixel_spacing_mm: effectivePixelSpacing,
                },
            },
        ]);
        return true;
    }, [calibrationMethod, effectivePixelSpacing, pushMeasurementsState]);

    const handleMeasurementPointerDown = useCallback((event) => {
        if ((!measureMode && !calibrationMode) || !imageLoaded || !imageSize.width || !imageSize.height) return;
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture?.(event.pointerId);

        const nextPoint = getMeasurementPoint(event);

        if (calibrationMode) {
            if (!calibrationDraft) {
                setCalibrationDraft(nextPoint);
                setPreviewPoint(nextPoint);
                return;
            }

            setCalibrationDialog({
                start: calibrationDraft,
                end: nextPoint,
            });
            setCalibrationDraft(null);
            setCalibrationMode(false);
            setPreviewPoint(null);
            return;
        }

        const hit = getMeasurementHit(nextPoint);
        if (hit && pendingPoints.length === 0) {
            setSelectedMeasurementId(hit.measurement.id);
            setPreviewPoint(null);
            setPendingPoint(null);
            setMeasurementDragState({
                type: 'edit',
                measurementId: hit.measurement.id,
                handle: hit.handle,
                pointIndex: hit.pointIndex,
                originPoint: nextPoint,
                originalMeasurement: {
                    ...hit.measurement,
                    start: hit.measurement.start ? { ...hit.measurement.start } : undefined,
                    end: hit.measurement.end ? { ...hit.measurement.end } : undefined,
                    points: Array.isArray(hit.measurement.points)
                        ? hit.measurement.points.map((pt) => ({ ...pt }))
                        : undefined,
                },
                originalMeasurements: measurementsRef.current,
            });
            return;
        }

        if (measureTool === 'angle' || measureTool === 'perio') {
            setSelectedMeasurementId(null);
            setPendingPoint(null);
            const nextPts = [...pendingPoints, nextPoint];
            if (nextPts.length >= 3) {
                commitThreePointMeasurement(measureTool, nextPts.slice(0, 3));
                setPendingPoints([]);
                setPreviewPoint(null);
            } else {
                setPendingPoints(nextPts);
                setPreviewPoint(nextPoint);
            }
            return;
        }

        setSelectedMeasurementId(null);
        if (pendingPoint) {
            setMeasurementDragState({
                type: 'create',
                originPoint: pendingPoint,
                pointerDownPoint: nextPoint,
                usePendingPoint: true,
            });
            setPreviewPoint(nextPoint);
            return;
        }

        setMeasurementDragState({
            type: 'create',
            originPoint: nextPoint,
            pointerDownPoint: nextPoint,
            usePendingPoint: false,
        });
        setPreviewPoint(nextPoint);
    }, [
        calibrationDraft,
        calibrationMode,
        commitThreePointMeasurement,
        getMeasurementPoint,
        getMeasurementHit,
        imageLoaded,
        imageSize.height,
        imageSize.width,
        measureMode,
        measureTool,
        pendingPoint,
        pendingPoints,
    ]);

    const handleMeasurementPointerMove = useCallback((event) => {
        if ((!measureMode && !calibrationMode) || (!measurementDragState && !pendingPoint && !pendingPoints.length && !calibrationDraft)) return;
        event.preventDefault();
        event.stopPropagation();
        const nextPoint = getMeasurementPoint(event);

        if (measurementDragState?.type === 'edit') {
            const { measurementId, handle, pointIndex, originPoint, originalMeasurement } = measurementDragState;
            if (!originalMeasurement) return;
            if (Array.isArray(originalMeasurement.points) && originalMeasurement.points.length === 3) {
                if (typeof pointIndex === 'number' && pointIndex >= 0 && pointIndex < 3) {
                    updateMeasurementById(measurementId, (measurement) => {
                        const updated = measurement.points.map((pt, idx) => (idx === pointIndex ? nextPoint : pt));
                        return { ...measurement, points: updated };
                    });
                } else {
                    const dx = nextPoint.x - originPoint.x;
                    const dy = nextPoint.y - originPoint.y;
                    updateMeasurementById(measurementId, (measurement) => ({
                        ...measurement,
                        points: originalMeasurement.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
                    }));
                }
                return;
            }
            if (handle === 'start') {
                updateMeasurementById(measurementId, (measurement) => ({
                    ...measurement,
                    start: nextPoint,
                }));
            } else if (handle === 'end') {
                updateMeasurementById(measurementId, (measurement) => ({
                    ...measurement,
                    end: nextPoint,
                }));
            } else {
                const dx = nextPoint.x - originPoint.x;
                const dy = nextPoint.y - originPoint.y;
                updateMeasurementById(measurementId, (measurement) => ({
                    ...measurement,
                    start: {
                        x: originalMeasurement.start.x + dx,
                        y: originalMeasurement.start.y + dy,
                    },
                    end: {
                        x: originalMeasurement.end.x + dx,
                        y: originalMeasurement.end.y + dy,
                    },
                }));
            }
            return;
        }

        setPreviewPoint(nextPoint);
    }, [
        calibrationDraft,
        calibrationMode,
        getMeasurementPoint,
        measureMode,
        measurementDragState,
        pendingPoint,
        pendingPoints.length,
        updateMeasurementById,
    ]);

    const handleMeasurementPointerUp = useCallback((event) => {
        if ((!measureMode && !calibrationMode) || (!measurementDragState && !pendingPoint)) return;
        event.preventDefault();
        event.stopPropagation();
        try { event.currentTarget.releasePointerCapture?.(event.pointerId); } catch (_) { }

        if (measurementDragState?.type === 'edit') {
            pushMeasurementsHistorySnapshot(measurementDragState.originalMeasurements);
            setMeasurementDragState(null);
            return;
        }

        if (!measurementDragState?.originPoint) return;

        const endPoint = getMeasurementPoint(event);
        const pointerTravel = distanceBetweenPoints(endPoint, measurementDragState.pointerDownPoint || measurementDragState.originPoint);

        if (measurementDragState.usePendingPoint) {
            if (commitMeasurement(measurementDragState.originPoint, endPoint)) {
                setPendingPoint(null);
                setPreviewPoint(null);
            } else {
                setPendingPoint(measurementDragState.originPoint);
                setPreviewPoint(endPoint);
            }
            setMeasurementDragState(null);
            return;
        }

        if (pointerTravel >= measurementDragThreshold && commitMeasurement(measurementDragState.originPoint, endPoint)) {
            setPendingPoint(null);
            setPreviewPoint(null);
        } else {
            setPendingPoint(measurementDragState.originPoint);
            setPreviewPoint(endPoint);
        }
        setMeasurementDragState(null);
    }, [
        calibrationMode,
        commitMeasurement,
        getMeasurementPoint,
        measureMode,
        measurementDragState,
        measurementDragThreshold,
        pendingPoint,
        pushMeasurementsHistorySnapshot,
    ]);

    const laidOutMeasurementLabels = useMemo(() => {
        if (!measurements.length) return new Map();
        const invZoom = 1 / Math.max(zoom, 0.1);
        const items = measurements.map((measurement) => {
            if ((measurement.kind === 'angle' || measurement.kind === 'perio') && Array.isArray(measurement.points) && measurement.points.length === 3) {
                const [p0, p1, p2] = measurement.points;
                if (measurement.kind === 'angle') {
                    const calc = computeThreePointAngle(p0, p1, p2);
                    const label = calc.label;
                    const pillWidth = Math.max(54, label.length * 6.8 + 16) * invZoom;
                    const pillHeight = 18 * invZoom;
                    return {
                        id: measurement.id,
                        label,
                        anchorX: p1.x + ((calc.bisector?.x || 0) * 28 * invZoom),
                        anchorY: p1.y + ((calc.bisector?.y || -1) * 28 * invZoom),
                        width: pillWidth,
                        height: pillHeight,
                    };
                }
                const perio = computePerioBoneLoss(p0, p1, p2, effectivePixelSpacing);
                const label = perio.label;
                const pillWidth = Math.max(82, label.length * 6.5 + 18) * invZoom;
                const pillHeight = 18 * invZoom;
                return {
                    id: measurement.id,
                    label,
                    anchorX: (p0.x + p1.x) / 2,
                    anchorY: (p0.y + p1.y) / 2,
                    width: pillWidth,
                    height: pillHeight,
                };
            }
            const dx = measurement.end.x - measurement.start.x;
            const dy = measurement.end.y - measurement.start.y;
            const distancePx = Math.sqrt((dx * dx) + (dy * dy));
            const distanceMm = effectivePixelSpacing ? distancePx * effectivePixelSpacing : null;
            const label = distanceMm != null ? `${distanceMm.toFixed(2)} mm` : `${distancePx.toFixed(1)} px`;
            const pillWidth = Math.max(58, label.length * 6.5 + 16) * invZoom;
            const pillHeight = 18 * invZoom;
            return {
                id: measurement.id,
                label,
                anchorX: (measurement.start.x + measurement.end.x) / 2,
                anchorY: (measurement.start.y + measurement.end.y) / 2,
                width: pillWidth,
                height: pillHeight,
            };
        });
        const resolved = resolveNonOverlappingLabelRects(items, {
            padding: 4 * invZoom,
            defaultOffsetY: -10 * invZoom,
            bounds: imageSize.width > 0 && imageSize.height > 0
                ? { minX: 4, minY: 4, maxX: imageSize.width - 4, maxY: imageSize.height - 4 }
                : null,
        });
        return new Map(resolved.map((entry) => [entry.id, entry]));
    }, [effectivePixelSpacing, imageSize.height, imageSize.width, measurements, zoom]);

    const renderMeasurementLabel = useCallback((measurement, options = {}) => {
        const invZoom = 1 / Math.max(zoom, 0.1);
        const isPreview = Boolean(options.preview);
        const laidOut = !isPreview ? laidOutMeasurementLabels.get(measurement.id) : null;

        let label = laidOut?.label || '';
        let midX = 0;
        let midY = 0;
        let strokeColor = isPreview ? 'rgba(34, 211, 238, 0.55)' : 'rgba(29, 158, 117, 0.72)';

        if ((measurement.kind === 'angle' || measurement.kind === 'perio') && Array.isArray(measurement.points) && measurement.points.length === 3) {
            const [p0, p1, p2] = measurement.points;
            if (measurement.kind === 'angle') {
                const calc = computeThreePointAngle(p0, p1, p2);
                label = label || calc.label;
                midX = p1.x + ((calc.bisector?.x || 0) * 28 * invZoom);
                midY = p1.y + ((calc.bisector?.y || -1) * 28 * invZoom);
                strokeColor = 'rgba(56, 189, 248, 0.78)';
            } else {
                const perio = computePerioBoneLoss(p0, p1, p2, effectivePixelSpacing);
                label = label || perio.label;
                midX = (p0.x + p1.x) / 2;
                midY = (p0.y + p1.y) / 2;
                strokeColor = perio.color;
            }
        } else {
            const dx = measurement.end.x - measurement.start.x;
            const dy = measurement.end.y - measurement.start.y;
            const distancePx = Math.sqrt((dx * dx) + (dy * dy));
            const distanceMm = effectivePixelSpacing ? distancePx * effectivePixelSpacing : null;
            label = label || (distanceMm != null ? `${distanceMm.toFixed(2)} mm` : `${distancePx.toFixed(1)} px`);
            midX = (measurement.start.x + measurement.end.x) / 2;
            midY = (measurement.start.y + measurement.end.y) / 2;
        }
        const boxW = laidOut ? laidOut.width : (Math.max(58, label.length * 6.5 + 18) * invZoom);
        const boxH = laidOut ? laidOut.height : (18 * invZoom);
        const boxX = laidOut ? laidOut.x : (midX - (boxW / 2));
        const boxY = laidOut ? laidOut.y : (midY - (22 * invZoom));
        const pillCenterX = boxX + (boxW / 2);
        const pillCenterY = boxY + (boxH / 2);
        const counterTransform = buildCounterOrientationSvgTransform(orientation, pillCenterX, pillCenterY);

        return (
            <g key={`${measurement.id}-${isPreview ? 'preview' : 'label'}`}>
                {laidOut?.needsLeader && (
                    <line
                        x1={laidOut.leaderStart.x}
                        y1={laidOut.leaderStart.y}
                        x2={laidOut.leaderEnd.x}
                        y2={laidOut.leaderEnd.y}
                        stroke="rgba(226, 232, 240, 0.65)"
                        strokeWidth={Math.max(0.8 * invZoom, 0.15)}
                        strokeDasharray={`${2.5 * invZoom} ${2.5 * invZoom}`}
                    />
                )}
                <g transform={counterTransform}>
                    <rect
                        x={boxX}
                        y={boxY}
                        width={boxW}
                        height={boxH}
                        rx={8.5 * invZoom}
                        fill={isPreview ? 'rgba(9, 13, 22, 0.88)' : 'rgba(9, 13, 22, 0.94)'}
                        stroke={strokeColor}
                        strokeWidth={Math.max(0.75 * invZoom, 0.15)}
                    />
                    <text
                        x={pillCenterX}
                        y={pillCenterY + (0.5 * invZoom)}
                        fill="#f8fafc"
                        fontSize={10 * invZoom}
                        fontWeight="600"
                        textAnchor="middle"
                        dominantBaseline="middle"
                    >
                        {label}
                    </text>
                </g>
            </g>
        );
    }, [effectivePixelSpacing, laidOutMeasurementLabels, orientation, zoom]);

    const previewMeasurement = useMemo(() => {
        if (!pendingPoint || !previewPoint) return null;
        if (distanceBetweenPoints(pendingPoint, previewPoint) < 3) return null;
        return {
            id: 'measurement-preview',
            start: pendingPoint,
            end: previewPoint,
        };
    }, [pendingPoint, previewPoint]);

    const handleExportReport = useCallback(async (formValues) => {
        try {
            setExportingReport(true);
            const screenshotDataUrl = formValues.includeScreenshot ? captureCurrentViewDataUrl() : null;

            exportPdfReport({
                clinicName,
                dentistName: formValues.dentistName,
                patientName: formValues.patientName,
                clinicalNotes: formValues.clinicalNotes,
                metadata,
                screenshotDataUrl,
                includeMetadataSummary: formValues.includeMetadataSummary,
                annotations,
            });

            setReportModalOpen(false);
        } catch (error) {
            console.error('[ImageViewer2D] Report export failed:', error);
        } finally {
            setExportingReport(false);
        }
    }, [annotations, captureCurrentViewDataUrl, clinicName, metadata]);

    const handleExportAnnotationsJson = useCallback(() => {
        exportAnnotationsJson(annotations, metadata, {
            patientName,
            studyId: study?.id,
            studyKey,
            seriesUid,
            viewerType: '2d',
        });
    }, [annotations, metadata, patientName, seriesUid, study?.id, studyKey]);

    const buildSessionAnnotations = useCallback(() => annotations.map((annotation) => normalizeAnnotationForPersistence(annotation, {
        seriesUid,
        viewerType: '2d',
        sourceWidth: imageSize.width,
        sourceHeight: imageSize.height,
    })), [annotations, imageSize.height, imageSize.width, seriesUid]);

    const buildSessionFeatureState = useCallback(() => ({
        viewer_type: '2d',
        image_size: imageSize,
        zoom,
        pan,
        pixel_spacing: pixelSpacing,
        calibration_factor: calibrationFactor,
        calibration_method: calibrationMethod,
        measurements,
        implants2d,
        nerveLines2d,
    }), [calibrationFactor, calibrationMethod, imageSize, implants2d, measurements, nerveLines2d, pan, pixelSpacing, zoom]);

    const refreshSnapshots = useCallback(async () => {
        if (!seriesUid) return;
        setSnapshotsLoading(true);
        const localItems = loadLocalAnnotationSessions(sessionScope);
        let serverItems = [];

        if (canUseBackendSessions) {
            try {
                serverItems = await loadAnnotationSnapshots(study.id, { seriesUid });
            } catch (error) {
                console.warn('[ImageViewer2D] Failed to load backend annotation snapshots:', error);
            }
        }

        setSnapshots(mergeAnnotationSessions(serverItems, localItems));
        setSnapshotsLoading(false);
    }, [canUseBackendSessions, seriesUid, sessionScope, study?.id]);

    const persistAnnotationSession = useCallback(async ({ note = '', source = 'manual' } = {}) => {
        if (!seriesUid) return null;
        const normalized = buildSessionAnnotations();
        const featureState = buildSessionFeatureState();
        const localSnapshot = saveLocalAnnotationSession(sessionScope, {
            note,
            annotations: normalized,
            featureState,
            source,
        });

        if (canUseBackendSessions) {
            try {
                const response = await saveAnnotationSnapshot(study.id, {
                    seriesUid,
                    note,
                    annotations: normalized,
                    featureState,
                });
                if (response?.snapshot?.id) {
                    deleteLocalAnnotationSession(sessionScope, localSnapshot.id);
                }
            } catch (error) {
                console.warn('[ImageViewer2D] Backend session snapshot failed; local snapshot kept:', error);
            }
        }

        await refreshSnapshots();
        return localSnapshot;
    }, [buildSessionAnnotations, buildSessionFeatureState, canUseBackendSessions, refreshSnapshots, seriesUid, sessionScope, study?.id]);

    const handleSaveAnnotationSession = useCallback(async ({ note = '' } = {}) => {
        try {
            setSessionSaving(true);
            setSessionError('');
            await persistAnnotationSession({ note, source: 'save' });
            setSessionModalMode(null);
            setHistoryOpen(true);
        } catch (error) {
            console.warn('[ImageViewer2D] Failed to save annotation session:', error);
            setSessionError(error.message || 'Failed to save annotation session');
        } finally {
            setSessionSaving(false);
        }
    }, [persistAnnotationSession]);

    const handleStartNewSession = useCallback(async ({ note = '', saveBeforeClear = true } = {}) => {
        try {
            setSessionSaving(true);
            setSessionError('');
            const hasWork = annotations.length > 0 || measurements.length > 0 || implants2d.length > 0 || nerveLines2d.length > 0;
            if (saveBeforeClear && hasWork) {
                await persistAnnotationSession({ note, source: 'new-session' });
            }
            replaceAnnotationsState([]);
            replaceMeasurementsState([]);
            setImplants2d([]);
            setNerveLines2d([]);
            setSelectedImplant2dId(null);
            setImplant2dPlaceMode(false);
            setNerve2dTraceMode(false);
            setHistory2d(createImage2DHistory(image2dId));
            setPendingPoint(null);
            setMeasurementDragState(null);
            setPreviewPoint(null);
            setCalibrationDraft(null);
            setCalibrationDialog(null);
            setSnapshotOverlay(null);
            setAnnotateMode(false);
            setMeasureMode(false);
            setCalibrationMode(false);
            setSessionModalMode(null);
            setHistoryOpen(true);
            await refreshSnapshots();
        } catch (error) {
            console.warn('[ImageViewer2D] Failed to start new annotation session:', error);
            setSessionError(error.message || 'Failed to start new session');
        } finally {
            setSessionSaving(false);
        }
    }, [
        annotations.length,
        image2dId,
        implants2d.length,
        measurements.length,
        nerveLines2d.length,
        persistAnnotationSession,
        refreshSnapshots,
        replaceAnnotationsState,
        replaceMeasurementsState,
    ]);

    const handleRestoreAnnotationSession = useCallback((snapshot) => {
        const nextAnnotations = (snapshot?.annotations || []).map((annotation) => normalizeAnnotationForPersistence(annotation, {
            seriesUid,
            viewerType: '2d',
            sourceWidth: imageSize.width,
            sourceHeight: imageSize.height,
        }));
        const featureState = snapshot?.feature_state || snapshot?.featureState || {};
        replaceAnnotationsState(nextAnnotations);
        setSnapshotOverlay(null);
        replaceMeasurementsState(Array.isArray(featureState.measurements) ? featureState.measurements : []);
        if (Array.isArray(featureState.implants2d)) {
            setImplants2d(featureState.implants2d);
        } else {
            setImplants2d([]);
        }
        if (Array.isArray(featureState.nerveLines2d)) {
            setNerveLines2d(featureState.nerveLines2d);
        } else {
            setNerveLines2d([]);
        }
        setSelectedImplant2dId(null);
        setHistory2d(createImage2DHistory(image2dId));
        if (Number.isFinite(Number(featureState.zoom))) setZoom(Number(featureState.zoom));
        if (featureState.pan && Number.isFinite(Number(featureState.pan.x)) && Number.isFinite(Number(featureState.pan.y))) {
            setPan({ x: Number(featureState.pan.x), y: Number(featureState.pan.y) });
        }
        if (Number.isFinite(Number(featureState.calibration_factor))) {
            setCalibrationFactor(Number(featureState.calibration_factor));
        }
        setHistoryOpen(false);
    }, [image2dId, imageSize.height, imageSize.width, replaceAnnotationsState, replaceMeasurementsState, seriesUid]);

    const handleDeleteAnnotationSession = useCallback(async (snapshot) => {
        if (!snapshot?.id) return;
        try {
            if (snapshot.local) {
                deleteLocalAnnotationSession(sessionScope, snapshot.id);
            } else if (canUseBackendSessions) {
                await deleteAnnotationSnapshot(study.id, snapshot.id);
            }
            if (snapshotOverlay?.id === snapshot.id) {
                setSnapshotOverlay(null);
            }
            await refreshSnapshots();
        } catch (error) {
            console.warn('[ImageViewer2D] Failed to delete annotation session:', error);
        }
    }, [canUseBackendSessions, refreshSnapshots, sessionScope, snapshotOverlay?.id, study?.id]);

    const handleReviewAnnotation = useCallback(async (annotationId, reviewStatus, reviewerComment = '') => {
        if (!study?.id || !annotationId) return;
        const reviewedAt = new Date().toISOString();
        const localPatch = {
            review_status: reviewStatus,
            reviewed_at: reviewStatus === 'approved' || reviewStatus === 'rejected' ? reviewedAt : null,
            reviewer_comment: reviewerComment || null,
            confidence_score: reviewStatus === 'approved' ? 1 : reviewStatus === 'rejected' ? 0 : 0.7,
        };

        try {
            await annotationPersistence.flushPendingSave();
            await reviewStudyAnnotations(study.id, {
                annotationIds: [annotationId],
                reviewStatus,
                reviewerComment,
            });
            setReviewError('');
            pushAnnotationsState((current) => current.map((annotation) => (
                annotation.id === annotationId ? { ...annotation, ...localPatch } : annotation
            )));
        } catch (error) {
            setReviewError(`Status tinjauan belum tersimpan. ${error?.message || 'Periksa koneksi lalu coba lagi.'}`);
        }
    }, [annotationPersistence, pushAnnotationsState, study?.id]);

    const handleSubmitAnnotationsForReview = useCallback(async () => {
        if (!study?.id || !annotations.length) return;
        const reviewIssues = getAnnotationReviewIssues(annotations);
        if (reviewIssues.length > 0) {
            setReviewError(`Cannot submit yet. Fix ${reviewIssues.length} annotation(s): ${reviewIssues[0].errors.join(', ')}`);
            return;
        }
        setReviewError('');
        const ids = annotations.map((annotation) => annotation.id).filter(Boolean);
        try {
            await annotationPersistence.flushPendingSave();
            await reviewStudyAnnotations(study.id, {
                annotationIds: ids,
                seriesUid,
                viewerType: '2d',
                reviewStatus: 'submitted',
            });
            pushAnnotationsState((current) => current.map((annotation) => ({
                ...annotation,
                review_status: 'submitted',
                confidence_score: annotation.confidence_score ?? 0.7,
            })));
        } catch (error) {
            setReviewError(`Anotasi belum terkirim untuk ditinjau. ${error?.message || 'Periksa koneksi lalu coba lagi.'}`);
        }
    }, [annotationPersistence, annotations, pushAnnotationsState, seriesUid, study?.id]);

    useEffect(() => {
        if (historyOpen) {
            refreshSnapshots();
        }
    }, [historyOpen, refreshSnapshots]);

    const isComparison = comparisonPaneId !== null;
    const containerClasses = `relative flex h-full flex-col overflow-hidden bg-slate-950 text-slate-100 outline-none ${isComparison
        ? 'rounded-none border-none shadow-none'
        : 'rounded-3xl border border-slate-800 shadow-2xl'
        }`;

    return (
        <div ref={wrapperRef} tabIndex={0} className={containerClasses}>
            <div className="relative z-30 flex items-center justify-between gap-1.5 border-b border-slate-800 bg-slate-900/95 px-2.5 py-1.5 backdrop-blur-sm shrink-0">
                <div className="flex shrink-0 items-center gap-1.5 max-w-[190px] 2xl:max-w-[260px]">
                    {showBack && (
                        <button onClick={handleBack} className="shrink-0 rounded-lg bg-slate-800 p-1.5 text-white transition hover:bg-slate-700" title="Back">
                            <AppIcon name="ArrowLeft" size={16} />
                        </button>
                    )}
                    <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                            <h2
                                className="truncate text-xs font-semibold leading-tight text-white"
                                title={derivedCapture ? derivedCapture.title : seriesTitle}
                            >
                                {derivedCapture ? derivedCapture.title : seriesTitle}
                            </h2>
                            {derivedCapture && (
                                <span
                                    className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                        derivedCapture.capture_mode === 'mpr_native'
                                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                            : derivedCapture.capture_mode === 'xray_slab'
                                                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                                                : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                                    }`}
                                    title={derivedCapture.capture_mode === 'mpr_native'
                                        ? 'Native MPR slice crop — exact 3D XYZ coordinates'
                                        : 'Orthographic capture — physical mm scale is accurate on the capture plane'}
                                >
                                    {derivedCapture.capture_mode === 'mpr_native'
                                        ? 'MPR'
                                        : derivedCapture.capture_mode === 'xray_slab'
                                            ? 'X-Ray'
                                            : '3D'}
                                    {Number.isFinite(Number(derivedCapture?.provenance?.physical_width_mm))
                                        && Number.isFinite(Number(derivedCapture?.provenance?.physical_height_mm))
                                        ? ` • ${Number(derivedCapture.provenance.physical_width_mm).toFixed(0)}×${Number(derivedCapture.provenance.physical_height_mm).toFixed(0)}mm`
                                        : ''}
                                </span>
                            )}
                        </div>
                        <p className="truncate text-[11px] text-gray-500">
                            {derivedCapture
                                ? `${Number(derivedCapture.pixel_spacing_mm || 0).toFixed(4)} mm/px • WebP`
                                : `${modality} — 2D Image`}
                        </p>
                    </div>
                    {derivedCapture && typeof onReopenCaptureSource === 'function' && (
                        <button
                            type="button"
                            onClick={() => onReopenCaptureSource(derivedCapture)}
                            className="shrink-0 flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
                            title="Return to exact camera & state used for this capture"
                        >
                            <AppIcon name="Box" size={13} />
                            <span className="hidden xl:inline">{derivedCapture.capture_mode === 'mpr_native' ? 'MPR Slice' : '3D View'}</span>
                        </button>
                    )}
                    {derivedCapture?.case_id && typeof onOpenAnalysisCase === 'function' && (
                        <button
                            type="button"
                            onClick={() => onOpenAnalysisCase(derivedCapture.case_id)}
                            className="shrink-0 flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
                            title="Open linked Clinical Analysis Case & generate A4 PDF Report"
                        >
                            <AppIcon name="FileText" size={13} />
                            <span className="hidden xl:inline">Case</span>
                        </button>
                    )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                    <button onClick={zoomOut} className="rounded-lg bg-slate-800 p-1.5 text-gray-400 transition hover:bg-slate-700 hover:text-white" title="Zoom Out">
                        <AppIcon name="ZoomOut" size={15} />
                    </button>
                    <span className="w-10 text-center font-mono text-[11px] text-gray-400 tabular-nums">{Math.round(zoom * 100)}%</span>
                    <button onClick={zoomIn} className="rounded-lg bg-slate-800 p-1.5 text-gray-400 transition hover:bg-slate-700 hover:text-white" title="Zoom In">
                        <AppIcon name="ZoomIn" size={15} />
                    </button>
                    <button onClick={fitToScreen} className="rounded-lg bg-slate-800 p-1.5 text-gray-400 transition hover:bg-slate-700 hover:text-white" title="Fit to Viewport (F)">
                        <AppIcon name="Maximize" size={15} />
                    </button>
                    <button onClick={resetView} className="rounded-lg bg-slate-800 p-1.5 text-gray-400 transition hover:bg-slate-700 hover:text-white" title="Reset View & W/L (R)">
                        <AppIcon name="RotateCcw" size={14} />
                    </button>
                    {seriesInstances.length > 1 && (
                        <div className="ml-1 flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/80 px-2 py-1 font-mono text-[11px] text-slate-300">
                            <button
                                type="button"
                                onClick={() => setActiveInstanceIndex((current) => clamp(current - 1, 0, seriesInstances.length - 1))}
                                disabled={activeInstanceIndex <= 0}
                                className="rounded p-0.5 text-slate-400 transition hover:text-white disabled:opacity-30"
                                title="Previous image (↑ or [)"
                            >
                                <AppIcon name="ChevronLeft" size={14} />
                            </button>
                            <span className="tabular-nums">{activeInstanceIndex + 1}/{seriesInstances.length}</span>
                            <button
                                type="button"
                                onClick={() => setActiveInstanceIndex((current) => clamp(current + 1, 0, seriesInstances.length - 1))}
                                disabled={activeInstanceIndex >= seriesInstances.length - 1}
                                className="rounded p-0.5 text-slate-400 transition hover:text-white disabled:opacity-30"
                                title="Next image (↓ or ])"
                            >
                                <AppIcon name="ChevronRight" size={14} />
                            </button>
                        </div>
                    )}
                </div>

                <div className="flex items-center gap-1.5 flex-nowrap shrink-0">
                    {/* View Controls Group */}
                    <div className="flex items-center gap-0.5 bg-slate-900/60 p-0.5 rounded-lg border border-slate-800/80">
                        <button
                            onClick={() => setInverted((current) => !current)}
                            className={`rounded-lg p-1.5 text-xs transition ${inverted
                                ? 'border border-amber-500/40 bg-amber-500/20 text-amber-400'
                                : 'bg-transparent text-gray-400 hover:text-white'
                                }`}
                            title="Invert Colors (I)"
                        >
                            <AppIcon name="Contrast" size={15} />
                        </button>

                        <div className="relative" ref={enhancePopoverRef}>
                            <button
                                type="button"
                                onClick={() => setEnhancePopoverOpen((open) => !open)}
                                className={`flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                                    enhancementActive || enhancePopoverOpen
                                        ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-300'
                                        : 'bg-transparent text-gray-400 hover:text-white'
                                }`}
                                title="Clinical Enhancement (CLAHE / Sharpen)"
                            >
                                <AppIcon name={enhancementProcessing ? 'Loader2' : 'Sparkles'} size={14} className={enhancementProcessing ? 'animate-spin' : ''} />
                                <span className="hidden 2xl:inline">
                                    {enhancementActive
                                        ? (CLINICAL_2D_PRESETS[enhancementPreset]?.label || 'Enhanced')
                                        : 'Enhance'}
                                </span>
                            </button>

                            {enhancePopoverOpen && (
                                <div className="absolute right-0 top-full mt-2 w-72 rounded-xl border border-slate-700 bg-slate-950/95 p-3 shadow-2xl backdrop-blur-md z-50">
                                    <div className="mb-2.5 flex items-center justify-between">
                                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-200">
                                            Clinical Enhancement
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => selectEnhancementPreset('normal')}
                                            className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-slate-700 hover:text-white"
                                        >
                                            Reset
                                        </button>
                                    </div>

                                    <div className="mb-3 grid grid-cols-4 gap-1">
                                        {CLINICAL_2D_PRESET_LIST.map((preset) => {
                                            const active = enhancementPreset === preset.id;
                                            return (
                                                <button
                                                    key={preset.id}
                                                    type="button"
                                                    onClick={() => selectEnhancementPreset(preset.id)}
                                                    title={preset.description}
                                                    className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
                                                        active
                                                            ? 'bg-cyan-500 text-slate-950'
                                                            : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-600 hover:text-white'
                                                    }`}
                                                >
                                                    {preset.label}
                                                </button>
                                            );
                                        })}
                                    </div>

                                    <div className="space-y-2.5">
                                        <div>
                                            <div className="mb-1 flex items-center justify-between text-[10px]">
                                                <span className="text-slate-400">Local Contrast (CLAHE)</span>
                                                <span className="font-mono text-cyan-300 tabular-nums">
                                                    {Math.round(claheStrength * 100)}%
                                                </span>
                                            </div>
                                            <input
                                                type="range"
                                                min={0}
                                                max={100}
                                                step={5}
                                                value={Math.round(claheStrength * 100)}
                                                onChange={(e) => setClaheStrength(Number(e.target.value) / 100)}
                                                className="h-1.5 w-full cursor-pointer accent-cyan-400"
                                            />
                                        </div>

                                        <div>
                                            <div className="mb-1 flex items-center justify-between text-[10px]">
                                                <span className="text-slate-400">Edge Sharpen (Unsharp)</span>
                                                <span className="font-mono text-cyan-300 tabular-nums">
                                                    {Math.round(sharpenAmount * 100)}%
                                                </span>
                                            </div>
                                            <input
                                                type="range"
                                                min={0}
                                                max={150}
                                                step={5}
                                                value={Math.round(sharpenAmount * 100)}
                                                onChange={(e) => setSharpenAmount(Number(e.target.value) / 100)}
                                                className="h-1.5 w-full cursor-pointer accent-cyan-400"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        <button
                            type="button"
                            onClick={() => setLoupeActive((current) => {
                                if (current) setLoupePointer(null);
                                return !current;
                            })}
                            className={`flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                                loupeActive
                                    ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-300'
                                    : 'bg-transparent text-gray-400 hover:text-white'
                            }`}
                            title="Diagnostic Loupe 2×–4× (M)"
                        >
                            <AppIcon name="Search" size={14} />
                            <span className="hidden 2xl:inline">Loupe</span>
                        </button>

                        <div className="h-4 w-px bg-slate-800/90" />

                        <button
                            type="button"
                            onClick={() => setOrientation((o) => rotateOrientationCCW(o))}
                            className="rounded-lg p-1.5 text-gray-400 transition hover:bg-slate-800 hover:text-white"
                            title="Rotate 90° CCW"
                        >
                            <AppIcon name="RotateCcw" size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={() => setOrientation((o) => rotateOrientationCW(o))}
                            className="rounded-lg p-1.5 text-gray-400 transition hover:bg-slate-800 hover:text-white"
                            title="Rotate 90° CW"
                        >
                            <AppIcon name="RotateCw" size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={() => setOrientation((o) => toggleOrientationFlipH(o))}
                            className={`rounded-lg p-1.5 transition ${orientation.flipH
                                ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-300'
                                : 'text-gray-400 hover:bg-slate-800 hover:text-white'
                                }`}
                            title="Flip Horizontal"
                        >
                            <AppIcon name="FlipHorizontal" size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={() => setOrientation((o) => toggleOrientationFlipV(o))}
                            className={`rounded-lg p-1.5 transition ${orientation.flipV
                                ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-300'
                                : 'text-gray-400 hover:bg-slate-800 hover:text-white'
                                }`}
                            title="Flip Vertical"
                        >
                            <AppIcon name="FlipVertical" size={14} />
                        </button>
                    </div>



                    {/* Diagnostic Mode Tools Group */}
                    <div className="flex items-center gap-1">
                        <button
                            disabled={Boolean(study?.readOnly)}
                            onClick={() => {
                                if (study?.readOnly) return;
                                setMeasureMode((current) => {
                                    const next = !current;
                                    if (next) {
                                        setAnnotateMode(false);
                                        setCalibrationMode(false);
                                    }
                                    return next;
                                });
                                setPendingPoint(null);
                                setPendingPoints([]);
                                setCalibrationDraft(null);
                                setMeasurementDragState(null);
                                setPreviewPoint(null);
                            }}
                            className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 ${measureMode
                                ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-400'
                                : 'bg-slate-800 text-gray-400 hover:text-white'
                                }`}
                            title="Measurement Mode (Length, Angle, Perio %)"
                        >
                            <AppIcon name="Ruler" size={14} />
                            <span className="hidden 2xl:inline">Measure</span>
                        </button>

                        <button
                            disabled={Boolean(study?.readOnly)}
                            onClick={() => {
                                if (study?.readOnly) return;
                                setCalibrationMode((current) => !current);
                                setMeasureMode(false);
                                setAnnotateMode(false);
                                setPendingPoint(null);
                                setPendingPoints([]);
                                setCalibrationDraft(null);
                                setCalibrationError('');
                                setMeasurementDragState(null);
                                setPreviewPoint(null);
                            }}
                            className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 ${calibrationMode
                                ? 'border border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                                : calibrationMethod === 'manual'
                                    ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                                    : calibrationNeedsReview
                                        ? 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                                        : 'bg-slate-800 text-gray-400 hover:text-white'
                                }`}
                            title={calibrationMethod === 'manual'
                                ? `Manual Calibration active (${effectivePixelSpacing?.toFixed(3)} mm/px) — click to recalibrate`
                                : 'Manual calibration (draw reference line)'}
                        >
                            <AppIcon name="Gauge" size={14} />
                            <span className="hidden 2xl:inline">
                                {calibrationMethod === 'manual' ? 'Calibrated' : 'Calibrate'}
                            </span>
                        </button>

                        <button
                            disabled={Boolean(study?.readOnly)}
                            onClick={() => {
                                if (study?.readOnly) return;
                                setAnnotateMode((current) => {
                                    const next = !current;
                                    if (next) {
                                        setMeasureMode(false);
                                        setCalibrationMode(false);
                                        setAnnotationTool((currentTool) => currentTool === 'select' ? 'arrow' : currentTool);
                                        setPendingPoint(null);
                                        setCalibrationDraft(null);
                                        setMeasurementDragState(null);
                                        setPreviewPoint(null);
                                    }
                                    return next;
                                });
                            }}
                            className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 ${annotateMode
                                ? 'border border-rose-500/40 bg-rose-500/20 text-rose-300'
                                : 'bg-slate-800 text-gray-400 hover:text-white'
                                }`}
                            title="Annotation Mode"
                        >
                            <AppIcon name="Edit3" size={14} />
                            <span className="hidden xl:inline">Annotate</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setImplant2dBarOpen((v) => !v)}
                            className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium whitespace-nowrap transition ${implant2dBarOpen
                                ? 'border border-sky-500/40 bg-sky-500/20 text-sky-300'
                                : 'bg-slate-800 text-gray-400 hover:text-white'
                                }`}
                            title="2D Implant Simulation"
                        >
                            <AppIcon name="CircleDotDashed" size={14} />
                            <span className="hidden xl:inline">Implant</span>
                        </button>
                    </div>



                    <div className="h-4 w-px bg-slate-800" />

                    {/* Actions Group (Export, Tags, Session, New, Submit) */}
                    <div className="flex items-center gap-1">
                        <button onClick={captureScreenshot} className="rounded-lg bg-slate-800 p-1.5 text-gray-400 transition hover:bg-slate-700 hover:text-white" title="Save Screenshot">
                            <AppIcon name="Camera" size={14} />
                        </button>
                        {analysisCaseContext && onCaptureForCase && (
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => captureForAnalysisCase()}
                                    disabled={caseCaptureState === 'saving'}
                                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition ${caseCaptureState === 'saved' ? 'bg-emerald-500/20 text-emerald-300' : caseCaptureState === 'stale' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : caseCaptureState === 'error' ? 'bg-rose-500/20 text-rose-300' : 'bg-cyan-600 text-white hover:bg-cyan-500'}`}
                                    title={caseCaptureError || 'Simpan canonical render bersih dan beranotasi untuk PDF kasus'}
                                >
                                    <AppIcon name={caseCaptureState === 'saving' ? 'Loader2' : caseCaptureState === 'saved' ? 'Check' : caseCaptureState === 'stale' ? 'RefreshCw' : 'Camera'} size={14} className={caseCaptureState === 'saving' ? 'animate-spin' : ''} />
                                    <span>{caseCaptureState === 'saving' ? 'Menyimpan…' : caseCaptureState === 'saved' ? 'Siap untuk laporan' : caseCaptureState === 'stale' ? 'Perlu diperbarui' : caseCaptureState === 'error' ? 'Gagal — coba lagi' : 'Simpan Gambar Laporan'}</span>
                                </button>
                                {caseCaptureError && caseCaptureState === 'error' && (
                                    <span className="text-[10px] text-rose-300 font-medium px-2 py-1 rounded bg-rose-500/10 border border-rose-500/30 max-w-[200px] truncate" title={caseCaptureError}>
                                        {caseCaptureError}
                                    </span>
                                )}
                            </div>
                        )}

                        <Dropdown label="Export" icon="Download" labelClassName="hidden 2xl:inline">
                            <DropdownItem
                                label="Export Report"
                                icon="FileText"
                                onClick={() => setReportModalOpen(true)}
                            />
                            <DropdownItem
                                label="Export JSON"
                                icon="Braces"
                                onClick={handleExportAnnotationsJson}
                            />
                        </Dropdown>

                        {(annotations.length > 0 || measurements.length > 0 || implants2d.length > 0 || nerveLines2d.length > 0) && (
                            <button
                                type="button"
                                onClick={() => setClinicalTagsOpen((prev) => !prev)}
                                className={`flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold whitespace-nowrap transition ${
                                    clinicalTagsOpen
                                        ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                                        : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 hover:text-white'
                                }`}
                                title="Lihat semua Clinical Tags, temuan & spesifikasi implant"
                            >
                                <AppIcon name="Tags" size={14} />
                                <span className="hidden lg:inline">Tags</span>
                                <span className="rounded bg-slate-950/70 px-1 py-0.5 font-mono text-[10px] leading-none text-cyan-300">
                                    {annotations.length + implants2d.length}
                                </span>
                            </button>
                        )}

                        {(annotations.length > 0 || measurements.length > 0 || implants2d.length > 0 || nerveLines2d.length > 0) && !study?.readOnly && (
                            <Dropdown label="Session" icon="Package" labelClassName="hidden 2xl:inline">
                                <DropdownItem
                                    label="Save Session"
                                    icon="Save"
                                    onClick={() => { setSessionError(''); setSessionModalMode('save'); }}
                                />
                                <DropdownItem
                                    label="Submit for Review"
                                    icon="Send"
                                    onClick={handleSubmitAnnotationsForReview}
                                />
                            </Dropdown>
                        )}

                        {!study?.readOnly && (
                            <Dropdown label="New" icon="Plus" labelClassName="hidden 2xl:inline">
                                <DropdownItem
                                    label="New Session"
                                    icon="PlusCircle"
                                    onClick={() => { setSessionError(''); setSessionModalMode('new'); }}
                                />
                                <DropdownItem
                                    label="History"
                                    icon="History"
                                    onClick={() => setHistoryOpen(true)}
                                />
                            </Dropdown>
                        )}

                        <WorkstationSubmitButton
                            submission={dpjpSubmission}
                            onClick={onSubmitToDpjp}
                        />
                    </div>

                    <div className="h-4 w-px bg-slate-800" />

                    {/* System Controls Group (Fullscreen, Help) */}
                    <div className="flex items-center gap-0.5 bg-slate-900/60 p-0.5 rounded-lg border border-slate-800/80">
                        <button onClick={toggleFullscreen} className="rounded-lg bg-transparent p-1.5 text-gray-400 transition hover:bg-slate-800 hover:text-white" title={isFullscreen ? 'Exit Fullscreen (F)' : 'Enter Fullscreen (F)'}>
                            <AppIcon name={isFullscreen ? 'Minimize2' : 'Maximize2'} size={14} />
                        </button>
                        <ShortcutHelpButton shortcuts={IMAGE_VIEWER_SHORTCUTS} />
                    </div>

                    {allowSeriesSwitch && (
                        <>
                            <div className="h-5 w-px bg-slate-800" />
                            <button onClick={() => setShowSeriesPanel((prev) => !prev)} className="flex items-center gap-1 rounded-lg bg-purple-600 px-2 py-1.5 text-xs font-medium text-white whitespace-nowrap transition shadow-lg shadow-purple-600/20 hover:bg-purple-500">
                                <AppIcon name="Layers" size={14} />
                                <span className="hidden xl:inline">Series</span>
                            </button>
                        </>
                    )}
                </div>
            </div>

            {reviewError && (
                <div className="absolute left-1/2 top-20 z-[120] max-w-lg -translate-x-1/2 rounded-2xl border border-amber-500/30 bg-amber-500/15 px-4 py-3 text-sm text-amber-100 shadow-2xl backdrop-blur">
                    <div className="flex items-start gap-3">
                        <AppIcon name="AlertTriangle" size={16} className="mt-0.5 shrink-0 text-amber-300" />
                        <div className="flex-1">{reviewError}</div>
                        <button type="button" onClick={() => setReviewError('')} className="rounded-lg p-1 text-amber-200/70 hover:bg-amber-500/15 hover:text-white">
                            <AppIcon name="X" size={14} />
                        </button>
                    </div>
                </div>
            )}

            <div
                ref={containerRef}
                className="relative flex-1 select-none overflow-hidden bg-black"
                style={{ cursor: spacePanning || isDragging ? (isDragging ? 'grabbing' : 'grab') : (windowLevelDrag || annotateMode || measureMode || calibrationMode || loupeActive ? 'crosshair' : 'grab'), minHeight: '400px' }}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseLeave={() => {
                    setLoupePointer(null);
                    setCursorWorldXyz(null);
                }}
                onContextMenu={(event) => event.preventDefault()}
            >
                {!imageLoaded && !imageError && (
                    <div className="absolute inset-0 z-10 flex items-center justify-center">
                        <div className="flex flex-col items-center gap-4">
                            <AppIcon name="Loader2" size={40} className="animate-spin text-cyan-400" />
                            <p className="text-sm text-gray-400">Loading image...</p>
                        </div>
                    </div>
                )}

                {imageError && (
                    <div className="absolute inset-0 z-10 flex items-center justify-center">
                        <div className="rounded-2xl border border-red-500/20 bg-red-950/40 p-8 text-red-400">
                            <div className="flex flex-col items-center gap-4">
                                <AppIcon name="AlertCircle" size={48} />
                                <p className="text-lg font-semibold">Failed to Load Image</p>
                                <p className="text-sm text-gray-400">The 2D image could not be loaded from the server.</p>
                                <button
                                    onClick={() => {
                                        setImageError(false);
                                        setImageLoaded(false);
                                        setRetryCount((current) => current + 1);
                                    }}
                                    className="rounded-lg bg-red-600 px-5 py-2.5 font-medium text-white transition hover:bg-red-500"
                                >
                                    Retry
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                <div
                    className="absolute"
                    style={{
                        left: '50%',
                        top: '50%',
                        transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px) scale(${zoom}) ${buildOrientationCssTransform(orientation)}`.trim(),
                        transformOrigin: 'center center',
                        transition: 'none',
                        width: imageSize.width || undefined,
                        height: imageSize.height || undefined,
                        visibility: imageLoaded ? 'visible' : 'hidden',
                    }}
                >
                    <img
                        ref={imgRef}
                        src={displayedImageUrl}
                        crossOrigin="anonymous"
                        alt={seriesTitle}
                        draggable={false}
                        onLoad={(event) => {
                            setImageLoaded(true);
                            setImageError(false);
                            setImageSize({
                                width: event.currentTarget.naturalWidth,
                                height: event.currentTarget.naturalHeight,
                            });
                            window.requestAnimationFrame?.(syncImageBounds);
                        }}
                        onError={() => {
                            setImageLoaded(false);
                            setImageError(true);
                        }}
                        className="block"
                        style={{
                            maxWidth: 'none',
                            maxHeight: 'none',
                            filter: aiOverlayVisible ? 'none' : imageFilter,
                            imageRendering: zoom > 2 ? 'pixelated' : 'auto',
                            opacity: enhancementActive && enhancedCanvasReady && !aiOverlayVisible ? 0 : 1,
                        }}
                    />
                    <canvas
                        ref={enhancedCanvasRef}
                        className="pointer-events-none absolute inset-0 block"
                        style={{
                            width: imageSize.width || 0,
                            height: imageSize.height || 0,
                            display: enhancementActive && enhancedCanvasReady && !aiOverlayVisible ? 'block' : 'none',
                            filter: imageFilter,
                            imageRendering: zoom > 2 ? 'pixelated' : 'auto',
                        }}
                    />

                    {imageLoaded && imageSize.width > 0 && imageSize.height > 0 && (
                        <>
                            <svg
                                width={imageSize.width}
                                height={imageSize.height}
                                viewBox={`0 0 ${imageSize.width} ${imageSize.height}`}
                                className="absolute inset-0"
                                style={{ pointerEvents: !spacePanning && (measureMode || calibrationMode) ? 'auto' : 'none' }}
                                onPointerDown={handleMeasurementPointerDown}
                                onPointerMove={handleMeasurementPointerMove}
                                onPointerUp={handleMeasurementPointerUp}
                                onPointerLeave={() => {
                                    setPreviewPoint(pendingPoint || null);
                                }}
                            >
                                {measurements.map((measurement) => (
                                    <g key={measurement.id}>
                                        {(() => {
                                            const isSelected = measurement.id === selectedMeasurementId;
                                            const invZoom = 1 / Math.max(zoom, 0.1);
                                            const strokeWidth = Math.max((isSelected ? 1.75 : 1.15) * invZoom, 0.22);
                                            const handleRadius = Math.max((isSelected ? 3.4 : 2.6) * invZoom, 0.38);

                                            if (measurement.kind === 'angle' && Array.isArray(measurement.points) && measurement.points.length === 3) {
                                                const [p0, p1, p2] = measurement.points;
                                                const calc = computeThreePointAngle(p0, p1, p2);
                                                const arcR = calc.valid ? Math.max(12 * invZoom, Math.min(30 * invZoom, Math.min(calc.arm1Length, calc.arm2Length) * 0.32)) : 0;
                                                const ax1 = p1.x + Math.cos(calc.startAngle || 0) * arcR;
                                                const ay1 = p1.y + Math.sin(calc.startAngle || 0) * arcR;
                                                const ax2 = p1.x + Math.cos(calc.endAngle || 0) * arcR;
                                                const ay2 = p1.y + Math.sin(calc.endAngle || 0) * arcR;
                                                const sweepFlag = calc.sweepClockwise ? 1 : 0;
                                                return (
                                                    <>
                                                        <polyline
                                                            points={`${p0.x},${p0.y} ${p1.x},${p1.y} ${p2.x},${p2.y}`}
                                                            fill="none"
                                                            stroke="#38bdf8"
                                                            strokeWidth={strokeWidth}
                                                            strokeLinecap="round"
                                                            strokeLinejoin="round"
                                                        />
                                                        {calc.valid && arcR > 0 && (
                                                            <path
                                                                d={`M ${ax1} ${ay1} A ${arcR} ${arcR} 0 0 ${sweepFlag} ${ax2} ${ay2}`}
                                                                fill="none"
                                                                stroke="#38bdf8"
                                                                strokeWidth={Math.max(1.0 * invZoom, 0.2)}
                                                                opacity="0.85"
                                                            />
                                                        )}
                                                        {[p0, p1, p2].map((pt, idx) => (
                                                            <circle
                                                                key={idx}
                                                                cx={pt.x}
                                                                cy={pt.y}
                                                                r={handleRadius}
                                                                fill={idx === 1 ? '#f8fafc' : '#38bdf8'}
                                                                stroke={isSelected ? '#ffffff' : 'rgba(15, 23, 42, 0.8)'}
                                                                strokeWidth={Math.max(0.75 * invZoom, 0.15)}
                                                            />
                                                        ))}
                                                        {renderMeasurementLabel(measurement)}
                                                    </>
                                                );
                                            }

                                            if (measurement.kind === 'perio' && Array.isArray(measurement.points) && measurement.points.length === 3) {
                                                const [p0, p1, p2] = measurement.points;
                                                const perio = computePerioBoneLoss(p0, p1, p2, effectivePixelSpacing);
                                                return (
                                                    <>
                                                        <line
                                                            x1={p0.x}
                                                            y1={p0.y}
                                                            x2={p2.x}
                                                            y2={p2.y}
                                                            stroke="rgba(148, 163, 184, 0.9)"
                                                            strokeWidth={strokeWidth}
                                                            strokeDasharray={`${3.5 * invZoom} ${2.5 * invZoom}`}
                                                        />
                                                        {perio.projectedCrest && (
                                                            <>
                                                                <line
                                                                    x1={p0.x}
                                                                    y1={p0.y}
                                                                    x2={perio.projectedCrest.x}
                                                                    y2={perio.projectedCrest.y}
                                                                    stroke={perio.color}
                                                                    strokeWidth={strokeWidth * 1.6}
                                                                    strokeLinecap="round"
                                                                />
                                                                <line
                                                                    x1={p1.x}
                                                                    y1={p1.y}
                                                                    x2={perio.projectedCrest.x}
                                                                    y2={perio.projectedCrest.y}
                                                                    stroke={perio.color}
                                                                    strokeWidth={strokeWidth * 0.95}
                                                                    opacity="0.85"
                                                                />
                                                            </>
                                                        )}
                                                        {[p0, p1, p2].map((pt, idx) => (
                                                            <circle
                                                                key={idx}
                                                                cx={pt.x}
                                                                cy={pt.y}
                                                                r={handleRadius}
                                                                fill={idx === 1 ? perio.color : '#f8fafc'}
                                                                stroke={isSelected ? '#ffffff' : 'rgba(15, 23, 42, 0.85)'}
                                                                strokeWidth={Math.max(0.75 * invZoom, 0.15)}
                                                            />
                                                        ))}
                                                        {renderMeasurementLabel(measurement)}
                                                    </>
                                                );
                                            }

                                            if (!measurement.start || !measurement.end) return null;
                                            return (
                                                <>
                                                    <line
                                                        x1={measurement.start.x}
                                                        y1={measurement.start.y}
                                                        x2={measurement.end.x}
                                                        y2={measurement.end.y}
                                                        stroke={MEASUREMENT_COLOR}
                                                        strokeWidth={strokeWidth}
                                                        strokeLinecap="round"
                                                        opacity={isSelected ? 1 : 0.95}
                                                    />
                                                    <circle
                                                        cx={measurement.start.x}
                                                        cy={measurement.start.y}
                                                        r={handleRadius}
                                                        fill={MEASUREMENT_COLOR}
                                                        stroke={isSelected ? '#ffffff' : 'rgba(15, 23, 42, 0.75)'}
                                                        strokeWidth={Math.max(0.75 * invZoom, 0.15)}
                                                    />
                                                    <circle
                                                        cx={measurement.end.x}
                                                        cy={measurement.end.y}
                                                        r={handleRadius}
                                                        fill={MEASUREMENT_COLOR}
                                                        stroke={isSelected ? '#ffffff' : 'rgba(15, 23, 42, 0.75)'}
                                                        strokeWidth={Math.max(0.75 * invZoom, 0.15)}
                                                    />
                                                    {renderMeasurementLabel(measurement)}
                                                </>
                                            );
                                        })()}
                                    </g>
                                ))}

                                {pendingPoints.length > 0 && (() => {
                                    const invZoom = 1 / Math.max(zoom, 0.1);
                                    const color = measureTool === 'angle' ? '#38bdf8' : '#f59e0b';
                                    const livePts = previewPoint ? [...pendingPoints, previewPoint] : pendingPoints;
                                    return (
                                        <g>
                                            {livePts.length >= 2 && (
                                                <polyline
                                                    points={livePts.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                                                    fill="none"
                                                    stroke={color}
                                                    strokeWidth={Math.max(1.1 * invZoom, 0.2)}
                                                    strokeDasharray={`${4 * invZoom} ${3 * invZoom}`}
                                                    opacity="0.85"
                                                />
                                            )}
                                            {pendingPoints.map((pt, idx) => (
                                                <circle
                                                    key={idx}
                                                    cx={pt.x}
                                                    cy={pt.y}
                                                    r={Math.max(3.0 * invZoom, 0.4)}
                                                    fill={color}
                                                    stroke="#ffffff"
                                                    strokeWidth={Math.max(0.9 * invZoom, 0.15)}
                                                />
                                            ))}
                                            {livePts.length === 3 && renderMeasurementLabel({
                                                id: 'three-point-preview',
                                                kind: measureTool,
                                                points: livePts,
                                            }, { preview: true })}
                                        </g>
                                    );
                                })()}

                                {previewMeasurement && (
                                    <>
                                        <line
                                            x1={previewMeasurement.start.x}
                                            y1={previewMeasurement.start.y}
                                            x2={previewMeasurement.end.x}
                                            y2={previewMeasurement.end.y}
                                            stroke={MEASUREMENT_COLOR}
                                            strokeWidth={Math.max(1 / Math.max(zoom, 0.1), 0.18)}
                                            strokeLinecap="round"
                                            strokeDasharray={`${4 / Math.max(zoom, 0.1)} ${4 / Math.max(zoom, 0.1)}`}
                                            opacity="0.75"
                                        />
                                        {renderMeasurementLabel(previewMeasurement, { preview: true })}
                                    </>
                                )}

                                {pendingPoint && (
                                    <circle
                                        cx={pendingPoint.x}
                                        cy={pendingPoint.y}
                                        r={Math.max(2.9 / Math.max(zoom, 0.1), 0.38)}
                                        fill={MEASUREMENT_COLOR}
                                        stroke="#ffffff"
                                        strokeWidth={Math.max(1 / Math.max(zoom, 0.1), 0.15)}
                                    />
                                )}
                                {calibrationDraft && (
                                    <circle
                                        cx={calibrationDraft.x}
                                        cy={calibrationDraft.y}
                                        r={Math.max(3.2 / Math.max(zoom, 0.1), 0.4)}
                                        fill="#22c55e"
                                        stroke="#ffffff"
                                        strokeWidth={Math.max(1 / Math.max(zoom, 0.1), 0.15)}
                                    />
                                )}
                            </svg>
                            <RadiographImplant2DOverlay
                                imageWidth={imageSize.width}
                                imageHeight={imageSize.height}
                                calibration={calibration2d}
                                implants2d={implants2d}
                                nerveLines2d={nerveLines2d}
                                selectedImplantId={selectedImplant2dId}
                                showSafetyEnvelope={implant2dSafetyVisible}
                                orientation={orientation}
                                readOnly={is2DPlanReadOnly}
                                onSelectImplant={setSelectedImplant2dId}
                                onDragStart={handleImplant2DDragStart}
                                onUpdateImplant={handleUpdateImplant2D}
                            />
                            {!is2DPlanReadOnly && (implant2dPlaceMode || nerve2dTraceMode) && (
                                <div
                                    className="absolute inset-0 z-30 cursor-crosshair"
                                    onPointerDown={(e) => {
                                        e.stopPropagation();
                                        const rect = e.currentTarget.getBoundingClientRect();
                                        if (!rect.width || !rect.height) return;
                                        const point = displayToImageNormalized({
                                            x: (e.clientX - rect.left) / rect.width,
                                            y: (e.clientY - rect.top) / rect.height,
                                        }, orientation);
                                        const px = point.x * imageSize.width;
                                        const py = point.y * imageSize.height;
                                        if (implant2dPlaceMode) {
                                            const nextImp = createImage2DImplantRecord({
                                                imageId: image2dId,
                                                positionPx: [px, py],
                                                geometryType: implant2dGeometryType,
                                                diameterMm: implant2dDiameter,
                                                lengthMm: implant2dLength,
                                                attachments: implant2dAttachment !== 'none' ? { [implant2dAttachment]: true } : {},
                                                calibrationId: calibration2d.calibrationId,
                                                isCalibrated: calibration2d.isCalibrated,
                                            });
                                            commit2DPlanChange([...implants2d, nextImp], nerveLines2d);
                                            setSelectedImplant2dId(nextImp.id);
                                            setImplant2dPlaceMode(false);
                                        } else if (nerve2dTraceMode) {
                                            const activeLine = nerveLines2d[0] || createImage2DNerveLine({ imageId: image2dId, pointsPx: [] });
                                            const updatedLine = { ...activeLine, pointsPx: [...activeLine.pointsPx, [px, py]] };
                                            commit2DPlanChange(implants2d, [updatedLine, ...nerveLines2d.slice(1)]);
                                        }
                                    }}
                                />
                            )}
                        </>
                    )}
                </div>

                {/* Floating AI Analyze button — gated behind DeepDental AI feature flag */}
                {deepDentalAiEnabled && (
                    <div className="pointer-events-none absolute left-3 top-3 z-[75]" onPointerDown={(e) => e.stopPropagation()}>
                        <button
                            type="button"
                            onClick={() => {
                                if (aiAnalysis || aiAnalysisError || isAiAnalyzing) {
                                    setAiPanelOpen(true);
                                    return;
                                }
                                handleAiAnalyze();
                            }}
                            disabled={!imageLoaded}
                            className={`pointer-events-auto flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold shadow-lg backdrop-blur-sm transition disabled:cursor-not-allowed disabled:opacity-40 ${aiAnalysis
                                ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-200 shadow-emerald-900/30'
                                : isAiAnalyzing
                                    ? 'border-cyan-500/40 bg-cyan-500/20 text-cyan-200 shadow-cyan-900/30'
                                    : 'border-cyan-500/30 bg-slate-950/80 text-cyan-200 hover:bg-cyan-500/15 shadow-black/40'
                                }`}
                            title="Run DeepDental detection and clinical reasoning"
                        >
                            <AppIcon name={isAiAnalyzing ? 'Loader2' : aiAnalysis ? 'ScanSearch' : 'Brain'} size={14} className={isAiAnalyzing ? 'animate-spin' : ''} />
                            <span>{isAiAnalyzing ? 'Analyzing…' : aiAnalysis ? 'AI Analyzed' : 'AI Analyze'}</span>
                        </button>
                    </div>
                )}

                {imageLoaded && imageSize.width > 0 && imageSize.height > 0 && viewportSize.width > 0 && viewportSize.height > 0 && (
                    <>
                        {snapshotOverlay?.annotations?.length > 0 && (
                            <AnnotationCanvas
                                width={viewportSize.width}
                                height={viewportSize.height}
                                sourceWidth={imageSize.width}
                                sourceHeight={imageSize.height}
                                zoom={zoom}
                                pan={pan}
                                viewportSize={viewportSize}
                                imageBounds={imageBounds}
                                orientation={orientation}
                                active={false}
                                tool="select"
                                annotations={snapshotOverlay.annotations.map((annotation) => ({
                                    ...annotation,
                                    color: '#22c55e',
                                    displayOpacity: 0.5,
                                }))}
                                onChange={() => { }}
                                className="absolute inset-0 z-[65]"
                                hideSurface={true}
                            />
                        )}
                        <AnnotationCanvas
                            width={viewportSize.width}
                            height={viewportSize.height}
                            sourceWidth={imageSize.width}
                            sourceHeight={imageSize.height}
                            zoom={zoom}
                            pan={pan}
                            viewportSize={viewportSize}
                            imageBounds={imageBounds}
                            orientation={orientation}
                            active={annotateMode && !spacePanning}
                            tool={annotationTool}
                            annotations={annotations}
                            onChange={pushAnnotationsState}
                            activeToothContext={activeToothContext}
                            reviewMode={reviewMode}
                            onReviewAnnotation={handleReviewAnnotation}
                            pixelSpacing={effectivePixelSpacing}
                            className="absolute inset-0 z-[70]"
                            hideSurface={true}
                        />
                    </>
                )}

                {imageLoaded && (windowLevelDrag || wlHudVisible) && (
                    <div className="pointer-events-none absolute left-1/2 top-4 z-[85] -translate-x-1/2 rounded-full border border-amber-400/40 bg-slate-950/90 px-4 py-1.5 font-mono text-xs font-semibold text-white shadow-2xl backdrop-blur">
                        W: {windowWidth.toFixed(2)}&nbsp;&nbsp;L: {windowCenter.toFixed(2)}{inverted ? ' • INV' : ''}
                    </div>
                )}

                {imageLoaded && loupeActive && (
                    <div
                        className="absolute left-1/2 top-3 z-[88] flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-cyan-500/40 bg-slate-950/92 px-3 py-1 text-[11px] text-slate-200 shadow-xl backdrop-blur-md"
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <span className="font-mono font-semibold text-cyan-300">LOUPE</span>
                        {[2, 3, 4].map((mag) => (
                            <button
                                key={mag}
                                type="button"
                                onClick={() => setLoupeMagnification(mag)}
                                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold transition ${
                                    loupeMagnification === mag
                                        ? 'bg-cyan-500 text-slate-950'
                                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
                                }`}
                            >
                                {mag}×
                            </button>
                        ))}
                        <div className="mx-0.5 h-3.5 w-px bg-slate-700" />
                        <button
                            type="button"
                            onClick={() => setLoupeLocalInvert((v) => !v)}
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                                loupeLocalInvert
                                    ? 'bg-amber-500/25 text-amber-300 border border-amber-400/40'
                                    : 'bg-slate-800 text-slate-300 hover:text-white'
                            }`}
                        >
                            Invert
                        </button>
                        <button
                            type="button"
                            onClick={() => setLoupeLocalSharpen((v) => !v)}
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                                loupeLocalSharpen
                                    ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                                    : 'bg-slate-800 text-slate-300 hover:text-white'
                            }`}
                        >
                            Sharpen
                        </button>
                        <button
                            type="button"
                            onClick={() => { setLoupeActive(false); setLoupePointer(null); }}
                            className="ml-0.5 rounded-full p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                            title="Close Loupe (M)"
                        >
                            <AppIcon name="X" size={12} />
                        </button>
                    </div>
                )}

                {imageLoaded && !isIdentityOrientation(orientation) && (
                    <div className="pointer-events-none absolute right-4 top-3 z-[80] rounded-lg border border-cyan-500/35 bg-slate-950/88 px-2.5 py-1 font-mono text-[10px] font-semibold text-cyan-300 backdrop-blur-sm">
                        {[
                            orientation.rotation ? `${orientation.rotation}°` : null,
                            orientation.flipH ? 'FLIP-H' : null,
                            orientation.flipV ? 'FLIP-V' : null,
                        ].filter(Boolean).join(' • ')}
                    </div>
                )}

                {imageLoaded && loupeActive && loupePointer && !isDragging && !windowLevelDrag && (
                    <div
                        className="pointer-events-none absolute z-[92] overflow-hidden rounded-full border-2 border-cyan-400/85 bg-slate-950 shadow-[0_12px_40px_rgba(0,0,0,0.85)]"
                        style={{
                            width: 184,
                            height: 184,
                            left: Math.max(8, Math.min((viewportSize.width || 400) - 192, loupePointer.viewportX - 92)),
                            top: Math.max(8, Math.min((viewportSize.height || 400) - 192, loupePointer.viewportY - 92)),
                        }}
                    >
                        <canvas ref={loupeCanvasRef} width={184} height={184} className="block h-full w-full" />
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                            <div className="h-3.5 w-px bg-cyan-400/75" />
                            <div className="absolute h-px w-3.5 bg-cyan-400/75" />
                        </div>
                        <div className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded-full bg-slate-950/85 px-2 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                            {loupeMagnification}×{loupeLocalInvert ? ' INV' : ''}{loupeLocalSharpen ? ' SHP' : ''}
                        </div>
                    </div>
                )}

                {imageLoaded && measureMode && !study?.readOnly && (
                    <div
                        className="absolute bottom-4 left-1/2 z-[88] flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-slate-700/90 bg-slate-950/92 px-3 py-1.5 text-xs text-slate-200 shadow-2xl backdrop-blur-md"
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        {[
                            { id: 'distance', label: 'Length', hint: '2-pt distance' },
                            { id: 'angle', label: 'Angle (3-pt)', hint: 'Arm 1 → Vertex → Arm 2' },
                            { id: 'perio', label: 'Perio % (3-pt)', hint: 'CEJ → Bone Crest → Root Apex' },
                        ].map((item) => (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                    setMeasureTool(item.id);
                                    setPendingPoint(null);
                                    setPendingPoints([]);
                                    setPreviewPoint(null);
                                }}
                                title={item.hint}
                                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                                    measureTool === item.id
                                        ? 'bg-cyan-500 text-slate-950'
                                        : 'bg-slate-800/90 text-slate-300 hover:bg-slate-700 hover:text-white'
                                }`}
                            >
                                {item.label}
                            </button>
                        ))}
                        {(measureTool === 'angle' || measureTool === 'perio') && (
                            <span className="ml-1 hidden font-mono text-[10px] text-cyan-300 sm:inline">
                                {measureTool === 'angle'
                                    ? (pendingPoints.length === 0 ? '1/3 Arm 1' : pendingPoints.length === 1 ? '2/3 Vertex' : '3/3 Arm 2')
                                    : (pendingPoints.length === 0 ? '1/3 CEJ' : pendingPoints.length === 1 ? '2/3 Bone Crest' : '3/3 Root Apex')}
                            </span>
                        )}
                        {measurements.length > 0 && (
                            <>
                                <div className="mx-0.5 h-4 w-px bg-slate-700" />
                                <button
                                    type="button"
                                    onClick={handleClearMeasurements}
                                    className="rounded-full px-2 py-1 text-[10px] font-medium text-rose-300 hover:bg-rose-500/15"
                                    title="Clear all measurements"
                                >
                                    Clear
                                </button>
                            </>
                        )}
                    </div>
                )}

                {imageLoaded && (
                    <div className="pointer-events-none absolute bottom-4 left-4 z-[75]">
                        {screenScaleBar.calibrated ? (
                            <div className="flex flex-col items-start gap-1 rounded-lg border border-slate-700/80 bg-slate-950/85 px-2.5 py-1.5 backdrop-blur-sm">
                                <span className="font-mono text-[11px] font-bold leading-none text-white tabular-nums">
                                    {screenScaleBar.label}
                                </span>
                                <div className="flex items-center">
                                    <div className="h-2 w-[2px] bg-white" />
                                    <div className="h-[2px] bg-white" style={{ width: `${screenScaleBar.lengthPx}px` }} />
                                    <div className="h-2 w-[2px] bg-white" />
                                </div>
                            </div>
                        ) : (
                            <div className="rounded-lg border border-amber-500/35 bg-slate-950/85 px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-300 backdrop-blur-sm">
                                {screenScaleBar.badgeLabel}
                            </div>
                        )}
                    </div>
                )}

                {imageLoaded && (measureMode || annotateMode) && (
                    <div
                        className="absolute bottom-16 left-1/2 -translate-x-1/2 z-[80] flex items-center gap-1.5 p-2 bg-slate-950/90 border border-slate-800 rounded-2xl shadow-2xl backdrop-blur-md"
                        onPointerDown={(e) => e.stopPropagation()}
                        onPointerMove={(e) => e.stopPropagation()}
                        onPointerUp={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onMouseMove={(e) => e.stopPropagation()}
                        onMouseUp={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                        onWheel={(e) => e.stopPropagation()}
                    >
                        {measureMode && (
                            <div className="flex items-center gap-1">
                                <span className="rounded-xl border border-cyan-500/30 bg-cyan-500/15 px-3 py-1.5 text-[11px] font-bold text-cyan-200">
                                    Distance
                                </span>
                                <button
                                    type="button"
                                    onClick={handleUndoMeasurement}
                                    disabled={!pendingPoint && measurementsUndoCount === 0}
                                    className="rounded-md bg-slate-800 p-1.5 text-gray-400 transition hover:bg-slate-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-slate-800 disabled:hover:text-gray-400"
                                    title="Undo Measurement"
                                >
                                    <AppIcon name="Undo2" size={15} />
                                </button>
                                <button
                                    type="button"
                                    onClick={handleRedoMeasurement}
                                    disabled={measurementsRedoCount === 0}
                                    className="rounded-md bg-slate-800 p-1.5 text-gray-400 transition hover:bg-slate-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-slate-800 disabled:hover:text-gray-400"
                                    title="Redo Measurement"
                                >
                                    <AppIcon name="Redo2" size={15} />
                                </button>
                                <button
                                    type="button"
                                    onClick={handleClearMeasurements}
                                    className="rounded-md bg-slate-800 p-1.5 text-gray-400 transition hover:bg-slate-700 hover:text-white"
                                    title="Clear Measurements"
                                >
                                    <AppIcon name="Trash2" size={15} />
                                </button>
                            </div>
                        )}

                        {annotateMode && (
                            <div className="flex items-center gap-1.5">
                                {[
                                    ['select', 'MousePointer2', 'Select'],
                                    ['arrow', 'ArrowRight', 'Arrow'],
                                    ['circle', 'Circle', 'Circle'],
                                    ['freehand', 'PenLine', 'Surface'],
                                    ['brush', 'Paintbrush', 'Brush'],
                                    ['text', 'Type', 'Text'],
                                ].map(([toolName, iconName, label]) => (
                                    <button
                                        key={toolName}
                                        type="button"
                                        onClick={() => setAnnotationTool(toolName)}
                                        className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition ${annotationTool === toolName
                                            ? 'border border-rose-500/40 bg-rose-500/20 text-rose-200'
                                            : 'bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-white'
                                            }`}
                                        title={`${label} annotation`}
                                    >
                                        <AppIcon name={iconName} size={14} />
                                        <span>{label}</span>
                                    </button>
                                ))}

                                <div className="mx-1 h-5 w-px bg-slate-800" />

                                <button
                                    type="button"
                                    onClick={handleUndoAnnotation}
                                    disabled={annotationsUndoCount === 0}
                                    className="rounded-xl bg-slate-800 p-1.5 text-slate-400 transition hover:bg-slate-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-slate-800 disabled:hover:text-slate-400"
                                    title="Undo last annotation"
                                >
                                    <AppIcon name="Undo2" size={15} />
                                </button>
                                <button
                                    type="button"
                                    onClick={handleRedoAnnotation}
                                    disabled={annotationsRedoCount === 0}
                                    className="rounded-xl bg-slate-800 p-1.5 text-slate-400 transition hover:bg-slate-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-slate-800 disabled:hover:text-slate-400"
                                    title="Redo last annotation"
                                >
                                    <AppIcon name="Redo2" size={15} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => pushAnnotationsState([])}
                                    className="relative rounded-xl bg-slate-800 p-1.5 text-slate-400 transition hover:bg-rose-900/60 hover:text-rose-200"
                                    title="Clear annotations"
                                >
                                    <AppIcon name="Trash2" size={15} />
                                    {annotations.length > 0 && (
                                        <span className="absolute -right-1 -top-1 min-w-[14px] rounded-full bg-rose-500 px-1 text-center text-[9px] font-bold leading-[14px] text-white">
                                            {annotations.length > 99 ? '99+' : annotations.length}
                                        </span>
                                    )}
                                </button>

                                {annotationPersistence.saving && (
                                    <span className="px-2 text-[10px] font-mono uppercase tracking-wider text-cyan-300">Saving</span>
                                )}
                                {annotationPersistence.error && (
                                    <span className="px-2 text-[10px] font-mono uppercase tracking-wider text-amber-300" title={annotationPersistence.error.message || 'Backend save failed; local cache is active'}>
                                        Local
                                    </span>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {imageLoaded && (
                    <div className="absolute right-3 top-3 z-20">
                        <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/15 px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-indigo-400 backdrop-blur-sm">
                            {modality} — {seriesTitle}
                            {inverted ? ' (Inv)' : ''}
                        </div>
                    </div>
                )}

                {imageLoaded && (
                    <div className="absolute left-1/2 top-4 z-30 -translate-x-1/2">
                        {windowLevelDrag && (
                            <div className="rounded-full border border-amber-400/40 bg-slate-950/90 px-4 py-2 font-mono text-xs font-semibold text-white shadow-2xl backdrop-blur">
                                W: {windowWidth.toFixed(3)}&nbsp;&nbsp;L: {windowCenter.toFixed(3)}
                            </div>
                        )}
                    </div>
                )}

                {imageLoaded && (
                    <div className="absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-full border border-white/10 bg-black/60 px-5 py-2 text-[11px] text-white shadow-2xl backdrop-blur-md">
                        <span className="flex items-center gap-3">
                            <span className="text-gray-400">
                                {windowLevelDrag ? 'Right-drag: Window/Level' : calibrationMode ? 'Click two points: Calibrate' : annotateMode ? 'Drag/Click: Annotate' : measureMode ? 'Click/drag: Measure • Drag handles: Edit' : 'Drag: Pan'}
                            </span>
                            <span className="text-white/20">{'\u2022'}</span>
                            <span className="text-gray-400">Scroll: Zoom</span>
                            <span className="text-white/20">{'\u2022'}</span>
                            <span className="text-cyan-400/80">Zoom: {Math.round(zoom * 100)}%</span>
                            <span className="text-white/20">{'\u2022'}</span>
                            <span className="text-amber-300/90">W/L: {windowWidth.toFixed(3)} / {windowCenter.toFixed(3)}</span>
                            <span className="text-white/20">{'\u2022'}</span>
                            <span className={calibrationInfo.isCalibrated ? 'text-emerald-300/90' : 'text-amber-300/90'}>
                                {calibrationMethod === 'manual'
                                    ? `Calibrated (Manual${calibrationRefLabel ? ` • ${calibrationRefLabel}` : ''} • ${effectivePixelSpacing.toFixed(3)} mm/px)`
                                    : calibrationMethod === 'dicom_header'
                                        ? `DICOM Calibrated (${effectivePixelSpacing.toFixed(3)} mm/px)`
                                        : 'Uncalibrated (px)'}
                            </span>
                        </span>
                    </div>
                )}

                {calibrationDialog && (() => {
                    const knownMm = Number.parseFloat(calibrationLengthInput);
                    const previewCal = computeCalibratedPixelSpacing({
                        start: calibrationDialog.start,
                        end: calibrationDialog.end,
                        referenceLengthMm: knownMm,
                    });
                    const activePreset = CALIBRATION_REFERENCE_PRESETS.find((p) => p.id === calibrationPresetId);
                    const resolvedRefLabel = activePreset && activePreset.id !== 'custom'
                        ? activePreset.shortLabel
                        : (Number.isFinite(knownMm) && knownMm > 0 ? `${knownMm} mm Custom` : 'Manual');
                    return (
                        <div className="absolute inset-0 z-[90] flex items-center justify-center bg-black/50 backdrop-blur-sm">
                            <div className="w-[360px] rounded-2xl border border-emerald-500/30 bg-slate-950 p-4 text-white shadow-2xl">
                                <div className="mb-2 flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <AppIcon name="Gauge" size={16} className="text-emerald-300" />
                                        <h3 className="text-sm font-semibold">2D Clinical Calibration</h3>
                                    </div>
                                    <span className="font-mono text-[11px] text-slate-400">
                                        {previewCal.pixelLength?.toFixed(1) || '0'} px
                                    </span>
                                </div>
                                <p className="mb-2.5 text-xs text-slate-400">
                                    Select a clinical reference or enter the known length (mm):
                                </p>
                                <div className="mb-3 flex flex-wrap gap-1.5">
                                    {CALIBRATION_REFERENCE_PRESETS.map((preset) => (
                                        <button
                                            key={preset.id}
                                            type="button"
                                            onClick={() => {
                                                setCalibrationPresetId(preset.id);
                                                if (preset.lengthMm != null) {
                                                    setCalibrationLengthInput(String(preset.lengthMm));
                                                }
                                                setCalibrationError('');
                                            }}
                                            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                                                calibrationPresetId === preset.id
                                                    ? 'bg-emerald-500 text-slate-950'
                                                    : 'border border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500 hover:text-white'
                                            }`}
                                        >
                                            {preset.shortLabel}
                                        </button>
                                    ))}
                                </div>
                                <div className="mb-2 flex items-center gap-2">
                                    <input
                                        type="number"
                                        min="0.1"
                                        step="0.1"
                                        value={calibrationLengthInput}
                                        onChange={(event) => {
                                            setCalibrationLengthInput(event.target.value);
                                            setCalibrationPresetId('custom');
                                            setCalibrationError('');
                                        }}
                                        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-sm text-white outline-none focus:border-emerald-400"
                                    />
                                    <span className="font-mono text-xs text-slate-400">mm</span>
                                </div>
                                {previewCal.valid ? (
                                    <div className="mb-3 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 font-mono text-[11px] text-emerald-300">
                                        Scale: {previewCal.mmPerPixel.toFixed(4)} mm/px ({resolvedRefLabel})
                                    </div>
                                ) : (
                                    <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-300">
                                        {previewCal.error}
                                    </div>
                                )}
                                {calibrationError && (
                                    <div className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-300">
                                        {calibrationError}
                                    </div>
                                )}
                                <div className="flex items-center justify-between gap-2">
                                    {calibrationMethod === 'manual' ? (
                                        <button
                                            type="button"
                                            disabled={calibrationSaving}
                                            onClick={async () => {
                                                const ok = await persistSeriesCalibration({ mmPerPixel: null });
                                                if (ok) {
                                                    setCalibrationFactor(null);
                                                    setCalibrationRefLabel(null);
                                                    setCalibrationDialog(null);
                                                }
                                            }}
                                            className="rounded-lg border border-rose-500/30 px-2.5 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/15 disabled:opacity-40"
                                        >
                                            Clear Calibration
                                        </button>
                                    ) : <span />}
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setCalibrationDialog(null)}
                                            className="rounded-lg px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            type="button"
                                            disabled={!previewCal.valid || calibrationSaving}
                                            onClick={async () => {
                                                if (!previewCal.valid) return;
                                                const ok = await persistSeriesCalibration({
                                                    mmPerPixel: previewCal.mmPerPixel,
                                                    referenceLabel: resolvedRefLabel,
                                                    referenceLengthMm: knownMm,
                                                });
                                                if (ok) {
                                                    setCalibrationFactor(previewCal.mmPerPixel);
                                                    setCalibrationRefLabel(resolvedRefLabel);
                                                    setCalibrationDialog(null);
                                                }
                                            }}
                                            className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                                        >
                                            {calibrationSaving ? 'Saving…' : 'Apply & Save'}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    );
                })()}

                {deepDentalAiEnabled && (
                    <XCoreAiAnalysisPanel
                        visible={aiPanelOpen}
                        findings={aiAnalysis}
                        loading={isAiAnalyzing}
                        error={aiAnalysisError}
                        overlayVisible={aiOverlayVisible}
                        onClose={handleCloseAiPanel}
                        onRetry={handleAiAnalyze}
                        onCancel={handleCloseAiPanel}
                        onToggleOverlay={() => setAiOverlayVisible((current) => !current)}
                    />
                )}

                <AnnotationHistoryPanel
                    visible={historyOpen}
                    snapshots={snapshots}
                    loading={snapshotsLoading}
                    selectedSnapshotId={snapshotOverlay?.id || ''}
                    onClose={() => setHistoryOpen(false)}
                    onRefresh={refreshSnapshots}
                    onSelectSnapshot={(snapshot) => setSnapshotOverlay(snapshot)}
                    onRestoreSnapshot={handleRestoreAnnotationSession}
                    onDeleteSnapshot={handleDeleteAnnotationSession}
                    onNewSession={() => {
                        setSessionError('');
                        setSessionModalMode('new');
                    }}
                    onClearOverlay={() => setSnapshotOverlay(null)}
                />

                <AnnotationSessionModal
                    visible={Boolean(sessionModalMode)}
                    mode={sessionModalMode || 'save'}
                    annotationCount={annotations.length}
                    measurementCount={measurements.length}
                    implantCount={implants2d.length}
                    nerveCount={nerveLines2d.length}
                    loading={sessionSaving}
                    error={sessionError}
                    onClose={() => {
                        if (!sessionSaving) {
                            setSessionModalMode(null);
                            setSessionError('');
                        }
                    }}
                    onConfirm={sessionModalMode === 'new' ? handleStartNewSession : handleSaveAnnotationSession}
                />

                <ReportExportModal
                    visible={reportModalOpen}
                    onClose={() => setReportModalOpen(false)}
                    onConfirm={handleExportReport}
                    initialValues={reportInitialValues}
                    exporting={exportingReport}
                    clinicName={clinicName}
                />

                {imageLoaded && derivedCapture && Array.isArray(cursorWorldXyz) && cursorWorldXyz.length === 3 && (
                    <div className="pointer-events-none absolute bottom-4 right-4 z-[78] rounded-lg border border-cyan-500/35 bg-slate-950/90 px-3 py-1.5 font-mono text-[11px] font-semibold text-cyan-200 shadow-xl backdrop-blur-sm tabular-nums">
                        X: {cursorWorldXyz[0] >= 0 ? '+' : ''}{cursorWorldXyz[0].toFixed(1)}&nbsp;&nbsp;
                        Y: {cursorWorldXyz[1] >= 0 ? '+' : ''}{cursorWorldXyz[1].toFixed(1)}&nbsp;&nbsp;
                        Z: {cursorWorldXyz[2] >= 0 ? '+' : ''}{cursorWorldXyz[2].toFixed(1)} mm
                        <span className="ml-2 text-[9px] uppercase tracking-wider text-slate-400">
                            {derivedCapture.capture_mode === 'mpr_native' ? 'Exact' : 'Planar'}
                        </span>
                    </div>
                )}

                {clinicalTagsOpen && (
                    <aside
                        data-xcore-ui="true"
                        aria-label="Clinical Tags Inspector"
                        onPointerDown={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onWheel={(e) => e.stopPropagation()}
                        className="absolute bottom-0 right-0 top-0 z-[82] flex w-[340px] flex-col border-l border-slate-800 bg-slate-950 text-slate-100"
                    >
                        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
                            <div>
                                <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">
                                    Clinical Tags &amp; Findings
                                </div>
                                <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                                    {annotations.length} tags · {implants2d.length} implants · {measurements.length} meas
                                    {study?.readOnly ? ' · READ-ONLY' : ''}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setClinicalTagsOpen(false)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                            >
                                <AppIcon name="X" size={16} />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
                            <div>
                                <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    Clinical Tags ({annotations.length})
                                </div>
                                {annotations.length === 0 ? (
                                    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-xs text-slate-500">
                                        Belum ada clinical tag pada citra ini.
                                    </div>
                                ) : (
                                    <div className="space-y-2">
                                        {annotations.map((ann, idx) => {
                                            const meta = ann.metadata || {};
                                            const tooth = meta.tooth_number || meta.toothNumber || meta.tooth || '';
                                            const findingType = meta.finding_type || meta.findingType || '';
                                            const severity = meta.severity_unset ? '' : meta.severity || '';
                                            const surface = meta.surface || '';
                                            const notes = meta.clinical_notes || meta.clinicalNotes || meta.notes || meta.description || '';
                                            const labelText = ann.label || meta.label || findingType || ann.type || `Tag #${idx + 1}`;
                                            return (
                                                <div
                                                    key={ann.id || idx}
                                                    className="rounded-xl border border-slate-800 bg-slate-900/75 p-3 text-xs space-y-1.5"
                                                >
                                                    <div className="flex items-start justify-between gap-2">
                                                        <div className="flex items-center gap-1.5 min-w-0">
                                                            <span
                                                                className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/30"
                                                                style={{ backgroundColor: ann.color || '#38bdf8' }}
                                                            />
                                                            <span className="font-semibold text-white truncate">{labelText}</span>
                                                        </div>
                                                        {tooth && (
                                                            <span className="shrink-0 rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-200">
                                                                #{tooth}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex flex-wrap gap-1">
                                                        {findingType && (
                                                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                                                                {String(findingType).replace(/_/g, ' ')}
                                                            </span>
                                                        )}
                                                        {severity && (
                                                            <span className="rounded border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-200">
                                                                {severity}
                                                            </span>
                                                        )}
                                                        {surface && (
                                                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                                                {surface}
                                                            </span>
                                                        )}
                                                        {ann.type && (
                                                            <span className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-400">
                                                                {ann.type}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {notes && (
                                                        <p className="text-[11px] leading-relaxed text-slate-300">
                                                            {notes}
                                                        </p>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            <div>
                                <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                    2D Implants ({implants2d.length})
                                </div>
                                {implants2d.length === 0 ? (
                                    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-xs text-slate-500">
                                        Belum ada implant 2D pada citra ini.
                                    </div>
                                ) : (
                                    <div className="space-y-2">
                                        {implants2d.map((imp, idx) => {
                                            const parts = [];
                                            if (imp.abutmentEnabled) parts.push(`Abutment ${imp.abutmentAngleDeg || 0}°`);
                                            if (imp.healingCapEnabled) parts.push(`Healing Cap ${imp.healingHeightMm || 4}mm`);
                                            if (imp.scanBodyEnabled) parts.push('Scan Body');
                                            if (imp.crownEnabled) parts.push(`Crown (${imp.crownType || 'molar'})`);
                                            if (imp.sleeveEnabled) parts.push(`Guide Sleeve`);
                                            return (
                                                <div
                                                    key={imp.id || idx}
                                                    onClick={() => setSelectedImplant2dId(imp.id)}
                                                    className={`cursor-pointer rounded-xl border p-3 text-xs space-y-1 transition ${
                                                        selectedImplant2dId === imp.id
                                                            ? 'border-cyan-400/60 bg-cyan-500/15'
                                                            : 'border-slate-800 bg-slate-900/75 hover:border-slate-700'
                                                    }`}
                                                >
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="font-semibold text-white">
                                                            #{idx + 1} · {imp.brand || 'Implant'} ({imp.geometryType || 'tapered'})
                                                        </span>
                                                        <span className="font-mono text-[11px] font-semibold text-cyan-300">
                                                            Ø{Number(imp.diameterMm || 0).toFixed(1)} × L{Number(imp.lengthMm || 0).toFixed(1)} mm
                                                        </span>
                                                    </div>
                                                    <div className="text-[11px] text-slate-400">
                                                        Rotasi: {Number(imp.rotationDeg || 0).toFixed(1)}° · {calibration2d.isCalibrated ? 'Calibrated' : 'Uncalibrated (visual)'}
                                                    </div>
                                                    {parts.length > 0 && (
                                                        <div className="flex flex-wrap gap-1 pt-0.5">
                                                            {parts.map((p) => (
                                                                <span key={p} className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200">
                                                                    {p}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            {measurements.length > 0 && (
                                <div>
                                    <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                        Measurements ({measurements.length})
                                    </div>
                                    <div className="space-y-1.5">
                                        {measurements.map((m, idx) => (
                                            <div key={m.id || idx} className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/75 px-3 py-2 text-xs">
                                                <span className="text-slate-300 capitalize">{m.tool || m.type || 'distance'} #{idx + 1}</span>
                                                <span className="font-mono font-semibold text-amber-300">
                                                    {m.label || (Number.isFinite(m.distanceMm) ? `${m.distanceMm.toFixed(2)} mm` : '—')}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </aside>
                )}

                {implant2dBarOpen && (
                    <aside
                        data-xcore-ui="true"
                        aria-label="2D Implant Plan Side Panel"
                        onPointerDown={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onWheel={(e) => e.stopPropagation()}
                        className="absolute bottom-0 right-0 top-0 z-[76] flex w-[324px] flex-col border-l border-slate-800 bg-slate-950"
                    >
                        <ImplantPlanner
                            dockedRight
                            onClose={() => {
                                setImplant2dBarOpen(false);
                                setImplant2dPlaceMode(false);
                                setNerve2dTraceMode(false);
                            }}
                            brand={implant2dBrand}
                            geometryType={implant2dGeometryType}
                            diameter={implant2dDiameter}
                            length={implant2dLength}
                            placementCount={implants2d.length}
                            placements={implants2d.map((item) => ({
                                ...item,
                                diameter: item.diameterMm,
                                length: item.lengthMm,
                                position: [item.positionPx[0], item.positionPx[1], 0],
                                pitchDeg: item.rotationDeg || 0,
                                rollDeg: 0,
                                abutmentEnabled: Boolean(item.attachments?.abutment),
                                crownEnabled: Boolean(item.attachments?.crown),
                                healingCapEnabled: Boolean(item.attachments?.healing_cap),
                                scanBodyEnabled: Boolean(item.attachments?.scan_body),
                                sleeveEnabled: Boolean(item.attachments?.guide_sleeve),
                            }))}
                            selectedImplantId={selectedImplant2dId}
                            safetyZonesVisible={implant2dSafetyVisible}
                            placeMode={implant2dPlaceMode}
                            canFocusInMpr={false}
                            onBrandChange={setImplant2dBrand}
                            onGeometryTypeChange={(nextType) => {
                                setImplant2dGeometryType(nextType);
                                const cat = getSharedImplantCatalog2D(nextType);
                                if (!cat.diametersMm.includes(implant2dDiameter)) setImplant2dDiameter(cat.diametersMm[0]);
                                if (!cat.lengthsMm.includes(implant2dLength)) setImplant2dLength(cat.lengthsMm[0]);
                            }}
                            onDiameterChange={setImplant2dDiameter}
                            onLengthChange={setImplant2dLength}
                            onSelectImplant={setSelectedImplant2dId}
                            onUpdateSelectedImplant={(id, patch) => {
                                if (is2DPlanReadOnly) return;
                                const nextList = implants2d.map((item) => {
                                    if (item.id !== id) return item;
                                    const nextPos = Array.isArray(patch?.position)
                                        ? [Number(patch.position[0]), Number(patch.position[1])]
                                        : item.positionPx;
                                    const nextRot = Number.isFinite(Number(patch?.pitchDeg))
                                        ? Number(patch.pitchDeg)
                                        : item.rotationDeg;
                                    const nextAtt = {
                                        ...(item.attachments || {}),
                                        ...(patch?.abutmentEnabled !== undefined ? { abutment: Boolean(patch.abutmentEnabled) } : {}),
                                        ...(patch?.crownEnabled !== undefined ? { crown: Boolean(patch.crownEnabled) } : {}),
                                        ...(patch?.healingCapEnabled !== undefined ? { healing_cap: Boolean(patch.healingCapEnabled) } : {}),
                                        ...(patch?.scanBodyEnabled !== undefined ? { scan_body: Boolean(patch.scanBodyEnabled) } : {}),
                                        ...(patch?.sleeveEnabled !== undefined ? { guide_sleeve: Boolean(patch.sleeveEnabled) } : {}),
                                    };
                                    return createImage2DImplantRecord({
                                        ...item,
                                        ...patch,
                                        positionPx: nextPos,
                                        rotationDeg: nextRot,
                                        brand: patch?.brand ?? item.brand,
                                        geometryType: patch?.geometryType ?? item.geometryType,
                                        diameterMm: patch?.diameter ?? item.diameterMm,
                                        lengthMm: patch?.length ?? item.lengthMm,
                                        attachments: nextAtt,
                                    });
                                });
                                commit2DPlanChange(nextList, nerveLines2d);
                            }}
                            onDeleteImplant={(id) => {
                                if (is2DPlanReadOnly) return;
                                commit2DPlanChange(implants2d.filter((item) => item.id !== id), nerveLines2d);
                                if (selectedImplant2dId === id) setSelectedImplant2dId(null);
                            }}
                            onToggleSafetyZones={() => setImplant2dSafetyVisible((v) => !v)}
                            onTogglePlaceMode={() => {
                                if (is2DPlanReadOnly) return;
                                setNerve2dTraceMode(false);
                                setImplant2dPlaceMode((v) => !v);
                            }}
                            canUndo={history2d.past.length > 0 && !is2DPlanReadOnly}
                            canRedo={history2d.future.length > 0 && !is2DPlanReadOnly}
                            onUndo={handleUndo2DPlan}
                            onRedo={handleRedo2DPlan}
                            onClear={() => {
                                if (is2DPlanReadOnly) return;
                                commit2DPlanChange([], []);
                                setSelectedImplant2dId(null);
                            }}
                        />
                    </aside>
                )}

                <SeriesSidebar
                    study={study}
                    currentSeriesUid={seriesInfo?.series_uid}
                    activeCaptureId={derivedCapture?.id || null}
                    defaultTab={derivedCapture ? 'captures' : 'series'}
                    onSelectSeries={(series) => {
                        setShowSeriesPanel(false);
                        if (onSwitchSeries) onSwitchSeries(series);
                    }}
                    onSelectCapture={onOpenCapture ? (capture) => {
                        setShowSeriesPanel(false);
                        onOpenCapture(capture);
                    } : null}
                    visible={showSeriesPanel}
                    onClose={() => setShowSeriesPanel(false)}
                    position="right"
                />
            </div>
        </div>
    );
};

export default ImageViewer2D;
