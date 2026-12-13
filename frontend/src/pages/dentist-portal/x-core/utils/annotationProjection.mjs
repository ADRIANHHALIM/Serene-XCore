export const PROJECTION_SIZE_EPSILON_PX = 2;

export const isProjectionFrameCurrent = ({
  containerWidth,
  containerHeight,
  viewportWidthCss,
  viewportHeightCss,
  epsilonPx = PROJECTION_SIZE_EPSILON_PX,
}) => (
  Number.isFinite(containerWidth)
  && Number.isFinite(containerHeight)
  && Number.isFinite(viewportWidthCss)
  && Number.isFinite(viewportHeightCss)
  && containerWidth > 0
  && containerHeight > 0
  && viewportWidthCss > 0
  && viewportHeightCss > 0
  && Math.abs(viewportWidthCss - containerWidth) <= epsilonPx
  && Math.abs(viewportHeightCss - containerHeight) <= epsilonPx
);

export const buildProjectedImageBounds = ({
  projectedCorners,
  viewportWidth,
  viewportHeight,
  epsilonPx = PROJECTION_SIZE_EPSILON_PX,
}) => {
  if (!Array.isArray(projectedCorners) || projectedCorners.length < 4) return null;
  if (projectedCorners.some((point) => !point?.frameCurrent)) return null;

  const xs = projectedCorners.map((point) => point.x);
  const ys = projectedCorners.map((point) => point.y);
  if (
    xs.some((value) => !Number.isFinite(value))
    || ys.some((value) => !Number.isFinite(value))
    || !Number.isFinite(viewportWidth)
    || !Number.isFinite(viewportHeight)
    || viewportWidth <= 0
    || viewportHeight <= 0
  ) {
    return null;
  }

  // Keep true unclipped projected bounds so zoomed-in / panned slices whose corners
  // extend outside [0, viewportWidth] x [0, viewportHeight] preserve exact 1:1 anatomy alignment.
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const width = maxX - minX;
  const height = maxY - minY;

  if (width <= epsilonPx || height <= epsilonPx) return null;

  return {
    x: minX,
    y: minY,
    width,
    height,
  };
};
