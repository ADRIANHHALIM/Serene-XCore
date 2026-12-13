import {
  displayToImageNormalized,
  imageToDisplayNormalized,
  isIdentityOrientation,
} from './imageOrientation.mjs';

export const HIT_TEST_EPSILON_PX = 1;
export const DEFAULT_SCREEN_HIT_PX = 12;

export const clamp01 = (value) => Math.max(0, Math.min(1, Number(value) || 0));

export const normalizePoint = (point) => ({
  x: clamp01(point?.x),
  y: clamp01(point?.y),
});

export const normalizePath = (path) => (Array.isArray(path) ? path.map(normalizePoint) : []);

export const clientToViewportPoint = (event, rect, viewportWidth, viewportHeight) => {
  if (!event || !rect || !rect.width || !rect.height || !viewportWidth || !viewportHeight) {
    return null;
  }

  return {
    x: ((event.clientX - rect.left) / rect.width) * viewportWidth,
    y: ((event.clientY - rect.top) / rect.height) * viewportHeight,
  };
};

export const viewportToImagePoint = ({
  point,
  viewportSize,
  imageSize,
  imageBounds,
  zoom = 1,
  pan = { x: 0, y: 0 },
  orientation = null,
}) => {
  const imageWidth = imageSize?.width || 0;
  const imageHeight = imageSize?.height || 0;
  if (!point || !imageWidth || !imageHeight) return null;

  if (imageBounds?.width > 0 && imageBounds?.height > 0) {
    const du = (point.x - imageBounds.x) / imageBounds.width;
    const dv = (point.y - imageBounds.y) / imageBounds.height;
    if (orientation && !isIdentityOrientation(orientation)) {
      const orig = displayToImageNormalized({ x: du, y: dv }, orientation);
      return {
        x: orig.x * imageWidth,
        y: orig.y * imageHeight,
      };
    }
    return {
      x: du * imageWidth,
      y: dv * imageHeight,
    };
  }

  if (viewportSize?.width > 0 && viewportSize?.height > 0 && zoom > 0) {
    return {
      x: (point.x - (viewportSize.width / 2) - (pan?.x || 0)) / zoom + (imageWidth / 2),
      y: (point.y - (viewportSize.height / 2) - (pan?.y || 0)) / zoom + (imageHeight / 2),
    };
  }

  return {
    x: (point.x / (viewportSize?.width || imageWidth)) * imageWidth,
    y: (point.y / (viewportSize?.height || imageHeight)) * imageHeight,
  };
};

export const imagePointToViewport = ({
  point,
  viewportSize,
  imageSize,
  imageBounds,
  zoom = 1,
  pan = { x: 0, y: 0 },
  orientation = null,
}) => {
  const imageWidth = imageSize?.width || 0;
  const imageHeight = imageSize?.height || 0;
  if (!point || !imageWidth || !imageHeight) return null;

  if (imageBounds?.width > 0 && imageBounds?.height > 0) {
    const u = point.x / imageWidth;
    const v = point.y / imageHeight;
    if (orientation && !isIdentityOrientation(orientation)) {
      const disp = imageToDisplayNormalized({ x: u, y: v }, orientation);
      return {
        x: imageBounds.x + disp.x * imageBounds.width,
        y: imageBounds.y + disp.y * imageBounds.height,
      };
    }
    return {
      x: imageBounds.x + u * imageBounds.width,
      y: imageBounds.y + v * imageBounds.height,
    };
  }

  if (viewportSize?.width > 0 && viewportSize?.height > 0 && zoom > 0) {
    return {
      x: ((point.x - (imageWidth / 2)) * zoom) + (viewportSize.width / 2) + (pan?.x || 0),
      y: ((point.y - (imageHeight / 2)) * zoom) + (viewportSize.height / 2) + (pan?.y || 0),
    };
  }

  return {
    x: (point.x / imageWidth) * (viewportSize?.width || imageWidth),
    y: (point.y / imageHeight) * (viewportSize?.height || imageHeight),
  };
};

