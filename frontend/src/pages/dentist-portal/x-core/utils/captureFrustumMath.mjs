export const CAPTURE_PHYSICAL_PRESETS = [
  { id: 'bitewing', label: 'Bitewing', subtitle: '41×31 mm', widthMm: 41, heightMm: 31, ratio: 41 / 31, radiographType: 'BITEWING' },
  { id: 'periapical', label: 'Periapical', subtitle: '31×41 mm', widthMm: 31, heightMm: 41, ratio: 31 / 41, radiographType: 'OTHER' },
  { id: 'anterior_pa', label: 'Anterior PA', subtitle: '24×40 mm', widthMm: 24, heightMm: 40, ratio: 24 / 40, radiographType: 'OTHER' },
  { id: 'single_tooth', label: 'Single Tooth', subtitle: '25×25 mm', widthMm: 25, heightMm: 25, ratio: 1, radiographType: 'OTHER' },
  { id: 'free', label: 'Free', subtitle: 'Drag', widthMm: null, heightMm: null, ratio: null, radiographType: 'OTHER' },
];

export const CAPTURE_ASPECT_PRESETS = CAPTURE_PHYSICAL_PRESETS;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const vecSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vecScale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const vecDot = (a, b) => (a[0] * b[0]) + (a[1] * b[1]) + (a[2] * b[2]);
const vecCross = (a, b) => [
  (a[1] * b[2]) - (a[2] * b[1]),
  (a[2] * b[0]) - (a[0] * b[2]),
  (a[0] * b[1]) - (a[1] * b[0]),
];
const vecLen = (a) => Math.hypot(a[0], a[1], a[2]);
const vecNorm = (a) => {
  const len = vecLen(a);
  if (!Number.isFinite(len) || len < 1e-12) return [0, 0, 1];
  return [a[0] / len, a[1] / len, a[2] / len];
};

export function clampSelectionRect(rect, viewportW, viewportH, minSizePx = 24) {
  const vw = Math.max(1, Number(viewportW) || 1);
  const vh = Math.max(1, Number(viewportH) || 1);
  const minS = Math.max(4, Math.min(minSizePx, vw, vh));

  let x = Number(rect?.x) || 0;
  let y = Number(rect?.y) || 0;
  let width = Number(rect?.width) || 0;
  let height = Number(rect?.height) || 0;

  if (width < 0) {
    x += width;
    width = -width;
  }
  if (height < 0) {
    y += height;
    height = -height;
  }

  x = clamp(x, 0, Math.max(0, vw - minS));
  y = clamp(y, 0, Math.max(0, vh - minS));
  width = clamp(width, minS, vw - x);
  height = clamp(height, minS, vh - y);

  return { x, y, width, height };
}

export function applyAspectRatioToRect(anchor, current, ratio, viewportW, viewportH) {
  const dx = (current?.x ?? anchor.x) - anchor.x;
  const dy = (current?.y ?? anchor.y) - anchor.y;
  if (!ratio || !Number.isFinite(ratio) || ratio <= 0) {
    return clampSelectionRect({
      x: Math.min(anchor.x, current.x),
      y: Math.min(anchor.y, current.y),
      width: Math.abs(dx),
      height: Math.abs(dy),
    }, viewportW, viewportH, 4);
  }

  const signX = dx >= 0 ? 1 : -1;
  const signY = dy >= 0 ? 1 : -1;
  let w = Math.abs(dx);
  let h = Math.abs(dy);
  if (w / Math.max(1, h) > ratio) {
    h = w / ratio;
  } else {
    w = h * ratio;
  }

  const x0 = signX >= 0 ? anchor.x : anchor.x - w;
  const y0 = signY >= 0 ? anchor.y : anchor.y - h;
  return clampSelectionRect({ x: x0, y: y0, width: w, height: h }, viewportW, viewportH, 4);
}

/**
 * Computes an instant screen-space selection rectangle matching a physical dental
 * sensor preset (e.g., Bitewing 41x31 mm) at the active camera scale, centered at
 * `anchorCenter` (defaulting to viewport center) and safely clamped to 88% of viewport.
 */
