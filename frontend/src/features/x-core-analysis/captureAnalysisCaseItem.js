import { buildCanonical2DReportRenders } from './canonicalReportRender.mjs';
import { getAccessToken } from '../../utils/auth/tokenStorage';
import { buildImagingUrl, buildStudyAssetParams } from '../../pages/dentist-portal/x-core/utils/imagingUrl';
import { drawAnnotations } from '../../pages/dentist-portal/x-core/utils/reportUtils';
import {
  isPersistedMeasurementRecord,
  measurement2DFromRecord,
} from '../../pages/dentist-portal/x-core/utils/clinicalPersistenceRecords.mjs';
import {
  computePerioBoneLoss,
  computeThreePointAngle,
} from '../../pages/dentist-portal/x-core/utils/annotationGeometry.mjs';
import { extractSeriesManualCalibration } from '../../pages/dentist-portal/x-core/utils/calibrationPresets.mjs';
import { resolve2DCalibration } from '../../pages/dentist-portal/x-core/utils/viewerControls.mjs';
import { computeSourceInstanceKey } from './domain.mjs';

const MEASUREMENT_COLOR = '#1D9E75';
const SCALE_BAR_OPTIONS_MM = [1, 2, 5, 10, 20, 25, 50, 100];

const drawMeasurementOverlayOffscreen = (ctx, measurements = [], pixelSpacing = null) => {
  if (!measurements.length) return;
  ctx.save();
  measurements.forEach((measurement) => {
    if ((measurement.kind === 'angle' || measurement.kind === 'perio') && Array.isArray(measurement.points) && measurement.points.length === 3) {
      const [p0, p1, p2] = measurement.points;
      if (measurement.kind === 'angle') {
        const calc = computeThreePointAngle(p0, p1, p2);
        ctx.strokeStyle = '#38bdf8';
        ctx.fillStyle = '#38bdf8';
        ctx.lineWidth = 1.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        if (calc.valid) {
          const arcR = Math.max(14, Math.min(34, Math.min(calc.arm1Length, calc.arm2Length) * 0.32));
          ctx.beginPath();
          ctx.arc(p1.x, p1.y, arcR, calc.startAngle, calc.endAngle, !calc.sweepClockwise);
          ctx.stroke();
        }
        [p0, p1, p2].forEach((pt) => {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 2.8, 0, Math.PI * 2);
          ctx.fill();
        });
        const label = calc.label;
        const pillWidth = Math.max(54, label.length * 7.2 + 14);
        const lx = p1.x + ((calc.bisector?.x || 0) * 32);
        const ly = p1.y + ((calc.bisector?.y || -1) * 32);
        ctx.fillStyle = 'rgba(9, 13, 22, 0.92)';
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx - (pillWidth / 2), ly - 10, pillWidth, 20, 10);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f8fafc';
        ctx.font = '600 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, lx, ly + 0.5);
        return;
      }

      const perio = computePerioBoneLoss(p0, p1, p2, pixelSpacing);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.9)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (perio.projectedCrest) {
        ctx.strokeStyle = perio.color;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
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
      ctx.fillStyle = 'rgba(9, 13, 22, 0.94)';
      ctx.strokeStyle = perio.color;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(midX - (pillWidth / 2), midY - 24, pillWidth, 20, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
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
    const distancePx = Math.hypot(dx, dy);
    const distanceMm = pixelSpacing ? distancePx * pixelSpacing : null;
    const label = distanceMm != null ? `${distanceMm.toFixed(2)} mm` : `${distancePx.toFixed(1)} px`;
    const midX = (measurement.start.x + measurement.end.x) / 2;
    const midY = (measurement.start.y + measurement.end.y) / 2;
    const pillWidth = Math.max(60, label.length * 7 + 14);

    ctx.fillStyle = 'rgba(9, 13, 22, 0.92)';
    ctx.strokeStyle = 'rgba(29, 158, 117, 0.65)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(midX - (pillWidth / 2), midY - 24, pillWidth, 20, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, midX, midY - 13);
  });
  ctx.restore();
};

