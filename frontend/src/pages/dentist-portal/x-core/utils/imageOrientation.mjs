export const DEFAULT_IMAGE_ORIENTATION = Object.freeze({
  rotation: 0,
  flipH: false,
  flipV: false,
});

export function normalizeRotation(deg) {
  const n = Number(deg);
  if (!Number.isFinite(n)) return 0;
  const snapped = Math.round(n / 90) * 90;
  return ((snapped % 360) + 360) % 360;
}

export function normalizeOrientation(orientation) {
  if (!orientation || typeof orientation !== 'object') {
    return { rotation: 0, flipH: false, flipV: false };
  }
  return {
    rotation: normalizeRotation(orientation.rotation),
    flipH: Boolean(orientation.flipH),
    flipV: Boolean(orientation.flipV),
  };
}

export function isIdentityOrientation(orientation) {
  const o = normalizeOrientation(orientation);
  return o.rotation === 0 && !o.flipH && !o.flipV;
}

export function rotateOrientationCW(orientation) {
  const o = normalizeOrientation(orientation);
  return { ...o, rotation: (o.rotation + 90) % 360 };
}

export function rotateOrientationCCW(orientation) {
  const o = normalizeOrientation(orientation);
  return { ...o, rotation: (o.rotation + 270) % 360 };
}

export function toggleOrientationFlipH(orientation) {
  const o = normalizeOrientation(orientation);
  return { ...o, flipH: !o.flipH };
}

export function toggleOrientationFlipV(orientation) {
  const o = normalizeOrientation(orientation);
  return { ...o, flipV: !o.flipV };
}

export function getOrientedDimensions(width, height, orientation) {
  const o = normalizeOrientation(orientation);
  if (o.rotation === 90 || o.rotation === 270) {
    return { width: height, height: width };
  }
  return { width, height };
}

/**
 * Maps a normalized coordinate in original image space [0..1]^2
 * to normalized display bounding-box space [0..1]^2 under CSS transform
 * `rotate(rotation deg) scale(flipH ? -1 : 1, flipV ? -1 : 1)`.
 */
export function imageToDisplayNormalized(point, orientation) {
  const o = normalizeOrientation(orientation);
  const cx = (point?.x ?? 0) - 0.5;
  const cy = (point?.y ?? 0) - 0.5;
  const fx = o.flipH ? -cx : cx;
  const fy = o.flipV ? -cy : cy;

  let dx = fx;
  let dy = fy;
  if (o.rotation === 90) {
    dx = -fy;
    dy = fx;
  } else if (o.rotation === 180) {
    dx = -fx;
    dy = -fy;
  } else if (o.rotation === 270) {
    dx = fy;
    dy = -fx;
  }

  return { x: dx + 0.5, y: dy + 0.5 };
}

/**
 * Exact inverse of `imageToDisplayNormalized`: maps normalized display
 * bounding-box space [0..1]^2 back to original image space [0..1]^2.
 */
export function displayToImageNormalized(point, orientation) {
  const o = normalizeOrientation(orientation);
  const dx = (point?.x ?? 0) - 0.5;
  const dy = (point?.y ?? 0) - 0.5;

  let fx = dx;
  let fy = dy;
  if (o.rotation === 90) {
    fx = dy;
    fy = -dx;
  } else if (o.rotation === 180) {
    fx = -dx;
    fy = -dy;
  } else if (o.rotation === 270) {
    fx = -dy;
    fy = dx;
  }

  const cx = o.flipH ? -fx : fx;
  const cy = o.flipV ? -fy : fy;
  return { x: cx + 0.5, y: cy + 0.5 };
}

/** Canvas equivalent of `buildOrientationCssTransform`; call with the origin at the image centre. */
export function applyOrientationToCanvas(ctx, orientation) {
  const o = normalizeOrientation(orientation);
  if (o.rotation !== 0) ctx.rotate((o.rotation * Math.PI) / 180);
  if (o.flipH || o.flipV) ctx.scale(o.flipH ? -1 : 1, o.flipV ? -1 : 1);
}

export function buildOrientationCssTransform(orientation) {
  const o = normalizeOrientation(orientation);
  const parts = [];
  if (o.rotation !== 0) parts.push(`rotate(${o.rotation}deg)`);
  if (o.flipH || o.flipV) parts.push(`scale(${o.flipH ? -1 : 1}, ${o.flipV ? -1 : 1})`);
  return parts.join(' ');
}

export function buildCounterOrientationSvgTransform(orientation, cx, cy) {
  const o = normalizeOrientation(orientation);
  if (o.rotation === 0 && !o.flipH && !o.flipV) return undefined;
  const sx = o.flipH ? -1 : 1;
  const sy = o.flipV ? -1 : 1;
  // Counter-transform around (cx, cy): undo flip first, then undo rotation
  return `translate(${cx}, ${cy}) scale(${sx}, ${sy}) rotate(${-o.rotation}) translate(${-cx}, ${-cy})`;
}

/**
 * Computes the source pixel rectangle in original image space for a diagnostic
 * loupe centered at `cursorNorm` (original image normalized coordinates).
 */
export function computeLoupeSourceRect({
  cursorNorm,
  imageWidth,
  imageHeight,
  zoom = 1,
  loupeDiameterPx = 184,
  magnification = 2.5,
}) {
  if (
    !cursorNorm
    || !Number.isFinite(cursorNorm.x)
    || !Number.isFinite(cursorNorm.y)
    || !imageWidth
    || !imageHeight
  ) {
    return null;
  }
  if (cursorNorm.x < 0 || cursorNorm.x > 1 || cursorNorm.y < 0 || cursorNorm.y > 1) {
    return null;
  }

  const safeZoom = Math.max(0.05, Number(zoom) || 1);
  const safeMag = Math.max(1.25, Math.min(8, Number(magnification) || 2.5));
  const safeDiameter = Math.max(48, Number(loupeDiameterPx) || 184);

  // Effective magnification is relative to the currently displayed screen scale
  const effectiveScale = safeZoom * safeMag;
  const spanPx = Math.max(4, safeDiameter / effectiveScale);
  const centerX = cursorNorm.x * imageWidth;
  const centerY = cursorNorm.y * imageHeight;

  return {
    centerX,
    centerY,
    sx: centerX - (spanPx / 2),
    sy: centerY - (spanPx / 2),
    sw: spanPx,
    sh: spanPx,
    effectiveScale,
  };
}
