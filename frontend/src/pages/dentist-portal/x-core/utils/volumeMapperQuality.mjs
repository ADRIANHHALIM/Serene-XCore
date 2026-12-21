import { DEFAULT_VOLUME_PRESET_ID } from '../config/volumePresets.js';
import { VOLUME_TIERS } from './volumeStateIntegrity.mjs';

const HQ_BONE_SAMPLE_DISTANCE_MM = 0.12;
const HQ_BONE_MAX_SAMPLES = 1900;
const RAY_ENDPOINT_MARGIN = 4;

export function resolveMapperQualityParams({ adaptive, qualityKey, presetName, safeMode = false, bounds }) {
  const refine = !safeMode && qualityKey !== 'fast' && qualityKey !== 'eco'
    && presetName !== 'mip' && presetName !== 'xray';
  const diagonal = bounds?.length === 6
    ? Math.hypot(bounds[1] - bounds[0], bounds[3] - bounds[2], bounds[5] - bounds[4])
    : 0;
  const canRefine = refine && Number.isFinite(diagonal) && diagonal > 0;
  const defaultBone = presetName === DEFAULT_VOLUME_PRESET_ID;
  const imageStep = refine ? (adaptive.dpr >= 1.5 ? 1.25 : 1) : adaptive.stillImageSampleDistance;

  // The longest ray must fit even after rotation, with room for both endpoints.
  if (canRefine && qualityKey === 'high' && defaultBone
    && bounds.every(Number.isFinite)
    && bounds[0] <= bounds[1] && bounds[2] <= bounds[3] && bounds[4] <= bounds[5]
    && diagonal / (HQ_BONE_MAX_SAMPLES - RAY_ENDPOINT_MARGIN) <= HQ_BONE_SAMPLE_DISTANCE_MM) {
    return { step: HQ_BONE_SAMPLE_DISTANCE_MM, maxSamples: HQ_BONE_MAX_SAMPLES, imageStep };
  }

  const maxSamples = qualityKey === 'native' && defaultBone
    ? VOLUME_TIERS.native.maxSamples : adaptive.stillMaxSamplesPerRay;
  const target = Math.max(0.14, adaptive.minSpacing * 0.40);
  const step = canRefine
    ? Math.max(Math.min(adaptive.stillSampleDistance, target), diagonal / (maxSamples - RAY_ENDPOINT_MARGIN))
    : adaptive.stillSampleDistance;
  return { step, maxSamples, imageStep };
}