export const viewportToNormalizedPoint = (options) => {
  const imagePoint = viewportToImagePoint(options);
  const imageWidth = options?.imageSize?.width || 0;
  const imageHeight = options?.imageSize?.height || 0;
  if (!imagePoint || !imageWidth || !imageHeight) return null;

  if (
    imagePoint.x < -HIT_TEST_EPSILON_PX
    || imagePoint.y < -HIT_TEST_EPSILON_PX
    || imagePoint.x > imageWidth + HIT_TEST_EPSILON_PX
    || imagePoint.y > imageHeight + HIT_TEST_EPSILON_PX
  ) {
    return null;
  }

  return normalizePoint({
    x: imagePoint.x / imageWidth,
    y: imagePoint.y / imageHeight,
  });
};

export const normalizedToImagePoint = (point, imageSize) => ({
  x: clamp01(point?.x) * (imageSize?.width || 0),
  y: clamp01(point?.y) * (imageSize?.height || 0),
});

export const normalizedToViewportPoint = (point, options) => imagePointToViewport({
  ...options,
  point: normalizedToImagePoint(point, options?.imageSize),
});

export const distanceNormalizedAsPx = (a, b, imageSize) => Math.hypot(
  (clamp01(a?.x) - clamp01(b?.x)) * (imageSize?.width || 0),
  (clamp01(a?.y) - clamp01(b?.y)) * (imageSize?.height || 0)
);

export const squaredDistanceToSegmentPx = (point, start, end, imageSize) => {
  const px = clamp01(point?.x) * (imageSize?.width || 0);
  const py = clamp01(point?.y) * (imageSize?.height || 0);
  const sx = clamp01(start?.x) * (imageSize?.width || 0);
  const sy = clamp01(start?.y) * (imageSize?.height || 0);
  const ex = clamp01(end?.x) * (imageSize?.width || 0);
  const ey = clamp01(end?.y) * (imageSize?.height || 0);
  const dx = ex - sx;
  const dy = ey - sy;
  const lenSq = dx * dx + dy * dy;
  if (!lenSq) return ((px - sx) ** 2) + ((py - sy) ** 2);
  const t = Math.max(0, Math.min(1, ((px - sx) * dx + (py - sy) * dy) / lenSq));
  const projX = sx + t * dx;
  const projY = sy + t * dy;
  return ((px - projX) ** 2) + ((py - projY) ** 2);
};

export const distanceToSegmentPx = (point, start, end, imageSize) => (
  Math.sqrt(squaredDistanceToSegmentPx(point, start, end, imageSize))
);

export const simplifyPath = (points, epsilonPx, imageSize) => {
  const normalized = normalizePath(points);
  if (normalized.length <= 2) return normalized;

  let maxDistanceSq = 0;
  let splitIndex = 0;
  const first = normalized[0];
  const last = normalized[normalized.length - 1];

  for (let index = 1; index < normalized.length - 1; index += 1) {
    const distanceSq = squaredDistanceToSegmentPx(normalized[index], first, last, imageSize);
    if (distanceSq > maxDistanceSq) {
      maxDistanceSq = distanceSq;
      splitIndex = index;
    }
  }

  if (Math.sqrt(maxDistanceSq) <= epsilonPx || splitIndex === 0 || splitIndex === normalized.length - 1) {
    return [first, last];
  }

  const left = simplifyPath(normalized.slice(0, splitIndex + 1), epsilonPx, imageSize);
  const right = simplifyPath(normalized.slice(splitIndex), epsilonPx, imageSize);
  return [...left.slice(0, -1), ...right];
};

export const polygonAreaPx = (path, imageSize) => {
  const normalized = normalizePath(path);
  if (normalized.length < 3) return 0;
  let sum = 0;
  for (let index = 0; index < normalized.length; index += 1) {
    const current = normalized[index];
    const next = normalized[(index + 1) % normalized.length];
    sum += (
      current.x * (imageSize?.width || 0) * next.y * (imageSize?.height || 0)
    ) - (
      next.x * (imageSize?.width || 0) * current.y * (imageSize?.height || 0)
    );
  }
  return Math.abs(sum / 2);
};

export const pathLengthPx = (path, imageSize, closed = false) => {
  const normalized = normalizePath(path);
  if (normalized.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < normalized.length; i += 1) {
    total += distanceNormalizedAsPx(normalized[i - 1], normalized[i], imageSize);
  }
  if (closed && normalized.length >= 3) {
    total += distanceNormalizedAsPx(normalized[normalized.length - 1], normalized[0], imageSize);
  }
  return total;
};

