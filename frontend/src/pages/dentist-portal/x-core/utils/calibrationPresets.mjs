export const CALIBRATION_MM_PER_PIXEL_RANGE = Object.freeze({
  min: 0.005,
  max: 5.0,
});

export const CALIBRATION_REFERENCE_PRESETS = [
  { id: 'ball_5mm', label: '5 mm Calibration Ball', shortLabel: '5 mm Ball', lengthMm: 5.0 },
  { id: 'implant_10mm', label: '10 mm Implant Fixture', shortLabel: '10 mm Implant', lengthMm: 10.0 },
  { id: 'implant_11_5mm', label: '11.5 mm Implant Fixture', shortLabel: '11.5 mm Implant', lengthMm: 11.5 },
  { id: 'implant_13mm', label: '13 mm Implant Fixture', shortLabel: '13 mm Implant', lengthMm: 13.0 },
  { id: 'custom', label: 'Custom Reference (mm)', shortLabel: 'Custom mm', lengthMm: null },
];

export function computeCalibratedPixelSpacing({ start, end, referenceLengthMm }) {
  const dx = Number(end?.x || 0) - Number(start?.x || 0);
  const dy = Number(end?.y || 0) - Number(start?.y || 0);
  const pixelLength = Math.hypot(dx, dy);
  const refMm = Number(referenceLengthMm);

  if (!Number.isFinite(pixelLength) || pixelLength < 3) {
    return {
      valid: false,
      mmPerPixel: null,
      pixelLength,
      error: 'Reference line is too short (minimum 3 px).',
    };
  }
  if (!Number.isFinite(refMm) || refMm <= 0) {
    return {
      valid: false,
      mmPerPixel: null,
      pixelLength,
      error: 'Reference length must be a positive number in millimeters.',
    };
  }

  const mmPerPixel = refMm / pixelLength;
  if (
    !Number.isFinite(mmPerPixel)
    || mmPerPixel < CALIBRATION_MM_PER_PIXEL_RANGE.min
    || mmPerPixel > CALIBRATION_MM_PER_PIXEL_RANGE.max
  ) {
    return {
      valid: false,
      mmPerPixel: null,
      pixelLength,
      error: `Computed spacing (${mmPerPixel.toFixed(4)} mm/px) is outside valid clinical range (${CALIBRATION_MM_PER_PIXEL_RANGE.min}–${CALIBRATION_MM_PER_PIXEL_RANGE.max} mm/px).`,
    };
  }

  return {
    valid: true,
    mmPerPixel: Number(mmPerPixel.toFixed(6)),
    pixelLength: Number(pixelLength.toFixed(2)),
    error: '',
  };
}

export function extractSeriesManualCalibration(study, seriesUid, metadata = null) {
  const candidate = metadata?.manual_calibration
    || (seriesUid ? metadata?.manual_calibrations?.[seriesUid] : null)
    || (seriesUid ? study?.metadata?.manual_calibrations?.[seriesUid] : null)
    || null;
  if (!candidate || typeof candidate !== 'object') return null;

  const mmPerPixel = Number(candidate.mm_per_pixel ?? candidate.mmPerPixel);
  if (
    !Number.isFinite(mmPerPixel)
    || mmPerPixel < CALIBRATION_MM_PER_PIXEL_RANGE.min
    || mmPerPixel > CALIBRATION_MM_PER_PIXEL_RANGE.max
  ) {
    return null;
  }

  return {
    mmPerPixel,
    referenceLabel: typeof candidate.reference_label === 'string' && candidate.reference_label.trim()
      ? candidate.reference_label.trim()
      : null,
    referenceLengthMm: Number.isFinite(Number(candidate.reference_length_mm)) && Number(candidate.reference_length_mm) > 0
      ? Number(candidate.reference_length_mm)
      : null,
  };
}
