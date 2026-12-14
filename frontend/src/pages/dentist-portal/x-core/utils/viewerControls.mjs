export const VIEWER_ZOOM_LIMITS = {
  min: 0.1,
  max: 10,
  wheelFactor: 1.12,
  buttonStep: 0.25,
};

export const VIEWER_WL_LIMITS = {
  minCenter: 0,
  maxCenter: 1,
  minWidth: 0.05,
  maxWidth: 2.0,
  defaultCenter2D: 0.5,
  defaultWidth2D: 1.0,
  defaultCenterMpr: 0.38,
  defaultWidthMpr: 0.70,
  dragSensitivity: 0.005,
};

export const SCALE_BAR_STEPS_MM = [1, 2, 5, 10, 20, 25, 50, 100, 200];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function isEditableElement(node) {
  if (!node || typeof node !== 'object') return false;

  const tag = typeof node.tagName === 'string' ? node.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return true;
  }

  if (node.isContentEditable === true) {
    return true;
  }

  const contentEditable = typeof node.getAttribute === 'function'
    ? node.getAttribute('contenteditable')
    : node.contentEditable;
  if (
    contentEditable === ''
    || contentEditable === 'true'
    || contentEditable === 'plaintext-only'
  ) {
    return true;
  }

  const role = typeof node.getAttribute === 'function'
    ? node.getAttribute('role')
    : node.role;
  if (role === 'textbox' || role === 'searchbox' || role === 'combobox') {
    return true;
  }

  if (typeof node.closest === 'function') {
    try {
      const editableAncestor = node.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], input, textarea, select');
      if (editableAncestor) return true;
    } catch (_) {
      // Ignore selector errors on non-standard targets.
    }
  }

  return false;
}

/**
 * Returns true when a keyboard shortcut should be suppressed because the user is
 * typing inside an input, textarea, select, or contenteditable region.
 */
export function isEditableEventTarget(target, activeElement = null) {
  return isEditableElement(target) || isEditableElement(activeElement);
}

/**
 * Computes proportional zoom toward the cursor position relative to viewport center.
 */
export function computeZoomTowardCursor({
  currentZoom,
  currentPan = { x: 0, y: 0 },
  deltaY,
  cursorOffsetX = 0,
  cursorOffsetY = 0,
  minZoom = VIEWER_ZOOM_LIMITS.min,
  maxZoom = VIEWER_ZOOM_LIMITS.max,
  wheelFactor = VIEWER_ZOOM_LIMITS.wheelFactor,
}) {
  const safeZoom = Number.isFinite(currentZoom) && currentZoom > 0 ? currentZoom : 1;
  const safePanX = Number.isFinite(currentPan?.x) ? currentPan.x : 0;
  const safePanY = Number.isFinite(currentPan?.y) ? currentPan.y : 0;
  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return { zoom: safeZoom, pan: { x: safePanX, y: safePanY }, changed: false };
  }

  const scaleFactor = deltaY < 0 ? wheelFactor : 1 / wheelFactor;
  const nextZoom = clamp(Number((safeZoom * scaleFactor).toFixed(4)), minZoom, maxZoom);
  if (Math.abs(nextZoom - safeZoom) < 1e-6) {
    return { zoom: safeZoom, pan: { x: safePanX, y: safePanY }, changed: false };
  }

  const ratio = nextZoom / safeZoom;
  const relX = Number.isFinite(cursorOffsetX) ? cursorOffsetX : 0;
  const relY = Number.isFinite(cursorOffsetY) ? cursorOffsetY : 0;

  return {
    zoom: nextZoom,
    pan: {
      x: relX - (relX - safePanX) * ratio,
      y: relY - (relY - safePanY) * ratio,
    },
    changed: true,
  };
}

/**
 * Computes clamped Window/Level values from right-click drag pixel deltas.
 */
export function computeWindowLevelDelta({
  startCenter,
  startWidth,
  dx,
  dy,
  sensitivity = VIEWER_WL_LIMITS.dragSensitivity,
  minCenter = VIEWER_WL_LIMITS.minCenter,
  maxCenter = VIEWER_WL_LIMITS.maxCenter,
  minWidth = VIEWER_WL_LIMITS.minWidth,
  maxWidth = VIEWER_WL_LIMITS.maxWidth,
}) {
  const safeCenter = Number.isFinite(startCenter) ? startCenter : 0.5;
  const safeWidth = Number.isFinite(startWidth) ? startWidth : 1.0;
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;

  return {
    center: clamp(safeCenter - (safeDy * sensitivity), minCenter, maxCenter),
    width: clamp(safeWidth + (safeDx * sensitivity), minWidth, maxWidth),
  };
}