const getScaleBarOffscreen = (imageWidth, imageHeight, zoom, pixelSpacing) => {
  if (!imageWidth || !imageHeight || !pixelSpacing || pixelSpacing <= 0 || !zoom) return null;
  const maxImagePx = Math.min(imageWidth * 0.28, 180 / Math.max(zoom, 0.1));
  const selectedMm = SCALE_BAR_OPTIONS_MM.find((mm) => (mm / pixelSpacing) >= 48 && (mm / pixelSpacing) <= maxImagePx)
    || SCALE_BAR_OPTIONS_MM.find((mm) => (mm / pixelSpacing) >= 24)
    || SCALE_BAR_OPTIONS_MM[0];
  return {
    label: `${selectedMm} mm`,
    lengthPx: selectedMm / pixelSpacing,
    x: 18,
    y: Math.max(30, imageHeight - 28),
  };
};

const drawScaleBarOffscreen = (ctx, scaleBar) => {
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

function buildCssFilterFromMetadata(meta = {}) {
  const parts = [];
  if (meta?.invert) parts.push('invert(100%)');
  const wc = Number(meta?.window_center);
  const ww = Number(meta?.window_width);
  if (Number.isFinite(wc) && Math.abs(wc - 0.5) > 1e-4) {
    const brightness = Math.max(0.2, Math.min(3.0, wc / 0.5));
    parts.push(`brightness(${brightness.toFixed(2)})`);
  }
  if (Number.isFinite(ww) && ww > 0 && Math.abs(ww - 1.0) > 1e-4) {
    const contrast = Math.max(0.2, Math.min(3.0, 1 / ww));
    parts.push(`contrast(${contrast.toFixed(2)})`);
  }
  return parts.length ? parts.join(' ') : 'none';
}

function loadOffscreenImage(blobUrl, signal = null) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const onAbort = () => {
      const err = new Error('Recapture dibatalkan.');
      err.name = 'AbortError';
      reject(err);
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener?.('abort', onAbort, { once: true });
    img.onload = () => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve(img);
    };
    img.onerror = () => {
      signal?.removeEventListener?.('abort', onAbort);
      reject(new Error('Gagal mendekode citra radiografi untuk recapture.'));
    };
    img.src = blobUrl;
  });
}

/**
 * Offscreen canonical render recapture for 2D radiographs and single-plane MPR
 * slices directly from the Analysis Case Workspace without opening each viewer.
 */