export function computePresetSelectionRect(
  presetId,
  viewportSize,
  mmPerViewportPx,
  anchorCenter = null,
) {
  const vw = Math.max(64, Number(viewportSize?.width) || 800);
  const vh = Math.max(64, Number(viewportSize?.height) || 600);
  const preset = CAPTURE_PHYSICAL_PRESETS.find((p) => p.id === presetId);
  if (!preset || !preset.widthMm || !preset.heightMm) return null;

  const safeMmPerPx = Number.isFinite(Number(mmPerViewportPx)) && Number(mmPerViewportPx) > 0
    ? Number(mmPerViewportPx)
    : 0.15;

  let width = preset.widthMm / safeMmPerPx;
  let height = preset.heightMm / safeMmPerPx;

  const maxW = vw * 0.88;
  const maxH = vh * 0.88;
  if (width > maxW || height > maxH) {
    const shrink = Math.min(maxW / width, maxH / height);
    width *= shrink;
    height *= shrink;
  }

  const minEdge = 36;
  if (width < minEdge || height < minEdge) {
    const grow = Math.max(minEdge / width, minEdge / height);
    width *= grow;
    height *= grow;
  }

  const cx = Number.isFinite(Number(anchorCenter?.x)) ? Number(anchorCenter.x) : vw / 2;
  const cy = Number.isFinite(Number(anchorCenter?.y)) ? Number(anchorCenter.y) : vh / 2;
  const x = clamp(cx - (width / 2), 0, Math.max(0, vw - width));
  const y = clamp(cy - (height / 2), 0, Math.max(0, vh - height));

  return { x, y, width, height };
}

export function moveSelectionRect(rect, dx, dy, viewportW, viewportH) {
  const vw = Math.max(1, Number(viewportW) || 1);
  const vh = Math.max(1, Number(viewportH) || 1);
  const width = clamp(Number(rect?.width) || 36, 24, vw);
  const height = clamp(Number(rect?.height) || 36, 24, vh);
  return {
    x: clamp((Number(rect?.x) || 0) + (Number(dx) || 0), 0, Math.max(0, vw - width)),
    y: clamp((Number(rect?.y) || 0) + (Number(dy) || 0), 0, Math.max(0, vh - height)),
    width,
    height,
  };
}

export function resizeSelectionRectByCorner(
  rect,
  corner,
  pointer,
  ratio,
  viewportW,
  viewportH,
  minSizePx = 36,
) {
  const anchors = {
    nw: { x: rect.x + rect.width, y: rect.y + rect.height },
    ne: { x: rect.x, y: rect.y + rect.height },
    sw: { x: rect.x + rect.width, y: rect.y },
    se: { x: rect.x, y: rect.y },
  };
  const anchor = anchors[corner] || anchors.se;
  const resized = applyAspectRatioToRect(anchor, pointer, ratio, viewportW, viewportH);
  return clampSelectionRect(resized, viewportW, viewportH, minSizePx);
}

/**
 * Computes an exact orthographic sub-frustum camera matching the user's screen
 * selection rectangle on a VTK.js 3D viewport, plus calibrated mm/px and 3D provenance.
 */