/**
 * Classifies MPR wheel gestures:
 * - Ctrl/Cmd + Scroll => zoom
 * - Shift + Scroll => jump +/- 5 slices
 * - Plain Scroll => step +/- 1 slice
 */
export function computeWheelSliceStep(event) {
  const deltaY = Number(event?.deltaY || 0);
  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return { action: 'none', direction: 0, step: 0 };
  }

  if (event?.ctrlKey || event?.metaKey) {
    return {
      action: 'zoom',
      direction: deltaY < 0 ? 1 : -1,
      step: 0,
    };
  }

  const direction = deltaY > 0 ? 1 : -1;
  const magnitude = event?.shiftKey ? 5 : 1;
  return {
    action: 'slice',
    direction,
    step: direction * magnitude,
  };
}

export function clampSliceIndex(index, maxSlice) {
  const safeMax = Math.max(Number.isFinite(maxSlice) ? Math.floor(maxSlice) : 0, 0);
  if (!Number.isFinite(index)) return 0;
  return clamp(Math.round(index), 0, safeMax);
}

/**
 * Determines whether a 2D image has trustworthy physical mm/pixel calibration.
 * Static JPG/PNG imports default to spacing=1.0 on the server and must be
 * marked uncalibrated until manually calibrated.
 */
export function resolve2DCalibration({
  calibrationFactor = null,
  pixelSpacing = null,
  seriesUid = '',
  isStaticImage = false,
}) {
  if (Number.isFinite(calibrationFactor) && calibrationFactor > 0) {
    return {
      isCalibrated: true,
      mmPerPixel: calibrationFactor,
      method: 'manual',
    };
  }

  const looksStatic = Boolean(isStaticImage) || String(seriesUid || '').startsWith('static_2d_');
  const hasDicomSpacing = Number.isFinite(pixelSpacing) && pixelSpacing > 0 && Math.abs(pixelSpacing - 1) > 1e-6;

  if (!looksStatic && hasDicomSpacing) {
    return {
      isCalibrated: true,
      mmPerPixel: pixelSpacing,
      method: 'dicom_header',
    };
  }

  return {
    isCalibrated: false,
    mmPerPixel: null,
    method: 'uncalibrated',
  };
}

/**
 * Computes a clean screen-space physical scale bar in mm, or an honest
 * `Uncalibrated (px)` descriptor when no physical calibration exists.
 */
export function computePhysicalScaleBar({
  mmPerScreenPx,
  isCalibrated = true,
  minScreenPx = 44,
  maxScreenPx = 160,
}) {
  if (!isCalibrated || !Number.isFinite(mmPerScreenPx) || mmPerScreenPx <= 0) {
    return {
      calibrated: false,
      valueMm: null,
      lengthPx: 0,
      label: 'Uncalibrated (px)',
      badgeLabel: 'Uncalibrated (px)',
    };
  }

  const safeMin = Math.max(16, minScreenPx);
  const safeMax = Math.max(safeMin + 12, maxScreenPx);

  let selectedMm = SCALE_BAR_STEPS_MM.find((mm) => {
    const px = mm / mmPerScreenPx;
    return px >= safeMin && px <= safeMax;
  });

  if (!selectedMm) {
    const targetPx = (safeMin + safeMax) * 0.5;
    selectedMm = SCALE_BAR_STEPS_MM.reduce((best, candidate) => {
      const bestDiff = Math.abs((best / mmPerScreenPx) - targetPx);
      const candDiff = Math.abs((candidate / mmPerScreenPx) - targetPx);
      return candDiff < bestDiff ? candidate : best;
    }, SCALE_BAR_STEPS_MM[0]);
  }

  const rawLengthPx = selectedMm / mmPerScreenPx;
  const clampedLengthPx = clamp(rawLengthPx, 16, safeMax * 1.35);

  return {
    calibrated: true,
    valueMm: selectedMm,
    lengthPx: Number(clampedLengthPx.toFixed(1)),
    label: `${selectedMm} mm`,
    badgeLabel: null,
  };
}

/**
 * Coalesces high-frequency pointer updates into at most one callback per animation
 * frame while guaranteeing that `flush()` delivers the final pending payload on pointer-up.
 */