export async function recaptureAnalysisCaseItemOffscreen({
  item,
  study = null,
  eligibility,
  annotations = [],
  saveRender,
  signal = null,
}) {
  if (!item || typeof saveRender !== 'function') {
    throw new Error('Konfigurasi recapture tidak valid.');
  }

  const studyKey = study?.folderName || item.study_id;
  const prevMeta = item?.report_renders?.annotated?.render_metadata
    || item?.report_renders?.clean?.render_metadata
    || {};

  let imageUrl;
  if (eligibility?.mode === 'offscreen_capture' && eligibility.captureId) {
    imageUrl = `/api/v1/x-core/captures/${eligibility.captureId}/image`;
  } else {
    let endpoint;
    let extraParams = {};
    if (eligibility?.mode === 'offscreen_slice') {
      endpoint = `/stream/${studyKey}/${eligibility.axis}/${eligibility.sliceIndex}`;
      extraParams = {
        series_uid: item.series_uid,
        ...(Number.isFinite(Number(prevMeta.window_center)) ? { wc: Number(prevMeta.window_center) } : {}),
        ...(Number.isFinite(Number(prevMeta.window_width)) && Number(prevMeta.window_width) > 0
          ? { ww: Number(prevMeta.window_width) }
          : {}),
      };
    } else {
      endpoint = `/image/${studyKey}/${item.series_uid}`;
      extraParams = {
        ...(item.sop_instance_uid ? { sop_instance_uid: item.sop_instance_uid } : {}),
        ...(item.frame_index != null ? { frame: item.frame_index } : {}),
      };
    }
    imageUrl = buildImagingUrl(endpoint, buildStudyAssetParams(study, extraParams));
  }

  const token = getAccessToken();
  const response = await fetch(imageUrl, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal,
  });

  if (!response.ok) {
    throw new Error(`Gagal memuat sumber radiografi (${response.status}).`);
  }

  const spacingHeader = response.headers.get('X-Pixel-Spacing-Mm') || response.headers.get('X-Pixel-Spacing');
  const headerSpacing = spacingHeader ? Number.parseFloat(spacingHeader) : Number.NaN;
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);

  try {
    const img = await loadOffscreenImage(objectUrl, signal);
    const sourceWidth = img.naturalWidth || 0;
    const sourceHeight = img.naturalHeight || 0;
    if (sourceWidth <= 0 || sourceHeight <= 0) {
      throw new Error('Dimensi citra radiografi tidak valid.');
    }

    const isSlice = eligibility?.mode === 'offscreen_slice';
    const rawAnnotations = Array.isArray(annotations) ? annotations : [];
    const scopedForView = isSlice
      ? rawAnnotations.filter((ann) => {
        const annAxis = String(ann?.slice_axis || ann?.sliceAxis || eligibility.axis).toLowerCase();
        const annSlice = ann?.slice_index ?? ann?.sliceIndex ?? eligibility.sliceIndex;
        return annAxis === eligibility.axis && Number(annSlice) === Number(eligibility.sliceIndex);
      })
      : rawAnnotations;

    const clinicalAnnotations = scopedForView.filter((ann) => !isPersistedMeasurementRecord(ann));
    const measurementRecords = scopedForView.filter((ann) => isPersistedMeasurementRecord(ann));
    const measurements2D = !isSlice
      ? measurementRecords
        .map((record) => measurement2DFromRecord(record, { sourceWidth, sourceHeight }))
        .filter(Boolean)
      : [];

    const savedManual = extractSeriesManualCalibration(study, item.series_uid);
    const prevSpacing = Number(prevMeta?.pixel_spacing);
    const calibration = isSlice
      ? {
        isCalibrated: Number.isFinite(headerSpacing) && headerSpacing > 0,
        mmPerPixel: Number.isFinite(headerSpacing) && headerSpacing > 0 ? headerSpacing : null,
      }
      : resolve2DCalibration({
        calibrationFactor: savedManual?.mmPerPixel
          || (Number.isFinite(prevSpacing) && prevSpacing > 0 && Math.abs(prevSpacing - 1) > 1e-6 ? prevSpacing : null),
        pixelSpacing: Number.isFinite(headerSpacing) ? headerSpacing : null,
        seriesUid: item.series_uid,
      });

    const imageFilter = isSlice
      ? (prevMeta?.invert ? 'invert(100%)' : 'none')
      : buildCssFilterFromMetadata(prevMeta);

    const renders = buildCanonical2DReportRenders({
      image: img,
      sourceWidth,
      sourceHeight,
      imageFilter,
      annotations: clinicalAnnotations,
      markerAnnotations: scopedForView,
      measurements: measurements2D,
      findings: item.structured_findings || [],
      pixelSpacing: calibration.mmPerPixel,
      drawAnnotations,
      drawMeasurements: drawMeasurementOverlayOffscreen,
      drawScaleBar: calibration.isCalibrated ? drawScaleBarOffscreen : null,
      getScaleBar: calibration.isCalibrated ? getScaleBarOffscreen : null,
      metadata: {
        case_item_id: item.id,
        study_id: item.study_id,
        series_uid: item.series_uid,
        source_instance_key: computeSourceInstanceKey(item),
        source_kind: item.source_kind || null,
        viewer_type: isSlice ? 'slice' : '2d',
        window_center: Number.isFinite(Number(prevMeta.window_center)) ? Number(prevMeta.window_center) : null,
        window_width: Number.isFinite(Number(prevMeta.window_width)) && Number(prevMeta.window_width) > 0
          ? Number(prevMeta.window_width)
          : null,
        invert: Boolean(prevMeta.invert),
        rotation: 0,
        slice_axis: isSlice ? eligibility.axis : null,
        slice_index: isSlice ? eligibility.sliceIndex : null,
        annotation_revision: scopedForView.map((entry) => `${entry.id}:${entry.updated_at || entry.created_at || ''}`).join('|'),
      },
    });

    return await saveRender(renders);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * X-Core Phase 7 Capture Orchestrator
 * Deterministic execution pipeline for capturing analysis case report renders.
 * 
 * Hard Rules:
 * 1. Image must be fully loaded (complete && naturalWidth > 0).
 * 2. Annotations must be hydrated (persistence.hydrated === true).
 * 3. Annotation flush must succeed. NO in-memory fallback if flush fails to preserve DB-report integrity.
 */
export async function captureAnalysisCaseItem({
  imgRef,
  annotations = [],
  measurementClinicalRecords = [],
  measurements = [],
  findings = [],
  persistence = null,
  onCaptureForCase,
  analysisCaseContext,
  study,
  seriesUid,
  effectiveImageFilter = 'none',
  effectivePixelSpacing = null,
  windowCenter = null,
  windowWidth = null,
  inverted = false,
  drawAnnotations,
  drawMeasurements,
  drawScaleBar,
  getScaleBar,
  forcedAnnotations = null,
}) {
  if (!onCaptureForCase) {
    throw new Error('Callback onCaptureForCase tidak tersedia.');
  }

  // 1. Image Readiness Guard
  const img = imgRef?.current;
  const sourceWidth = img?.naturalWidth || 0;
  const sourceHeight = img?.naturalHeight || 0;
  if (!img || !img.complete || sourceWidth <= 0 || sourceHeight <= 0) {
    throw new Error('Radiografi belum selesai dimuat oleh browser.');
  }

  // 2. Annotation Hydration Guard
  if (persistence && typeof persistence.hydrated === 'boolean' && !persistence.hydrated) {
    throw new Error('Anotasi sedang dimuat, harap tunggu.');
  }

  // 3. Flush Pending Annotations (HARD PREREQUISITE: stop on failure)
  let activeAnnotations = Array.isArray(forcedAnnotations) ? forcedAnnotations : annotations;
  if (persistence && typeof persistence.flushPendingSave === 'function') {
    try {
      const saveResult = await persistence.flushPendingSave();
      if (saveResult && Array.isArray(saveResult.annotations) && !Array.isArray(forcedAnnotations)) {
        activeAnnotations = saveResult.annotations;
      }
    } catch (flushError) {
      console.error('[CaptureOrchestrator] flushPendingSave failed:', flushError);
      const apiMessage = String(
        flushError?.payload?.error
        || flushError?.message
        || ''
      ).trim();
      throw new Error(apiMessage
        ? `Anotasi belum berhasil disimpan ke database: ${apiMessage}`
        : 'Anotasi belum berhasil disimpan ke database. Harap coba lagi.');
    }
  }

  // 4. Build Canonical 2D Report Renders
  const renders = buildCanonical2DReportRenders({
    image: img,
    sourceWidth,
    sourceHeight,
    imageFilter: effectiveImageFilter,
    annotations: activeAnnotations,
    markerAnnotations: [...activeAnnotations, ...measurementClinicalRecords],
    measurements,
    findings: analysisCaseContext?.structuredFindings || analysisCaseContext?.structured_findings || findings || [],
    pixelSpacing: effectivePixelSpacing,
    drawAnnotations,
    drawMeasurements,
    drawScaleBar,
    getScaleBar,
    metadata: {
      case_item_id: analysisCaseContext?.itemId,
      study_id: study?.id,
      series_uid: seriesUid,
      source_instance_key: analysisCaseContext?.sourceInstanceKey || analysisCaseContext?.source_instance_key || null,
      source_kind: analysisCaseContext?.sourceKind || analysisCaseContext?.source_kind || null,
      window_center: windowCenter,
      window_width: windowWidth,
      invert: Boolean(inverted),
      rotation: 0,
      annotation_revision: activeAnnotations.map((entry) => `${entry.id}:${entry.updated_at || entry.created_at || ''}`).join('|'),
    },
  });

  // 5. Persist Render via Backend API
  const persistedResult = await onCaptureForCase(renders);
  return persistedResult;
}
