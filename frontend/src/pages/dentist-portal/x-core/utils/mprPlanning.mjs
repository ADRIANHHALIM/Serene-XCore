export function insideImage(image, point) {
  if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) return false;
  try {
    const index = image.worldToIndex(point);
    const extent = image.getExtent();
    return [0, 1, 2].every(i => Number.isFinite(index[i])
      && index[i] >= extent[2 * i] && index[i] <= extent[2 * i + 1]);
  } catch {
    return false;
  }
}