export function createRafCoalescer(
  callback,
  scheduleFrame = (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 0)),
  cancelFrame = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id)),
) {
  let frameId = null;
  let hasPending = false;
  let pendingPayload = undefined;

  const runPending = () => {
    frameId = null;
    if (!hasPending) return;
    const payload = pendingPayload;
    hasPending = false;
    pendingPayload = undefined;
    callback(payload);
  };

  return {
    schedule(payload) {
      pendingPayload = payload;
      hasPending = true;
      if (frameId === null) {
        frameId = scheduleFrame(runPending);
      }
    },
    flush() {
      if (frameId !== null) {
        cancelFrame(frameId);
        frameId = null;
      }
      runPending();
    },
    cancel() {
      if (frameId !== null) {
        cancelFrame(frameId);
        frameId = null;
      }
      hasPending = false;
      pendingPayload = undefined;
    },
  };
}

export const IMAGE_VIEWER_SHORTCUTS = [
  { key: 'Scroll', label: 'Zoom toward cursor' },
  { key: '+ / -', label: 'Zoom in / out' },
  { key: 'M', label: 'Toggle diagnostic loupe (2×–4×)' },
  { key: 'Left-drag', label: 'Pan (or active tool)' },
  { key: 'Mid / Space+Drag', label: 'Quick pan anywhere' },
  { key: 'Right-drag', label: 'Window / Level' },
  { key: 'F', label: 'Toggle fullscreen' },
  { key: 'S', label: 'Capture region to 2D case' },
  { key: '0', label: 'Fit to viewport' },
  { key: 'R', label: 'Reset view & W/L' },
  { key: 'I', label: 'Invert grayscale' },
  { key: 'S', label: 'Capture region to 2D case' },
  { key: '↑ / ↓ or [ / ]', label: 'Prev / next image (or pan)' },
  { key: 'Esc', label: 'Cancel tool / neutral mode' },
  { key: 'Ctrl/Cmd + Z', label: 'Undo annotation / ruler' },
  { key: 'Ctrl/Cmd+Shift+Z', label: 'Redo annotation / ruler' },
];

export const MPR_VIEWER_SHORTCUTS = [
  { key: 'Scroll', label: 'Previous / next slice (±1)' },
  { key: 'Shift + Scroll', label: 'Fast slice jump (±5)' },
  { key: 'Ctrl/Cmd + Scroll', label: 'Zoom slice' },
  { key: 'Mid / Space+Drag', label: 'Quick pan' },
  { key: 'Right-drag', label: 'Window / Level' },
  { key: '↑ / ↓ or [ / ]', label: 'Previous / next slice' },
  { key: 'A / C / S', label: 'Axial / Coronal / Sagittal' },
  { key: '1 / 2 / 3 / 4', label: 'Dental / Bone / Soft / Full W/L' },
  { key: 'F', label: 'Toggle fullscreen' },
  { key: 'S', label: 'Capture region to 2D case' },
  { key: '0', label: 'Fit to viewport' },
  { key: 'R', label: 'Reset view & W/L' },
  { key: 'I', label: 'Invert grayscale' },
  { key: 'S', label: 'Capture region to 2D case' },
  { key: 'Esc', label: 'Cancel tool / neutral mode' },
  { key: 'Ctrl/Cmd + Z', label: 'Undo annotation / ruler' },
  { key: 'Ctrl/Cmd+Shift+Z', label: 'Redo annotation' },
];

export const VOLUME_VIEWER_SHORTCUTS = [
  { key: 'Left-drag', label: 'Rotate 3D volume' },
  { key: 'Scroll', label: 'Zoom 3D camera' },
  { key: 'B / T / M / X', label: 'Bone / Soft / MIP / X-Ray' },
  { key: 'N / D', label: 'Sinus / Bone density' },
  { key: 'R', label: 'Toggle auto-rotate' },
  { key: 'I', label: 'Invert MIP / X-Ray' },
  { key: 'Space', label: 'Reset 3D camera' },
  { key: 'F', label: 'Fullscreen' },
  { key: 'A/S/C/P/K/L', label: '3D annotation tools' },
  { key: '[ / ]', label: 'Brush radius − / +' },
  { key: 'Ctrl/Cmd + Z', label: 'Undo annotation' },
  { key: 'Ctrl/Cmd+Shift+Z', label: 'Redo annotation' },
  { key: 'Esc', label: 'Exit active tool' },
];