export function computeOrthoSubFrustumCamera(
  cameraState,
  selectionRect,
  viewportSize,
  targetMaxDim = 1440,
) {
  const vw = Math.max(1, Number(viewportSize?.width) || 1);
  const vh = Math.max(1, Number(viewportSize?.height) || 1);
  const rect = clampSelectionRect(selectionRect, vw, vh, 16);

  const pos = Array.isArray(cameraState?.position) ? cameraState.position.map(Number) : [0, -200, 0];
  const fp = Array.isArray(cameraState?.focalPoint) ? cameraState.focalPoint.map(Number) : [0, 0, 0];
  const rawUp = Array.isArray(cameraState?.viewUp) ? cameraState.viewUp.map(Number) : [0, 0, 1];

  const viewVec = vecSub(fp, pos);
  const dist = Math.max(1e-3, vecLen(viewVec));
  const viewDirection = vecNorm(viewVec);
  const viewRight = vecNorm(vecCross(viewDirection, rawUp));
  const viewUp = vecNorm(vecCross(viewRight, viewDirection));

  const viewAngleDeg = Number.isFinite(Number(cameraState?.viewAngle)) ? Number(cameraState.viewAngle) : 30;
  const parallelScaleView = cameraState?.parallelProjection && Number(cameraState?.parallelScale) > 0
    ? Number(cameraState.parallelScale)
    : dist * Math.tan(((viewAngleDeg * Math.PI) / 180) / 2);

  // World-space height and width visible at the focal plane
  const fullHeightMm = 2 * parallelScaleView;
  const fullWidthMm = fullHeightMm * (vw / vh);

  // Offset of selection center relative to viewport center (screen Y is down, world viewUp is up)
  const selCenterX = rect.x + (rect.width / 2);
  const selCenterY = rect.y + (rect.height / 2);
  const normDx = (selCenterX - (vw / 2)) / vw;
  const normDy = ((vh / 2) - selCenterY) / vh;

  const shiftRightMm = normDx * fullWidthMm;
  const shiftUpMm = normDy * fullHeightMm;
  const shiftVec = vecAdd(vecScale(viewRight, shiftRightMm), vecScale(viewUp, shiftUpMm));

  const subFocalPoint = vecAdd(fp, shiftVec);
  const subPosition = vecAdd(pos, shiftVec);
  const parallelScaleSub = parallelScaleView * (rect.height / vh);

  const physicalHeightMm = 2 * parallelScaleSub;
  const physicalWidthMm = physicalHeightMm * (rect.width / rect.height);

  // Output canvas dimensions at high diagnostic resolution preserving exact selection aspect ratio
  const maxDim = Math.max(128, Math.min(4096, Math.round(Number(targetMaxDim) || 1440)));
  let outputWidth;
  let outputHeight;
  if (rect.width >= rect.height) {
    outputWidth = maxDim;
    outputHeight = Math.max(64, Math.round(maxDim * (rect.height / rect.width)));
  } else {
    outputHeight = maxDim;
    outputWidth = Math.max(64, Math.round(maxDim * (rect.width / rect.height)));
  }

  const pixelSpacingMm = physicalHeightMm / outputHeight;

  return {
    camera: {
      position: subPosition,
      focalPoint: subFocalPoint,
      viewUp,
      parallelProjection: true,
      parallelScale: parallelScaleSub,
    },
    outputWidth,
    outputHeight,
    pixelSpacingMm,
    physicalWidthMm,
    physicalHeightMm,
    provenance: {
      focal_point_mm: subFocalPoint,
      camera_position_mm: subPosition,
      view_right: viewRight,
      view_up: viewUp,
      view_direction: viewDirection,
      parallel_scale_mm: parallelScaleSub,
      pixel_spacing_mm: pixelSpacingMm,
      physical_width_mm: physicalWidthMm,
      physical_height_mm: physicalHeightMm,
      source_selection_rect: {
        x: Number(rect.x.toFixed(1)),
        y: Number(rect.y.toFixed(1)),
        width: Number(rect.width.toFixed(1)),
        height: Number(rect.height.toFixed(1)),
        viewport_width: vw,
        viewport_height: vh,
      },
    },
  };
}

/**
 * Maps a 2D capture pixel coordinate (u, v) in [0..width] x [0..height] back to
 * exact 3D DICOM world coordinates [X, Y, Z] in mm on the capture plane.
 */
export function capturePixelToWorldXyz(u, v, width, height, provenance) {
  if (
    !provenance
    || !Array.isArray(provenance.focal_point_mm)
    || !Array.isArray(provenance.view_right)
    || !Array.isArray(provenance.view_up)
    || !(Number(width) > 0)
    || !(Number(height) > 0)
  ) {
    return null;
  }

  const spacing = Number(provenance.pixel_spacing_mm);
  if (!Number.isFinite(spacing) || spacing <= 0) return null;

  const dxMm = (Number(u) - (width / 2)) * spacing;
  // Image Y goes down, view_up goes up
  const dyMm = ((height / 2) - Number(v)) * spacing;

  const rightShift = vecScale(provenance.view_right, dxMm);
  const upShift = vecScale(provenance.view_up, dyMm);
  return vecAdd(provenance.focal_point_mm, vecAdd(rightShift, upShift));
}

/**
 * Exact inverse of `capturePixelToWorldXyz`: projects a 3D world point [X, Y, Z]
 * onto the 2D capture pixel space (u, v).
 */
