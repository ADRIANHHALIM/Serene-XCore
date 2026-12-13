export const SLICE_QUANTIZATION_EPSILON = 1e-4;
export const DISPLAY_COORDINATE_STEP = 0.5;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export const quantizeDisplayCoordinate = (value, step = DISPLAY_COORDINATE_STEP) => {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) return value;
  return Math.round(value / step) * step;
};

export const quantizeSliceIndex = (value, max, epsilon = SLICE_QUANTIZATION_EPSILON) => {
  if (!Number.isFinite(value)) return 0;
  const safeMax = Math.max(Number.isFinite(max) ? Math.floor(max) : 0, 0);
  const quantizedValue = Math.round(value / epsilon) * epsilon;
  return clamp(Math.round(quantizedValue), 0, safeMax);
};

export const computeCenteredSliceIndices = (dimensions) => {
  const dims = Array.isArray(dimensions) && dimensions.length >= 3 ? dimensions : [1, 1, 1];
  return {
    axial: Math.floor(Math.max((Number(dims[2]) || 1) - 1, 0) / 2),
    coronal: Math.floor(Math.max((Number(dims[1]) || 1) - 1, 0) / 2),
    sagittal: Math.floor(Math.max((Number(dims[0]) || 1) - 1, 0) / 2),
  };
};

export const clampVolumeIndexPoint = (indexPoint, dimensions) => {
  if (!Array.isArray(indexPoint) || indexPoint.length < 3) return null;
  const dims = Array.isArray(dimensions) && dimensions.length >= 3 ? dimensions : [1, 1, 1];
  const out = [0, 0, 0];
  for (let axis = 0; axis < 3; axis += 1) {
    const raw = indexPoint[axis];
    if (!Number.isFinite(raw)) return null;
    const maxIdx = Math.max((Number(dims[axis]) || 1) - 1, 0);
    out[axis] = clamp(raw, 0, maxIdx);
  }
  return out;
};

export const computeSyncedSliceIndices = ({ sourceAxis, currentIndices, worldIndexPoint, dimensions }) => {
  const safeCurrent = currentIndices || { axial: 0, coronal: 0, sagittal: 0 };
  if (!Array.isArray(worldIndexPoint) || worldIndexPoint.length < 3) {
    return safeCurrent;
  }

  const dims = Array.isArray(dimensions) && dimensions.length >= 3 ? dimensions : [1, 1, 1];
  const maxSagittal = Math.max((Number(dims[0]) || 1) - 1, 0);
  const maxCoronal = Math.max((Number(dims[1]) || 1) - 1, 0);
  const maxAxial = Math.max((Number(dims[2]) || 1) - 1, 0);

  if (worldIndexPoint.slice(0, 3).some((v) => !Number.isFinite(v))) {
    return safeCurrent;
  }

  const nextIndices = {
    axial: sourceAxis === 'axial'
      ? clamp(Math.round(Number(safeCurrent.axial) || 0), 0, maxAxial)
      : quantizeSliceIndex(worldIndexPoint[2], maxAxial),
    coronal: sourceAxis === 'coronal'
      ? clamp(Math.round(Number(safeCurrent.coronal) || 0), 0, maxCoronal)
      : quantizeSliceIndex(worldIndexPoint[1], maxCoronal),
    sagittal: sourceAxis === 'sagittal'
      ? clamp(Math.round(Number(safeCurrent.sagittal) || 0), 0, maxSagittal)
      : quantizeSliceIndex(worldIndexPoint[0], maxSagittal),
  };

  if (
    nextIndices.axial === safeCurrent.axial
    && nextIndices.coronal === safeCurrent.coronal
    && nextIndices.sagittal === safeCurrent.sagittal
  ) {
    return safeCurrent;
  }

  return nextIndices;
};
