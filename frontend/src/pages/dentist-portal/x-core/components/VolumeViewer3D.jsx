import { insideImage } from '../utils/mprPlanning.mjs';
import {
    createImplantHistory,
    pushImplantSnapshot,
    undoImplantHistory,
    redoImplantHistory,
    canUndoImplant,
    canRedoImplant,
} from '../utils/implantHistory.mjs';
import { canMutatePlanningState } from '../utils/planningPermissions.mjs';
import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import '@kitware/vtk.js/favicon';
import '@kitware/vtk.js/Rendering/Profiles/Volume';

import {
    CLINICAL_VOLUME_PRESETS,
    DEFAULT_VOLUME_PRESET_ID,
    VOLUME_PRESETS,
    WL_LUTS,
    getPresetMeta,
    normalizePresetId,
    resolvePresetTransferFunction,
} from '../config/volumePresets';
import {
    VOLUME_CACHE_VERSION,
    buildViewStateKey,
    buildVolumeCacheKey,
    volumeCache,
    volumeViewStateCache,
} from '../utils/volumeCache';
import { toothOverlayCache } from '../utils/toothOverlayCache';
import { buildImagingUrl, buildStudyAssetParams } from '../utils/imagingUrl';
import { getStudyImplantPlan, saveStudyImplantPlan } from '../utils/studentApprovalsApi';
import useStudyMetadata from '../hooks/useStudyMetadata';
import usePersistentAnnotations from '../hooks/usePersistentAnnotations';

import vtkFullScreenRenderWindow from '@kitware/vtk.js/Rendering/Misc/FullScreenRenderWindow';
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume';
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import vtkXMLImageDataReader from '@kitware/vtk.js/IO/XML/XMLImageDataReader';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane';
import vtkImageMarchingCubes from '@kitware/vtk.js/Filters/General/ImageMarchingCubes';
import vtkWindowedSincPolyDataFilter from '@kitware/vtk.js/Filters/General/WindowedSincPolyDataFilter';
import vtkLineSource from '@kitware/vtk.js/Filters/Sources/LineSource';
import vtkSphereSource from '@kitware/vtk.js/Filters/Sources/SphereSource';
import vtkCylinderSource from '@kitware/vtk.js/Filters/Sources/CylinderSource';
import vtkCubeSource from '@kitware/vtk.js/Filters/Sources/CubeSource';
import vtkTubeFilter from '@kitware/vtk.js/Filters/General/TubeFilter';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkLight from '@kitware/vtk.js/Rendering/Core/Light';
import vtkCellPicker from '@kitware/vtk.js/Rendering/Core/CellPicker';
import vtkOrientationMarkerWidget from '@kitware/vtk.js/Interaction/Widgets/OrientationMarkerWidget';
import vtkAnnotatedCubeActor from '@kitware/vtk.js/Rendering/Core/AnnotatedCubeActor';
import vtkWidgetManager from '@kitware/vtk.js/Widgets/Core/WidgetManager';
import vtkImplicitPlaneWidget from '@kitware/vtk.js/Widgets/Widgets3D/ImplicitPlaneWidget';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import AppIcon from '../../../../components/AppIcon';
import { useAuth } from '../../../../contexts/AuthContext';
import MetadataPanel from './MetadataPanel';
import ReportExportModal from './ReportExportModal';
import RegionCaptureOverlay from './RegionCaptureOverlay';
import CaptureCaseModal from './CaptureCaseModal';
import { computeOrthoSubFrustumCamera } from '../utils/captureFrustumMath.mjs';
import { createStudyCapture, listStudyCaptures } from '../utils/capturesApi';
import SeriesSidebar from './SeriesSidebar';
import { isEditableEventTarget, VOLUME_VIEWER_SHORTCUTS } from '../utils/viewerControls.mjs';
import ShortcutHelpButton from './ShortcutHelpButton';
import ImplantPlanner from './ImplantPlanner';
import NerveCanalPanel from './NerveCanalPanel';
import ImplantGizmoOverlay from './ImplantGizmoOverlay';
import NerveClearanceOverlay from './NerveClearanceOverlay';
import {
    NERVE_CANAL_COLOR_RGB,
    NERVE_CANAL_OPACITY,
    buildNerveCanalMeshKey,
    buildNerveCanalVtkPolyData,
    createDefaultNerveCanals,
    normalizeNerveCanals,
    updateNerveCanalVtkPolyDataInPlace,
} from '../utils/nerveCanalGeometry.mjs';
import {
    computeImplantToNerveCanalClearance,
    evaluateAllImplantsNerveClearance,
    prepareClearanceCanals,
    scaleOpacityPointsForTranslucentBone,
} from '../utils/nerveClearanceMath.mjs';
import {
    computeImplantCenterFromCollarHit,
    pickPlanningVolumeSurface,
} from '../utils/planningSurfacePicker.mjs';
import {
    DEFAULT_IMPLANT_SAFETY_MARGIN_MM,
    computeImplantEndpoints,
    computeImplantFocusWorldPoint,
    computeImplantMprFocusSlices,
    evaluateImplantClinicalClearance,
    implantDirectionFromAngles,
    normalizeImplant,
} from '../utils/implantMprMath.mjs';
import {
    DEFAULT_IMPLANT_GEOMETRY_TYPE,
    buildAbutmentVtkPolyData,
    buildHealingCapVtkPolyData,
    buildImplantActorUserMatrix,
    buildImplantAttachmentMeshKeys,
    buildImplantMeshKey,
    buildImplantSafetyUserMatrix,
    buildImplantVtkPolyData,
    buildScanBodyVtkPolyData,
    buildSurgicalSleeveVtkPolyData,
    buildVirtualCrownVtkPolyData,
    exportImplantToStlBinary,
    resolveImplantSpec,
} from '../utils/implantGeometry.mjs';
import {
    buildCameraPlaneDragContext,
    computeCameraPlaneDragPosition,
    hitTestImplantInViewport,
    isShortViewportClick,
} from '../utils/implantGizmoMath.mjs';
import SinusVolumePanel, { RoiAxisSliders } from './SinusVolumePanel';
import {
    ROI_PRESETS,
    computeRoiAroundImplant,
    roiToQueryParams,
    roiToWorldBounds,
    sanitizeNormalizedRoi,
} from '../utils/roiAnalysisMath.mjs';
import AnnotationCanvas from './AnnotationCanvas';
import AnnotationHistoryPanel from './AnnotationHistoryPanel';
import AnnotationSessionModal from './AnnotationSessionModal';
import Volume3DInteractionLayer from './3D/Volume3DInteractionLayer';
import Volume3DAnnotationCanvas from './3D/Volume3DAnnotationCanvas';
import Volume3DModeToolbar from './3D/Volume3DModeToolbar';
import Volume3DOverlayLayer from './3D/Volume3DOverlayLayer';
import { createMeasurementLabelPositionStore } from './3D/measurementLabelStore.mjs';
import {
    arraysNearlyEqual,
    BRUSH_RADIUS_DEFAULT_MM,
    BRUSH_RADIUS_MAX_MM,
    BRUSH_RADIUS_MIN_MM,
    cameraStateApproximatelyMatches,
    centroidOfWorldPath,
    computeWorldPolygonAreaMm2,
    createBrushMaskImage,
    densifyWorldPoints,
    distanceMm,
    hexToRgbNormalized,
    isWorldBrushAnnotation,
    isWorldGeometryAnnotation,
    isWorldOverlayAnnotation,
    isWorldPathAnnotation,
    isWorldPoint3D,
    midpoint,
    simplifyWorldPath,
    simplifyWorldPoints,
    stampBrushLabelToArray,
    rasterizeWorldPathAnnotation,
    SURFACE_TRACE_MIN_STEP_MM,
    projectWorldToOverlay,
    pointerToVtkDisplayCoords,
    pickVolumeRaySurface,
    validateVolumeGeometry,
} from './3D/volume3DGeometry';
import { getAccessToken } from '../../../../utils/auth/tokenStorage';
import {
    ANNOTATION_COLORS,
    drawAnnotations,
    drawArrow,
    drawCircleAnnotation,
    drawTextAnnotation,
    exportAnnotationsJson,
    exportPdfReport,
} from '../utils/reportUtils';
import {
    deleteAnnotationSnapshot,
    loadAnnotationSnapshots,
    normalizeAnnotationForPersistence,
    reviewStudyAnnotations,
    saveAnnotationSnapshot,
} from '../utils/annotationApi';
import {
    deleteLocalAnnotationSession,
    loadLocalAnnotationSessions,
    mergeAnnotationSessions,
    saveLocalAnnotationSession,
} from '../utils/annotationSessions.mjs';
import {
    build3DMeasurementRecords,
    measurements3DFromRecords,
} from '../utils/clinicalPersistenceRecords.mjs';
import { calculateAnnotationQualityScore, getAnnotationReviewIssues } from '../utils/annotationQuality';
import {
    buildSurfaceAnchor,
    createInteractionQualityController,
    createProjectionCache,
    createRafInputScheduler,
    createRenderCoalescer,
    INTERACTION_STATE,
    resolveOrbitQuality,
} from '../utils/annotationPerformance.mjs';
import { resolveMapperQualityParams } from '../utils/volumeMapperQuality.mjs';
import {
    computeAdaptiveSampleDistances,
    computeClientScalarStats,
    computeSolidOpacityUnitDistance,
    nativeToVtkScalar,
    resolveVolumeScalarStats,
    vtkToNativeScalar,
} from '../utils/volumeScalarStats.mjs';
import {
    CROP_AXES,
    MAX_VTK_CLIPPING_PLANES,
    buildActiveCropPlaneSpecs,
    createDefaultCropBounds,
    isCropBoundsActive,
    updateAxisCropBounds,
} from '../utils/volumeClipping.mjs';
import {
    VOLUME_TIERS,
    VOLUME_TIER_KEYS,
    applySafeCameraClippingRange,
    getPresetBadgeInfo,
    normalizeVolumeTier,
    resolveExclusiveToolState,
    resolveSafeClippingSpecs,
    sanitizeCropBounds,
    sanitizeTransferFunctionPoints,
} from '../utils/volumeStateIntegrity.mjs';
import { isDeepDentalAiEnabled } from '../config/featureFlags';
import {
    attachWebGLContextListeners,
    disposeVtkPipeline,
    safeVtkDelete,
} from '../utils/vtkDisposal.mjs';

// ─── Constants ──────────────────────────────────────────────────────────
const SAMPLE_DISTANCE_INTERACTIVE = 1.0;
const SAMPLE_DISTANCE_STILL = 0.5;
const SLAB_MIN_MM = 1;
const SLAB_MAX_MM = 100;
const SLAB_DEFAULT_MM = 20;
const QUALITY_SETTINGS = VOLUME_TIERS;
const QUALITY_KEYS = VOLUME_TIER_KEYS;
const VOLUME_SHORTCUTS = VOLUME_VIEWER_SHORTCUTS;
const MAX_UNDO_STEPS = 20;

// Window/Level defaults per render mode
// Data is MONAI-normalized [0.0, 1.0] where 0.0=Air(-1000HU), 0.25=Water(0HU), 1.0=Metal(3000HU)
const WL_DEFAULTS = {
    bone: { center: 0.40, width: 0.60 },
    soft: { center: 0.28, width: 0.25 },
    mip: { center: 0.46, width: 0.42 },
    xray: { center: 0.50, width: 0.50 },
    sinus: { center: 0.35, width: 0.80 },
    density: { center: 0.45, width: 0.90 },
};

// Camera view presets aligned with DICOM LPS CBCT coordinates (X: R→L, Y: A→P, Z: I→S)
const CAMERA_VIEWS = {
    front: { position: [0, -1, 0], viewUp: [0, 0, 1], label: 'Ant', name: 'Anterior' },
    back: { position: [0, 1, 0], viewUp: [0, 0, 1], label: 'Post', name: 'Posterior' },
    left: { position: [1, 0, 0], viewUp: [0, 0, 1], label: 'Left', name: 'Left' },
    right: { position: [-1, 0, 0], viewUp: [0, 0, 1], label: 'Right', name: 'Right' },
    top: { position: [0, 0, 1], viewUp: [0, -1, 0], label: 'Sup', name: 'Superior / Occlusal' },
    bottom: { position: [0, 0, -1], viewUp: [0, -1, 0], label: 'Inf', name: 'Inferior' },
};

// Background colors per mode (includes legacy aliases)
const BG_COLORS = {
    solid_cortical_bone: [0.155, 0.155, 0.155],
    bone_enamel_contrast: [0.06, 0.07, 0.10],
    dental_surface_matte: [0.07, 0.08, 0.11],
    translucent_bone_roots: [0.05, 0.06, 0.09],
    implant: [0.05, 0.07, 0.10],
    nerve_canal: [0.05, 0.06, 0.10],
    sinus: [0.04, 0.06, 0.13],
    soft_tissue: [0.06, 0.07, 0.10],
    bone_density: [0.05, 0.06, 0.09],
    bone: [0.06, 0.07, 0.10],
    soft: [0.06, 0.07, 0.10],
    mip: [0.0, 0.0, 0.0],
    xray: [0.0, 0.0, 0.0],
    density: [0.05, 0.06, 0.09],
};

const VOLUME_MODE_LUTS = {
    solid_cortical_bone: 'dental',
    bone_enamel_contrast: 'enamel',
    dental_surface_matte: 'dental',
    translucent_bone_roots: 'dental',
    implant: 'implant',
    nerve_canal: 'nerveCanal',
    sinus: 'sinus',
    soft_tissue: 'softTissue',
    bone_density: 'densityMap',
    bone: 'dental',
    soft: 'softTissue',
    mip: 'implant',
    xray: 'mtaFilling',
    density: 'densityMap',
};

const PROJECTION_PRESETS = {
    mip: { slabMm: 28, view: 'right', zoom: 1.35 },
    xray: { slabMm: 35, view: 'front', zoom: 1.35 },
};

const DENSITY_LEGEND = [
    { label: 'D1', range: '>1250 HU', className: 'bg-blue-600', text: 'Dense cortical' },
    { label: 'D2', range: '850-1250 HU', className: 'bg-emerald-500', text: 'Good bone' },
    { label: 'D3', range: '350-850 HU', className: 'bg-yellow-500', text: 'Adequate bone' },
    { label: 'D4', range: '<350 HU', className: 'bg-red-500', text: 'Poor density' },
];
const MEASUREMENT_COLOR = [0.113, 0.62, 0.459];
const NERVE_COLOR = [1.0, 0.82, 0.18];
const PICK_SURFACE_CONTOUR = 0.42;
const LARGE_VTI_RANGE_THRESHOLD_BYTES = 150 * 1024 * 1024;
const VTI_RANGE_CHUNK_COUNT = 4;
const OTHER_IDLE_SHADOW_PRESETS = new Set(['bone_enamel_contrast', 'dental_surface_matte']);
const SOLID_BONE_SHADOWS = {
    volumetricScatteringBlending: 0.32,
    globalIlluminationReach: 0.08,
    anisotropy: -0.07,
    shadowDistanceFactor: 3.0,
    localAmbientOcclusion: true,
    laoKernelSize: 4,
    laoKernelRadius: 6,
};
// Limit the initial Float32 texture separately from the number of rays per frame.
const MAX_AUTO_NATIVE_BYTES = 256 * 1024 * 1024;
const MAX_WEBGL_FRAMEBUFFER_PIXELS = 1_048_576;
const SAFE_FRAMEBUFFER_PIXELS = 524_288;
const INITIAL_HQ_PROMOTE_DELAY_MS = 200;
const overlayResourceMap = new WeakMap();
const overlayAnnotationMap = new WeakMap();
const fovSuppressedImageData = new WeakSet();
const vtkCleanupCounters = { actors: 0, volumes: 0, mappers: 0, resources: 0, widgets: 0, workers: 0 };

function bumpVtkCleanupCounter(kind, count = 1) {
    vtkCleanupCounters[kind] = (vtkCleanupCounters[kind] || 0) + count;
    if (import.meta.env?.DEV) {
        console.debug('[VolumeViewer3D] cleanup counters', { ...vtkCleanupCounters });
    }
}

function clamp01(value) {
    return Math.max(0, Math.min(1, value));
}

function normalizeScreenOffsetPx(offset) {
    return {
        x: Number.isFinite(Number(offset?.x)) ? Number(Number(offset.x).toFixed(2)) : 0,
        y: Number.isFinite(Number(offset?.y)) ? Number(Number(offset.y).toFixed(2)) : 0,
    };
}

function volumeBackground(presetId, background) {
    if (presetId === DEFAULT_VOLUME_PRESET_ID) return BG_COLORS.solid_cortical_bone;
    return background || BG_COLORS[presetId] || BG_COLORS.solid_cortical_bone;
}

function computeOpacityUnitDistance(imageData, multiplier = 1) {
    return computeSolidOpacityUnitDistance(imageData, multiplier);
}

function applyOpacityUnitDistance(actor, imageData, multiplier = 1) {
    actor?.getProperty?.()?.setScalarOpacityUnitDistance?.(0, computeOpacityUnitDistance(imageData, multiplier));
}

function getPrimaryViewportCanvas(container, ctx) {
    const viewCanvas = ctx?.renderWindow?.getViews?.()?.[0]?.getCanvas?.();
    if (viewCanvas && typeof viewCanvas === 'object') {
        return viewCanvas;
    }
    return container?.querySelector?.('canvas:not([data-annotation-canvas="true"])') || null;
}

function getAverageSpacing(imageData) {
    const spacing = imageData?.getSpacing?.() || [1, 1, 1];
    const values = spacing.map((value) => {
        const parsed = Number(value);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
    });
    return (values[0] + values[1] + values[2]) / 3;
}

function getDensityCategoryData(histogram, key) {
    if (!histogram) return null;
    const category = histogram.categories?.[key];
    const lower = key.toLowerCase();
    return {
        percentage: category?.percentage ?? histogram[`${lower}_pct`] ?? 0,
        volumeMl: category?.volume_ml,
        voxelCount: category?.voxel_count,
    };
}

function resolveGradientOpacityBounds(dataRange, options = {}) {
    const minScalar = Number.isFinite(dataRange?.[0]) ? dataRange[0] : 0;
    const maxScalar = Number.isFinite(dataRange?.[1]) ? dataRange[1] : 1;
    const span = Math.max(Math.abs(maxScalar - minScalar), 0.05);
    const minFactor = Number.isFinite(options.gradientMinFactor) ? options.gradientMinFactor : 0.008;
    const maxFactor = Number.isFinite(options.gradientMaxFactor) ? options.gradientMaxFactor : 0.055;
    const minValue = span * Math.max(minFactor, 0);
    const maxValue = Math.max(span * Math.max(maxFactor, minFactor + 0.01), minValue + 1e-4);
    return { minValue, maxValue };
}

function refineSolidBone(resolved, stats, dataRange, surfaceOpacity) {
    const { resolvedBoneVtk: bone, resolvedEnamelVtk: enamel, material } = resolved;
    const gap = enamel - bone;
    if (!(gap > 0)) return resolved;

    // Relative CBCT intensities vary by scan. Keep the ramp tied to the calibrated
    // anchors and let the upper tail reach white beyond the enamel threshold.
    const onset = Math.max(dataRange[0], bone - 0.14 * gap);
    const peak = Number.isFinite(stats?.p995)
        ? nativeToVtkScalar(stats.p995, stats, dataRange)
        : enamel + 0.35 * gap;
    const white = Math.min(dataRange[1], Math.max(enamel, Math.min(peak, enamel + 0.5 * gap)));
    const density = Math.max(0.30, Math.min(1, surfaceOpacity ?? resolved.defaultSurfaceOpacity));
    return {
        ...resolved,
        colorPoints: [
            [onset, 0.33, 0.15, 0.06],
            [bone, 0.62, 0.36, 0.18],
            [bone + 0.20 * gap, 0.89, 0.68, 0.45],
            [bone + 0.43 * gap, 0.98, 0.87, 0.73],
            [bone + 0.75 * gap, 0.99, 0.98, 0.95],
            [white, 1, 1, 1],
        ],
        opacityPoints: [
            [onset, 0],
            [bone, density * 0.08],
            [bone + 0.19 * gap, density * 0.29],
            [bone + 0.42 * gap, density * 0.60],
            [enamel, Math.min(0.98, density + 0.02)],
        ],
        material: {
            ...material,
            ambient: material.ambient - 0.035,
            diffuse: material.diffuse + 0.25,
            specular: material.specular * 0.70,
            specularPower: material.specularPower * 0.90,
            gradientMinFactor: material.gradientMinFactor + 0.011,
            gradientMaxFactor: material.gradientMaxFactor + 0.074,
            gradientMinOpacity: material.gradientMinOpacity - 0.24,
        },
    };
}

function applyVolumeShadows(actor, options = {}) {
    const property = actor?.getProperty?.();
    if (!property) return;
    const scattering = options.shade === false ? 0 : (options.volumetricScatteringBlending ?? 0);
    property.setVolumetricScatteringBlending(scattering);
    property.setGlobalIlluminationReach(scattering ? options.globalIlluminationReach ?? 0 : 0);
    property.setAnisotropy(scattering ? options.anisotropy ?? 0 : 0);
    if (scattering) {
        actor.getMapper()?.setVolumeShadowSamplingDistFactor?.(options.shadowDistanceFactor ?? 5);
    }
    const lao = Boolean(options.localAmbientOcclusion && options.shade !== false);
    property.setLocalAmbientOcclusion(lao);
    if (lao) {
        property.setLAOKernelSize(options.laoKernelSize ?? 6);
        property.setLAOKernelRadius(options.laoKernelRadius ?? 8);
    }
}

function applyBoneMaterial(actor, options = {}) {
    const property = actor?.getProperty?.();
    if (!property) return;
    const shade = options.shade ?? true;
    const useGradientOpacity = options.useGradientOpacity ?? true;
    const { minValue, maxValue } = resolveGradientOpacityBounds(options.dataRange, options);

    property.setInterpolationTypeToLinear?.();
    property.setShade(shade);
    property.setAmbient(options.ambient ?? 0.16);
    property.setDiffuse(options.diffuse ?? 0.66);
    // Limit narrow glints from noisy gradients under the stronger camera light.
    const gloss = options.specular ?? 0.14;
    const power = options.specularPower ?? 32.0;
    property.setSpecular(shade ? gloss * 0.68 : gloss);
    property.setSpecularPower(shade ? power * 0.82 : power);
    // Use raw scalar gradients (false) for crisp anatomical micro-relief and 6 fewer TF lookups per step.
    property.setComputeNormalFromOpacity?.(Boolean(options.computeNormalFromOpacity ?? false));

    applyVolumeShadows(actor, options);

    property.setUseGradientOpacity(0, useGradientOpacity);
    if (useGradientOpacity) {
        property.setGradientOpacityMinimumValue(0, minValue);
        property.setGradientOpacityMinimumOpacity(0, options.gradientMinOpacity ?? 0.78);
        property.setGradientOpacityMaximumValue(0, maxValue);
        property.setGradientOpacityMaximumOpacity(0, options.gradientMaxOpacity ?? 1.0);
    }
}

function addGrayscaleLutPoints(ctfun, lutName, isInverted = false, windowOptions = null) {
    const lut = WL_LUTS[lutName] || WL_LUTS.dental;
    const useDisplayWindow = windowOptions?.wWidth > 0;
    const low = useDisplayWindow ? windowOptions.wCenter - (windowOptions.wWidth / 2) : 0;
    const black = isInverted ? 1 : 0;

    ctfun.addRGBPoint(-0.05, black, black, black);

    lut.forEach(([value, gray]) => {
        let level = useDisplayWindow ? clamp01((gray - low) / windowOptions.wWidth) : gray;
        if (isInverted) {
            level = 1 - level;
        }
        ctfun.addRGBPoint(value, level, level, level);
    });
}

function addProjectionWindowPoints(ctfun, presetName, isInverted = false, windowOptions = null) {
    const center = Number.isFinite(windowOptions?.wCenter) ? windowOptions.wCenter : WL_DEFAULTS[presetName]?.center || 0.45;
    const width = Math.max(Number(windowOptions?.wWidth) || WL_DEFAULTS[presetName]?.width || 0.5, 0.02);
    const low = center - (width / 2);
    const gamma = presetName === 'xray' ? 0.82 : 0.72;
    const stops = presetName === 'xray'
        ? [0.0, 0.12, 0.18, 0.24, 0.30, 0.38, 0.46, 0.58, 0.74, 1.0]
        : [0.0, 0.24, 0.30, 0.36, 0.42, 0.50, 0.62, 0.78, 1.0];

    stops.forEach((value) => {
        let level = clamp01((value - low) / width);
        level = Math.pow(level, gamma);
        if (presetName === 'mip' && value < 0.30) level = 0;
        if (presetName === 'xray' && value < 0.10) level = 0;
        if (isInverted) {
            level = 1 - level;
        }
        ctfun.addRGBPoint(value, level, level, level);
    });
}

function addColorPresetPoints(ctfun, colorPoints, isInverted = false) {
    colorPoints.forEach(([value, r, g, b]) => {
        ctfun.addRGBPoint(
            value,
            isInverted ? 1 - r : r,
            isInverted ? 1 - g : g,
            isInverted ? 1 - b : b
        );
    });
}

async function suppressFovBackgroundInPlace(imageData, options = {}) {
    const scalars = imageData?.getPointData?.()?.getScalars?.();
    const values = scalars?.getData?.();
    const dims = imageData?.getDimensions?.();
    const spacing = imageData?.getSpacing?.() || [1, 1, 1];
    const onProgress = options?.onProgress;
    const onComplete = options?.onComplete;
    const batchSize = Math.max(1, Number(options?.batchSize) || 16);
    const yieldToFrame = () => new Promise((resolve) => {
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => resolve());
        } else {
            setTimeout(resolve, 0);
        }
    });

    if (!values || !dims || dims.length < 3 || fovSuppressedImageData.has(imageData)) return;

    const [nx, ny, nz] = dims;
    if (!nx || !ny || !nz) return;

    const configuredThreshold = Number(options?.boneThreshold);
    const boneThreshold = Number.isFinite(configuredThreshold) && configuredThreshold > 0.02
        ? Math.min(configuredThreshold, 0.85)
        : 0.34;
    // Include thin cortical walls (ramus, condyle, sinus wall) when computing anatomical bounds.
    const thinBoneThreshold = Math.max(0.05, boneThreshold * 0.72);
    const marginMm = 32;
    const zWindowMm = 10;
    const sx = Math.max(Number(spacing[0]) || 1, 0.1);
    const sy = Math.max(Number(spacing[1]) || 1, 0.1);
    const sz = Math.max(Number(spacing[2]) || 1, 0.1);
    const marginX = Math.max(10, Math.round(marginMm / sx));
    const marginY = Math.max(10, Math.round(marginMm / sy));
    const zWindow = Math.max(2, Math.round(zWindowMm / sz));
    const sliceBounds = Array.from({ length: nz }, () => null);
    let candidateVoxels = 0;

    for (let zStart = 0; zStart < nz; zStart += batchSize) {
        const zEnd = Math.min(nz, zStart + batchSize);
        for (let z = zStart; z < zEnd; z += 1) {
            let minX = nx;
            let minY = ny;
            let maxX = -1;
            let maxY = -1;
            const zOffset = nx * ny * z;
            for (let y = 0; y < ny; y += 1) {
                const rowOffset = zOffset + nx * y;
                for (let x = 0; x < nx; x += 1) {
                    if (values[rowOffset + x] >= thinBoneThreshold) {
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                        candidateVoxels += 1;
                    }
                }
            }
            if (maxX >= 0) {
                sliceBounds[z] = { minX, maxX, minY, maxY };
            }
        }
        onProgress?.(Math.round((zEnd / Math.max(nz, 1)) * 45));
        await yieldToFrame();
    }

    if (candidateVoxels < Math.max(400, nx * ny * nz * 0.0001)) {
        fovSuppressedImageData.add(imageData);
        return;
    }

    let suppressed = 0;
    for (let zStart = 0; zStart < nz; zStart += batchSize) {
        const zEnd = Math.min(nz, zStart + batchSize);
        for (let z = zStart; z < zEnd; z += 1) {
            let minX = nx;
            let minY = ny;
            let maxX = -1;
            let maxY = -1;
            const z0 = Math.max(0, z - zWindow);
            const z1 = Math.min(nz - 1, z + zWindow);
            for (let zz = z0; zz <= z1; zz += 1) {
                const bounds = sliceBounds[zz];
                if (!bounds) continue;
                minX = Math.min(minX, bounds.minX);
                maxX = Math.max(maxX, bounds.maxX);
                minY = Math.min(minY, bounds.minY);
                maxY = Math.max(maxY, bounds.maxY);
            }

            const zOffset = nx * ny * z;
            if (maxX < 0) {
                for (let i = zOffset; i < zOffset + nx * ny; i += 1) {
                    if (values[i] > 0.02) suppressed += 1;
                    values[i] = 0;
                }
                continue;
            }

            minX = Math.max(0, minX - marginX);
            maxX = Math.min(nx - 1, maxX + marginX);
            minY = Math.max(0, minY - marginY);
            maxY = Math.min(ny - 1, maxY + marginY);

            // Circumscribe the bounding box (sqrt(2) semi-axes) so posterior-lateral ramus
            // corners inside the anatomical box are never clipped.
            const cx = (minX + maxX) / 2;
            const cy = (minY + maxY) / 2;
            const rx = Math.max((maxX - minX) / 2, 1) * Math.SQRT2;
            const ry = Math.max((maxY - minY) / 2, 1) * Math.SQRT2;
            const rx2 = rx * rx;
            const ry2 = ry * ry;

            for (let y = 0; y < ny; y += 1) {
                const dy = y - cy;
                const dy2 = dy * dy;
                const rowOffset = zOffset + nx * y;
                for (let x = 0; x < nx; x += 1) {
                    const dx = x - cx;
                    if (((dx * dx) / rx2) + (dy2 / ry2) <= 1) continue;
                    const idx = rowOffset + x;
                    if (values[idx] > 0.02) suppressed += 1;
                    values[idx] = 0;
                }
            }
        }
        onProgress?.(45 + Math.round((zEnd / Math.max(nz, 1)) * 55));
        await yieldToFrame();
    }

    scalars.modified?.();
    imageData.modified?.();
    fovSuppressedImageData.add(imageData);
    onComplete?.();
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('xcore:fovSuppressionComplete', {
            detail: { suppressed },
        }));
    }
    console.log('[VolumeViewer3D] Suppressed scan FOV background voxels:', suppressed.toLocaleString());
}

function initialVolumeTier(dimensions) {
    if (!Array.isArray(dimensions) || dimensions.length !== 3
        || !dimensions.every((n) => Number.isInteger(n) && n > 0)) return 'high';
    const [width, height, depth] = dimensions;
    const bytes = width * height * depth * Float32Array.BYTES_PER_ELEMENT;
    return bytes <= MAX_AUTO_NATIVE_BYTES ? 'native' : 'high';
}

function computeSafeFramebufferSize(cssWidth, cssHeight, rawDpr, safeMode) {
    const width = Math.max(1, Number(cssWidth) || 0);
    const height = Math.max(1, Number(cssHeight) || 0);
    const effectiveDpr = Math.min(Math.max(Number(rawDpr) || 1, 1), safeMode ? 1 : 1.5);
    const pixelBudget = safeMode ? SAFE_FRAMEBUFFER_PIXELS : MAX_WEBGL_FRAMEBUFFER_PIXELS;
    let pixelWidth = Math.max(1, Math.floor(width * effectiveDpr));
    let pixelHeight = Math.max(1, Math.floor(height * effectiveDpr));
    const totalPixels = pixelWidth * pixelHeight;
    if (totalPixels > pixelBudget) {
        const scale = Math.sqrt(pixelBudget / totalPixels);
        pixelWidth = Math.max(1, Math.floor(pixelWidth * scale));
        pixelHeight = Math.max(1, Math.floor(pixelHeight * scale));
    }
    return [pixelWidth, pixelHeight];
}

function applyInitialPreviewQuality(mapper, imageData = null) {
    if (!mapper) return;
    const resolvedImageData = imageData || mapper.getInputData?.() || null;
    if (mapper.setAutoAdjustSampleDistances) {
        mapper.setAutoAdjustSampleDistances(false);
    }
    const adaptive = resolvedImageData
        ? computeAdaptiveSampleDistances(resolvedImageData, 'standard', DEFAULT_VOLUME_PRESET_ID)
        : null;
    const previewStep = adaptive
        ? Math.max(adaptive.minSpacing * 1.4, 0.45)
        : SAMPLE_DISTANCE_STILL;
    mapper.setImageSampleDistance?.(adaptive?.dpr >= 1.5 ? 1.75 : 1.25);
    mapper.setSampleDistance(previewStep);
    mapper.setMaximumSamplesPerRay(650);
}

function applyMapperQuality(mapper, qualityKey, presetName, imageData = null, safeMode = false) {
    if (!mapper) return;
    const resolvedImageData = imageData || mapper.getInputData?.() || null;
    // vtk.js 34 applies per-fragment jitter in the OpenGL volume shader.
    if (mapper.setAutoAdjustSampleDistances) {
        mapper.setAutoAdjustSampleDistances(false);
    }
    if (resolvedImageData) {
        const adaptive = computeAdaptiveSampleDistances(resolvedImageData, qualityKey, presetName, window.devicePixelRatio);
        // Keep interactive drag scale tight so bone stays smooth without coarse jitter grain
        // (shadows & LAO are already disabled during interaction).
        const isLightTier = safeMode || qualityKey === 'fast' || qualityKey === 'eco';
        const interactionScale = isLightTier
            ? (adaptive.dpr >= 1.5 ? 2.25 : 1.6)
            : (adaptive.dpr >= 1.5 ? 1.56 : 1.0);
        mapper.setInitialInteractionScale?.(interactionScale);
        const { step, maxSamples, imageStep } = resolveMapperQualityParams({
            adaptive,
            qualityKey,
            presetName,
            safeMode,
            bounds: resolvedImageData.getBounds?.(),
        });
        mapper.setImageSampleDistance?.(imageStep);
        mapper.setSampleDistance(step);
        mapper.setMaximumSamplesPerRay(maxSamples);
        return;
    }
    const dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2);
    mapper.setInitialInteractionScale?.(dpr >= 1.5 ? 1.56 : 1.0);
    mapper.setImageSampleDistance?.(dpr >= 1.5 ? 1.25 : 1.0);
    const q = QUALITY_SETTINGS[qualityKey] || QUALITY_SETTINGS.standard;
    if (presetName === 'mip' || presetName === 'xray') {
        mapper.setSampleDistance(Math.min(q.sampleDist, 0.35));
        mapper.setMaximumSamplesPerRay(Math.max(q.maxSamples, 1800));
        return;
    }
    mapper.setSampleDistance(q.sampleDist);
    mapper.setMaximumSamplesPerRay(1400);
}

function setOverlayResources(actor, resources) {
    if (!actor || !resources) return;
    try {
        overlayResourceMap.set(actor, resources);
    } catch (_) { }
}

function setOverlayAnnotationId(actor, annotationId) {
    if (!actor || !annotationId) return;
    try {
        overlayAnnotationMap.set(actor, annotationId);
    } catch (_) { }
}

function overlayMatchesVolumeGeometry(cachedOverlay, imageData) {
    const labelImageData = cachedOverlay?.labelImageData;
    if (!labelImageData || !imageData) return false;

    return arraysNearlyEqual(labelImageData.getDimensions?.(), imageData.getDimensions?.(), 0)
        && arraysNearlyEqual(labelImageData.getSpacing?.(), imageData.getSpacing?.())
        && arraysNearlyEqual(labelImageData.getOrigin?.(), imageData.getOrigin?.());
}

function disposeToothActors(renderer, actors = []) {
    actors.forEach((actor) => {
        if (!actor) return;
        const resources = overlayResourceMap.get(actor);
        try { renderer?.removeActor?.(actor); } catch (_) { }
        try { actor.getMapper?.()?.delete?.(); bumpVtkCleanupCounter('mappers'); } catch (_) { }
        try { resources?.smoother?.delete?.(); } catch (_) { }
        try { resources?.marching?.delete?.(); } catch (_) { }
        try { resources?.maskImage?.delete?.(); } catch (_) { }
        bumpVtkCleanupCounter('resources', ['smoother', 'marching', 'maskImage'].filter((key) => resources?.[key]).length);
        try { overlayResourceMap.delete(actor); } catch (_) { }
        try { actor.delete?.(); bumpVtkCleanupCounter('actors'); } catch (_) { }
    });
}

function disposeOverlayActors(renderer, actors = []) {
    actors.forEach((actor) => {
        if (!actor) return;
        const resources = overlayResourceMap.get(actor);
        try { renderer?.removeActor?.(actor); } catch (_) { }
        try { actor.getMapper?.()?.delete?.(); bumpVtkCleanupCounter('mappers'); } catch (_) { }
        [
            resources?.source,
            resources?.tube,
            resources?.polyData,
            resources?.marching,
            resources?.smoother,
            resources?.maskImage,
        ].forEach((resource) => {
            try { resource?.delete?.(); } catch (_) { }
            if (resource) bumpVtkCleanupCounter('resources');
        });
        try { overlayResourceMap.delete(actor); } catch (_) { }
        try { overlayAnnotationMap.delete(actor); } catch (_) { }
        try { actor.delete?.(); bumpVtkCleanupCounter('actors'); } catch (_) { }
    });
}

function disposeGenericActors(renderer, actors = []) {
    actors.forEach((actor) => {
        if (!actor) return;
        try { renderer?.removeActor?.(actor); } catch (_) { }
        try { actor.getMapper?.()?.delete?.(); bumpVtkCleanupCounter('mappers'); } catch (_) { }
        try { overlayResourceMap.delete(actor); } catch (_) { }
        try { overlayAnnotationMap.delete(actor); } catch (_) { }
        try { actor.delete?.(); bumpVtkCleanupCounter('actors'); } catch (_) { }
    });
}

function disposeSurfacePickActor(ctx) {
    if (!ctx?.surfacePickActor) return;
    const resources = overlayResourceMap.get(ctx.surfacePickActor);
    try { ctx.renderer?.removeActor?.(ctx.surfacePickActor); } catch (_) { }
    try { ctx.surfacePickActor.getMapper?.()?.delete?.(); bumpVtkCleanupCounter('mappers'); } catch (_) { }
    try { resources?.marching?.delete?.(); } catch (_) { }
    try { resources?.polyData?.delete?.(); } catch (_) { }
    bumpVtkCleanupCounter('resources', ['marching', 'polyData'].filter((key) => resources?.[key]).length);
    try { overlayResourceMap.delete(ctx.surfacePickActor); } catch (_) { }
    try { ctx.surfacePickActor.delete?.(); bumpVtkCleanupCounter('actors'); } catch (_) { }
    ctx.surfacePickActor = null;
}

function disposeHeatmapVolumeActor(ctx, actor) {
    if (!actor) return;
    const resources = overlayResourceMap.get(actor);
    try { ctx?.renderer?.removeVolume?.(actor); } catch (_) { }
    try { actor.getMapper?.()?.delete?.(); bumpVtkCleanupCounter('mappers'); } catch (_) { }
    try { resources?.mapper?.delete?.(); } catch (_) { }
    try { resources?.maskImage?.delete?.(); } catch (_) { }
    try { resources?.ctfun?.delete?.(); } catch (_) { }
    try { resources?.ofun?.delete?.(); } catch (_) { }
    bumpVtkCleanupCounter('resources', ['mapper', 'maskImage', 'ctfun', 'ofun'].filter((key) => resources?.[key]).length);
    try { overlayResourceMap.delete(actor); } catch (_) { }
    try { actor.delete?.(); bumpVtkCleanupCounter('volumes'); } catch (_) { }
}

function syncMapperClipping(ctx, includeSlab = false, render = true) {
    if (!ctx?.mapper) return;
    ctx.mapper.removeAllClippingPlanes();

    const clipPlaneSpec = ctx.clipPlane ? {
        origin: ctx.clipPlane.getOrigin?.(),
        normal: ctx.clipPlane.getNormal?.(),
    } : null;

    const safeSpecs = resolveSafeClippingSpecs({
        volumeBounds: ctx.imageData?.getBounds?.(),
        cropBounds: ctx.cropBounds,
        clipPlaneSpec,
        slabEnabled: includeSlab,
        presetId: ctx.activePreset || DEFAULT_VOLUME_PRESET_ID,
        slabPlanes: ctx.slabPlanes,
    });

    const activePlanes = [];
    if (ctx.clipPlane && safeSpecs.validClipPlane) {
        activePlanes.push(ctx.clipPlane);
    }
    if (safeSpecs.allowSlab) {
        activePlanes.push(ctx.slabPlanes[0], ctx.slabPlanes[1]);
    } else {
        ctx.slabClippingActive = false;
    }

    if (ctx.cropPlanes?.length === MAX_VTK_CLIPPING_PLANES && safeSpecs.cropSpecs.length > 0) {
        for (let i = 0; i < safeSpecs.cropSpecs.length && activePlanes.length < MAX_VTK_CLIPPING_PLANES; i += 1) {
            const plane = ctx.cropPlanes[i];
            const spec = safeSpecs.cropSpecs[i];
            plane.setOrigin(spec.origin[0], spec.origin[1], spec.origin[2]);
            plane.setNormal(spec.normal[0], spec.normal[1], spec.normal[2]);
            activePlanes.push(plane);
        }
    }

    activePlanes.slice(0, MAX_VTK_CLIPPING_PLANES).forEach((plane) => {
        ctx.mapper.addClippingPlane(plane);
    });
    if (render) ctx.renderWindow?.render?.();
}

function buildDentistName(user) {
    return [user?.profile?.title, user?.name].filter(Boolean).join(' ').trim();
}

function setupClinicalLights(renderer, initialPreset) {
    renderer.removeAllLights();
    const camera = renderer.getActiveCamera();
    const twoSided = renderer.getTwoSidedLighting();
    const lights = [1.06, 0.23].map((intensity) => {
        const light = vtkLight.newInstance();
        light.setConeAngle(180);
        light.setAttenuationValues(1, 0, 0);
        light.setIntensity(intensity);
        renderer.addLight(light);
        return light;
    });

    // The OpenGL volume mapper reads positional lights in world coordinates.
    // CameraLight alone leaves these offsets near the scan origin in vtk.js 34.
    let offsets = null;
    const followCamera = () => {
        if (!offsets) return;
        const distance = camera.getDistance();
        lights.forEach((light, index) => {
            const [x, y, z] = offsets[index];
            light.setPosition(...renderer.viewToWorld(x * distance, y * distance, (z - 1) * distance));
            light.setFocalPoint(...camera.getFocalPoint());
        });
    };
    const syncLights = (presetId) => {
        const solid = presetId === DEFAULT_VOLUME_PRESET_ID;
        const specs = solid ? [
            { elevation: 26, azimuth: 19, color: [1, 0.992, 0.98] },
            { elevation: -12, azimuth: -54, color: [1, 0.84, 0.73] },
        ] : [
            { elevation: 32, azimuth: 24, color: [1, 0.955, 0.875] },
            { elevation: -12, azimuth: -54, color: [1, 0.71, 0.48] },
        ];
        renderer.setTwoSidedLighting(solid ? false : twoSided);
        lights.forEach((light, index) => {
            const { elevation, azimuth, color } = specs[index];
            if (solid) light.setLightTypeToSceneLight();
            else light.setLightTypeToCameraLight();
            light.setDirectionAngle(elevation, azimuth);
            light.setPosition(...light.getPosition().map((v) => v * 4));
            light.setPositional(true);
            light.setColor(...color);
        });
        offsets = solid ? lights.map((light) => [...light.getPosition()]) : null;
        followCamera();
    };
    syncLights(initialPreset);
    return { lights, syncLights, cameraSub: initialPreset ? camera.onModified(followCamera) : null };
}

function setupOrientationMarker(renderWindow, renderer) {
    if (!renderWindow?.getInteractor || !renderer) return null;
    try {
        const cubeActor = vtkAnnotatedCubeActor.newInstance();
        cubeActor.setDefaultStyle({
            text: '',
            fontStyle: 'bold',
            fontFamily: 'Arial',
            fontColor: 'white',
            fontSizeScale: 0.65,
            faceColor: '#0f172a',
            faceRotation: 0,
            edgeThickness: 0.1,
            edgeColor: '#475569',
        });
        cubeActor.setXPlusFaceProperty({ text: 'L', faceColor: '#1e293b' });
        cubeActor.setXMinusFaceProperty({ text: 'R', faceColor: '#1e293b' });
        cubeActor.setYPlusFaceProperty({ text: 'P', faceColor: '#1e293b' });
        cubeActor.setYMinusFaceProperty({ text: 'A', faceColor: '#1e293b' });
        cubeActor.setZPlusFaceProperty({ text: 'S', faceColor: '#1e293b' });
        cubeActor.setZMinusFaceProperty({ text: 'I', faceColor: '#1e293b' });

        const orientMarker = vtkOrientationMarkerWidget.newInstance({
            actor: cubeActor,
            interactor: renderWindow.getInteractor(),
            parentRenderer: renderer,
            viewportSize: 0.12,
            minPixelSize: 80,
            maxPixelSize: 120,
            interactiveRenderer: false,
        });
        orientMarker.setViewportCorner(vtkOrientationMarkerWidget.Corners.BOTTOM_RIGHT);
        orientMarker.setEnabled(true);
        return { orientMarker, cubeActor };
    } catch (orientationError) {
        console.warn('[VolumeViewer3D] Orientation cube setup failed:', orientationError);
        return null;
    }
}

async function addScreenshotWatermark(dataURL, { patientName, studyDate, preset, clinicName }) {
    if (typeof Image === 'undefined' || !dataURL?.startsWith?.('data:image')) return dataURL;
    try {
        const img = new Image();
        await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
            img.src = dataURL;
        });

        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const c = canvas.getContext('2d');
        if (!c) return dataURL;

        c.drawImage(img, 0, 0);
        const barH = Math.max(28, Math.round(img.height * 0.04));
        c.fillStyle = 'rgba(10, 20, 40, 0.82)';
        c.fillRect(0, 0, img.width, barH);

        c.fillStyle = '#FFFFFF';
        const fs = Math.max(11, Math.round(barH * 0.45));
        c.font = `500 ${fs}px sans-serif`;
        const watermark = `${patientName || 'Patient'} | ${studyDate || ''} | ${(preset || 'bone').toUpperCase()} | ${clinicName || ''}`;
        c.fillText(watermark, Math.round(img.width * 0.01), Math.round(barH * 0.68));
        return canvas.toDataURL('image/png');
    } catch (watermarkError) {
        console.warn('[VolumeViewer3D] Screenshot watermark failed:', watermarkError);
        return dataURL;
    }
}

async function buildPreviewSnapshot(imageData, sampleDist = 2.5) {
    if (typeof document === 'undefined' || !imageData) return null;
    const previewContainer = document.createElement('div');
    previewContainer.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:640px;height:480px;pointer-events:none;opacity:0;';
    document.body.appendChild(previewContainer);

    let fullScreenRenderer = null;
    let mapper = null;
    let actor = null;
    let ctfun = null;
    let ofun = null;
    let previewRenderer = null;
    let lights = [];

    try {
        fullScreenRenderer = vtkFullScreenRenderWindow.newInstance({
            container: previewContainer,
            background: BG_COLORS.bone,
        });
        const renderer = fullScreenRenderer.getRenderer();
        previewRenderer = renderer;
        const renderWindow = fullScreenRenderer.getRenderWindow();

        mapper = vtkVolumeMapper.newInstance();
        mapper.setInputData(imageData);
        mapper.setSampleDistance(sampleDist);
        mapper.setMaximumSamplesPerRay(280);
        mapper.setBlendModeToComposite();

        actor = vtkVolume.newInstance();
        actor.setMapper(mapper);

        ctfun = vtkColorTransferFunction.newInstance();
        ofun = vtkPiecewiseFunction.newInstance();
        const previewRange = imageData.getPointData().getScalars().getRange();
        const previewStats = computeClientScalarStats(imageData);
        const resolvedPreview = resolvePresetTransferFunction(DEFAULT_VOLUME_PRESET_ID, previewStats, {
            dataRange: previewRange,
        });
        resolvedPreview.colorPoints.forEach(([v, r, g, b]) => ctfun.addRGBPoint(v, r, g, b));
        resolvedPreview.opacityPoints.forEach(([v, a]) => ofun.addPoint(v, a));

        actor.getProperty().setRGBTransferFunction(0, ctfun);
        actor.getProperty().setScalarOpacity(0, ofun);
        actor.getProperty().setInterpolationTypeToLinear();
        applyBoneMaterial(actor, { dataRange: previewRange, ...resolvedPreview.material });
        applyOpacityUnitDistance(actor, imageData, resolvedPreview.unitDistanceMultiplier);
        renderer.addVolume(actor);

        const bounds = imageData.getBounds();
        const center = [
            (bounds[0] + bounds[1]) / 2,
            (bounds[2] + bounds[3]) / 2,
            (bounds[4] + bounds[5]) / 2,
        ];
        const maxDim = Math.max(bounds[1] - bounds[0], bounds[3] - bounds[2], bounds[5] - bounds[4]);
        ({ lights } = setupClinicalLights(renderer));
        renderer.resetCamera();
        renderWindow.render();

        const captures = renderWindow.captureImages?.('image/png', { scale: 1 });
        if (!Array.isArray(captures) || captures.length === 0) return null;
        return await captures[0];
    } catch (_) {
        return null;
    } finally {
        lights.forEach((light) => {
            try { previewRenderer?.removeLight?.(light); } catch (_) { }
            try { light?.delete?.(); } catch (_) { }
        });
        try { fullScreenRenderer?.getRenderer?.()?.removeVolume?.(actor); } catch (_) { }
        try { mapper?.delete?.(); } catch (_) { }
        try { actor?.delete?.(); } catch (_) { }
        try { ctfun?.delete?.(); } catch (_) { }
        try { ofun?.delete?.(); } catch (_) { }
        try { fullScreenRenderer?.delete?.(); } catch (_) { }
        previewContainer.remove();
    }
}

function disposeVolumeContext(ctx) {
    if (!ctx) return;
    disposeVtkPipeline(ctx, {
        disposeExtraActors: (targetCtx) => {
            disposeSurfacePickActor(targetCtx);
            disposeToothActors(targetCtx.renderer, targetCtx.labelActors || []);
            disposeOverlayActors(targetCtx.renderer, targetCtx.overlayActors || []);
            if (targetCtx.clipWidget?.widgetManager) {
                bumpVtkCleanupCounter('widgets');
            }
            if (targetCtx.mapper) bumpVtkCleanupCounter('mappers');
            if (targetCtx.actor) bumpVtkCleanupCounter('volumes');
            if (targetCtx.fullScreenRenderer) bumpVtkCleanupCounter('resources');
        },
    });
}

function positionCameraForView(ctx, viewName, zoom = 1.25, render = true) {
    const view = CAMERA_VIEWS[viewName];
    if (!ctx || !view) return false;

    const { renderer, renderWindow, imageData } = ctx;
    const camera = renderer.getActiveCamera();
    const bounds = imageData.getBounds();
    const center = [
        (bounds[0] + bounds[1]) / 2,
        (bounds[2] + bounds[3]) / 2,
        (bounds[4] + bounds[5]) / 2,
    ];
    const maxDim = Math.max(
        bounds[1] - bounds[0],
        bounds[3] - bounds[2],
        bounds[5] - bounds[4]
    );

    camera.setFocalPoint(center[0], center[1], center[2]);
    camera.setPosition(
        center[0] + view.position[0] * maxDim * 2,
        center[1] + view.position[1] * maxDim * 2,
        center[2] + view.position[2] * maxDim * 2
    );
    camera.setViewUp(view.viewUp[0], view.viewUp[1], view.viewUp[2]);
    camera.orthogonalizeViewUp?.();
    renderer.resetCamera(bounds);
    camera.zoom(zoom);
    applySafeCameraClippingRange(renderer, imageData);
    if (render) renderWindow.render();
    return true;
}

function hslToRgb(h, s, l) {
    const hue = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs((2 * l) - 1)) * s;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = l - (c / 2);

    let r = 0;
    let g = 0;
    let b = 0;

    if (hue < 60) [r, g, b] = [c, x, 0];
    else if (hue < 120) [r, g, b] = [x, c, 0];
    else if (hue < 180) [r, g, b] = [0, c, x];
    else if (hue < 240) [r, g, b] = [0, x, c];
    else if (hue < 300) [r, g, b] = [x, 0, c];
    else[r, g, b] = [c, 0, x];

    return [r + m, g + m, b + m];
}

function getToothColor(labelIndex) {
    return hslToRgb((labelIndex * 37) % 360, 0.68, 0.58);
}

function waitForNextFrame() {
    return new Promise((resolve) => {
        if (typeof window === 'undefined' || !window.requestAnimationFrame) {
            setTimeout(resolve, 0);
            return;
        }
        window.requestAnimationFrame(() => resolve());
    });
}

function createBinaryMaskImage(sourceImageData, labelValue) {
    const scalars = sourceImageData.getPointData()?.getScalars();
    const values = scalars?.getData?.();
    if (!values?.length) return null;

    const maskValues = new Uint8Array(values.length);
    let voxelCount = 0;
    for (let index = 0; index < values.length; index += 1) {
        if (values[index] === labelValue) {
            maskValues[index] = 1;
            voxelCount += 1;
        }
    }

    if (voxelCount === 0) return null;

    const maskImage = vtkImageData.newInstance();
    maskImage.setDimensions(...sourceImageData.getDimensions());
    maskImage.setSpacing(...sourceImageData.getSpacing());
    maskImage.setOrigin(...sourceImageData.getOrigin());
    maskImage.getPointData().setScalars(vtkDataArray.newInstance({
        name: `ToothLabel${labelValue}`,
        numberOfComponents: 1,
        values: maskValues,
    }));

    return { maskImage, voxelCount };
}

const VolumeViewer3D = ({
    study,
    onBack,
    onSwitchToSliceMode,
    onSwitchToLinkedMode = null,
    onSwitchSeries,
    onVolumeLoaded = null,
    onSurfaceClick = null,
    onImplantStateChange = null,
    planningRef = null,
    onOpenCapture = null,
    restoreCameraProvenance = null,
    linkedMode = false,
    isFullscreen: passedIsFullscreen,
    toggleFullscreen: passedToggleFullscreen,
    comparisonPaneId = null,
}) => {
    const { user } = useAuth();
    const deepDentalAiEnabled = isDeepDentalAiEnabled();
    const containerRef = useRef(null);
    const vtkCanvasContainerRef = useRef(null);
    const wrapperRef = useRef(null);
    const moreToolsMenuRef = useRef(null);
    const vtkContextRef = useRef(null);
    const pendingVtkRef = useRef(null);
    const overlayAbortRef = useRef(null);
    const overlayBuildIdRef = useRef(0);
    const autoToothLoadKeyRef = useRef(null);
    const onVolumeLoadedRef = useRef(onVolumeLoaded);
    const implantSkipPersistRef = useRef(false);
    const measurementSkipPersistRef = useRef(false);
    const measurementPersistTimerRef = useRef(null);
    const clipPlaneStateRef = useRef(null);
    const annotationHydrationKeyRef = useRef('');
    const surfaceTraceDraftRef = useRef([]);
    const surfaceTraceActiveRef = useRef(false);
    const surfacePointerRef = useRef(null);
    const surfaceMoveRafRef = useRef(0);
    const surfaceInputSchedulerRef = useRef(null);
    const brushDraftCentersRef = useRef([]);
    const brushTraceActiveRef = useRef(false);
    const brushPointerRef = useRef(null);
    const brushMoveRafRef = useRef(0);
    const brushInputSchedulerRef = useRef(null);
    const mprSyncMoveRafRef = useRef(0);
    const mprSyncPointerRef = useRef(null);
    const measurementPointerRef = useRef(null);
    const measurementInputSchedulerRef = useRef(null);
    const overlayDraftInputSchedulerRef = useRef(null);
    const overlayDraftPointerRef = useRef(null);
    const overlayDraftLastSetRef = useRef(0);
    const renderCoalescerRef = useRef(null);
    const cameraRevisionRef = useRef(0);
    const cameraProjectionRevisionRef = useRef(0);
    const measureHoverPointRef = useRef(null);
    const measureHoverSyncRafRef = useRef(0);
    const measureHoverSyncFrameRef = useRef(0);
    const lastSyncedMeasureHoverPointRef = useRef(null);
    const lastMeasurePickTimeRef = useRef(0);
    const lastMeasurePickDurationRef = useRef(20);
    const lastBrushRenderRef = useRef(0);
    const annotationInteractionQualityRef = useRef(null);
    const heatmapVolumeActorRef = useRef(null);
    const lastPickDurationRef = useRef(20);
    const projectionCacheRef = useRef({ key: null, cache: new Map() });
    const renderedAnnotationIdsRef = useRef(new Map());
    const annotationHistoryRef = useRef([]);
    const annotationRedoRef = useRef([]);
    const measurementHistoryRef = useRef([]);
    const measurementRedoRef = useRef([]);
    const measurements3DRef = useRef([]);
    const polylineMeasurementsRef = useRef([]);
    const undoToastTimerRef = useRef(null);
    const interactorEventsBoundRef = useRef(true);
    const autoRotateIntervalRef = useRef(null);
    const autoRotateResumeTimerRef = useRef(null);
    const autoRotatePausedRef = useRef(false);
    const previewObjectUrlRef = useRef(null);
    const surfacePickWorkerRef = useRef(null);
    const surfacePickWorkerRequestIdRef = useRef(0);
    const surfacePickWorkerPendingRef = useRef(new Map());
    const surfacePickWorkerFailedRef = useRef(false);
    const lastSurfacePickAnchorRef = useRef(null);
    const measurementLabelStoreRef = useRef(createMeasurementLabelPositionStore());
    const measurementLabelsRef = useRef([]);
    const updateMeasurementLabelPositionsRef = useRef(null);
    const annotationCanvasRef = useRef(null);
    if (!brushInputSchedulerRef.current) {
        brushInputSchedulerRef.current = createRafInputScheduler();
    }
    if (!surfaceInputSchedulerRef.current) {
        surfaceInputSchedulerRef.current = createRafInputScheduler();
    }
    if (!measurementInputSchedulerRef.current) {
        measurementInputSchedulerRef.current = createRafInputScheduler();
    }
    if (!overlayDraftInputSchedulerRef.current) {
        overlayDraftInputSchedulerRef.current = createRafInputScheduler();
    }
    if (!renderCoalescerRef.current) {
        renderCoalescerRef.current = createRenderCoalescer({
            render: () => vtkContextRef.current?.renderWindow?.render?.(),
        });
    }

    // Core state
    const [loading, setLoading] = useState(true);
    const [loadingStage, setLoadingStage] = useState('Connecting...');
    const [loadingProgress, setLoadingProgress] = useState(0);
    const [vtiChunkProgress, setVtiChunkProgress] = useState([]);
    const [suppressionProgress, setSuppressionProgress] = useState(0);
    const [previewImage, setPreviewImage] = useState(null);
    const [volumeWasCached, setVolumeWasCached] = useState(false);
    const [error, setError] = useState(null);
    const [webglContextLost, setWebglContextLost] = useState(false);
    const [recoveryNonce, setRecoveryNonce] = useState(0);
    const [safeModeKey, setSafeModeKey] = useState(null);
    const mountedRef = useRef(true);
    const [preset, setPreset] = useState(DEFAULT_VOLUME_PRESET_ID);
    const [autoRotate, setAutoRotate] = useState(false);
    const [containerReady, setContainerReady] = useState(false);
    const [volumeInfo, setVolumeInfo] = useState(null);
    const [quality, setQuality] = useState(() => {
        const initStudyKey = study?.folderName || study?.id || '';
        const initSeriesUid = study?.selectedSeriesUid || '';
        const saved = volumeViewStateCache.get(buildViewStateKey(initStudyKey, initSeriesUid));
        // Check the size before requesting a default or previously automatic Native tier.
        const savedTier = saved?.volumeTier && normalizeVolumeTier(saved.volumeTier);
        return savedTier && savedTier !== 'native' ? savedTier : null;
    });
    const [stlExporting, setStlExporting] = useState(false);
    const [stlError, setStlError] = useState(null);
    const [surfacePickLoading, setSurfacePickLoading] = useState(false);
    const [projectionTick, setProjectionTick] = useState(0);
    const qualityRef = useRef(quality);
    const presetRef = useRef(DEFAULT_VOLUME_PRESET_ID);
    const presetGenerationRef = useRef(0);
    const presetTransitionTimersRef = useRef([]);
    const clearPresetTransitionTimers = useCallback(() => {
        presetTransitionTimersRef.current.forEach((timerId) => clearTimeout(timerId));
        presetTransitionTimersRef.current = [];
    }, []);
    const initialHqStageRef = useRef({ pending: false, rafId: 0, timerId: null });
    const cancelInitialHqPromotion = useCallback(() => {
        const stage = initialHqStageRef.current;
        if (stage.rafId) {
            cancelAnimationFrame(stage.rafId);
            stage.rafId = 0;
        }
        if (stage.timerId) {
            clearTimeout(stage.timerId);
            stage.timerId = null;
        }
        stage.pending = false;
    }, []);
    const [clientScalarStats, setClientScalarStats] = useState(null);
    const scalarStatsRef = useRef(null);
    const [boneThresholdVtk, setBoneThresholdVtk] = useState(0.35);
    const [thresholdBoundsVtk, setThresholdBoundsVtk] = useState([0.15, 0.85]);
    const [surfaceOpacity, setSurfaceOpacity] = useState(0.96);
    const [shadingSharpness, setShadingSharpness] = useState(0.68);
    const [hqIdleShadows, setHqIdleShadows] = useState(true);
    const [surfaceControlsOpen, setSurfaceControlsOpen] = useState(true);
    const [cropBounds, setCropBounds] = useState(createDefaultCropBounds);
    const [cropPanelOpen, setCropPanelOpen] = useState(false);
    const [activeCameraView, setActiveCameraView] = useState('front');
    const cropBoundsRef = useRef(createDefaultCropBounds());
    const thresholdOverriddenRef = useRef(false);
    const boneThresholdVtkRef = useRef(0.35);
    const surfaceOpacityRef = useRef(0.96);
    const shadingSharpnessRef = useRef(0.68);
    const hqIdleShadowsRef = useRef(hqIdleShadows);

    const resolveStaticShadowOverrides = useCallback((presetId) => {
        if (!hqIdleShadowsRef.current || annotationInteractionQualityRef.current?.isActive()) return {};
        const normalized = normalizePresetId(presetId);
        if (normalized === DEFAULT_VOLUME_PRESET_ID) return SOLID_BONE_SHADOWS;
        if (!OTHER_IDLE_SHADOW_PRESETS.has(normalized)) return {};
        return {
            volumetricScatteringBlending: 0.22,
            globalIlluminationReach: 0.32,
            anisotropy: 0.18,
        };
    }, []);

    // Interactive planning tools
    const [clippingMode, setClippingMode] = useState(false);
    const [clipError, setClipError] = useState(null);
    const [measureMode3D, setMeasureMode3D] = useState(false);
    const [measurePoints, setMeasurePoints] = useState([]);
    const measurePointsRef = useRef([]);
    useEffect(() => {
        measurePointsRef.current = measurePoints;
    }, [measurePoints]);
    const [measureHoverPoint, setMeasureHoverPoint] = useState(null);
    const [measurements3D, setMeasurements3D] = useState([]);
    const [polylineMeasureMode, setPolylineMeasureMode] = useState(false);
    const [polylineMeasurements, setPolylineMeasurements] = useState([]);
    const [polylineDraft, setPolylineDraft] = useState([]);
    const [heatmapOverlayMode, setHeatmapOverlayMode] = useState(false);
    const [heatmapOpacity, setHeatmapOpacity] = useState(0.4);
    const [measurementRevision, setMeasurementRevision] = useState(0);
    const [geometryReport, setGeometryReport] = useState(null);
    const [undoToast, setUndoToast] = useState(null);
    const [showNerveOverlay, setShowNerveOverlay] = useState(false);
    const [nerveLoading, setNerveLoading] = useState(false);
    const [nerveError, setNerveError] = useState(null);
    const [nerveInfo, setNerveInfo] = useState(null);
    const [implantPlannerOpen, setImplantPlannerOpen] = useState(false);
    const [nervePanelOpen, setNervePanelOpen] = useState(false);
    const [implantPlaceMode, setImplantPlaceMode] = useState(false);
    const [implantDiameter, setImplantDiameter] = useState(4.1);
    const [implantLength, setImplantLength] = useState(10);
    const [implantBrand, setImplantBrand] = useState('Straumann');
    const [implantGeometryType, setImplantGeometryType] = useState(DEFAULT_IMPLANT_GEOMETRY_TYPE);
    const [implantPlacements, setImplantPlacements] = useState([]);
    const [implantHistory, setImplantHistory] = useState(() => createImplantHistory('default'));
    const [selectedImplantId, setSelectedImplantId] = useState(null);
    const [implantCollisions, setImplantCollisions] = useState([]);
    const [implantBoundaryWarnings, setImplantBoundaryWarnings] = useState([]);
    const [implantNerveWarnings, setImplantNerveWarnings] = useState([]);
    const [implantClearancesById, setImplantClearancesById] = useState({});
    const [implantSafetyZonesVisible, setImplantSafetyZonesVisible] = useState(false);
    const [implantGizmoMode, setImplantGizmoMode] = useState('translate');
    const [implantGizmoDragging, setImplantGizmoDragging] = useState(false);
    const [implantBodyDragging, setImplantBodyDragging] = useState(false);
    const [translucentBone, setTranslucentBone] = useState(false);
    const translucentBoneRef = useRef(false);
    translucentBoneRef.current = translucentBone;
    const [nerveCanals, setNerveCanals] = useState(() => createDefaultNerveCanals());
    const nerveCanalsRef = useRef(nerveCanals);
    nerveCanalsRef.current = nerveCanals;
    const [activeNerveCanalId, setActiveNerveCanalId] = useState('ian_left');
    const [nerveTraceCanalId, setNerveTraceCanalId] = useState(null);
    const nerveTraceCanalIdRef = useRef(null);
    nerveTraceCanalIdRef.current = nerveTraceCanalId;
    const [nerveControlPointDragging, setNerveControlPointDragging] = useState(false);
    const liveClearanceListenersRef = useRef(new Set());
    const preSampledNerveCanalsRef = useRef([]);
    const liveNerveCanalsRef = useRef(null);
    const [implantError, setImplantError] = useState(null);
    const [mprSyncEnabled, setMprSyncEnabled] = useState(false);
    useEffect(() => {
        if (linkedMode) {
            setMprSyncEnabled(true);
        }
    }, [linkedMode]);
    const [aiReportOpen, setAiReportOpen] = useState(false);
    const [aiReport, setAiReport] = useState('');
    const [aiReportLoading, setAiReportLoading] = useState(false);
    const [aiReportError, setAiReportError] = useState(null);
    const [densityHistogram, setDensityHistogram] = useState(null);
    const [densityLoading, setDensityLoading] = useState(false);
    const [densityError, setDensityError] = useState(null);
    const [showMischPanel, setShowMischPanel] = useState(true);
    const [showSinusPanel, setShowSinusPanel] = useState(false);
    const [sinusRoi, setSinusRoi] = useState(ROI_PRESETS.full_maxilla.roi);
    const [densityRoi, setDensityRoi] = useState(ROI_PRESETS.full_volume.roi);
    const [densityRoiLabel, setDensityRoiLabel] = useState('Full Volume');
    const [reportModalOpen, setReportModalOpen] = useState(false);
    const [exportingReport, setExportingReport] = useState(false);
    const [reportWarningMessage, setReportWarningMessage] = useState('');
    const [regionCaptureMode, setRegionCaptureMode] = useState(false);
    const [regionCapturing, setRegionCapturing] = useState(false);
    const [captureDraft, setCaptureDraft] = useState(null);
    const [captureSaving, setCaptureSaving] = useState(false);
    const [captureSaveError, setCaptureSaveError] = useState('');
    const [studyCapturesCount, setStudyCapturesCount] = useState(0);
    const [captureToast, setCaptureToast] = useState(null);
    const captureDraftUrlRef = useRef(null);
    const restoredProvenanceIdRef = useRef(null);

    const refreshStudyCapturesCount = useCallback(async () => {
        if (!study?.id) return;
        try {
            const list = await listStudyCaptures(study.id);
            setStudyCapturesCount(list.length);
        } catch (_) {
            // Non-critical count badge
        }
    }, [study?.id]);

    useEffect(() => {
        refreshStudyCapturesCount();
    }, [refreshStudyCapturesCount]);
    const [viewerSize, setViewerSize] = useState({ width: 0, height: 0 });
    const [annotateMode, setAnnotateMode] = useState(false);
    const [annotationTool, setAnnotationTool] = useState('arrow');
    const [annotations, setAnnotations] = useState([]);
    const [annotationHistoryRevision, setAnnotationHistoryRevision] = useState(0);
    const [activeAnnotationColor, setActiveAnnotationColor] = useState(ANNOTATION_COLORS.arrow);
    const [annotationCustomColor, setAnnotationCustomColor] = useState('#4fd1c5');
    const [worldOverlayDraft, setWorldOverlayDraft] = useState(null);
    const worldOverlayDraftRef = useRef(null);
    useEffect(() => {
        worldOverlayDraftRef.current = worldOverlayDraft;
    }, [worldOverlayDraft]);
    const [textDraft3D, setTextDraft3D] = useState(null);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [snapshots, setSnapshots] = useState([]);
    const [snapshotsLoading, setSnapshotsLoading] = useState(false);
    const [measurementLabelsVisible, setMeasurementLabelsVisible] = useState(true);
    const measurementLabelProjectionKeyRef = useRef('');
    const measurementLabelSignatureRef = useRef('');
    const [snapshotOverlay, setSnapshotOverlay] = useState(null);
    const [sessionModalMode, setSessionModalMode] = useState(null);
    const [sessionSaving, setSessionSaving] = useState(false);
    const [sessionError, setSessionError] = useState('');
    const [reviewError, setReviewError] = useState('');
    const [qualityGateOpen, setQualityGateOpen] = useState(false);
    const [annotationQualityScore, setAnnotationQualityScore] = useState(() => {
        try {
            const stored = sessionStorage.getItem('xcore.annotationQualityScore');
            return stored ? JSON.parse(stored) : null;
        } catch (_) {
            return null;
        }
    });
    const qualityScoreTimerRef = useRef(null);
    const [brushRadiusMm, setBrushRadiusMm] = useState(BRUSH_RADIUS_DEFAULT_MM);
    const [brushOperation, setBrushOperation] = useState('add');
    const [selectedWorldAnnotationId, setSelectedWorldAnnotationId] = useState(null);

    const selectedWorldAnnotation = useMemo(
        () => annotations.find((annotation) => annotation.id === selectedWorldAnnotationId) || null,
        [annotations, selectedWorldAnnotationId]
    );

    useEffect(() => {
        measurements3DRef.current = measurements3D;
    }, [measurements3D]);

    useEffect(() => {
        polylineMeasurementsRef.current = polylineMeasurements;
    }, [polylineMeasurements]);

    const showUndoToast = useCallback((message) => {
        setUndoToast(message);
        if (undoToastTimerRef.current) clearTimeout(undoToastTimerRef.current);
        undoToastTimerRef.current = setTimeout(() => {
            setUndoToast(null);
            undoToastTimerRef.current = null;
        }, 2000);
    }, []);

    const pushAnnotationChange = useCallback((updater) => {
        setAnnotations((current) => {
            annotationHistoryRef.current = [
                ...annotationHistoryRef.current.slice(-(MAX_UNDO_STEPS - 1)),
                current,
            ];
            annotationRedoRef.current = [];
            return typeof updater === 'function' ? updater(current) : updater;
        });
        setAnnotationHistoryRevision((value) => value + 1);
    }, []);

    const applyMeasurementChange = useCallback((updater) => {
        const previous = {
            measurements3D: measurements3DRef.current,
            polylineMeasurements: polylineMeasurementsRef.current,
        };
        const next = typeof updater === 'function' ? updater(previous) : updater;
        if (!next) return;

        measurementHistoryRef.current = [
            ...measurementHistoryRef.current.slice(-(MAX_UNDO_STEPS - 1)),
            previous,
        ];
        measurementRedoRef.current = [];
        measurements3DRef.current = next.measurements3D || [];
        polylineMeasurementsRef.current = next.polylineMeasurements || [];
        setMeasurements3D(measurements3DRef.current);
        setPolylineMeasurements(polylineMeasurementsRef.current);
        setMeasurementRevision((value) => value + 1);
    }, []);

    const deleteSelectedWorldAnnotation = useCallback(() => {
        if (!selectedWorldAnnotationId) return;
        pushAnnotationChange((current) => current.filter((annotation) => annotation.id !== selectedWorldAnnotationId));
        setSelectedWorldAnnotationId(null);
        setManualSegmentationError(null);
    }, [pushAnnotationChange, selectedWorldAnnotationId]);

    const revokePreviewObjectUrl = useCallback(() => {
        if (!previewObjectUrlRef.current) return;
        try {
            URL.revokeObjectURL(previewObjectUrlRef.current);
        } catch (_) { }
        previewObjectUrlRef.current = null;
    }, []);

    const updatePreviewImageUrl = useCallback((nextUrl) => {
        if (previewObjectUrlRef.current && previewObjectUrlRef.current !== nextUrl) {
            try {
                URL.revokeObjectURL(previewObjectUrlRef.current);
            } catch (_) { }
            previewObjectUrlRef.current = null;
        }
        if (nextUrl?.startsWith?.('blob:')) {
            previewObjectUrlRef.current = nextUrl;
        }
        setPreviewImage(nextUrl);
    }, []);

    const [manualSegmentationExporting, setManualSegmentationExporting] = useState(false);
    const [manualMaskExporting, setManualMaskExporting] = useState(false);
    const [manualSegmentationError, setManualSegmentationError] = useState(null);

    // Slab
    const [slabThickness, setSlabThickness] = useState(SLAB_DEFAULT_MM);
    const [slabEnabled, setSlabEnabled] = useState(false);
    const slabThicknessRef = useRef(SLAB_DEFAULT_MM);
    const slabEnabledRef = useRef(false);

    // Window/Level (Brightness/Contrast)
    const [windowCenter, setWindowCenter] = useState(WL_DEFAULTS.bone.center);
    const [windowWidth, setWindowWidth] = useState(WL_DEFAULTS.bone.width);

    // Invert (film negative)
    const [inverted, setInverted] = useState(false);

    // Fullscreen
    const [localIsFullscreen, setLocalIsFullscreen] = useState(false);
    const isFullscreen = passedIsFullscreen !== undefined ? passedIsFullscreen : localIsFullscreen;
    const [showMoreTools, setShowMoreTools] = useState(false);

    // Series panel
    const [showSeriesPanel, setShowSeriesPanel] = useState(false);
    const [showMetadataPanel, setShowMetadataPanel] = useState(false);
    const [showTeethOverlay, setShowTeethOverlay] = useState(false);
    const [teethLoading, setTeethLoading] = useState(false);
    const [teethError, setTeethError] = useState(null);
    const [toothOverlayLoaded, setToothOverlayLoaded] = useState(false);
    const [toothOverlayAvailable, setToothOverlayAvailable] = useState(false);

    // Stable study key & 3D view state key for caching (decoupled from unstable study object identity)
    const studyRef = useRef(study);
    studyRef.current = study;
    const readOnly = !canMutatePlanningState(study ?? {});
    const studyKey = useMemo(() => study?.folderName || study?.id || '', [study?.folderName, study?.id]);
    const seriesUid = useMemo(() => study?.selectedSeriesUid || '', [study?.selectedSeriesUid]);
    const volumeTier = normalizeVolumeTier(quality || 'high');
    const cacheKey = useMemo(
        () => buildVolumeCacheKey(studyKey, seriesUid, volumeTier),
        [studyKey, seriesUid, volumeTier]
    );
    const viewStateKey = useMemo(
        () => buildViewStateKey(studyKey, seriesUid),
        [studyKey, seriesUid]
    );
    const implantStorageKey = useMemo(() => `xcore.implants.${studyKey || 'study'}__${seriesUid || 'default'}`, [studyKey, seriesUid]);
    const nerveStorageKey = useMemo(() => `xcore.nerve_canals.${studyKey || 'study'}__${seriesUid || 'default'}`, [studyKey, seriesUid]);
    const nerveSkipPersistRef = useRef(false);
    const measurementStorageKey = useMemo(() => `xcore.measurements3d.${studyKey || 'study'}__${seriesUid || 'default'}`, [studyKey, seriesUid]);
    const clipStorageKey = useMemo(() => `xcore.clipPlane.${studyKey || 'study'}__${seriesUid || 'default'}`, [studyKey, seriesUid]);
    const brushRadiusStorageKey = useMemo(() => `xcore.brushRadius.${studyKey || 'study'}__${seriesUid || 'default'}`, [studyKey, seriesUid]);
    const annotationCustomColorStorageKey = useMemo(() => 'xcore.annotationCustomColor', []);
    const showBack = typeof onBack === 'function';
    const allowSeriesSwitch = !study?.readOnly && typeof onSwitchSeries === 'function';
    const reviewMode = useMemo(() => {
        if (typeof window === 'undefined') return false;
        return new URLSearchParams(window.location.search).get('mode') === 'review';
    }, []);
    const measurementCount = measurements3D.length + polylineMeasurements.length;
    const canUseBackendSessions = useMemo(
        () => /^\d+$/.test(String(study?.id || '')),
        [study?.id]
    );
    const currentSeriesInfo = useMemo(() => {
        const series = Array.isArray(study?.series) ? study.series : [];
        if (!seriesUid) return series.find((item) => item.classification === '3D') || null;
        return series.find((item) => item.series_uid === seriesUid) || null;
    }, [study?.series, seriesUid]);
    const knownLabelCount = Number(currentSeriesInfo?.num_labels || 0);
    const canLoadTeethOverlay = Boolean((currentSeriesInfo?.has_labels && knownLabelCount > 0) || toothOverlayAvailable || toothOverlayLoaded || teethLoading);
    const shouldShowTeethToggle = Boolean(currentSeriesInfo && currentSeriesInfo.classification !== '2D');
    const { metadata, loading: metadataLoading, error: metadataError } = useStudyMetadata(study, {
        enabled: !!studyKey,
    });
    useEffect(() => {
        if (quality || !studyKey) return undefined;
        if (metadata || metadataError) {
            setQuality(initialVolumeTier(metadata?.dimensions));
            return undefined;
        }
        // A slow or unavailable metadata request must not block the viewer.
        const timer = setTimeout(() => setQuality('high'), 2500);
        return () => clearTimeout(timer);
    }, [metadata, metadataError, quality, studyKey]);

    const safeMode = safeModeKey === viewStateKey;
    useEffect(() => {
        setWebglContextLost(false);
    }, [viewStateKey]);

    const retryInSafeMode = useCallback(() => {
        const tier = qualityRef.current === 'fast' ? 'fast' : 'standard';
        hqIdleShadowsRef.current = false;
        setHqIdleShadows(false);
        qualityRef.current = tier;
        setQuality(tier);
        setSafeModeKey(viewStateKey);
        setError(null);
        setWebglContextLost(false);
        setLoading(true);
        setRecoveryNonce((nonce) => nonce + 1);
    }, [viewStateKey]);
    const effectiveScalarStats = useMemo(
        () => resolveVolumeScalarStats(metadata?.scalar_stats, clientScalarStats),
        [metadata?.scalar_stats, clientScalarStats]
    );
    useEffect(() => {
        scalarStatsRef.current = effectiveScalarStats;
        if (vtkContextRef.current) {
            vtkContextRef.current.scalarStats = effectiveScalarStats;
        }
        if (effectiveScalarStats && cacheKey) {
            volumeCache.updateMeta(cacheKey, { scalarStats: effectiveScalarStats });
        }
    }, [effectiveScalarStats, cacheKey]);

    const implantPlacementsRef = useRef(implantPlacements);
    implantPlacementsRef.current = implantPlacements;
    const selectedImplantIdRef = useRef(selectedImplantId);
    selectedImplantIdRef.current = selectedImplantId;
    const implantClearancesByIdRef = useRef(implantClearancesById);
    implantClearancesByIdRef.current = implantClearancesById;
    const implantSafetyZonesVisibleRef = useRef(implantSafetyZonesVisible);
    implantSafetyZonesVisibleRef.current = implantSafetyZonesVisible;

    const persistCurrent3DViewState = useCallback((ctxOverride = null) => {
        if (!viewStateKey) return;
        const ctx = ctxOverride || vtkContextRef.current;
        const camera = ctx?.renderer?.getActiveCamera?.();
        const cameraPose = camera ? {
            position: [...camera.getPosition()],
            focalPoint: [...camera.getFocalPoint()],
            viewUp: [...camera.getViewUp()],
            parallelScale: camera.getParallelScale?.(),
            clippingRange: [...camera.getClippingRange()],
        } : null;

        volumeViewStateCache.set(viewStateKey, {
            preset: presetRef.current,
            volumeTier: normalizeVolumeTier(qualityRef.current),
            boneThresholdVtk: boneThresholdVtkRef.current,
            thresholdOverridden: thresholdOverriddenRef.current,
            surfaceOpacity: surfaceOpacityRef.current,
            shadingSharpness: shadingSharpnessRef.current,
            cropBounds: sanitizeCropBounds(cropBoundsRef.current),
            activeCameraView: ctx?.activeCameraView || 'front',
            camera: cameraPose,
            scalarStats: scalarStatsRef.current || null,
            implants: implantPlacementsRef.current || [],
            selectedImplantId: selectedImplantIdRef.current ?? null,
            clearancesById: implantClearancesByIdRef.current || {},
            safetyZonesVisible: Boolean(implantSafetyZonesVisibleRef.current),
        });
    }, [viewStateKey]);

    // Single authoritative render-state invariant guard for the 3D volume actor,
    // blend mode, clipping planes, and camera clipping range.
    const syncVolumeRenderState = useCallback((ctxOverride = null, options = {}) => {
        const ctx = ctxOverride || vtkContextRef.current;
        if (!ctx?.actor || !ctx?.mapper) return;

        const activePreset = normalizePresetId(options.preset ?? presetRef.current);
        const isProjection = activePreset === 'mip' || activePreset === 'xray';
        ctx.activePreset = activePreset;
        ctx.actor.setVisibility?.(true);

        if (activePreset === 'mip') {
            ctx.mapper.setBlendModeToMaximumIntensity?.();
        } else {
            ctx.mapper.setBlendModeToComposite?.();
        }

        if (!isProjection) {
            slabEnabledRef.current = false;
            ctx.slabClippingActive = false;
        }

        ctx.cropBounds = sanitizeCropBounds(ctx.cropBounds ?? cropBoundsRef.current);
        syncMapperClipping(ctx, Boolean(isProjection && slabEnabledRef.current && ctx.slabClippingActive), false);
        applySafeCameraClippingRange(ctx.renderer, ctx.imageData);

        if (options.render !== false) {
            ctx.renderWindow?.render?.();
        }
    }, []);

    const clearCaptureDraft = useCallback(() => {
        if (captureDraftUrlRef.current) {
            URL.revokeObjectURL(captureDraftUrlRef.current);
            captureDraftUrlRef.current = null;
        }
        setCaptureDraft(null);
        setCaptureSaveError('');
    }, []);

    useEffect(() => () => {
        if (captureDraftUrlRef.current) {
            URL.revokeObjectURL(captureDraftUrlRef.current);
            captureDraftUrlRef.current = null;
        }
    }, []);

    const getMmPerViewportPx = useCallback((viewportSize) => {
        const camera = vtkContextRef.current?.renderer?.getActiveCamera?.();
        const vh = Math.max(1, Number(viewportSize?.height) || 600);
        if (!camera) return 0.15;
        let parallelScaleView = camera.getParallelScale?.();
        if (!camera.getParallelProjection?.() || !Number.isFinite(parallelScaleView) || parallelScaleView <= 0) {
            const pos = camera.getPosition();
            const fp = camera.getFocalPoint();
            const dist = Math.hypot(fp[0] - pos[0], fp[1] - pos[1], fp[2] - pos[2]);
            const viewAngle = Number(camera.getViewAngle?.()) || 30;
            parallelScaleView = Math.max(1, dist * Math.tan(((viewAngle * Math.PI) / 180) / 2));
        }
        return (2 * parallelScaleView) / vh;
    }, []);

    const computeCapturePhysicalPreview = useCallback((rect, viewportSize) => {
        const camera = vtkContextRef.current?.renderer?.getActiveCamera?.();
        if (!camera || !rect || !viewportSize?.width || !viewportSize?.height) return null;
        const res = computeOrthoSubFrustumCamera({
            position: camera.getPosition(),
            focalPoint: camera.getFocalPoint(),
            viewUp: camera.getViewUp(),
            parallelProjection: camera.getParallelProjection(),
            parallelScale: camera.getParallelScale(),
            viewAngle: camera.getViewAngle(),
        }, rect, viewportSize, 1440);
        return { widthMm: res.physicalWidthMm, heightMm: res.physicalHeightMm };
    }, []);

    const executeOrthoRegionCapture = useCallback(async ({ rect, viewportSize, preset: aspectPreset }) => {
        const ctx = vtkContextRef.current;
        if (!ctx?.renderer || !ctx?.renderWindow || !ctx?.openGLRenderWindow || !ctx?.mapper || !ctx?.imageData) {
            setCaptureSaveError('3D viewport is still initializing. Please wait a moment and try again.');
            return;
        }
        setRegionCapturing(true);
        setCaptureSaveError('');
        const { renderer, renderWindow, openGLRenderWindow, mapper, imageData } = ctx;
        const camera = renderer.getActiveCamera();

        const origCam = {
            position: [...camera.getPosition()],
            focalPoint: [...camera.getFocalPoint()],
            viewUp: [...camera.getViewUp()],
            parallelProjection: Boolean(camera.getParallelProjection()),
            parallelScale: camera.getParallelScale(),
            viewAngle: camera.getViewAngle(),
        };
        const origSize = openGLRenderWindow.getSize?.() || [viewportSize.width, viewportSize.height];
        const origSampleDist = mapper.getSampleDistance?.();
        const origImageSampleDist = mapper.getImageSampleDistance?.();
        const origAutoAdjust = mapper.getAutoAdjustSampleDistances?.();
        const origMaxSamples = mapper.getMaximumSamplesPerRay?.();

        try {
            const sub = computeOrthoSubFrustumCamera(origCam, rect, viewportSize, 1024);
            const spacing = imageData.getSpacing?.() || [0.39, 0.39, 0.39];
            const minSpacing = Math.min(...spacing.map((s) => Math.abs(s) || 0.39));

            const origW = Math.max(1, Number(origSize?.[0]) || Math.round(viewportSize.width));
            const origH = Math.max(1, Number(origSize?.[1]) || Math.round(viewportSize.height));
            const selAspect = rect.width / Math.max(1, rect.height);
            const canvasAspect = origW / origH;
            const renderParallelScale = selAspect > canvasAspect
                ? sub.camera.parallelScale * (selAspect / canvasAspect)
                : sub.camera.parallelScale;

            camera.setPosition(...sub.camera.position);
            camera.setFocalPoint(...sub.camera.focalPoint);
            camera.setViewUp(...sub.camera.viewUp);
            camera.setParallelProjection(true);
            camera.setParallelScale(renderParallelScale);
            applySafeCameraClippingRange(renderer, imageData);

            mapper.setAutoAdjustSampleDistances?.(false);
            mapper.setImageSampleDistance?.(1.0);
            mapper.setSampleDistance?.(Math.max(minSpacing * 0.65, 0.24));
            mapper.setMaximumSamplesPerRay?.(1000);

            let dataUrl = null;
            if (typeof openGLRenderWindow.captureNextImage === 'function') {
                const capturePromise = openGLRenderWindow.captureNextImage('image/png');
                renderWindow.render();
                dataUrl = await capturePromise;
            } else {
                renderWindow.render();
                const canvas = openGLRenderWindow.getCanvas?.() || vtkCanvasContainerRef.current?.querySelector('canvas');
                dataUrl = canvas?.toDataURL?.('image/png') || null;
            }

            if (!dataUrl || !dataUrl.startsWith('data:image/')) {
                throw new Error('WebGL capture returned an empty image');
            }

            // Crop exact selection aspect ratio from the live-sized WebGL frame offscreen (zero WebGL resize blink!)
            const blob = await new Promise((resolve, reject) => {
                const img = new Image();
                img.onload = () => {
                    try {
                        const iw = img.naturalWidth || origW;
                        const ih = img.naturalHeight || origH;
                        const imgAspect = iw / Math.max(1, ih);
                        let cropW = iw;
                        let cropH = ih;
                        if (selAspect > imgAspect) {
                            cropH = Math.max(1, Math.round(iw / selAspect));
                        } else {
                            cropW = Math.max(1, Math.round(ih * selAspect));
                        }
                        const cropX = Math.max(0, Math.round((iw - cropW) / 2));
                        const cropY = Math.max(0, Math.round((ih - cropH) / 2));

                        const outCanvas = document.createElement('canvas');
                        outCanvas.width = sub.outputWidth;
                        outCanvas.height = sub.outputHeight;
                        const octx = outCanvas.getContext('2d');
                        octx.imageSmoothingEnabled = true;
                        octx.imageSmoothingQuality = 'high';
                        octx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, sub.outputWidth, sub.outputHeight);
                        outCanvas.toBlob((b) => (b && b.size > 0 ? resolve(b) : reject(new Error('Empty capture blob'))), 'image/png');
                    } catch (cropErr) {
                        reject(cropErr);
                    }
                };
                img.onerror = () => reject(new Error('Failed to decode WebGL capture frame'));
                img.src = dataUrl;
            });

            const previewUrl = URL.createObjectURL(blob);
            if (captureDraftUrlRef.current) {
                URL.revokeObjectURL(captureDraftUrlRef.current);
            }
            captureDraftUrlRef.current = previewUrl;

            const activePresetId = presetRef.current || DEFAULT_VOLUME_PRESET_ID;
            const captureMode = (activePresetId === 'xray' || activePresetId === 'mip') ? 'xray_slab' : 'ortho_3d';
            const shortTitle = aspectPreset?.widthMm
                ? aspectPreset.label
                : (captureMode === 'xray_slab' ? 'X-Ray Slab' : '3D Ortho');

            setCaptureDraft({
                blob,
                previewUrl,
                captureMode,
                pixelSpacingMm: sub.pixelSpacingMm,
                physicalWidthMm: sub.physicalWidthMm,
                physicalHeightMm: sub.physicalHeightMm,
                outputWidth: sub.outputWidth,
                outputHeight: sub.outputHeight,
                radiographType: aspectPreset?.radiographType || 'OTHER',
                defaultTitle: shortTitle,
                provenance: {
                    ...sub.provenance,
                    preset: activePresetId,
                    bone_threshold_vtk: boneThresholdVtkRef.current,
                    surface_opacity: surfaceOpacityRef.current,
                    crop_bounds: cropBoundsRef.current,
                    source_camera: origCam,
                },
            });
            setRegionCaptureMode(false);
        } catch (err) {
            console.error('[VolumeViewer3D] Orthographic region capture failed:', err);
            setCaptureSaveError(err?.message || 'Failed to render orthographic region');
        } finally {
            camera.setPosition(...origCam.position);
            camera.setFocalPoint(...origCam.focalPoint);
            camera.setViewUp(...origCam.viewUp);
            camera.setParallelProjection(origCam.parallelProjection);
            if (Number.isFinite(origCam.parallelScale)) {
                camera.setParallelScale(origCam.parallelScale);
            }
            if (Number.isFinite(origCam.viewAngle)) {
                camera.setViewAngle(origCam.viewAngle);
            }
            if (typeof origAutoAdjust === 'boolean') mapper.setAutoAdjustSampleDistances?.(origAutoAdjust);
            if (Number.isFinite(origImageSampleDist)) mapper.setImageSampleDistance?.(origImageSampleDist);
            if (Number.isFinite(origSampleDist)) mapper.setSampleDistance?.(origSampleDist);
            if (Number.isFinite(origMaxSamples)) mapper.setMaximumSamplesPerRay?.(origMaxSamples);
            syncVolumeRenderState(ctx);
            applySafeCameraClippingRange(renderer, imageData);
            renderWindow.render();
            setRegionCapturing(false);
        }
    }, [syncVolumeRenderState]);

    const handleConfirmSaveCapture = useCallback(async ({ title, createCase, caseId = null, openAfterSave = true }) => {
        if (!captureDraft?.blob || !study?.id || study?.readOnly) return;
        setCaptureSaving(true);
        setCaptureSaveError('');
        try {
            const result = await createStudyCapture({
                studyId: study.id,
                imageBlob: captureDraft.blob,
                seriesUid,
                title,
                captureMode: captureDraft.captureMode,
                pixelSpacingMm: captureDraft.pixelSpacingMm,
                provenance: captureDraft.provenance,
                createCase,
                caseId,
                radiographType: captureDraft.radiographType || 'OTHER',
            });
            clearCaptureDraft();
            refreshStudyCapturesCount();
            if (openAfterSave && result?.capture && typeof onOpenCapture === 'function') {
                onOpenCapture(result.capture, result.case || null);
            } else if (result?.capture) {
                setCaptureToast({
                    title: result.capture.title,
                    capture: result.capture,
                    caseInfo: result.case || null,
                });
            }
        } catch (err) {
            setCaptureSaveError(err?.message || 'Failed to save capture');
        } finally {
            setCaptureSaving(false);
        }
    }, [captureDraft, clearCaptureDraft, onOpenCapture, refreshStudyCapturesCount, seriesUid, study?.id, study?.readOnly]);

    // Restore exact 3D view state when reopened from a derived 2D capture
    useEffect(() => {
        if (!restoreCameraProvenance || loading || error) return;
        const restoreKey = restoreCameraProvenance.id || JSON.stringify(restoreCameraProvenance.focal_point_mm || '');
        if (restoredProvenanceIdRef.current === restoreKey) return;
        const ctx = vtkContextRef.current;
        if (!ctx?.renderer || !ctx?.renderWindow || !ctx?.imageData) return;

        restoredProvenanceIdRef.current = restoreKey;
        const prov = restoreCameraProvenance.provenance || restoreCameraProvenance;
        const cam = ctx.renderer.getActiveCamera();
        const srcCam = prov.source_camera || null;
        if (srcCam?.position && srcCam?.focalPoint && srcCam?.viewUp) {
            cam.setPosition(...srcCam.position);
            cam.setFocalPoint(...srcCam.focalPoint);
            cam.setViewUp(...srcCam.viewUp);
            cam.setParallelProjection(Boolean(srcCam.parallelProjection));
            if (Number.isFinite(srcCam.parallelScale)) cam.setParallelScale(srcCam.parallelScale);
            if (Number.isFinite(srcCam.viewAngle)) cam.setViewAngle(srcCam.viewAngle);
        } else if (Array.isArray(prov.camera_position_mm) && Array.isArray(prov.focal_point_mm) && Array.isArray(prov.view_up)) {
            cam.setPosition(...prov.camera_position_mm);
            cam.setFocalPoint(...prov.focal_point_mm);
            cam.setViewUp(...prov.view_up);
            cam.setParallelProjection(true);
            if (Number.isFinite(prov.parallel_scale_mm)) cam.setParallelScale(prov.parallel_scale_mm);
        }
        if (prov.preset && VOLUME_PRESETS[prov.preset]) {
            presetRef.current = prov.preset;
            setPreset(prov.preset);
        }
        if (Number.isFinite(prov.bone_threshold_vtk)) {
            boneThresholdVtkRef.current = prov.bone_threshold_vtk;
            setBoneThresholdVtk(prov.bone_threshold_vtk);
        }
        if (prov.crop_bounds) {
            cropBoundsRef.current = prov.crop_bounds;
            setCropBounds(prov.crop_bounds);
        }
        syncVolumeRenderState(ctx, { preset: prov.preset || presetRef.current });
        applySafeCameraClippingRange(ctx.renderer, ctx.imageData);
        ctx.renderWindow.render();
    }, [error, loading, restoreCameraProvenance, syncVolumeRenderState]);
    const dentistName = useMemo(() => buildDentistName(user), [user]);
    const patientName = metadata?.PatientName || study?.patientName || study?.originalName || 'Patient';
    const clinicName = user?.profile?.clinic_name || metadata?.InstitutionName || 'Dental Clinic';
    const reportInitialValues = useMemo(() => ({
        dentistName,
        patientName,
        clinicalNotes: aiReport ? `AI preliminary assessment:\n${aiReport}` : '',
        includeScreenshot: true,
        includeMetadataSummary: true,
    }), [aiReport, dentistName, patientName]);
    const sessionScope = useMemo(() => ({
        study,
        studyKey,
        seriesUid,
        viewerType: '3d',
    }), [seriesUid, study, studyKey]);

    const captureCurrentCameraState = useCallback(() => {
        const ctx = vtkContextRef.current;
        const camera = ctx?.renderer?.getActiveCamera?.();
        if (!camera) return null;
        return {
            position: [...camera.getPosition()],
            focal_point: [...camera.getFocalPoint()],
            view_up: [...camera.getViewUp()],
            clipping_range: [...camera.getClippingRange()],
        };
    }, []);

    const currentCameraState = useMemo(
        () => captureCurrentCameraState(),
        [captureCurrentCameraState, projectionTick, viewerSize.height, viewerSize.width]
    );
    const manualBrushAnnotations = useMemo(
        () => annotations.filter(isWorldBrushAnnotation),
        [annotations]
    );
    const worldOverlayAnnotations = useMemo(
        () => annotations.filter(isWorldOverlayAnnotation),
        [annotations]
    );
    const screen3DAnnotations = useMemo(
        () => annotations.filter((annotation) => !isWorldGeometryAnnotation(annotation)),
        [annotations]
    );
    const visible3DAnnotations = useMemo(() => screen3DAnnotations.filter((annotation) => {
        const expectedCameraState = annotation?.metadata?.camera_state;
        return cameraStateApproximatelyMatches(expectedCameraState, currentCameraState);
    }), [currentCameraState, screen3DAnnotations]);
    const hiddenAnnotationCount = Math.max(0, screen3DAnnotations.length - visible3DAnnotations.length);
    const viewportInteractionLocked = measureMode3D || polylineMeasureMode || implantPlaceMode || implantGizmoDragging || Boolean(nerveTraceCanalId) || nerveControlPointDragging || (annotateMode && annotationTool !== 'select');

    const projectionListenersRef = useRef(new Set());
    const subscribeProjectionSync = useCallback((listener) => {
        if (typeof listener !== 'function') return () => {};
        projectionListenersRef.current.add(listener);
        return () => {
            projectionListenersRef.current.delete(listener);
        };
    }, []);
    const needsReactProjectionTickRef = useRef(false);
    needsReactProjectionTickRef.current = (
        screen3DAnnotations.length > 0
        || worldOverlayAnnotations.length > 0
        || Boolean(snapshotOverlay?.annotations?.length)
        || Boolean(worldOverlayDraft)
        || Boolean(textDraft3D)
        || measurements3D.length > 0
        || polylineMeasurements.length > 0
        || measureMode3D
        || polylineMeasureMode
    );

    const projectionSyncRafRef = useRef(0);
    const scheduleProjectionSync = useCallback(() => {
        cameraRevisionRef.current += 1;
        if (projectionSyncRafRef.current) return;
        projectionSyncRafRef.current = requestAnimationFrame(() => {
            projectionSyncRafRef.current = 0;
            projectionListenersRef.current.forEach((listener) => {
                try { listener(); } catch (_) { }
            });
            updateMeasurementLabelPositionsRef.current?.();
            if (needsReactProjectionTickRef.current) {
                setProjectionTick((value) => value + 1);
            }
        });
    }, []);
    const scheduleProjectionSyncRef = useRef(scheduleProjectionSync);
    scheduleProjectionSyncRef.current = scheduleProjectionSync;

    useEffect(() => () => {
        if (projectionSyncRafRef.current) {
            cancelAnimationFrame(projectionSyncRafRef.current);
            projectionSyncRafRef.current = 0;
        }
    }, []);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx?.interactor || !ctx?.renderWindow || loading || error) return undefined;

        const camera = ctx.renderer?.getActiveCamera?.();
        const cameraStyle = ctx.interactor.getInteractorStyle?.();
        const subs = [
            camera?.onModified?.(scheduleProjectionSync),
            ctx.renderWindow?.onModified?.(scheduleProjectionSync),
            ctx.interactor.onInteraction?.(scheduleProjectionSync),
            ctx.interactor.onEndInteraction?.(scheduleProjectionSync),
            ctx.interactor.onAnimation?.(scheduleProjectionSync),
            ctx.interactor.onMouseWheel?.(scheduleProjectionSync),
            ctx.interactor.onEndMouseWheel?.(scheduleProjectionSync),
            ctx.interactor.onPinch?.(scheduleProjectionSync),
            ctx.interactor.onEndPinch?.(scheduleProjectionSync),
            cameraStyle?.onInteractionEvent?.(scheduleProjectionSync),
            cameraStyle?.onEndInteractionEvent?.(scheduleProjectionSync),
        ].filter(Boolean);
        scheduleProjectionSync();

        return () => {
            subs.forEach((sub) => {
                try { sub?.unsubscribe?.(); } catch (_) { }
                try { sub?.remove?.(); } catch (_) { }
            });
        };
    }, [cacheKey, error, loading, recoveryNonce, safeModeKey, scheduleProjectionSync, volumeInfo]);

    // ═══════════════════════════════════════════════════════════════════
    // Slab Clipping
    // ═══════════════════════════════════════════════════════════════════
    const updateSlabClipping = useCallback((thicknessMM) => {
        const ctx = vtkContextRef.current;
        if (!ctx) return;
        const { renderer, slabPlanes } = ctx;
        const activePreset = normalizePresetId(presetRef.current);
        const isProjection = activePreset === 'mip' || activePreset === 'xray';

        if (!isProjection || !slabEnabledRef.current || !slabPlanes || thicknessMM >= SLAB_MAX_MM) {
            ctx.slabClippingActive = false;
            syncMapperClipping(ctx, false);
            return;
        }

        const camera = renderer.getActiveCamera();
        const fp = camera.getFocalPoint();
        const dir = camera.getDirectionOfProjection();
        const len = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]);
        if (!Number.isFinite(len) || len < 1e-6) {
            ctx.slabClippingActive = false;
            syncMapperClipping(ctx, false);
            return;
        }
        const n = [dir[0] / len, dir[1] / len, dir[2] / len];
        const halfSlab = thicknessMM / 2.0;

        slabPlanes[0].setNormal(n[0], n[1], n[2]);
        slabPlanes[0].setOrigin(
            fp[0] - n[0] * halfSlab,
            fp[1] - n[1] * halfSlab,
            fp[2] - n[2] * halfSlab
        );

        slabPlanes[1].setNormal(-n[0], -n[1], -n[2]);
        slabPlanes[1].setOrigin(
            fp[0] + n[0] * halfSlab,
            fp[1] + n[1] * halfSlab,
            fp[2] + n[2] * halfSlab
        );

        ctx.activePreset = activePreset;
        ctx.slabClippingActive = true;
        syncMapperClipping(ctx, true);
    }, []);

    const applyCameraState = useCallback((cameraState) => {
        const ctx = vtkContextRef.current;
        const camera = ctx?.renderer?.getActiveCamera?.();
        if (!ctx || !camera || !cameraState) return false;

        const position = cameraState.position || cameraState.camera_position;
        const focalPoint = cameraState.focal_point || cameraState.focalPoint;
        const viewUp = cameraState.view_up || cameraState.viewUp;

        if (Array.isArray(position) && position.length === 3 && position.every(Number.isFinite)) {
            camera.setPosition(position[0], position[1], position[2]);
        }
        if (Array.isArray(focalPoint) && focalPoint.length === 3 && focalPoint.every(Number.isFinite)) {
            camera.setFocalPoint(focalPoint[0], focalPoint[1], focalPoint[2]);
        }
        if (Array.isArray(viewUp) && viewUp.length === 3 && viewUp.every(Number.isFinite)) {
            camera.setViewUp(viewUp[0], viewUp[1], viewUp[2]);
        }
        camera.orthogonalizeViewUp?.();
        applySafeCameraClippingRange(ctx.renderer, ctx.imageData);
        ctx.renderWindow.render();
        setMeasurementRevision((value) => value + 1);
        setProjectionTick((value) => value + 1);
        if (slabEnabledRef.current) {
            requestAnimationFrame(() => updateSlabClipping(slabThicknessRef.current));
        }
        return true;
    }, [updateSlabClipping]);

    const scheduleCameraStateRestore = useCallback((cameraState) => {
        if (!cameraState) return;
        const ctx = vtkContextRef.current;
        const renderWindow = ctx?.renderWindow;
        if (!renderWindow) {
            requestAnimationFrame(() => {
                applyCameraState(cameraState);
            });
            return;
        }

        const bumpProjectionAfterRestore = () => {
            projectionCacheRef.current.key = null;
            projectionCacheRef.current.cache.clear();
            cameraRevisionRef.current += 1;
            window.setTimeout(() => {
                projectionCacheRef.current.key = null;
                projectionCacheRef.current.cache.clear();
                cameraRevisionRef.current += 1;
                setProjectionTick((value) => value + 1);
            }, 100);
        };

        if ((renderWindow.getMTime?.() || 0) > 0) {
            applyCameraState(cameraState);
            bumpProjectionAfterRestore();
            return;
        }

        let settled = false;
        let sub = null;
        const applyOnce = () => {
            if (settled) return;
            settled = true;
            try { sub?.unsubscribe?.(); } catch (_) { }
            try { sub?.remove?.(); } catch (_) { }
            applyCameraState(cameraState);
            bumpProjectionAfterRestore();
        };

        sub = renderWindow.onModified?.(applyOnce);
        renderWindow.render?.();
        window.setTimeout(applyOnce, 250);
    }, [applyCameraState]);

    const decorate3DAnnotations = useCallback((nextAnnotations = []) => {
        const cameraState = captureCurrentCameraState();
        return nextAnnotations.map((annotation) => ({
            ...annotation,
            viewer_type: annotation.viewer_type || '3d',
            series_uid: annotation.series_uid || seriesUid,
            metadata: {
                ...(annotation.metadata || {}),
                source_width: annotation.metadata?.source_width || viewerSize.width,
                source_height: annotation.metadata?.source_height || viewerSize.height,
                camera_state: isWorldOverlayAnnotation(annotation)
                    ? (annotation.metadata?.camera_state || null)
                    : (cameraState || annotation.metadata?.camera_state || null),
            },
        }));
    }, [captureCurrentCameraState, seriesUid, viewerSize.height, viewerSize.width]);

    const handleAnnotationsChange = useCallback((nextAnnotations) => {
        pushAnnotationChange(decorate3DAnnotations(nextAnnotations));
    }, [decorate3DAnnotations, pushAnnotationChange]);

    const measurementClinicalRecords = useMemo(() => build3DMeasurementRecords({
        measurements3D,
        polylineMeasurements,
    }, {
        seriesUid,
        viewerType: '3d',
        sourceWidth: viewerSize.width,
        sourceHeight: viewerSize.height,
    }), [measurements3D, polylineMeasurements, seriesUid, viewerSize.height, viewerSize.width]);

    const handleHydrateClinicalRecords = useCallback((records) => {
        const next = measurements3DFromRecords(records);
        measurementSkipPersistRef.current = true;
        measurementHistoryRef.current = [];
        measurementRedoRef.current = [];
        measurements3DRef.current = next.measurements3D;
        polylineMeasurementsRef.current = next.polylineMeasurements;
        setMeasurements3D(next.measurements3D);
        setPolylineMeasurements(next.polylineMeasurements);
        setMeasurePoints([]);
        setPolylineDraft([]);
        setMeasurementRevision((value) => value + 1);
    }, []);

    const annotationPersistence = usePersistentAnnotations({
        study,
        seriesUid,
        viewerType: '3d',
        annotations,
        setAnnotations,
        clinicalRecords: measurementClinicalRecords,
        onHydrateClinicalRecords: handleHydrateClinicalRecords,
        enabled: Boolean(!loading && !error && seriesUid && viewerSize.width > 0 && viewerSize.height > 0),
        scope: {
            sourceWidth: viewerSize.width,
            sourceHeight: viewerSize.height,
        },
    });

    useEffect(() => {
        if (!brushRadiusStorageKey) return;
        try {
            const stored = localStorage.getItem(brushRadiusStorageKey);
            const parsed = stored ? parseFloat(stored) : null;
            if (Number.isFinite(parsed) && parsed >= BRUSH_RADIUS_MIN_MM && parsed <= BRUSH_RADIUS_MAX_MM) {
                setBrushRadiusMm(parsed);
            } else {
                setBrushRadiusMm(BRUSH_RADIUS_DEFAULT_MM);
            }
        } catch (_) { }
    }, [brushRadiusStorageKey]);

    useEffect(() => {
        if (!brushRadiusStorageKey) return;
        try {
            localStorage.setItem(brushRadiusStorageKey, String(brushRadiusMm));
        } catch (_) { }
    }, [brushRadiusMm, brushRadiusStorageKey]);

    useEffect(() => {
        if (!annotationCustomColorStorageKey) return;
        try {
            const stored = localStorage.getItem(annotationCustomColorStorageKey);
            if (stored) {
                setAnnotationCustomColor(stored);
            }
        } catch (_) { }
    }, [annotationCustomColorStorageKey]);

    useEffect(() => {
        if (!annotationCustomColorStorageKey) return;
        try {
            localStorage.setItem(annotationCustomColorStorageKey, annotationCustomColor);
        } catch (_) { }
    }, [annotationCustomColor, annotationCustomColorStorageKey]);

    const snapshotOverlayAnnotations = useMemo(() => (
        (snapshotOverlay?.annotations || []).map((annotation) => ({
            ...normalizeAnnotationForPersistence(annotation, {
                seriesUid,
                viewerType: '3d',
                sourceWidth: viewerSize.width,
                sourceHeight: viewerSize.height,
            }),
            color: '#22c55e',
            displayOpacity: 0.55,
        })).filter((annotation) => !isWorldGeometryAnnotation(annotation))
    ), [seriesUid, snapshotOverlay?.annotations, viewerSize.height, viewerSize.width]);

    useEffect(() => {
        const element = containerRef.current;
        if (!element) return undefined;

        let resizeRaf = 0;
        const updateSize = (syncVtk = false) => {
            const rect = element.getBoundingClientRect();
            const nextW = Math.max(0, Math.round(rect.width));
            const nextH = Math.max(0, Math.round(rect.height));
            setViewerSize((prev) => (prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }));
            if (syncVtk && !resizeRaf) {
                resizeRaf = requestAnimationFrame(() => {
                    resizeRaf = 0;
                    vtkContextRef.current?.resizeHandler?.();
                });
            }
        };

        updateSize(false);

        if (typeof ResizeObserver === 'undefined') {
            const onWinResize = () => updateSize(true);
            window.addEventListener('resize', onWinResize);
            return () => {
                if (resizeRaf) cancelAnimationFrame(resizeRaf);
                window.removeEventListener('resize', onWinResize);
            };
        }

        const observer = new ResizeObserver(() => updateSize(true));
        observer.observe(element);
        return () => {
            if (resizeRaf) cancelAnimationFrame(resizeRaf);
            observer.disconnect();
        };
    }, [containerReady]);

    useEffect(() => {
        onVolumeLoadedRef.current = onVolumeLoaded;
    }, [onVolumeLoaded]);

    useEffect(() => {
        presetRef.current = preset;
    }, [preset]);

    useEffect(() => {
        qualityRef.current = quality;
        const ctx = vtkContextRef.current;
        if (!ctx?.mapper || loading || initialHqStageRef.current.pending) return;
        const before = ctx.mapper.getMTime();
        applyMapperQuality(ctx.mapper, quality, presetRef.current, ctx.imageData, ctx.safeMode);
        if (ctx.mapper.getMTime() !== before) ctx.renderWindow.render();
    }, [cacheKey, loading, quality, preset]);

    useEffect(() => {
        annotationInteractionQualityRef.current = createInteractionQualityController({
            getMapper: () => vtkContextRef.current?.mapper || null,
            getInteractiveProfile: () => {
                const ctx = vtkContextRef.current;
                if (!ctx?.imageData) return null;
                const tier = qualityRef.current;
                const orbitProfile = resolveOrbitQuality({
                    tier,
                    safeMode: Boolean(ctx.safeMode),
                    preset: presetRef.current,
                    bounds: ctx.imageData.getBounds?.(),
                });
                if (orbitProfile) return orbitProfile;
                const adaptive = computeAdaptiveSampleDistances(
                    ctx.imageData,
                    tier,
                    presetRef.current,
                    window.devicePixelRatio
                );
                const isLightTier = ctx.safeMode || tier === 'fast' || tier === 'eco';
                const sampleDistance = isLightTier
                    ? Math.max(adaptive.minSpacing * 1.65, 0.62)
                    : Math.max(Math.min(adaptive.minSpacing * 1.65, 0.58), 0.42);
                const imageSampleDistance = isLightTier
                    ? (adaptive.dpr >= 1.5 ? 1.85 : 1.45)
                    : (adaptive.dpr >= 1.5 ? 1.65 : 1.15);
                return {
                    sampleDistance,
                    imageSampleDistance,
                    maxSamplesPerRay: isLightTier ? 500 : 600,
                };
            },
            applyBaseQuality: () => {
                const ctx = vtkContextRef.current;
                if (!ctx?.mapper) return;
                applyVolumeShadows(ctx.actor, resolveStaticShadowOverrides(presetRef.current));
                applyMapperQuality(ctx.mapper, qualityRef.current, presetRef.current, ctx.imageData, ctx.safeMode);
                ctx.renderWindow?.render?.();
            },
            render: () => renderCoalescerRef.current?.requestRender?.('interactive_quality'),
            interactiveSampleDistance: 0.45,
            interactiveImageSampleDistance: (typeof window !== 'undefined' && (window.devicePixelRatio || 1) >= 1.5) ? 1.25 : 1.0,
            interactiveMaxSamplesPerRay: 750,
            settleDelayMs: 120,
        });
        return () => {
            annotationInteractionQualityRef.current?.cancel?.();
            annotationInteractionQualityRef.current = null;
        };
    }, [cacheKey, resolveStaticShadowOverrides]);

    const beginAnnotationInteractionQuality = useCallback(() => {
        annotationInteractionQualityRef.current?.begin?.();
        vtkContextRef.current?.mapper?.setAutoAdjustSampleDistances?.(false);
    }, []);

    const endAnnotationInteractionQuality = useCallback(() => {
        annotationInteractionQualityRef.current?.end?.({ delayMs: 220 });
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    useEffect(() => () => {
        if (brushMoveRafRef.current) cancelAnimationFrame(brushMoveRafRef.current);
        if (surfaceMoveRafRef.current) cancelAnimationFrame(surfaceMoveRafRef.current);
        if (mprSyncMoveRafRef.current) cancelAnimationFrame(mprSyncMoveRafRef.current);
        if (measureHoverSyncRafRef.current) cancelAnimationFrame(measureHoverSyncRafRef.current);
        brushInputSchedulerRef.current?.cancel?.();
        surfaceInputSchedulerRef.current?.cancel?.();
        measurementInputSchedulerRef.current?.cancel?.();
        overlayDraftInputSchedulerRef.current?.cancel?.();
        renderCoalescerRef.current?.cancel?.();
        annotationInteractionQualityRef.current?.cancel?.();
        if (measurementPersistTimerRef.current) clearTimeout(measurementPersistTimerRef.current);
        if (autoRotateResumeTimerRef.current) clearTimeout(autoRotateResumeTimerRef.current);
        if (autoRotateIntervalRef.current) clearInterval(autoRotateIntervalRef.current);
        if (undoToastTimerRef.current) clearTimeout(undoToastTimerRef.current);
        clearPresetTransitionTimers();
        cancelInitialHqPromotion();
        overlayAbortRef.current?.abort?.();
        overlayAbortRef.current = null;
        revokePreviewObjectUrl();
        surfacePickWorkerPendingRef.current.forEach(({ reject }) => {
            try {
                reject(new Error('Surface pick worker terminated'));
            } catch (_) { }
        });
        surfacePickWorkerPendingRef.current.clear();
        try {
            surfacePickWorkerRef.current?.terminate?.();
            if (surfacePickWorkerRef.current) bumpVtkCleanupCounter('workers');
        } catch (_) { }
        surfacePickWorkerRef.current = null;
        const ctx = vtkContextRef.current;
        if (heatmapVolumeActorRef.current) {
            disposeHeatmapVolumeActor(ctx, heatmapVolumeActorRef.current);
            heatmapVolumeActorRef.current = null;
        }
        if (ctx?.sharpenTimer) {
            clearTimeout(ctx.sharpenTimer);
            ctx.sharpenTimer = null;
        }
        measurementLabelStoreRef.current.reset();
    }, [revokePreviewObjectUrl]);

    useEffect(() => {
        annotationHydrationKeyRef.current = '';
    }, [cacheKey]);

    useEffect(() => {
        if (loading || error || annotationPersistence.loading) return;
        if (annotationHydrationKeyRef.current === cacheKey) return;

        const cameraState = annotations.find((annotation) => annotation?.metadata?.camera_state)?.metadata?.camera_state || null;
        annotationHydrationKeyRef.current = cacheKey;
        if (cameraState) {
            scheduleCameraStateRestore(cameraState);
        }
    }, [
        annotationPersistence.loading,
        annotations,
        cacheKey,
        error,
        loading,
        scheduleCameraStateRestore,
    ]);

    useEffect(() => {
        if (selectedWorldAnnotationId && !annotations.some((annotation) => annotation.id === selectedWorldAnnotationId)) {
            setSelectedWorldAnnotationId(null);
        }
    }, [annotations, selectedWorldAnnotationId]);

    useEffect(() => {
        if (!isWorldBrushAnnotation(selectedWorldAnnotation)) return;
        const nextRadius = Number(selectedWorldAnnotation.coordinates?.world_brush?.radius_mm);
        if (!Number.isFinite(nextRadius) || nextRadius <= 0) return;
        setBrushRadiusMm((current) => (
            Math.abs(current - nextRadius) < 0.01
                ? current
                : Math.max(BRUSH_RADIUS_MIN_MM, Math.min(BRUSH_RADIUS_MAX_MM, nextRadius))
        ));
    }, [selectedWorldAnnotation]);

    const isViewportUiEvent = useCallback((event) => {
        const target = event?.target;
        if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
        const uiElement = target.closest([
            '[data-xcore-ui="true"]',
            '[data-annotation-popover="true"]',
            'button',
            'input',
            'textarea',
            'select',
            'label',
            'a',
        ].join(', '));
        if (!uiElement) return false;
        if (
            uiElement === event.currentTarget
            && uiElement.getAttribute('data-xcore-interaction-layer') === 'true'
        ) {
            return false;
        }
        return true;
    }, []);

    const getViewportPointerPoint = useCallback((event) => {
        const container = containerRef.current;
        if (!container || !event) return null;
        const rect = container.getBoundingClientRect();
        return {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
        };
    }, []);

    const stopViewportUiPropagation = useCallback((event) => {
        event.stopPropagation();
    }, []);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        const interactor = ctx?.interactor;
        const container = vtkCanvasContainerRef.current || containerRef.current;
        if (!interactor || !container || loading || error) return undefined;

        try {
            if (viewportInteractionLocked) {
                if (interactorEventsBoundRef.current) {
                    interactor.unbindEvents?.(container);
                    interactorEventsBoundRef.current = false;
                }
            } else if (!interactorEventsBoundRef.current) {
                interactor.bindEvents?.(container);
                interactorEventsBoundRef.current = true;
            }
        } catch (interactionError) {
            console.warn('[VolumeViewer3D] Failed to toggle interactor state:', interactionError);
        }

        return () => {
            try {
                if (!interactorEventsBoundRef.current) {
                    interactor.bindEvents?.(container);
                    interactorEventsBoundRef.current = true;
                }
            } catch (_) { }
        };
    }, [viewportInteractionLocked, loading, error]);

    const createToothOverlayActors = useCallback(async (labelImageData, labelIds = [], options = {}) => {
        const scalars = labelImageData.getPointData()?.getScalars();
        const values = scalars?.getData?.();
        if (!values?.length) return [];

        const uniqueLabels = labelIds.length
            ? labelIds.map((value) => Number(value)).filter((value) => value > 0)
            : (() => {
                const labelSet = new Set();
                for (let index = 0; index < values.length; index += 1) {
                    const value = values[index];
                    if (value > 0) {
                        labelSet.add(value);
                    }
                }
                return Array.from(labelSet).sort((a, b) => a - b);
            })();

        const ensureActive = () => {
            if (options.signal?.aborted || (options.buildId && overlayBuildIdRef.current !== options.buildId)) {
                const abortError = new Error('Tooth overlay load cancelled');
                abortError.name = 'AbortError';
                throw abortError;
            }
        };

        const actors = [];

        for (let index = 0; index < uniqueLabels.length; index += 1) {
            ensureActive();
            const labelValue = uniqueLabels[index];
            const maskPayload = createBinaryMaskImage(labelImageData, labelValue);
            if (!maskPayload || maskPayload.voxelCount < 24) {
                continue;
            }

            const marching = vtkImageMarchingCubes.newInstance({
                contourValue: 0.6,
                computeNormals: true,
                mergePoints: true,
            });
            marching.setInputData(maskPayload.maskImage);
            marching.update();

            const smoother = vtkWindowedSincPolyDataFilter.newInstance();
            smoother.setInputConnection(marching.getOutputPort());
            smoother.setNumberOfIterations(15);
            smoother.setPassBand(0.1);
            smoother.setBoundarySmoothing(false);
            smoother.setNonManifoldSmoothing(true);
            smoother.setNormalizeCoordinates(true);
            smoother.update();

            const mapper = vtkMapper.newInstance();
            mapper.setInputConnection(smoother.getOutputPort());

            const actor = vtkActor.newInstance();
            actor.setMapper(mapper);
            actor.setVisibility(false);
            setOverlayResources(actor, {
                mapper,
                marching,
                smoother,
                maskImage: maskPayload.maskImage,
            });

            const [r, g, b] = getToothColor(index + 1);
            const property = actor.getProperty();
            property.setColor(r, g, b);
            property.setOpacity(0.78);
            property.setAmbient(0.25);
            property.setDiffuse(0.75);
            property.setSpecular(0.18);
            property.setSpecularPower(18);

            actors.push(actor);
            if (typeof options.onActor === 'function') {
                options.onActor(actor);
            }
            if (index < uniqueLabels.length - 1) {
                await waitForNextFrame();
            }
        }

        return actors;
    }, []);

    // ═══════════════════════════════════════════════════════════════════
    // Transfer Function Presets — MONAI-Normalized [0.0, 1.0] Range
    //
    // Data is pre-processed by MONAI pipeline:
    //   ScaleIntensityRange(-1000 HU, 3000 HU) → [0.0, 1.0]
    //   CropForeground removes surrounding air/cylinder
    //   Spacing(0.5mm) ensures isotropic voxels
    //   Orientation(RAS) ensures consistent anatomy
    //
    // Normalized Value Reference:
    //   0.000 = Air  (-1000 HU)     0.225 = Fat    (-100 HU)
    //   0.250 = Water (   0 HU)     0.288 = Soft   ( 150 HU)
    //   0.325 = Cancellous (300 HU) 0.500 = Cortical (1000 HU)
    //   0.625 = Enamel (1500 HU)    1.000 = Metal   (3000 HU)
    //
    // hu(v) converts standard HU to normalized [0,1] coordinate:
    //   hu(v) = (v + 1000) / 4000
    // ═══════════════════════════════════════════════════════════════════
    const applyPreset = useCallback((ctfun, ofun, presetName, dataRange, options) => {
        const opts = options || {};
        const stats = opts.scalarStats ?? scalarStatsRef.current;
        const base = resolvePresetTransferFunction(
            presetName,
            stats,
            {
                dataRange,
                thresholdValue: opts.thresholdValue,
                surfaceOpacity: opts.surfaceOpacity,
                shadingSharpness: opts.shadingSharpness,
                isInverted: opts.isInverted || false,
                wCenter: opts.wCenter,
                wWidth: opts.wWidth,
            }
        );
        const resolved = base.presetId === DEFAULT_VOLUME_PRESET_ID && !base.isTrueHu
            ? refineSolidBone(base, stats, dataRange, opts.surfaceOpacity)
            : base;

        const safeColorPoints = sanitizeTransferFunctionPoints(resolved.colorPoints, 4);
        const baseOpacityPoints = sanitizeTransferFunctionPoints(resolved.opacityPoints, 2);
        const isBonePreset = resolved.presetId !== 'mip' && resolved.presetId !== 'xray';
        const useTranslucentBone = isBonePreset && Boolean(opts.translucentBone ?? translucentBoneRef.current);
        const safeOpacityPoints = useTranslucentBone
            ? scaleOpacityPointsForTranslucentBone(baseOpacityPoints, true)
            : baseOpacityPoints;

        ctfun.removeAllPoints();
        ofun.removeAllPoints();

        safeColorPoints.forEach(([v, r, g, b]) => ctfun.addRGBPoint(v, r, g, b));
        safeOpacityPoints.forEach(([v, a]) => ofun.addPoint(v, a));

        return resolved;
    }, []);

    // ═══════════════════════════════════════════════════════════════════
    // Container Readiness (robust: polls until container has real dimensions)
    // ═══════════════════════════════════════════════════════════════════
    useEffect(() => {
        if (!containerRef.current) return;
        let attempts = 0;
        const MAX_ATTEMPTS = 20; // 20 × 100ms = 2s max wait
        let timer;
        const check = () => {
            if (containerRef.current?.offsetWidth > 0 && containerRef.current?.offsetHeight > 0) {
                setContainerReady(true);
                return;
            }
            attempts++;
            if (attempts < MAX_ATTEMPTS) {
                timer = setTimeout(check, 100);
            } else {
                // Force ready after timeout — layout should be stable by now
                console.warn('[VolumeViewer3D] Container readiness timeout, forcing ready');
                setContainerReady(true);
            }
        };
        check();
        return () => clearTimeout(timer);
    }, []);

    // ═══════════════════════════════════════════════════════════════════
    // Main Volume Loading Effect (keyed on stable primitives, not study object identity)
    // ═══════════════════════════════════════════════════════════════════
    useEffect(() => {
        const currentStudy = studyRef.current;
        if (!currentStudy || !studyKey || !containerReady || !quality || webglContextLost) return undefined;

        let cancelled = false;
        let contextFailed = false;
        let previewAbortController = null;
        let volumeAbortController = null;
        let resizeHandler = null;
        let postLoadTimer = null;
        let postLoadRaf = 0;

        const cachedEntry = volumeCache.getEntry(cacheKey);
        const isCached = Boolean(cachedEntry?.imageData);
        const savedViewState = volumeViewStateCache.get(viewStateKey);
        volumeCache.pin(cacheKey);
        setVolumeWasCached(isCached);

        // A lost context may never emit a restored event. Tear it down and try
        // one fresh, lighter pipeline. A second failure requires a manual retry.
        const handleContextFailure = (phase, reason) => {
            if (contextFailed || cancelled || !mountedRef.current) return;
            contextFailed = true;
            console.warn('[VolumeViewer3D] WebGL failure', { phase, volumeTier, safeMode, reason });
            clearPresetTransitionTimers();
            cancelInitialHqPromotion();
            annotationInteractionQualityRef.current?.cancel?.();
            renderCoalescerRef.current?.cancel?.();
            vtkContextRef.current?.interactor?.disable?.();
            setAutoRotate(false);
            if (!safeMode) {
                retryInSafeMode();
            } else {
                setLoading(false);
                setWebglContextLost(true);
            }
        };

        const loadVolume = async () => {
            if (!isCached) {
                setLoading(true);
            }
            setError(null);
            setVtiChunkProgress([]);
            setSuppressionProgress(0);
            revokePreviewObjectUrl();
            setPreviewImage(null);
            setShowTeethOverlay(false);
            setTeethLoading(false);
            setTeethError(null);
            setStlError(null);
            setClipError(null);
            setNerveError(null);
            setImplantError(null);
            setClippingMode(false);
            const initialCrop = savedViewState?.cropBounds || createDefaultCropBounds();
            cropBoundsRef.current = initialCrop;
            setCropBounds(initialCrop);
            setActiveCameraView(savedViewState?.activeCameraView || 'front');
            setMeasureMode3D(false);
            setMeasurePoints([]);
            measurementLabelStoreRef.current.reset();
            setShowNerveOverlay(false);
            setNerveInfo(null);
            setImplantPlaceMode(false);
            setImplantBoundaryWarnings([]);
            setImplantNerveWarnings([]);
            setImplantClearancesById({});
            setImplantSafetyZonesVisible(false);
            setImplantGizmoDragging(false);
            setImplantBodyDragging(false);
            setMprSyncEnabled(false);
            setAiReport('');
            setAiReportError(null);
            setAiReportOpen(false);
            setDensityHistogram(null);
            setDensityError(null);
            setShowMischPanel(true);
            setShowSinusPanel((savedViewState?.preset || DEFAULT_VOLUME_PRESET_ID) === 'sinus');
            setReportModalOpen(false);
            setReportWarningMessage('');
            setToothOverlayLoaded(false);
            setToothOverlayAvailable(false);
            const restoredPreset = normalizePresetId(savedViewState?.preset || DEFAULT_VOLUME_PRESET_ID);
            setPreset(restoredPreset);
            presetRef.current = restoredPreset;
            thresholdOverriddenRef.current = Boolean(savedViewState?.thresholdOverridden);
            setAnnotateMode(false);
            setAnnotationTool('arrow');
            setAnnotations([]);
            renderedAnnotationIdsRef.current.clear();
            projectionCacheRef.current.key = null;
            projectionCacheRef.current.cache.clear();
            cameraRevisionRef.current += 1;
            annotationHistoryRef.current = [];
            annotationRedoRef.current = [];
            measurementHistoryRef.current = [];
            measurementRedoRef.current = [];
            measurements3DRef.current = [];
            polylineMeasurementsRef.current = [];
            setAnnotationHistoryRevision((value) => value + 1);
            setActiveAnnotationColor(ANNOTATION_COLORS.arrow);
            setWorldOverlayDraft(null);
            setTextDraft3D(null);
            setSnapshotOverlay(null);
            setHistoryOpen(false);
            setSessionModalMode(null);
            setSessionError('');
            setReviewError('');
            setQualityGateOpen(false);
            surfaceTraceActiveRef.current = false;
            surfaceTraceDraftRef.current = [];
            surfacePointerRef.current = null;
            brushTraceActiveRef.current = false;
            brushDraftCentersRef.current = [];
            brushPointerRef.current = null;
            annotationCanvasRef.current?.clear();
            setSelectedWorldAnnotationId(null);
            setManualSegmentationError(null);
            setBrushOperation('add');
            const restoredWl = WL_DEFAULTS[restoredPreset] || WL_DEFAULTS.bone;
            const restoredProjection = PROJECTION_PRESETS[restoredPreset] || null;
            setWindowCenter(restoredWl.center);
            setWindowWidth(restoredWl.width);
            setInverted(false);
            setAutoRotate(false);
            setSlabEnabled(Boolean(restoredProjection));
            setSlabThickness(restoredProjection ? restoredProjection.slabMm : SLAB_DEFAULT_MM);
            slabEnabledRef.current = Boolean(restoredProjection);
            slabThicknessRef.current = restoredProjection ? restoredProjection.slabMm : SLAB_DEFAULT_MM;
            overlayAbortRef.current?.abort();
            overlayAbortRef.current = null;
            overlayBuildIdRef.current += 1;
            autoToothLoadKeyRef.current = null;
            setLoadingProgress(isCached ? 85 : 0);
            setLoadingStage(isCached ? 'Restoring from cache...' : 'Connecting...');

            try {
                let imageData;
                let cachedStats = cachedEntry?.scalarStats || null;

                if (isCached) {
                    imageData = cachedEntry.imageData;
                } else {
                    const url = buildImagingUrl(
                        `/volume/${studyKey}`,
                        buildStudyAssetParams(currentStudy, {
                            series_uid: seriesUid || undefined,
                            quality: volumeTier,
                            v: VOLUME_CACHE_VERSION,
                        })
                    );
                    previewAbortController = new AbortController();
                    volumeAbortController = new AbortController();
                    const previewUrl = buildImagingUrl(
                        `/preview/${studyKey}`,
                        buildStudyAssetParams(currentStudy, {
                            series_uid: seriesUid || undefined,
                        })
                    );
                    fetch(previewUrl, { signal: previewAbortController.signal })
                        .then((previewResponse) => {
                            if (!previewResponse.ok) {
                                throw new Error(`Preview ${previewResponse.status}`);
                            }
                            return previewResponse.blob();
                        })
                        .then((previewBlob) => {
                            if (cancelled) return;
                            updatePreviewImageUrl(URL.createObjectURL(previewBlob));
                        })
                        .catch((previewError) => {
                            if (previewError?.name !== 'AbortError') {
                                console.debug('[VolumeViewer3D] Preview image unavailable:', previewError);
                            }
                        });

                    setLoadingStage('Connecting...');
                    setLoadingProgress(5);

                    const streamVolumeBuffer = async () => {
                        setVtiChunkProgress([]);
                        const response = await fetch(url, { signal: volumeAbortController?.signal });
                        if (!response.ok) {
                            const text = await response.text();
                            throw new Error('Server error ' + response.status + ': ' + text.substring(0, 200));
                        }

                        const contentLength = response.headers.get('Content-Length') || response.headers.get('X-VTI-Size');
                        const totalBytes = contentLength ? parseInt(contentLength, 10) : 0;
                        const reader = response.body.getReader();
                        const chunks = [];
                        let receivedBytes = 0;

                        while (true) {
                            const { done, value } = await reader.read();
                            if (done) break;
                            if (cancelled || !mountedRef.current) return null;

                            chunks.push(value);
                            receivedBytes += value.length;

                            if (totalBytes > 0) {
                                const pct = Math.round((receivedBytes / totalBytes) * 60);
                                setLoadingProgress(5 + pct);
                                setLoadingStage('Downloading... ' + (receivedBytes / (1024 * 1024)).toFixed(1) + 'MB / ' + (totalBytes / (1024 * 1024)).toFixed(1) + 'MB');
                            } else {
                                setLoadingStage('Downloading... ' + (receivedBytes / (1024 * 1024)).toFixed(1) + 'MB');
                            }
                        }

                        const fullBuffer = new Uint8Array(receivedBytes);
                        let offset = 0;
                        for (const chunk of chunks) {
                            fullBuffer.set(chunk, offset);
                            offset += chunk.length;
                        }
                        return fullBuffer;
                    };

                    const fetchRangeChunk = async ({ start, end }, index, totalSize) => {
                        const rangeResponse = await fetch(url, {
                            headers: { Range: `bytes=${start}-${end}` },
                            signal: volumeAbortController?.signal,
                        });
                        if (rangeResponse.status !== 206) {
                            return null;
                        }
                        const chunkSize = end - start + 1;
                        const output = new Uint8Array(chunkSize);
                        const reader = rangeResponse.body?.getReader?.();
                        if (!reader) {
                            output.set(new Uint8Array(await rangeResponse.arrayBuffer()));
                            return output;
                        }
                        let offset = 0;
                        while (true) {
                            const { done, value } = await reader.read();
                            if (done) break;
                            if (cancelled || !mountedRef.current) return null;
                            output.set(value, offset);
                            offset += value.length;
                            setVtiChunkProgress((current) => {
                                const next = current.length ? [...current] : Array(VTI_RANGE_CHUNK_COUNT).fill(0);
                                next[index] = Math.min(1, offset / chunkSize);
                                const loadedBytes = next.reduce((sum, fraction, itemIndex) => {
                                    const rangeStart = Math.floor((totalSize * itemIndex) / VTI_RANGE_CHUNK_COUNT);
                                    const rangeEnd = itemIndex === VTI_RANGE_CHUNK_COUNT - 1
                                        ? totalSize - 1
                                        : Math.floor((totalSize * (itemIndex + 1)) / VTI_RANGE_CHUNK_COUNT) - 1;
                                    return sum + (fraction * (rangeEnd - rangeStart + 1));
                                }, 0);
                                setLoadingProgress(5 + Math.round((loadedBytes / totalSize) * 60));
                                return next;
                            });
                        }
                        return output;
                    };

                    const fetchVolumeBuffer = async () => {
                        let totalSize = 0;
                        let acceptsRanges = false;
                        try {
                            const headResponse = await fetch(url, {
                                method: 'HEAD',
                                signal: volumeAbortController?.signal,
                            });
                            if (headResponse.ok) {
                                totalSize = parseInt(headResponse.headers.get('X-VTI-Size') || headResponse.headers.get('Content-Length') || '0', 10);
                                acceptsRanges = (headResponse.headers.get('Accept-Ranges') || '').toLowerCase().includes('bytes');
                            }
                        } catch (headError) {
                            console.debug('[VolumeViewer3D] VTI HEAD probe failed, using stream fetch:', headError);
                        }

                        if (acceptsRanges && totalSize > LARGE_VTI_RANGE_THRESHOLD_BYTES) {
                            setLoadingStage(`Downloading in ${VTI_RANGE_CHUNK_COUNT} chunks... ${(totalSize / (1024 * 1024)).toFixed(1)}MB`);
                            setVtiChunkProgress(Array(VTI_RANGE_CHUNK_COUNT).fill(0));
                            const ranges = Array.from({ length: VTI_RANGE_CHUNK_COUNT }, (_, index) => {
                                const start = Math.floor((totalSize * index) / VTI_RANGE_CHUNK_COUNT);
                                const end = index === VTI_RANGE_CHUNK_COUNT - 1
                                    ? totalSize - 1
                                    : Math.floor((totalSize * (index + 1)) / VTI_RANGE_CHUNK_COUNT) - 1;
                                return { start, end };
                            });

                            const firstChunk = await fetchRangeChunk(ranges[0], 0, totalSize);
                            if (firstChunk) {
                                const otherChunks = await Promise.all(
                                    ranges.slice(1).map((range, index) => fetchRangeChunk(range, index + 1, totalSize))
                                );
                                const chunks = [firstChunk, ...otherChunks];
                                if (!cancelled && chunks.every(Boolean)) {
                                    const fullBuffer = new Uint8Array(totalSize);
                                    let offset = 0;
                                    chunks.forEach((chunk) => {
                                        fullBuffer.set(chunk, offset);
                                        offset += chunk.length;
                                    });
                                    setVtiChunkProgress(Array(VTI_RANGE_CHUNK_COUNT).fill(1));
                                    return fullBuffer;
                                }
                            }
                            console.warn('[VolumeViewer3D] Range request unsupported or incomplete; falling back to stream fetch.');
                        }

                        return streamVolumeBuffer();
                    };

                    const fullBuffer = await fetchVolumeBuffer();
                    if (!fullBuffer || cancelled) return;

                    if (cancelled) return;
                    previewAbortController?.abort?.();
                    previewAbortController = null;

                    setLoadingStage('Decompressing...');
                    setLoadingProgress(70);

                    setLoadingStage('Decompressing...');
                    setLoadingProgress(78);

                    const vtiReader = vtkXMLImageDataReader.newInstance();
                    vtiReader.parseAsArrayBuffer(fullBuffer.buffer);
                    imageData = vtiReader.getOutputData(0);

                    if (!imageData) {
                        throw new Error('Failed to parse VTI file - no output data');
                    }

                    volumeCache.set(cacheKey, imageData);
                    console.log('[VolumeViewer3D] 💾 Cached volume:', cacheKey, '| Cache size:', volumeCache.size);
                }

                if (cancelled) return;

                const computedClientStats = cachedStats || computeClientScalarStats(imageData);
                if (!cachedStats && computedClientStats) {
                    volumeCache.updateMeta(cacheKey, { scalarStats: computedClientStats });
                }
                setClientScalarStats(computedClientStats);
                const resolvedStats = resolveVolumeScalarStats(
                    scalarStatsRef.current?.source === 'backend' ? scalarStatsRef.current : null,
                    computedClientStats
                );
                scalarStatsRef.current = resolvedStats;

                if (!fovSuppressedImageData.has(imageData)) {
                    setLoadingStage('Suppressing field of view...');
                    setSuppressionProgress(0);
                    await suppressFovBackgroundInPlace(imageData, {
                        batchSize: 16,
                        boneThreshold: resolvedStats?.suggested_bone_threshold_norm,
                        onProgress: (progress) => {
                            if (cancelled) return;
                            setSuppressionProgress(progress);
                            setLoadingStage(`Suppressing field of view... ${progress}%`);
                            setLoadingProgress(78 + Math.round(progress * 0.07));
                        },
                        onComplete: () => {
                            setSuppressionProgress(100);
                        },
                    });
                }
                const scalars = imageData.getPointData().getScalars();
                const dataRange = scalars.getRange();
                const dims = imageData.getDimensions();
                const spacing = imageData.getSpacing();

                console.log('[VolumeViewer3D] Volume loaded:', {
                    dimensions: dims, spacing, dataRange,
                    numVoxels: dims[0] * dims[1] * dims[2]
                });

                setVolumeInfo({
                    dimensions: dims,
                    spacing,
                    voxels: dims[0] * dims[1] * dims[2],
                    tier: volumeTier,
                });

                setLoadingStage('Building 3D scene...');
                setLoadingProgress(85);

                const initialMeta = getPresetMeta(restoredPreset);
                const initialOpacity = Number.isFinite(savedViewState?.surfaceOpacity)
                    ? savedViewState.surfaceOpacity
                    : initialMeta.defaultSurfaceOpacity;
                const initialSharpness = Number.isFinite(savedViewState?.shadingSharpness)
                    ? savedViewState.shadingSharpness
                    : initialMeta.defaultShadingSharpness;
                const initialThresholdOverride = savedViewState?.thresholdOverridden
                    && Number.isFinite(savedViewState?.boneThresholdVtk)
                    ? savedViewState.boneThresholdVtk
                    : undefined;

                const vtkHost = vtkCanvasContainerRef.current || containerRef.current;
                if (!vtkHost || cancelled || !mountedRef.current) return;
                let fullScreenRenderer = null;
                let openGLRenderWindow = null;
                let glCanvas = null;
                let glCtx = null;
                let lastFramebufferSize = [0, 0];
                try {
                    // FullScreenRenderWindow.resize() allocates the entire Retina
                    // canvas inside its constructor, even with listenWindowResize off.
                    fullScreenRenderer = vtkGenericRenderWindow.newInstance({
                        background: volumeBackground(restoredPreset, initialMeta.background),
                        listenWindowResize: false
                    });
                    pendingVtkRef.current = fullScreenRenderer;
                    openGLRenderWindow = fullScreenRenderer.getApiSpecificRenderWindow();
                    const initRect = (containerRef.current || vtkHost).getBoundingClientRect();
                    if (initRect.width > 0 && initRect.height > 0) {
                        const [initW, initH] = computeSafeFramebufferSize(
                            initRect.width,
                            initRect.height,
                            typeof window !== 'undefined' ? window.devicePixelRatio : 1,
                            safeMode
                        );
                        openGLRenderWindow.setSize(initW, initH);
                        lastFramebufferSize = [initW, initH];
                    }
                    // GenericRenderWindow does not initialize the GL context until first draw;
                    // initialize explicitly after capping canvas size so getContext()/getWebgl2() are populated.
                    openGLRenderWindow.initialize();
                    glCanvas = openGLRenderWindow.getCanvas();
                    glCtx = openGLRenderWindow.getContext();
                } catch (webglErr) {
                    handleContextFailure('acquire', webglErr.message);
                    return;
                }
                if (!glCanvas || !glCtx || glCtx.isContextLost() || !openGLRenderWindow.getWebgl2()) {
                    handleContextFailure('acquire', 'WebGL2 unavailable');
                    return;
                }
                const maxTextureSize = glCtx.getParameter(glCtx.MAX_3D_TEXTURE_SIZE);
                if (dims.some((dimension) => dimension > maxTextureSize)) {
                    handleContextFailure('texture', `Volume ${dims.join('x')} exceeds 3D texture limit ${maxTextureSize}`);
                    return;
                }
                glCanvas.style.height = '100%';
                fullScreenRenderer.setContainer(vtkHost);

                const renderer = fullScreenRenderer.getRenderer();
                const renderWindow = fullScreenRenderer.getRenderWindow();
                const interactor = fullScreenRenderer.getInteractor();

                // vtk.js only scales the image sample distance during animation.
                // Bound the still-frame ray count using the actual canvas size.
                const applyCanvasSize = () => {
                    if (!containerRef.current || contextFailed || cancelled) return false;
                    const dims = containerRef.current.getBoundingClientRect();
                    if (!(dims.width > 0 && dims.height > 0)) return false;
                    const [pixelWidth, pixelHeight] = computeSafeFramebufferSize(
                        dims.width,
                        dims.height,
                        window.devicePixelRatio,
                        safeMode
                    );
                    const changed = pixelWidth !== lastFramebufferSize[0] || pixelHeight !== lastFramebufferSize[1];
                    if (changed) {
                        openGLRenderWindow.setSize(pixelWidth, pixelHeight);
                        lastFramebufferSize = [pixelWidth, pixelHeight];
                    }
                    return changed;
                };
                if (typeof window !== 'undefined') {
                    applyCanvasSize();
                }

                if (interactor?.setDesiredUpdateRate) {
                    interactor.setDesiredUpdateRate(30.0);
                }
                if (interactor?.setStillUpdateRate) {
                    interactor.setStillUpdateRate(0.001);
                }

                const mapper = vtkVolumeMapper.newInstance();
                mapper.setInputData(imageData);
                // Patch VTK.js 34 fragment shader:
                // 1) Fix missing "uniform" qualifier on LAO kernelSample so all LAO rays diverge properly.
                // 2) Skip 6-tap gradient normals inside shadow rays (7x less 3D texture bandwidth on Metal)
                //    while preserving full gradient opacity on primary surfaces and LAO.
                // 3) Cast volumetric shadows from primary Key Light (0) only; Fill Light stays shadow-free fill (2x faster).
                mapper.setViewSpecificProperties({
                    OpenGL: {
                        ShaderReplacements: [
                            {
                                shaderType: 'Fragment',
                                originalValue: '\n  vec2 kernelSample[vtkMaxLaoKernelSize];',
                                replacementValue: '\n  uniform vec2 kernelSample[vtkMaxLaoKernelSize];',
                                replaceFirst: true,
                                replaceAll: false,
                            },
                            {
                                shaderType: 'Fragment',
                                originalValue:
                                    '      #if defined(EnabledGradientOpacity) && !defined(EnabledIndependentComponents)\n'
                                    + '        vec3 scalarInterp[2];\n'
                                    + '        vec4 normal = computeNormalForDensity(posIS, scalarInterp, 3);\n'
                                    + '        float opacityFactor = computeGradientOpacityFactor(normal.w, 0);\n'
                                    + '        opacity *= opacityFactor;\n'
                                    + '      #endif',
                                replacementValue: '      // Scalar-only occlusion in shadow rays for Metal GPU stability.',
                                replaceFirst: true,
                                replaceAll: false,
                            },
                            {
                                shaderType: 'Fragment',
                                originalValue: '      float shadowCoeff = computeVolumeShadow(posVC, lightDirVC, lightIdx);',
                                replacementValue: '      float shadowCoeff = lightIdx == 0 ? computeVolumeShadow(posVC, lightDirVC, lightIdx) : 1.0;',
                                replaceFirst: true,
                                replaceAll: false,
                            },
                        ],
                    },
                });
                const initialShadowOverrides = resolveStaticShadowOverrides(restoredPreset);
                const stageInitialHq = !safeMode && (Object.keys(initialShadowOverrides).length > 0
                    || (volumeTier !== 'fast' && restoredPreset !== 'mip' && restoredPreset !== 'xray'));
                cancelInitialHqPromotion();
                if (stageInitialHq) {
                    initialHqStageRef.current.pending = true;
                    applyInitialPreviewQuality(mapper, imageData);
                } else {
                    applyMapperQuality(mapper, qualityRef.current, restoredPreset, imageData, safeMode);
                }
                if (restoredPreset === 'mip') {
                    mapper.setBlendModeToMaximumIntensity();
                } else {
                    mapper.setBlendModeToComposite();
                }

                const actor = vtkVolume.newInstance();
                actor.setMapper(mapper);

                const ctfun = vtkColorTransferFunction.newInstance();
                const ofun = vtkPiecewiseFunction.newInstance();

                const resolvedInitial = applyPreset(ctfun, ofun, restoredPreset, dataRange, {
                    scalarStats: resolvedStats,
                    thresholdValue: initialThresholdOverride,
                    surfaceOpacity: initialOpacity,
                    shadingSharpness: initialSharpness,
                    isInverted: false,
                });

                boneThresholdVtkRef.current = resolvedInitial.resolvedBoneVtk;
                surfaceOpacityRef.current = initialOpacity;
                shadingSharpnessRef.current = initialSharpness;
                setBoneThresholdVtk(resolvedInitial.resolvedBoneVtk);
                setThresholdBoundsVtk(resolvedInitial.thresholdBoundsVtk);
                setSurfaceOpacity(initialOpacity);
                setShadingSharpness(initialSharpness);

                actor.getProperty().setRGBTransferFunction(0, ctfun);
                actor.getProperty().setScalarOpacity(0, ofun);
                actor.getProperty().setInterpolationTypeToLinear();

                // Stage 1 mounts without volumetric shadows/LAO so texture upload + first frame finish well under Metal's watchdog.
                applyBoneMaterial(actor, {
                    dataRange,
                    ...resolvedInitial.material,
                    ...(stageInitialHq ? {} : initialShadowOverrides),
                });
                applyOpacityUnitDistance(actor, imageData, resolvedInitial.unitDistanceMultiplier);

                const slabPlanes = [
                    vtkPlane.newInstance(),
                    vtkPlane.newInstance()
                ];
                const cropPlanes = Array.from(
                    { length: MAX_VTK_CLIPPING_PLANES },
                    () => vtkPlane.newInstance()
                );

                // Adaptive sampling for drag, mouse wheel, and trackpad pinch-zoom
                const enterInteractive = (skipRender = false) => {
                    cancelInitialHqPromotion();
                    if (annotationInteractionQualityRef.current?.getState?.() === INTERACTION_STATE.IDLE) {
                        applyVolumeShadows(actor);
                    }
                    annotationInteractionQualityRef.current?.begin?.({ skipRender });
                    // Keep autoAdjustSampleDistances off during drag so VTK does not spike
                    // downsampling scale exponentially after a slower HQ still frame.
                    mapper.setAutoAdjustSampleDistances?.(false);
                };
                if (typeof window !== 'undefined') {
                    resizeHandler = () => {
                        const changed = applyCanvasSize();
                        if (!changed) return;
                        scheduleProjectionSyncRef.current?.();
                        if (initialHqStageRef.current.pending) {
                            renderWindow?.render?.();
                            return;
                        }
                        enterInteractive(false);
                        annotationInteractionQualityRef.current?.end?.({ delayMs: 180 });
                    };
                    window.addEventListener('resize', resizeHandler);
                }
                // TrackballCamera emits these events on the style during a drag.
                const cameraStyle = interactor.getInteractorStyle();
                const projectionSyncHandler = () => scheduleProjectionSyncRef.current?.();
                const projectionCameraSub = renderer.getActiveCamera()?.onModified?.(projectionSyncHandler);
                // Priority 10 ensures shadows/LAO turn off BEFORE TrackballCamera renders the first wheel/orbit/pinch frame.
                const startQualitySub = cameraStyle.onStartInteractionEvent(() => enterInteractive(true), 10);
                const endQualitySub = cameraStyle.onEndInteractionEvent(() => {
                    annotationInteractionQualityRef.current?.end?.({ delayMs: 220 });
                    persistCurrent3DViewState();
                    projectionSyncHandler();
                });
                const startWheelSub = interactor.onStartMouseWheel?.(() => enterInteractive(true), 10);
                const wheelSub = interactor.onMouseWheel?.(() => {
                    enterInteractive(true);
                    annotationInteractionQualityRef.current?.end?.({ delayMs: 220 });
                    projectionSyncHandler();
                }, 10);
                const endWheelSub = interactor.onEndMouseWheel?.(() => {
                    annotationInteractionQualityRef.current?.end?.({ delayMs: 220 });
                    persistCurrent3DViewState();
                    projectionSyncHandler();
                });
                const startPinchSub = interactor.onStartPinch?.(() => enterInteractive(true), 10);
                const pinchSub = interactor.onPinch?.(projectionSyncHandler);
                const endPinchSub = interactor.onEndPinch?.(() => {
                    annotationInteractionQualityRef.current?.end?.({ delayMs: 220 });
                    persistCurrent3DViewState();
                    projectionSyncHandler();
                });
                const animProjectionSub = interactor.onAnimation?.(projectionSyncHandler);

                setLoadingStage('Rendering...');
                setLoadingProgress(95);

                renderer.addVolume(actor);

                // ── Robust camera positioning ──
                // Center on actual volume bounds (handles datasets with non-origin coordinates)
                const bounds = imageData.getBounds();
                const volCenter = [
                    (bounds[0] + bounds[1]) / 2,
                    (bounds[2] + bounds[3]) / 2,
                    (bounds[4] + bounds[5]) / 2
                ];
                const maxDim = Math.max(
                    bounds[1] - bounds[0],
                    bounds[3] - bounds[2],
                    bounds[5] - bounds[4]
                );
                console.log('[VolumeViewer3D] Volume bounds:', bounds, '| center:', volCenter);
                const { lights, syncLights, cameraSub } = setupClinicalLights(renderer, restoredPreset);
                const orientation = setupOrientationMarker(renderWindow, renderer);
                const sharedPicker = vtkCellPicker.newInstance();
                sharedPicker.setTolerance?.(0.035);

                const labelActors = [];

                const volumeContext = {
                    safeMode,
                    fullScreenRenderer,
                    openGLRenderWindow,
                    renderer,
                    renderWindow,
                    interactor,
                    actor,
                    mapper,
                    ctfun,
                    ofun,
                    dataRange,
                    scalarStats: resolvedStats,
                    imageData,
                    detachWebGLContextListeners: null,
                    interactionQualitySubs: [
                        cameraSub,
                        projectionCameraSub,
                        startQualitySub,
                        endQualitySub,
                        startWheelSub,
                        wheelSub,
                        endWheelSub,
                        startPinchSub,
                        pinchSub,
                        endPinchSub,
                        animProjectionSub,
                    ].filter(Boolean),
                    slabPlanes,
                    cropPlanes,
                    cropBounds: sanitizeCropBounds(cropBoundsRef.current),
                    activePreset: restoredPreset,
                    activeCameraView: savedViewState?.activeCameraView || 'front',
                    resizeHandler,
                    sharedPicker,
                    labelActors,
                    overlayActors: [],
                    clipPlane: null,
                    clipWidget: null,
                    surfacePickActor: null,
                    committedMeasurementActors: [],
                    draftMeasurementActors: [],
                    implantActors: [],
                    nerveActor: null,
                    surfaceAnnotationActors: [],
                    snapshotSurfaceAnnotationActors: [],
                    brushPreviewActors: [],
                    lights,
                    syncLights,
                    orientMarker: orientation?.orientMarker || null,
                    orientationCube: orientation?.cubeActor || null,
                };
                let renderPhase = 'stage1_mount';
                volumeContext.detachWebGLContextListeners = attachWebGLContextListeners(glCanvas, {
                    onLost: (event) => handleContextFailure(renderPhase, event.statusMessage || 'context lost'),
                });
                vtkContextRef.current = volumeContext;
                interactorEventsBoundRef.current = true;
                pendingVtkRef.current = null;
                if (savedViewState?.camera?.position && savedViewState?.camera?.focalPoint) {
                    const cam = renderer.getActiveCamera();
                    cam.setFocalPoint(...savedViewState.camera.focalPoint);
                    cam.setPosition(...savedViewState.camera.position);
                    if (savedViewState.camera.viewUp) {
                        cam.setViewUp(...savedViewState.camera.viewUp);
                    }
                    if (Number.isFinite(savedViewState.camera.parallelScale)) {
                        cam.setParallelScale?.(savedViewState.camera.parallelScale);
                    }
                    cam.orthogonalizeViewUp?.();
                    applySafeCameraClippingRange(renderer, imageData);
                } else {
                    // syncVolumeRenderState draws once the camera and clipping agree.
                    positionCameraForView(volumeContext, 'front', 1.25, false);
                }
                // Texture upload and shader compilation can fail synchronously
                // before the browser dispatches webglcontextlost.
                try {
                    if (restoredPreset === 'mip' || restoredPreset === 'xray') {
                        updateSlabClipping(slabThicknessRef.current);
                    }
                    syncVolumeRenderState(volumeContext, { preset: restoredPreset });
                } catch (drawError) {
                    handleContextFailure(renderPhase, drawError.message);
                    return;
                }
                if (glCtx.isContextLost() || glCtx.getError() === glCtx.OUT_OF_MEMORY) {
                    handleContextFailure(renderPhase, 'first frame lost context or exhausted GPU memory');
                    return;
                }
                const geoValidation = validateVolumeGeometry(imageData, currentStudy?.metadata);
                setGeometryReport(geoValidation);
                onVolumeLoadedRef.current?.(imageData);

                setLoadingProgress(100);

                // The effects triggered by setLoading(false) each request a full
                // volume draw. Let them update the scene and draw it once below.
                interactor.setEnableRender(false);

                // Helper: resize canvas after React removes the loading overlay, then promote Stage 1 -> full HQ once Frame 1 has painted.
                const scheduleInitialHqPromotion = () => {
                    if (!initialHqStageRef.current.pending) return;
                    initialHqStageRef.current.rafId = requestAnimationFrame(() => {
                        initialHqStageRef.current.rafId = 0;
                        if (cancelled || !mountedRef.current || volumeContext._vtkDisposed || !initialHqStageRef.current.pending) return;
                        initialHqStageRef.current.timerId = setTimeout(() => {
                            initialHqStageRef.current.timerId = null;
                            if (
                                cancelled
                                || !mountedRef.current
                                || volumeContext._vtkDisposed
                                || vtkContextRef.current !== volumeContext
                                || !initialHqStageRef.current.pending
                            ) {
                                return;
                            }
                            initialHqStageRef.current.pending = false;
                            if (annotationInteractionQualityRef.current?.isActive?.()) {
                                return;
                            }
                            try {
                                renderPhase = 'stage2_hq_promote';
                                const hqStart = performance.now();
                                const activePreset = normalizePresetId(presetRef.current);
                                if (activePreset !== 'mip' && activePreset !== 'xray') {
                                    const resolvedHq = applyPreset(ctfun, ofun, activePreset, dataRange, {
                                        scalarStats: volumeContext.scalarStats ?? scalarStatsRef.current,
                                        thresholdValue: thresholdOverriddenRef.current ? boneThresholdVtkRef.current : undefined,
                                        surfaceOpacity: surfaceOpacityRef.current,
                                        shadingSharpness: shadingSharpnessRef.current,
                                        isInverted: false,
                                    });
                                    applyBoneMaterial(actor, {
                                        dataRange,
                                        ...resolvedHq.material,
                                        ...resolveStaticShadowOverrides(activePreset),
                                    });
                                    applyOpacityUnitDistance(actor, imageData, resolvedHq.unitDistanceMultiplier);
                                }
                                applyMapperQuality(mapper, qualityRef.current, activePreset, imageData, safeMode);
                                applySafeCameraClippingRange(renderer, imageData);
                                renderWindow.render();
                                if (glCtx.isContextLost()) {
                                    handleContextFailure(renderPhase, 'context lost during HQ render');
                                    return;
                                }
                                renderPhase = 'runtime';
                                console.log(`[VolumeViewer3D] Stage 2 HQ promoted in ${(performance.now() - hqStart).toFixed(0)}ms`);
                            } catch (promoteErr) {
                                handleContextFailure(renderPhase, promoteErr.message);
                            }
                        }, INITIAL_HQ_PROMOTE_DELAY_MS);
                    });
                };

                volumeContext.finishInitialRender = () => {
                    postLoadRaf = requestAnimationFrame(() => {
                        postLoadRaf = 0;
                        if (cancelled || contextFailed || !mountedRef.current || volumeContext._vtkDisposed) return;
                        interactor.setEnableRender(true);
                        try {
                            const sizeChanged = applyCanvasSize();
                            if (!initialHqStageRef.current.pending) {
                                renderWindow.render();
                                renderPhase = 'runtime';
                            } else {
                                if (sizeChanged) {
                                    renderWindow.render();
                                }
                                scheduleInitialHqPromotion();
                            }
                            console.log('[VolumeViewer3D] Post-overlay resize+render complete');
                        } catch (e) {
                            handleContextFailure('resize', e.message);
                        }
                    });
                };

                const finishLoading = () => {
                    postLoadTimer = null;
                    if (cancelled || contextFailed || !mountedRef.current) return;
                    setLoading(false);
                    revokePreviewObjectUrl();
                    setPreviewImage(null);
                };
                if (isCached) finishLoading();
                else postLoadTimer = setTimeout(finishLoading, 150);

            } catch (err) {
                if (cancelled || !mountedRef.current || err?.name === 'AbortError') return;
                previewAbortController?.abort?.();
                previewAbortController = null;
                console.error('[VolumeViewer3D] Error:', err);
                // Provide user-friendly error messages
                let errorMsg = err.message || 'Failed to load volume';
                if (err.name === 'TypeError' && (errorMsg === 'Failed to fetch' || errorMsg === 'Load failed' || errorMsg.includes('NetworkError'))) {
                    errorMsg = 'Cannot connect to the X-Core imaging server. Please check the server connection and retry.';
                }
                if (/webgl|context lost|out of gpu memory/i.test(errorMsg)) {
                    handleContextFailure('load', errorMsg);
                    return;
                }
                setError(errorMsg);
                setLoading(false);
            }
        };

        // Allow the old GPU resources to be released before a recovery mount.
        const loadDelay = safeMode ? 750 : (isCached ? 0 : 50);
        const timer = loadDelay ? setTimeout(loadVolume, loadDelay) : null;
        if (!loadDelay) loadVolume();

        return () => {
            cancelled = true;
            previewAbortController?.abort?.();
            volumeAbortController?.abort?.();
            overlayAbortRef.current?.abort();
            overlayAbortRef.current = null;
            overlayBuildIdRef.current += 1;
            clearTimeout(timer);
            if (postLoadTimer) clearTimeout(postLoadTimer);
            if (postLoadRaf) cancelAnimationFrame(postLoadRaf);
            clearPresetTransitionTimers();
            cancelInitialHqPromotion();
            if (resizeHandler && typeof window !== 'undefined') {
                window.removeEventListener('resize', resizeHandler);
            }
            const ctx = vtkContextRef.current;
            if (ctx) {
                persistCurrent3DViewState(ctx);
                if (heatmapVolumeActorRef.current) {
                    disposeHeatmapVolumeActor(ctx, heatmapVolumeActorRef.current);
                    heatmapVolumeActorRef.current = null;
                }
                const cachedOverlay = toothOverlayCache.get(cacheKey);
                if (cachedOverlay?.actors?.some((actor) => (ctx.labelActors || []).includes(actor))) {
                    toothOverlayCache.set(cacheKey, {
                        ...cachedOverlay,
                        actors: [],
                    });
                }
                disposeVolumeContext(ctx);
                vtkContextRef.current = null;
            }
            volumeCache.unpin(cacheKey);
            if (pendingVtkRef.current) {
                disposeVolumeContext({ fullScreenRenderer: pendingVtkRef.current });
                pendingVtkRef.current = null;
            }
            setGeometryReport(null);
            onVolumeLoadedRef.current?.(null);
        };
    }, [containerReady, cacheKey, studyKey, seriesUid, viewStateKey, quality, volumeTier, recoveryNonce, safeMode, webglContextLost, retryInSafeMode, applyPreset, cancelInitialHqPromotion, clearPresetTransitionTimers, persistCurrent3DViewState, resolveStaticShadowOverrides, revokePreviewObjectUrl, syncVolumeRenderState, updatePreviewImageUrl, updateSlabClipping]);

    // Schedule the draw from the committed React update. A frame requested
    // immediately after setLoading(false) can run before the overlay effects.
    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (loading || !ctx?.finishInitialRender) return;
        ctx.finishInitialRender();
        ctx.finishInitialRender = null;
    }, [loading, volumeInfo]);

    const attachToothActors = useCallback((actors, visible) => {
        const ctx = vtkContextRef.current;
        if (!ctx || !Array.isArray(actors) || actors.length === 0) return false;

        const currentActors = new Set(ctx.labelActors || []);
        const nextActors = new Set(actors);
        currentActors.forEach((actor) => {
            if (!nextActors.has(actor)) {
                disposeToothActors(ctx.renderer, [actor]);
            }
        });
        actors.forEach((actor) => {
            if (!currentActors.has(actor)) {
                ctx.renderer.addActor(actor);
            }
            actor.setVisibility(visible);
        });
        ctx.labelActors = actors;
        ctx.renderWindow.render();
        return true;
    }, []);

    const loadToothOverlay = useCallback(async (options = {}) => {
        const { visibleOnLoad = true, silent = false } = options;
        const ctx = vtkContextRef.current;
        if (!ctx || teethLoading) return;

        const cachedOverlay = toothOverlayCache.get(cacheKey);
        if (cachedOverlay?.actors?.length) {
            if (overlayMatchesVolumeGeometry(cachedOverlay, ctx.imageData)) {
                attachToothActors(cachedOverlay.actors, visibleOnLoad);
                setToothOverlayAvailable(true);
                setToothOverlayLoaded(true);
                setTeethError(null);
                setShowTeethOverlay(visibleOnLoad);
                return;
            }

            disposeToothActors(null, cachedOverlay.actors);
            toothOverlayCache.delete(cacheKey);
            console.warn('[VolumeViewer3D] Cached overlay geometry mismatch, rebuilding...');
        } else if (cachedOverlay?.labelImageData && !overlayMatchesVolumeGeometry(cachedOverlay, ctx.imageData)) {
            toothOverlayCache.delete(cacheKey);
            console.warn('[VolumeViewer3D] Cached label geometry mismatch, refetching...');
        }

        overlayAbortRef.current?.abort();
        const controller = new AbortController();
        overlayAbortRef.current = controller;
        const buildId = overlayBuildIdRef.current + 1;
        overlayBuildIdRef.current = buildId;

        setTeethLoading(true);
        setTeethError(null);

        try {
            const reusableOverlay = toothOverlayCache.get(cacheKey);
            if (reusableOverlay?.labelImageData && overlayMatchesVolumeGeometry(reusableOverlay, ctx.imageData)) {
                const labelIds = reusableOverlay.labelIds || reusableOverlay.manifest?.label_ids || [];
                const rebuiltActors = await createToothOverlayActors(reusableOverlay.labelImageData, labelIds, {
                    signal: controller.signal,
                    buildId,
                    onActor: (actor) => {
                        const activeCtx = vtkContextRef.current;
                        if (!activeCtx || controller.signal.aborted || overlayBuildIdRef.current !== buildId) return;
                        actor.setVisibility(visibleOnLoad);
                        activeCtx.renderer.addActor(actor);
                        activeCtx.labelActors = [...(activeCtx.labelActors || []), actor];
                        activeCtx.renderWindow.render();
                    },
                });

                if (controller.signal.aborted || overlayBuildIdRef.current !== buildId) return;
                if (!rebuiltActors.length) {
                    throw new Error('No tooth overlay meshes could be rebuilt');
                }

                toothOverlayCache.set(cacheKey, {
                    ...reusableOverlay,
                    actors: rebuiltActors,
                });

                const activeCtx = vtkContextRef.current;
                if (activeCtx) {
                    activeCtx.labelActors = rebuiltActors;
                    rebuiltActors.forEach((actor) => actor.setVisibility(visibleOnLoad));
                    activeCtx.renderWindow.render();
                }

                setToothOverlayAvailable(true);
                setToothOverlayLoaded(true);
                setShowTeethOverlay(visibleOnLoad);
                return;
            }

            const assetParams = buildStudyAssetParams(study, {
                series_uid: seriesUid || undefined,
                v: VOLUME_CACHE_VERSION,
            });

            const manifestUrl = buildImagingUrl(`/labels-manifest/${studyKey}`, assetParams);
            const manifestResponse = await fetch(manifestUrl, { signal: controller.signal });
            if (!manifestResponse.ok) {
                if (manifestResponse.status === 404) {
                    setToothOverlayAvailable(false);
                    setToothOverlayLoaded(false);
                    if (!silent) {
                        setTeethError('No tooth labels are available for this series yet.');
                    }
                    return;
                }
                throw new Error(`No tooth labels available (${manifestResponse.status})`);
            }
            const manifest = await manifestResponse.json();
            const labelIds = Array.isArray(manifest?.label_ids) ? manifest.label_ids : [];
            if (labelIds.length === 0) {
                throw new Error('Tooth label manifest has no labels');
            }

            const labelUrl = buildImagingUrl(`/labels/${studyKey}`, assetParams);
            const labelResponse = await fetch(labelUrl, { signal: controller.signal });
            if (!labelResponse.ok) {
                if (labelResponse.status === 404) {
                    setToothOverlayAvailable(false);
                    setToothOverlayLoaded(false);
                    if (!silent) {
                        setTeethError('Tooth label volume is not available for this series yet.');
                    }
                    return;
                }
                throw new Error(`Tooth label volume failed to load (${labelResponse.status})`);
            }

            const labelBuffer = await labelResponse.arrayBuffer();
            if (controller.signal.aborted || overlayBuildIdRef.current !== buildId) return;

            const labelReader = vtkXMLImageDataReader.newInstance();
            labelReader.parseAsArrayBuffer(labelBuffer);
            const labelImageData = labelReader.getOutputData(0);

            const builtActors = await createToothOverlayActors(labelImageData, labelIds, {
                signal: controller.signal,
                buildId,
                onActor: (actor) => {
                    const activeCtx = vtkContextRef.current;
                    if (!activeCtx || controller.signal.aborted || overlayBuildIdRef.current !== buildId) return;
                    actor.setVisibility(visibleOnLoad);
                    activeCtx.renderer.addActor(actor);
                    activeCtx.labelActors = [...(activeCtx.labelActors || []), actor];
                    activeCtx.renderWindow.render();
                },
            });

            if (controller.signal.aborted || overlayBuildIdRef.current !== buildId) return;
            if (!builtActors.length) {
                throw new Error('No tooth overlay meshes could be generated');
            }

            toothOverlayCache.set(cacheKey, {
                manifest,
                labelIds,
                labelImageData,
                actors: builtActors,
            });

            const activeCtx = vtkContextRef.current;
            if (activeCtx) {
                activeCtx.labelActors = builtActors;
                builtActors.forEach((actor) => actor.setVisibility(visibleOnLoad));
                activeCtx.renderWindow.render();
            }

            setToothOverlayAvailable(true);
            setToothOverlayLoaded(true);
            setShowTeethOverlay(visibleOnLoad);
            console.log('[VolumeViewer3D] Tooth overlays built:', builtActors.length);
        } catch (overlayError) {
            if (overlayError?.name !== 'AbortError') {
                console.warn('[VolumeViewer3D] Failed to load tooth overlays:', overlayError);
                if (!silent) {
                    setTeethError(overlayError.message || 'Failed to load tooth overlays');
                }
            }
        } finally {
            if (overlayAbortRef.current === controller) {
                overlayAbortRef.current = null;
            }
            if (!controller.signal.aborted) {
                setTeethLoading(false);
            }
        }
    }, [
        attachToothActors,
        cacheKey,
        createToothOverlayActors,
        seriesUid,
        study,
        studyKey,
        teethLoading,
    ]);

    const handleToggleTeeth = useCallback(() => {
        const ctx = vtkContextRef.current;
        if (!ctx) return;

        if (showTeethOverlay) {
            setShowTeethOverlay(false);
            return;
        }

        if (ctx.labelActors?.length || toothOverlayLoaded) {
            attachToothActors(ctx.labelActors || [], true);
            setShowTeethOverlay(true);
            return;
        }

        loadToothOverlay({ visibleOnLoad: true, silent: false });
    }, [attachToothActors, loadToothOverlay, showTeethOverlay, toothOverlayLoaded]);

    useEffect(() => {
        if (loading || error || teethLoading || toothOverlayLoaded || !vtkContextRef.current || !studyKey) return;
        if (currentSeriesInfo && !currentSeriesInfo.has_labels && knownLabelCount <= 0) return;
        if (autoToothLoadKeyRef.current === cacheKey) return;

        autoToothLoadKeyRef.current = cacheKey;
        loadToothOverlay({ visibleOnLoad: false, silent: true });
    }, [cacheKey, currentSeriesInfo, error, knownLabelCount, loadToothOverlay, loading, studyKey, teethLoading, toothOverlayLoaded]);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx?.labelActors?.length) return;

        ctx.labelActors.forEach((actor) => actor.setVisibility(showTeethOverlay));
        ctx.renderWindow.render();
    }, [showTeethOverlay]);

    // Auto-rotate
    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!autoRotate || !ctx) return undefined;

        let autoRotateRaf = 0;
        let lastTimestamp = 0;

        const stopRaf = () => {
            if (autoRotateRaf) {
                cancelAnimationFrame(autoRotateRaf);
                autoRotateRaf = 0;
            }
            lastTimestamp = 0;
        };

        const startAutoRotate = () => {
            if (!ctx?.renderer || !ctx?.renderWindow || !ctx?.imageData || autoRotatePausedRef.current) return;
            stopRaf();
            const camera = ctx.renderer.getActiveCamera();
            const bounds = ctx.imageData.getBounds();
            const center = [
                (bounds[0] + bounds[1]) / 2,
                (bounds[2] + bounds[3]) / 2,
                (bounds[4] + bounds[5]) / 2,
            ];

            const step = (timestamp) => {
                if (autoRotatePausedRef.current) {
                    stopRaf();
                    return;
                }
                const dt = lastTimestamp ? Math.min((timestamp - lastTimestamp) / 1000, 0.05) : 0.016;
                lastTimestamp = timestamp;

                camera.azimuth(15 * dt); // 15 degrees per second
                camera.setFocalPoint(center[0], center[1], center[2]);
                camera.orthogonalizeViewUp();
                ctx.renderWindow.render();

                autoRotateRaf = requestAnimationFrame(step);
            };

            autoRotateRaf = requestAnimationFrame(step);
        };

        startAutoRotate();
        const startSub = ctx.interactor?.onStartInteraction?.(() => {
            autoRotatePausedRef.current = true;
            if (autoRotateResumeTimerRef.current) {
                clearTimeout(autoRotateResumeTimerRef.current);
                autoRotateResumeTimerRef.current = null;
            }
            stopRaf();
        });
        const endSub = ctx.interactor?.onEndInteraction?.(() => {
            if (autoRotateResumeTimerRef.current) {
                clearTimeout(autoRotateResumeTimerRef.current);
            }
            autoRotateResumeTimerRef.current = setTimeout(() => {
                autoRotatePausedRef.current = false;
                startAutoRotate();
            }, 1500);
        });

        return () => {
            autoRotatePausedRef.current = false;
            if (autoRotateResumeTimerRef.current) {
                clearTimeout(autoRotateResumeTimerRef.current);
                autoRotateResumeTimerRef.current = null;
            }
            stopRaf();
            try { startSub?.unsubscribe?.(); } catch (_) { }
            try { endSub?.unsubscribe?.(); } catch (_) { }
        };
    }, [autoRotate, cacheKey]);

    // ═══════════════════════════════════════════════════════════════════
    // Slab Clipping Sync (slider changes + enable/disable)
    // ═══════════════════════════════════════════════════════════════════
    useEffect(() => {
        slabThicknessRef.current = slabThickness;
        slabEnabledRef.current = slabEnabled;
        if (slabEnabled) {
            updateSlabClipping(slabThickness);
        } else {
            const ctx = vtkContextRef.current;
            if (ctx) {
                ctx.slabClippingActive = false;
                syncMapperClipping(ctx, false);
            }
        }
    }, [slabThickness, slabEnabled, updateSlabClipping]);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx?.interactor) return undefined;
        let restoreTimer = null;
        const startSub = ctx.interactor.onStartInteraction(() => {
            if (restoreTimer) {
                clearTimeout(restoreTimer);
                restoreTimer = null;
            }
            setMeasurementLabelsVisible(false);
        });
        const sub = ctx.interactor.onEndInteraction(() => {
            setMeasurementRevision((value) => value + 1);
            restoreTimer = setTimeout(() => {
                setMeasurementLabelsVisible(true);
            }, 200);
        });
        return () => {
            if (restoreTimer) clearTimeout(restoreTimer);
            startSub.unsubscribe();
            sub.unsubscribe();
        };
    }, [cacheKey, loading]);

    // ═══════════════════════════════════════════════════════════════════
    // Window/Level Sync (MIP & X-Ray only)
    // ═══════════════════════════════════════════════════════════════════
    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx) return;
        if (preset !== 'mip' && preset !== 'xray') return;

        applyPreset(ctx.ctfun, ctx.ofun, preset, ctx.dataRange, {
            scalarStats: ctx.scalarStats ?? scalarStatsRef.current,
            wCenter: windowCenter,
            wWidth: windowWidth,
            isInverted: inverted,
        });
        ctx.renderWindow.render();
    }, [windowCenter, windowWidth, inverted, preset, applyPreset]);

    // Keep the first frame, recalibration and the still frame on the same material.
    useEffect(() => {
        boneThresholdVtkRef.current = boneThresholdVtk;
        surfaceOpacityRef.current = surfaceOpacity;
        shadingSharpnessRef.current = shadingSharpness;
        hqIdleShadowsRef.current = hqIdleShadows;

        const ctx = vtkContextRef.current;
        if (!ctx || loading || initialHqStageRef.current.pending) return;
        if (preset === 'mip' || preset === 'xray') return;
        if (!Number.isFinite(boneThresholdVtk) || !Number.isFinite(surfaceOpacity) || !Number.isFinite(shadingSharpness)) return;

        const resolved = applyPreset(ctx.ctfun, ctx.ofun, preset, ctx.dataRange, {
            scalarStats: ctx.scalarStats ?? scalarStatsRef.current,
            thresholdValue: boneThresholdVtk,
            surfaceOpacity,
            shadingSharpness,
            isInverted: inverted,
            translucentBone,
        });
        ctx.actor?.setVisibility?.(true);
        applyBoneMaterial(ctx.actor, {
            dataRange: ctx.dataRange,
            ...resolved.material,
            ...resolveStaticShadowOverrides(preset),
        });
        applyOpacityUnitDistance(ctx.actor, ctx.imageData, resolved.unitDistanceMultiplier);
        applySafeCameraClippingRange(ctx.renderer, ctx.imageData);
        ctx.renderWindow?.render?.();
    }, [boneThresholdVtk, surfaceOpacity, shadingSharpness, hqIdleShadows, translucentBone, preset, inverted, loading, effectiveScalarStats, applyPreset, resolveStaticShadowOverrides]);

    // When backend scalar_stats arrive asynchronously, auto-recalibrate if user has not overridden threshold
    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx || loading || !effectiveScalarStats) return;
        ctx.scalarStats = effectiveScalarStats;
        if (preset === 'mip' || preset === 'xray') return;

        const resolved = resolvePresetTransferFunction(preset, effectiveScalarStats, {
            dataRange: ctx.dataRange,
            thresholdValue: thresholdOverriddenRef.current ? boneThresholdVtkRef.current : undefined,
            surfaceOpacity: surfaceOpacityRef.current,
            shadingSharpness: shadingSharpnessRef.current,
        });
        setThresholdBoundsVtk(resolved.thresholdBoundsVtk);
        if (!thresholdOverriddenRef.current) {
            boneThresholdVtkRef.current = resolved.defaultThresholdVtk;
            setBoneThresholdVtk(resolved.defaultThresholdVtk);
        }
    }, [effectiveScalarStats, loading, preset]);

    const handleAutoCalibrate = useCallback(() => {
        const ctx = vtkContextRef.current;
        if (!ctx) return;
        cancelInitialHqPromotion();
        const normalized = normalizePresetId(presetRef.current);
        const meta = getPresetMeta(normalized);
        thresholdOverriddenRef.current = false;
        const resolved = applyPreset(ctx.ctfun, ctx.ofun, normalized, ctx.dataRange, {
            scalarStats: ctx.scalarStats ?? scalarStatsRef.current,
            surfaceOpacity: meta.defaultSurfaceOpacity,
            shadingSharpness: meta.defaultShadingSharpness,
            isInverted: false,
        });
        boneThresholdVtkRef.current = resolved.defaultThresholdVtk;
        surfaceOpacityRef.current = resolved.defaultSurfaceOpacity;
        shadingSharpnessRef.current = resolved.defaultShadingSharpness;
        setBoneThresholdVtk(resolved.defaultThresholdVtk);
        setThresholdBoundsVtk(resolved.thresholdBoundsVtk);
        setSurfaceOpacity(resolved.defaultSurfaceOpacity);
        setShadingSharpness(resolved.defaultShadingSharpness);
        applyBoneMaterial(ctx.actor, {
            dataRange: ctx.dataRange,
            ...resolved.material,
            ...resolveStaticShadowOverrides(normalized),
        });
        applyOpacityUnitDistance(ctx.actor, ctx.imageData, resolved.unitDistanceMultiplier);
        ctx.renderWindow?.render?.();
    }, [applyPreset, cancelInitialHqPromotion, resolveStaticShadowOverrides]);

    // ═══════════════════════════════════════════════════════════════════
    // Fullscreen Management
    // ═══════════════════════════════════════════════════════════════════
    useEffect(() => {
        const handleFSChange = () => {
            setLocalIsFullscreen(!!(document.fullscreenElement || document.webkitFullscreenElement));
            requestAnimationFrame(() => {
                const ctx = vtkContextRef.current;
                if (!ctx?.fullScreenRenderer) return;
                try {
                    if (ctx.resizeHandler) {
                        ctx.resizeHandler();
                    } else {
                        ctx.fullScreenRenderer.resize();
                        ctx.renderWindow.render();
                    }
                    setMeasurementRevision((value) => value + 1);
                } catch (_) { }
            });
        };

        document.addEventListener('fullscreenchange', handleFSChange);
        document.addEventListener('webkitfullscreenchange', handleFSChange);
        return () => {
            document.removeEventListener('fullscreenchange', handleFSChange);
            document.removeEventListener('webkitfullscreenchange', handleFSChange);
        };
    }, []);

    useEffect(() => {
        if (!showMoreTools) return undefined;

        const handlePointerDown = (event) => {
            if (!moreToolsMenuRef.current?.contains(event.target)) {
                setShowMoreTools(false);
            }
        };

        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                setShowMoreTools(false);
            }
        };

        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [showMoreTools]);

    const toggleFullscreen = useCallback(() => {
        if (passedToggleFullscreen) {
            passedToggleFullscreen();
            return;
        }

        if (!wrapperRef.current) return;
        if (!(document.fullscreenElement || document.webkitFullscreenElement)) {
            let target = wrapperRef.current;
            if (linkedMode) {
                const linkedContainer = wrapperRef.current?.closest('.linked-viewer-container');
                if (linkedContainer) {
                    target = linkedContainer;
                }
            }
            const requestFullscreen = target.requestFullscreen || target.webkitRequestFullscreen;
            if (requestFullscreen) {
                Promise.resolve(requestFullscreen.call(target)).catch(console.error);
            }
        } else {
            const exitFullscreen = document.exitFullscreen || document.webkitExitFullscreen;
            if (exitFullscreen) {
                Promise.resolve(exitFullscreen.call(document)).catch(console.error);
            }
        }
    }, [linkedMode, passedToggleFullscreen]);

    // ═══════════════════════════════════════════════════════════════════
    // Preset / Render-Mode Change Handler
    // ═══════════════════════════════════════════════════════════════════
    const changePreset = useCallback((rawPresetName) => {
        const ctx = vtkContextRef.current;
        if (!ctx) return;
        clearPresetTransitionTimers();
        cancelInitialHqPromotion();
        const transitionGen = ++presetGenerationRef.current;
        const presetName = normalizePresetId(rawPresetName);
        const meta = getPresetMeta(presetName);
        const { ctfun, ofun, dataRange, actor, mapper, fullScreenRenderer } = ctx;

        const defaults = WL_DEFAULTS[presetName] || WL_DEFAULTS.bone;
        setWindowCenter(defaults.center);
        setWindowWidth(defaults.width);
        setInverted(false);
        brushTraceActiveRef.current = false;
        brushDraftCentersRef.current = [];
        brushPointerRef.current = null;
        brushInputSchedulerRef.current?.cancel?.();
        annotationCanvasRef.current?.update({
            brushPath: [],
            brushRadius: 0,
            brushActive: false,
        });

        const nextSurfaceOpacity = meta.defaultSurfaceOpacity;
        const nextShadingSharpness = meta.defaultShadingSharpness;
        surfaceOpacityRef.current = nextSurfaceOpacity;
        shadingSharpnessRef.current = nextShadingSharpness;
        setSurfaceOpacity(nextSurfaceOpacity);
        setShadingSharpness(nextShadingSharpness);

        const resolved = applyPreset(ctfun, ofun, presetName, dataRange, {
            scalarStats: ctx.scalarStats ?? scalarStatsRef.current,
            thresholdValue: thresholdOverriddenRef.current ? boneThresholdVtkRef.current : undefined,
            surfaceOpacity: nextSurfaceOpacity,
            shadingSharpness: nextShadingSharpness,
            wCenter: defaults.center,
            wWidth: defaults.width,
            isInverted: false,
        });

        setThresholdBoundsVtk(resolved.thresholdBoundsVtk);
        if (!thresholdOverriddenRef.current) {
            boneThresholdVtkRef.current = resolved.defaultThresholdVtk;
            setBoneThresholdVtk(resolved.defaultThresholdVtk);
        }

        const bg = volumeBackground(presetName, resolved.background);
        fullScreenRenderer.getRenderer().setBackground(bg[0], bg[1], bg[2]);
        presetRef.current = presetName;
        ctx.activePreset = presetName;
        ctx.syncLights(presetName);
        applyMapperQuality(mapper, qualityRef.current, presetName, ctx.imageData, ctx.safeMode);

        if (presetName === 'bone_density') {
            setShowMischPanel(true);
        }
        setShowSinusPanel(presetName === 'sinus');

        if (presetName === 'mip') {
            const projection = PROJECTION_PRESETS.mip;
            mapper.setBlendModeToMaximumIntensity();
            applyMapperQuality(mapper, qualityRef.current, 'mip', ctx.imageData);
            applyBoneMaterial(actor, { dataRange, ...resolved.material });
            applyOpacityUnitDistance(actor, ctx.imageData, resolved.unitDistanceMultiplier);
            setSlabEnabled(true);
            setSlabThickness(projection.slabMm);
            slabEnabledRef.current = true;
            slabThicknessRef.current = projection.slabMm;
            positionCameraForView(ctx, projection.view, projection.zoom);
            updateSlabClipping(projection.slabMm);
        } else if (presetName === 'xray') {
            const projection = PROJECTION_PRESETS.xray;
            mapper.setBlendModeToComposite();
            applyMapperQuality(mapper, qualityRef.current, 'xray', ctx.imageData);
            applyBoneMaterial(actor, { dataRange, ...resolved.material });
            actor.getProperty().setScalarOpacityUnitDistance(0, getAverageSpacing(ctx.imageData));
            setSlabEnabled(true);
            setSlabThickness(projection.slabMm);
            slabEnabledRef.current = true;
            slabThicknessRef.current = projection.slabMm;
            const t1 = setTimeout(() => {
                if (presetGenerationRef.current !== transitionGen || presetRef.current !== 'xray' || vtkContextRef.current !== ctx) return;
                positionCameraForView(ctx, projection.view, projection.zoom);
                const t2 = setTimeout(() => {
                    if (presetGenerationRef.current !== transitionGen || presetRef.current !== 'xray' || vtkContextRef.current !== ctx) return;
                    updateSlabClipping(slabThicknessRef.current);
                }, 60);
                presetTransitionTimersRef.current.push(t2);
            }, 50);
            presetTransitionTimersRef.current.push(t1);
        } else {
            mapper.setBlendModeToComposite();
            applyBoneMaterial(actor, {
                dataRange,
                ...resolved.material,
                ...resolveStaticShadowOverrides(presetName),
            });
            applyOpacityUnitDistance(actor, ctx.imageData, resolved.unitDistanceMultiplier);
            setSlabEnabled(false);
            slabEnabledRef.current = false;
            ctx.slabClippingActive = false;
            if (presetName === 'sinus') {
                const tSinus = setTimeout(() => {
                    if (presetGenerationRef.current !== transitionGen || presetRef.current !== 'sinus' || vtkContextRef.current !== ctx) return;
                    positionCameraForView(ctx, 'front', 1.25);
                }, 50);
                presetTransitionTimersRef.current.push(tSinus);
            }
        }

        setPreset(presetName);
        syncVolumeRenderState(ctx, { preset: presetName });
    }, [applyPreset, cancelInitialHqPromotion, clearPresetTransitionTimers, resolveStaticShadowOverrides, syncVolumeRenderState, updateSlabClipping]);

    // ═══════════════════════════════════════════════════════════════════
    // Camera View Presets (Acteon-style anatomical views)
    // ═══════════════════════════════════════════════════════════════════
    useEffect(() => {
        cropBoundsRef.current = cropBounds;
        const ctx = vtkContextRef.current;
        if (!ctx || loading) return;
        ctx.cropBounds = cropBounds;
        syncMapperClipping(ctx, Boolean(ctx.slabClippingActive));
    }, [cropBounds, loading]);

    const handleCropAxisChange = useCallback((axisKey, edge, value) => {
        setCropBounds((current) => updateAxisCropBounds(current, axisKey, edge, value));
    }, []);

    const handleResetCrop = useCallback(() => {
        setCropBounds(createDefaultCropBounds());
    }, []);

    const setCameraView = useCallback((viewName) => {
        const ctx = vtkContextRef.current;
        if (!ctx) return;

        if (!positionCameraForView(ctx, viewName, 1.25)) return;
        ctx.activeCameraView = viewName;
        setActiveCameraView(viewName);
        persistCurrent3DViewState(ctx);
        setMeasurementRevision((value) => value + 1);
        setProjectionTick((value) => value + 1);

        if (slabEnabledRef.current) {
            setTimeout(() => updateSlabClipping(slabThicknessRef.current), 80);
        }
    }, [persistCurrent3DViewState, updateSlabClipping]);

    const drawProjected3DOverlayAnnotations = useCallback((drawCtx, projectedAnnotations, targetWidth, targetHeight) => {
        if (!drawCtx || !Array.isArray(projectedAnnotations) || projectedAnnotations.length === 0) return;

        const scaleX = targetWidth / Math.max(viewerSize.width || targetWidth, 1);
        const scaleY = targetHeight / Math.max(viewerSize.height || targetHeight, 1);
        const displayScale = Math.max(1, Math.min(scaleX, scaleY));

        projectedAnnotations.forEach((annotation) => {
            drawCtx.save();
            drawCtx.globalAlpha = annotation.opacity ?? 1;
            if (annotation.type === 'arrow') {
                drawArrow(
                    drawCtx,
                    { x: annotation.startScreen.x * scaleX, y: annotation.startScreen.y * scaleY },
                    { x: annotation.endScreen.x * scaleX, y: annotation.endScreen.y * scaleY },
                    annotation.color,
                    undefined,
                    { displayScale }
                );
            } else if (annotation.type === 'circle') {
                const center = { x: annotation.startScreen.x * scaleX, y: annotation.startScreen.y * scaleY };
                const radius = Math.max(
                    1,
                    Math.hypot(
                        (annotation.endScreen.x - annotation.startScreen.x) * scaleX,
                        (annotation.endScreen.y - annotation.startScreen.y) * scaleY
                    )
                );
                drawCircleAnnotation(
                    drawCtx,
                    { x: center.x - radius, y: center.y - radius },
                    { x: center.x + radius, y: center.y + radius },
                    annotation.color,
                    Math.max(1.25, 2 / displayScale)
                );
            } else if (annotation.type === 'text') {
                drawTextAnnotation(
                    drawCtx,
                    { x: annotation.screenPoint.x * scaleX, y: annotation.screenPoint.y * scaleY },
                    annotation.label,
                    annotation.color,
                    { displayScale }
                );
            }
            drawCtx.restore();
        });
    }, [viewerSize.height, viewerSize.width]);

    const buildManualBrushLabelImage = useCallback((brushAnnotations) => {
        const imageData = vtkContextRef.current?.imageData;
        if (!imageData || !Array.isArray(brushAnnotations) || brushAnnotations.length === 0) return null;

        const dims = imageData.getDimensions?.() || [0, 0, 0];
        const values = new Uint16Array((dims[0] || 0) * (dims[1] || 0) * (dims[2] || 0));
        let paintedVoxels = 0;

        brushAnnotations.forEach((annotation, index) => {
            const brush = annotation.coordinates?.world_brush;
            paintedVoxels += stampBrushLabelToArray(
                imageData,
                values,
                brush?.centers || [],
                brush?.radius_mm,
                index + 1
            );
        });

        if (paintedVoxels === 0) return null;

        const labelImage = vtkImageData.newInstance();
        labelImage.setDimensions(...dims);
        labelImage.setSpacing(...imageData.getSpacing());
        labelImage.setOrigin(...imageData.getOrigin());
        const direction = imageData.getDirection?.();
        if (direction && typeof labelImage.setDirection === 'function') {
            try {
                labelImage.setDirection(direction);
            } catch (_) { }
        }
        labelImage.getPointData().setScalars(vtkDataArray.newInstance({
            name: 'ManualSegmentationLabels',
            numberOfComponents: 1,
            values,
        }));

        return { labelImage, paintedVoxels };
    }, []);

    const buildWorldBrushMeshResources = useCallback((annotation) => {
        const brush = annotation?.coordinates?.world_brush;
        const centers = brush?.centers;
        const sourceImageData = vtkContextRef.current?.imageData;
        if (!sourceImageData || !Array.isArray(centers) || centers.length === 0) return null;

        const radiusMm = Math.max(
            BRUSH_RADIUS_MIN_MM,
            Math.min(BRUSH_RADIUS_MAX_MM, Number(brush?.radius_mm) || BRUSH_RADIUS_DEFAULT_MM)
        );
        const maskPayload = createBrushMaskImage(sourceImageData, centers, radiusMm);
        if (!maskPayload || maskPayload.voxelCount < 8) return null;

        const marching = vtkImageMarchingCubes.newInstance({
            contourValue: 0.5,
            computeNormals: true,
            mergePoints: true,
        });
        marching.setInputData(maskPayload.maskImage);
        marching.update();

        const smoother = vtkWindowedSincPolyDataFilter.newInstance();
        smoother.setInputConnection(marching.getOutputPort());
        smoother.setNumberOfIterations(12);
        smoother.setPassBand(0.16);
        smoother.setBoundarySmoothing(true);
        smoother.setNonManifoldSmoothing(true);
        smoother.setNormalizeCoordinates(true);
        smoother.update();

        return {
            maskImage: maskPayload.maskImage,
            marching,
            smoother,
            polyData: smoother.getOutputData?.() || marching.getOutputData?.() || null,
        };
    }, [createBrushMaskImage]);

    const exportManualSegmentationSTL = useCallback(async () => {
        const brushAnnotations = isWorldBrushAnnotation(selectedWorldAnnotation)
            ? [selectedWorldAnnotation]
            : manualBrushAnnotations;
        if (!brushAnnotations.length || manualSegmentationExporting) return;

        setManualSegmentationExporting(true);
        setManualSegmentationError(null);

        try {
            const [{ default: vtkSTLWriter }, { default: vtkAppendPolyData }] = await Promise.all([
                import('@kitware/vtk.js/IO/Geometry/STLWriter'),
                import('@kitware/vtk.js/Filters/General/AppendPolyData'),
            ]);

            const resourcesList = brushAnnotations
                .map((annotation) => buildWorldBrushMeshResources(annotation))
                .filter((item) => item?.polyData);

            if (!resourcesList.length) {
                throw new Error('No manual 3D brush segmentation is available to export.');
            }

            let outputPolyData = resourcesList[0].polyData;
            let appender = null;
            if (resourcesList.length > 1) {
                appender = vtkAppendPolyData.newInstance();
                resourcesList.forEach((resources) => appender.addInputData(resources.polyData));
                appender.update();
                outputPolyData = appender.getOutputData(0);
            }

            const stlOutput = vtkSTLWriter.writeSTL(outputPolyData);
            const stlBuffer = stlOutput instanceof DataView ? stlOutput.buffer : stlOutput;
            const blob = new Blob([stlBuffer], { type: 'model/stl' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `xcore-manual-segmentation-${studyKey || 'study'}-${Date.now()}.stl`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            resourcesList.forEach((resources) => {
                try { resources.smoother?.delete?.(); } catch (_) { }
                try { resources.marching?.delete?.(); } catch (_) { }
                try { resources.maskImage?.delete?.(); } catch (_) { }
            });
            try { appender?.delete?.(); } catch (_) { }
        } catch (exportError) {
            console.warn('[VolumeViewer3D] Manual segmentation STL export failed:', exportError);
            setManualSegmentationError(exportError.message || 'Failed to export manual segmentation STL.');
        } finally {
            setManualSegmentationExporting(false);
        }
    }, [buildWorldBrushMeshResources, manualBrushAnnotations, manualSegmentationExporting, selectedWorldAnnotation, studyKey]);

    const exportManualSegmentationVTI = useCallback(async () => {
        const brushAnnotations = isWorldBrushAnnotation(selectedWorldAnnotation)
            ? [selectedWorldAnnotation]
            : manualBrushAnnotations;
        if (!brushAnnotations.length || manualMaskExporting) return;

        setManualMaskExporting(true);
        setManualSegmentationError(null);

        let labelImage = null;
        let writer = null;
        try {
            const { default: vtkXMLImageDataWriter } = await import('@kitware/vtk.js/IO/XML/XMLImageDataWriter');
            const payload = buildManualBrushLabelImage(brushAnnotations);
            if (!payload?.labelImage) {
                throw new Error('No manual 3D brush labels are available to export.');
            }

            labelImage = payload.labelImage;
            writer = vtkXMLImageDataWriter.newInstance();
            const xml = writer.write(labelImage);
            const blob = new Blob([xml], { type: 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `xcore-manual-segmentation-${studyKey || 'study'}-${Date.now()}.vti`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
        } catch (exportError) {
            console.warn('[VolumeViewer3D] Manual segmentation VTI export failed:', exportError);
            setManualSegmentationError(exportError.message || 'Failed to export manual segmentation VTI.');
        } finally {
            try { writer?.delete?.(); } catch (_) { }
            try { labelImage?.delete?.(); } catch (_) { }
            setManualMaskExporting(false);
        }
    }, [buildManualBrushLabelImage, manualBrushAnnotations, manualMaskExporting, selectedWorldAnnotation, studyKey]);

    const exportSTL = useCallback(async () => {
        const ctx = vtkContextRef.current;
        if (!ctx?.labelActors?.length || stlExporting) return;

        setStlExporting(true);
        setStlError(null);

        try {
            const [{ default: vtkSTLWriter }, { default: vtkAppendPolyData }] = await Promise.all([
                import('@kitware/vtk.js/IO/Geometry/STLWriter'),
                import('@kitware/vtk.js/Filters/General/AppendPolyData'),
            ]);

            const polyDataList = ctx.labelActors
                .map((actor) => {
                    const resources = overlayResourceMap.get(actor);
                    return resources?.smoother?.getOutputData?.()
                        || resources?.marching?.getOutputData?.()
                        || actor.getMapper?.()?.getInputData?.();
                })
                .filter(Boolean);

            if (!polyDataList.length) {
                throw new Error('No tooth mesh data available to export.');
            }

            let outputPolyData = polyDataList[0];
            let appender = null;
            if (polyDataList.length > 1) {
                appender = vtkAppendPolyData.newInstance();
                polyDataList.forEach((polyData) => appender.addInputData(polyData));
                appender.update();
                outputPolyData = appender.getOutputData(0);
            }

            const stlOutput = vtkSTLWriter.writeSTL(outputPolyData);
            const stlBuffer = stlOutput instanceof DataView ? stlOutput.buffer : stlOutput;
            const blob = new Blob([stlBuffer], { type: 'model/stl' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `xcore-teeth-${studyKey || 'study'}-${Date.now()}.stl`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            try { appender?.delete?.(); } catch (_) { }
        } catch (exportError) {
            console.warn('[VolumeViewer3D] STL export failed:', exportError);
            setStlError(exportError.message || 'Failed to export STL');
        } finally {
            setStlExporting(false);
        }
    }, [stlExporting, studyKey]);

    // ═══════════════════════════════════════════════════════════════════
    // Reset Camera
    // ═══════════════════════════════════════════════════════════════════
    const resetCamera = useCallback(() => {
        const ctx = vtkContextRef.current;
        if (!ctx) return;
        positionCameraForView(ctx, 'front', 1.25);
        ctx.activeCameraView = 'front';
        setActiveCameraView('front');
        syncVolumeRenderState(ctx);
        persistCurrent3DViewState(ctx);
        setMeasurementRevision((value) => value + 1);
        setProjectionTick((value) => value + 1);

        if (slabEnabledRef.current && (presetRef.current === 'mip' || presetRef.current === 'xray')) {
            const t = setTimeout(() => updateSlabClipping(slabThicknessRef.current), 80);
            presetTransitionTimersRef.current.push(t);
        }
    }, [persistCurrent3DViewState, syncVolumeRenderState, updateSlabClipping]);

    // Slab handlers
    const handleSlabChange = useCallback((e) => {
        setSlabThickness(Number(e.target.value));
    }, []);

    const toggleSlab = useCallback(() => {
        setSlabEnabled(prev => !prev);
    }, []);

    const toggleInvert = useCallback(() => {
        setInverted(prev => !prev);
    }, []);

    const projectWorldToViewport = useCallback((worldPoint) => {
        const ctx = vtkContextRef.current;
        const container = containerRef.current;
        if (!ctx?.renderer || !ctx?.renderWindow || !container || !worldPoint) return null;
        const containerRect = container.getBoundingClientRect();
        const glCanvas = ctx.openGLRenderWindow?.getCanvas?.() || getPrimaryViewportCanvas(container, ctx);
        const canvasRect = glCanvas?.getBoundingClientRect?.();
        const useCanvasRect = canvasRect && canvasRect.width > 0 && canvasRect.height > 0;
        const projected = projectWorldToOverlay(
            worldPoint,
            ctx.renderer,
            ctx.renderWindow,
            useCanvasRect ? canvasRect : containerRect,
        );
        if (!projected) return null;
        if (!useCanvasRect) return projected;
        return {
            ...projected,
            x: projected.x + (canvasRect.left - containerRect.left),
            y: projected.y + (canvasRect.top - containerRect.top),
        };
    }, []);


    const getStableCameraProjectionKey = useCallback(() => {
        const ctx = vtkContextRef.current;
        const camera = ctx?.renderer?.getActiveCamera?.();
        const container = containerRef.current;
        if (!camera || !container) return '';
        const position = camera.getPosition?.() || [];
        const focalPoint = camera.getFocalPoint?.() || [];
        const viewUp = camera.getViewUp?.() || [];
        const parallelScale = camera.getParallelScale?.() || 0;
        const viewAngle = camera.getViewAngle?.() || 0;
        const distance = camera.getDistance?.() || 0;
        const clippingRange = camera.getClippingRange?.() || [];
        const isParallel = camera.getParallelProjection?.() ? 1 : 0;
        const mTime = camera.getMTime?.() || 0;
        const rect = container.getBoundingClientRect();
        const pack = (values) => values.map((value) => Number(value || 0).toFixed(2)).join(',');
        return `${pack(position)}_${pack(focalPoint)}_${pack(viewUp)}_${Number(parallelScale).toFixed(3)}_${Number(viewAngle).toFixed(2)}_${Number(distance).toFixed(2)}_${pack(clippingRange)}_${isParallel}_${mTime}_${Math.round(rect.width)}x${Math.round(rect.height)}`;
    }, []);

    const getCameraProjectionKey = useCallback(() => {
        return `${getStableCameraProjectionKey()}_r${cameraRevisionRef.current}`;
    }, [getStableCameraProjectionKey]);

    const projectWorldToViewportCached = useCallback((worldPoint) => {
        if (!isWorldPoint3D(worldPoint)) return null;
        const cameraKey = getCameraProjectionKey();
        const pointKey = worldPoint.map((value) => Number(value || 0).toFixed(3)).join(',');
        const cacheEntry = projectionCacheRef.current;
        if (cacheEntry.key !== cameraKey) {
            cacheEntry.key = cameraKey;
            cacheEntry.cache.clear();
        }
        if (cacheEntry.cache.has(pointKey)) {
            return cacheEntry.cache.get(pointKey);
        }
        const result = projectWorldToViewport(worldPoint);
        if (result) {
            cacheEntry.cache.set(pointKey, result);
        }
        return result;
    }, [getCameraProjectionKey, projectWorldToViewport]);

    const prewarmWorldOverlayProjectionCache = useCallback((annotationsToWarm = []) => {
        annotationsToWarm.forEach((annotation) => {
            if (annotation?.type === 'text') {
                projectWorldToViewportCached(annotation.coordinates?.world_point);
                return;
            }
            if (annotation?.type === 'arrow' || annotation?.type === 'circle') {
                projectWorldToViewportCached(annotation.coordinates?.world_start);
                projectWorldToViewportCached(annotation.coordinates?.world_end);
            }
        });
    }, [projectWorldToViewportCached]);

    const getBrushScreenRadiusPx = useCallback((worldPoint) => {
        if (!isWorldPoint3D(worldPoint)) return 0;
        const centerScreen = projectWorldToViewportCached(worldPoint);
        const offsetScreen = projectWorldToViewportCached([
            worldPoint[0] + brushRadiusMm,
            worldPoint[1],
            worldPoint[2],
        ]);
        if (!centerScreen || !offsetScreen) return 0;
        const radius = Math.hypot(offsetScreen.x - centerScreen.x, offsetScreen.y - centerScreen.y);
        return Number.isFinite(radius) && radius > 0 ? radius : 0;
    }, [brushRadiusMm, projectWorldToViewportCached]);

    const projectWorldPathToViewport = useCallback((points = []) => (
        points
            .map((point) => projectWorldToViewportCached(point))
            .filter(Boolean)
    ), [projectWorldToViewportCached]);

    const updateBrushAnnotationCanvas = useCallback((previewPoint = null) => {
        const points = [...brushDraftCentersRef.current];
        if (isWorldPoint3D(previewPoint)) {
            const lastPoint = points[points.length - 1];
            if (!lastPoint || !arraysNearlyEqual(lastPoint, previewPoint, 1e-3)) {
                points.push(previewPoint);
            }
        }
        annotationCanvasRef.current?.update({
            brushPath: projectWorldPathToViewport(points),
            brushRadius: getBrushScreenRadiusPx(previewPoint || points[points.length - 1]),
            brushActive: brushTraceActiveRef.current,
        });
    }, [getBrushScreenRadiusPx, projectWorldPathToViewport]);

    const updateSurfaceAnnotationCanvas = useCallback((previewPoint = null) => {
        const points = [...surfaceTraceDraftRef.current];
        if (isWorldPoint3D(previewPoint)) {
            const lastPoint = points[points.length - 1];
            if (!lastPoint || !arraysNearlyEqual(lastPoint, previewPoint, 1e-3)) {
                points.push(previewPoint);
            }
        }
        const screenPath = projectWorldPathToViewport(points);
        const firstTracePoint = screenPath[0];
        const lastTracePoint = screenPath[screenPath.length - 1];
        const traceSnapToClose = Boolean(firstTracePoint && lastTracePoint
            && screenPath.length >= 6
            && Math.hypot(lastTracePoint.x - firstTracePoint.x, lastTracePoint.y - firstTracePoint.y) < 20);
        annotationCanvasRef.current?.update({
            tracePath: screenPath,
            traceSnapToClose,
        });
    }, [projectWorldPathToViewport]);

    const projectWorldOverlayAnnotation = useCallback((annotation) => {
        if (!annotation) return null;

        if (annotation.type === 'text') {
            const point = projectWorldToViewportCached(annotation.coordinates?.world_point);
            if (!point) return null;
            return {
                id: annotation.id,
                type: 'text',
                screenPoint: point,
                label: annotation.label || '',
                color: annotation.color || ANNOTATION_COLORS.text,
                opacity: annotation.displayOpacity ?? annotation.opacity ?? 1,
                metadata: annotation.metadata || {},
            };
        }

        if (annotation.type === 'arrow' || annotation.type === 'circle') {
            const startWorld = annotation.coordinates?.world_start;
            const endWorld = annotation.coordinates?.world_end;
            const anchorScreen = projectWorldToViewportCached(startWorld);
            if (!anchorScreen) return null;

            let startScreen = anchorScreen;
            let endScreen = projectWorldToViewportCached(endWorld);

            if (annotation.type === 'arrow') {
                if (!endScreen || Math.hypot(endScreen.x - anchorScreen.x, endScreen.y - anchorScreen.y) < 14) {
                    if (endScreen) {
                        const adx = endScreen.x - anchorScreen.x;
                        const ady = endScreen.y - anchorScreen.y;
                        const alen = Math.hypot(adx, ady) || 1;
                        endScreen = {
                            x: anchorScreen.x + ((adx / alen) * 28),
                            y: anchorScreen.y + ((ady / alen) * 28),
                        };
                    } else {
                        endScreen = { x: anchorScreen.x + 28, y: anchorScreen.y - 28 };
                    }
                }
            }

            if (annotation.type === 'circle') {
                startScreen = anchorScreen;
                const worldRadius = Number(annotation.metadata?.world_radius_mm || 0);
                if (worldRadius > 0 && isWorldPoint3D(startWorld)) {
                    const ctx = vtkContextRef.current;
                    const camera = ctx?.renderer?.getActiveCamera?.();
                    if (camera) {
                        const vpn = camera.getViewPlaneNormal?.() || [0, 0, 1];
                        const vup = camera.getViewUp?.() || [0, 1, 0];
                        const rx = (vup[1] * vpn[2]) - (vup[2] * vpn[1]);
                        const ry = (vup[2] * vpn[0]) - (vup[0] * vpn[2]);
                        const rz = (vup[0] * vpn[1]) - (vup[1] * vpn[0]);
                        const rLen = Math.hypot(rx, ry, rz) || 1;
                        const offsetPoint = [
                            startWorld[0] + ((rx / rLen) * worldRadius),
                            startWorld[1] + ((ry / rLen) * worldRadius),
                            startWorld[2] + ((rz / rLen) * worldRadius),
                        ];
                        const offsetScreen = projectWorldToViewportCached(offsetPoint);
                        if (offsetScreen) {
                            const computedRadius = Math.hypot(offsetScreen.x - anchorScreen.x, offsetScreen.y - anchorScreen.y);
                            if (Number.isFinite(computedRadius) && computedRadius > 0) {
                                const finalRadius = Math.max(8, computedRadius);
                                endScreen = {
                                    x: anchorScreen.x + finalRadius,
                                    y: anchorScreen.y,
                                };
                            }
                        }
                    }
                }
                if (!endScreen) {
                    endScreen = { x: anchorScreen.x + 16, y: anchorScreen.y };
                }
            }

            if (!startScreen || !endScreen) return null;
            return {
                id: annotation.id,
                type: annotation.type,
                startScreen,
                endScreen,
                color: annotation.color || ANNOTATION_COLORS[annotation.type] || '#ffffff',
                opacity: annotation.displayOpacity ?? annotation.opacity ?? 1,
                metadata: annotation.metadata || {},
            };
        }

        if (annotation.type === 'region' && Array.isArray(annotation.coordinates?.world_path)) {
            const screenPath = projectWorldPathToViewport(annotation.coordinates.world_path);
            if (!screenPath || screenPath.length < 3) return null;
            return {
                id: annotation.id,
                type: 'region',
                screenPath,
                color: annotation.color || '#E24B4A',
                opacity: annotation.displayOpacity ?? annotation.opacity ?? 0.9,
                metadata: annotation.metadata || {},
            };
        }

        return null;
    }, [projectWorldPathToViewport, projectWorldToViewportCached]);

    const getPointerDisplayCoords = useCallback((event) => {
        const ctx = vtkContextRef.current;
        const container = containerRef.current;
        if (!ctx?.renderWindow || !container || !event) return { x: 0, y: 0 };
        const rect = container.getBoundingClientRect();
        return pointerToVtkDisplayCoords(event, rect, ctx.renderWindow);
    }, []);

    const pickSurfaceWorldPointFromPointer = useCallback((event) => {
        const ctx = vtkContextRef.current;
        const container = containerRef.current;
        if (!ctx || !container || !ctx.surfacePickActor || !ctx.sharedPicker) return null;
        lastSurfacePickAnchorRef.current = null;

        const { x, y } = getPointerDisplayCoords(event);

        try {
            const picker = ctx.sharedPicker;
            picker.setTolerance?.(0.035);
            picker.setPickFromList(true);
            picker.initializePickList?.();
            picker.addPickList(ctx.surfacePickActor);
            const picked = picker.pick([x, y, 0], ctx.renderer);
            const pickedPosition = picked ? picker.getPickPosition?.() : null;
            const pickedCellId = picker.getCellId?.();
            if (pickedCellId >= 0 && pickedPosition && pickedPosition.every((value) => Number.isFinite(value))) {
                const point = [...pickedPosition];
                lastSurfacePickAnchorRef.current = {
                    point,
                    cellId: pickedCellId,
                };
                return point;
            }
        } catch (_) {
            return null;
        }
        return null;
    }, [getPointerDisplayCoords]);

    const pickWorldAnnotationIdFromPointer = useCallback((event) => {
        const ctx = vtkContextRef.current;
        const container = containerRef.current;
        const actors = ctx?.surfaceAnnotationActors || [];
        if (!ctx || !container || actors.length === 0 || !ctx.sharedPicker) return null;

        const { x, y } = getPointerDisplayCoords(event);

        try {
            const picker = ctx.sharedPicker;
            picker.setTolerance?.(0.02);
            picker.setPickFromList(true);
            picker.initializePickList?.();
            actors.forEach((actor) => picker.addPickList(actor));
            const picked = picker.pick([x, y, 0], ctx.renderer);
            const pickedCellId = picker.getCellId?.();
            const pickedActors = typeof picker.getActors === 'function' ? picker.getActors() : [];
            let annotationId = null;
            if (picked && pickedCellId >= 0) {
                const pickedActor = Array.isArray(pickedActors) && pickedActors.length > 0
                    ? pickedActors[0]
                    : null;
                annotationId = overlayAnnotationMap.get(pickedActor) || null;
            }
            return annotationId || null;
        } catch (_) {
            return null;
        }
    }, [getPointerDisplayCoords]);

    const pickWorldPointFromPointer = useCallback((event) => {
        const ctx = vtkContextRef.current;
        const container = containerRef.current;
        if (!ctx?.renderer || !container) return null;

        const rect = container.getBoundingClientRect();
        const rectWidth = Math.max(Number(rect.width) || 1, 1);
        const rectHeight = Math.max(Number(rect.height) || 1, 1);
        const domX = (Number(event.clientX) || 0) - rect.left;
        const domY = (Number(event.clientY) || 0) - rect.top;
        const normX = domX / rectWidth;
        const normY = 1.0 - (domY / rectHeight);
        const aspect = rectWidth / rectHeight;

        let nearWorld = null;
        let farWorld = null;

        if (typeof ctx.renderer.normalizedDisplayToWorld === 'function') {
            nearWorld = ctx.renderer.normalizedDisplayToWorld(normX, normY, 0.0, aspect);
            farWorld = ctx.renderer.normalizedDisplayToWorld(normX, normY, 1.0, aspect);
        } else {
            const view = ctx.renderWindow?.getViews?.()?.[0] || ctx.interactor?.getView?.();
            const { x, y } = getPointerDisplayCoords(event);
            nearWorld = view?.displayToWorld?.(x, y, 0.0, ctx.renderer);
            farWorld = view?.displayToWorld?.(x, y, 1.0, ctx.renderer);
        }

        // 1. Primary: Fast Ray-march into the 3D volume to find physical anatomical voxel surface
        if (nearWorld && farWorld && ctx.imageData) {
            const dx = farWorld[0] - nearWorld[0];
            const dy = farWorld[1] - nearWorld[1];
            const dz = farWorld[2] - nearWorld[2];
            const len = Math.hypot(dx, dy, dz);
            if (len > 1e-6) {
                const rayDir = [dx / len, dy / len, dz / len];
                const dataRange = ctx.dataRange || ctx.imageData.getPointData?.()?.getScalars?.()?.getRange?.() || [0, 1];
                const span = Math.max(dataRange[1] - dataRange[0], 1e-4);
                const rayThreshold = Number.isFinite(boneThresholdVtkRef.current)
                    ? Math.max(dataRange[0] + span * 0.12, boneThresholdVtkRef.current * 0.92)
                    : Math.max(dataRange[0] + span * 0.18, 0.18);
                const rayHit = pickVolumeRaySurface(nearWorld, rayDir, ctx.imageData, rayThreshold, true);
                if (rayHit) {
                    return rayHit;
                }
            }
        }

        // 2. Secondary: Cell picker if surface mesh exists
        if (ctx.surfacePickActor && ctx.sharedPicker) {
            try {
                const { x, y } = getPointerDisplayCoords(event);
                const picker = ctx.sharedPicker;
                picker.setTolerance?.(0.035);
                picker.initializePickList?.();
                picker.setPickFromList(true);
                picker.addPickList(ctx.surfacePickActor);
                const picked = picker.pick([x, y, 0], ctx.renderer);
                const pickedPosition = picked ? picker.getPickPosition?.() : null;
                const pickedCellId = picker.getCellId?.();
                if (pickedCellId >= 0 && pickedPosition && pickedPosition.every((value) => Number.isFinite(value))) {
                    return [...pickedPosition];
                }
            } catch (_) { }
        }

        // 3. Fallback: Exact camera focal depth plane (projects with 0 screen error to cursor)
        try {
            const camera = ctx.renderer.getActiveCamera?.();
            const focalPoint = camera?.getFocalPoint?.();
            if (focalPoint) {
                let focalZ = 0.5;
                if (typeof ctx.renderer.worldToNormalizedDisplay === 'function') {
                    const focalNorm = ctx.renderer.worldToNormalizedDisplay(focalPoint[0], focalPoint[1], focalPoint[2], aspect);
                    if (focalNorm && Number.isFinite(focalNorm[2])) {
                        focalZ = focalNorm[2];
                    }
                }
                if (typeof ctx.renderer.normalizedDisplayToWorld === 'function') {
                    const world = ctx.renderer.normalizedDisplayToWorld(normX, normY, focalZ, aspect);
                    if (world && world.every((val) => Number.isFinite(val))) {
                        return [world[0], world[1], world[2]];
                    }
                }
            }
            return focalPoint ? [...focalPoint] : null;
        } catch (_) {
            return null;
        }
    }, [getPointerDisplayCoords]);

    const pickPlanningSurfaceFromPointer = useCallback((event) => {
        const ctx = vtkContextRef.current;
        const container = containerRef.current;
        if (!ctx?.renderer || !ctx?.mapper || !container || !event) return null;

        const view = ctx.openGLRenderWindow || ctx.renderWindow?.getViews?.()?.[0] || ctx.interactor?.getView?.();
        if (!view) return null;

        const glCanvas = view.getCanvas?.() || getPrimaryViewportCanvas(container, ctx);
        const canvasRect = glCanvas?.getBoundingClientRect?.() || null;
        if (!canvasRect || canvasRect.width <= 0 || canvasRect.height <= 0) return null;

        const threshold = boneThresholdVtkRef.current;
        if (!Number.isFinite(threshold)) return null;

        return pickPlanningVolumeSurface({
            clientX: event.clientX,
            clientY: event.clientY,
            view,
            renderer: ctx.renderer,
            mapper: ctx.mapper,
            actor: ctx.actor,
            imageData: ctx.imageData,
            threshold,
            canvasRect,
        });
    }, []);

    const pickAnnotationWorldPointFromPointer = useCallback((event) => (
        pickWorldPointFromPointer(event) || pickSurfaceWorldPointFromPointer(event)
    ), [pickSurfaceWorldPointFromPointer, pickWorldPointFromPointer]);

    const buildAnnotationSurfaceAnchor = useCallback((point, options = {}) => {
        if (!isWorldPoint3D(point)) return null;
        const lastPick = lastSurfacePickAnchorRef.current;
        const matchesLastPick = lastPick?.point && arraysNearlyEqual(lastPick.point, point, 1e-3);
        const anchor = buildSurfaceAnchor({
            point,
            normal: options.normal,
            cellId: options.cellId ?? (matchesLastPick ? lastPick.cellId : undefined),
            barycentric: options.barycentric,
            meshRevision: cacheKey || seriesUid,
            screenOffsetPx: options.screenOffsetPx || [0, 0],
            confidence: options.confidence ?? 0.75,
        });
        return Object.keys(anchor).length > 0 ? anchor : null;
    }, [cacheKey, seriesUid]);

    const buildWorldOverlayAnnotation = useCallback((payload = {}) => {
        const type = payload.type;
        if (!['arrow', 'circle', 'text'].includes(type)) return null;

        const baseMetadata = {
            ...(payload.metadata || {}),
            source_width: viewerSize.width,
            source_height: viewerSize.height,
            camera_state: captureCurrentCameraState(),
            anchor_mode: 'world_projection',
        };

        if (type !== 'text') {
            baseMetadata.finding_type = baseMetadata.finding_type || 'other';
            baseMetadata.severity = baseMetadata.severity || 'S1';
        }

        if (type === 'text') {
            if (!isWorldPoint3D(payload.worldPoint)) return null;
            const surfaceAnchor = buildAnnotationSurfaceAnchor(payload.worldPoint, {
                confidence: 0.74,
            });
            return {
                id: payload.id || `annotation-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                type,
                coordinates: {
                    world_point: payload.worldPoint.map((value) => Number(Number(value).toFixed(3))),
                    ...(surfaceAnchor ? {
                        surface_anchor: surfaceAnchor,
                        surface_point: surfaceAnchor.surface_point,
                    } : {}),
                },
                label: payload.label || '',
                color: payload.color || activeAnnotationColor || ANNOTATION_COLORS.text,
                viewer_type: '3d',
                series_uid: seriesUid,
                metadata: {
                    ...baseMetadata,
                    ...(surfaceAnchor?.placement_confidence ? {
                        placement_confidence: surfaceAnchor.placement_confidence,
                    } : {}),
                },
            };
        }

        if (!isWorldPoint3D(payload.startWorld) || !isWorldPoint3D(payload.endWorld)) return null;
        const screenStart = payload.startScreen || null;
        const screenEnd = payload.endScreen || null;
        const surfaceAnchor = buildAnnotationSurfaceAnchor(payload.startWorld, {
            screenOffsetPx: screenStart && screenEnd
                ? [screenEnd.x - screenStart.x, screenEnd.y - screenStart.y]
                : [0, 0],
            confidence: 0.76,
        });
        const baseDimension = Math.max(1, Math.min(viewerSize.width || 0, viewerSize.height || 0) || Math.max(viewerSize.width || 0, viewerSize.height || 0));
        if (type === 'arrow' && screenStart && screenEnd) {
            baseMetadata.anchor_mode = 'world_callout';
            baseMetadata.screen_tail_offset_norm = {
                x: Number(((screenEnd.x - screenStart.x) / Math.max(viewerSize.width || 1, 1)).toFixed(6)),
                y: Number(((screenEnd.y - screenStart.y) / Math.max(viewerSize.height || 1, 1)).toFixed(6)),
            };
            baseMetadata.screen_offset_px = {
                x: screenEnd.x - screenStart.x,
                y: screenEnd.y - screenStart.y,
            };
        }
        if (type === 'circle' && screenStart && screenEnd) {
            baseMetadata.anchor_mode = 'world_callout';
            const radiusPx = Math.hypot(screenEnd.x - screenStart.x, screenEnd.y - screenStart.y);
            baseMetadata.screen_radius_px = radiusPx;
            baseMetadata.screen_radius_norm = Number((radiusPx / baseDimension).toFixed(6));

            let computedWorldRadius = 0;
            const ctx = vtkContextRef.current;
            const camera = ctx?.renderer?.getActiveCamera?.();
            if (camera && isWorldPoint3D(payload.startWorld)) {
                const vpn = camera.getViewPlaneNormal?.() || [0, 0, 1];
                const vup = camera.getViewUp?.() || [0, 1, 0];
                const rx = (vup[1] * vpn[2]) - (vup[2] * vpn[1]);
                const ry = (vup[2] * vpn[0]) - (vup[0] * vpn[2]);
                const rz = (vup[0] * vpn[1]) - (vup[1] * vpn[0]);
                const rLen = Math.hypot(rx, ry, rz) || 1;
                const offset1mm = [
                    payload.startWorld[0] + ((rx / rLen) * 1.0),
                    payload.startWorld[1] + ((ry / rLen) * 1.0),
                    payload.startWorld[2] + ((rz / rLen) * 1.0),
                ];
                const screenOffset1mm = projectWorldToViewportCached(offset1mm);
                if (screenOffset1mm) {
                    const pxPerMm = Math.hypot(screenOffset1mm.x - screenStart.x, screenOffset1mm.y - screenStart.y);
                    if (pxPerMm > 0.05) {
                        computedWorldRadius = radiusPx / pxPerMm;
                    }
                }
            }
            if (!computedWorldRadius || computedWorldRadius <= 0) {
                computedWorldRadius = distanceMm(payload.startWorld, payload.endWorld) || 5.0;
            }
            baseMetadata.world_radius_mm = Number(computedWorldRadius.toFixed(3));
        }
        return {
            id: payload.id || `annotation-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            type,
            coordinates: {
                world_start: payload.startWorld.map((value) => Number(Number(value).toFixed(3))),
                world_end: payload.endWorld.map((value) => Number(Number(value).toFixed(3))),
                ...(surfaceAnchor ? {
                    surface_anchor: surfaceAnchor,
                    surface_point: surfaceAnchor.surface_point,
                } : {}),
            },
            color: payload.color || activeAnnotationColor || ANNOTATION_COLORS[type] || '#ffffff',
            viewer_type: '3d',
            series_uid: seriesUid,
            metadata: {
                ...baseMetadata,
                ...(surfaceAnchor?.placement_confidence ? {
                    placement_confidence: surfaceAnchor.placement_confidence,
                } : {}),
            },
        };
    }, [activeAnnotationColor, buildAnnotationSurfaceAnchor, captureCurrentCameraState, seriesUid, viewerSize.height, viewerSize.width]);

    useEffect(() => {
        if (loading || error || !viewerSize.width || !viewerSize.height) return;

        setAnnotations((current) => {
            let didChange = false;
            const baseDimension = Math.max(1, Math.min(viewerSize.width, viewerSize.height) || Math.max(viewerSize.width, viewerSize.height));
            const nextAnnotations = current.map((annotation) => {
                if (!['arrow', 'circle'].includes(annotation?.type)) return annotation;
                if (annotation?.metadata?.anchor_mode === 'world_callout') return annotation;
                if (!isWorldPoint3D(annotation.coordinates?.world_start) || !isWorldPoint3D(annotation.coordinates?.world_end)) return annotation;

                const anchorScreen = projectWorldToViewportCached(annotation.coordinates.world_start);
                const endScreen = projectWorldToViewportCached(annotation.coordinates.world_end);
                if (!anchorScreen || !endScreen) return annotation;

                const nextMetadata = { ...(annotation.metadata || {}), anchor_mode: 'world_callout' };
                if (annotation.type === 'arrow') {
                    nextMetadata.screen_tail_offset_norm = {
                        x: Number(((endScreen.x - anchorScreen.x) / Math.max(viewerSize.width, 1)).toFixed(6)),
                        y: Number(((endScreen.y - anchorScreen.y) / Math.max(viewerSize.height, 1)).toFixed(6)),
                    };
                } else {
                    nextMetadata.screen_radius_norm = Number((
                        Math.hypot(endScreen.x - anchorScreen.x, endScreen.y - anchorScreen.y) / baseDimension
                    ).toFixed(6));
                    nextMetadata.world_radius_mm = Number(distanceMm(annotation.coordinates.world_start, annotation.coordinates.world_end).toFixed(3));
                }

                didChange = true;
                return {
                    ...annotation,
                    metadata: nextMetadata,
                };
            });

            return didChange ? nextAnnotations : current;
        });
    }, [error, loading, projectWorldToViewportCached, viewerSize.height, viewerSize.width]);

    const createMeasurementActors = useCallback((pointA, pointB) => {
        const sphereRadius = Math.max(0.45, getAverageSpacing(vtkContextRef.current?.imageData) * 1.35);

        const lineSource = vtkLineSource.newInstance({ point1: pointA, point2: pointB, resolution: 1 });
        const tube = vtkTubeFilter.newInstance({
            radius: Math.max(0.18, sphereRadius * 0.42),
            numberOfSides: 18,
            capping: true,
        });
        tube.setInputConnection(lineSource.getOutputPort());

        const lineMapper = vtkMapper.newInstance();
        lineMapper.setInputConnection(tube.getOutputPort());
        const lineActor = vtkActor.newInstance();
        lineActor.setMapper(lineMapper);
        setOverlayResources(lineActor, { source: lineSource, tube });
        lineActor.getProperty().setColor(...MEASUREMENT_COLOR);
        lineActor.getProperty().setOpacity(0.95);
        lineActor.getProperty().setAmbient(0.25);
        lineActor.getProperty().setDiffuse(0.75);
        lineActor.getProperty().setSpecular(0.35);
        lineActor.getProperty().setSpecularPower(18);

        const createEndpointActor = (center) => {
            const source = vtkSphereSource.newInstance({
                center,
                radius: sphereRadius,
                thetaResolution: 18,
                phiResolution: 18,
            });
            const mapper = vtkMapper.newInstance();
            mapper.setInputConnection(source.getOutputPort());
            const actor = vtkActor.newInstance();
            actor.setMapper(mapper);
            setOverlayResources(actor, { source });
            actor.getProperty().setColor(...MEASUREMENT_COLOR);
            actor.getProperty().setOpacity(0.98);
            actor.getProperty().setAmbient(0.28);
            actor.getProperty().setDiffuse(0.72);
            actor.getProperty().setSpecular(0.45);
            actor.getProperty().setSpecularPower(20);
            return actor;
        };

        return [
            lineActor,
            createEndpointActor(pointA),
            createEndpointActor(pointB),
        ];
    }, []);

    const createPolylineActors = useCallback((points) => {
        if (!points || points.length < 1) return [];
        const sphereRadius = Math.max(0.45, getAverageSpacing(vtkContextRef.current?.imageData) * 1.35);
        const actors = [];

        const createEndpointActor = (center) => {
            const source = vtkSphereSource.newInstance({
                center,
                radius: sphereRadius,
                thetaResolution: 18,
                phiResolution: 18,
            });
            const mapper = vtkMapper.newInstance();
            mapper.setInputConnection(source.getOutputPort());
            const actor = vtkActor.newInstance();
            actor.setMapper(mapper);
            setOverlayResources(actor, { source });
            actor.getProperty().setColor(...MEASUREMENT_COLOR);
            actor.getProperty().setOpacity(0.98);
            actor.getProperty().setAmbient(0.28);
            actor.getProperty().setDiffuse(0.72);
            actor.getProperty().setSpecular(0.45);
            actor.getProperty().setSpecularPower(20);
            return actor;
        };

        for (let i = 0; i < points.length; i++) {
            actors.push(createEndpointActor(points[i]));
            if (i < points.length - 1) {
                const lineSource = vtkLineSource.newInstance({ point1: points[i], point2: points[i + 1], resolution: 1 });
                const tube = vtkTubeFilter.newInstance({
                    radius: Math.max(0.18, sphereRadius * 0.42),
                    numberOfSides: 18,
                    capping: true,
                });
                tube.setInputConnection(lineSource.getOutputPort());
                const lineMapper = vtkMapper.newInstance();
                lineMapper.setInputConnection(tube.getOutputPort());
                const lineActor = vtkActor.newInstance();
                lineActor.setMapper(lineMapper);
                setOverlayResources(lineActor, { source: lineSource, tube });
                lineActor.getProperty().setColor(...MEASUREMENT_COLOR);
                lineActor.getProperty().setOpacity(0.95);
                lineActor.getProperty().setAmbient(0.25);
                lineActor.getProperty().setDiffuse(0.75);
                lineActor.getProperty().setSpecular(0.35);
                lineActor.getProperty().setSpecularPower(18);
                actors.push(lineActor);
            }
        }
        return actors;
    }, []);

    const createMeasurementActorsRef = useRef(createMeasurementActors);
    useEffect(() => {
        createMeasurementActorsRef.current = createMeasurementActors;
    }, [createMeasurementActors]);

    const createPolylineActorsRef = useRef(createPolylineActors);
    useEffect(() => {
        createPolylineActorsRef.current = createPolylineActors;
    }, [createPolylineActors]);

    const createSurfaceRegionActors = useCallback((annotation) => {
        const path = annotation?.coordinates?.world_path;
        if (!Array.isArray(path) || path.length < 3) return [];

        const pointValues = new Float32Array(path.length * 3);
        path.forEach((point, index) => {
            pointValues[index * 3] = point[0];
            pointValues[index * 3 + 1] = point[1];
            pointValues[index * 3 + 2] = point[2];
        });

        const lines = new Uint32Array(path.length + 2);
        lines[0] = path.length + 1;
        for (let index = 0; index < path.length; index += 1) {
            lines[index + 1] = index;
        }
        lines[lines.length - 1] = 0;

        const polyData = vtkPolyData.newInstance();
        polyData.getPoints().setData(pointValues, 3);
        polyData.getLines().setData(lines, 1);
        polyData.modified();

        const tube = vtkTubeFilter.newInstance({
            radius: Math.max(0.55, getAverageSpacing(vtkContextRef.current?.imageData) * 1.1),
            numberOfSides: 16,
            capping: true,
        });
        tube.setInputData(polyData);

        const mapper = vtkMapper.newInstance();
        mapper.setInputConnection(tube.getOutputPort());
        mapper.setResolveCoincidentTopology?.(true);
        mapper.setRelativeCoincidentTopologyPolygonOffsetParameters?.(-2.0, -2.0);

        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        setOverlayResources(actor, { polyData, tube });
        setOverlayAnnotationId(actor, annotation.id);

        const [r, g, b] = hexToRgbNormalized(annotation.color || '#E24B4A');
        const isSelected = annotation.id === selectedWorldAnnotationId;
        const property = actor.getProperty();
        property.setColor(r, g, b);
        property.setOpacity(annotation.displayOpacity ?? 1);
        property.setAmbient(1.0);
        property.setDiffuse(0.2);
        property.setLighting?.(false);
        property.setSpecular(isSelected ? 0.55 : 0.35);
        property.setSpecularPower(isSelected ? 28 : 20);

        const centroid = centroidOfWorldPath(path);
        if (!centroid) return [actor];

        const centroidSource = vtkSphereSource.newInstance({
            center: centroid,
            radius: Math.max(0.65, getAverageSpacing(vtkContextRef.current?.imageData) * 0.9),
            thetaResolution: 14,
            phiResolution: 14,
        });
        const centroidMapper = vtkMapper.newInstance();
        centroidMapper.setInputConnection(centroidSource.getOutputPort());
        centroidMapper.setResolveCoincidentTopology?.(true);
        centroidMapper.setRelativeCoincidentTopologyPolygonOffsetParameters?.(-2.0, -2.0);

        const centroidActor = vtkActor.newInstance();
        centroidActor.setMapper(centroidMapper);
        setOverlayResources(centroidActor, { source: centroidSource });
        setOverlayAnnotationId(centroidActor, annotation.id);
        centroidActor.getProperty().setColor(r, g, b);
        centroidActor.getProperty().setOpacity(isSelected ? 0.98 : 0.9);
        centroidActor.getProperty().setAmbient(1.0);
        centroidActor.getProperty().setDiffuse(0.2);
        centroidActor.getProperty().setLighting?.(false);
        centroidActor.getProperty().setSpecular(isSelected ? 0.35 : 0.2);

        return [actor, centroidActor];
    }, [selectedWorldAnnotationId]);

    const createWorldBrushActors = useCallback((annotation) => {
        const brush = annotation?.coordinates?.world_brush;
        const centers = (brush?.centers || []).filter(isWorldPoint3D);
        if (centers.length === 0) return [];

        const pointValues = new Float32Array(centers.length * 3);
        centers.forEach((point, index) => {
            pointValues[index * 3] = point[0];
            pointValues[index * 3 + 1] = point[1];
            pointValues[index * 3 + 2] = point[2];
        });

        const lines = new Uint32Array(centers.length + 1);
        lines[0] = centers.length;
        for (let index = 0; index < centers.length; index += 1) {
            lines[index + 1] = index;
        }

        const polyData = vtkPolyData.newInstance();
        polyData.getPoints().setData(pointValues, 3);
        polyData.getLines().setData(lines, 1);

        const radiusMm = Math.max(
            BRUSH_RADIUS_MIN_MM,
            Math.min(BRUSH_RADIUS_MAX_MM, Number(brush?.radius_mm) || BRUSH_RADIUS_DEFAULT_MM)
        );
        const tube = vtkTubeFilter.newInstance({
            radius: Math.max(radiusMm * 0.72, getAverageSpacing(vtkContextRef.current?.imageData) * 1.2),
            numberOfSides: 20,
            capping: true,
        });
        tube.setInputData(polyData);

        const mapper = vtkMapper.newInstance();
        mapper.setInputConnection(tube.getOutputPort());

        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        setOverlayResources(actor, {
            polyData,
            tube,
        });
        setOverlayAnnotationId(actor, annotation.id);

        const [r, g, b] = hexToRgbNormalized(annotation.color || '#f59e0b', [0.961, 0.62, 0.043]);
        const isSelected = annotation.id === selectedWorldAnnotationId;
        const property = actor.getProperty();
        property.setColor(r, g, b);
        property.setOpacity(annotation.displayOpacity ?? (isSelected ? 0.92 : 0.78));
        property.setAmbient(0.82);
        property.setDiffuse(0.25);
        property.setLighting?.(false);
        property.setSpecular(isSelected ? 0.45 : 0.22);
        property.setSpecularPower(isSelected ? 26 : 18);

        return [actor];
    }, [buildWorldBrushMeshResources, selectedWorldAnnotationId]);

    // ═══════════════════════════════════════════════════════════════════
    // Screenshot Export
    // ═══════════════════════════════════════════════════════════════════
    const captureViewportImage = useCallback(async () => {
        const ctx = vtkContextRef.current;
        if (!ctx?.renderWindow?.captureImages) return null;
        const projectedCurrentOverlays = worldOverlayAnnotations
            .map((annotation) => projectWorldOverlayAnnotation(annotation))
            .filter(Boolean);

        try {
            // Capture at scale: 1 (canvas is already Retina-scaled) to avoid 4x framebuffer spikes
            // and VTK placeholder resize glitches that can leave the viewport corrupted.
            const captures = ctx.renderWindow.captureImages('image/png', { scale: 1 });
            if (!Array.isArray(captures) || captures.length === 0) return null;

            const dataURL = await captures[0];
            if (typeof dataURL !== 'string' || !dataURL.startsWith('data:image')) {
                return null;
            }

            let compositedDataURL = dataURL;
            if ((screen3DAnnotations.length > 0 || projectedCurrentOverlays.length > 0) && typeof Image !== 'undefined') {
                try {
                    const image = new Image();
                    await new Promise((resolve, reject) => {
                        image.onload = resolve;
                        image.onerror = reject;
                        image.src = dataURL;
                    });
                    const canvas = document.createElement('canvas');
                    canvas.width = image.width;
                    canvas.height = image.height;
                    const drawCtx = canvas.getContext('2d');
                    if (drawCtx) {
                        drawCtx.drawImage(image, 0, 0);
                        if (screen3DAnnotations.length > 0) {
                            drawAnnotations(drawCtx, visible3DAnnotations, canvas.width, canvas.height, {
                                displayScale: Math.max(canvas.width / Math.max(viewerSize.width || canvas.width, 1), 1),
                            });
                        }
                        if (projectedCurrentOverlays.length > 0) {
                            drawProjected3DOverlayAnnotations(drawCtx, projectedCurrentOverlays, canvas.width, canvas.height);
                        }
                        compositedDataURL = canvas.toDataURL('image/png');
                    }
                } catch (annotationCompositeError) {
                    console.warn('[VolumeViewer3D] Failed to composite annotations into screenshot:', annotationCompositeError);
                }
            }

            return await addScreenshotWatermark(compositedDataURL, {
                patientName,
                studyDate: metadata?.StudyDate,
                preset,
                clinicName,
            });
        } catch (captureError) {
            console.warn('[VolumeViewer3D] Screenshot capture failed:', captureError);
            return null;
        } finally {
            try {
                ctx.resizeHandler?.();
                syncVolumeRenderState(ctx);
            } catch (_) { }
        }
    }, [clinicName, drawProjected3DOverlayAnnotations, metadata?.StudyDate, patientName, preset, projectWorldOverlayAnnotation, screen3DAnnotations.length, syncVolumeRenderState, viewerSize.width, visible3DAnnotations, worldOverlayAnnotations]);

    const captureScreenshot = useCallback(async () => {
        const dataURL = await captureViewportImage();
        if (!dataURL) return null;

        const link = document.createElement('a');
        link.download = 'xcore-' + preset + '-' + Date.now() + '.png';
        link.href = dataURL;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        return dataURL;
    }, [captureViewportImage, preset]);

    const captureAnnotatedScreenshot = useCallback(async () => {
        const dataURL = await captureViewportImage();
        if (!dataURL) return null;

        const link = document.createElement('a');
        link.download = `xcore-annotated-${preset}-${studyKey}-${Date.now()}.png`;
        link.href = dataURL;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        return dataURL;
    }, [captureViewportImage, preset, studyKey]);

    const createWorldAnnotationActors = useCallback((annotation) => {
        if (isWorldBrushAnnotation(annotation)) {
            return createWorldBrushActors(annotation);
        }
        if (isWorldPathAnnotation(annotation)) {
            return createSurfaceRegionActors(annotation);
        }
        return [];
    }, [createSurfaceRegionActors, createWorldBrushActors]);

    const ensureSurfacePickWorker = useCallback(() => {
        if (typeof Worker === 'undefined' || surfacePickWorkerFailedRef.current) return null;
        if (surfacePickWorkerRef.current) return surfacePickWorkerRef.current;
        try {
            const worker = new Worker(
                new URL('../workers/surfacePickActor.worker.js', import.meta.url),
                { type: 'module' },
            );
            worker.onmessage = (event) => {
                const payload = event.data || {};
                const pending = surfacePickWorkerPendingRef.current.get(payload.id);
                if (!pending) return;
                surfacePickWorkerPendingRef.current.delete(payload.id);
                if (!payload.ok) {
                    pending.reject(new Error(payload.error || 'Surface pick worker failed'));
                    return;
                }
                pending.resolve({
                    points: payload.points ? new Float32Array(payload.points) : new Float32Array(),
                    polys: payload.polys ? new Uint32Array(payload.polys) : new Uint32Array(),
                });
            };
            worker.onerror = (event) => {
                surfacePickWorkerFailedRef.current = true;
                surfacePickWorkerPendingRef.current.forEach(({ reject }) => {
                    reject(new Error(event?.message || 'Surface pick worker error'));
                });
                surfacePickWorkerPendingRef.current.clear();
                try {
                    worker.terminate();
                } catch (_) { }
                surfacePickWorkerRef.current = null;
            };
            surfacePickWorkerRef.current = worker;
            return worker;
        } catch (workerError) {
            surfacePickWorkerFailedRef.current = true;
            console.warn('[VolumeViewer3D] Surface pick worker unavailable:', workerError);
            return null;
        }
    }, []);

    const buildSurfacePickPolyDataInWorker = useCallback(async (imageData, contourValue) => {
        const worker = ensureSurfacePickWorker();
        if (!worker || !imageData) return null;

        const scalars = imageData.getPointData?.()?.getScalars?.();
        const values = scalars?.getData?.();
        if (!values) return null;

        const requestId = ++surfacePickWorkerRequestIdRef.current;
        const scalarCopy = values instanceof Float32Array ? new Float32Array(values) : Float32Array.from(values);

        const result = await new Promise((resolve, reject) => {
            surfacePickWorkerPendingRef.current.set(requestId, { resolve, reject });
            try {
                worker.postMessage({
                    id: requestId,
                    contourValue,
                    dims: imageData.getDimensions(),
                    spacing: imageData.getSpacing(),
                    origin: imageData.getOrigin(),
                    scalarBuffer: scalarCopy.buffer,
                }, [scalarCopy.buffer]);
            } catch (postError) {
                surfacePickWorkerPendingRef.current.delete(requestId);
                reject(postError);
            }
        });

        const polyData = vtkPolyData.newInstance();
        polyData.getPoints().setData(result.points, 3);
        polyData.getPolys().setData(result.polys);
        return polyData;
    }, [ensureSurfacePickWorker]);

    const buildSurfacePickPolyDataOnMainThread = useCallback(async (imageData, contourValue) => {
        const marching = vtkImageMarchingCubes.newInstance({
            contourValue,
            computeNormals: false,
            mergePoints: true,
        });
        marching.setInputData(imageData);
        await new Promise((resolve) => {
            const idleCallback = typeof window !== 'undefined' ? window.requestIdleCallback : null;
            if (idleCallback) {
                idleCallback(() => {
                    marching.update();
                    resolve();
                }, { timeout: 8000 });
            } else {
                setTimeout(() => {
                    marching.update();
                    resolve();
                }, 0);
            }
        });
        const polyData = vtkPolyData.newInstance();
        polyData.shallowCopy(marching.getOutputData());
        try { marching.delete?.(); } catch (_) { }
        return polyData;
    }, []);

    const ensureSurfacePickActor = useCallback(async () => {
        const ctx = vtkContextRef.current;
        if (!ctx?.imageData || ctx.surfacePickActor) return ctx?.surfacePickActor || null;
        if (ctx._surfacePickActorPromise) return ctx._surfacePickActorPromise;

        ctx._buildingPickActor = true;
        ctx._surfacePickActorPromise = (async () => {
            setSurfacePickLoading(true);
            try {
                await waitForNextFrame();
                await new Promise((resolve) => setTimeout(resolve, 0));
                const activeCtx = vtkContextRef.current;
                if (!activeCtx?.imageData || activeCtx.surfacePickActor || !activeCtx._buildingPickActor) {
                    return activeCtx?.surfacePickActor || null;
                }

                const range = activeCtx.imageData.getPointData()?.getScalars()?.getRange?.() || [0, 1];
                const span = Math.max(range[1] - range[0], 1e-4);
                const calibratedThreshold = Number.isFinite(boneThresholdVtkRef.current)
                    ? boneThresholdVtkRef.current
                    : (activeCtx.scalarStats?.suggested_bone_threshold_norm ?? (range[0] + 0.35 * span));
                const contourValue = Math.min(
                    range[1] - span * 0.05,
                    Math.max(range[0] + span * 0.08, calibratedThreshold)
                );
                let polyData = null;
                try {
                    polyData = await buildSurfacePickPolyDataInWorker(activeCtx.imageData, contourValue);
                } catch (workerError) {
                    console.warn('[VolumeViewer3D] Surface pick worker fallback:', workerError);
                }
                if (!polyData) {
                    polyData = await buildSurfacePickPolyDataOnMainThread(activeCtx.imageData, contourValue);
                }
                if (!polyData) return null;
                if (!mountedRef.current || activeCtx._vtkDisposed || vtkContextRef.current !== activeCtx) {
                    safeVtkDelete(polyData);
                    return null;
                }

                const mapper = vtkMapper.newInstance();
                mapper.setInputData(polyData);

                const actor = vtkActor.newInstance();
                actor.setMapper(mapper);
                setOverlayResources(actor, { polyData });
                actor.setPickable?.(true);
                actor.setVisibility?.(true);
                actor.getProperty().setOpacity(1.0);

                // Keep surfacePickActor strictly OFF-SCREEN (never add to activeCtx.renderer).
                // VTK.js ForwardPass runs zBufferPass on BOTH opaque and translucent renderer actors
                // whenever a volume is present, which would Z-cull the entire 3D bone volume behind
                // an invisible pick shell. vtkCellPicker with pickFromList=true intersects pickList
                // actors directly in CPU space without requiring renderer membership.
                activeCtx.surfacePickActor = actor;
                return actor;
            } catch (surfaceError) {
                console.warn('[VolumeViewer3D] Surface pick actor failed:', surfaceError);
                return null;
            } finally {
                const activeCtx = vtkContextRef.current;
                if (activeCtx) {
                    activeCtx._buildingPickActor = false;
                    activeCtx._surfacePickActorPromise = null;
                }
                if (mountedRef.current) {
                    setSurfacePickLoading(false);
                }
            }
        })();

        return ctx._surfacePickActorPromise;
    }, [buildSurfacePickPolyDataInWorker, buildSurfacePickPolyDataOnMainThread]);

    const clearMeasurements3D = useCallback(() => {
        const hasMeasurements = measurements3DRef.current.length > 0 || polylineMeasurementsRef.current.length > 0;
        if (hasMeasurements) {
            applyMeasurementChange(() => ({
                measurements3D: [],
                polylineMeasurements: [],
            }));
        }
        setMeasurePoints([]);
        measureHoverPointRef.current = null;
        lastSyncedMeasureHoverPointRef.current = null;
        setPolylineDraft([]);
    }, [applyMeasurementChange]);

    const undoMeasurement3D = useCallback(() => {
        const history = measurementHistoryRef.current;
        if (history.length === 0) return;
        const previous = history[history.length - 1];
        measurementHistoryRef.current = history.slice(0, -1);
        measurementRedoRef.current = [
            ...measurementRedoRef.current.slice(-(MAX_UNDO_STEPS - 1)),
            {
                measurements3D: measurements3DRef.current,
                polylineMeasurements: polylineMeasurementsRef.current,
            },
        ];
        measurements3DRef.current = previous.measurements3D || [];
        polylineMeasurementsRef.current = previous.polylineMeasurements || [];
        setMeasurements3D(measurements3DRef.current);
        setPolylineMeasurements(polylineMeasurementsRef.current);
        setMeasurePoints([]);
        measureHoverPointRef.current = null;
        lastSyncedMeasureHoverPointRef.current = null;
        setPolylineDraft([]);
        setMeasurementRevision((value) => value + 1);
        showUndoToast('Undid measurement');
    }, [showUndoToast]);

    const redoMeasurement3D = useCallback(() => {
        const redo = measurementRedoRef.current;
        if (redo.length === 0) return;
        const next = redo[redo.length - 1];
        measurementRedoRef.current = redo.slice(0, -1);
        measurementHistoryRef.current = [
            ...measurementHistoryRef.current.slice(-(MAX_UNDO_STEPS - 1)),
            {
                measurements3D: measurements3DRef.current,
                polylineMeasurements: polylineMeasurementsRef.current,
            },
        ];
        measurements3DRef.current = next.measurements3D || [];
        polylineMeasurementsRef.current = next.polylineMeasurements || [];
        setMeasurements3D(measurements3DRef.current);
        setPolylineMeasurements(polylineMeasurementsRef.current);
        setMeasurePoints([]);
        measureHoverPointRef.current = null;
        lastSyncedMeasureHoverPointRef.current = null;
        setPolylineDraft([]);
        setMeasurementRevision((value) => value + 1);
        showUndoToast('Redid measurement');
    }, [showUndoToast]);

    const handleUndo = useCallback(() => {
        const annotationHistory = annotationHistoryRef.current;
        if (annotationHistory.length > 0) {
            const previous = annotationHistory[annotationHistory.length - 1];
            annotationHistoryRef.current = annotationHistory.slice(0, -1);
            annotationRedoRef.current = [
                ...annotationRedoRef.current.slice(-(MAX_UNDO_STEPS - 1)),
                annotations,
            ];
            setAnnotations(previous);
            setSelectedWorldAnnotationId(null);
            setAnnotationHistoryRevision((value) => value + 1);
            showUndoToast('Undid annotation');
            return;
        }
        undoMeasurement3D();
    }, [annotations, showUndoToast, undoMeasurement3D]);

    const handleRedo = useCallback(() => {
        const annotationRedo = annotationRedoRef.current;
        if (annotationRedo.length > 0) {
            const next = annotationRedo[annotationRedo.length - 1];
            annotationRedoRef.current = annotationRedo.slice(0, -1);
            annotationHistoryRef.current = [
                ...annotationHistoryRef.current.slice(-(MAX_UNDO_STEPS - 1)),
                annotations,
            ];
            setAnnotations(next);
            setSelectedWorldAnnotationId(null);
            setAnnotationHistoryRevision((value) => value + 1);
            showUndoToast('Redid annotation');
            return;
        }

        const measurementRedo = measurementRedoRef.current;
        if (measurementRedo.length === 0) return;
        const next = measurementRedo[measurementRedo.length - 1];
        measurementRedoRef.current = measurementRedo.slice(0, -1);
        measurementHistoryRef.current = [
            ...measurementHistoryRef.current.slice(-(MAX_UNDO_STEPS - 1)),
            {
                measurements3D: measurements3DRef.current,
                polylineMeasurements: polylineMeasurementsRef.current,
            },
        ];
        measurements3DRef.current = next.measurements3D || [];
        polylineMeasurementsRef.current = next.polylineMeasurements || [];
        setMeasurements3D(measurements3DRef.current);
        setPolylineMeasurements(polylineMeasurementsRef.current);
        setMeasurementRevision((value) => value + 1);
        showUndoToast('Redid measurement');
    }, [annotations, showUndoToast]);

    const clearAllAnnotations = useCallback(() => {
        pushAnnotationChange([]);
        setSelectedWorldAnnotationId(null);
        setSnapshotOverlay(null);
        setWorldOverlayDraft(null);
        setTextDraft3D(null);
        surfaceTraceActiveRef.current = false;
        surfaceTraceDraftRef.current = [];
        surfacePointerRef.current = null;
        brushTraceActiveRef.current = false;
        brushDraftCentersRef.current = [];
        brushPointerRef.current = null;
        annotationCanvasRef.current?.clear();
        setManualSegmentationError(null);
    }, [pushAnnotationChange]);

    const computeBrushVolumeMm3 = useCallback((centers, radiusMm) => {
        const imageData = vtkContextRef.current?.imageData;
        if (!imageData || !Array.isArray(centers) || centers.length === 0) {
            return { denseCenters: [], voxelCount: 0, lesionVolumeMm3: 0 };
        }

        const safeRadius = Math.max(BRUSH_RADIUS_MIN_MM, Math.min(BRUSH_RADIUS_MAX_MM, Number(radiusMm) || BRUSH_RADIUS_DEFAULT_MM));
        const stepMm = Math.max(safeRadius * 0.45, getAverageSpacing(imageData) * 0.8);
        const denseCenters = densifyWorldPoints(
            centers.filter(isWorldPoint3D),
            stepMm
        ).map((point) => point.map((value) => Number(value.toFixed(3))));
        const cylinderLikeVolume = Math.PI * safeRadius * safeRadius * stepMm * denseCenters.length * 0.68;
        const lesionVolumeMm3 = Number(cylinderLikeVolume.toFixed(2));
        return {
            denseCenters,
            voxelCount: 0,
            lesionVolumeMm3,
        };
    }, []);

    const buildBrushAnnotation = useCallback(({
        baseAnnotation = null,
        centers = [],
        radiusMm = BRUSH_RADIUS_DEFAULT_MM,
        color = '#F59E0B',
        cameraState = null,
    }) => {
        const safeRadius = Math.max(BRUSH_RADIUS_MIN_MM, Math.min(BRUSH_RADIUS_MAX_MM, Number(radiusMm) || BRUSH_RADIUS_DEFAULT_MM));
        const { denseCenters, lesionVolumeMm3 } = computeBrushVolumeMm3(centers, safeRadius);
        if (denseCenters.length === 0) return null;

        const previousMetadata = baseAnnotation?.metadata || {};
        const surfaceAnchor = buildAnnotationSurfaceAnchor(denseCenters[0], {
            confidence: 0.77,
        });
        return {
            ...(baseAnnotation || {}),
            id: baseAnnotation?.id || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            type: 'region',
            color: baseAnnotation?.color || color,
            coordinates: {
                world_brush: {
                    centers: denseCenters,
                    radius_mm: Number(safeRadius.toFixed(2)),
                    ...(surfaceAnchor ? {
                        surface_anchor: surfaceAnchor,
                        surface_point: surfaceAnchor.surface_point,
                    } : {}),
                },
            },
            viewer_type: '3d',
            series_uid: baseAnnotation?.series_uid || seriesUid,
            metadata: {
                ...previousMetadata,
                source_width: viewerSize.width,
                source_height: viewerSize.height,
                camera_state: cameraState || previousMetadata.camera_state || captureCurrentCameraState(),
                anchor_mode: 'surface_world',
                segmentation_mode: '3d_volume_brush',
                brush_stamp_count: denseCenters.length,
                lesion_volume_mm3: lesionVolumeMm3,
                ...(surfaceAnchor?.placement_confidence ? {
                    placement_confidence: surfaceAnchor.placement_confidence,
                } : {}),
                finding_type: previousMetadata.finding_type || 'other',
                severity: previousMetadata.severity || 'S1',
            },
        };
    }, [buildAnnotationSurfaceAnchor, captureCurrentCameraState, computeBrushVolumeMm3, seriesUid, viewerSize.height, viewerSize.width]);

    useEffect(() => {
        if (!annotateMode || !selectedWorldAnnotationId) return undefined;

        const handleKeyDown = (event) => {
            if (event.defaultPrevented) return;
            const activeTag = document.activeElement?.tagName;
            const typing = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.activeElement?.isContentEditable;
            if (typing) return;
            if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                deleteSelectedWorldAnnotation();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [annotateMode, deleteSelectedWorldAnnotation, selectedWorldAnnotationId]);

    const applyBrushStrokeToAnnotations = useCallback((strokeCenters) => {
        const denseStroke = computeBrushVolumeMm3(strokeCenters, brushRadiusMm).denseCenters;
        if (denseStroke.length === 0) {
            setManualSegmentationError('Brush stroke was too short to create a segmentation update.');
            return;
        }

        const selectedBrushId = isWorldBrushAnnotation(selectedWorldAnnotation) ? selectedWorldAnnotation.id : null;
        const eraseThresholdFor = (annotationRadiusMm) => Math.max(annotationRadiusMm, brushRadiusMm) * 1.15;
        const centerTouchesStroke = (center, threshold) => denseStroke.some((strokePoint) => distanceMm(center, strokePoint) <= threshold);
        const cameraState = captureCurrentCameraState();

        if (brushOperation === 'add') {
            if (selectedBrushId) {
                let nextSelection = selectedBrushId;
                pushAnnotationChange((current) => current.map((annotation) => {
                    if (annotation.id !== selectedBrushId || !isWorldBrushAnnotation(annotation)) return annotation;
                    const currentCenters = annotation.coordinates.world_brush.centers || [];
                    const updated = buildBrushAnnotation({
                        baseAnnotation: annotation,
                        centers: [...currentCenters, ...denseStroke],
                        radiusMm: annotation.coordinates.world_brush.radius_mm || brushRadiusMm,
                        cameraState,
                    });
                    if (!updated) {
                        nextSelection = null;
                        return annotation;
                    }
                    return updated;
                }));
                setSelectedWorldAnnotationId(nextSelection);
                setManualSegmentationError(null);
                return;
            }

            const nextAnnotation = buildBrushAnnotation({
                centers: denseStroke,
                radiusMm: brushRadiusMm,
                cameraState,
            });
            if (!nextAnnotation) {
                setManualSegmentationError('Failed to create 3D brush segmentation from this stroke.');
                return;
            }
            pushAnnotationChange((current) => [...current, nextAnnotation]);
            setSelectedWorldAnnotationId(nextAnnotation.id);
            setManualSegmentationError(null);
            return;
        }

        let affected = false;
        let removedSelected = false;
        pushAnnotationChange((current) => current.flatMap((annotation) => {
            if (!isWorldBrushAnnotation(annotation)) return [annotation];
            if (selectedBrushId && annotation.id !== selectedBrushId) return [annotation];

            const currentCenters = annotation.coordinates.world_brush.centers || [];
            const currentRadius = Number(annotation.coordinates.world_brush.radius_mm || brushRadiusMm);
            const threshold = eraseThresholdFor(currentRadius);
            const remainingCenters = currentCenters.filter((center) => !centerTouchesStroke(center, threshold));
            if (remainingCenters.length === currentCenters.length) {
                return [annotation];
            }
            affected = true;
            if (remainingCenters.length === 0) {
                if (annotation.id === selectedBrushId) removedSelected = true;
                return [];
            }
            const updated = buildBrushAnnotation({
                baseAnnotation: annotation,
                centers: remainingCenters,
                radiusMm: currentRadius,
                cameraState,
            });
            return updated ? [updated] : [];
        }));

        if (removedSelected) {
            setSelectedWorldAnnotationId(null);
        }
        if (!affected) {
            setManualSegmentationError(selectedBrushId
                ? 'Subtract stroke did not intersect the selected 3D brush segment.'
                : 'Subtract stroke did not intersect any 3D brush segment.');
            return;
        }
        setManualSegmentationError(null);
    }, [brushOperation, brushRadiusMm, buildBrushAnnotation, captureCurrentCameraState, computeBrushVolumeMm3, pushAnnotationChange, selectedWorldAnnotation]);

    const handleExportAnnotationsJson = useCallback(() => {
        exportAnnotationsJson(annotations, metadata, {
            patientName,
            studyId: study?.id,
            studyKey,
            seriesUid,
            viewerType: '3d',
            measurements3D,
            polylineMeasurements,
            implantCollisionPairs: implantCollisions,
            implantBoundaryWarnings,
        });
    }, [annotations, metadata, patientName, seriesUid, study?.id, studyKey, measurements3D, polylineMeasurements, implantCollisions, implantBoundaryWarnings]);

    const buildSessionAnnotations = useCallback(() => annotations.map((annotation) => normalizeAnnotationForPersistence(annotation, {
        seriesUid,
        viewerType: '3d',
        sourceWidth: viewerSize.width,
        sourceHeight: viewerSize.height,
    })), [annotations, seriesUid, viewerSize.height, viewerSize.width]);

    const buildSessionFeatureState = useCallback(() => ({
        viewer_type: '3d',
        preset,
        quality,
        brush_radius_mm: brushRadiusMm,
        window_center: windowCenter,
        window_width: windowWidth,
        inverted,
        slab_enabled: slabEnabled,
        slab_thickness: slabThickness,
        measurements3d: measurements3D,
        polyline_measurements: polylineMeasurements,
        camera: captureCurrentCameraState(),
    }), [
        captureCurrentCameraState,
        inverted,
        measurements3D,
        polylineMeasurements,
        preset,
        quality,
        brushRadiusMm,
        slabEnabled,
        slabThickness,
        windowCenter,
        windowWidth,
        heatmapOverlayMode,
        heatmapOpacity,
    ]);

    const refreshSnapshots = useCallback(async () => {
        if (!seriesUid) return;
        setSnapshotsLoading(true);
        const localItems = loadLocalAnnotationSessions(sessionScope);
        let serverItems = [];

        if (canUseBackendSessions) {
            try {
                serverItems = await loadAnnotationSnapshots(study.id, { seriesUid });
            } catch (snapshotError) {
                console.warn('[VolumeViewer3D] Failed to load backend annotation snapshots:', snapshotError);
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
            } catch (snapshotError) {
                console.warn('[VolumeViewer3D] Backend session snapshot failed; local snapshot kept:', snapshotError);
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
        } catch (saveError) {
            console.warn('[VolumeViewer3D] Failed to save annotation session:', saveError);
            setSessionError(saveError.message || 'Failed to save annotation session');
        } finally {
            setSessionSaving(false);
        }
    }, [persistAnnotationSession]);

    const handleStartNewSession = useCallback(async ({ note = '', saveBeforeClear = true } = {}) => {
        try {
            setSessionSaving(true);
            setSessionError('');
            const hasWork = annotations.length > 0 || measurementCount > 0;
            if (saveBeforeClear && hasWork) {
                await persistAnnotationSession({ note, source: 'new-session' });
            }
            setAnnotations([]);
            annotationHistoryRef.current = [];
            setAnnotationHistoryRevision((value) => value + 1);
            clearMeasurements3D();
            setSelectedWorldAnnotationId(null);
            setSnapshotOverlay(null);
            setAnnotateMode(false);
            setMeasureMode3D(false);
            setAnnotationTool('arrow');
            setWorldOverlayDraft(null);
            setTextDraft3D(null);
            surfaceTraceActiveRef.current = false;
            surfaceTraceDraftRef.current = [];
            surfacePointerRef.current = null;
            brushTraceActiveRef.current = false;
            brushDraftCentersRef.current = [];
            brushPointerRef.current = null;
            annotationCanvasRef.current?.clear();
            setSessionModalMode(null);
            setHistoryOpen(true);
            await refreshSnapshots();
        } catch (sessionStartError) {
            console.warn('[VolumeViewer3D] Failed to start new annotation session:', sessionStartError);
            setSessionError(sessionStartError.message || 'Failed to start new session');
        } finally {
            setSessionSaving(false);
        }
    }, [annotations.length, clearMeasurements3D, measurementCount, persistAnnotationSession, refreshSnapshots]);

    const handleRestoreAnnotationSession = useCallback((snapshot) => {
        const nextAnnotations = (snapshot?.annotations || []).map((annotation) => normalizeAnnotationForPersistence(annotation, {
            seriesUid,
            viewerType: '3d',
            sourceWidth: viewerSize.width,
            sourceHeight: viewerSize.height,
        }));
        const featureState = snapshot?.feature_state || snapshot?.featureState || {};
        const nextPreset = typeof featureState.preset === 'string' ? featureState.preset : null;

        setAnnotations(nextAnnotations);
        annotationHistoryRef.current = [];
        setAnnotationHistoryRevision((value) => value + 1);
        setSelectedWorldAnnotationId(null);
        setWorldOverlayDraft(null);
        setTextDraft3D(null);
        setSnapshotOverlay(null);
        if (Array.isArray(featureState.measurements3d)) {
            measurements3DRef.current = featureState.measurements3d;
            setMeasurements3D(featureState.measurements3d);
        } else {
            measurements3DRef.current = [];
            setMeasurements3D([]);
        }
        if (Array.isArray(featureState.polyline_measurements || featureState.polylineMeasurements)) {
            const nextPoly = featureState.polyline_measurements || featureState.polylineMeasurements;
            polylineMeasurementsRef.current = nextPoly;
            setPolylineMeasurements(nextPoly);
        } else {
            polylineMeasurementsRef.current = [];
            setPolylineMeasurements([]);
        }
        if (nextPreset && (BG_COLORS[nextPreset] || VOLUME_MODE_LUTS[nextPreset])) {
            changePreset(nextPreset);
        }
        if (featureState.quality) {
            setQuality(normalizeVolumeTier(featureState.quality));
        }
        if (Number.isFinite(Number(featureState.brush_radius_mm))) {
            setBrushRadiusMm(Math.max(BRUSH_RADIUS_MIN_MM, Math.min(BRUSH_RADIUS_MAX_MM, Number(featureState.brush_radius_mm))));
        }
        if (Number.isFinite(Number(featureState.window_center))) {
            setWindowCenter(Number(featureState.window_center));
        }
        if (Number.isFinite(Number(featureState.window_width))) {
            setWindowWidth(Number(featureState.window_width));
        }
        if (typeof featureState.inverted === 'boolean') {
            setInverted(featureState.inverted);
        }
        if (typeof featureState.slab_enabled === 'boolean') {
            setSlabEnabled(featureState.slab_enabled);
        }
        if (Number.isFinite(Number(featureState.slab_thickness))) {
            setSlabThickness(Number(featureState.slab_thickness));
        }
        setHistoryOpen(false);
        scheduleCameraStateRestore(
            featureState.camera
            || nextAnnotations.find((annotation) => annotation?.metadata?.camera_state)?.metadata?.camera_state
            || null
        );
    }, [changePreset, scheduleCameraStateRestore, seriesUid, viewerSize.height, viewerSize.width]);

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
        } catch (deleteError) {
            console.warn('[VolumeViewer3D] Failed to delete annotation session:', deleteError);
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

        setAnnotations((current) => current.map((annotation) => (
            annotation.id === annotationId ? { ...annotation, ...localPatch } : annotation
        )));

        try {
            await reviewStudyAnnotations(study.id, {
                annotationIds: [annotationId],
                reviewStatus,
                reviewerComment,
            });
        } catch (reviewUpdateError) {
            console.warn('[VolumeViewer3D] Failed to update annotation review:', reviewUpdateError);
        }
    }, [study?.id]);

    useEffect(() => {
        if (!annotateMode) return undefined;
        if (qualityScoreTimerRef.current) clearTimeout(qualityScoreTimerRef.current);
        qualityScoreTimerRef.current = setTimeout(() => {
            const score = calculateAnnotationQualityScore({
                annotations,
                brushRadiusMm,
            });
            setAnnotationQualityScore(score);
            try {
                sessionStorage.setItem('xcore.annotationQualityScore', JSON.stringify(score));
            } catch (_) { }
            qualityScoreTimerRef.current = null;
        }, 500);
        return () => {
            if (qualityScoreTimerRef.current) {
                clearTimeout(qualityScoreTimerRef.current);
                qualityScoreTimerRef.current = null;
            }
        };
    }, [annotateMode, annotations, brushRadiusMm]);

    const handleSubmitAnnotationsForReview = useCallback(async (options = {}) => {
        if (!study?.id || !annotations.length) return;
        const reviewIssues = getAnnotationReviewIssues(annotations);
        if (reviewIssues.length > 0) {
            setReviewError(`Cannot submit yet. Fix ${reviewIssues.length} annotation(s): ${reviewIssues[0].errors.join(', ')}`);
            return;
        }
        const score = annotationQualityScore || calculateAnnotationQualityScore({ annotations, brushRadiusMm });
        if (!options.force && Number(score?.total || 0) < 60) {
            setAnnotationQualityScore(score);
            setQualityGateOpen(true);
            return;
        }
        setQualityGateOpen(false);
        setReviewError('');
        const ids = annotations.map((annotation) => annotation.id).filter(Boolean);
        setAnnotations((current) => current.map((annotation) => ({
            ...annotation,
            review_status: 'submitted',
            confidence_score: annotation.confidence_score ?? 0.7,
        })));
        try {
            await reviewStudyAnnotations(study.id, {
                annotationIds: ids,
                seriesUid,
                viewerType: '3d',
                reviewStatus: 'submitted',
            });
        } catch (submitError) {
            console.warn('[VolumeViewer3D] Failed to submit annotations:', submitError);
        }
    }, [annotationQualityScore, annotations, brushRadiusMm, seriesUid, study?.id]);

    const handleSelectSnapshotOverlay = useCallback((snapshot) => {
        const warmedAnnotations = (snapshot?.annotations || [])
            .map((annotation) => normalizeAnnotationForPersistence(annotation, {
                seriesUid,
                viewerType: '3d',
                sourceWidth: viewerSize.width,
                sourceHeight: viewerSize.height,
            }))
            .filter(isWorldOverlayAnnotation);
        prewarmWorldOverlayProjectionCache(warmedAnnotations);
        setSnapshotOverlay(snapshot);
        const featureState = snapshot?.feature_state || snapshot?.featureState || {};
        scheduleCameraStateRestore(
            featureState.camera
            || snapshot?.annotations?.find((annotation) => annotation?.metadata?.camera_state)?.metadata?.camera_state
            || null
        );
    }, [prewarmWorldOverlayProjectionCache, scheduleCameraStateRestore, seriesUid, viewerSize.height, viewerSize.width]);

    useEffect(() => {
        if (historyOpen) {
            refreshSnapshots();
        }
    }, [historyOpen, refreshSnapshots]);

    const disableClipWidget = useCallback(() => {
        const ctx = vtkContextRef.current;
        if (!ctx) return;
        try { ctx.clipWidget?.subscription?.unsubscribe?.(); } catch (_) { }
        try { ctx.clipWidget?.widgetManager?.removeWidgets?.(); } catch (_) { }
        try { ctx.clipWidget?.widgetManager?.delete?.(); } catch (_) { }
        try { ctx.clipPlane?.delete?.(); } catch (_) { }
        ctx.clipWidget = null;
        ctx.clipPlane = null;
        syncVolumeRenderState(ctx);
    }, [syncVolumeRenderState]);

    const enableClipWidget = useCallback(() => {
        const ctx = vtkContextRef.current;
        if (!ctx) return;

        try {
            disableClipWidget();
            const widgetManager = vtkWidgetManager.newInstance();
            widgetManager.setRenderer(ctx.renderer);
            widgetManager.enablePicking();

            const planeWidget = vtkImplicitPlaneWidget.newInstance({
                normalVisible: true,
                originVisible: true,
                planeVisible: true,
                outlineVisible: true,
            });
            planeWidget.setPlaceFactor?.(1.05);
            planeWidget.placeWidget(ctx.imageData.getBounds());
            const restoredClip = clipPlaneStateRef.current;
            if (restoredClip?.origin && restoredClip?.normal) {
                try {
                    planeWidget.getWidgetState().setOrigin(...restoredClip.origin);
                    planeWidget.getWidgetState().setNormal(...restoredClip.normal);
                    planeWidget.modified?.();
                } catch (_) { }
            }
            const viewWidget = widgetManager.addWidget(planeWidget);
            widgetManager.grabFocus(planeWidget);

            const clipPlane = vtkPlane.newInstance();
            const applyPlane = () => {
                const state = planeWidget.getWidgetState();
                const origin = state.getOrigin();
                const normal = state.getNormal();
                clipPlane.setOrigin(origin[0], origin[1], origin[2]);
                clipPlane.setNormal(normal[0], normal[1], normal[2]);
                ctx.clipPlane = clipPlane;
                clipPlaneStateRef.current = { origin: [...origin], normal: [...normal], enabled: true };
                try {
                    localStorage.setItem(clipStorageKey, JSON.stringify(clipPlaneStateRef.current));
                } catch (_) { }
                syncMapperClipping(ctx, Boolean(ctx.slabClippingActive));
            };
            const subscription = planeWidget.onWidgetChange(applyPlane);
            ctx.clipWidget = { widgetManager, planeWidget, viewWidget, subscription };
            ctx.clipPlane = clipPlane;
            applyPlane();
            applySafeCameraClippingRange(ctx.renderer, ctx.imageData);
            widgetManager.renderWidgets?.();
            ctx.renderWindow.render();
            setClipError(null);
        } catch (clipSetupError) {
            console.warn('[VolumeViewer3D] Clip widget setup failed:', clipSetupError);
            setClipError(clipSetupError.message || 'Clip tool failed to start');
            setClippingMode(false);
            const resetCrop = createDefaultCropBounds();
            cropBoundsRef.current = resetCrop;
            setCropBounds(resetCrop);
            setActiveCameraView('front');
        }
    }, [clipStorageKey, disableClipWidget]);

    useEffect(() => {
        if (loading || error) return undefined;
        if (clippingMode) {
            enableClipWidget();
        } else {
            disableClipWidget();
        }
        return undefined;
    }, [cacheKey, clippingMode, disableClipWidget, enableClipWidget, error, loading]);

    const flipClipPlane = useCallback(() => {
        const ctx = vtkContextRef.current;
        if (!ctx?.clipPlane) return;

        const currentNormal = ctx.clipPlane.getNormal();
        const flipped = [-currentNormal[0], -currentNormal[1], -currentNormal[2]];
        try {
            ctx.clipWidget?.planeWidget?.getWidgetState?.()?.setNormal?.(flipped[0], flipped[1], flipped[2]);
        } catch (_) { }
        ctx.clipPlane.setNormal(flipped[0], flipped[1], flipped[2]);
        syncMapperClipping(ctx, Boolean(ctx.slabClippingActive));
    }, []);

    const resetClipPlaneWidget = useCallback(() => {
        clipPlaneStateRef.current = null;
        try {
            localStorage.removeItem(clipStorageKey);
        } catch (_) { }
        if (clippingMode) {
            enableClipWidget();
        } else {
            setClippingMode(true);
        }
    }, [clipStorageKey, clippingMode, enableClipWidget]);

    const applyImplantActorAppearance = useCallback((actor, clearance = null, isSelected = false) => {
        const property = actor?.getProperty?.();
        if (!property) return;
        if (clearance?.severity === 'danger') {
            property.setColor(0.95, 0.24, 0.24);
        } else if (clearance?.severity === 'warning') {
            property.setColor(0.95, 0.68, 0.18);
        } else if (isSelected) {
            property.setColor(0.36, 0.80, 0.96);
        } else {
            property.setColor(0.78, 0.82, 0.88);
        }
        // Keep translucent (< 1.0) so WebGL ForwardPass never z-culls cortical bone rays.
        property.setOpacity(isSelected ? 0.82 : 0.72);
        property.setAmbient(0.24);
        property.setDiffuse(0.66);
        property.setSpecular(0.85);
        property.setSpecularPower(72);
    }, []);

    const createImplantActor = useCallback((placement, clearance = null, isSelected = false) => {
        const ep = computeImplantEndpoints(placement);
        // Build fixture mesh once in localSpace ([0,0,0], axis [0,0,1]) and pose via setUserMatrix
        // so translate/rotate/lift/scale drag never rebuilds vtkPolyData or re-uploads WebGL VBOs.
        const polyData = buildImplantVtkPolyData(placement, {
            localSpace: true,
            radialSegments: 32,
        });
        const mapper = vtkMapper.newInstance();
        mapper.setInputData(polyData);
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        actor.setUserMatrix(buildImplantActorUserMatrix({
            center: ep.center,
            axis: ep.axis,
            yawDeg: placement.yawDeg || 0,
        }));
        setOverlayResources(actor, { polyData });
        applyImplantActorAppearance(actor, clearance, isSelected);
        return actor;
    }, [applyImplantActorAppearance]);

    const handleExportImplantStl = useCallback((placement) => {
        if (!placement || typeof window === 'undefined') return;
        const spec = resolveImplantSpec(placement, { fallbackGeometryType: DEFAULT_IMPLANT_GEOMETRY_TYPE });
        const stlBytes = exportImplantToStlBinary(placement, { radialSegments: 48 });
        const blob = new Blob([stlBytes], { type: 'model/stl' });
        const url = URL.createObjectURL(blob);
        const safeBrand = String(placement.brand || 'implant').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
        const link = document.createElement('a');
        link.href = url;
        link.download = `${safeBrand}_${spec.geometryType}_D${spec.diameter}xL${spec.length}mm.stl`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, []);

    const applyImplantSafetyActorAppearance = useCallback((actor, clearance = null, isSelected = false, visible = false) => {
        const property = actor?.getProperty?.();
        if (!property) return;
        const isUnsafe = Boolean(clearance?.hasAnyWarning);
        if (clearance?.severity === 'danger') {
            property.setColor(0.95, 0.24, 0.24);
        } else if (isUnsafe) {
            property.setColor(0.96, 0.68, 0.20);
        } else if (isSelected) {
            property.setColor(0.22, 0.80, 0.98);
        } else {
            property.setColor(0.22, 0.74, 0.97);
        }
        // Wireframe cage avoids ForwardPass zBufferPass solid-shell occlusion of surrounding cortical bone.
        property.setRepresentationToWireframe?.();
        property.setOpacity(isSelected ? 0.55 : 0.42);
        property.setAmbient(0.5);
        property.setDiffuse(0.5);
        property.setSpecular(0.15);
        actor.setVisibility(Boolean(visible));
    }, []);

    const createImplantSafetyActor = useCallback((placement, clearance = null, isSelected = false) => {
        const ep = computeImplantEndpoints(placement);
        const source = vtkCylinderSource.newInstance({
            radius: 1.0,
            height: 1.0,
            resolution: 32,
            capping: true,
            center: [0, 0, 0],
            direction: [0, 1, 0],
        });
        const mapper = vtkMapper.newInstance();
        mapper.setInputConnection(source.getOutputPort());
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        actor.setUserMatrix(buildImplantSafetyUserMatrix({
            safetyCenter: ep.safetyCenter,
            axis: ep.axis,
            yawDeg: placement.yawDeg || 0,
            safetyRadius: ep.safetyRadius,
            safetyLength: ep.safetyLength,
        }));
        setOverlayResources(actor, { source });
        applyImplantSafetyActorAppearance(actor, clearance, isSelected, implantSafetyZonesVisible);
        return actor;
    }, [applyImplantSafetyActorAppearance, implantSafetyZonesVisible]);

    const createAbutmentActor = useCallback((placement, userMatrix) => {
        const polyData = buildAbutmentVtkPolyData(placement, { radialSegments: 28 });
        const mapper = vtkMapper.newInstance();
        mapper.setInputData(polyData);
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        actor.setUserMatrix(userMatrix);
        setOverlayResources(actor, { polyData });
        const property = actor.getProperty();
        // Warm titanium-gold metallic sheen; opacity < 1 preserves ForwardPass bone visibility.
        property.setColor(0.86, 0.77, 0.56);
        property.setOpacity(0.88);
        property.setAmbient(0.28);
        property.setDiffuse(0.66);
        property.setSpecular(0.88);
        property.setSpecularPower(80);
        return actor;
    }, []);

    const createHealingCapActor = useCallback((placement, userMatrix) => {
        const polyData = buildHealingCapVtkPolyData(placement, { radialSegments: 28 });
        const mapper = vtkMapper.newInstance();
        mapper.setInputData(polyData);
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        actor.setUserMatrix(userMatrix);
        setOverlayResources(actor, { polyData });
        const property = actor.getProperty();
        // Smooth brushed silver titanium; opacity < 1 preserves ForwardPass bone visibility.
        property.setColor(0.84, 0.88, 0.93);
        property.setOpacity(0.90);
        property.setAmbient(0.28);
        property.setDiffuse(0.64);
        property.setSpecular(0.90);
        property.setSpecularPower(84);
        return actor;
    }, []);

    const createScanBodyActor = useCallback((placement, userMatrix) => {
        const polyData = buildScanBodyVtkPolyData(placement, { radialSegments: 28 });
        const mapper = vtkMapper.newInstance();
        mapper.setInputData(polyData);
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        actor.setUserMatrix(userMatrix);
        setOverlayResources(actor, { polyData });
        const property = actor.getProperty();
        // Matte medical PEEK polymer (high-visibility off-white, low specular).
        property.setColor(0.93, 0.94, 0.96);
        property.setOpacity(0.92);
        property.setAmbient(0.36);
        property.setDiffuse(0.68);
        property.setSpecular(0.18);
        property.setSpecularPower(18);
        return actor;
    }, []);

    const createVirtualCrownActor = useCallback((placement, userMatrix, isSelected = false) => {
        const polyData = buildVirtualCrownVtkPolyData(placement, { radialSegments: 48 });
        const mapper = vtkMapper.newInstance();
        mapper.setInputData(polyData);
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        actor.setUserMatrix(userMatrix);
        setOverlayResources(actor, { polyData });
        const property = actor.getProperty();
        if (isSelected) {
            property.setColor(0.86, 0.95, 0.98);
        } else {
            property.setColor(0.96, 0.94, 0.88);
        }
        property.setInterpolationToPhong?.();
        property.setOpacity(0.46);
        property.setAmbient(0.30);
        property.setDiffuse(0.64);
        property.setSpecular(0.55);
        property.setSpecularPower(48);
        return actor;
    }, []);

    const createSurgicalSleeveActor = useCallback((placement, userMatrix) => {
        const polyData = buildSurgicalSleeveVtkPolyData(placement, { radialSegments: 32 });
        const mapper = vtkMapper.newInstance();
        mapper.setInputData(polyData);
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        actor.setUserMatrix(userMatrix);
        setOverlayResources(actor, { polyData });
        const property = actor.getProperty();
        property.setColor(0.64, 0.70, 0.78);
        property.setOpacity(0.86);
        property.setAmbient(0.26);
        property.setDiffuse(0.64);
        property.setSpecular(0.90);
        property.setSpecularPower(85);
        return actor;
    }, []);

    const updateMprCrosshairActor = useCallback((point) => {
        const ctx = vtkContextRef.current;
        if (!ctx || !isWorldPoint3D(point)) return;
        if (ctx.mprCrosshairActor) {
            disposeOverlayActors(ctx.renderer, [ctx.mprCrosshairActor]);
            ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => actor !== ctx.mprCrosshairActor);
            ctx.mprCrosshairActor = null;
        }
        const source = vtkSphereSource.newInstance({
            center: point,
            radius: 0.8,
            thetaResolution: 16,
            phiResolution: 16,
        });
        const mapper = vtkMapper.newInstance();
        mapper.setInputConnection(source.getOutputPort());
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        setOverlayResources(actor, { source });
        actor.getProperty().setColor(0.22, 0.74, 0.97);
        actor.getProperty().setOpacity(0.95);
        actor.getProperty().setAmbient(0.45);
        actor.getProperty().setDiffuse(0.55);
        ctx.renderer.addActor(actor);
        ctx.mprCrosshairActor = actor;
        ctx.overlayActors = [...(ctx.overlayActors || []), actor];
        ctx.renderWindow.render();
    }, []);

    const emitMprCrosshairSync = useCallback((point) => {
        if (!isWorldPoint3D(point)) return;
        const normalizedPoint = point.map((value) => Number(value.toFixed(3)));
        updateMprCrosshairActor(normalizedPoint);
        if (typeof onSurfaceClick === 'function') {
            onSurfaceClick(normalizedPoint);
        }
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('xcore:mpr_crosshair_sync', {
                detail: {
                    worldPoint: normalizedPoint,
                    studyKey,
                    seriesUid,
                },
            }));
        }
    }, [onSurfaceClick, seriesUid, studyKey, updateMprCrosshairActor]);

    const processMprSyncPointerMove = useCallback(() => {
        mprSyncMoveRafRef.current = 0;
        const pointer = mprSyncPointerRef.current;
        if (!pointer || !mprSyncEnabled || annotateMode || measureMode3D || implantPlaceMode) return;
        const point = pickSurfaceWorldPointFromPointer(pointer) || pickWorldPointFromPointer(pointer);
        if (point) emitMprCrosshairSync(point);
    }, [annotateMode, emitMprCrosshairSync, implantPlaceMode, measureMode3D, mprSyncEnabled, pickSurfaceWorldPointFromPointer, pickWorldPointFromPointer]);

    useEffect(() => {
        if (mprSyncEnabled || linkedMode) return undefined;
        const ctx = vtkContextRef.current;
        if (!ctx?.mprCrosshairActor) return undefined;
        disposeOverlayActors(ctx.renderer, [ctx.mprCrosshairActor]);
        ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => actor !== ctx.mprCrosshairActor);
        ctx.mprCrosshairActor = null;
        ctx.renderWindow?.render?.();
        return undefined;
    }, [mprSyncEnabled, linkedMode]);

    useEffect(() => {
        const handleCrosshairSync = (event) => {
            const point = event?.detail?.worldPoint;
            if (Array.isArray(point) && point.length === 3) {
                updateMprCrosshairActor(point);
            }
        };
        window.addEventListener('xcore:mpr_crosshair_sync', handleCrosshairSync);
        return () => window.removeEventListener('xcore:mpr_crosshair_sync', handleCrosshairSync);
    }, [updateMprCrosshairActor]);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx?.implantSafetyActors) return;
        ctx.implantSafetyActors.forEach((actor) => {
            actor.setVisibility?.(Boolean(implantSafetyZonesVisible));
        });
        ctx.renderWindow?.render?.();
    }, [implantSafetyZonesVisible]);

    // ── Pre-sample all IAN spline centerlines for 60 FPS live drag clearance ──
    useEffect(() => {
        preSampledNerveCanalsRef.current = prepareClearanceCanals(nerveCanals);
    }, [nerveCanals]);

    // ── Persist & hydrate traced Mandibular Nerve Canals (IAN Left / Right) per study ──
    useEffect(() => {
        if (!nerveStorageKey) return;
        nerveSkipPersistRef.current = true;
        try {
            const stored = localStorage.getItem(nerveStorageKey);
            const parsed = stored ? JSON.parse(stored) : null;
            setNerveCanals(normalizeNerveCanals(parsed));
        } catch (_) {
            setNerveCanals(createDefaultNerveCanals());
        }
    }, [nerveStorageKey]);

    useEffect(() => {
        if (readOnly || !nerveStorageKey) return;
        if (nerveSkipPersistRef.current) {
            nerveSkipPersistRef.current = false;
            return;
        }
        try {
            localStorage.setItem(nerveStorageKey, JSON.stringify(nerveCanals));
        } catch (_) { }
    }, [readOnly, nerveCanals, nerveStorageKey]);

    // ── Listen for bidirectional IAN canal edits from MPR panes (LinkedViewer / SliceViewer) ──
    useEffect(() => {
        const handleExternalNerveMutation = (event) => {
            if (readOnly) return;
            const detail = event?.detail;
            if (!detail) return;
            if (detail.studyKey && studyKey && detail.studyKey !== studyKey) return;
            if (detail.seriesUid && seriesUid && detail.seriesUid !== seriesUid) return;
            if (detail.source === 'volume3d') return;
            if (Array.isArray(detail.nerveCanals)) {
                setNerveCanals(normalizeNerveCanals(detail.nerveCanals));
            }
            if (detail.finishTracing) {
                setNerveTraceCanalId(null);
            }
        };
        window.addEventListener('xcore:nerve_canals_mutated', handleExternalNerveMutation);
        return () => window.removeEventListener('xcore:nerve_canals_mutated', handleExternalNerveMutation);
    }, [readOnly, seriesUid, studyKey]);

    // ── Render watertight 3D IAN Spline Tubes (opacity 0.92 avoids Metal opaque z-cull) ──
    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx || loading || error) return;
        const canalActorMap = ctx.nerveCanalActorMap || (ctx.nerveCanalActorMap = new Map());
        const nextIds = new Set();
        const removed = [];
        const added = [];

        (Array.isArray(nerveCanals) ? nerveCanals : []).forEach((canal) => {
            if (!canal?.visible || !Array.isArray(canal.points) || canal.points.length === 0) {
                const existing = canalActorMap.get(canal?.id);
                if (existing) {
                    removed.push(existing.actor);
                    canalActorMap.delete(canal.id);
                }
                return;
            }
            nextIds.add(canal.id);
            const isSinglePoint = canal.points.length === 1;
            const meshKey = isSinglePoint
                ? `pt|${canal.id}|${canal.diameterMm.toFixed(2)}|${canal.points[0].map((v) => v.toFixed(2)).join(',')}`
                : buildNerveCanalMeshKey(canal);

            const existing = canalActorMap.get(canal.id);
            if (existing && existing.meshKey === meshKey) {
                return;
            }
            if (existing) {
                removed.push(existing.actor);
                canalActorMap.delete(canal.id);
            }

            let actor = null;
            let tubePolyData = null;
            if (isSinglePoint) {
                const sphere = vtkSphereSource.newInstance({
                    center: canal.points[0],
                    radius: Math.max(0.75, (canal.diameterMm || 2.5) * 0.5),
                    thetaResolution: 20,
                    phiResolution: 16,
                });
                const mapper = vtkMapper.newInstance();
                mapper.setInputConnection(sphere.getOutputPort());
                actor = vtkActor.newInstance();
                actor.setMapper(mapper);
                setOverlayResources(actor, { sphere });
            } else {
                tubePolyData = buildNerveCanalVtkPolyData(canal, { radialSegments: 28, samplesPerSegment: 18 });
                if (!tubePolyData) return;
                const mapper = vtkMapper.newInstance();
                mapper.setInputData(tubePolyData);
                actor = vtkActor.newInstance();
                actor.setMapper(mapper);
                setOverlayResources(actor, { polyData: tubePolyData });
            }

            const prop = actor.getProperty();
            prop.setColor(...NERVE_CANAL_COLOR_RGB);
            prop.setOpacity(Math.min(NERVE_CANAL_OPACITY, 0.90));
            prop.setInterpolationToPhong?.();
            // Higher ambient/softer diffuse avoids dark-maroon non-MSAA stair-step edges against ivory bone
            prop.setAmbient(0.54);
            prop.setDiffuse(0.52);
            prop.setSpecular(0.28);
            prop.setSpecularPower(22);

            ctx.renderer.addActor(actor);
            added.push(actor);
            canalActorMap.set(canal.id, { actor, polyData: tubePolyData, meshKey });
        });

        for (const [id, entry] of canalActorMap.entries()) {
            if (!nextIds.has(id)) {
                removed.push(entry.actor);
                canalActorMap.delete(id);
            }
        }

        if (removed.length > 0) {
            disposeOverlayActors(ctx.renderer, removed);
            ctx.overlayActors = (ctx.overlayActors || []).filter((a) => !removed.includes(a));
        }
        if (added.length > 0) {
            ctx.overlayActors = [...(ctx.overlayActors || []), ...added];
        }
        if (removed.length > 0 || added.length > 0) {
            ctx.actor?.setVisibility?.(true);
            applySafeCameraClippingRange(ctx.renderer, ctx.imageData);
            ctx.renderWindow?.render?.();
            scheduleProjectionSync();
        }
    }, [cacheKey, error, loading, nerveCanals, scheduleProjectionSync]);

    // ── Implant Clinical Clearance Evaluation (Inter-implant < 3mm, Surface-to-Surface IAN < 2mm, FOV boundary) ──
    useEffect(() => {
        if (!implantPlacements || implantPlacements.length === 0) {
            setImplantCollisions([]);
            setImplantBoundaryWarnings([]);
            setImplantNerveWarnings([]);
            setImplantClearancesById({});
            return;
        }
        const bounds = vtkContextRef.current?.imageData?.getBounds?.() || null;
        const activeLegacyNervePoints = showNerveOverlay && Array.isArray(nerveInfo?.centerline)
            ? nerveInfo.centerline
            : [];
        const surfaceNerveMap = evaluateAllImplantsNerveClearance(implantPlacements, nerveCanals).byId;
        const collisions = [];
        const boundaryWarnings = [];
        const nerveWarnings = [];
        const nextClearances = {};

        implantPlacements.forEach((placement) => {
            const baseEval = evaluateImplantClinicalClearance(
                placement,
                implantPlacements,
                activeLegacyNervePoints,
                bounds,
            );
            const surfaceDetail = surfaceNerveMap[placement.id] || null;
            let evaluation = baseEval;
            if (surfaceDetail) {
                const hasNerveWarning = Boolean(surfaceDetail.isDanger);
                const severity = (hasNerveWarning || baseEval.hasInterImplantWarning)
                    ? 'danger'
                    : (baseEval.outOfBounds ? 'warning' : 'safe');
                evaluation = {
                    ...baseEval,
                    minNerveClearanceMm: surfaceDetail.clearanceMm,
                    hasNerveWarning,
                    nerveClearanceDetail: surfaceDetail,
                    severity,
                };
            }
            nextClearances[placement.id] = evaluation;
            if (evaluation.hasInterImplantWarning) collisions.push(placement.id);
            if (evaluation.outOfBounds) boundaryWarnings.push(placement.id);
            if (evaluation.hasNerveWarning) nerveWarnings.push(placement.id);
        });

        setImplantClearancesById(nextClearances);
        setImplantCollisions(Array.from(new Set(collisions)));
        setImplantBoundaryWarnings(Array.from(new Set(boundaryWarnings)));
        setImplantNerveWarnings(Array.from(new Set(nerveWarnings)));
    }, [cacheKey, implantPlacements, loading, nerveCanals, nerveInfo, showNerveOverlay]);

    useEffect(() => {
        if (!implantStorageKey) return;
        setImplantHistory(createImplantHistory(implantStorageKey));
        implantSkipPersistRef.current = true;
        try {
            const stored = localStorage.getItem(implantStorageKey);
            const parsed = stored ? JSON.parse(stored) : [];
            const normalized = Array.isArray(parsed)
                ? parsed.map((item) => normalizeImplant(item))
                : [];
            setImplantPlacements(normalized);
            setSelectedImplantId(normalized[0]?.id ?? null);
        } catch (_) {
            setImplantPlacements((current) => {
            if (current.length > 0) setImplantHistory((h) => pushImplantSnapshot(h, current));
            return [];
        });
            setSelectedImplantId(null);
        }
    }, [implantStorageKey]);

    useEffect(() => {
        if (implantPlacements.length === 0) {
            if (selectedImplantId !== null) setSelectedImplantId(null);
            return;
        }
        if (selectedImplantId !== null && !implantPlacements.some((item) => item.id === selectedImplantId)) {
            setSelectedImplantId(null);
        }
    }, [implantPlacements, selectedImplantId]);

    useEffect(() => {
        if (selectedImplantId === null) {
            setImplantGizmoMode('translate');
            setImplantGizmoDragging(false);
            setImplantBodyDragging(false);
        }
    }, [selectedImplantId]);

    // ── Centralized server sync for Implant Planning & Nerve Canals (cross-device / cross-account) ──
    const serverPlanHydratedRef = useRef(false);
    const serverPlanSaveTimerRef = useRef(null);
    const implantPlanVersionRef = useRef(0);
    const implantSyncDirtyRef = useRef(false);
    const implantSaveInFlightRef = useRef(false);
    const implantConflictLockedRef = useRef(false);
    const implantPendingSaveRef = useRef(null);
    const latestPlanPayloadRef = useRef(null);
    const [implantSyncState, setImplantSyncState] = useState('idle'); // idle | loading | saving | saved | conflict | failed
    const [implantSyncVersion, setImplantSyncVersion] = useState(0);
    const [implantSyncReloadTick, setImplantSyncReloadTick] = useState(0);

    const flushImplantPlanKeepalive = useCallback(() => {
        const pending = latestPlanPayloadRef.current;
        if (!implantSyncDirtyRef.current || implantConflictLockedRef.current || !pending || readOnly) return;
        const token = getAccessToken();
        if (!token) return;
        implantSyncDirtyRef.current = false;
        try {
            fetch(`/api/v1/x-core/studies/${pending.studyId}/implant-plan`, {
                method: 'PUT',
                keepalive: true,
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                    seriesUid: pending.seriesUid,
                    implants: pending.implants,
                    nerveCanals: pending.nerveCanals,
                    expectedVersion: implantPlanVersionRef.current,
                }),
            }).catch(() => {});
        } catch (_) {}
    }, [readOnly]);

    const persistImplantPlanToServer = useCallback(async (numericStudyId, planSeriesUid, implantsPayload, nerveCanalsPayload) => {
        if (implantConflictLockedRef.current) return;
        if (implantSaveInFlightRef.current) {
            implantPendingSaveRef.current = { numericStudyId, planSeriesUid, implantsPayload, nerveCanalsPayload };
            return;
        }
        implantSaveInFlightRef.current = true;
        setImplantSyncState('saving');
        try {
            const saved = await saveStudyImplantPlan(numericStudyId, {
                seriesUid: planSeriesUid,
                implants: implantsPayload,
                nerveCanals: nerveCanalsPayload,
                expectedVersion: implantPlanVersionRef.current,
            });
            const nextVer = Number(saved?.version ?? implantPlanVersionRef.current + 1);
            implantPlanVersionRef.current = nextVer;
            setImplantSyncVersion(nextVer);
            implantSaveInFlightRef.current = false;
            const queued = implantPendingSaveRef.current;
            implantPendingSaveRef.current = null;
            if (queued && !implantConflictLockedRef.current) {
                persistImplantPlanToServer(queued.numericStudyId, queued.planSeriesUid, queued.implantsPayload, queued.nerveCanalsPayload);
            } else {
                implantSyncDirtyRef.current = false;
                setImplantSyncState('saved');
            }
        } catch (err) {
            implantSaveInFlightRef.current = false;
            implantPendingSaveRef.current = null;
            if (err?.response?.status === 409) {
                implantConflictLockedRef.current = true;
                setImplantSyncState('conflict');
            } else {
                setImplantSyncState('failed');
            }
        }
    }, []);

    useEffect(() => {
        const numericStudyId = Number(study?.id);
        if (!Number.isFinite(numericStudyId) || numericStudyId <= 0) return undefined;
        let cancelled = false;
        serverPlanHydratedRef.current = false;
        implantSyncDirtyRef.current = false;
        implantConflictLockedRef.current = false;
        implantSaveInFlightRef.current = false;
        implantPendingSaveRef.current = null;
        setImplantSyncState('loading');
        const planSeriesUid = seriesUid || 'default';

        getStudyImplantPlan(numericStudyId, planSeriesUid)
            .then((plan) => {
                if (cancelled || !plan) return;
                const serverVersion = Number(plan.version || 0);
                implantPlanVersionRef.current = serverVersion;
                setImplantSyncVersion(serverVersion);
                if (plan.exists) {
                    const serverImplants = Array.isArray(plan.implants)
                        ? plan.implants.map((item) => normalizeImplant(item))
                        : [];
                    const serverCanals = normalizeNerveCanals(plan.nerveCanals);
                    implantSkipPersistRef.current = true;
                    nerveSkipPersistRef.current = true;
                    setImplantPlacements(serverImplants);
                    setSelectedImplantId(serverImplants[0]?.id ?? null);
                    setNerveCanals(serverCanals);
                    try {
                        if (implantStorageKey) localStorage.setItem(implantStorageKey, JSON.stringify(serverImplants));
                        if (nerveStorageKey) localStorage.setItem(nerveStorageKey, JSON.stringify(serverCanals));
                    } catch (_) {}
                    serverPlanHydratedRef.current = true;
                    setImplantSyncState('saved');
                } else {
                    serverPlanHydratedRef.current = true;
                    setImplantSyncState('idle');
                    if (!readOnly && !plan.readOnly) {
                        const hasLocalImplants = Array.isArray(implantPlacements) && implantPlacements.length > 0;
                        const hasLocalCanals = Array.isArray(nerveCanals) && nerveCanals.some((c) => Array.isArray(c?.points) && c.points.length > 0);
                        if (hasLocalImplants || hasLocalCanals) {
                            persistImplantPlanToServer(numericStudyId, planSeriesUid, implantPlacements, nerveCanals);
                        }
                    }
                }
            })
            .catch((err) => {
                if (cancelled) return;
                // Do NOT mark hydrated on fetch failure so stale local state cannot overwrite server data.
                serverPlanHydratedRef.current = false;
                if (err?.response?.status === 403) {
                    implantSkipPersistRef.current = true;
                    nerveSkipPersistRef.current = true;
                    setImplantPlacements([]);
                    setSelectedImplantId(null);
                    setNerveCanals(createDefaultNerveCanals());
                    setImplantSyncState('idle');
                    return;
                }
                setImplantSyncState('failed');
            });

        return () => {
            cancelled = true;
        };
    }, [study?.id, seriesUid, implantSyncReloadTick]);

    useEffect(() => {
        const numericStudyId = Number(study?.id);
        if (readOnly || !Number.isFinite(numericStudyId) || numericStudyId <= 0) return undefined;
        if (!serverPlanHydratedRef.current) return undefined;
        if (serverPlanSaveTimerRef.current) clearTimeout(serverPlanSaveTimerRef.current);
        const planSeriesUid = seriesUid || 'default';
        implantSyncDirtyRef.current = true;
        latestPlanPayloadRef.current = {
            studyId: numericStudyId,
            seriesUid: planSeriesUid,
            implants: implantPlacements,
            nerveCanals,
        };
        setImplantSyncState('saving');
        serverPlanSaveTimerRef.current = setTimeout(() => {
            persistImplantPlanToServer(numericStudyId, planSeriesUid, implantPlacements, nerveCanals);
        }, 450);
        return () => {
            if (serverPlanSaveTimerRef.current) clearTimeout(serverPlanSaveTimerRef.current);
        };
    }, [readOnly, study?.id, seriesUid, implantPlacements, nerveCanals, persistImplantPlanToServer]);

    useEffect(() => {
        const onBeforeUnload = () => flushImplantPlanKeepalive();
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => {
            window.removeEventListener('beforeunload', onBeforeUnload);
            flushImplantPlanKeepalive();
        };
    }, [flushImplantPlanKeepalive]);

    useEffect(() => {
        if (readOnly || !implantStorageKey) return;
        if (implantSkipPersistRef.current) {
            implantSkipPersistRef.current = false;
            return;
        }
        try {
            localStorage.setItem(implantStorageKey, JSON.stringify(implantPlacements));
        } catch (_) { }
    }, [readOnly, implantPlacements, implantStorageKey]);

    useEffect(() => {
        const payload = {
            studyKey,
            seriesUid,
            implants: implantPlacements,
            implantPlaceMode,
            selectedImplantId,
            clearancesById: implantClearancesById,
            safetyZonesVisible: implantSafetyZonesVisible,
            nerveCanals,
            activeNerveCanalId,
            nerveTraceCanalId,
            translucentBone,
            nerveCenterline: showNerveOverlay && Array.isArray(nerveInfo?.centerline) ? nerveInfo.centerline : [],
        };
        if (typeof onImplantStateChange === 'function') {
            onImplantStateChange(payload);
        }
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('xcore:implants_updated', { detail: payload }));
        }
        persistCurrent3DViewState();
    }, [
        implantPlaceMode,
        activeNerveCanalId,
        implantClearancesById,
        implantPlacements,
        implantSafetyZonesVisible,
        nerveCanals,
        nerveInfo,
        nerveTraceCanalId,
        onImplantStateChange,
        persistCurrent3DViewState,
        selectedImplantId,
        seriesUid,
        showNerveOverlay,
        studyKey,
        translucentBone,
    ]);
    const onImplantStateChangeRef = useRef(onImplantStateChange);
    onImplantStateChangeRef.current = onImplantStateChange;
    const liveMprBroadcastRafRef = useRef(0);
    const liveMprPendingPayloadRef = useRef(null);

    useEffect(() => () => {
        if (liveMprBroadcastRafRef.current) {
            cancelAnimationFrame(liveMprBroadcastRafRef.current);
            liveMprBroadcastRafRef.current = 0;
        }
    }, []);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx || loading || error) return;
        const actorMap = ctx.implantActorMap || (ctx.implantActorMap = new Map());
        if (!implantPlacements.length && actorMap.size === 0 && !ctx.implantActors?.length && !ctx.implantSafetyActors?.length) return;

        const nextIds = new Set(implantPlacements.map((p) => p.id));
        const removedActors = [];
        for (const [id, entry] of actorMap.entries()) {
            if (!nextIds.has(id)) {
                [
                    entry.actor,
                    entry.safetyActor,
                    entry.abutmentActor,
                    entry.healingCapActor,
                    entry.scanBodyActor,
                    entry.crownActor,
                    entry.sleeveActor,
                ]
                    .filter(Boolean)
                    .forEach((a) => removedActors.push(a));
                actorMap.delete(id);
            }
        }
        if (removedActors.length > 0) {
            disposeOverlayActors(ctx.renderer, removedActors);
            ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => !removedActors.includes(actor));
        }

        const actors = [];
        const safetyActors = [];
        const addedActors = [];
        const staleAttachmentActors = [];

        const syncChildAttachment = (entry, actorField, keyField, nextKey, builder) => {
            const existing = entry[actorField];
            if (!nextKey) {
                if (existing) {
                    staleAttachmentActors.push(existing);
                    entry[actorField] = null;
                    entry[keyField] = null;
                }
                return;
            }
            if (existing && entry[keyField] === nextKey) {
                return;
            }
            if (existing) {
                staleAttachmentActors.push(existing);
            }
            const created = builder();
            ctx.renderer.addActor(created);
            addedActors.push(created);
            entry[actorField] = created;
            entry[keyField] = nextKey;
        };

        implantPlacements.forEach((placement) => {
            const ep = computeImplantEndpoints(placement);
            const meshKey = buildImplantMeshKey(placement);
            const attKeys = buildImplantAttachmentMeshKeys(placement);
            const clearance = implantClearancesById[placement.id] || null;
            const isSelected = placement.id === selectedImplantId;
            const fixtureMatrix = buildImplantActorUserMatrix({
                center: ep.center,
                axis: ep.axis,
                yawDeg: placement.yawDeg || 0,
            });
            let entry = actorMap.get(placement.id);

            if (!entry) {
                const actor = createImplantActor(placement, clearance, isSelected);
                const safetyActor = createImplantSafetyActor(placement, clearance, isSelected);
                ctx.renderer.addActor(actor);
                ctx.renderer.addActor(safetyActor);
                addedActors.push(actor, safetyActor);
                entry = {
                    actor,
                    safetyActor,
                    meshKey,
                    baseDiameter: ep.spec.diameter,
                    baseLength: ep.spec.length,
                    abutmentActor: null,
                    abutmentKey: null,
                    healingCapActor: null,
                    healingCapKey: null,
                    scanBodyActor: null,
                    scanBodyKey: null,
                    crownActor: null,
                    crownKey: null,
                    sleeveActor: null,
                    sleeveKey: null,
                };
                actorMap.set(placement.id, entry);
            } else {
                if (entry.meshKey !== meshKey) {
                    const oldActor = entry.actor;
                    disposeOverlayActors(ctx.renderer, [oldActor]);
                    ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => actor !== oldActor);
                    const nextActor = createImplantActor(placement, clearance, isSelected);
                    ctx.renderer.addActor(nextActor);
                    addedActors.push(nextActor);
                    entry.actor = nextActor;
                    entry.meshKey = meshKey;
                    entry.baseDiameter = ep.spec.diameter;
                    entry.baseLength = ep.spec.length;
                } else {
                    entry.actor.setUserMatrix(fixtureMatrix);
                    applyImplantActorAppearance(entry.actor, clearance, isSelected);
                }
                entry.safetyActor.setUserMatrix(buildImplantSafetyUserMatrix({
                    safetyCenter: ep.safetyCenter,
                    axis: ep.axis,
                    yawDeg: placement.yawDeg || 0,
                    safetyRadius: ep.safetyRadius,
                    safetyLength: ep.safetyLength,
                }));
                applyImplantSafetyActorAppearance(entry.safetyActor, clearance, isSelected, implantSafetyZonesVisible);
            }

            syncChildAttachment(entry, 'abutmentActor', 'abutmentKey', attKeys.abutmentKey, () => createAbutmentActor(placement, fixtureMatrix));
            syncChildAttachment(entry, 'healingCapActor', 'healingCapKey', attKeys.healingCapKey, () => createHealingCapActor(placement, fixtureMatrix));
            syncChildAttachment(entry, 'scanBodyActor', 'scanBodyKey', attKeys.scanBodyKey, () => createScanBodyActor(placement, fixtureMatrix));
            syncChildAttachment(entry, 'crownActor', 'crownKey', attKeys.crownKey, () => createVirtualCrownActor(placement, fixtureMatrix, isSelected));
            syncChildAttachment(entry, 'sleeveActor', 'sleeveKey', attKeys.sleeveKey, () => createSurgicalSleeveActor(placement, fixtureMatrix));

            if (entry.abutmentActor) entry.abutmentActor.setUserMatrix(fixtureMatrix);
            if (entry.healingCapActor) entry.healingCapActor.setUserMatrix(fixtureMatrix);
            if (entry.scanBodyActor) entry.scanBodyActor.setUserMatrix(fixtureMatrix);
            if (entry.crownActor) {
                entry.crownActor.setUserMatrix(fixtureMatrix);
                const crownProp = entry.crownActor.getProperty?.();
                if (crownProp) {
                    if (isSelected) crownProp.setColor(0.84, 0.95, 0.98);
                    else crownProp.setColor(0.95, 0.93, 0.86);
                }
            }
            if (entry.sleeveActor) entry.sleeveActor.setUserMatrix(fixtureMatrix);

            actors.push(entry.actor);
            if (entry.abutmentActor) actors.push(entry.abutmentActor);
            if (entry.healingCapActor) actors.push(entry.healingCapActor);
            if (entry.scanBodyActor) actors.push(entry.scanBodyActor);
            if (entry.crownActor) actors.push(entry.crownActor);
            if (entry.sleeveActor) actors.push(entry.sleeveActor);
            safetyActors.push(entry.safetyActor);
        });

        if (staleAttachmentActors.length > 0) {
            disposeOverlayActors(ctx.renderer, staleAttachmentActors);
            ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => !staleAttachmentActors.includes(actor));
        }

        ctx.implantActors = actors;
        ctx.implantSafetyActors = safetyActors;
        if (addedActors.length > 0) {
            ctx.overlayActors = [...(ctx.overlayActors || []), ...addedActors];
        }

        let implantBounds = null;
        if (implantPlacements.length > 0) {
            implantBounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
            implantPlacements.forEach((placement) => {
                const ep = computeImplantEndpoints(placement);
                const hasCoronalAttachments = Boolean(
                    placement.abutmentEnabled
                    || placement.healingCapEnabled
                    || placement.scanBodyEnabled
                    || placement.crownEnabled
                    || placement.sleeveEnabled
                );
                const hasSpecialtyHead = ep.spec.geometryType === 'mini' || ep.spec.geometryType === 'zygomatic';
                const coronalExtMm = hasCoronalAttachments ? 16 : (hasSpecialtyHead ? 6 : 0);
                const pad = hasCoronalAttachments ? Math.max(ep.safetyRadius || 3, 6.5) : Math.max(ep.safetyRadius || ep.maxOuterRadius || 3, 2.5);
                const coronalReach = coronalExtMm > 0
                    ? [
                        ep.collar[0] - ep.axis[0] * coronalExtMm,
                        ep.collar[1] - ep.axis[1] * coronalExtMm,
                        ep.collar[2] - ep.axis[2] * coronalExtMm,
                    ]
                    : ep.collar;
                [coronalReach, ep.collar, ep.apex].forEach((pt) => {
                    implantBounds[0] = Math.min(implantBounds[0], pt[0] - pad);
                    implantBounds[1] = Math.max(implantBounds[1], pt[0] + pad);
                    implantBounds[2] = Math.min(implantBounds[2], pt[1] - pad);
                    implantBounds[3] = Math.max(implantBounds[3], pt[1] + pad);
                    implantBounds[4] = Math.min(implantBounds[4], pt[2] - pad);
                    implantBounds[5] = Math.max(implantBounds[5], pt[2] + pad);
                });
            });
        }
        ctx.actor?.setVisibility?.(true);
        applySafeCameraClippingRange(ctx.renderer, ctx.imageData, implantBounds);
        ctx.renderWindow.render();
        scheduleProjectionSync();
    }, [
        applyImplantActorAppearance,
        applyImplantSafetyActorAppearance,
        cacheKey,
        createAbutmentActor,
        createHealingCapActor,
        createImplantActor,
        createImplantSafetyActor,
        createScanBodyActor,
        createSurgicalSleeveActor,
        createVirtualCrownActor,
        error,
        implantClearancesById,
        implantPlacements,
        implantSafetyZonesVisible,
        loading,
        scheduleProjectionSync,
        selectedImplantId,
    ]);

    useEffect(() => {
        if (!measurementStorageKey || canUseBackendSessions) return;
        measurementSkipPersistRef.current = true;
        try {
            const stored = localStorage.getItem(measurementStorageKey);
            const parsed = stored ? JSON.parse(stored) : [];
            const allMeasurements = Array.isArray(parsed) ? parsed : [];
            measurements3DRef.current = allMeasurements.filter((m) => !m.type || m.type === 'point-to-point');
            polylineMeasurementsRef.current = allMeasurements.filter((m) => m.type === 'polyline');
            measurementHistoryRef.current = [];
            measurementRedoRef.current = [];
            setMeasurements3D(measurements3DRef.current);
            setPolylineMeasurements(polylineMeasurementsRef.current);
        } catch (_) {
            measurements3DRef.current = [];
            polylineMeasurementsRef.current = [];
            setMeasurements3D([]);
            setPolylineMeasurements([]);
        }
        setMeasurePoints([]);
        setPolylineDraft([]);
        setMeasurementRevision((value) => value + 1);
    }, [canUseBackendSessions, measurementStorageKey]);

    useEffect(() => {
        if (!measurementStorageKey || canUseBackendSessions) return;
        if (measurementSkipPersistRef.current) {
            measurementSkipPersistRef.current = false;
            return;
        }
        const serializablePointToPoint = measurements3D.map((item) => ({
            type: 'point-to-point',
            id: item.id,
            pointA: item.pointA,
            pointB: item.pointB,
            midpoint: item.midpoint,
            distance: item.distance,
            label: item.label || '',
        }));
        const serializablePolyline = polylineMeasurements.map((item) => ({
            type: 'polyline',
            id: item.id,
            points: item.points,
            segments: item.segments,
            totalDistance: item.totalDistance,
            label: item.label || '',
        }));
        const payload = JSON.stringify([...serializablePointToPoint, ...serializablePolyline]);
        if (measurementPersistTimerRef.current) clearTimeout(measurementPersistTimerRef.current);
        measurementPersistTimerRef.current = setTimeout(() => {
            try {
                localStorage.setItem(measurementStorageKey, payload);
            } catch (_) { }
        }, 500);
        return () => {
            if (measurementPersistTimerRef.current) clearTimeout(measurementPersistTimerRef.current);
        };
    }, [canUseBackendSessions, measurementStorageKey, measurements3D, polylineMeasurements]);

    useEffect(() => {
        if (measureMode3D) return;
        setMeasurePoints([]);
        if (polylineMeasureMode) return;
        measureHoverPointRef.current = null;
        lastSyncedMeasureHoverPointRef.current = null;
        setMeasureHoverPoint(null);
    }, [measureMode3D, polylineMeasureMode]);

    useEffect(() => {
        if (!measureMode3D && !polylineMeasureMode) {
            if (measureHoverSyncRafRef.current) {
                cancelAnimationFrame(measureHoverSyncRafRef.current);
                measureHoverSyncRafRef.current = 0;
            }
            measureHoverSyncFrameRef.current = 0;
            return undefined;
        }

        const syncMeasureHoverPoint = () => {
            measureHoverSyncRafRef.current = requestAnimationFrame(syncMeasureHoverPoint);
            measureHoverSyncFrameRef.current += 1;
            if (measureHoverSyncFrameRef.current % 2 !== 0) return;

            const nextPoint = measureHoverPointRef.current;
            const previousPoint = lastSyncedMeasureHoverPointRef.current;
            const unchanged = !nextPoint
                ? !previousPoint
                : Boolean(previousPoint && arraysNearlyEqual(previousPoint, nextPoint, 1e-3));
            if (unchanged) return;

            setMeasureHoverPoint(() => {
                const live = measureHoverPointRef.current;
                const snapped = live ? [...live] : null;
                lastSyncedMeasureHoverPointRef.current = snapped;
                return snapped;
            });
        };

        measureHoverSyncRafRef.current = requestAnimationFrame(syncMeasureHoverPoint);
        return () => {
            if (measureHoverSyncRafRef.current) {
                cancelAnimationFrame(measureHoverSyncRafRef.current);
                measureHoverSyncRafRef.current = 0;
            }
            measureHoverSyncFrameRef.current = 0;
        };
    }, [measureMode3D, polylineMeasureMode]);

    useEffect(() => {
        if (!(annotateMode && annotationTool === 'freehand')) {
            surfaceTraceActiveRef.current = false;
            surfaceTraceDraftRef.current = [];
            surfacePointerRef.current = null;
            if (surfaceMoveRafRef.current) {
                cancelAnimationFrame(surfaceMoveRafRef.current);
                surfaceMoveRafRef.current = 0;
            }
            surfaceInputSchedulerRef.current?.cancel?.();
            annotationCanvasRef.current?.update({
                tracePath: [],
                traceSnapToClose: false,
            });
        }

        if (!(annotateMode && annotationTool === 'brush')) {
            brushTraceActiveRef.current = false;
            brushDraftCentersRef.current = [];
            brushPointerRef.current = null;
            if (brushMoveRafRef.current) {
                cancelAnimationFrame(brushMoveRafRef.current);
                brushMoveRafRef.current = 0;
            }
            brushInputSchedulerRef.current?.cancel?.();
            annotationCanvasRef.current?.update({
                brushPath: [],
                brushRadius: 0,
                brushActive: false,
            });
        }

        if (!(annotateMode && (annotationTool === 'arrow' || annotationTool === 'circle'))) {
            setWorldOverlayDraft(null);
        }

        if (!(annotateMode && annotationTool === 'text')) {
            setTextDraft3D(null);
        }
        if (!annotateMode || ['select', 'text'].includes(annotationTool)) {
            endAnnotationInteractionQuality();
        }
    }, [annotateMode, annotationTool, endAnnotationInteractionQuality]);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx || loading || error) return;

        if (ctx.committedMeasurementActors?.length) {
            disposeOverlayActors(ctx.renderer, ctx.committedMeasurementActors);
            ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => !ctx.committedMeasurementActors.includes(actor));
        }

        const pointToPointActors = measurements3D
            .filter((item) => Array.isArray(item.pointA) && Array.isArray(item.pointB))
            .flatMap((item) => createMeasurementActorsRef.current(item.pointA, item.pointB));
        const polylineActors = polylineMeasurements
            .filter((item) => Array.isArray(item.points) && item.points.length >= 2)
            .flatMap((item) => createPolylineActorsRef.current(item.points));
        const actors = [...pointToPointActors, ...polylineActors];

        actors.forEach((actor) => ctx.renderer.addActor(actor));
        ctx.committedMeasurementActors = actors;
        ctx.overlayActors = [...(ctx.overlayActors || []), ...actors];
        applySafeCameraClippingRange(ctx.renderer, ctx.imageData);
        ctx.renderWindow.render();
        setMeasurementRevision((value) => value + 1);
    }, [cacheKey, error, loading, measurements3D, polylineMeasurements]);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx || loading || error) return;

        if (ctx.draftMeasurementActors?.length) {
            disposeOverlayActors(ctx.renderer, ctx.draftMeasurementActors);
            ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => !ctx.draftMeasurementActors.includes(actor));
        }
        if (polylineDraft.length < 2) {
            ctx.draftMeasurementActors = [];
            return;
        }

        const draftActors = createPolylineActorsRef.current(polylineDraft);
        draftActors.forEach((actor) => ctx.renderer.addActor(actor));
        ctx.draftMeasurementActors = draftActors;
        ctx.overlayActors = [...(ctx.overlayActors || []), ...draftActors];
        ctx.renderWindow.render();
    }, [polylineDraft, error, loading]);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx || loading || error) return;

        const worldAnnotations = annotations.filter(isWorldGeometryAnnotation);
        const currentIds = new Set(worldAnnotations.map((annotation) => annotation.id));
        const renderedEntries = renderedAnnotationIdsRef.current;
        const actorSet = new Set(ctx.surfaceAnnotationActors || []);

        const annotationSignature = (annotation) => {
            const centers = annotation.coordinates?.world_brush?.centers;
            let brushBbox = null;
            if (Array.isArray(centers) && centers.length > 0) {
                let minX = Infinity, maxX = -Infinity;
                let minY = Infinity, maxY = -Infinity;
                let minZ = Infinity, maxZ = -Infinity;
                for (const point of centers) {
                    if (point[0] < minX) minX = point[0]; if (point[0] > maxX) maxX = point[0];
                    if (point[1] < minY) minY = point[1]; if (point[1] > maxY) maxY = point[1];
                    if (point[2] < minZ) minZ = point[2]; if (point[2] > maxZ) maxZ = point[2];
                }
                brushBbox = `${minX.toFixed(1)},${maxX.toFixed(1)},${minY.toFixed(1)},${maxY.toFixed(1)},${minZ.toFixed(1)},${maxZ.toFixed(1)}`;
            }
            return JSON.stringify({
                id: annotation.id,
                type: annotation.type,
                color: annotation.color,
                opacity: annotation.displayOpacity ?? annotation.opacity ?? 1,
                selected: annotation.id === selectedWorldAnnotationId,
                pathLength: annotation.coordinates?.world_path?.length || 0,
                brushBbox,
                brushRadius: annotation.coordinates?.world_brush?.radius_mm || 0,
                brushVolume: annotation.metadata?.lesion_volume_mm3 || 0,
                area: annotation.metadata?.lesion_area_mm2 || 0,
            });
        };

        renderedEntries.forEach((entry, id) => {
            if (currentIds.has(id)) return;
            const actors = entry?.actors || [];
            disposeOverlayActors(ctx.renderer, actors);
            actors.forEach((actor) => actorSet.delete(actor));
            ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => !actors.includes(actor));
            renderedEntries.delete(id);
        });

        worldAnnotations.forEach((annotation) => {
            const nextSignature = annotationSignature(annotation);
            const existing = renderedEntries.get(annotation.id);
            if (existing?.signature === nextSignature) {
                (existing.actors || []).forEach((actor) => actorSet.add(actor));
                return;
            }

            if (existing?.actors?.length) {
                disposeOverlayActors(ctx.renderer, existing.actors);
                existing.actors.forEach((actor) => actorSet.delete(actor));
                ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => !existing.actors.includes(actor));
            }

            const newActors = createWorldAnnotationActors(annotation);
            newActors.forEach((actor) => {
                ctx.renderer.addActor(actor);
                actorSet.add(actor);
            });
            renderedEntries.set(annotation.id, {
                actors: newActors,
                signature: nextSignature,
            });
            ctx.overlayActors = [...(ctx.overlayActors || []), ...newActors];
        });

        ctx.surfaceAnnotationActors = Array.from(actorSet);
        ctx.renderWindow.render();
    }, [annotations, cacheKey, createWorldAnnotationActors, error, loading, selectedWorldAnnotationId]);

    // ── Heatmap Overlay Effect ──
    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx || loading || error || !ctx.imageData) return;

        const buildHeatmapOpacityFunction = (opacityScalar) => {
            const ofun = vtkPiecewiseFunction.newInstance();
            ofun.addPoint(0, 0);
            ofun.addPoint(1, opacityScalar * 0.6);
            ofun.addPoint(2, opacityScalar * 0.7);
            ofun.addPoint(3, opacityScalar * 0.85);
            ofun.addPoint(4, opacityScalar);
            return ofun;
        };

        if (!heatmapOverlayMode) {
            if (heatmapVolumeActorRef.current) {
                disposeHeatmapVolumeActor(ctx, heatmapVolumeActorRef.current);
                heatmapVolumeActorRef.current = null;
                ctx.renderWindow.render();
            }
            return;
        }

        const heatmapAnnotations = annotations.filter((annotation) => {
            const severity = parseInt(annotation.metadata?.severity, 10);
            return severity >= 1 && severity <= 4 && (isWorldBrushAnnotation(annotation) || isWorldPathAnnotation(annotation));
        });

        const heatmapSignature = JSON.stringify(heatmapAnnotations.map((a) => {
            const centers = a.coordinates?.world_brush?.centers;
            let brushBbox = null;
            if (Array.isArray(centers) && centers.length > 0) {
                let minX = Infinity;
                let maxX = -Infinity;
                let minY = Infinity;
                let maxY = -Infinity;
                let minZ = Infinity;
                let maxZ = -Infinity;
                for (const p of centers) {
                    if (p[0] < minX) minX = p[0];
                    if (p[0] > maxX) maxX = p[0];
                    if (p[1] < minY) minY = p[1];
                    if (p[1] > maxY) maxY = p[1];
                    if (p[2] < minZ) minZ = p[2];
                    if (p[2] > maxZ) maxZ = p[2];
                }
                brushBbox = `${minX.toFixed(1)},${maxX.toFixed(1)},${minY.toFixed(1)},${maxY.toFixed(1)},${minZ.toFixed(1)},${maxZ.toFixed(1)}`;
            }
            return {
                id: a.id,
                s: a.metadata?.severity,
                r: a.coordinates?.world_brush?.radius_mm,
                brushBbox,
                pathLen: a.coordinates?.world_path?.length || 0,
            };
        }));

        if (heatmapVolumeActorRef.current && heatmapVolumeActorRef.current._lastSignature === heatmapSignature) {
            heatmapVolumeActorRef.current.getProperty().setScalarOpacity(0, buildHeatmapOpacityFunction(heatmapOpacity));
            ctx.renderWindow.render();
            return;
        }

        const sourceImageData = ctx.imageData;
        const dims = sourceImageData.getDimensions();
        const spacing = sourceImageData.getSpacing();
        const numVoxels = dims[0] * dims[1] * dims[2];
        const maskValues = new Uint8Array(numVoxels);
        let hasData = false;

        heatmapAnnotations.forEach((annotation) => {
            const severity = parseInt(annotation.metadata.severity, 10);
            if (isWorldBrushAnnotation(annotation)) {
                const affected = stampBrushLabelToArray(
                    sourceImageData,
                    maskValues,
                    annotation.coordinates.world_brush.centers,
                    annotation.coordinates.world_brush.radius_mm,
                    severity
                );
                if (affected > 0) hasData = true;
            } else if (isWorldPathAnnotation(annotation)) {
                const painted = rasterizeWorldPathAnnotation(
                    annotation,
                    sourceImageData,
                    maskValues,
                    severity
                );
                if (painted > 0) hasData = true;
            }
        });

        if (!hasData) {
            if (heatmapVolumeActorRef.current) {
                disposeHeatmapVolumeActor(ctx, heatmapVolumeActorRef.current);
                heatmapVolumeActorRef.current = null;
                ctx.renderWindow.render();
            }
            return;
        }

        const maskImage = vtkImageData.newInstance();
        maskImage.setDimensions(...dims);
        maskImage.setSpacing(...spacing);
        maskImage.setOrigin(...(sourceImageData.getOrigin()));
        if (sourceImageData.getDirection) {
            try { maskImage.setDirection(sourceImageData.getDirection()); } catch (_) { }
        }

        maskImage.getPointData().setScalars(vtkDataArray.newInstance({
            name: 'SeverityHeatmapMask',
            numberOfComponents: 1,
            values: maskValues,
        }));

        const mapper = vtkVolumeMapper.newInstance();
        mapper.setInputData(maskImage);
        mapper.setSampleDistance(Math.min(...spacing) * 0.5);
        mapper.setBlendModeToComposite();

        const actor = vtkVolume.newInstance();
        actor.setMapper(mapper);

        const ctfun = vtkColorTransferFunction.newInstance();
        ctfun.addRGBPoint(0, 0, 0, 0);
        ctfun.addRGBPoint(1, 0.133, 0.773, 0.369);
        ctfun.addRGBPoint(2, 0.965, 0.761, 0.176);
        ctfun.addRGBPoint(3, 0.976, 0.573, 0.106);
        ctfun.addRGBPoint(4, 0.886, 0.294, 0.290);

        actor.getProperty().setRGBTransferFunction(0, ctfun);
        actor.getProperty().setScalarOpacity(0, buildHeatmapOpacityFunction(heatmapOpacity));
        actor.getProperty().setInterpolationTypeToLinear();

        if (heatmapVolumeActorRef.current) {
            disposeHeatmapVolumeActor(ctx, heatmapVolumeActorRef.current);
        }

        actor._lastSignature = heatmapSignature;
        setOverlayResources(actor, { mapper, maskImage, ctfun });
        heatmapVolumeActorRef.current = actor;
        ctx.renderer.addVolume(actor);
        ctx.renderWindow.render();

    }, [annotations, heatmapOverlayMode, heatmapOpacity, error, loading]);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx || loading || error) return;
        const surfaceActors = ctx.surfaceAnnotationActors || [];
        if (!annotateMode || annotationTool !== 'brush') return;

        surfaceActors.forEach((actor) => {
            const annotationId = overlayAnnotationMap.get(actor);
            const annotation = annotations.find((item) => item.id === annotationId);
            if (!isWorldBrushAnnotation(annotation)) return;
            const [r, g, b] = hexToRgbNormalized(annotation.color || '#f59e0b', [0.961, 0.62, 0.043]);
            if (brushOperation === 'subtract') {
                actor.getProperty().setColor(0.85, r * 0.3, b * 0.3);
            } else {
                actor.getProperty().setColor(r, g, b);
            }
        });
        ctx.renderWindow.render();
    }, [annotateMode, annotationTool, annotations, brushOperation, error, loading]);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx || loading || error) return;

        if (ctx.snapshotSurfaceAnnotationActors?.length) {
            disposeOverlayActors(ctx.renderer, ctx.snapshotSurfaceAnnotationActors);
            ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => !ctx.snapshotSurfaceAnnotationActors.includes(actor));
        }

        const actors = (snapshotOverlay?.annotations || [])
            .map((annotation) => normalizeAnnotationForPersistence(annotation, {
                seriesUid,
                viewerType: '3d',
                sourceWidth: viewerSize.width,
                sourceHeight: viewerSize.height,
            }))
            .filter(isWorldGeometryAnnotation)
            .flatMap((annotation) => createWorldAnnotationActors({
                ...annotation,
                color: '#22c55e',
                displayOpacity: 0.58,
            }));

        actors.forEach((actor) => ctx.renderer.addActor(actor));
        ctx.snapshotSurfaceAnnotationActors = actors;
        ctx.overlayActors = [...(ctx.overlayActors || []), ...actors];
        ctx.renderWindow.render();
    }, [cacheKey, createWorldAnnotationActors, error, loading, seriesUid, snapshotOverlay?.annotations, viewerSize.height, viewerSize.width]);

    useEffect(() => {
        if (!clipStorageKey) return;
        try {
            const stored = localStorage.getItem(clipStorageKey);
            const parsed = stored ? JSON.parse(stored) : null;
            clipPlaneStateRef.current = parsed?.origin && parsed?.normal ? parsed : null;
            setClippingMode(Boolean(parsed?.enabled && parsed?.origin && parsed?.normal));
        } catch (_) {
            clipPlaneStateRef.current = null;
            setClippingMode(false);
            const resetCrop = createDefaultCropBounds();
            cropBoundsRef.current = resetCrop;
            setCropBounds(resetCrop);
            setActiveCameraView('front');
        }
    }, [clipStorageKey]);

    useEffect(() => {
        if (!clipStorageKey || clippingMode) return;
        const current = clipPlaneStateRef.current;
        if (!current?.origin || !current?.normal) return;
        try {
            localStorage.setItem(clipStorageKey, JSON.stringify({ ...current, enabled: false }));
        } catch (_) { }
    }, [clipStorageKey, clippingMode]);

    useEffect(() => {
        const annotateNeedsSurfacePick = annotateMode && annotationTool !== 'select';
        if ((measureMode3D || polylineMeasureMode || linkedMode || annotateNeedsSurfacePick) && !loading && !error) {
            ensureSurfacePickActor();
        }
    }, [annotateMode, annotationTool, ensureSurfacePickActor, error, linkedMode, loading, measureMode3D, polylineMeasureMode]);

    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx || loading || error || (annotateMode && annotationTool === 'brush')) return;
        if (!ctx.brushPreviewActors?.length) return;
        disposeOverlayActors(ctx.renderer, ctx.brushPreviewActors);
        ctx.overlayActors = (ctx.overlayActors || []).filter((actor) => !ctx.brushPreviewActors.includes(actor));
        ctx.brushPreviewActors = [];
        ctx.renderWindow.render();
    }, [annotateMode, annotationTool, error, loading]);

    const handleUndoImplant = useCallback(() => {
        if (readOnly) return;
        setImplantHistory((currentHistory) => {
            const res = undoImplantHistory(currentHistory, implantPlacementsRef.current);
            if (res.changed) {
                setImplantPlacements(res.placements);
                setSelectedImplantId((prev) => (res.placements.some((i) => i.id === prev) ? prev : (res.placements[res.placements.length - 1]?.id ?? null)));
            }
            return res.history;
        });
    }, [readOnly]);

    const handleRedoImplant = useCallback(() => {
        if (readOnly) return;
        setImplantHistory((currentHistory) => {
            const res = redoImplantHistory(currentHistory, implantPlacementsRef.current);
            if (res.changed) {
                setImplantPlacements(res.placements);
                setSelectedImplantId((prev) => (res.placements.some((i) => i.id === prev) ? prev : (res.placements[res.placements.length - 1]?.id ?? null)));
            }
            return res.history;
        });
    }, [readOnly]);

        const clearImplants = useCallback(() => {
        if (readOnly) return;
        setImplantPlacements((current) => {
            if (current.length > 0) setImplantHistory((h) => pushImplantSnapshot(h, current));
            return [];
        });
        setSelectedImplantId(null);
        setImplantCollisions([]);
        setImplantBoundaryWarnings([]);
        setImplantNerveWarnings([]);
        setImplantClearancesById({});
        setImplantPlaceMode(false);
    }, [readOnly]);

    const handleUpdateSelectedImplant = useCallback((implantId, patch) => {
        if (readOnly) return;
        setImplantPlacements((current) => {
            setImplantHistory((h) => pushImplantSnapshot(h, current));
            return current.map((item) => {
            if (item.id !== implantId) return item;
            const nextPitch = patch.pitchDeg !== undefined ? patch.pitchDeg : (item.pitchDeg ?? 0);
            const nextRoll = patch.rollDeg !== undefined ? patch.rollDeg : (item.rollDeg ?? 0);
            const nextYaw = patch.yawDeg !== undefined ? patch.yawDeg : (item.yawDeg ?? 0);
            return normalizeImplant({
                ...item,
                ...patch,
                pitchDeg: nextPitch,
                rollDeg: nextRoll,
                yawDeg: Number(Number(nextYaw).toFixed(1)),
                direction: patch.direction || implantDirectionFromAngles(nextPitch, nextRoll),
            });
        });
        });
    }, [readOnly]);

    const selectedImplantForGizmo = useMemo(() => {
        if (!selectedImplantId || !implantPlacements.length) return null;
        return implantPlacements.find((item) => item.id === selectedImplantId) || null;
    }, [implantPlacements, selectedImplantId]);

    const getActiveCameraPosition = useCallback(
        () => vtkContextRef.current?.renderer?.getActiveCamera?.()?.getPosition?.() || null,
        [],
    );

    const handleLiveImplantTransform = useCallback((implantId, patch, kind = 'translate') => {
        if (readOnly) return;
        const ctx = vtkContextRef.current;
        const entry = ctx?.implantActorMap?.get?.(implantId);
        const baseList = implantPlacementsRef.current || [];
        const baseItem = baseList.find((item) => item.id === implantId);
        if (!ctx || !entry || !baseItem) return;

        const nextPitch = patch.pitchDeg !== undefined ? patch.pitchDeg : (baseItem.pitchDeg ?? 0);
        const nextRoll = patch.rollDeg !== undefined ? patch.rollDeg : (baseItem.rollDeg ?? 0);
        const nextYaw = patch.yawDeg !== undefined ? patch.yawDeg : (baseItem.yawDeg ?? 0);
        const previewPlacement = normalizeImplant({
            ...baseItem,
            ...patch,
            pitchDeg: nextPitch,
            rollDeg: nextRoll,
            yawDeg: Number(Number(nextYaw).toFixed(1)),
            direction: patch.direction || implantDirectionFromAngles(nextPitch, nextRoll),
        });
        const ep = computeImplantEndpoints(previewPlacement);

        const scaleRadial = kind === 'scale' && entry.baseDiameter > 0
            ? ep.spec.diameter / entry.baseDiameter
            : 1;
        const scaleAxial = kind === 'scale' && entry.baseLength > 0
            ? ep.spec.length / entry.baseLength
            : 1;

        const liveMatrix = buildImplantActorUserMatrix({
            center: ep.center,
            axis: ep.axis,
            yawDeg: previewPlacement.yawDeg || 0,
            scaleRadial,
            scaleAxial,
        });
        entry.actor.setUserMatrix(liveMatrix);
        if (entry.abutmentActor) entry.abutmentActor.setUserMatrix(liveMatrix);
        if (entry.healingCapActor) entry.healingCapActor.setUserMatrix(liveMatrix);
        if (entry.scanBodyActor) entry.scanBodyActor.setUserMatrix(liveMatrix);
        if (entry.crownActor) entry.crownActor.setUserMatrix(liveMatrix);
        if (entry.sleeveActor) entry.sleeveActor.setUserMatrix(liveMatrix);
        entry.safetyActor.setUserMatrix(buildImplantSafetyUserMatrix({
            safetyCenter: ep.safetyCenter,
            axis: ep.axis,
            yawDeg: previewPlacement.yawDeg || 0,
            safetyRadius: ep.safetyRadius,
            safetyLength: ep.safetyLength,
        }));
        // Real-time 60 FPS surface-to-surface IAN clearance check (zero vtkPolyData rebuild, zero React re-render)
        const preSampledCanals = preSampledNerveCanalsRef.current;
        let nextClearancesMap = implantClearancesByIdRef.current || {};
        if (preSampledCanals.length > 0) {
            const liveDetail = computeImplantToNerveCanalClearance(previewPlacement, preSampledCanals);
            if (liveDetail) {
                const prevEval = nextClearancesMap[implantId] || {};
                const nextSeverity = (liveDetail.isDanger || prevEval.hasInterImplantWarning)
                    ? 'danger'
                    : (prevEval.outOfBounds ? 'warning' : 'safe');
                const liveEval = {
                    ...prevEval,
                    minNerveClearanceMm: liveDetail.clearanceMm,
                    hasNerveWarning: liveDetail.isDanger,
                    nerveClearanceDetail: liveDetail,
                    severity: nextSeverity,
                };
                nextClearancesMap = { ...nextClearancesMap, [implantId]: liveEval };
                applyImplantActorAppearance(entry.actor, liveEval, true);
                applyImplantSafetyActorAppearance(entry.safetyActor, liveEval, true, Boolean(implantSafetyZonesVisibleRef.current));
                liveClearanceListenersRef.current.forEach((listener) => {
                    try { listener({ implantId, clearance: liveDetail }); } catch (_) { }
                });
            }
        }

        renderCoalescerRef.current?.requestRender?.('implant_gizmo_drag');

        // Coalesce live MPR overlay updates to 1 RAF without re-rendering VolumeViewer3D.
        const previewList = baseList.map((item) => (item.id === implantId ? previewPlacement : item));
        liveMprPendingPayloadRef.current = {
            studyKey,
            seriesUid,
            implants: previewList,
            selectedImplantId: implantId,
            clearancesById: nextClearancesMap,
            safetyZonesVisible: Boolean(implantSafetyZonesVisibleRef.current),
            nerveCanals: nerveCanalsRef.current || [],
            activeNerveCanalId,
            nerveTraceCanalId: nerveTraceCanalIdRef.current,
            translucentBone: translucentBoneRef.current,
            nerveCenterline: showNerveOverlay && Array.isArray(nerveInfo?.centerline) ? nerveInfo.centerline : [],
        };
        if (!liveMprBroadcastRafRef.current) {
            liveMprBroadcastRafRef.current = requestAnimationFrame(() => {
                liveMprBroadcastRafRef.current = 0;
                const payload = liveMprPendingPayloadRef.current;
                liveMprPendingPayloadRef.current = null;
                if (!payload) return;
                if (typeof onImplantStateChangeRef.current === 'function') {
                    onImplantStateChangeRef.current(payload);
                }
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('xcore:implants_updated', { detail: payload }));
                }
            });
        }
    }, [readOnly, activeNerveCanalId, applyImplantActorAppearance, applyImplantSafetyActorAppearance, nerveInfo, seriesUid, showNerveOverlay, studyKey]);

    const subscribeLiveClearance = useCallback((listener) => {
        if (typeof listener !== 'function') return () => { };
        liveClearanceListenersRef.current.add(listener);
        return () => {
            liveClearanceListenersRef.current.delete(listener);
        };
    }, []);

    const handleImplantGizmoDragStart = useCallback(() => {
        cancelInitialHqPromotion();
        const ctx = vtkContextRef.current;
        if (ctx?.actor && annotationInteractionQualityRef.current?.getState?.() === INTERACTION_STATE.IDLE) {
            applyVolumeShadows(ctx.actor);
        }
        setImplantGizmoDragging(true);
        beginAnnotationInteractionQuality();
    }, [beginAnnotationInteractionQuality, cancelInitialHqPromotion]);

    const handleImplantGizmoDragEnd = useCallback(() => {
        setImplantGizmoDragging(false);
        liveClearanceListenersRef.current.forEach((listener) => {
            try { listener(null); } catch (_) { }
        });
        endAnnotationInteractionQuality();
    }, [endAnnotationInteractionQuality]);

    const handleStartTraceNerveCanal = useCallback((canalId) => {
        if (readOnly) return;
        setClippingMode(false);
        setMeasureMode3D(false);
        setPolylineMeasureMode(false);
        setAnnotateMode(false);
        setImplantPlaceMode(false);
        setMprSyncEnabled(false);
        setSelectedImplantId(null);
        setImplantGizmoDragging(false);
        setActiveNerveCanalId(canalId);
        setNerveTraceCanalId(canalId);
        setNerveCanals((prev) => prev.map((c) => (c.id === canalId ? { ...c, visible: true } : c)));
    }, [readOnly]);

    const handleFinishTraceNerveCanal = useCallback(() => {
        setNerveTraceCanalId(null);
    }, []);

    const handleAppendNervePoint = useCallback((canalId, worldPoint) => {
        if (readOnly) return;
        if (!canalId || !Array.isArray(worldPoint) || worldPoint.length < 3) return;
        const ctx = vtkContextRef.current;
        cancelInitialHqPromotion();
        if (ctx?.actor && annotationInteractionQualityRef.current?.getState?.() === INTERACTION_STATE.IDLE) {
            applyVolumeShadows(ctx.actor);
        }
        beginAnnotationInteractionQuality();
        const cleanPt = worldPoint.slice(0, 3).map((v) => Number(v));
        setNerveCanals((prev) => prev.map((canal) => (
            canal.id === canalId
                ? { ...canal, visible: true, points: [...canal.points, cleanPt] }
                : canal
        )));
        endAnnotationInteractionQuality();
    }, [readOnly, beginAnnotationInteractionQuality, cancelInitialHqPromotion, endAnnotationInteractionQuality]);

    const handleNerveControlPointDragStart = useCallback(() => {
        if (readOnly) return;
        cancelInitialHqPromotion();
        const ctx = vtkContextRef.current;
        if (ctx?.actor && annotationInteractionQualityRef.current?.getState?.() === INTERACTION_STATE.IDLE) {
            applyVolumeShadows(ctx.actor);
        }
        liveNerveCanalsRef.current = (nerveCanalsRef.current || []).map((c) => ({
            ...c,
            points: Array.isArray(c.points) ? c.points.map((p) => [...p]) : [],
        }));
        setNerveControlPointDragging(true);
        beginAnnotationInteractionQuality();
    }, [readOnly, beginAnnotationInteractionQuality, cancelInitialHqPromotion]);

    // Zero-React-rerender 60 FPS control-point drag: mutates VTK PolyData in place and updates clearance imperatively
    const handleMoveNerveControlPoint = useCallback((canalId, pointIndex, nextWorldPoint) => {
        if (readOnly) return;
        if (!canalId || !Number.isInteger(pointIndex) || !Array.isArray(nextWorldPoint)) return;
        const cleanPt = nextWorldPoint.slice(0, 3).map((v) => Number(Number(v).toFixed(3)));
        const draftCanals = liveNerveCanalsRef.current;
        const ctx = vtkContextRef.current;
        if (!draftCanals || !ctx) {
            setNerveCanals((prev) => prev.map((canal) => {
                if (canal.id !== canalId || pointIndex < 0 || pointIndex >= canal.points.length) return canal;
                const nextPts = [...canal.points];
                nextPts[pointIndex] = cleanPt;
                return { ...canal, points: nextPts };
            }));
            return;
        }

        const targetCanal = draftCanals.find((c) => c.id === canalId);
        if (!targetCanal || pointIndex < 0 || pointIndex >= targetCanal.points.length) return;
        targetCanal.points[pointIndex] = cleanPt;

        const entry = ctx.nerveCanalActorMap?.get?.(canalId);
        if (entry?.polyData && targetCanal.points.length >= 2) {
            updateNerveCanalVtkPolyDataInPlace(entry.polyData, targetCanal, {
                radialSegments: 18,
                samplesPerSegment: 10,
                uniformArcLength: false,
            });
            entry.meshKey = null; // Force full high-res rebuild once on drag end
        }

        // Update live clearance badges & implant danger colors imperatively at 60 FPS
        const placements = implantPlacementsRef.current || [];
        if (placements.length > 0) {
            const liveSampled = prepareClearanceCanals(draftCanals);
            const focusId = selectedImplantId || placements[0]?.id;
            placements.forEach((pl) => {
                const detail = computeImplantToNerveCanalClearance(pl, liveSampled);
                const impEntry = ctx.implantActorMap?.get?.(pl.id);
                if (detail && impEntry) {
                    const prevEval = implantClearancesByIdRef.current?.[pl.id] || {};
                    const liveEval = {
                        ...prevEval,
                        minNerveClearanceMm: detail.clearanceMm,
                        hasNerveWarning: detail.isDanger,
                        nerveClearanceDetail: detail,
                        severity: (detail.isDanger || prevEval.hasInterImplantWarning) ? 'danger' : (prevEval.outOfBounds ? 'warning' : 'safe'),
                    };
                    applyImplantActorAppearance(impEntry.actor, liveEval, pl.id === selectedImplantId);
                    applyImplantSafetyActorAppearance(impEntry.safetyActor, liveEval, pl.id === selectedImplantId, Boolean(implantSafetyZonesVisibleRef.current));
                }
                if (detail && pl.id === focusId) {
                    liveClearanceListenersRef.current.forEach((listener) => {
                        try { listener({ implantId: pl.id, clearance: detail }); } catch (_) { }
                    });
                }
            });
        }

        renderCoalescerRef.current?.requestRender?.('nerve_control_point_drag');
    }, [readOnly, applyImplantActorAppearance, applyImplantSafetyActorAppearance, selectedImplantId]);

    const handleNerveControlPointDragEnd = useCallback(() => {
        if (readOnly) return;
        const committed = liveNerveCanalsRef.current;
        liveNerveCanalsRef.current = null;
        setNerveControlPointDragging(false);
        liveClearanceListenersRef.current.forEach((listener) => {
            try { listener(null); } catch (_) { }
        });
        if (Array.isArray(committed)) {
            setNerveCanals(committed);
        }
        endAnnotationInteractionQuality();
    }, [readOnly, endAnnotationInteractionQuality]);

    const handleUndoNervePoint = useCallback((canalId) => {
        if (readOnly) return;
        setNerveCanals((prev) => prev.map((canal) => (
            canal.id === canalId
                ? { ...canal, points: canal.points.slice(0, -1) }
                : canal
        )));
    }, [readOnly]);

    const handleClearNerveCanal = useCallback((canalId) => {
        if (readOnly) return;
        setNerveCanals((prev) => prev.map((canal) => (
            canal.id === canalId ? { ...canal, points: [] } : canal
        )));
        if (nerveTraceCanalIdRef.current === canalId) {
            setNerveTraceCanalId(null);
        }
    }, [readOnly]);

    const handleToggleNerveCanalVerified = useCallback((canalId) => {
        if (readOnly) return;
        setNerveCanals((current) => current.map((c) => (c.id === canalId ? { ...c, verified: !c.verified } : c)));
    }, [readOnly]);

    const handleToggleNerveCanalVisible = useCallback((canalId) => {
        if (readOnly) return;
        setNerveCanals((prev) => prev.map((canal) => (
            canal.id === canalId ? { ...canal, visible: !canal.visible } : canal
        )));
    }, [readOnly]);

    const handleChangeNerveDiameter = useCallback((canalId, nextDiameterMm) => {
        if (readOnly) return;
        const clamped = Math.max(1.5, Math.min(4.0, Number(nextDiameterMm) || 2.5));
        setNerveCanals((prev) => prev.map((canal) => (
            canal.id === canalId ? { ...canal, diameterMm: Number(clamped.toFixed(2)) } : canal
        )));
    }, [readOnly]);

    const freeRoamDragRef = useRef(null);
    const freeRoamRafRef = useRef(0);
    const freeRoamPendingClientRef = useRef(null);
    const implantClickCandidateRef = useRef(null);

    const finishFreeRoamDrag = useCallback((commit = true) => {
        if (freeRoamRafRef.current) {
            cancelAnimationFrame(freeRoamRafRef.current);
            freeRoamRafRef.current = 0;
        }
        const session = freeRoamDragRef.current;
        freeRoamDragRef.current = null;
        const pendingClient = freeRoamPendingClientRef.current;
        freeRoamPendingClientRef.current = null;
        if (!session) return;

        if (typeof session.cleanupListeners === 'function') {
            session.cleanupListeners();
        }
        try {
            containerRef.current?.releasePointerCapture?.(session.pointerId);
        } catch (_) { }

        if (session.active) {
            let finalPosition = session.lastPosition;
            if (commit && pendingClient) {
                finalPosition = computeCameraPlaneDragPosition(session.dragContext, {
                    x: pendingClient.x - session.startClient.x,
                    y: pendingClient.y - session.startClient.y,
                });
            }
            if (commit && finalPosition) {
                handleUpdateSelectedImplant(session.implantId, { position: finalPosition });
            }
            setImplantBodyDragging(false);
            handleImplantGizmoDragEnd();
            scheduleProjectionSyncRef.current?.();
        }
    }, [handleImplantGizmoDragEnd, handleUpdateSelectedImplant]);

    useEffect(() => () => {
        finishFreeRoamDrag(false);
    }, [finishFreeRoamDrag]);

    const deselectImplant = useCallback(() => {
        finishFreeRoamDrag(false);
        setSelectedImplantId(null);
        setImplantGizmoMode('translate');
        setImplantGizmoDragging(false);
        setImplantBodyDragging(false);
        endAnnotationInteractionQuality();
    }, [endAnnotationInteractionQuality, finishFreeRoamDrag]);

    const handleViewportPointerDownCapture = useCallback((event) => {
        if (event.button !== 0) return;
        if (loading || error || webglContextLost) return;
        if (
            measureMode3D
            || implantPlaceMode
            || polylineMeasureMode
            || annotateMode
            || regionCaptureMode
            || implantGizmoDragging
            || freeRoamDragRef.current
        ) {
            return;
        }
        if (isViewportUiEvent(event)) return;
        const placements = implantPlacementsRef.current;
        if (!placements?.length) return;

        const screenPt = getViewportPointerPoint(event);
        const hitId = screenPt
            ? hitTestImplantInViewport(screenPt, placements, projectWorldToViewport)
            : null;
        if (!hitId) return;

        const targetImplant = placements.find((item) => item.id === hitId);
        const ctx = vtkContextRef.current;
        const camera = ctx?.renderer?.getActiveCamera?.();
        if (!targetImplant || !camera) return;

        // Intercept before VTK RenderWindowInteractor starts an orbit drag on the canvas.
        event.preventDefault();
        event.stopPropagation();
        implantClickCandidateRef.current = null;
        if (selectedImplantId !== hitId) {
            setSelectedImplantId(hitId);
        }

        const dragContext = buildCameraPlaneDragContext({
            startPosition: targetImplant.position,
            cameraPosition: camera.getPosition?.(),
            cameraFocalPoint: camera.getFocalPoint?.(),
            cameraViewUp: camera.getViewUp?.(),
            projectWorldToViewport,
            fallbackMmPerPx: getMmPerViewportPx(viewerSize),
        });

        const session = {
            implantId: hitId,
            pointerId: event.pointerId,
            startClient: { x: event.clientX, y: event.clientY },
            dragContext,
            active: false,
            lastPosition: [...(targetImplant.position || [0, 0, 0])],
            cleanupListeners: null,
        };

        const flushMove = () => {
            freeRoamRafRef.current = 0;
            const activeSession = freeRoamDragRef.current;
            const pt = freeRoamPendingClientRef.current;
            freeRoamPendingClientRef.current = null;
            if (!activeSession || !activeSession.active || !pt) return;
            const nextPos = computeCameraPlaneDragPosition(activeSession.dragContext, {
                x: pt.x - activeSession.startClient.x,
                y: pt.y - activeSession.startClient.y,
            });
            activeSession.lastPosition = nextPos;
            handleLiveImplantTransform(activeSession.implantId, { position: nextPos }, 'translate');
        };

        const onWindowMove = (moveEvent) => {
            const activeSession = freeRoamDragRef.current;
            if (!activeSession || moveEvent.pointerId !== activeSession.pointerId) return;
            moveEvent.preventDefault();
            const dx = moveEvent.clientX - activeSession.startClient.x;
            const dy = moveEvent.clientY - activeSession.startClient.y;
            if (!activeSession.active) {
                if (Math.hypot(dx, dy) < 5) return;
                activeSession.active = true;
                setImplantBodyDragging(true);
                handleImplantGizmoDragStart();
            }
            freeRoamPendingClientRef.current = { x: moveEvent.clientX, y: moveEvent.clientY };
            if (!freeRoamRafRef.current) {
                freeRoamRafRef.current = requestAnimationFrame(flushMove);
            }
        };

        const onWindowUp = (upEvent) => {
            if (freeRoamDragRef.current && upEvent.pointerId === freeRoamDragRef.current.pointerId) {
                finishFreeRoamDrag(true);
            }
        };

        const onWindowCancel = () => {
            finishFreeRoamDrag(true);
        };

        session.cleanupListeners = () => {
            window.removeEventListener('pointermove', onWindowMove, true);
            window.removeEventListener('pointerup', onWindowUp, true);
            window.removeEventListener('pointercancel', onWindowCancel, true);
            window.removeEventListener('blur', onWindowCancel);
        };

        freeRoamDragRef.current = session;
        try {
            containerRef.current?.setPointerCapture?.(event.pointerId);
        } catch (_) { }
        window.addEventListener('pointermove', onWindowMove, true);
        window.addEventListener('pointerup', onWindowUp, true);
        window.addEventListener('pointercancel', onWindowCancel, true);
        window.addEventListener('blur', onWindowCancel);
    }, [
        annotateMode,
        error,
        finishFreeRoamDrag,
        getMmPerViewportPx,
        getViewportPointerPoint,
        handleImplantGizmoDragStart,
        handleLiveImplantTransform,
        implantGizmoDragging,
        implantPlaceMode,
        isViewportUiEvent,
        loading,
        measureMode3D,
        polylineMeasureMode,
        projectWorldToViewport,
        regionCaptureMode,
        selectedImplantId,
        viewerSize,
        webglContextLost,
    ]);

    const handleDeleteImplant = useCallback((implantId) => {
        if (readOnly) return;
        setImplantPlacements((current) => {
            setImplantHistory((h) => pushImplantSnapshot(h, current));
            return current.filter((item) => item.id !== implantId);
        });
    }, [readOnly]);

    const handleFocusImplantInMpr = useCallback((implant, target = 'center') => {
        const imageData = vtkContextRef.current?.imageData;
        if (!implant || !imageData) return;
        const focusWorld = computeImplantFocusWorldPoint(implant, target);
        const focus = computeImplantMprFocusSlices(
            implant,
            imageData.getDimensions(),
            imageData.getSpacing(),
            imageData.getOrigin(),
            target,
        );
        const targetWorld = focusWorld || focus.worldPoint;
        emitMprCrosshairSync(targetWorld);
        if (!linkedMode && typeof onSwitchToLinkedMode === 'function') {
            onSwitchToLinkedMode(targetWorld);
        }
    }, [emitMprCrosshairSync, linkedMode, onSwitchToLinkedMode]);

    const buildNerveActor = useCallback((centerline, radiusMm) => {
        if (!Array.isArray(centerline) || centerline.length < 2) return null;
        const points = new Float32Array(centerline.length * 3);
        centerline.forEach((point, index) => {
            points[index * 3] = point[0];
            points[index * 3 + 1] = point[1];
            points[index * 3 + 2] = point[2];
        });

        const lines = new Uint32Array(centerline.length + 1);
        lines[0] = centerline.length;
        for (let index = 0; index < centerline.length; index += 1) {
            lines[index + 1] = index;
        }

        const polyData = vtkPolyData.newInstance();
        polyData.getPoints().setData(points, 3);
        polyData.getLines().setData(lines, 1);

        const tube = vtkTubeFilter.newInstance({
            radius: Math.max(0.4, Number(radiusMm) || 1.2),
            numberOfSides: 18,
            capping: true,
        });
        tube.setInputData(polyData);

        const mapper = vtkMapper.newInstance();
        mapper.setInputConnection(tube.getOutputPort());
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        setOverlayResources(actor, { tube, polyData });
        actor.getProperty().setColor(...NERVE_COLOR);
        actor.getProperty().setOpacity(0.62);
        actor.getProperty().setAmbient(0.35);
        actor.getProperty().setDiffuse(0.65);
        return actor;
    }, []);

    const loadNerveOverlay = useCallback(async () => {
        const ctx = vtkContextRef.current;
        if (!ctx || nerveLoading) return;

        setNerveLoading(true);
        setNerveError(null);

        try {
            const response = await fetch(buildImagingUrl(
                `/nerve-canal/${studyKey}`,
                buildStudyAssetParams(study, { series_uid: seriesUid || undefined })
            ));
            if (!response.ok) {
                throw new Error(`Nerve canal detection failed (${response.status})`);
            }
            const payload = await response.json();
            if (!payload.detected || !payload.centerline?.length) {
                throw new Error('No mandibular canal candidate detected');
            }

            const actor = buildNerveActor(payload.centerline, payload.radius_mm);
            if (!actor) {
                throw new Error('Nerve canal geometry was empty');
            }

            if (ctx.nerveActor) {
                disposeOverlayActors(ctx.renderer, [ctx.nerveActor]);
                ctx.overlayActors = (ctx.overlayActors || []).filter((item) => item !== ctx.nerveActor);
            }

            ctx.renderer.addActor(actor);
            ctx.nerveActor = actor;
            ctx.overlayActors = [...(ctx.overlayActors || []), actor];
            applySafeCameraClippingRange(ctx.renderer, ctx.imageData);
            ctx.renderWindow.render();

            setNerveInfo(payload);
            setShowNerveOverlay(true);
        } catch (nerveOverlayError) {
            console.warn('[VolumeViewer3D] Nerve overlay failed:', nerveOverlayError);
            setNerveError(nerveOverlayError.message || 'Nerve overlay unavailable');
            setShowNerveOverlay(false);
        } finally {
            setNerveLoading(false);
        }
    }, [buildNerveActor, nerveLoading, seriesUid, study, studyKey]);

    const handleToggleNerve = useCallback(() => {
        const ctx = vtkContextRef.current;
        if (!ctx) return;

        if (showNerveOverlay) {
            ctx.nerveActor?.setVisibility(false);
            syncVolumeRenderState(ctx);
            setShowNerveOverlay(false);
            return;
        }

        if (ctx.nerveActor) {
            ctx.nerveActor.setVisibility(true);
            syncVolumeRenderState(ctx);
            setShowNerveOverlay(true);
            return;
        }

        loadNerveOverlay();
    }, [loadNerveOverlay, showNerveOverlay, syncVolumeRenderState]);

    const loadDensityHistogram = useCallback(async (options = {}) => {
        if (!studyKey) return null;
        const targetRoi = sanitizeNormalizedRoi(options.roi || densityRoi);
        setDensityLoading(true);
        setDensityError(null);

        try {
            const response = await fetch(buildImagingUrl(
                `/density-histogram/${studyKey}`,
                buildStudyAssetParams(study, {
                    series_uid: seriesUid || undefined,
                    refresh: options.refresh ? 'true' : undefined,
                    check_stale: options.refresh ? undefined : 'true',
                    ...roiToQueryParams(targetRoi),
                })
            ));
            if (!response.ok) {
                throw new Error(`Density histogram unavailable (${response.status})`);
            }
            const payload = await response.json();
            setDensityHistogram(payload);
            return payload;
        } catch (densityLoadError) {
            console.warn('[VolumeViewer3D] Density histogram failed:', densityLoadError);
            setDensityError(densityLoadError.message || 'Density histogram unavailable');
            return null;
        } finally {
            setDensityLoading(false);
        }
    }, [densityRoi, seriesUid, study, studyKey]);

    useEffect(() => {
        if (preset !== 'bone_density') return undefined;
        const timer = setTimeout(() => {
            loadDensityHistogram({ roi: densityRoi });
        }, 120);
        return () => clearTimeout(timer);
    }, [densityRoi, loadDensityHistogram, preset]);

    const handleSyncDensityRoiToSelectedImplant = useCallback(() => {
        const imageData = vtkContextRef.current?.imageData;
        const targetImplant = implantPlacements.find((item) => item.id === selectedImplantId) || implantPlacements[0];
        if (!imageData || !targetImplant) return;
        const nextRoi = computeRoiAroundImplant(
            targetImplant,
            imageData.getDimensions(),
            imageData.getSpacing(),
            imageData.getOrigin(),
            8,
        );
        setDensityRoi(nextRoi);
        setDensityRoiLabel(`Implant #${Math.max(1, implantPlacements.findIndex((i) => i.id === targetImplant.id) + 1)} (±8mm)`);
    }, [implantPlacements, selectedImplantId]);

    // ── 3D Wireframe ROI Preview Box (Sinus Air Volume / Bone Density) ──
    useEffect(() => {
        const ctx = vtkContextRef.current;
        if (!ctx?.renderer || !ctx?.imageData) return undefined;

        const showSinusBox = !loading && !error && preset === 'sinus' && showSinusPanel;
        const showDensityBox = !loading && !error && preset === 'bone_density' && showMischPanel;

        if (ctx.roiWireframeActor) {
            disposeOverlayActors(ctx.renderer, [ctx.roiWireframeActor]);
            ctx.overlayActors = (ctx.overlayActors || []).filter((a) => a !== ctx.roiWireframeActor);
            ctx.roiWireframeActor = null;
        }

        if (!showSinusBox && !showDensityBox) {
            ctx.renderWindow?.render?.();
            return undefined;
        }

        const activeRoi = showSinusBox ? sinusRoi : densityRoi;
        const world = roiToWorldBounds(
            activeRoi,
            ctx.imageData.getDimensions(),
            ctx.imageData.getSpacing(),
            ctx.imageData.getOrigin(),
        );
        const [wx0, wx1, wy0, wy1, wz0, wz1] = world.bounds;
        const source = vtkCubeSource.newInstance({
            xLength: Math.max(wx1 - wx0, 1.0),
            yLength: Math.max(wy1 - wy0, 1.0),
            zLength: Math.max(wz1 - wz0, 1.0),
            center: world.center,
        });
        const mapper = vtkMapper.newInstance();
        mapper.setInputConnection(source.getOutputPort());
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        setOverlayResources(actor, { source });
        const prop = actor.getProperty();
        // Strict wireframe prevents WebGL ForwardPass zBufferPass occlusion of cortical bone.
        prop.setRepresentationToWireframe?.();
        if (showSinusBox) {
            prop.setColor(0.22, 0.74, 0.97);
        } else {
            prop.setColor(0.98, 0.57, 0.24);
        }
        prop.setOpacity(0.75);
        prop.setAmbient(0.8);
        prop.setDiffuse(0.2);

        ctx.renderer.addActor(actor);
        ctx.roiWireframeActor = actor;
        ctx.overlayActors = [...(ctx.overlayActors || []), actor];
        applySafeCameraClippingRange(ctx.renderer, ctx.imageData);
        ctx.renderWindow.render();
        return undefined;
    }, [cacheKey, densityRoi, error, loading, preset, showMischPanel, showSinusPanel, sinusRoi]);

    const makeFallbackAIReport = useCallback((findings) => {
        const toothCount = findings?.tooth_count ?? 0;
        const density = findings?.bone_density || {};
        return [
            `Segmentasi awal mendeteksi ${toothCount} struktur gigi pada volume CBCT.`,
            `Distribusi densitas kandidat tulang: D1 ${density.d1_pct ?? 0}%, D2 ${density.d2_pct ?? 0}%, D3 ${density.d3_pct ?? 0}%, D4 ${density.d4_pct ?? 0}%.`,
            'Temuan ini bersifat pendahuluan dan harus dikonfirmasi melalui evaluasi klinis serta interpretasi radiologis.'
        ].join(' ');
    }, []);

    const generateAIReport = useCallback(async () => {
        if (!deepDentalAiEnabled || !studyKey || aiReportLoading) return;
        setAiReportLoading(true);
        setAiReportError(null);
        setAiReportOpen(true);

        try {
            const findingsResponse = await fetch(buildImagingUrl(
                `/ai-findings/${studyKey}`,
                buildStudyAssetParams(study, { series_uid: seriesUid || undefined })
            ));
            if (!findingsResponse.ok) {
                throw new Error(`AI findings unavailable (${findingsResponse.status})`);
            }
            const findings = await findingsResponse.json();
            const prompt = `Anda adalah asisten analisis radiograf dental. Buat laporan pendahuluan CBCT dalam Bahasa Indonesia, 3-4 kalimat, spesifik dan klinis.

Data:
- Teeth detected: ${findings.tooth_count}
- Volume dimensions: ${(findings.volume_dimensions || []).join('x')} voxels
- Spacing: ${(findings.spacing || []).join('x')} mm
- Density D1/D2/D3/D4: ${findings.bone_density?.d1_pct || 0}% / ${findings.bone_density?.d2_pct || 0}% / ${findings.bone_density?.d3_pct || 0}% / ${findings.bone_density?.d4_pct || 0}%
- Nerve canal: ${findings.nerve_canal?.detected ? `detected, confidence ${Math.round((findings.nerve_canal.confidence || 0) * 100)}%` : 'not detected'}
- Planned implants: ${implantPlacements.length}
- Scanner: ${metadata?.Manufacturer || 'Unknown'} ${metadata?.ManufacturerModelName || ''}

Tambahkan catatan bahwa ini bukan diagnosis final dan perlu review radiolog/dokter gigi.`;

            const token = getAccessToken();
            const aiResponse = await fetch('/api/v1/ai/chat', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({ message: prompt, context: 'cbct_report' }),
            });

            if (aiResponse.ok) {
                const aiPayload = await aiResponse.json();
                setAiReport(aiPayload.message || aiPayload.response || aiPayload.text || makeFallbackAIReport(findings));
            } else {
                setAiReport(makeFallbackAIReport(findings));
            }
        } catch (reportError) {
            console.warn('[VolumeViewer3D] AI report generation failed:', reportError);
            setAiReportError(reportError.message || 'AI report unavailable');
        } finally {
            setAiReportLoading(false);
        }
    }, [aiReportLoading, deepDentalAiEnabled, implantPlacements.length, makeFallbackAIReport, metadata, seriesUid, study, studyKey]);

    useEffect(() => {
        if (deepDentalAiEnabled && toothOverlayLoaded && !aiReport && !aiReportLoading && !aiReportError) {
            generateAIReport();
        }
    }, [aiReport, aiReportError, aiReportLoading, deepDentalAiEnabled, generateAIReport, toothOverlayLoaded]);

    const handleExportReport = useCallback(async (formValues) => {
        setExportingReport(true);
        setReportWarningMessage('');

        try {
            let screenshotDataUrl = null;
            if (formValues.includeScreenshot) {
                screenshotDataUrl = await captureViewportImage();
                if (!screenshotDataUrl) {
                    setReportWarningMessage('Screenshot could not be captured on this browser. The report will be exported without an image.');
                }
            }

            const histogram = densityHistogram || await loadDensityHistogram();
            const heatmapSummary = annotations
                .filter(a => a.metadata && a.metadata.severity && (isWorldBrushAnnotation(a) || isWorldPathAnnotation(a)))
                .map(a => {
                    let metric = '';
                    if (a.metadata.lesion_volume_mm3) metric = `${a.metadata.lesion_volume_mm3} mm³`;
                    else if (a.metadata.lesion_area_mm2) metric = `${a.metadata.lesion_area_mm2} mm²`;

                    return {
                        annotationId: a.id,
                        type: isWorldBrushAnnotation(a) ? 'brush' : 'path',
                        severity: a.metadata.severity,
                        metric,
                        findingType: a.metadata.finding_type || a.label || '',
                    };
                });

            exportPdfReport({
                clinicName,
                dentistName: formValues.dentistName,
                patientName: formValues.patientName,
                clinicalNotes: formValues.clinicalNotes,
                metadata,
                screenshotDataUrl,
                includeMetadataSummary: formValues.includeMetadataSummary,
                implantPlacements,
                densityHistogram: histogram,
                aiReport,
                annotations,
                polylineMeasurements,
                heatmapSummary,
                implantCollisionPairs: implantCollisions,
                implantBoundaryWarnings,
            });
            setReportModalOpen(false);
        } catch (reportError) {
            console.error('[VolumeViewer3D] Report export failed:', reportError);
            setReportWarningMessage(reportError.message || 'Failed to export report.');
        } finally {
            setExportingReport(false);
        }
    }, [
        aiReport,
        captureViewportImage,
        clinicName,
        densityHistogram,
        implantPlacements,
        implantCollisions,
        implantBoundaryWarnings,
        loadDensityHistogram,
        metadata,
        annotations,
        polylineMeasurements,
    ]);
    const commitPolyline = useCallback((points) => {
        if (points.length < 2) return;
        const segments = [];
        let totalDistance = 0;
        for (let i = 0; i < points.length - 1; i++) {
            const dist = distanceMm(points[i], points[i + 1]);
            segments.push({ distance: dist });
            totalDistance += dist;
        }
        const measurement = {
            id: `poly-${Date.now()}-${Math.random().toString(16).slice(2)}`,
            points,
            segments,
            totalDistance,
            label: '',
        };
        applyMeasurementChange((current) => ({
            measurements3D: current.measurements3D,
            polylineMeasurements: [...current.polylineMeasurements, measurement],
        }));
        setPolylineDraft([]);
    }, [applyMeasurementChange]);

    const placeAtCollar = useCallback((collar) => {
        if (readOnly || !implantPlaceMode || !insideImage(vtkContextRef.current?.imageData, collar)) return;
        if (!(Number(implantLength) > 0 && Number(implantDiameter) > 0)) return;
        const spec = resolveImplantSpec({
            geometryType: implantGeometryType,
            diameter: Number(implantDiameter),
            length: Number(implantLength),
            safetyMarginMm: DEFAULT_IMPLANT_SAFETY_MARGIN_MM,
        }, { fallbackGeometryType: implantGeometryType });
        const axis = implantDirectionFromAngles(0, 0);
        const anchoredCenter = computeImplantCenterFromCollarHit({
            hitWorld: collar,
            axis,
            length: spec.length,
        });
        if (!anchoredCenter) return;
        const placement = normalizeImplant({
            id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            position: anchoredCenter,
            pitchDeg: 0,
            rollDeg: 0,
            direction: axis,
            geometryType: spec.geometryType,
            diameter: spec.diameter,
            length: spec.length,
            threadPitch: spec.threadPitch,
            collarHeight: spec.collarHeight,
            safetyMargin: spec.safetyMarginMm,
            safetyMarginMm: spec.safetyMarginMm,
            brand: implantBrand,
            createdAt: new Date().toISOString(),
        });
        setImplantPlacements((current) => {
            setImplantHistory((h) => pushImplantSnapshot(h, current));
            return [...current, placement];
        });
        setSelectedImplantId(placement.id);
        setImplantPlaceMode(false);
        setImplantError(null);
        if (linkedMode) {
            emitMprCrosshairSync(collar);
        }
    }, [readOnly, implantPlaceMode, implantLength, implantDiameter, implantGeometryType, implantBrand, linkedMode, emitMprCrosshairSync]);

    React.useImperativeHandle(planningRef, () => ({
        mutate(image, action, id, value) {
            if (readOnly || !image || image !== vtkContextRef.current?.imageData || loading || error) return;
            if (action === 'place') {
                placeAtCollar(value);
                return;
            }
            if (!implantPlacements.some(item => item.id === id)) return;
            if (action === 'select') setSelectedImplantId(id);
            if (action === 'update' && insideImage(image, value?.position)) {
                handleUpdateSelectedImplant(id, {
                    position: value.position, pitchDeg: value.pitchDeg, rollDeg: value.rollDeg,
                });
            }
        },
    }));

    const handleViewportPointerDown = useCallback((event) => {
        if (isViewportUiEvent(event)) return;
        if (event.button !== 0) return;
        const ctx = vtkContextRef.current;
        if (!ctx) return;

        if (annotateMode && annotationTool === 'select') {
            const pickedAnnotationId = pickWorldAnnotationIdFromPointer(event);
            if (pickedAnnotationId) {
                event.preventDefault();
                event.stopPropagation();
                setSelectedWorldAnnotationId(pickedAnnotationId);
                setManualSegmentationError(null);
            } else {
                setSelectedWorldAnnotationId(null);
            }
            return;
        }

        if (annotateMode && annotationTool === 'brush') {
            event.preventDefault();
            event.stopPropagation();
            const point = pickSurfaceWorldPointFromPointer(event) || pickWorldPointFromPointer(event);
            if (!point) return;
            beginAnnotationInteractionQuality();
            event.currentTarget?.setPointerCapture?.(event.pointerId);
            brushPointerRef.current = { clientX: event.clientX, clientY: event.clientY };
            brushDraftCentersRef.current = [point];
            brushTraceActiveRef.current = true;
            updateBrushAnnotationCanvas(point);
            setManualSegmentationError(null);
            return;
        }

        if (annotateMode && (annotationTool === 'arrow' || annotationTool === 'circle')) {
            event.preventDefault();
            event.stopPropagation();
            const point = pickAnnotationWorldPointFromPointer(event);
            if (!point) return;
            const screenPoint = getViewportPointerPoint(event);
            beginAnnotationInteractionQuality();
            event.currentTarget?.setPointerCapture?.(event.pointerId);
            const nextDraft = {
                type: annotationTool,
                startWorld: point,
                startScreen: screenPoint,
                hoverScreen: screenPoint,
                pointerId: event.pointerId,
            };
            worldOverlayDraftRef.current = nextDraft;
            setWorldOverlayDraft(nextDraft);
            setManualSegmentationError(null);
            return;
        }

        if (annotateMode && annotationTool === 'freehand') {
            event.preventDefault();
            event.stopPropagation();
            const point = pickSurfaceWorldPointFromPointer(event) || pickWorldPointFromPointer(event);
            if (!point) return;
            beginAnnotationInteractionQuality();
            event.currentTarget?.setPointerCapture?.(event.pointerId);
            surfacePointerRef.current = { clientX: event.clientX, clientY: event.clientY };
            surfaceTraceDraftRef.current = [point];
            surfaceTraceActiveRef.current = true;
            updateSurfaceAnnotationCanvas(point);
            return;
        }

        if (!measureMode3D && !implantPlaceMode && !polylineMeasureMode && !nerveTraceCanalId) {
            if (!annotateMode && !regionCaptureMode && !implantGizmoDragging && implantPlacementsRef.current?.length > 0) {
                implantClickCandidateRef.current = {
                    pointerId: event.pointerId,
                    clientX: event.clientX,
                    clientY: event.clientY,
                };
            }
            return;
        }
        event.preventDefault();
        event.stopPropagation();

        if (nerveTraceCanalId) {
            if (readOnly) return;
            if (event.detail >= 2) {
                setNerveTraceCanalId(null);
                return;
            }
            const strictHit = pickPlanningSurfaceFromPointer(event);
            if (!strictHit) return;
            handleAppendNervePoint(nerveTraceCanalId, strictHit.world);
            if (linkedMode) emitMprCrosshairSync(strictHit.world);
            return;
        }

        if (implantPlaceMode) {
            if (readOnly) return;
            const strictHit = pickPlanningSurfaceFromPointer(event);
            if (!strictHit) return;
            placeAtCollar(strictHit.world);
            return;
        }

        const point = pickWorldPointFromPointer(event);
        if (!point) return;

        if (polylineMeasureMode) {
            if (event.detail >= 2) {
                setPolylineDraft((currentDraft) => {
                    const newDraft = [...currentDraft, point];
                    commitPolyline(newDraft);
                    return [];
                });
            } else {
                setPolylineDraft((currentDraft) => [...currentDraft, point]);
            }
            return;
        }

        if (measureMode3D) {
            const currentPoints = measurePointsRef.current;
            if (currentPoints.length === 0) {
                setMeasurePoints([point]);
            } else {
                const pointA = currentPoints[0];
                const pointB = point;
                const measurement = {
                    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
                    pointA,
                    pointB,
                    midpoint: midpoint(pointA, pointB),
                    distance: distanceMm(pointA, pointB),
                };
                applyMeasurementChange((items) => ({
                    measurements3D: [...items.measurements3D, measurement],
                    polylineMeasurements: items.polylineMeasurements,
                }));
                measureHoverPointRef.current = null;
                lastSyncedMeasureHoverPointRef.current = null;
                setMeasureHoverPoint(null);
                setMeasurePoints([]);
            }
            return;
        }
    }, [
        readOnly,
        placeAtCollar,
        annotateMode,
        annotationTool,
        beginAnnotationInteractionQuality,
        commitPolyline,
        emitMprCrosshairSync,
        handleAppendNervePoint,
        implantBrand,
        implantDiameter,
        implantGeometryType,
        implantGizmoDragging,
        implantLength,
        implantPlaceMode,
        nerveTraceCanalId,
        regionCaptureMode,
        applyMeasurementChange,
        getViewportPointerPoint,
        isViewportUiEvent,
        linkedMode,
        measureMode3D,
        pickAnnotationWorldPointFromPointer,
        pickPlanningSurfaceFromPointer,
        pickWorldAnnotationIdFromPointer,
        pickSurfaceWorldPointFromPointer,
        pickWorldPointFromPointer,
        polylineMeasureMode,
        updateBrushAnnotationCanvas,
        updateSurfaceAnnotationCanvas,
    ]);

    const processBrushPointerMove = useCallback((pointerSample = null) => {
        brushMoveRafRef.current = 0;
        const pointer = pointerSample || brushPointerRef.current;
        if (!pointer || !brushTraceActiveRef.current || !(annotateMode && annotationTool === 'brush')) return;

        const now = performance.now();
        const throttleMs = Math.max(16, Math.min(100, lastPickDurationRef.current * 1.5));
        if (now - lastBrushRenderRef.current < throttleMs) {
            brushInputSchedulerRef.current?.push(pointer, processBrushPointerMove);
            return;
        }
        lastBrushRenderRef.current = now;

        const pickStart = performance.now();
        const point = pickSurfaceWorldPointFromPointer(pointer) || pickWorldPointFromPointer(pointer);
        lastPickDurationRef.current = performance.now() - pickStart;
        if (!point) return;

        const activeDraft = brushDraftCentersRef.current;
        const lastPoint = activeDraft[activeDraft.length - 1];
        const minStepMm = Math.max((brushRadiusMm || BRUSH_RADIUS_DEFAULT_MM) * 0.45, getAverageSpacing(vtkContextRef.current?.imageData) * 0.8);
        if (!lastPoint || distanceMm(lastPoint, point) >= minStepMm) {
            brushDraftCentersRef.current = [...activeDraft, point];
        }
        updateBrushAnnotationCanvas(point);
    }, [annotateMode, annotationTool, brushRadiusMm, pickSurfaceWorldPointFromPointer, pickWorldPointFromPointer, updateBrushAnnotationCanvas]);

    const processSurfacePointerMove = useCallback((pointerSample = null) => {
        surfaceMoveRafRef.current = 0;
        const pointer = pointerSample || surfacePointerRef.current;
        if (!pointer || !surfaceTraceActiveRef.current || !(annotateMode && annotationTool === 'freehand')) return;

        const point = pickSurfaceWorldPointFromPointer(pointer) || pickWorldPointFromPointer(pointer);
        if (!point) return;

        const activeDraft = surfaceTraceDraftRef.current;
        const lastPoint = activeDraft[activeDraft.length - 1];
        const minStepMm = Math.max(SURFACE_TRACE_MIN_STEP_MM, getAverageSpacing(vtkContextRef.current?.imageData));
        if (!lastPoint || distanceMm(lastPoint, point) >= minStepMm) {
            surfaceTraceDraftRef.current = [...activeDraft, point];
        }
        updateSurfaceAnnotationCanvas(point);
    }, [annotateMode, annotationTool, pickSurfaceWorldPointFromPointer, pickWorldPointFromPointer, updateSurfaceAnnotationCanvas]);

    const processMeasurementPointerMove = useCallback((pointerSample = null) => {
        const pointer = pointerSample || measurementPointerRef.current;
        if (!pointer || (!measureMode3D && !polylineMeasureMode)) return;

        const now = performance.now();
        const throttleMs = Math.max(16, Math.min(66, lastMeasurePickDurationRef.current * 1.5));
        if (now - lastMeasurePickTimeRef.current < throttleMs) {
            measurementInputSchedulerRef.current?.push(pointer, processMeasurementPointerMove);
            return;
        }
        lastMeasurePickTimeRef.current = now;

        const pickStart = performance.now();
        const point = pickWorldPointFromPointer(pointer);
        lastMeasurePickDurationRef.current = performance.now() - pickStart;
        measureHoverPointRef.current = point ? [...point] : null;
    }, [measureMode3D, pickWorldPointFromPointer, polylineMeasureMode]);

    const processWorldOverlayDraftPointerMove = useCallback((screenPointSample = null) => {
        const screenPoint = screenPointSample || overlayDraftPointerRef.current;
        if (!screenPoint) return;
        const now = performance.now();
        if (now - overlayDraftLastSetRef.current < 33) return; // 30fps gate
        overlayDraftLastSetRef.current = now;
        setWorldOverlayDraft((current) => {
            if (!current?.startWorld) return current;
            if (current.hoverScreen && Math.hypot(current.hoverScreen.x - screenPoint.x, current.hoverScreen.y - screenPoint.y) < 1.5) {
                return current;
            }
            const updated = { ...current, hoverScreen: screenPoint };
            worldOverlayDraftRef.current = updated;
            return updated;
        });
    }, []);

    const handleViewportPointerMove = useCallback((event) => {
        if (!brushTraceActiveRef.current && !surfaceTraceActiveRef.current && isViewportUiEvent(event)) return;
        if (brushTraceActiveRef.current && annotateMode && annotationTool === 'brush') {
            event.preventDefault();
            event.stopPropagation();
            brushPointerRef.current = { clientX: event.clientX, clientY: event.clientY };
            brushInputSchedulerRef.current?.push(brushPointerRef.current, processBrushPointerMove);
            return;
        }

        if (surfaceTraceActiveRef.current && annotateMode && annotationTool === 'freehand') {
            event.preventDefault();
            event.stopPropagation();
            surfacePointerRef.current = { clientX: event.clientX, clientY: event.clientY };
            surfaceInputSchedulerRef.current?.push(surfacePointerRef.current, processSurfacePointerMove);
            return;
        }

        if (annotateMode && (annotationTool === 'arrow' || annotationTool === 'circle') && worldOverlayDraft?.startWorld) {
            event.preventDefault();
            event.stopPropagation();
            const screenPoint = getViewportPointerPoint(event);
            if (!screenPoint) return;
            overlayDraftPointerRef.current = screenPoint;
            overlayDraftInputSchedulerRef.current?.push(screenPoint, processWorldOverlayDraftPointerMove);
            return;
        }

        if (
            mprSyncEnabled
            && !annotateMode
            && !measureMode3D
            && !implantPlaceMode
            && (event.buttons & 1)
        ) {
            event.preventDefault();
            event.stopPropagation();
            mprSyncPointerRef.current = { clientX: event.clientX, clientY: event.clientY };
            if (!mprSyncMoveRafRef.current) {
                mprSyncMoveRafRef.current = requestAnimationFrame(processMprSyncPointerMove);
            }
            return;
        }

        if (!measureMode3D && !polylineMeasureMode) return;
        event.preventDefault();
        event.stopPropagation();
        measurementPointerRef.current = { clientX: event.clientX, clientY: event.clientY };
        measurementInputSchedulerRef.current?.push(measurementPointerRef.current, processMeasurementPointerMove);
    }, [annotateMode, annotationTool, getViewportPointerPoint, implantPlaceMode, isViewportUiEvent, measureMode3D, mprSyncEnabled, polylineMeasureMode, processBrushPointerMove, processMeasurementPointerMove, processMprSyncPointerMove, processSurfacePointerMove, processWorldOverlayDraftPointerMove, worldOverlayDraft]);

    const handleViewportPointerUp = useCallback((event) => {
        const clickCandidate = implantClickCandidateRef.current;
        implantClickCandidateRef.current = null;
        if (!brushTraceActiveRef.current && !surfaceTraceActiveRef.current && !worldOverlayDraft?.startWorld && isViewportUiEvent(event)) return;

        if (
            clickCandidate
            && clickCandidate.pointerId === event.pointerId
            && !brushTraceActiveRef.current
            && !surfaceTraceActiveRef.current
            && !worldOverlayDraft?.startWorld
            && !measureMode3D
            && !implantPlaceMode
            && !polylineMeasureMode
            && !annotateMode
            && !regionCaptureMode
            && !implantGizmoDragging
            && isShortViewportClick(clickCandidate, event, 5)
        ) {
            const screenPt = getViewportPointerPoint(event);
            const hitImplantId = screenPt
                ? hitTestImplantInViewport(screenPt, implantPlacementsRef.current, projectWorldToViewport)
                : null;
            if (hitImplantId) {
                setSelectedImplantId(hitImplantId);
            } else if (selectedImplantId !== null) {
                deselectImplant();
            }
            return;
        }
        if (brushTraceActiveRef.current && annotateMode && annotationTool === 'brush') {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget?.releasePointerCapture?.(event.pointerId);
            brushTraceActiveRef.current = false;
            brushPointerRef.current = null;
            brushInputSchedulerRef.current?.cancel?.();
            endAnnotationInteractionQuality();

            const releasePoint = pickSurfaceWorldPointFromPointer(event) || pickWorldPointFromPointer(event);
            const rawCenters = [...brushDraftCentersRef.current];
            const minStepMm = Math.max((brushRadiusMm || BRUSH_RADIUS_DEFAULT_MM) * 0.45, getAverageSpacing(vtkContextRef.current?.imageData) * 0.8);
            if (releasePoint && (!rawCenters.length || distanceMm(rawCenters[rawCenters.length - 1], releasePoint) >= minStepMm)) {
                rawCenters.push(releasePoint);
            }

            const simplifiedCenters = simplifyWorldPoints(rawCenters, minStepMm);
            brushDraftCentersRef.current = [];
            annotationCanvasRef.current?.update({
                brushPath: [],
                brushRadius: 0,
                brushActive: false,
            });

            if (simplifiedCenters.length < 1) return;

            applyBrushStrokeToAnnotations(simplifiedCenters);
            return;
        }

        if (annotateMode && (annotationTool === 'arrow' || annotationTool === 'circle') && worldOverlayDraft?.startWorld) {
            event.preventDefault();
            event.stopPropagation();
            try { event.currentTarget?.releasePointerCapture?.(event.pointerId); } catch (_) { }
            overlayDraftInputSchedulerRef.current?.cancel?.();
            overlayDraftPointerRef.current = null;
            endAnnotationInteractionQuality();

            const releasePoint = pickAnnotationWorldPointFromPointer(event) || worldOverlayDraft.startWorld;
            const releaseScreen = getViewportPointerPoint(event) || worldOverlayDraft.hoverScreen || worldOverlayDraft.startScreen;
            const dragPx = Math.hypot(
                (releaseScreen?.x ?? 0) - (worldOverlayDraft.startScreen?.x ?? 0),
                (releaseScreen?.y ?? 0) - (worldOverlayDraft.startScreen?.y ?? 0)
            );
            if (dragPx < 6) {
                worldOverlayDraftRef.current = null;
                setWorldOverlayDraft(null);
                return;
            }

            const annotationStartWorld = worldOverlayDraft.startWorld;
            let annotationEndWorld = null;

            const ctx = vtkContextRef.current;
            const camera = ctx?.renderer?.getActiveCamera?.();
            const anchorScreen = projectWorldToViewportCached(annotationStartWorld) || worldOverlayDraft.startScreen;
            if (camera && isWorldPoint3D(annotationStartWorld)) {
                const vpn = camera.getViewPlaneNormal?.() || [0, 0, 1];
                const vup = camera.getViewUp?.() || [0, 1, 0];
                const rx = (vup[1] * vpn[2]) - (vup[2] * vpn[1]);
                const ry = (vup[2] * vpn[0]) - (vup[0] * vpn[2]);
                const rz = (vup[0] * vpn[1]) - (vup[1] * vpn[0]);
                const rLen = Math.hypot(rx, ry, rz) || 1;
                const upLen = Math.hypot(vup[0], vup[1], vup[2]) || 1;
                const rNorm = [rx / rLen, ry / rLen, rz / rLen];
                const upNorm = [vup[0] / upLen, vup[1] / upLen, vup[2] / upLen];

                const offset1mm = [
                    annotationStartWorld[0] + rNorm[0],
                    annotationStartWorld[1] + rNorm[1],
                    annotationStartWorld[2] + rNorm[2],
                ];
                const screenOffset1mm = projectWorldToViewportCached(offset1mm);
                const pxPerMm = screenOffset1mm && anchorScreen
                    ? Math.hypot(screenOffset1mm.x - anchorScreen.x, screenOffset1mm.y - anchorScreen.y)
                    : 1;
                const scale = pxPerMm > 0.01 ? 1 / pxPerMm : 0.2;

                const dxPx = (releaseScreen?.x ?? 0) - (anchorScreen?.x ?? 0);
                const dyPx = (releaseScreen?.y ?? 0) - (anchorScreen?.y ?? 0);

                annotationEndWorld = [
                    annotationStartWorld[0] + (rNorm[0] * dxPx * scale) - (upNorm[0] * dyPx * scale),
                    annotationStartWorld[1] + (rNorm[1] * dxPx * scale) - (upNorm[1] * dyPx * scale),
                    annotationStartWorld[2] + (rNorm[2] * dxPx * scale) - (upNorm[2] * dyPx * scale),
                ];
            } else {
                annotationEndWorld = [
                    annotationStartWorld[0] + 5,
                    annotationStartWorld[1] + 5,
                    annotationStartWorld[2],
                ];
            }

            const annotationStartScreen = anchorScreen;
            const annotationEndScreen = releaseScreen;

            const nextAnnotation = buildWorldOverlayAnnotation({
                type: annotationTool,
                startWorld: annotationStartWorld,
                endWorld: annotationEndWorld,
                startScreen: annotationStartScreen,
                endScreen: annotationEndScreen,
                color: activeAnnotationColor || ANNOTATION_COLORS[annotationTool],
            });

            worldOverlayDraftRef.current = null;
            setWorldOverlayDraft(null);
            if (!nextAnnotation) {
                return;
            }

            pushAnnotationChange((current) => [...current, nextAnnotation]);
            setManualSegmentationError(null);
            return;
        }

        if (!surfaceTraceActiveRef.current || !annotateMode || annotationTool !== 'freehand') return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget?.releasePointerCapture?.(event.pointerId);
        surfaceTraceActiveRef.current = false;
        surfacePointerRef.current = null;
        surfaceInputSchedulerRef.current?.cancel?.();
        endAnnotationInteractionQuality();

        const releasePoint = pickSurfaceWorldPointFromPointer(event) || pickWorldPointFromPointer(event);
        const rawPath = [...surfaceTraceDraftRef.current];
        if (releasePoint && (!rawPath.length || distanceMm(rawPath[rawPath.length - 1], releasePoint) >= Math.max(SURFACE_TRACE_MIN_STEP_MM, getAverageSpacing(vtkContextRef.current?.imageData)))) {
            rawPath.push(releasePoint);
        }

        const firstWorldPoint = rawPath[0];
        const firstScreen = projectWorldToViewportCached(firstWorldPoint);
        const releaseScreen2 = releasePoint
            ? projectWorldToViewportCached(releasePoint)
            : projectWorldToViewportCached(rawPath[rawPath.length - 1]);
        if (
            firstWorldPoint
            && firstScreen
            && releaseScreen2
            && rawPath.length >= 6
            && Math.hypot(firstScreen.x - releaseScreen2.x, firstScreen.y - releaseScreen2.y) < 20
        ) {
            rawPath.push(firstWorldPoint);
        }

        const simplifiedPath = simplifyWorldPath(rawPath, Math.max(SURFACE_TRACE_MIN_STEP_MM, getAverageSpacing(vtkContextRef.current?.imageData)));
        surfaceTraceDraftRef.current = [];
        annotationCanvasRef.current?.update({
            tracePath: [],
            traceSnapToClose: false,
        });

        if (simplifiedPath.length < 3) return;

        const areaMm2 = computeWorldPolygonAreaMm2(simplifiedPath);
        const cameraState = captureCurrentCameraState();
        const surfaceAnchor = buildAnnotationSurfaceAnchor(simplifiedPath[0], {
            confidence: 0.78,
        });
        const nextAnnotation = {
            id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            type: 'region',
            color: activeAnnotationColor || '#E24B4A',
            coordinates: {
                world_path: simplifiedPath.map((point) => point.map((value) => Number(value.toFixed(3)))),
                closed: true,
                ...(surfaceAnchor ? {
                    surface_anchor: surfaceAnchor,
                    surface_point: surfaceAnchor.surface_point,
                } : {}),
            },
            viewer_type: '3d',
            series_uid: seriesUid,
            metadata: {
                source_width: viewerSize.width,
                source_height: viewerSize.height,
                camera_state: cameraState,
                anchor_mode: 'surface_world',
                segmentation_mode: '3d_surface_trace',
                world_point_count: simplifiedPath.length,
                lesion_area_mm2: Number(areaMm2.toFixed(2)),
                ...(surfaceAnchor?.placement_confidence ? {
                    placement_confidence: surfaceAnchor.placement_confidence,
                } : {}),
                finding_type: 'other',
                severity: 'S1',
            },
        };

        pushAnnotationChange((current) => [...current, nextAnnotation]);
    }, [activeAnnotationColor, annotateMode, annotationTool, applyBrushStrokeToAnnotations, brushRadiusMm, buildAnnotationSurfaceAnchor, buildWorldOverlayAnnotation, deselectImplant, endAnnotationInteractionQuality, getViewportPointerPoint, implantGizmoDragging, implantPlaceMode, isViewportUiEvent, measureMode3D, pickAnnotationWorldPointFromPointer, pickSurfaceWorldPointFromPointer, pickWorldPointFromPointer, polylineMeasureMode, projectWorldToViewport, projectWorldToViewportCached, pushAnnotationChange, regionCaptureMode, selectedImplantId, worldOverlayDraft]);

    const handleViewportPointerCancel = useCallback((event) => {
        implantClickCandidateRef.current = null;
        const hadActiveDraft = brushTraceActiveRef.current
            || surfaceTraceActiveRef.current
            || Boolean(worldOverlayDraft?.startWorld);
        if (!hadActiveDraft) return;

        event?.preventDefault?.();
        event?.stopPropagation?.();
        try { event?.currentTarget?.releasePointerCapture?.(event.pointerId); } catch (_) { }

        brushTraceActiveRef.current = false;
        brushDraftCentersRef.current = [];
        brushPointerRef.current = null;
        brushInputSchedulerRef.current?.cancel?.();

        surfaceTraceActiveRef.current = false;
        surfaceTraceDraftRef.current = [];
        surfacePointerRef.current = null;
        surfaceInputSchedulerRef.current?.cancel?.();

        if (worldOverlayDraft?.startWorld) {
            setWorldOverlayDraft(null);
        }
        overlayDraftInputSchedulerRef.current?.cancel?.();
        overlayDraftPointerRef.current = null;

        annotationCanvasRef.current?.clear();
        endAnnotationInteractionQuality();
    }, [endAnnotationInteractionQuality, worldOverlayDraft]);

    const handleViewportPointerLeave = useCallback(() => {
        measureHoverPointRef.current = null;
        lastSyncedMeasureHoverPointRef.current = null;
        measurementPointerRef.current = null;
        measurementInputSchedulerRef.current?.cancel?.();
        overlayDraftInputSchedulerRef.current?.cancel?.();
        overlayDraftPointerRef.current = null;
        if (!brushTraceActiveRef.current) {
            brushInputSchedulerRef.current?.cancel?.();
            annotationCanvasRef.current?.update({
                brushPath: [],
                brushRadius: 0,
                brushActive: false,
            });
        }
        if (!surfaceTraceActiveRef.current) {
            surfaceInputSchedulerRef.current?.cancel?.();
            annotationCanvasRef.current?.update({
                tracePath: [],
                traceSnapToClose: false,
            });
        }
    }, []);

    const handleViewportClick = useCallback((event) => {
        if (isViewportUiEvent(event)) return;
        if (annotateMode && annotationTool === 'text') {
            event.preventDefault();
            event.stopPropagation();
            const point = pickAnnotationWorldPointFromPointer(event);
            const screenPoint = point ? projectWorldToViewportCached(point) : null;
            if (!point || !screenPoint) return;
            setTextDraft3D({
                worldPoint: point,
                screenPoint,
                text: '',
            });
            return;
        }
        // Pointer down already resolved the strict hit. Never repick a trace click at another depth.
        if (nerveTraceCanalId) {
            if (event.detail >= 2) setNerveTraceCanalId(null);
            return;
        }
        if (measureMode3D || implantPlaceMode || annotateMode) return;
        if (mprSyncEnabled) {
            const point = pickSurfaceWorldPointFromPointer(event) || pickWorldPointFromPointer(event);
            if (point) emitMprCrosshairSync(point);
            return;
        }
        if (!linkedMode || typeof onSurfaceClick !== 'function') return;
        const point = pickWorldPointFromPointer(event);
        if (point) {
            onSurfaceClick(point);
        }
    }, [annotateMode, annotationTool, emitMprCrosshairSync, implantPlaceMode, isViewportUiEvent, linkedMode, measureMode3D, mprSyncEnabled, nerveTraceCanalId, onSurfaceClick, pickAnnotationWorldPointFromPointer, pickSurfaceWorldPointFromPointer, pickWorldPointFromPointer, projectWorldToViewportCached]);

    const commitTextDraft3D = useCallback((value) => {
        if (!textDraft3D?.worldPoint) {
            setTextDraft3D(null);
            return;
        }

        const rawText = typeof value === 'string' ? value : (textDraft3D.text ?? textDraft3D.value ?? '');
        const trimmed = String(rawText || '').trim();
        if (trimmed) {
            const nextAnnotation = buildWorldOverlayAnnotation({
                type: 'text',
                worldPoint: textDraft3D.worldPoint,
                label: trimmed,
                color: activeAnnotationColor || ANNOTATION_COLORS.text,
            });
            if (nextAnnotation) {
                pushAnnotationChange((current) => [...current, nextAnnotation]);
            }
        }

        setTextDraft3D(null);
    }, [activeAnnotationColor, buildWorldOverlayAnnotation, pushAnnotationChange, textDraft3D]);

    const activateExclusiveTool = useCallback((targetTool, forceActive = null) => {
        if (targetTool === 'annotate' && study?.readOnly) {
            return;
        }
        const next = resolveExclusiveToolState({
            clippingMode,
            measureMode3D,
            polylineMeasureMode,
            annotateMode,
            implantPlaceMode,
            mprSyncEnabled,
        }, targetTool, forceActive);

        setClippingMode(next.clippingMode);
        setMeasureMode3D(next.measureMode3D);
        setPolylineMeasureMode(next.polylineMeasureMode);
        setAnnotateMode(next.annotateMode);
        setImplantPlaceMode(next.implantPlaceMode);
        setMprSyncEnabled(next.mprSyncEnabled);
        if (targetTool !== 'none') {
            setNerveTraceCanalId(null);
        }
        if (next.implantPlaceMode) {
            setSelectedImplantId(null);
            setImplantGizmoDragging(false);
        }

        if (next.clearMeasureDraft) {
            setMeasurePoints([]);
            measureHoverPointRef.current = null;
            lastSyncedMeasureHoverPointRef.current = null;
            setMeasureHoverPoint(null);
            measurementInputSchedulerRef.current?.cancel?.();
        }
        if (next.clearPolylineDraft) {
            setPolylineDraft([]);
        }
        if (next.clearAnnotateDraft) {
            brushTraceActiveRef.current = false;
            brushDraftCentersRef.current = [];
            brushPointerRef.current = null;
            brushInputSchedulerRef.current?.cancel?.();
            surfaceTraceActiveRef.current = false;
            surfaceTraceDraftRef.current = [];
            surfacePointerRef.current = null;
            surfaceInputSchedulerRef.current?.cancel?.();
            worldOverlayDraftRef.current = null;
            setWorldOverlayDraft(null);
            setTextDraft3D(null);
            annotationCanvasRef.current?.clear?.();
            endAnnotationInteractionQuality();
        }

        syncVolumeRenderState(vtkContextRef.current);
    }, [
        annotateMode,
        clippingMode,
        endAnnotationInteractionQuality,
        implantPlaceMode,
        measureMode3D,
        mprSyncEnabled,
        polylineMeasureMode,
        study?.readOnly,
        syncVolumeRenderState,
    ]);

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (isEditableEventTarget(event.target, document.activeElement)) return;
            const viewerFocused = wrapperRef.current?.contains(document.activeElement);
            if (document.activeElement !== document.body && !viewerFocused) return;

            const key = event.key.toLowerCase();
            if ((event.metaKey || event.ctrlKey) && key === 'z') {
                event.preventDefault();
                if (event.shiftKey) {
                    handleRedo();
                } else {
                    handleUndo();
                }
                return;
            }
            if (annotateMode) {
                if (annotationTool === 'brush' && (key === '[' || key === '-')) {
                    event.preventDefault();
                    setBrushRadiusMm((radius) => Math.max(BRUSH_RADIUS_MIN_MM, Number((radius - 0.2).toFixed(1))));
                    return;
                }
                if (annotationTool === 'brush' && (key === ']' || key === '=')) {
                    event.preventDefault();
                    setBrushRadiusMm((radius) => Math.min(BRUSH_RADIUS_MAX_MM, Number((radius + 0.2).toFixed(1))));
                    return;
                }
                if (key === 'a') {
                    event.preventDefault();
                    setAnnotationTool('arrow');
                    return;
                }
                if (key === 'c') {
                    event.preventDefault();
                    setAnnotationTool('circle');
                    return;
                }
                if (key === 's') {
                    event.preventDefault();
                    setAnnotationTool('select');
                    return;
                }
                if (key === 'p') {
                    event.preventDefault();
                    setAnnotationTool('freehand');
                    return;
                }
                if (key === 'k') {
                    event.preventDefault();
                    setAnnotationTool('brush');
                    return;
                }
                if (key === 'l') {
                    event.preventDefault();
                    setAnnotationTool('text');
                    return;
                }
                if (key === 'z' && !event.shiftKey) {
                    event.preventDefault();
                    handleUndo();
                    return;
                }
                if (key === 'z' && event.shiftKey) {
                    event.preventDefault();
                    handleRedo();
                    return;
                }
                if (key === 'escape') {
                    event.preventDefault();
                    activateExclusiveTool('none');
                    return;
                }
            }
            if (nerveTraceCanalId && (key === 'enter' || key === 'escape')) {
                event.preventDefault();
                setNerveTraceCanalId(null);
                return;
            }
            if ((measureMode3D || clippingMode || implantPlaceMode || mprSyncEnabled) && key === 'escape') {
                event.preventDefault();
                activateExclusiveTool('none');
                return;
            }
            if (selectedImplantId !== null && key === 'escape') {
                event.preventDefault();
                deselectImplant();
                return;
            }
            if (polylineMeasureMode) {
                if (key === 'escape') {
                    event.preventDefault();
                    activateExclusiveTool('none');
                    return;
                }
                if (key === 'enter') {
                    event.preventDefault();
                    setPolylineDraft((currentDraft) => {
                        if (currentDraft.length >= 2) {
                            commitPolyline(currentDraft);
                        }
                        return [];
                    });
                    return;
                }
            }
            if (key === 'b') {
                event.preventDefault();
                changePreset('solid_cortical_bone');
            } else if (key === 't') {
                event.preventDefault();
                changePreset('soft_tissue');
            } else if (key === 'm') {
                event.preventDefault();
                changePreset('mip');
            } else if (key === 'x') {
                event.preventDefault();
                changePreset('xray');
            } else if (key === 'n') {
                event.preventDefault();
                changePreset('sinus');
            } else if (key === 'd') {
                event.preventDefault();
                changePreset('bone_density');
            } else if (key === 'r') {
                event.preventDefault();
                setAutoRotate((current) => !current);
            } else if (key === 'f') {
                event.preventDefault();
                toggleFullscreen();
            } else if (key === 's' && !study?.readOnly && !loading && !error) {
                event.preventDefault();
                activateExclusiveTool('none');
                setRegionCaptureMode((current) => !current);
            } else if (event.code === 'Space') {
                event.preventDefault();
                resetCamera();
            } else if (key === 'i' && (preset === 'mip' || preset === 'xray')) {
                event.preventDefault();
                toggleInvert();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [activateExclusiveTool, annotateMode, annotationTool, changePreset, clippingMode, deselectImplant, handleRedo, handleUndo, implantPlaceMode, measureMode3D, mprSyncEnabled, nerveTraceCanalId, polylineMeasureMode, commitPolyline, preset, resetCamera, selectedImplantId, toggleFullscreen, toggleInvert]);

    // ═══════════════════════════════════════════════════════════════════
    // Render
    // ═══════════════════════════════════════════════════════════════════
    const isMipOrXray = preset === 'mip' || preset === 'xray';
    const canSaveSessions = Boolean((annotations.length > 0 || measurementCount > 0) && !study?.readOnly);
    const canUndoChanges = annotationHistoryRef.current.length > 0 || measurementHistoryRef.current.length > 0;
    const canRedoChanges = annotationRedoRef.current.length > 0 || measurementRedoRef.current.length > 0;
    const canUndoMeasurement = measurementHistoryRef.current.length > 0;
    const canRedoMeasurement = measurementRedoRef.current.length > 0;
    const measurementLabels = useMemo(() => {
        const p2pLabels = measurements3D.map((measurement) => ({
            id: measurement.id,
            sourceId: measurement.id,
            sourceType: 'distance_3d',
            distance: measurement.distance,
            label: measurement.label || '',
            worldPoint: measurement.midpoint || (measurement.pointA && measurement.pointB ? midpoint(measurement.pointA, measurement.pointB) : null),
            labelOffset: normalizeScreenOffsetPx(measurement.labelOffset),
            draggable: true,
        }));

        const polylineLabels = polylineMeasurements.flatMap((poly) => {
            if (!poly.points || poly.points.length < 2) return [];
            const labels = [];
            for (let i = 0; i < poly.points.length - 1; i++) {
                const segmentValue = poly.segments?.[i];
                const segmentDistance = typeof segmentValue === 'number'
                    ? segmentValue
                    : Number(segmentValue?.distance);
                const safeDistance = Number.isFinite(segmentDistance)
                    ? segmentDistance
                    : distanceMm(poly.points[i], poly.points[i + 1]);
                labels.push({
                    id: `${poly.id}-seg-${i}`,
                    sourceId: null,
                    sourceType: 'polyline_3d_segment',
                    distance: safeDistance,
                    label: `${safeDistance.toFixed(2)} mm`,
                    worldPoint: midpoint(poly.points[i], poly.points[i + 1]),
                    labelOffset: { x: 0, y: 0 },
                    draggable: false,
                });
            }
            labels.push({
                id: `${poly.id}-total`,
                sourceId: poly.id,
                sourceType: 'polyline_3d',
                distance: poly.totalDistance,
                label: poly.label || '',
                isTotal: true,
                worldPoint: poly.points[poly.points.length - 1],
                labelOffset: normalizeScreenOffsetPx(poly.labelOffset),
                draggable: true,
            });
            return labels;
        });

        return [...p2pLabels, ...polylineLabels];
    }, [measurements3D, polylineMeasurements]);

    useEffect(() => {
        measurementLabelsRef.current = measurementLabels;
    }, [measurementLabels]);

    const measurementProjectionKey = useMemo(
        () => getStableCameraProjectionKey(),
        [getStableCameraProjectionKey, projectionTick]
    );

    const updateMeasurementLabelPositions = useCallback(({ force = false, useCache = true } = {}) => {
        const labels = measurementLabelsRef.current || [];
        const projectionKey = getStableCameraProjectionKey();
        const signature = labels.map((measurement) => `${measurement.id}:${measurement.label || ''}:${Number(measurement.distance || 0).toFixed(2)}`).join('|');
        if (
            !force
            && measurementLabelProjectionKeyRef.current === projectionKey
            && measurementLabelSignatureRef.current === signature
        ) {
            return;
        }

        const nextPositions = new Map();
        const projector = useCache ? projectWorldToViewportCached : projectWorldToViewport;
        labels.forEach((measurement) => {
            const screen = projector(measurement.worldPoint);
            if (screen) {
                nextPositions.set(measurement.id, screen);
            }
        });
        measurementLabelStoreRef.current.setPositions(nextPositions);
        measurementLabelProjectionKeyRef.current = projectionKey;
        measurementLabelSignatureRef.current = signature;
    }, [getStableCameraProjectionKey, projectWorldToViewport, projectWorldToViewportCached]);

    useEffect(() => {
        updateMeasurementLabelPositionsRef.current = () => updateMeasurementLabelPositions({ force: true, useCache: false });
    }, [updateMeasurementLabelPositions]);

    useEffect(() => {
        updateMeasurementLabelPositions();
    }, [measurementLabels, measurementProjectionKey, updateMeasurementLabelPositions]);

    const measurementScreenOverlays = useMemo(() => {
        const pointOverlays = measurements3D.map((measurement) => {
            const startScreen = projectWorldToViewportCached(measurement.pointA);
            const endScreen = projectWorldToViewportCached(measurement.pointB);
            if (!startScreen || !endScreen) return null;
            return {
                id: measurement.id,
                type: 'line',
                startScreen,
                endScreen,
                color: measurement.color || 'rgba(29, 158, 117, 0.92)',
            };
        }).filter(Boolean);

        const polylineOverlays = polylineMeasurements.map((measurement) => {
            const screenPoints = (measurement.points || []).map((point) => projectWorldToViewportCached(point));
            if (screenPoints.length < 2 || screenPoints.some((point) => !point)) return null;
            return {
                id: measurement.id,
                type: 'polyline',
                points: screenPoints,
                color: measurement.color || 'rgba(29, 158, 117, 0.92)',
            };
        }).filter(Boolean);

        return [...pointOverlays, ...polylineOverlays];
    }, [measurements3D, polylineMeasurements, projectWorldToViewportCached, projectionTick, measurementRevision]);

    const measurementPreview = useMemo(() => {
        if (measureMode3D && measurePoints.length === 1 && measureHoverPoint) {
            const startPoint = measurePoints[0];
            const endPoint = measureHoverPoint;
            const startScreen = projectWorldToViewportCached(startPoint);
            const endScreen = projectWorldToViewportCached(endPoint);
            const midpointScreen = projectWorldToViewportCached(midpoint(startPoint, endPoint));
            if (!startScreen || !endScreen || !midpointScreen) return null;
            return {
                startScreen,
                endScreen,
                midpointScreen,
                distance: distanceMm(startPoint, endPoint),
            };
        }
        if (polylineMeasureMode && polylineDraft.length > 0 && measureHoverPoint) {
            const lastPoint = polylineDraft[polylineDraft.length - 1];
            const endPoint = measureHoverPoint;
            const startScreen = projectWorldToViewportCached(lastPoint);
            const endScreen = projectWorldToViewportCached(endPoint);
            const midpointScreen = projectWorldToViewportCached(midpoint(lastPoint, endPoint));
            if (!startScreen || !endScreen || !midpointScreen) return null;
            return {
                startScreen,
                endScreen,
                midpointScreen,
                distance: distanceMm(lastPoint, endPoint),
            };
        }
        return null;
    }, [measureHoverPoint, measureMode3D, measurePoints, polylineMeasureMode, polylineDraft, measurementRevision, projectWorldToViewportCached, projectionTick]);
    const onRenameMeasurement = useCallback((id, newLabel) => {
        applyMeasurementChange((current) => ({
            measurements3D: current.measurements3D.map((m) => m.id === id ? { ...m, label: newLabel } : m),
            polylineMeasurements: current.polylineMeasurements.map((p) => p.id === id ? { ...p, label: newLabel } : p),
        }));
    }, [applyMeasurementChange]);

    const onMoveMeasurementLabel = useCallback((id, nextOffset) => {
        if (!id) return;
        const labelOffset = normalizeScreenOffsetPx(nextOffset);
        applyMeasurementChange((current) => ({
            measurements3D: current.measurements3D.map((measurement) => (
                measurement.id === id ? { ...measurement, labelOffset } : measurement
            )),
            polylineMeasurements: current.polylineMeasurements.map((measurement) => (
                measurement.id === id ? { ...measurement, labelOffset } : measurement
            )),
        }));
    }, [applyMeasurementChange]);

    const projectedWorldOverlayAnnotations = useMemo(() => worldOverlayAnnotations
        .map((annotation) => projectWorldOverlayAnnotation(annotation))
        .filter(Boolean), [projectWorldOverlayAnnotation, projectionTick, worldOverlayAnnotations]);
    const projectedSnapshotWorldOverlayAnnotations = useMemo(() => (
        (snapshotOverlay?.annotations || [])
            .map((annotation) => normalizeAnnotationForPersistence(annotation, {
                seriesUid,
                viewerType: '3d',
                sourceWidth: viewerSize.width,
                sourceHeight: viewerSize.height,
            }))
            .filter(isWorldOverlayAnnotation)
            .map((annotation) => projectWorldOverlayAnnotation({
                ...annotation,
                color: '#22c55e',
                displayOpacity: 0.55,
            }))
            .filter(Boolean)
    ), [projectWorldOverlayAnnotation, projectionTick, seriesUid, snapshotOverlay?.annotations, viewerSize.height, viewerSize.width]);
    const worldOverlayPreview = useMemo(() => {
        if (!annotateMode || !worldOverlayDraft?.startWorld || !['arrow', 'circle'].includes(annotationTool)) return null;
        const anchorScreen = projectWorldToViewportCached(worldOverlayDraft.startWorld) || worldOverlayDraft.startScreen;
        const hoverScreen = worldOverlayDraft.hoverScreen || worldOverlayDraft.startScreen || anchorScreen;
        if (!anchorScreen || !hoverScreen) return null;
        const startScreen = anchorScreen;
        const endScreen = hoverScreen;
        return {
            type: annotationTool,
            startScreen,
            endScreen,
            color: activeAnnotationColor || ANNOTATION_COLORS[annotationTool] || '#ffffff',
        };
    }, [activeAnnotationColor, annotateMode, annotationTool, projectWorldToViewportCached, projectionTick, worldOverlayDraft]);
    const textDraftScreenPoint = useMemo(() => {
        if (!textDraft3D?.worldPoint) return null;
        return projectWorldToViewportCached(textDraft3D.worldPoint) || null;
    }, [projectWorldToViewportCached, textDraft3D, projectionTick]);

    const isComparison = comparisonPaneId !== null;
    const containerClasses = `flex flex-col h-full bg-slate-950 text-slate-100 outline-none ${
        isComparison
            ? 'rounded-none border-none shadow-none'
            : 'rounded-3xl overflow-hidden shadow-2xl border border-slate-800'
    }`;

    return (
        <div ref={wrapperRef} tabIndex={0} className={containerClasses}>
            {/* ─── Header Toolbar ─────────────────────────────────── */}
            <div className="relative z-[100] border-b border-slate-800 bg-slate-900/95 px-3 py-3 backdrop-blur-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                        {showBack && (
                            <button
                                onClick={onBack}
                                className="p-2 bg-slate-800 hover:bg-slate-700 rounded-lg text-white transition"
                            >
                                <AppIcon name="ArrowLeft" size={18} />
                            </button>
                        )}
                        <div className="min-w-0">
                            <h2 className="truncate text-white font-semibold text-base leading-tight">
                                3D Volume Rendering
                            </h2>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2">
                                <p className="truncate text-gray-500 text-xs">
                                    {volumeInfo
                                        ? `${volumeInfo.dimensions[0]}×${volumeInfo.dimensions[1]}×${volumeInfo.dimensions[2]} • ${(volumeInfo.voxels / 1e6).toFixed(1)}M voxels • ${QUALITY_SETTINGS[normalizeVolumeTier(volumeInfo.tier || quality)]?.label || 'Standard'}`
                                        : 'Initializing...'}
                                </p>
                                {geometryReport && (
                                    <span
                                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border ${
                                            geometryReport.status === 'VERIFIED'
                                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                                : geometryReport.status === 'WARNING'
                                                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                                                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                                        }`}
                                        title={geometryReport.warnings.length ? geometryReport.warnings.join(' • ') : `Isotropic resolution ${geometryReport.voxelResolutionMm}mm • FOV ${geometryReport.fovMm.join('×')}mm`}
                                    >
                                        <span className={`h-1.5 w-1.5 rounded-full ${
                                            geometryReport.status === 'VERIFIED' ? 'bg-emerald-400' : geometryReport.status === 'WARNING' ? 'bg-amber-400' : 'bg-rose-400'
                                        }`} />
                                        {geometryReport.status === 'VERIFIED' ? 'Isotropic' : `Anisotropy ${geometryReport.maxAnisotropyPct}%`}
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
                        <div className="flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-slate-800/80 p-0.5">
                            {CLINICAL_VOLUME_PRESETS.map((p) => (
                                <button
                                    key={p.id}
                                    onClick={() => changePreset(p.id)}
                                    title={p.description}
                                    className={'whitespace-nowrap px-2.5 py-1.5 rounded-md text-xs font-medium transition-all ' + (
                                        preset === p.id
                                            ? 'bg-cyan-500 text-white shadow-lg shadow-cyan-500/30'
                                            : 'text-gray-400 hover:text-white hover:bg-slate-700'
                                    )}
                                >
                                    {p.shortLabel}
                                </button>
                            ))}
                        </div>

                        <label className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-[11px] font-medium text-slate-400">
                            <AppIcon name={QUALITY_SETTINGS[volumeTier]?.icon || 'Monitor'} size={14} />
                            <select
                                value={volumeTier}
                                onChange={(event) => {
                                    const nextTier = normalizeVolumeTier(event.target.value);
                                    if (nextTier === volumeTier) return;
                                    persistCurrent3DViewState();
                                    setSafeModeKey(null);
                                    qualityRef.current = nextTier;
                                    setQuality(nextTier);
                                }}
                                className="bg-transparent text-xs font-semibold text-slate-200 outline-none"
                                aria-label="Volume resolution quality"
                            >
                                {QUALITY_KEYS.map((key) => (
                                    <option key={key} value={key}>
                                        {QUALITY_SETTINGS[key].label}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <button
                            onClick={() => activateExclusiveTool('clip')}
                            className={'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition ' + (
                                clippingMode
                                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                                    : 'bg-slate-800 text-gray-400 hover:text-white hover:bg-slate-700'
                            )}
                            aria-label="Interactive clipping plane"
                        >
                            <AppIcon name="Scissors" size={16} />
                            <span>Clip</span>
                        </button>

                        <button
                            onClick={() => activateExclusiveTool('measure3d')}
                            className={'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition ' + (
                                measureMode3D
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                    : 'bg-slate-800 text-gray-400 hover:text-white hover:bg-slate-700'
                            )}
                            aria-label="3D distance measurement"
                        >
                            <AppIcon name="Ruler" size={16} />
                            <span>Measure 3D</span>
                        </button>

                        <button
                            onClick={() => activateExclusiveTool('polyline')}
                            className={'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition ' + (
                                polylineMeasureMode
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                    : 'bg-slate-800 text-gray-400 hover:text-white hover:bg-slate-700'
                            )}
                            aria-label="Multi-point polyline measurement"
                        >
                            <AppIcon name="Ruler" size={16} />
                            <span>Ruler +</span>
                        </button>

                        <button
                            disabled={Boolean(study?.readOnly)}
                            onClick={() => activateExclusiveTool('annotate')}
                            className={'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ' + (
                                annotateMode
                                    ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40'
                                    : 'bg-slate-800 text-gray-400 hover:text-white hover:bg-slate-700'
                            )}
                            aria-label="Annotation mode"
                        >
                            <AppIcon name="PencilLine" size={16} />
                            <span>Annotate</span>
                        </button>

                        <button
                            onClick={() => {
                                setNervePanelOpen((current) => {
                                    const next = !current;
                                    if (next) {
                                        setImplantPlannerOpen(false);
                                        setImplantPlaceMode(false);
                                    } else {
                                        setNerveTraceCanalId(null);
                                        syncVolumeRenderState(vtkContextRef.current);
                                    }
                                    return next;
                                });
                            }}
                            className={'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition ' + (
                                nervePanelOpen || nerveTraceCanalId
                                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                    : 'bg-slate-800 text-gray-400 hover:text-white hover:bg-slate-700'
                            )}
                            aria-label="Nerve Canal (IAN) tracing panel"
                        >
                            <AppIcon name="Cable" size={16} />
                            <span>Nerve</span>
                        </button>

                        <button
                            onClick={() => {
                                setImplantPlannerOpen((current) => {
                                    const next = !current;
                                    if (next) {
                                        setNervePanelOpen(false);
                                        setNerveTraceCanalId(null);
                                        if (presetRef.current === 'mip' || presetRef.current === 'xray') {
                                            changePreset('implant');
                                        }
                                    } else {
                                        setImplantPlaceMode(false);
                                        syncVolumeRenderState(vtkContextRef.current);
                                    }
                                    return next;
                                });
                            }}
                            className={'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition ' + (
                                implantPlannerOpen
                                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                                    : 'bg-slate-800 text-gray-400 hover:text-white hover:bg-slate-700'
                            )}
                            aria-label="Virtual implant planner"
                        >
                            <AppIcon name="CircleDotDashed" size={16} />
                            <span>Implant</span>
                        </button>

                        <button
                            type="button"
                            disabled={Boolean(study?.readOnly) || loading || Boolean(error)}
                            onClick={() => {
                                if (study?.readOnly) return;
                                activateExclusiveTool('none');
                                setCaptureSaveError('');
                                setRegionCaptureMode((current) => !current);
                            }}
                            className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                                regionCaptureMode
                                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                                    : 'bg-slate-800 text-gray-400 hover:text-white hover:bg-slate-700'
                            }`}
                            title="Select from Screen — Capture calibrated 2D case (S)"
                        >
                            <AppIcon name="Crop" size={16} />
                            <span>Capture</span>
                        </button>

                        <button
                            onClick={() => setReportModalOpen(true)}
                            className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-800 text-xs font-medium text-gray-400 transition hover:bg-slate-700 hover:text-white"
                            aria-label="Export planning report"
                        >
                            <AppIcon name="FileText" size={16} />
                            <span>Report</span>
                        </button>

                        {shouldShowTeethToggle && (
                            <button
                                onClick={handleToggleTeeth}
                                disabled={!canLoadTeethOverlay || teethLoading}
                                className={'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition ' + (
                                    canLoadTeethOverlay
                                        ? (showTeethOverlay
                                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                            : 'bg-slate-800 text-gray-400 hover:text-white hover:bg-slate-700')
                                        : 'bg-slate-900 text-slate-600 border border-slate-800 cursor-not-allowed'
                                )}
                                title={
                                    canLoadTeethOverlay
                                        ? (teethLoading ? 'Loading tooth overlays...' : 'Toggle tooth overlay')
                                        : 'No tooth labels available for this series'
                                }
                            >
                                <AppIcon name={teethLoading ? 'Loader2' : 'Bone'} size={16} className={teethLoading ? 'animate-spin' : ''} />
                                <span>Teeth{knownLabelCount > 0 ? ` ${knownLabelCount}` : ''}</span>
                            </button>
                        )}
                    </div>

                    <div className="flex items-center gap-1.5">
                        <button
                            onClick={() => activateExclusiveTool('mprSync')}
                            className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition ${
                                mprSyncEnabled
                                    ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
                                    : 'bg-slate-800 text-gray-400 hover:text-white hover:bg-slate-700'
                            }`}
                            aria-label="Pick a 3D surface point and sync MPR crosshair"
                        >
                            <AppIcon name="Crosshair" size={16} />
                            <span>Sync</span>
                        </button>

                        {typeof onSwitchToLinkedMode === 'function' && (
                            <button
                                onClick={onSwitchToLinkedMode}
                                className="flex items-center gap-2 px-3 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-medium transition shadow-lg shadow-cyan-600/20"
                            >
                                <AppIcon name="PanelRightOpen" size={16} />
                                <span>Linked</span>
                            </button>
                        )}

                        {typeof onSwitchToSliceMode === 'function' && (
                            <button
                                onClick={onSwitchToSliceMode}
                                className="flex items-center gap-2 px-3 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-medium transition shadow-lg shadow-purple-600/20"
                            >
                                <AppIcon name="LayoutGrid" size={16} />
                                <span>Slice View</span>
                            </button>
                        )}

                        <ShortcutHelpButton shortcuts={VOLUME_SHORTCUTS} />

                        <div className="relative" ref={moreToolsMenuRef}>
                            <button
                                onClick={() => setShowMoreTools((current) => !current)}
                                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-800 text-xs font-medium text-gray-300 transition hover:bg-slate-700 hover:text-white"
                                aria-label="More tools"
                            >
                                <span>More</span>
                                {studyCapturesCount > 0 && (
                                    <span className="rounded-full bg-emerald-500/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                                        {studyCapturesCount}
                                    </span>
                                )}
                                <AppIcon name={showMoreTools ? 'ChevronUp' : 'ChevronDown'} size={14} />
                            </button>

                            {showMoreTools && (
                                <div className="absolute right-0 top-full mt-2 w-56 rounded-xl border border-slate-700 bg-slate-900/98 p-2 shadow-2xl">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setShowMetadataPanel(false);
                                            setShowSeriesPanel((prev) => !prev);
                                            setShowMoreTools(false);
                                        }}
                                        className="mb-1 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs text-slate-200 transition hover:bg-slate-800 hover:text-white"
                                    >
                                        <span className="flex items-center gap-2">
                                            <AppIcon name="Images" size={14} className="text-emerald-400" />
                                            Captures &amp; Cases
                                        </span>
                                        <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                                            {studyCapturesCount}
                                        </span>
                                    </button>
                                    {isMipOrXray && (
                                        <button
                                            onClick={() => {
                                                toggleInvert();
                                                setShowMoreTools(false);
                                            }}
                                            className={'mb-1 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ' + (
                                                inverted
                                                    ? 'bg-amber-500/20 text-amber-300'
                                                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                                            )}
                                        >
                                            <span className="flex items-center gap-2"><AppIcon name="Contrast" size={14} /> Invert</span>
                                            <span>{inverted ? 'On' : 'Off'}</span>
                                        </button>
                                    )}

                                    {clippingMode && (
                                        <>
                                            <button
                                                onClick={() => {
                                                    flipClipPlane();
                                                    setShowMoreTools(false);
                                                }}
                                                className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                            >
                                                <AppIcon name="Scissors" size={14} /> Flip clip plane
                                            </button>
                                            <button
                                                onClick={() => {
                                                    resetClipPlaneWidget();
                                                    setShowMoreTools(false);
                                                }}
                                                className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                            >
                                                <AppIcon name="RotateCcw" size={14} /> Reset clip plane
                                            </button>
                                        </>
                                    )}

                                    <button
                                        onClick={() => {
                                            setAutoRotate((current) => !current);
                                            setShowMoreTools(false);
                                        }}
                                        className={'mb-1 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ' + (
                                            autoRotate
                                                ? 'bg-cyan-500/20 text-cyan-300'
                                                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                                        )}
                                    >
                                        <span className="flex items-center gap-2"><AppIcon name="RotateCw" size={14} /> Auto rotate</span>
                                        <span>{autoRotate ? 'On' : 'Off'}</span>
                                    </button>

                                    <button
                                        onClick={() => {
                                            resetCamera();
                                            setShowMoreTools(false);
                                        }}
                                        className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                    >
                                        <AppIcon name="Focus" size={14} /> Reset view
                                    </button>

                                    <button
                                        onClick={() => {
                                            captureScreenshot();
                                            setShowMoreTools(false);
                                        }}
                                        className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                    >
                                        <AppIcon name="Camera" size={14} /> Save screenshot
                                    </button>

                                    {annotations.length > 0 && (
                                        <button
                                            onClick={() => {
                                                captureAnnotatedScreenshot();
                                                setShowMoreTools(false);
                                            }}
                                            className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                        >
                                            <AppIcon name="ImageDown" size={14} /> Export annotated PNG
                                        </button>
                                    )}

                                    {deepDentalAiEnabled && (
                                        <button
                                            onClick={() => {
                                                generateAIReport();
                                                setShowMoreTools(false);
                                            }}
                                            disabled={aiReportLoading}
                                            className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-60"
                                        >
                                            <AppIcon name={aiReportLoading ? 'Loader2' : 'Sparkles'} size={14} className={aiReportLoading ? 'animate-spin' : ''} />
                                            Generate AI report
                                        </button>
                                    )}

                                    {toothOverlayLoaded && (
                                        <button
                                            onClick={() => {
                                                exportSTL();
                                                setShowMoreTools(false);
                                            }}
                                            disabled={stlExporting}
                                            className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-60"
                                        >
                                            <AppIcon name={stlExporting ? 'Loader2' : 'Download'} size={14} className={stlExporting ? 'animate-spin' : ''} />
                                            Export STL
                                        </button>
                                    )}

                                    {manualBrushAnnotations.length > 0 && (
                                        <>
                                            <button
                                                onClick={() => {
                                                    exportManualSegmentationSTL();
                                                    setShowMoreTools(false);
                                                }}
                                                disabled={manualSegmentationExporting}
                                                className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-60"
                                            >
                                                <AppIcon name={manualSegmentationExporting ? 'Loader2' : 'Paintbrush'} size={14} className={manualSegmentationExporting ? 'animate-spin' : ''} />
                                                Export manual STL
                                            </button>
                                            <button
                                                onClick={() => {
                                                    exportManualSegmentationVTI();
                                                    setShowMoreTools(false);
                                                }}
                                                disabled={manualMaskExporting}
                                                className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-60"
                                            >
                                                <AppIcon name={manualMaskExporting ? 'Loader2' : 'Boxes'} size={14} className={manualMaskExporting ? 'animate-spin' : ''} />
                                                Export manual VTI
                                            </button>
                                        </>
                                    )}

                                    <button
                                        onClick={() => {
                                            setShowSeriesPanel(false);
                                            setShowMetadataPanel((prev) => !prev);
                                            setShowMoreTools(false);
                                        }}
                                        className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                    >
                                        <AppIcon name="Info" size={14} /> DICOM info
                                    </button>

                                    {allowSeriesSwitch && (
                                        <button
                                            onClick={() => {
                                                setShowSeriesPanel((prev) => !prev);
                                                setShowMoreTools(false);
                                            }}
                                            className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                        >
                                            <AppIcon name="Layers" size={14} /> Series
                                        </button>
                                    )}

                                    <button
                                        onClick={() => {
                                            handleExportAnnotationsJson();
                                            setShowMoreTools(false);
                                        }}
                                        className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                    >
                                        <AppIcon name="Braces" size={14} /> Export JSON
                                    </button>

                                    {canSaveSessions && (
                                        <>
                                            <button
                                                onClick={() => {
                                                    setSessionError('');
                                                    setSessionModalMode('save');
                                                    setShowMoreTools(false);
                                                }}
                                                className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                            >
                                                <AppIcon name="Save" size={14} /> Save session
                                            </button>
                                            <button
                                                onClick={() => {
                                                    handleSubmitAnnotationsForReview();
                                                    setShowMoreTools(false);
                                                }}
                                                className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                            >
                                                <AppIcon name="Send" size={14} /> Submit review
                                            </button>
                                        </>
                                    )}

                                    {!study?.readOnly && (
                                        <>
                                            <button
                                                onClick={() => {
                                                    setSessionError('');
                                                    setSessionModalMode('new');
                                                    setShowMoreTools(false);
                                                }}
                                                className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                            >
                                                <AppIcon name="PlusCircle" size={14} /> New session
                                            </button>
                                            <button
                                                onClick={() => {
                                                    setHistoryOpen(true);
                                                    setShowMoreTools(false);
                                                }}
                                                className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                            >
                                                <AppIcon name="History" size={14} /> Session history
                                            </button>
                                        </>
                                    )}

                                    <button
                                        onClick={() => {
                                            toggleFullscreen();
                                            setShowMoreTools(false);
                                        }}
                                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
                                    >
                                        <AppIcon name={isFullscreen ? 'Minimize2' : 'Maximize2'} size={14} />
                                        {isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {reviewError && (
                <div data-xcore-ui="true" className="absolute left-1/2 top-20 z-[120] max-w-lg -translate-x-1/2 rounded-2xl border border-amber-500/30 bg-amber-500/15 px-4 py-3 text-sm text-amber-100 shadow-2xl backdrop-blur">
                    <div className="flex items-start gap-3">
                        <AppIcon name="AlertTriangle" size={16} className="mt-0.5 shrink-0 text-amber-300" />
                        <div className="flex-1">{reviewError}</div>
                        <button type="button" onClick={() => setReviewError('')} className="rounded-lg p-1 text-amber-200/70 hover:bg-amber-500/15 hover:text-white">
                            <AppIcon name="X" size={14} />
                        </button>
                    </div>
                </div>
            )}

            {undoToast && (
                <div data-xcore-ui="true" className="pointer-events-none absolute left-1/2 top-24 z-[121] -translate-x-1/2 rounded-xl border border-slate-700 bg-slate-950/90 px-3 py-2 text-xs font-semibold text-white shadow-2xl backdrop-blur">
                    {undoToast}
                </div>
            )}

            {qualityGateOpen && annotationQualityScore && (
                <div data-xcore-ui="true" className="absolute inset-0 z-[130] flex items-center justify-center bg-slate-950/70 backdrop-blur-sm">
                    <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-950 p-4 shadow-2xl">
                        <div className="mb-3 flex items-center justify-between">
                            <div>
                                <div className="text-sm font-semibold text-white">Annotation quality is low</div>
                                <div className="text-xs text-slate-400">Score {annotationQualityScore.total}/100</div>
                            </div>
                            <button type="button" onClick={() => setQualityGateOpen(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white">
                                <AppIcon name="X" size={14} />
                            </button>
                        </div>
                        <div className="space-y-2">
                            {Object.entries(annotationQualityScore.dimensions || {}).map(([key, value]) => (
                                <div key={key} className="rounded-lg bg-slate-900/80 p-2">
                                    <div className="mb-1 flex justify-between text-[11px] font-semibold uppercase text-slate-300">
                                        <span>{key.replace(/([A-Z])/g, ' $1')}</span>
                                        <span>{value.score}/25</span>
                                    </div>
                                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                                        <div className="h-full rounded-full bg-amber-400" style={{ width: `${Math.min(100, (value.score / 25) * 100)}%` }} />
                                    </div>
                                    <p className="mt-1 text-[10px] text-slate-500">{value.reason}</p>
                                </div>
                            ))}
                        </div>
                        <div className="mt-4 flex gap-2">
                            <button type="button" onClick={() => setQualityGateOpen(false)} className="flex-1 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700">
                                Improve First
                            </button>
                            <button type="button" onClick={() => handleSubmitAnnotationsForReview({ force: true })} className="flex-1 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400">
                                Submit Anyway
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <div className="relative flex flex-1 min-h-[400px] overflow-hidden">
              <div className="relative flex-1 min-w-0 overflow-hidden">
                {!loading && !error && (measureMode3D || annotateMode) && (
                    <div data-xcore-ui="true" className="pointer-events-none absolute left-4 right-4 top-4 z-[90] flex justify-center">
                        <div className="pointer-events-auto">
                            <Volume3DModeToolbar
                                activeColor={activeAnnotationColor}
                                annotateMode={annotateMode}
                                annotationCustomColor={annotationCustomColor}
                                annotationPersistence={annotationPersistence}
                                annotationCount={annotations.length}
                                annotationQualityScore={annotationQualityScore}
                                annotationTool={annotationTool}
                                brushOperation={brushOperation}
                                brushRadiusMm={brushRadiusMm}
                                canRedo={canRedoChanges}
                                canUndo={canUndoChanges}
                                clearAllAnnotations={clearAllAnnotations}
                                clearMeasurements3D={clearMeasurements3D}
                                deleteSelectedWorldAnnotation={deleteSelectedWorldAnnotation}
                                handleRedo={handleRedo}
                                handleUndoAnnotation={handleUndo}
                                isWorldBrushAnnotation={isWorldBrushAnnotation}
                                measureMode3D={measureMode3D}
                                selectedWorldAnnotation={selectedWorldAnnotation}
                                setActiveColor={setActiveAnnotationColor}
                                setAnnotationTool={setAnnotationTool}
                                setBrushOperation={setBrushOperation}
                                setBrushRadiusMm={setBrushRadiusMm}
                                setCustomAnnotationColor={setAnnotationCustomColor}
                                heatmapOverlayMode={heatmapOverlayMode}
                                heatmapOpacity={heatmapOpacity}
                                setHeatmapOverlayMode={setHeatmapOverlayMode}
                                setHeatmapOpacity={setHeatmapOpacity}
                                setSelectedWorldAnnotationId={setSelectedWorldAnnotationId}
                                undoMeasurement3D={undoMeasurement3D}
                            />
                        </div>
                    </div>
                )}

                {/* ─── Main Viewport Area ────────────────────────────── */}
                <div
                    ref={containerRef}
                    onPointerDownCapture={handleViewportPointerDownCapture}
                    onPointerDown={handleViewportPointerDown}
                    onPointerMove={handleViewportPointerMove}
                    onPointerUp={handleViewportPointerUp}
                    onPointerCancel={handleViewportPointerCancel}
                    onPointerLeave={handleViewportPointerLeave}
                    onClick={handleViewportClick}
                    className="absolute inset-0"
                    style={{
                        cursor: implantBodyDragging
                            ? 'grabbing'
                            : (annotateMode
                                ? (annotationTool === 'select' ? 'grab' : 'crosshair')
                                : ((measureMode3D || polylineMeasureMode || implantPlaceMode || nerveTraceCanalId) ? 'crosshair' : undefined)),
                    }}
                >
                    {/* Dedicated VTK WebGL canvas host so native VTK interactor pointer capture never hijacks overlay UI buttons */}
                    <div ref={vtkCanvasContainerRef} className="absolute inset-0 z-0" />

                    <Volume3DInteractionLayer
                        active={!loading && !error && viewportInteractionLocked}
                        cursor={implantBodyDragging ? 'grabbing' : (annotateMode && annotationTool !== 'select' ? 'crosshair' : ((measureMode3D || polylineMeasureMode || implantPlaceMode || nerveTraceCanalId) ? 'crosshair' : 'default'))}
                        onPointerDown={handleViewportPointerDown}
                        onPointerMove={handleViewportPointerMove}
                        onPointerUp={handleViewportPointerUp}
                        onPointerCancel={handleViewportPointerCancel}
                        onPointerLeave={handleViewportPointerLeave}
                        onClick={handleViewportClick}
                    />

                    {!loading && !error && !webglContextLost && viewerSize.width > 0 && viewerSize.height > 0 && (
                        <NerveClearanceOverlay
                            implants={implantPlacements}
                            selectedImplantId={selectedImplantId}
                            clearancesById={implantClearancesById}
                            nerveCanals={nerveCanals}
                            activeNerveCanalId={activeNerveCanalId}
                            nerveTraceCanalId={nerveTraceCanalId}
                            disableControlPointDrag={Boolean(nerveTraceCanalId || implantPlaceMode || measureMode3D || polylineMeasureMode || annotateMode || regionCaptureMode)}
                            width={viewerSize.width}
                            height={viewerSize.height}
                            projectWorldToViewport={projectWorldToViewport}
                            getCameraPosition={getActiveCameraPosition}
                            mmPerViewportPx={getMmPerViewportPx(viewerSize)}
                            subscribeProjectionSync={subscribeProjectionSync}
                            subscribeLiveClearance={subscribeLiveClearance}
                            onMoveControlPoint={handleMoveNerveControlPoint}
                            onControlPointDragStart={handleNerveControlPointDragStart}
                            onControlPointDragEnd={handleNerveControlPointDragEnd}
                            onFinishTracing={handleFinishTraceNerveCanal}
                        />
                    )}

                    {!loading && !error && !webglContextLost && selectedImplantForGizmo
                        && !implantPlaceMode && !implantBodyDragging && !nerveTraceCanalId && !annotateMode && !measureMode3D
                        && !polylineMeasureMode && !regionCaptureMode
                        && viewerSize.width > 0 && viewerSize.height > 0 && (
                        <ImplantGizmoOverlay
                            implant={selectedImplantForGizmo}
                            mode={implantGizmoMode}
                            onModeChange={setImplantGizmoMode}
                            width={viewerSize.width}
                            height={viewerSize.height}
                            projectWorldToViewport={projectWorldToViewport}
                            getCameraPosition={getActiveCameraPosition}
                            mmPerViewportPx={getMmPerViewportPx(viewerSize)}
                            subscribeProjectionSync={subscribeProjectionSync}
                            onLiveTransformImplant={handleLiveImplantTransform}
                            onUpdateImplant={handleUpdateSelectedImplant}
                            onDragStart={handleImplantGizmoDragStart}
                            onDragEnd={handleImplantGizmoDragEnd}
                        />
                    )}

                    {!loading && !error && viewerSize.width > 0 && viewerSize.height > 0 && annotateMode && (
                        <Volume3DAnnotationCanvas
                            ref={annotationCanvasRef}
                            width={viewerSize.width}
                            height={viewerSize.height}
                            visible={['brush', 'freehand'].includes(annotationTool)}
                        />
                    )}

                    {/* Loading Overlay */}
                    {loading && (
                        <div className={`absolute inset-0 z-10 flex items-center justify-center overflow-hidden transition-opacity duration-300 ${volumeWasCached ? 'bg-slate-950/70 backdrop-blur-sm' : 'bg-slate-950'
                            }`}>
                            {previewImage && (
                                <img
                                    src={previewImage}
                                    alt=""
                                    className="absolute inset-0 h-full w-full object-cover opacity-45 blur-[1px]"
                                />
                            )}
                            <div className="absolute inset-0 bg-slate-950/55" />
                            <div className="relative flex flex-col items-center gap-5 text-white max-w-md w-full px-8">
                                <div className="relative">
                                    <div className="w-20 h-20 rounded-full bg-gradient-to-br from-cyan-500/20 to-blue-600/20 flex items-center justify-center animate-pulse">
                                        <AppIcon name="Loader2" size={40} className="animate-spin text-cyan-400" />
                                    </div>
                                </div>
                                <div className="text-center">
                                    <p className="text-lg font-semibold mb-1">Loading 3D Volume</p>
                                    <p className="text-sm text-gray-400">{loadingStage}</p>
                                    {suppressionProgress > 0 && suppressionProgress < 100 && (
                                        <p className="mt-1 text-[11px] text-cyan-300">FOV suppression {suppressionProgress}%</p>
                                    )}
                                </div>
                                <div className="w-full">
                                    <div className="w-full bg-slate-800 rounded-full h-2.5 overflow-hidden">
                                        <div
                                            className="bg-gradient-to-r from-cyan-500 to-blue-500 h-full transition-all duration-300 ease-out rounded-full"
                                            style={{ width: loadingProgress + '%' }}
                                        />
                                    </div>
                                    {vtiChunkProgress.length > 0 && (
                                        <div className="mt-2 grid gap-1">
                                            {vtiChunkProgress.map((fraction, index) => (
                                                <div key={index} className="h-1 overflow-hidden rounded-full bg-slate-800/80">
                                                    <div
                                                        className="h-full rounded-full bg-cyan-400/80 transition-all duration-150"
                                                        style={{ width: `${Math.round((fraction || 0) * 100)}%` }}
                                                    />
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    <p className="text-right text-xs text-gray-500 mt-1">{loadingProgress}%</p>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* WebGL Context Lost / Recovery Overlay */}
                    {webglContextLost && (
                        <div data-xcore-ui="true" className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/92 backdrop-blur-sm p-6">
                            <div className="flex max-w-md flex-col items-center gap-4 rounded-2xl border border-amber-500/30 bg-slate-900/95 p-7 text-center shadow-2xl">
                                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-300">
                                    <AppIcon name="AlertTriangle" size={24} />
                                </div>
                                <div className="space-y-1.5">
                                    <p className="text-base font-semibold text-white">3D WebGL context was interrupted</p>
                                    <p className="text-xs leading-relaxed text-slate-400">
                                        Graphics resources were released or blocked by the browser GPU process. Try reloading in Safe Mode (Standard 256³), or close and reopen the browser if WebGL stays unavailable.
                                    </p>
                                </div>
                                <div className="mt-1 flex flex-wrap justify-center gap-2.5">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setWebglContextLost(false);
                                            setError(null);
                                            setRecoveryNonce((nonce) => nonce + 1);
                                        }}
                                        className="inline-flex items-center gap-2 rounded-xl bg-cyan-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-cyan-500"
                                    >
                                        <AppIcon name="RotateCw" size={14} />
                                        Reload 3D Viewer
                                    </button>
                                    <button
                                        type="button"
                                        onClick={retryInSafeMode}
                                        className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
                                    >
                                        <AppIcon name="ShieldCheck" size={14} />
                                        Safe Mode (Standard)
                                    </button>
                                    {typeof onSwitchToSliceMode === 'function' && (
                                        <button
                                            type="button"
                                            onClick={onSwitchToSliceMode}
                                            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
                                        >
                                            <AppIcon name="LayoutGrid" size={14} />
                                            Switch to MPR Slices
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Error Overlay */}
                    {error && !webglContextLost && (
                        <div className="absolute inset-0 flex items-center justify-center bg-slate-950 z-10">
                            <div className="flex flex-col items-center gap-4 text-red-400 bg-red-950/40 p-8 rounded-2xl border border-red-500/20 max-w-lg">
                                <AppIcon name="AlertCircle" size={48} />
                                <p className="text-lg font-semibold">Failed to Load Volume</p>
                                <p className="text-sm text-gray-400 text-center leading-relaxed">{typeof error === 'string' ? error : (error?.message || error?.error || 'Failed to load volume')}</p>
                                <div className="flex gap-3 mt-2">
                                    <button
                                        onClick={function () {
                                            volumeCache.delete(cacheKey);
                                            setError(null);
                                            setRecoveryNonce((nonce) => nonce + 1);
                                        }}
                                        className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white rounded-lg font-medium transition"
                                    >
                                        Retry
                                    </button>
                                    <button
                                        onClick={onSwitchToSliceMode}
                                        className="px-5 py-2.5 bg-slate-700 hover:bg-slate-600 text-white rounded-lg font-medium transition"
                                    >
                                        Try Slice View
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* ─── Left Tool Panel ───────────────────────────── */}
                    {!loading && !error && (
                        <div
                            data-xcore-ui="true"
                            onPointerDown={stopViewportUiPropagation}
                            onPointerMove={stopViewportUiPropagation}
                            onPointerUp={stopViewportUiPropagation}
                            onMouseDown={stopViewportUiPropagation}
                            onClick={stopViewportUiPropagation}
                            onWheel={stopViewportUiPropagation}
                            className="absolute top-3 left-3 z-20 flex max-h-[calc(100%-24px)] w-56 flex-col gap-2 overflow-y-auto pr-0.5"
                        >
                            {teethError && (
                                <div className="bg-red-950/80 text-red-200 text-xs rounded-xl p-3 border border-red-500/30 shadow-2xl">
                                    <div className="font-semibold mb-1">Tooth overlay unavailable</div>
                                    <div className="text-red-200/80">{teethError}</div>
                                </div>
                            )}

                            {stlError && (
                                <div className="bg-red-950/80 text-red-200 text-xs rounded-xl p-3 border border-red-500/30 shadow-2xl">
                                    <div className="font-semibold mb-1">STL export failed</div>
                                    <div className="text-red-200/80">{stlError}</div>
                                </div>
                            )}

                            {manualSegmentationError && (
                                <div className="bg-amber-950/80 text-amber-100 text-xs rounded-xl p-3 border border-amber-500/30 shadow-2xl">
                                    <div className="font-semibold mb-1">Manual 3D segmentation</div>
                                    <div className="text-amber-100/80">{manualSegmentationError}</div>
                                </div>
                            )}

                            {clipError && (
                                <div className="bg-red-950/80 text-red-200 text-xs rounded-xl p-3 border border-red-500/30 shadow-2xl">
                                    <div className="font-semibold mb-1">Clip tool unavailable</div>
                                    <div className="text-red-200/80">{clipError}</div>
                                </div>
                            )}

                            {nerveError && (
                                <div className="bg-amber-950/80 text-amber-100 text-xs rounded-xl p-3 border border-amber-500/30 shadow-2xl">
                                    <div className="font-semibold mb-1">Nerve overlay</div>
                                    <div className="text-amber-100/80">{nerveError}</div>
                                </div>
                            )}

                            {implantError && (
                                <div className="bg-red-950/80 text-red-200 text-xs rounded-xl p-3 border border-red-500/30 shadow-2xl">
                                    <div className="font-semibold mb-1">Implant planner</div>
                                    <div className="text-red-200/80">{implantError}</div>
                                </div>
                            )}

                            {selectedWorldAnnotation && (
                                <div className="bg-black/75 backdrop-blur-md rounded-xl p-3 border border-white/10 shadow-2xl">
                                    <div className="flex items-center gap-2 mb-2">
                                        <span
                                            className="h-3 w-3 shrink-0 rounded-full border border-white/20"
                                            style={{ background: selectedWorldAnnotation.color || '#E24B4A' }}
                                        />
                                        <AppIcon name={isWorldBrushAnnotation(selectedWorldAnnotation) ? 'Paintbrush' : 'PenLine'} size={13} className="text-emerald-300" />
                                        <span className="truncate text-xs font-semibold uppercase tracking-wider text-white">
                                            {isWorldBrushAnnotation(selectedWorldAnnotation) ? 'Brush 3D' : 'Surface Loop'}
                                        </span>
                                        <span className="ml-auto shrink-0 rounded-full bg-slate-700 px-1.5 py-0.5 text-[9px] font-bold text-slate-300">
                                            {selectedWorldAnnotation.metadata?.severity || 'S1'}
                                        </span>
                                    </div>
                                    <div className="space-y-1 text-[11px] text-slate-300">
                                        {isWorldBrushAnnotation(selectedWorldAnnotation) && (
                                            <>
                                                <div className="flex justify-between gap-3"><span>Radius</span><span className="font-mono text-white">{Number(selectedWorldAnnotation.coordinates?.world_brush?.radius_mm || 0).toFixed(1)} mm</span></div>
                                                <div className="flex justify-between gap-3"><span>Volume</span><span className="font-mono text-white">{Number(selectedWorldAnnotation.metadata?.lesion_volume_mm3 || 0).toFixed(1)} mm³</span></div>
                                            </>
                                        )}
                                        {isWorldPathAnnotation(selectedWorldAnnotation) && (
                                            <div className="flex justify-between gap-3"><span>Area</span><span className="font-mono text-white">{Number(selectedWorldAnnotation.metadata?.lesion_area_mm2 || 0).toFixed(1)} mm²</span></div>
                                        )}
                                    </div>
                                    <div className="mt-2 flex gap-1">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const copy = {
                                                    ...selectedWorldAnnotation,
                                                    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
                                                };
                                                pushAnnotationChange((current) => [...current, copy]);
                                                setSelectedWorldAnnotationId(copy.id);
                                            }}
                                            className="flex-1 rounded-lg bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-300 transition hover:bg-slate-700"
                                        >
                                            Duplicate
                                        </button>
                                        <button
                                            type="button"
                                            onClick={deleteSelectedWorldAnnotation}
                                            className="flex-1 rounded-lg bg-rose-900/40 px-2 py-1 text-[10px] font-semibold text-rose-300 transition hover:bg-rose-900/70"
                                        >
                                            Delete
                                        </button>
                                    </div>
                                </div>
                            )}

                            {(measureMode3D || measurements3D.length > 0 || polylineMeasureMode || polylineMeasurements.length > 0) && (
                                <div className="bg-black/75 backdrop-blur-md rounded-xl p-3 border border-white/10 shadow-2xl">
                                    <div className="flex items-center justify-between gap-2 mb-2">
                                        <div className="flex items-center gap-2">
                                            <AppIcon name="Ruler" size={14} className="text-emerald-300" />
                                            <span className="text-xs font-semibold text-white uppercase tracking-wider">3D Measure</span>
                                        </div>
                                        <span className="text-[10px] text-slate-400">
                                            {polylineMeasureMode
                                                ? (polylineDraft.length ? 'Pick next point (Double click to finish)' : 'Pick first point')
                                                : (measurePoints.length ? 'Pick second point' : 'Pick two points')}
                                        </span>
                                    </div>
                                    <div className="flex gap-1">
                                        <button
                                            onClick={undoMeasurement3D}
                                            disabled={!canUndoMeasurement}
                                            className="flex-1 rounded-lg bg-slate-800 px-2 py-1.5 text-[10px] font-semibold text-slate-300 transition hover:bg-slate-700 disabled:opacity-40"
                                        >
                                            Undo
                                        </button>
                                        <button
                                            onClick={redoMeasurement3D}
                                            disabled={!canRedoMeasurement}
                                            className="flex-1 rounded-lg bg-slate-800 px-2 py-1.5 text-[10px] font-semibold text-slate-300 transition hover:bg-slate-700 disabled:opacity-40"
                                        >
                                            Redo
                                        </button>
                                        <button
                                            onClick={clearMeasurements3D}
                                            disabled={!measurements3D.length && !measurePoints.length && !polylineMeasurements.length && !polylineDraft.length}
                                            className="flex-1 rounded-lg bg-slate-800 px-2 py-1.5 text-[10px] font-semibold text-slate-300 transition hover:bg-slate-700 disabled:opacity-40"
                                        >
                                            Clear
                                        </button>
                                    </div>
                                    {(measurements3D.length > 0 || polylineMeasurements.length > 0) && (
                                        <div className="mt-2 max-h-24 overflow-y-auto space-y-1">
                                            {measurements3D.slice(-4).map((item, index) => (
                                                <div key={item.id} className="flex items-center justify-between rounded-md bg-slate-900/70 px-2 py-1 text-[10px]">
                                                    <span className="text-slate-400">M{Math.max(1, measurements3D.length - 3 + index)}</span>
                                                    <span className="font-mono text-emerald-300">{item.distance.toFixed(2)} mm</span>
                                                </div>
                                            ))}
                                            {polylineMeasurements.slice(-4).map((item, index) => (
                                                <div key={item.id} className="flex items-center justify-between rounded-md bg-slate-900/70 px-2 py-1 text-[10px]">
                                                    <span className="text-slate-400 flex gap-1 items-center">
                                                        P{Math.max(1, polylineMeasurements.length - 3 + index)}
                                                        <span className="text-[8px] opacity-60">({item.segments.length} seg)</span>
                                                    </span>
                                                    <span className="font-mono text-emerald-300">{item.totalDistance.toFixed(2)} mm</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Real-Time Bone Surface & Calibration Controls */}
                            {!isMipOrXray && (
                                <div className="bg-black/75 backdrop-blur-md rounded-xl p-3 border border-white/10 shadow-2xl">
                                    <div className="flex items-center justify-between gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setSurfaceControlsOpen((open) => !open)}
                                            className="flex items-center gap-1.5 text-left"
                                        >
                                            <AppIcon name="Sliders" size={14} className="text-cyan-400" />
                                            <span className="text-xs font-semibold text-white uppercase tracking-wider">Surface</span>
                                            {effectiveScalarStats && (
                                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-mono uppercase text-slate-400">
                                                    {effectiveScalarStats.is_true_hu ? 'HU' : 'CBCT'}
                                                </span>
                                            )}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setSurfaceControlsOpen((open) => !open)}
                                            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                                            aria-label="Toggle surface controls"
                                        >
                                            <AppIcon name={surfaceControlsOpen ? 'ChevronUp' : 'ChevronDown'} size={13} />
                                        </button>
                                    </div>

                                    {surfaceControlsOpen && (
                                        <div className="mt-2.5 space-y-2.5">
                                            <div>
                                                <div className="flex items-center justify-between mb-1">
                                                    <span className="text-[10px] text-gray-400 uppercase tracking-wide">Bone Threshold</span>
                                                    <span className="text-xs font-mono text-cyan-400">
                                                        {Math.round(vtkToNativeScalar(
                                                            boneThresholdVtk,
                                                            effectiveScalarStats,
                                                            vtkContextRef.current?.dataRange
                                                        ))}
                                                        {effectiveScalarStats?.is_true_hu ? ' HU' : ''}
                                                    </span>
                                                </div>
                                                <input
                                                    type="range"
                                                    min={thresholdBoundsVtk[0]}
                                                    max={thresholdBoundsVtk[1]}
                                                    step={Math.max((thresholdBoundsVtk[1] - thresholdBoundsVtk[0]) / 200, 0.001)}
                                                    value={boneThresholdVtk}
                                                    onChange={(event) => {
                                                        thresholdOverriddenRef.current = true;
                                                        setBoneThresholdVtk(Number(event.target.value));
                                                    }}
                                                    className="w-full h-1 bg-slate-700 rounded-full appearance-none cursor-pointer accent-cyan-500"
                                                />
                                            </div>

                                            <div>
                                                <div className="flex items-center justify-between mb-1">
                                                    <span className="text-[10px] text-gray-400 uppercase tracking-wide">Surface Density</span>
                                                    <span className="text-xs font-mono text-cyan-400">{Math.round(surfaceOpacity * 100)}%</span>
                                                </div>
                                                <input
                                                    type="range"
                                                    min={0.30}
                                                    max={1.00}
                                                    step={0.02}
                                                    value={surfaceOpacity}
                                                    onChange={(event) => setSurfaceOpacity(Number(event.target.value))}
                                                    className="w-full h-1 bg-slate-700 rounded-full appearance-none cursor-pointer accent-cyan-500"
                                                />
                                            </div>

                                            <div>
                                                <div className="flex items-center justify-between mb-1">
                                                    <span className="text-[10px] text-gray-400 uppercase tracking-wide">Shading / Sharpness</span>
                                                    <span className="text-xs font-mono text-cyan-400">{Math.round(shadingSharpness * 100)}%</span>
                                                </div>
                                                <input
                                                    type="range"
                                                    min={0.0}
                                                    max={1.0}
                                                    step={0.02}
                                                    value={shadingSharpness}
                                                    onChange={(event) => setShadingSharpness(Number(event.target.value))}
                                                    className="w-full h-1 bg-slate-700 rounded-full appearance-none cursor-pointer accent-cyan-500"
                                                />
                                            </div>

                                            <label className="flex items-center justify-between gap-2 pt-0.5 cursor-pointer select-none">
                                                <span className="text-[10px] text-gray-400 uppercase tracking-wide">HQ Idle Shadows</span>
                                                <input
                                                    type="checkbox"
                                                    checked={hqIdleShadows}
                                                    onChange={(event) => setHqIdleShadows(event.target.checked)}
                                                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-cyan-500 focus:ring-cyan-500/40"
                                                />
                                            </label>

                                            <button
                                                type="button"
                                                onClick={handleAutoCalibrate}
                                                className="w-full py-1.5 text-[10px] font-semibold text-slate-300 hover:text-white bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/70 rounded-md transition uppercase tracking-wider"
                                            >
                                                Auto-Calibrate
                                            </button>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Window/Level Panel (MIP & X-Ray only) */}
                            {isMipOrXray && (
                                <div className="bg-black/75 backdrop-blur-md rounded-xl p-3 border border-white/10 shadow-2xl">
                                    <div className="flex items-center gap-2 mb-3">
                                        <AppIcon name="SunMedium" size={14} className="text-cyan-400" />
                                        <span className="text-xs font-semibold text-white uppercase tracking-wider">Window / Level</span>
                                    </div>

                                    {/* Brightness (Level/Center) */}
                                    <div className="mb-2.5">
                                        <div className="flex items-center justify-between mb-1">
                                            <span className="text-[10px] text-gray-400 uppercase tracking-wide">Brightness</span>
                                            <span className="text-xs font-mono text-cyan-400">{windowCenter.toFixed(2)}</span>
                                        </div>
                                        <input
                                            type="range"
                                            min={vtkContextRef.current?.dataRange?.[0] ?? 0.0}
                                            max={vtkContextRef.current?.dataRange?.[1] ?? 1.0}
                                            step={0.01}
                                            value={windowCenter}
                                            onChange={(e) => setWindowCenter(Number(e.target.value))}
                                            className="w-full h-1 bg-slate-700 rounded-full appearance-none cursor-pointer accent-cyan-500"
                                        />
                                    </div>

                                    {/* Contrast (Window/Width) */}
                                    <div>
                                        <div className="flex items-center justify-between mb-1">
                                            <span className="text-[10px] text-gray-400 uppercase tracking-wide">Contrast</span>
                                            <span className="text-xs font-mono text-cyan-400">{windowWidth.toFixed(2)}</span>
                                        </div>
                                        <input
                                            type="range"
                                            min={0.01}
                                            max={2.0}
                                            step={0.02}
                                            value={windowWidth}
                                            onChange={(e) => setWindowWidth(Number(e.target.value))}
                                            className="w-full h-1 bg-slate-700 rounded-full appearance-none cursor-pointer accent-cyan-500"
                                        />
                                    </div>

                                    {/* Quick reset */}
                                    <button
                                        onClick={() => {
                                            const d = WL_DEFAULTS[preset] || WL_DEFAULTS.bone;
                                            setWindowCenter(d.center);
                                            setWindowWidth(d.width);
                                        }}
                                        className="mt-2 w-full py-1 text-[10px] text-gray-500 hover:text-white bg-slate-800/50 hover:bg-slate-700/50 rounded transition uppercase tracking-wider"
                                    >
                                        Reset W/L
                                    </button>
                                </div>
                            )}

                            {/* Slab Thickness Panel (MIP & X-Ray) */}
                            {isMipOrXray && (
                                <div className="bg-black/75 backdrop-blur-md rounded-xl p-3 border border-white/10 shadow-2xl">
                                    <div className="flex items-center justify-between mb-2">
                                        <div className="flex items-center gap-2">
                                            <AppIcon name="Scissors" size={14} className="text-cyan-400" />
                                            <span className="text-xs font-semibold text-white uppercase tracking-wider">Slab</span>
                                        </div>
                                        <button
                                            onClick={toggleSlab}
                                            className={'px-2 py-0.5 rounded text-[10px] font-semibold transition ' + (
                                                slabEnabled
                                                    ? 'bg-cyan-500 text-white'
                                                    : 'bg-slate-700 text-gray-400 hover:text-white'
                                            )}
                                        >
                                            {slabEnabled ? 'ON' : 'OFF'}
                                        </button>
                                    </div>
                                    {slabEnabled && (
                                        <div>
                                            <input
                                                type="range"
                                                min={SLAB_MIN_MM}
                                                max={SLAB_MAX_MM}
                                                step={1}
                                                value={slabThickness}
                                                onChange={handleSlabChange}
                                                className="w-full h-1 bg-slate-700 rounded-full appearance-none cursor-pointer accent-cyan-500"
                                            />
                                            <div className="flex items-center justify-between mt-1">
                                                <span className="text-[10px] text-gray-500">{SLAB_MIN_MM}mm</span>
                                                <span className="text-xs font-mono text-cyan-400">{slabThickness}mm</span>
                                                <span className="text-[10px] text-gray-500">{SLAB_MAX_MM}mm</span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* 6-Axis Slab Cropping Panel */}
                            <div className="bg-black/75 backdrop-blur-md rounded-xl p-3 border border-white/10 shadow-2xl">
                                <div className="flex items-center justify-between gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setCropPanelOpen((open) => !open)}
                                        className="flex flex-1 items-center gap-1.5 text-left"
                                    >
                                        <AppIcon name="Crop" size={14} className="text-cyan-400" />
                                        <span className="text-xs font-semibold text-white uppercase tracking-wider">Crop</span>
                                        {isCropBoundsActive(cropBounds) && (
                                            <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                                        )}
                                    </button>
                                    <div className="flex items-center gap-1">
                                        {isCropBoundsActive(cropBounds) && (
                                            <button
                                                type="button"
                                                onClick={handleResetCrop}
                                                className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-cyan-300 hover:bg-cyan-500/20 transition"
                                            >
                                                Reset
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => setCropPanelOpen((open) => !open)}
                                            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                                            aria-label="Toggle 6-axis crop controls"
                                        >
                                            <AppIcon name={cropPanelOpen ? 'ChevronUp' : 'ChevronDown'} size={13} />
                                        </button>
                                    </div>
                                </div>

                                {cropPanelOpen && (
                                    <div className="mt-2.5 space-y-2.5">
                                        {CROP_AXES.map((axis) => {
                                            const [minPct, maxPct] = cropBounds[axis.key] || [0, 100];
                                            return (
                                                <div key={axis.key} className="space-y-1">
                                                    <div className="flex items-center justify-between text-[10px]">
                                                        <span className="font-semibold uppercase tracking-wide text-slate-300">
                                                            {axis.label}
                                                            <span className="ml-1 font-normal normal-case text-slate-500">({axis.rangeLabel})</span>
                                                        </span>
                                                        <span className="font-mono text-cyan-400">{minPct}%–{maxPct}%</span>
                                                    </div>
                                                    <div className="grid grid-cols-2 gap-1.5">
                                                        <input
                                                            type="range"
                                                            min={0}
                                                            max={95}
                                                            step={1}
                                                            value={minPct}
                                                            aria-label={`${axis.label} min crop`}
                                                            onChange={(event) => handleCropAxisChange(axis.key, 'min', event.target.value)}
                                                            className="w-full h-1 bg-slate-700 rounded-full appearance-none cursor-pointer accent-cyan-500"
                                                        />
                                                        <input
                                                            type="range"
                                                            min={5}
                                                            max={100}
                                                            step={1}
                                                            value={maxPct}
                                                            aria-label={`${axis.label} max crop`}
                                                            onChange={(event) => handleCropAxisChange(axis.key, 'max', event.target.value)}
                                                            className="w-full h-1 bg-slate-700 rounded-full appearance-none cursor-pointer accent-cyan-500"
                                                        />
                                                    </div>
                                                </div>
                                            );
                                        })}
                                        <button
                                            type="button"
                                            onClick={handleResetCrop}
                                            disabled={!isCropBoundsActive(cropBounds)}
                                            className="w-full py-1.5 text-[10px] font-semibold uppercase tracking-wider rounded-md border border-slate-700/70 bg-slate-800/70 text-slate-300 hover:bg-slate-700/80 hover:text-white transition disabled:opacity-40 disabled:cursor-not-allowed"
                                        >
                                            Reset Crop
                                        </button>
                                    </div>
                                )}
                            </div>

                            {/* Anatomical Camera Orientation Presets */}
                            <div className="bg-black/75 backdrop-blur-md rounded-xl p-3 border border-white/10 shadow-2xl">
                                <div className="flex items-center justify-between mb-2">
                                    <div className="flex items-center gap-1.5">
                                        <AppIcon name="Compass" size={14} className="text-cyan-400" />
                                        <span className="text-xs font-semibold text-white uppercase tracking-wider">Views</span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={resetCamera}
                                        className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400 hover:bg-slate-800 hover:text-white transition"
                                        title="Reset camera to Anterior"
                                    >
                                        Reset
                                    </button>
                                </div>
                                <div className="grid grid-cols-3 gap-1">
                                    {Object.entries(CAMERA_VIEWS).map(([key, view]) => (
                                        <button
                                            key={key}
                                            type="button"
                                            onClick={() => setCameraView(key)}
                                            className={'py-1.5 rounded-md text-[10px] font-semibold transition ' + (
                                                activeCameraView === key
                                                    ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-500/40'
                                                    : 'bg-slate-800/80 text-gray-400 hover:bg-slate-700 hover:text-white border border-transparent'
                                            )}
                                            title={view.name}
                                        >
                                            {view.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <SinusVolumePanel
                                imageData={vtkContextRef.current?.imageData || null}
                                visible={preset === 'sinus' && showSinusPanel && !loading && !error}
                                scalarStats={effectiveScalarStats}
                                roi={sinusRoi}
                                onRoiChange={setSinusRoi}
                            />

                            {preset === 'bone_density' && showMischPanel && (
                                <div className="bg-black/80 backdrop-blur-md rounded-xl p-3 border border-white/10 shadow-2xl max-h-[68vh] overflow-y-auto">
                                    <div className="mb-2 flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-1.5">
                                            <AppIcon name="BarChart2" size={14} className="text-orange-400" />
                                            <span className="text-xs font-semibold uppercase tracking-wider text-white">Misch Density</span>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            {densityHistogram?.calibration_mode && (
                                                <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                                                    densityHistogram.calibration_mode === 'true_hu'
                                                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                                        : 'bg-amber-500/15 text-amber-200 border border-amber-500/30'
                                                }`}>
                                                    {densityHistogram.calibration_mode === 'true_hu' ? 'CT HU' : 'CBCT Rel'}
                                                </span>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => loadDensityHistogram({ refresh: true, roi: densityRoi })}
                                                disabled={densityLoading}
                                                className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300 transition hover:bg-slate-700 disabled:cursor-wait disabled:opacity-50"
                                            >
                                                {densityLoading ? '...' : 'Refresh'}
                                            </button>
                                        </div>
                                    </div>

                                    {implantPlacements.length > 0 && (
                                        <button
                                            type="button"
                                            onClick={handleSyncDensityRoiToSelectedImplant}
                                            className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-orange-400/40 bg-orange-500/15 px-2.5 py-1.5 text-[10px] font-semibold text-orange-200 transition hover:bg-orange-500/25"
                                        >
                                            <AppIcon name="Crosshair" size={11} />
                                            Use Selected Implant ROI (±8mm)
                                        </button>
                                    )}

                                    <div className="mb-2 grid grid-cols-2 gap-1">
                                        {[
                                            ROI_PRESETS.full_volume,
                                            ROI_PRESETS.full_maxilla,
                                            ROI_PRESETS.right_sinus,
                                            ROI_PRESETS.left_sinus,
                                        ].map((roiPreset) => (
                                            <button
                                                key={roiPreset.id}
                                                type="button"
                                                onClick={() => {
                                                    setDensityRoi(roiPreset.roi);
                                                    setDensityRoiLabel(roiPreset.label);
                                                }}
                                                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] font-medium text-slate-200 transition hover:border-orange-400/60 hover:bg-slate-800"
                                            >
                                                {roiPreset.label}
                                            </button>
                                        ))}
                                    </div>

                                    <div className="mb-2.5">
                                        <RoiAxisSliders
                                            roi={densityRoi}
                                            onChange={(nextRoi) => {
                                                setDensityRoi(nextRoi);
                                                setDensityRoiLabel('Custom ROI');
                                            }}
                                            accentClass="accent-orange-400"
                                        />
                                    </div>

                                    {densityLoading ? (
                                        <div className="flex items-center gap-2 text-xs text-slate-400 py-1">
                                            <AppIcon name="Loader2" size={12} className="animate-spin text-orange-400" />
                                            Computing ROI...
                                        </div>
                                    ) : densityHistogram ? (
                                        <>
                                            <div className="space-y-1.5">
                                                {DENSITY_LEGEND.map((item) => {
                                                    const category = getDensityCategoryData(densityHistogram, item.label);
                                                    const pctVal = Number(category?.percentage ?? 0);
                                                    const rawBackendLabel = densityHistogram.categories?.find((c) => c.code === item.label)?.label;
                                                    const rangeMatch = rawBackendLabel?.match(/\(([^)]+)\)/);
                                                    const displayRange = rangeMatch ? rangeMatch[1] : item.range;
                                                    return (
                                                        <div key={item.label} className="rounded-lg bg-slate-900/60 px-2 py-1.5">
                                                            <div className="flex items-center gap-2">
                                                                <span className={`h-2.5 w-2.5 rounded-full ${item.className}`} />
                                                                <span className="w-6 text-xs font-bold text-white">{item.label}</span>
                                                                <span className="flex-1 text-[10px] text-slate-400">{displayRange}</span>
                                                                <span className="font-mono text-[10px] text-white tabular-nums">
                                                                    {pctVal.toFixed(1)}%
                                                                </span>
                                                            </div>
                                                            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                                                                <div className={`h-full ${item.className}`} style={{ width: `${Math.min(100, Math.max(0, pctVal))}%` }} />
                                                            </div>
                                                            <div className="mt-1 flex items-center justify-between pl-4 text-[10px] text-slate-500 tabular-nums">
                                                                <span>{category?.voxelCount?.toLocaleString?.() || 0} vox</span>
                                                                <span className="font-mono text-slate-300">{category?.volumeMl ?? 0} mL</span>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                            <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1.5 text-[10px] text-slate-400 space-y-0.5">
                                                <div className="flex items-center justify-between">
                                                    <span>{densityRoiLabel}</span>
                                                    <span className="font-mono text-slate-200 tabular-nums">
                                                        {Array.isArray(densityHistogram.roi_dimensions_mm)
                                                            ? `${densityHistogram.roi_dimensions_mm.map((v) => Number(v).toFixed(1)).join('×')} mm`
                                                            : ''}
                                                    </span>
                                                </div>
                                                <div className="flex items-center justify-between">
                                                    <span>Bone voxels / ROI vol</span>
                                                    <span className="font-mono text-slate-200 tabular-nums">
                                                        {(densityHistogram.candidate_voxels ?? densityHistogram.density_voxel_count ?? 0).toLocaleString()}
                                                        {densityHistogram.roi_volume_ml != null ? ` • ${Number(densityHistogram.roi_volume_ml).toFixed(2)} mL` : ''}
                                                    </span>
                                                </div>
                                            </div>
                                            {densityHistogram.calibration_note && (
                                                <p className="mt-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-1 text-[10px] leading-snug text-amber-200/90">
                                                    {densityHistogram.calibration_note}
                                                </p>
                                            )}
                                        </>
                                    ) : (
                                        <p className="text-xs text-slate-500">No density data available.</p>
                                    )}
                                    {densityError && (
                                        <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-950/40 px-2 py-1.5 text-[10px] text-amber-200">
                                            {densityError}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    {/* ─── Series Sidebar ────────────────────────────── */}
                    <SeriesSidebar
                        study={study}
                        currentSeriesUid={seriesUid}
                        defaultTab="captures"
                        onSelectSeries={(series) => {
                            setShowSeriesPanel(false);
                            if (onSwitchSeries) {
                                onSwitchSeries(series);
                            }
                        }}
                        visible={showSeriesPanel}
                        onSelectCapture={onOpenCapture ? (capture) => {
                            setShowSeriesPanel(false);
                            onOpenCapture(capture);
                        } : null}
                        onClose={() => setShowSeriesPanel(false)}
                        position="right"
                    />

                    <MetadataPanel
                        visible={showMetadataPanel}
                        onClose={() => setShowMetadataPanel(false)}
                        metadata={metadata}
                        geometryReport={geometryReport}
                        loading={metadataLoading}
                        error={metadataError}
                        study={study}
                        studyKey={studyKey}
                        seriesUid={seriesUid}
                        title="DICOM Info"
                    />

                    <ReportExportModal
                        visible={reportModalOpen}
                        onClose={() => setReportModalOpen(false)}
                        onConfirm={handleExportReport}
                        initialValues={reportInitialValues}
                        exporting={exportingReport}
                        clinicName={clinicName}
                        warningMessage={reportWarningMessage}
                    />

                    <RegionCaptureOverlay
                        active={regionCaptureMode && !loading && !error}
                        capturing={regionCapturing}
                        error={captureSaveError}
                        getMmPerViewportPx={getMmPerViewportPx}
                        computePhysicalSize={computeCapturePhysicalPreview}
                        onCapture={executeOrthoRegionCapture}
                        onCancel={() => {
                            setCaptureSaveError('');
                            setRegionCaptureMode(false);
                        }}
                    />

                    {captureToast && (
                        <div className="absolute bottom-5 right-5 z-[110] flex items-center gap-3 rounded-xl border border-emerald-500/45 bg-slate-950/95 px-4 py-2.5 text-xs text-slate-100 shadow-2xl backdrop-blur">
                            <AppIcon name="CheckCircle2" size={16} className="text-emerald-400 shrink-0" />
                            <span>
                                Saved to Case <strong className="text-white">&ldquo;{captureToast.title}&rdquo;</strong>
                            </span>
                            {typeof onOpenCapture === 'function' && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        const c = captureToast.capture;
                                        const caseInfo = captureToast.caseInfo;
                                        setCaptureToast(null);
                                        onOpenCapture(c, caseInfo);
                                    }}
                                    className="rounded-lg bg-cyan-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-cyan-400"
                                >
                                    Open 2D
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => setCaptureToast(null)}
                                className="rounded p-0.5 text-slate-400 hover:text-white"
                            >
                                <AppIcon name="X" size={14} />
                            </button>
                        </div>
                    )}

                    <CaptureCaseModal
                        open={Boolean(captureDraft)}
                        captureDraft={captureDraft}
                        saving={captureSaving}
                        error={captureSaveError}
                        onConfirm={handleConfirmSaveCapture}
                        onClose={clearCaptureDraft}
                    />

                    {!loading && !error && viewerSize.width > 0 && viewerSize.height > 0 && snapshotOverlayAnnotations.length > 0 && (
                        <AnnotationCanvas
                            width={viewerSize.width}
                            height={viewerSize.height}
                            sourceWidth={viewerSize.width}
                            sourceHeight={viewerSize.height}
                            viewportSize={viewerSize}
                            imageBounds={{ x: 0, y: 0, width: viewerSize.width, height: viewerSize.height }}
                            active={false}
                            tool="select"
                            annotations={snapshotOverlayAnnotations}
                            onChange={() => { }}
                            className="pointer-events-none absolute inset-0 z-[14]"
                        />
                    )}

                    {!loading && !error && viewerSize.width > 0 && viewerSize.height > 0 && visible3DAnnotations.length > 0 && (
                        <AnnotationCanvas
                            width={viewerSize.width}
                            height={viewerSize.height}
                            sourceWidth={viewerSize.width}
                            sourceHeight={viewerSize.height}
                            viewportSize={viewerSize}
                            imageBounds={{ x: 0, y: 0, width: viewerSize.width, height: viewerSize.height }}
                            active={false}
                            tool={annotationTool}
                            annotations={visible3DAnnotations}
                            onChange={handleAnnotationsChange}
                            reviewMode={reviewMode}
                            onReviewAnnotation={handleReviewAnnotation}
                            className="absolute inset-0 z-[15]"
                        />
                    )}

                    {!loading && !error && viewerSize.width > 0 && viewerSize.height > 0 && (
                        <Volume3DOverlayLayer
                            annotateMode={annotateMode}
                            annotationTool={annotationTool}
                            brushOperation={brushOperation}
                            brushRadiusMm={brushRadiusMm}
                            commitTextDraft3D={commitTextDraft3D}
                            hiddenAnnotationCount={hiddenAnnotationCount}
                            isWorldBrushAnnotation={isWorldBrushAnnotation}
                            measureMode3D={measureMode3D}
                            measurePoints={measurePoints}
                            measurements3D={measurementLabels}
                            measurementLabelStore={measurementLabelStoreRef.current}
                            measurementLabelsVisible={measurementLabelsVisible}
                            measurementPreview={measurementPreview}
                            measurementScreenOverlays={measurementScreenOverlays}
                            onMoveMeasurementLabel={onMoveMeasurementLabel}
                            onRenameMeasurement={onRenameMeasurement}
                            projectedSnapshotWorldOverlayAnnotations={projectedSnapshotWorldOverlayAnnotations}
                            projectedWorldOverlayAnnotations={projectedWorldOverlayAnnotations}
                            selectedWorldAnnotation={selectedWorldAnnotation}
                            setTextDraft3D={setTextDraft3D}
                            textDraft3D={textDraft3D}
                            textDraftScreenPoint={textDraftScreenPoint}
                            worldOverlayPreview={worldOverlayPreview}
                        />
                    )}

                    {surfacePickLoading && annotateMode && annotationTool !== 'select' && (
                        <div className="pointer-events-none absolute left-1/2 top-1/2 z-30 -translate-x-1/2 -translate-y-1/2">
                            <div className="flex flex-col items-center gap-3 rounded-2xl border border-amber-500/30 bg-slate-950/85 px-6 py-4 backdrop-blur">
                                <div className="flex items-center gap-2 text-amber-200">
                                    <AppIcon name="Loader2" size={18} className="animate-spin" />
                                    <span className="text-sm font-semibold">Preparing surface mesh...</span>
                                </div>
                                <p className="max-w-xs text-center text-xs text-slate-400">
                                    Building pickable surface for 3D annotation. Large CBCT data can take a few seconds.
                                </p>
                                <div className="h-1 w-48 overflow-hidden rounded-full bg-slate-800">
                                    <div className="h-full w-3/5 animate-pulse rounded-full bg-amber-500/70" />
                                </div>
                            </div>
                        </div>
                    )}

                    {slabEnabled && isMipOrXray && !loading && !error && (
                        <div className="pointer-events-none absolute inset-0 z-[16]">
                            <div
                                className="absolute left-0 right-0 border-t border-dashed border-cyan-400/40"
                                style={{ top: `${Math.max(0, 50 - (slabThickness / 2))}%` }}
                            />
                            <div
                                className="absolute left-0 right-0 border-t border-dashed border-cyan-400/40"
                                style={{ top: `${Math.min(100, 50 + (slabThickness / 2))}%` }}
                            />
                            <div className="absolute right-16 top-1/2 -translate-y-1/2 text-[10px] font-mono text-cyan-400/70">
                                Slab {slabThickness}mm
                            </div>
                        </div>
                    )}

                    {showNerveOverlay && nerveInfo && (
                        <div className="absolute right-3 top-16 z-20 rounded-xl border border-yellow-500/30 bg-yellow-500/15 px-3 py-2 text-xs text-yellow-100 backdrop-blur">
                            Nerve canal confidence {(Number(nerveInfo.confidence || 0) * 100).toFixed(0)}%
                        </div>
                    )}

                    {!loading && !error && (preset === 'density' || preset === 'bone_density') && (
                        <div
                            data-xcore-ui="true"
                            className="absolute bottom-12 right-3 z-20 rounded-xl border border-slate-700 bg-black/70 p-2 backdrop-blur-sm"
                            onPointerDown={stopViewportUiPropagation}
                        >
                            <div className="mb-1 text-[9px] font-bold uppercase tracking-widest text-slate-400">Misch</div>
                            {DENSITY_LEGEND.map((item) => (
                                <div key={item.label} className="flex items-center gap-1.5 py-0.5">
                                    <span className={`h-2.5 w-2.5 rounded-sm ${item.className}`} />
                                    <span className="w-5 text-[9px] font-bold text-white">{item.label}</span>
                                    <span className="text-[9px] text-slate-400">{item.range}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {deepDentalAiEnabled && (aiReportOpen || aiReport || aiReportLoading || aiReportError) && (
                        <div className="absolute bottom-14 left-1/2 z-30 w-[min(720px,calc(100%-32px))] -translate-x-1/2 overflow-hidden rounded-2xl border border-cyan-500/20 bg-slate-950/90 text-slate-100 shadow-2xl backdrop-blur">
                            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
                                <div className="flex items-center gap-2">
                                    <AppIcon name="Sparkles" size={15} className="text-cyan-300" />
                                    <span className="text-xs font-semibold uppercase tracking-wider">AI Preliminary Report</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button
                                        onClick={generateAIReport}
                                        disabled={aiReportLoading}
                                        className="rounded-lg bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-300 transition hover:bg-slate-700 disabled:opacity-50"
                                    >
                                        Regenerate
                                    </button>
                                    <button
                                        onClick={() => setAiReportOpen((current) => !current)}
                                        className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                                    >
                                        <AppIcon name={aiReportOpen ? 'ChevronDown' : 'ChevronUp'} size={14} />
                                    </button>
                                </div>
                            </div>
                            {aiReportOpen && (
                                <div className="px-4 py-3">
                                    {aiReportLoading ? (
                                        <div className="flex items-center gap-2 text-sm text-slate-300">
                                            <AppIcon name="Loader2" size={16} className="animate-spin text-cyan-300" />
                                            Generating report...
                                        </div>
                                    ) : aiReportError ? (
                                        <p className="text-sm text-red-200">{aiReportError}</p>
                                    ) : (
                                        <p className="text-sm leading-relaxed text-slate-100">{aiReport || 'No report generated yet.'}</p>
                                    )}
                                    <p className="mt-2 text-[11px] text-amber-200/80">AI-generated preliminary assessment — requires radiologist review.</p>
                                </div>
                            )}
                        </div>
                    )}

                    <AnnotationHistoryPanel
                        visible={historyOpen}
                        snapshots={snapshots}
                        loading={snapshotsLoading}
                        selectedSnapshotId={snapshotOverlay?.id || ''}
                        onClose={() => setHistoryOpen(false)}
                        onRefresh={refreshSnapshots}
                        onSelectSnapshot={handleSelectSnapshotOverlay}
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
                        measurementCount={measurementCount}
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

                    {/* ─── Mode Label Badge ──────────────────────────── */}
                    {!loading && !error && (() => {
                        const badge = getPresetBadgeInfo(preset, inverted);
                        return (
                            <div className="pointer-events-none absolute top-3 right-3 z-20">
                                <div className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-widest border backdrop-blur-sm ${badge.toneClass}`}>
                                    {badge.label}
                                </div>
                            </div>
                        );
                    })()}

                    {/* ─── Bottom Status Bar ─────────────────────────── */}
                    {!loading && !error && !nerveTraceCanalId && (
                        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 bg-black/60 backdrop-blur-md px-5 py-2 rounded-full text-white text-[11px] border border-white/10 shadow-2xl">
                            <span className="flex items-center gap-3">
                                <span className="text-gray-400">Drag: Rotate</span>
                                <span className="text-white/20">{'\u2022'}</span>
                                <span className="text-gray-400">Right-click: Pan</span>
                                <span className="text-white/20">{'\u2022'}</span>
                                <span className="text-gray-400">Scroll: Zoom</span>
                                <span className="text-white/20">{'\u2022'}</span>
                                <span className="text-slate-300">Quality: {QUALITY_SETTINGS[volumeTier]?.label || volumeTier}</span>
                                {isMipOrXray && (
                                    <>
                                        <span className="text-white/20">{'\u2022'}</span>
                                        <span className="text-cyan-400/80">W/L: Use left panel sliders</span>
                                    </>
                                )}
                            </span>
                        </div>
                    )}
                </div>
              </div>

              {implantPlannerOpen && (
                <aside
                    data-xcore-ui="true"
                    aria-label="Implant Plan Side Panel"
                    className={`relative z-30 flex h-full shrink-0 flex-col border-l border-slate-800 bg-slate-950 ${linkedMode ? 'w-[300px]' : 'w-[324px]'}`}
                >
                    {!readOnly && implantSyncState !== 'idle' && (
                        <div
                            role="status"
                            aria-live="polite"
                            className={`flex items-center justify-between border-b px-3 py-1.5 text-[11px] font-medium ${
                                implantSyncState === 'conflict'
                                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                                    : implantSyncState === 'failed'
                                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                                        : implantSyncState === 'saving' || implantSyncState === 'loading'
                                            ? 'border-sky-500/30 bg-sky-500/10 text-sky-200'
                                            : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                            }`}
                        >
                            <span>
                                {implantSyncState === 'loading' && 'Loading server plan…'}
                                {implantSyncState === 'saving' && 'Saving plan…'}
                                {implantSyncState === 'saved' && `Saved to server (v${implantSyncVersion})`}
                                {implantSyncState === 'conflict' && 'Plan updated on another device'}
                                {implantSyncState === 'failed' && 'Server sync failed'}
                            </span>
                            {implantSyncState === 'failed' && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        const numericStudyId = Number(study?.id);
                                        if (!serverPlanHydratedRef.current) {
                                            setImplantSyncReloadTick((t) => t + 1);
                                        } else if (Number.isFinite(numericStudyId) && numericStudyId > 0) {
                                            persistImplantPlanToServer(numericStudyId, seriesUid || 'default', implantPlacements, nerveCanals);
                                        }
                                    }}
                                    className="rounded border border-rose-400/50 bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500/30"
                                >
                                    Retry
                                </button>
                            )}
                            {implantSyncState === 'conflict' && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (implantSyncDirtyRef.current && !window.confirm('Reloading will discard your unsaved local implant changes. Continue?')) {
                                            return;
                                        }
                                        implantConflictLockedRef.current = false;
                                        setImplantSyncReloadTick((t) => t + 1);
                                    }}
                                    className="rounded border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-500/30"
                                >
                                    Reload
                                </button>
                            )}
                        </div>
                    )}
                    <ImplantPlanner
                        dockedRight
                        onClose={() => {
                            setImplantPlannerOpen(false);
                            setImplantPlaceMode(false);
                            setNerveTraceCanalId(null);
                            syncVolumeRenderState(vtkContextRef.current);
                        }}
                        brand={implantBrand}
                        geometryType={implantGeometryType}
                        diameter={implantDiameter}
                        length={implantLength}
                        placementCount={implantPlacements.length}
                        placements={implantPlacements}
                        selectedImplantId={selectedImplantId}
                        clearancesById={implantClearancesById}
                        hasNerveOverlay={nerveCanals.some((c) => c.visible && c.points.length >= 2) || (showNerveOverlay && Boolean(nerveInfo?.centerline?.length))}
                        hasCollisions={implantCollisions.length > 0}
                        hasBoundaryWarnings={implantBoundaryWarnings.length > 0}
                        hasNerveWarnings={implantNerveWarnings.length > 0}
                        safetyZonesVisible={implantSafetyZonesVisible}
                        translucentBone={translucentBone}
                        nerveCanals={nerveCanals}
                        activeNerveCanalId={activeNerveCanalId}
                        nerveTraceCanalId={nerveTraceCanalId}
                        placeMode={implantPlaceMode}
                        linkedMode={linkedMode}
                        canFocusInMpr={linkedMode || typeof onSwitchToLinkedMode === 'function'}
                        onBrandChange={setImplantBrand}
                        onGeometryTypeChange={setImplantGeometryType}
                        onDiameterChange={setImplantDiameter}
                        onLengthChange={setImplantLength}
                        onSelectImplant={setSelectedImplantId}
                        onUpdateSelectedImplant={handleUpdateSelectedImplant}
                        onDeleteImplant={handleDeleteImplant}
                        onFocusInMpr={handleFocusImplantInMpr}
                        onExportStl={handleExportImplantStl}
                        onToggleSafetyZones={() => setImplantSafetyZonesVisible((current) => !current)}
                        onToggleTranslucentBone={() => setTranslucentBone((current) => !current)}
                        onSelectNerveCanal={setActiveNerveCanalId}
                        onStartTraceNerveCanal={handleStartTraceNerveCanal}
                        onFinishTraceNerveCanal={handleFinishTraceNerveCanal}
                        onUndoNervePoint={handleUndoNervePoint}
                        onClearNerveCanal={handleClearNerveCanal}
                        onToggleNerveCanalVisible={handleToggleNerveCanalVisible}
                        onChangeNerveDiameter={handleChangeNerveDiameter}
                        onToggleNerveCanalVerified={handleToggleNerveCanalVerified}
                        readOnly={readOnly}
                        onTogglePlaceMode={() => activateExclusiveTool('implantPlace')}
                        canUndo={canUndoImplant(implantHistory)}
                        canRedo={canRedoImplant(implantHistory)}
                        onUndo={handleUndoImplant}
                        onRedo={handleRedoImplant}
                        onClear={clearImplants}
                    />
                </aside>
              )}
              {nervePanelOpen && !implantPlannerOpen && (
                <aside
                    data-xcore-ui="true"
                    aria-label="Nerve Canal Side Panel"
                    className={`relative z-30 flex h-full shrink-0 flex-col border-l border-slate-800 bg-slate-950 ${linkedMode ? 'w-[300px]' : 'w-[324px]'}`}
                >
                    <NerveCanalPanel
                        onClose={() => {
                            setNervePanelOpen(false);
                            setNerveTraceCanalId(null);
                            syncVolumeRenderState(vtkContextRef.current);
                        }}
                        nerveCanals={nerveCanals}
                        activeNerveCanalId={activeNerveCanalId}
                        nerveTraceCanalId={nerveTraceCanalId}
                        translucentBone={translucentBone}
                        onToggleTranslucentBone={() => setTranslucentBone((current) => !current)}
                        onSelectNerveCanal={setActiveNerveCanalId}
                        onStartTraceNerveCanal={handleStartTraceNerveCanal}
                        onFinishTraceNerveCanal={handleFinishTraceNerveCanal}
                        onUndoNervePoint={handleUndoNervePoint}
                        onClearNerveCanal={handleClearNerveCanal}
                        onToggleNerveCanalVisible={handleToggleNerveCanalVisible}
                        onChangeNerveDiameter={handleChangeNerveDiameter}
                    />
                </aside>
              )}
            </div>
        </div>
    );
};

export default React.memo(VolumeViewer3D);