export function worldXyzToCapturePixel(xyz, width, height, provenance) {
  if (
    !Array.isArray(xyz)
    || xyz.length < 3
    || !provenance
    || !Array.isArray(provenance.focal_point_mm)
    || !Array.isArray(provenance.view_right)
    || !Array.isArray(provenance.view_up)
    || !(Number(width) > 0)
    || !(Number(height) > 0)
  ) {
    return null;
  }

  const spacing = Number(provenance.pixel_spacing_mm);
  if (!Number.isFinite(spacing) || spacing <= 0) return null;

  const delta = vecSub(xyz, provenance.focal_point_mm);
  const dxMm = vecDot(delta, provenance.view_right);
  const dyMm = vecDot(delta, provenance.view_up);

  return {
    u: (width / 2) + (dxMm / spacing),
    v: (height / 2) - (dyMm / spacing),
  };
}

/**
 * Computes exact provenance for a native MPR slice crop (axial, coronal, sagittal).
 */
export function computeMprCaptureProvenance({
  axis,
  sliceIndex,
  cropRectImg,
  dims,
  spacing,
  origin = [0, 0, 0],
  cropWidthPx,
  cropHeightPx,
}) {
  const safeAxis = String(axis || 'axial').toLowerCase();
  const sx = Number(spacing?.[0]) || 0.25;
  const sy = Number(spacing?.[1]) || 0.25;
  const sz = Number(spacing?.[2]) || 0.25;
  const ox = Number(origin?.[0]) || 0;
  const oy = Number(origin?.[1]) || 0;
  const oz = Number(origin?.[2]) || 0;

  const rectX = Number(cropRectImg?.x) || 0;
  const rectY = Number(cropRectImg?.y) || 0;
  const rectW = Math.max(1, Number(cropRectImg?.width) || Number(cropWidthPx) || 1);
  const rectH = Math.max(1, Number(cropRectImg?.height) || Number(cropHeightPx) || 1);
  const cx = rectX + (rectW / 2);
  const cy = rectY + (rectH / 2);

  let focalPointMm;
  let viewRight;
  let viewUp;
  let viewDirection;
  let pixelSpacingMm;

  if (safeAxis === 'coronal') {
    focalPointMm = [ox + cx * sx, oy + sliceIndex * sy, oz + cy * sz];
    viewRight = [1, 0, 0];
    viewUp = [0, 0, -1];
    viewDirection = [0, 1, 0];
    pixelSpacingMm = (sx + sz) / 2;
  } else if (safeAxis === 'sagittal') {
    focalPointMm = [ox + sliceIndex * sx, oy + cx * sy, oz + cy * sz];
    viewRight = [0, 1, 0];
    viewUp = [0, 0, -1];
    viewDirection = [1, 0, 0];
    pixelSpacingMm = (sy + sz) / 2;
  } else {
    // axial (default)
    focalPointMm = [ox + cx * sx, oy + cy * sy, oz + sliceIndex * sz];
    viewRight = [1, 0, 0];
    viewUp = [0, -1, 0];
    viewDirection = [0, 0, 1];
    pixelSpacingMm = (sx + sy) / 2;
  }

  const outW = Math.max(1, Number(cropWidthPx) || Math.round(rectW));
  const outH = Math.max(1, Number(cropHeightPx) || Math.round(rectH));
  const physicalWidthMm = rectW * pixelSpacingMm;
  const physicalHeightMm = rectH * pixelSpacingMm;
  const effectiveSpacing = physicalHeightMm / outH;

  return {
    capture_mode: 'mpr_native',
    slice_axis: safeAxis,
    slice_index: Math.round(Number(sliceIndex) || 0),
    dims: Array.isArray(dims) ? dims.slice(0, 3) : null,
    focal_point_mm: focalPointMm,
    view_right: viewRight,
    view_up: viewUp,
    view_direction: viewDirection,
    parallel_scale_mm: physicalHeightMm / 2,
    pixel_spacing_mm: effectiveSpacing,
    physical_width_mm: physicalWidthMm,
    physical_height_mm: physicalHeightMm,
    source_crop_rect: { x: rectX, y: rectY, width: rectW, height: rectH },
  };
}