export const centroidOfPath = (path) => {
  const normalized = normalizePath(path);
  if (!normalized.length) return null;
  const total = normalized.reduce((acc, point) => ({
    x: acc.x + point.x,
    y: acc.y + point.y,
  }), { x: 0, y: 0 });
  return { x: total.x / normalized.length, y: total.y / normalized.length };
};

export const pointInPolygon = (point, path) => {
  const normalized = normalizePath(path);
  if (normalized.length < 3) return false;
  const p = normalizePoint(point);
  let inside = false;
  for (let i = 0, j = normalized.length - 1; i < normalized.length; j = i, i += 1) {
    const xi = normalized[i].x;
    const yi = normalized[i].y;
    const xj = normalized[j].x;
    const yj = normalized[j].y;
    const intersects = ((yi > p.y) !== (yj > p.y))
      && (p.x < ((xj - xi) * (p.y - yi)) / ((yj - yi) || Number.EPSILON) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
};

/**
 * Translates annotation coordinates rigidly while clamping delta so shapes
 * cannot collapse or distort against the [0, 1] image border.
 */
export const moveCoordinates = (coordinates, delta) => {
  const rawDx = Number(delta?.x) || 0;
  const rawDy = Number(delta?.y) || 0;

  if (coordinates?.path) {
    const pts = normalizePath(coordinates.path);
    if (!pts.length) return { ...coordinates, path: [] };
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    const dx = Math.max(-minX, Math.min(1 - maxX, rawDx));
    const dy = Math.max(-minY, Math.min(1 - maxY, rawDy));
    return {
      ...coordinates,
      path: pts.map((point) => normalizePoint({
        x: point.x + dx,
        y: point.y + dy,
      })),
    };
  }
  if (coordinates?.start && coordinates?.end) {
    const start = normalizePoint(coordinates.start);
    const end = normalizePoint(coordinates.end);
    const minX = Math.min(start.x, end.x);
    const maxX = Math.max(start.x, end.x);
    const minY = Math.min(start.y, end.y);
    const maxY = Math.max(start.y, end.y);
    const dx = Math.max(-minX, Math.min(1 - maxX, rawDx));
    const dy = Math.max(-minY, Math.min(1 - maxY, rawDy));
    return {
      ...coordinates,
      start: normalizePoint({ x: start.x + dx, y: start.y + dy }),
      end: normalizePoint({ x: end.x + dx, y: end.y + dy }),
    };
  }
  return normalizePoint({
    x: (Number(coordinates?.x) || 0) + rawDx,
    y: (Number(coordinates?.y) || 0) + rawDy,
  });
};

/**
 * Converts a fixed screen-pixel hit radius into image-space pixels so clicking
 * handles and edges feels identical at 0.25x, 1x, and 4x zoom.
 */
export const getZoomInvariantHitRadiusPx = (screenHitPx = DEFAULT_SCREEN_HIT_PX, displayScale = 1) => {
  const safeScreenPx = Math.max(4, Number(screenHitPx) || DEFAULT_SCREEN_HIT_PX);
  const safeScale = Math.max(0.1, Number(displayScale) || 1);
  return safeScreenPx / safeScale;
};

const distanceToEllipseRimPx = (point, start, end, imageSize) => {
  const p = normalizedToImagePoint(point, imageSize);
  const s = normalizedToImagePoint(start, imageSize);
  const e = normalizedToImagePoint(end, imageSize);
  const cx = (s.x + e.x) / 2;
  const cy = (s.y + e.y) / 2;
  const rx = Math.max(Math.abs(e.x - s.x) / 2, 1);
  const ry = Math.max(Math.abs(e.y - s.y) / 2, 1);
  const dx = p.x - cx;
  const dy = p.y - cy;
  const norm = Math.hypot(dx / rx, dy / ry);
  if (norm < 1e-6) return Math.min(rx, ry);
  const rimX = cx + (dx / norm);
  const rimY = cy + (dy / norm);
  return Math.hypot(p.x - rimX, p.y - rimY);
};

/**
 * Zoom-invariant annotation hit testing. Returns `{ annotation, handle, vertexIndex? }`
 * using fixed screen-pixel tolerance converted via `displayScale`.
 */
export const hitTestAnnotationAtPoint = ({
  annotations = [],
  point,
  imageSize,
  displayScale = 1,
  screenHitPx = DEFAULT_SCREEN_HIT_PX,
}) => {
  if (!point || !Array.isArray(annotations) || !annotations.length) return null;
  if (!(imageSize?.width > 0) || !(imageSize?.height > 0)) return null;

  const hitRadius = getZoomInvariantHitRadiusPx(screenHitPx, displayScale);
  const vertexRadius = hitRadius * 0.92;

  for (let index = annotations.length - 1; index >= 0; index -= 1) {
    const annotation = annotations[index];
    if (!annotation) continue;

    if (annotation.type === 'text') {
      if (annotation.coordinates?.x !== undefined && annotation.coordinates?.y !== undefined) {
        if (distanceNormalizedAsPx(point, annotation.coordinates, imageSize) <= hitRadius * 1.25) {
          return { annotation, handle: 'point' };
        }
      }
      continue;
    }

    if (
      (annotation.type === 'region' || annotation.type === 'freehand' || annotation.type === 'brush')
      && Array.isArray(annotation.coordinates?.path)
    ) {
      const path = annotation.coordinates.path;
      const vertexIndex = path.findIndex(
        (pathPoint) => distanceNormalizedAsPx(point, pathPoint, imageSize) <= vertexRadius
      );
      if (vertexIndex >= 0) {
        return { annotation, handle: 'vertex', vertexIndex };
      }

      const isClosed = annotation.type === 'region';
      const edgeLimit = isClosed ? path.length : Math.max(0, path.length - 1);
      const edgeRadius = annotation.type === 'brush' ? hitRadius * 1.45 : hitRadius;
      for (let i = 0; i < edgeLimit; i += 1) {
        const a = path[i];
        const b = path[(i + 1) % path.length];
        if (a && b && distanceToSegmentPx(point, a, b, imageSize) <= edgeRadius) {
          return { annotation, handle: 'move' };
        }
      }
      if (isClosed && pointInPolygon(point, path)) {
        return { annotation, handle: 'move' };
      }
      continue;
    }

    const { start, end } = annotation.coordinates || {};
    if (!start || !end) continue;

    if (distanceNormalizedAsPx(point, start, imageSize) <= hitRadius) {
      return { annotation, handle: 'start' };
    }
    if (distanceNormalizedAsPx(point, end, imageSize) <= hitRadius) {
      return { annotation, handle: 'end' };
    }

    const center = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    if (distanceNormalizedAsPx(point, center, imageSize) <= hitRadius) {
      return { annotation, handle: 'move' };
    }

    if (annotation.type === 'circle') {
      if (distanceToEllipseRimPx(point, start, end, imageSize) <= hitRadius) {
        return { annotation, handle: 'move' };
      }
      continue;
    }

    if (distanceToSegmentPx(point, start, end, imageSize) <= hitRadius) {
      return { annotation, handle: 'move' };
    }
  }

  return null;
};

/**
 * Pure helper applying a drag interaction (`point`, `start`, `end`, `vertex`, `move`)
 * to an annotation without mutating the original object.
 */
export const applyAnnotationDrag = ({ annotation, dragState, point, imageSize = null }) => {
  if (!annotation || !dragState || !point) return annotation;
  const clampedPoint = normalizePoint(point);
  const dx = clampedPoint.x - (dragState.startPoint?.x || 0);
  const dy = clampedPoint.y - (dragState.startPoint?.y || 0);
  const original = dragState.originalCoordinates;

  if (annotation.type === 'text') {
    return {
      ...annotation,
      coordinates: {
        x: clamp01((original?.x || 0) + dx),
        y: clamp01((original?.y || 0) + dy),
      },
    };
  }

  if (
    (annotation.type === 'region' || annotation.type === 'freehand' || annotation.type === 'brush')
    && Array.isArray(original?.path)
  ) {
    let nextCoordinates;
    if (dragState.handle === 'vertex' && Number.isInteger(dragState.vertexIndex)) {
      nextCoordinates = {
        ...annotation.coordinates,
        path: original.path.map((pathPoint, idx) => (idx === dragState.vertexIndex ? clampedPoint : pathPoint)),
      };
    } else {
      nextCoordinates = moveCoordinates(original, { x: dx, y: dy });
    }
    const nextMeta = annotation.type === 'region' && imageSize?.width > 0 && imageSize?.height > 0
      ? {
        ...(annotation.metadata || {}),
        lesion_area_px: Math.round(polygonAreaPx(nextCoordinates.path, imageSize)),
      }
      : annotation.metadata;
    return {
      ...annotation,
      coordinates: nextCoordinates,
      metadata: nextMeta,
    };
  }

  if (!original?.start || !original?.end) return annotation;

  if (dragState.handle === 'start') {
    return {
      ...annotation,
      coordinates: { ...annotation.coordinates, start: clampedPoint, end: normalizePoint(original.end) },
    };
  }
  if (dragState.handle === 'end') {
    return {
      ...annotation,
      coordinates: { ...annotation.coordinates, start: normalizePoint(original.start), end: clampedPoint },
    };
  }
  return {
    ...annotation,
    coordinates: moveCoordinates(original, { x: dx, y: dy }),
  };
};

/**
 * Computes live length/diameter/area readout in physical `mm` (when calibrated)
 * or `px` (when uncalibrated) for annotations and measurements.
 */
export const computeAnnotationMeasurementMetrics = ({
  annotation,
  imageSize,
  pixelSpacing = null,
}) => {
  if (!annotation || !(imageSize?.width > 0) || !(imageSize?.height > 0)) return null;
  const calibrated = Number.isFinite(pixelSpacing) && pixelSpacing > 0;

  if (annotation.type === 'circle' && annotation.coordinates?.start && annotation.coordinates?.end) {
    const s = normalizedToImagePoint(annotation.coordinates.start, imageSize);
    const e = normalizedToImagePoint(annotation.coordinates.end, imageSize);
    const wPx = Math.abs(e.x - s.x);
    const hPx = Math.abs(e.y - s.y);
    const diamPx = (wPx + hPx) / 2;
    const areaPx = Math.PI * (wPx / 2) * (hPx / 2);
    if (diamPx < 1) return null;
    if (calibrated) {
      const diamMm = diamPx * pixelSpacing;
      const areaMm2 = areaPx * pixelSpacing * pixelSpacing;
      return {
        unit: 'mm',
        lengthPx: diamPx,
        lengthMm: diamMm,
        areaPx,
        areaMm2,
        text: `Ø ${diamMm.toFixed(1)} mm (${areaMm2.toFixed(1)} mm²)`,
      };
    }
    return {
      unit: 'px',
      lengthPx: diamPx,
      lengthMm: null,
      areaPx,
      areaMm2: null,
      text: `Ø ${diamPx.toFixed(0)} px`,
    };
  }

  if (annotation.type === 'region' && Array.isArray(annotation.coordinates?.path) && annotation.coordinates.path.length >= 3) {
    const areaPx = polygonAreaPx(annotation.coordinates.path, imageSize);
    const perimPx = pathLengthPx(annotation.coordinates.path, imageSize, true);
    if (calibrated) {
      const areaMm2 = areaPx * pixelSpacing * pixelSpacing;
      const perimMm = perimPx * pixelSpacing;
      return {
        unit: 'mm²',
        lengthPx: perimPx,
        lengthMm: perimMm,
        areaPx,
        areaMm2,
        text: `${areaMm2.toFixed(1)} mm²`,
      };
    }
    return {
      unit: 'px²',
      lengthPx: perimPx,
      lengthMm: null,
      areaPx,
      areaMm2: null,
      text: `${Math.round(areaPx).toLocaleString()} px²`,
    };
  }

  if ((annotation.type === 'freehand' || annotation.type === 'polyline') && Array.isArray(annotation.coordinates?.path) && annotation.coordinates.path.length >= 2) {
    const lenPx = pathLengthPx(annotation.coordinates.path, imageSize, false);
    if (lenPx < 1) return null;
    if (calibrated) {
      const lenMm = lenPx * pixelSpacing;
      return {
        unit: 'mm',
        lengthPx: lenPx,
        lengthMm: lenMm,
        areaPx: null,
        areaMm2: null,
        text: `${lenMm.toFixed(2)} mm`,
      };
    }
    return {
      unit: 'px',
      lengthPx: lenPx,
      lengthMm: null,
      areaPx: null,
      areaMm2: null,
      text: `${lenPx.toFixed(1)} px`,
    };
  }

  if (annotation.coordinates?.start && annotation.coordinates?.end) {
    const lenPx = distanceNormalizedAsPx(annotation.coordinates.start, annotation.coordinates.end, imageSize);
    if (lenPx < 1) return null;
    if (calibrated) {
      const lenMm = lenPx * pixelSpacing;
      return {
        unit: 'mm',
        lengthPx: lenPx,
        lengthMm: lenMm,
        areaPx: null,
        areaMm2: null,
        text: `${lenMm.toFixed(2)} mm`,
      };
    }
    return {
      unit: 'px',
      lengthPx: lenPx,
      lengthMm: null,
      areaPx: null,
      areaMm2: null,
      text: `${lenPx.toFixed(1)} px`,
    };
  }

  return null;
};

const rectsOverlap = (a, b, padding = 4) => !(
  a.x + a.width + padding <= b.x
  || b.x + b.width + padding <= a.x
  || a.y + a.height + padding <= b.y
  || b.y + b.height + padding <= a.y
);

const clampRectToBounds = (rect, bounds) => {
  if (!bounds) return rect;
  const minX = Number.isFinite(bounds.minX) ? bounds.minX : 0;
  const minY = Number.isFinite(bounds.minY) ? bounds.minY : 0;
  const maxX = Number.isFinite(bounds.maxX) ? Math.max(minX, bounds.maxX - rect.width) : rect.x;
  const maxY = Number.isFinite(bounds.maxY) ? Math.max(minY, bounds.maxY - rect.height) : rect.y;
  return {
    ...rect,
    x: Math.max(minX, Math.min(maxX, rect.x)),
    y: Math.max(minY, Math.min(maxY, rect.y)),
  };
};

/**
 * Deterministically places label rectangles near their anchors so stacked or
 * neighboring clinical labels never overlap, returning optional leader-line
 * endpoints whenever a label shifts away from its anchor.
 */
export const resolveNonOverlappingLabelRects = (items = [], options = {}) => {
  if (!Array.isArray(items) || items.length === 0) return [];
  const padding = Number.isFinite(options.padding) ? Math.max(0, options.padding) : 5;
  const defaultOffsetY = Number.isFinite(options.defaultOffsetY) ? options.defaultOffsetY : -14;
  const bounds = options.bounds || null;

  const sorted = items
    .map((item, originalIndex) => ({ ...item, _originalIndex: originalIndex }))
    .sort((a, b) => (
      (a.anchorY - b.anchorY)
      || (a.anchorX - b.anchorX)
      || String(a.id || '').localeCompare(String(b.id || ''))
      || (a._originalIndex - b._originalIndex)
    ));

  const placed = [];

  for (const item of sorted) {
    const width = Math.max(12, Number(item.width) || 64);
    const height = Math.max(12, Number(item.height) || 20);
    const anchorX = Number(item.anchorX) || 0;
    const anchorY = Number(item.anchorY) || 0;

    const baseX = anchorX - (width / 2);
    const baseY = anchorY + defaultOffsetY - height;
    const stepX = width + padding + 4;
    const stepY = height + padding + 3;

    const candidates = [
      { x: baseX, y: baseY },
      { x: baseX, y: anchorY + Math.abs(defaultOffsetY) },
      { x: anchorX + 12, y: anchorY - (height / 2) },
      { x: anchorX - width - 12, y: anchorY - (height / 2) },
    ];

    for (let ring = 1; ring <= 12; ring += 1) {
      candidates.push(
        { x: baseX, y: baseY - (ring * stepY) },
        { x: baseX, y: anchorY + Math.abs(defaultOffsetY) + (ring * stepY) },
        { x: baseX + (ring * (stepX * 0.55)), y: baseY - (ring * stepY * 0.5) },
        { x: baseX - (ring * (stepX * 0.55)), y: baseY - (ring * stepY * 0.5) },
        { x: baseX + (ring * (stepX * 0.55)), y: anchorY + Math.abs(defaultOffsetY) + (ring * stepY * 0.5) },
        { x: baseX - (ring * (stepX * 0.55)), y: anchorY + Math.abs(defaultOffsetY) + (ring * stepY * 0.5) },
        { x: anchorX + 12 + (ring * stepX * 0.6), y: anchorY - (height / 2) },
        { x: anchorX - width - 12 - (ring * stepX * 0.6), y: anchorY - (height / 2) },
      );
    }

    let chosen = null;
    for (const candidate of candidates) {
      const rect = clampRectToBounds({ x: candidate.x, y: candidate.y, width, height }, bounds);
      const collides = placed.some((other) => rectsOverlap(rect, other, padding));
      if (!collides) {
        chosen = rect;
        break;
      }
    }

    if (!chosen) {
      // Guaranteed deterministic fallback stacked below lowest placed rect
      const maxBottom = placed.reduce((acc, r) => Math.max(acc, r.y + r.height), baseY);
      chosen = clampRectToBounds({ x: baseX, y: maxBottom + padding + 2, width, height }, bounds);
      while (placed.some((other) => rectsOverlap(chosen, other, padding))) {
        chosen = { ...chosen, y: chosen.y + height + padding + 2 };
      }
    }

    const centerX = chosen.x + (width / 2);
    const centerY = chosen.y + (height / 2);
    const edgeX = Math.max(chosen.x, Math.min(chosen.x + width, anchorX));
    const edgeY = Math.max(chosen.y, Math.min(chosen.y + height, anchorY));
    const leaderDist = Math.hypot(edgeX - anchorX, edgeY - anchorY);
    const displaced = Math.hypot(centerX - (baseX + width / 2), centerY - (baseY + height / 2)) > 4;

    placed.push({
      ...item,
      x: Number(chosen.x.toFixed(1)),
      y: Number(chosen.y.toFixed(1)),
      width,
      height,
      anchorX,
      anchorY,
      displaced,
      needsLeader: leaderDist > 16,
      leaderStart: { x: anchorX, y: anchorY },
      leaderEnd: { x: Number(edgeX.toFixed(1)), y: Number(edgeY.toFixed(1)) },
    });
  }

  return placed
    .sort((a, b) => a._originalIndex - b._originalIndex)
    .map(({ _originalIndex, ...rest }) => rest);
};

/**
 * Per-scope Undo/Redo history manager that strictly isolates history stacks by
 * `(study, series, viewerType, instanceOrSliceKey)` so switching slices or
 * periapical instances can never leak or undo edits from another scope.
 */
export const createScopedHistory = (limit = 50) => {
  const stacks = new Map();

  const ensureStack = (scopeKey) => {
    const key = String(scopeKey || 'default');
    let stack = stacks.get(key);
    if (!stack) {
      stack = { undo: [], redo: [] };
      stacks.set(key, stack);
    }
    return stack;
  };

  return {
    push(scopeKey, previousState) {
      const stack = ensureStack(scopeKey);
      stack.undo = [...stack.undo, previousState].slice(-limit);
      stack.redo = [];
      return { undoCount: stack.undo.length, redoCount: 0 };
    },
    undo(scopeKey, currentState) {
      const stack = ensureStack(scopeKey);
      if (!stack.undo.length) return null;
      const previous = stack.undo[stack.undo.length - 1];
      stack.undo = stack.undo.slice(0, -1);
      stack.redo = [currentState, ...stack.redo].slice(0, limit);
      return {
        state: previous,
        undoCount: stack.undo.length,
        redoCount: stack.redo.length,
      };
    },
    redo(scopeKey, currentState) {
      const stack = ensureStack(scopeKey);
      if (!stack.redo.length) return null;
      const next = stack.redo[0];
      stack.redo = stack.redo.slice(1);
      stack.undo = [...stack.undo, currentState].slice(-limit);
      return {
        state: next,
        undoCount: stack.undo.length,
        redoCount: stack.redo.length,
      };
    },
    getCounts(scopeKey) {
      const stack = stacks.get(String(scopeKey || 'default'));
      return {
        undoCount: stack?.undo.length || 0,
        redoCount: stack?.redo.length || 0,
      };
    },
    clearScope(scopeKey) {
      stacks.delete(String(scopeKey || 'default'));
    },
    clearAll() {
      stacks.clear();
    },
  };
};

/**
 * Computes the interior angle (0°..180°) formed by ray (vertex -> p1) and ray (vertex -> p2),
 * plus arc sweep metadata and a unit bisector vector for clean label placement.
 */
export function computeThreePointAngle(p1, vertex, p2) {
  if (!p1 || !vertex || !p2) {
    return { valid: false, degrees: 0, radians: 0, label: '0.0°' };
  }
  const v1x = Number(p1.x) - Number(vertex.x);
  const v1y = Number(p1.y) - Number(vertex.y);
  const v2x = Number(p2.x) - Number(vertex.x);
  const v2y = Number(p2.y) - Number(vertex.y);
  const len1 = Math.hypot(v1x, v1y);
  const len2 = Math.hypot(v2x, v2y);
  if (!Number.isFinite(len1) || !Number.isFinite(len2) || len1 < 1e-6 || len2 < 1e-6) {
    return { valid: false, degrees: 0, radians: 0, label: '0.0°' };
  }

  const u1x = v1x / len1;
  const u1y = v1y / len1;
  const u2x = v2x / len2;
  const u2y = v2y / len2;
  const dot = Math.max(-1, Math.min(1, (u1x * u2x) + (u1y * u2y)));
  const radians = Math.acos(dot);
  const degrees = (radians * 180) / Math.PI;

  const startAngle = Math.atan2(u1y, u1x);
  const endAngle = Math.atan2(u2y, u2x);
  let delta = endAngle - startAngle;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;

  const midAngle = startAngle + (delta / 2);
  const bisector = { x: Math.cos(midAngle), y: Math.sin(midAngle) };

  return {
    valid: true,
    degrees,
    radians,
    startAngle,
    endAngle: startAngle + delta,
    sweepClockwise: delta >= 0,
    bisector,
    arm1Length: len1,
    arm2Length: len2,
    label: `${degrees.toFixed(1)}°`,
  };
}

/**
 * Computes Radiographic Periodontal Bone Loss % along the CEJ -> Root Apex axis
 * with AAP/EFP 2017 clinical staging:
 * - < 15%  => Stage I (Mild)
 * - 15-33% => Stage II (Moderate)
 * - > 33%  => Stage III/IV (Severe)
 */
export function computePerioBoneLoss(cej, crest, apex, pixelSpacing = null) {
  if (!cej || !crest || !apex) {
    return { valid: false, percentage: 0, stage: 'Stage I', severity: 'mild', color: '#10b981', label: '0.0% • Stage I' };
  }
  const rx = Number(apex.x) - Number(cej.x);
  const ry = Number(apex.y) - Number(cej.y);
  const rootLenSq = (rx * rx) + (ry * ry);
  const rootLengthPx = Math.sqrt(rootLenSq);
  if (!Number.isFinite(rootLengthPx) || rootLengthPx < 1e-6) {
    return { valid: false, percentage: 0, stage: 'Stage I', severity: 'mild', color: '#10b981', label: '0.0% • Stage I' };
  }

  const cx = Number(crest.x) - Number(cej.x);
  const cy = Number(crest.y) - Number(cej.y);
  const rawT = ((cx * rx) + (cy * ry)) / rootLenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const projectedCrest = {
    x: Number(cej.x) + (rx * t),
    y: Number(cej.y) + (ry * t),
  };

  const lossPx = t * rootLengthPx;
  const percentage = t * 100;

  let stage = 'Stage I';
  let severity = 'mild';
  let color = '#10b981';
  if (percentage > 33) {
    stage = 'Stage III/IV';
    severity = 'severe';
    color = '#ef4444';
  } else if (percentage >= 15) {
    stage = 'Stage II';
    severity = 'moderate';
    color = '#f59e0b';
  }

  const hasCal = Number.isFinite(Number(pixelSpacing)) && Number(pixelSpacing) > 0;
  const lossMm = hasCal ? lossPx * Number(pixelSpacing) : null;
  const rootLengthMm = hasCal ? rootLengthPx * Number(pixelSpacing) : null;
  const mmSuffix = lossMm != null ? ` (${lossMm.toFixed(1)} mm)` : '';

  return {
    valid: true,
    percentage,
    stage,
    severity,
    color,
    lossPx,
    rootLengthPx,
    lossMm,
    rootLengthMm,
    projectedCrest,
    label: `${percentage.toFixed(1)}% • ${stage}${mmSuffix}`,
  };
}
