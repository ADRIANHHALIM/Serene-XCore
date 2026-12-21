import {
  isNormalizedVtkRange,
  nativeToVtkScalar,
} from '../utils/volumeScalarStats.mjs';

// Legacy MONAI-normalized [0.0, 1.0] LUTs kept for 2D/SliceViewer backward compatibility.
export const WL_LUTS = {
  dental: [
    [0.0, 0.0],
    [0.35, 0.0],
    [0.42, 0.15],
    [0.50, 0.65],
    [0.70, 0.95],
    [1.0, 1.0],
  ],
  enamel: [
    [0.0, 0.0],
    [0.50, 0.0],
    [0.55, 0.5],
    [0.65, 1.0],
    [0.75, 0.5],
    [1.0, 0.0],
  ],
  implant: [
    [0.0, 0.0],
    [0.60, 0.0],
    [0.68, 0.15],
    [0.78, 0.70],
    [0.88, 0.95],
    [1.0, 1.0],
  ],
  nerveCanal: [
    [0.0, 0.0],
    [0.22, 0.0],
    [0.24, 0.6],
    [0.28, 1.0],
    [0.32, 0.6],
    [1.0, 0.0],
  ],
  sinus: [
    [0.0, 0.0],
    [0.05, 0.5],
    [0.10, 1.0],
    [0.15, 0.5],
    [1.0, 0.0],
  ],
  softTissue: [
    [0.0, 0.0],
    [0.18, 0.0],
    [0.22, 0.25],
    [0.28, 0.85],
    [0.35, 1.0],
    [0.50, 0.35],
    [1.0, 0.1],
  ],
  mtaFilling: [
    [0.0, 0.0],
    [0.58, 0.0],
    [0.66, 0.35],
    [0.76, 1.0],
    [0.90, 0.75],
    [1.0, 0.2],
  ],
  densityMap: [
    [0.00, 0.0],
    [0.30, 0.0],
    [0.33, 1.0],
    [0.46, 0.5],
    [0.56, 0.0],
    [1.0, 0.0],
  ],
  density: [
    [0.000, 0.0],
    [0.087, 0.0],
  ],
};

export const WL_LUT_LABELS = {
  dental: 'Dental Balanced',
  enamel: 'Enamel Isolation',
  implant: 'Implant',
  nerveCanal: 'Nerve Canal',
  sinus: 'Sinus',
  softTissue: 'Soft Tissue',
  mtaFilling: 'MTA / Filling Material',
  densityMap: 'Bone Density D1-D4',
  density: 'Bone Density D1-D4',
};

export const DEFAULT_VOLUME_PRESET_ID = 'solid_cortical_bone';

const LEGACY_PRESET_ALIASES = {
  bone: 'solid_cortical_bone',
  soft: 'soft_tissue',
  density: 'bone_density',
};

export function normalizePresetId(presetId) {
  if (!presetId || typeof presetId !== 'string') return DEFAULT_VOLUME_PRESET_ID;
  return LEGACY_PRESET_ALIASES[presetId] || presetId;
}

export const CLINICAL_VOLUME_PRESETS = [
  {
    id: 'solid_cortical_bone',
    label: 'Solid Bone',
    shortLabel: 'Solid Bone',
    group: 'bone',
    description: 'Dense cortical bone and teeth with crisp surface shading',
    defaultSurfaceOpacity: 0.96,
    defaultShadingSharpness: 0.68,
    background: [0.06, 0.07, 0.10],
    blendMode: 'composite',
    unitDistanceMultiplier: 1.0,
  },
  {
    id: 'bone_enamel_contrast',
    label: 'Bone & Enamel',
    shortLabel: 'Bone + Enamel',
    group: 'bone',
    description: 'High-contrast separation between alveolar bone and enamel/restorations',
    defaultSurfaceOpacity: 0.96,
    defaultShadingSharpness: 0.72,
    background: [0.06, 0.07, 0.10],
    blendMode: 'composite',
    unitDistanceMultiplier: 0.95,
  },
  {
    id: 'dental_surface_matte',
    label: 'Surface Matte',
    shortLabel: 'Matte',
    group: 'bone',
    description: 'Glare-free matte bone surface for fracture and alveolar crest inspection',
    defaultSurfaceOpacity: 0.96,
    defaultShadingSharpness: 0.60,
    background: [0.07, 0.08, 0.11],
    blendMode: 'composite',
    unitDistanceMultiplier: 1.0,
  },
  {
    id: 'translucent_bone_roots',
    label: 'Bone + Roots',
    shortLabel: 'Roots',
    group: 'bone',
    description: 'Semi-translucent outer cortex with solid roots and impacted teeth',
    defaultSurfaceOpacity: 0.96,
    defaultShadingSharpness: 0.55,
    background: [0.05, 0.06, 0.09],
    blendMode: 'composite',
    unitDistanceMultiplier: 1.15,
  },
  {
    id: 'implant',
    label: 'Implant',
    shortLabel: 'Implant',
    group: 'clinical',
    description: 'Alveolar ridge and dense cortical bone profile for implant planning',
    defaultSurfaceOpacity: 0.95,
    defaultShadingSharpness: 0.70,
    background: [0.05, 0.07, 0.10],
    blendMode: 'composite',
    unitDistanceMultiplier: 1.0,
  },
  {
    id: 'nerve_canal',
    label: 'Nerve Canal',
    shortLabel: 'Nerve',
    group: 'clinical',
    description: 'Translucent trabecular envelope revealing mandibular canal course',
    defaultSurfaceOpacity: 0.90,
    defaultShadingSharpness: 0.52,
    background: [0.05, 0.06, 0.10],
    blendMode: 'composite',
    unitDistanceMultiplier: 1.25,
  },
  {
    id: 'sinus',
    label: 'Sinus',
    shortLabel: 'Sinus',
    group: 'clinical',
    description: 'Maxillary sinus airway cavity framed by solid bony walls',
    defaultSurfaceOpacity: 0.92,
    defaultShadingSharpness: 0.55,
    background: [0.04, 0.06, 0.13],
    blendMode: 'composite',
    unitDistanceMultiplier: 1.35,
  },
  {
    id: 'soft_tissue',
    label: 'Soft Tissue',
    shortLabel: 'Soft',
    group: 'clinical',
    description: 'Facial soft-tissue envelope over underlying skeletal anatomy',
    defaultSurfaceOpacity: 0.85,
    defaultShadingSharpness: 0.45,
    background: [0.06, 0.07, 0.10],
    blendMode: 'composite',
    unitDistanceMultiplier: 1.35,
  },
  {
    id: 'bone_density',
    label: 'Bone Density D1–D4',
    shortLabel: 'Density',
    group: 'clinical',
    description: 'Misch D1–D4 bone quality map calibrated to study scalar range',
    defaultSurfaceOpacity: 0.94,
    defaultShadingSharpness: 0.62,
    background: [0.05, 0.06, 0.09],
    blendMode: 'composite',
    unitDistanceMultiplier: 1.1,
  },
  {
    id: 'mip',
    label: 'MIP',
    shortLabel: 'MIP',
    group: 'projection',
    description: 'Maximum Intensity Projection slab',
    defaultSurfaceOpacity: 1.0,
    defaultShadingSharpness: 0.0,
    background: [0.0, 0.0, 0.0],
    blendMode: 'mip',
    unitDistanceMultiplier: 1.0,
  },
  {
    id: 'xray',
    label: 'X-Ray',
    shortLabel: 'X-Ray',
    group: 'projection',
    description: 'Digital Radiograph Reconstruction (DRR)',
    defaultSurfaceOpacity: 1.0,
    defaultShadingSharpness: 0.0,
    background: [0.0, 0.0, 0.0],
    blendMode: 'composite',
    unitDistanceMultiplier: 1.0,
  },
];

export const CLINICAL_PRESET_MAP = Object.fromEntries(
  CLINICAL_VOLUME_PRESETS.map((entry) => [entry.id, entry])
);

export function getPresetMeta(presetId) {
  const normalized = normalizePresetId(presetId);
  return CLINICAL_PRESET_MAP[normalized] || CLINICAL_PRESET_MAP[DEFAULT_VOLUME_PRESET_ID];
}

// Legacy static presets kept for SliceViewer / fallback consumers.
export const VOLUME_PRESETS = {
  bone: {
    color: [
      [0.0, 0.0, 0.0, 0.0],
      [0.35, 0.796, 0.741, 0.651],
      [0.48, 0.922, 0.890, 0.827],
      [0.72, 1.0, 1.0, 1.0],
      [1.0, 1.0, 1.0, 1.0],
    ],
    opacity: [
      [0.0, 0.0],
      [0.34, 0.0],
      [0.365, 0.94],
      [0.52, 0.98],
      [1.0, 1.0],
    ],
  },
  soft: {
    color: [
      [-0.05, 0.0, 0.0, 0.0],
      [0.180, 0.0, 0.0, 0.0],
      [0.220, 0.78, 0.58, 0.50],
      [0.260, 0.85, 0.52, 0.48],
      [0.300, 0.88, 0.62, 0.55],
      [0.420, 0.90, 0.84, 0.74],
      [1.05, 0.98, 0.96, 0.92],
    ],
    opacity: [
      [-0.05, 0.0],
      [0.200, 0.0],
      [0.250, 0.035],
      [0.310, 0.11],
      [0.380, 0.48],
      [0.520, 0.92],
      [1.05, 0.98],
    ],
  },
  sinus: {
    color: [
      [0.0, 0.10, 0.35, 0.90],
      [0.05, 0.10, 0.45, 1.00],
      [0.09, 0.08, 0.38, 0.95],
      [0.25, 0.52, 0.58, 0.66],
      [0.38, 0.86, 0.82, 0.74],
      [0.65, 0.97, 0.96, 0.95],
      [1.00, 1.00, 1.00, 1.00],
    ],
    opacity: [
      [0.0, 0.0],
      [0.025, 0.0],
      [0.055, 0.045],
      [0.095, 0.0],
      [0.34, 0.0],
      [0.39, 0.82],
      [0.65, 0.96],
      [1.00, 1.0],
    ],
  },
};

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function sanitizePoints(points, isColor = false) {
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  const out = [];
  const eps = 1e-4;
  for (let i = 0; i < sorted.length; i += 1) {
    const pt = [...sorted[i]];
    if (out.length > 0 && pt[0] <= out[out.length - 1][0] + eps) {
      pt[0] = out[out.length - 1][0] + eps;
    }
    if (!isColor) {
      pt[1] = clamp(pt[1], 0, 1);
    } else {
      pt[1] = clamp(pt[1], 0, 1);
      pt[2] = clamp(pt[2], 0, 1);
      pt[3] = clamp(pt[3], 0, 1);
    }
    out.push(pt);
  }
  return out;
}

function buildFallbackStats(dataRange) {
  const isNorm = isNormalizedVtkRange(dataRange);
  if (isNorm) {
    return {
      scalar_min: -1000,
      scalar_max: 3000,
      p05: -1000,
      p10: -980,
      p25: -400,
      p50: 40,
      p75: 180,
      p85: 280,
      p90: 380,
      p95: 750,
      p98: 1300,
      p99: 1650,
      p995: 2000,
      is_true_hu: true,
      suggested_bone_threshold: 400,
      suggested_enamel_threshold: 1600,
      norm_low: -1000,
      norm_high: 3000,
      suggested_bone_threshold_norm: 0.35,
      suggested_enamel_threshold_norm: 0.65,
    };
  }
  const dMin = Number.isFinite(dataRange?.[0]) ? dataRange[0] : -1000;
  const dMax = Number.isFinite(dataRange?.[1]) ? dataRange[1] : 3000;
  const span = Math.max(dMax - dMin, 1);
  return {
    scalar_min: dMin,
    scalar_max: dMax,
    p05: dMin + span * 0.05,
    p10: dMin + span * 0.10,
    p25: dMin + span * 0.25,
    p50: dMin + span * 0.50,
    p75: dMin + span * 0.75,
    p85: dMin + span * 0.85,
    p90: dMin + span * 0.90,
    p95: dMin + span * 0.95,
    p98: dMin + span * 0.98,
    p99: dMin + span * 0.99,
    p995: dMin + span * 0.995,
    is_true_hu: dMin <= -500,
    suggested_bone_threshold: dMin + span * 0.38,
    suggested_enamel_threshold: dMin + span * 0.65,
    norm_low: dMin,
    norm_high: dMax,
    suggested_bone_threshold_norm: 0.38,
    suggested_enamel_threshold_norm: 0.65,
  };
}

function resolveAnchors(scalarStats, dataRange) {
  const dMin = Number.isFinite(dataRange?.[0]) ? dataRange[0] : 0;
  const dMax = Number.isFinite(dataRange?.[1]) ? dataRange[1] : 1;
  const rangeSpan = Math.max(dMax - dMin, 0.05);
  const stats = scalarStats || buildFallbackStats(dataRange);
  const isNorm = isNormalizedVtkRange(dataRange);

  const mapVal = (nativeVal) => nativeToVtkScalar(nativeVal, stats, dataRange);

  const defaultBone = isNorm && Number.isFinite(Number(stats.suggested_bone_threshold_norm))
    ? Number(stats.suggested_bone_threshold_norm)
    : mapVal(stats.suggested_bone_threshold);
  const rawEnamel = isNorm && Number.isFinite(Number(stats.suggested_enamel_threshold_norm))
    ? Number(stats.suggested_enamel_threshold_norm)
    : mapVal(stats.suggested_enamel_threshold);

  const minBoneEnamelGap = rangeSpan * 0.06;
  const defaultEnamel = Math.min(dMax, Math.max(rawEnamel, defaultBone + minBoneEnamelGap));

  const airVtk = stats.is_true_hu
    ? mapVal(-920)
    : mapVal(stats.p10 ?? stats.scalar_min);
  const softLowVtk = stats.is_true_hu
    ? mapVal(-160)
    : mapVal(stats.p25 ?? stats.p10 ?? stats.scalar_min);
  const softMidVtk = stats.is_true_hu
    ? mapVal(45)
    : mapVal(stats.p50 ?? stats.p25 ?? stats.scalar_min);
  const p75Vtk = mapVal(stats.p75 ?? stats.p50 ?? stats.scalar_min);
  const p995Vtk = Math.min(dMax, Math.max(mapVal(stats.p995 ?? stats.scalar_max), defaultEnamel + rangeSpan * 0.03));

  const sliderMin = clamp(
    Math.min(softMidVtk, defaultBone - rangeSpan * 0.16),
    dMin + rangeSpan * 0.02,
    Math.max(dMin + rangeSpan * 0.04, defaultBone - rangeSpan * 0.04)
  );
  const sliderMax = clamp(
    Math.max(p995Vtk, defaultEnamel + rangeSpan * 0.06),
    Math.min(dMax, defaultBone + rangeSpan * 0.08),
    dMax
  );

  return {
    dMin,
    dMax,
    rangeSpan,
    lo: Math.min(dMin, dMin - rangeSpan * 0.02),
    hi: Math.max(dMax, dMax + rangeSpan * 0.02),
    airVtk,
    softLowVtk,
    softMidVtk,
    p75Vtk,
    defaultBone: clamp(defaultBone, dMin + rangeSpan * 0.04, dMax - rangeSpan * 0.04),
    defaultEnamel,
    p995Vtk,
    sliderMin,
    sliderMax,
    isTrueHu: Boolean(stats.is_true_hu),
  };
}

function applySharpnessToMaterial(baseMaterial, sharpness) {
  const s = clamp(Number.isFinite(sharpness) ? sharpness : 0.65, 0, 1);
  // Minimal gradient opacity only trims homogeneous background noise without eroding flat enamel/bone.
  const gradMinFactor = 0.0015 + s * 0.0045;
  const gradMaxFactor = Math.max(gradMinFactor + 0.010, 0.042 - s * 0.016);
  const baseGradMinOpacity = baseMaterial.gradientMinOpacity ?? 0.78;
  const gradMinOpacity = clamp(baseGradMinOpacity + (0.65 - s) * 0.12, 0.12, 0.95);
  const gradMaxOpacity = baseMaterial.gradientMaxOpacity ?? 1.0;

  return {
    shade: baseMaterial.shade ?? true,
    computeNormalFromOpacity: false,
    useGradientOpacity: baseMaterial.useGradientOpacity ?? (s > 0.04),
    ambient: clamp((baseMaterial.ambient ?? 0.16) + (0.65 - s) * 0.05, 0.10, 0.34),
    diffuse: clamp((baseMaterial.diffuse ?? 0.66) + (s - 0.65) * 0.04, 0.50, 0.80),
    specular: clamp((baseMaterial.specular ?? 0.14) * (0.60 + s * 0.60), 0.03, 0.28),
    specularPower: clamp((baseMaterial.specularPower ?? 32.0) * (0.78 + s * 0.40), 12, 48),
    gradientMinFactor: gradMinFactor,
    gradientMaxFactor: gradMaxFactor,
    gradientMinOpacity: gradMinOpacity,
    gradientMaxOpacity: gradMaxOpacity,
    volumetricScatteringBlending: 0.0,
    globalIlluminationReach: 0.0,
    anisotropy: 0.0,
    localAmbientOcclusion: false,
  };
}

/**
 * Resolves calibrated RGB color points, steep-cliff scalar opacity points, and
 * VTK shading/gradient-opacity material properties for any preset on both
 * True-HU CT and shifted pseudo-HU CBCT datasets (e.g. J. Morita).
 */
export function resolvePresetTransferFunction(presetId, scalarStats = null, overrides = {}) {
  const normalizedId = normalizePresetId(presetId);
  const meta = getPresetMeta(normalizedId);
  const dataRange = Array.isArray(overrides.dataRange) && overrides.dataRange.length >= 2
    ? overrides.dataRange
    : [0, 1];
  const a = resolveAnchors(scalarStats, dataRange);

  const surfaceOpacity = clamp(
    Number.isFinite(Number(overrides.surfaceOpacity))
      ? Number(overrides.surfaceOpacity)
      : meta.defaultSurfaceOpacity,
    0.30,
    1.0
  );
  const shadingSharpness = clamp(
    Number.isFinite(Number(overrides.shadingSharpness))
      ? Number(overrides.shadingSharpness)
      : meta.defaultShadingSharpness,
    0.0,
    1.0
  );

  const boneVtk = Number.isFinite(Number(overrides.thresholdValue))
    ? clamp(Number(overrides.thresholdValue), a.sliderMin, a.sliderMax)
    : a.defaultBone;
  const boneEnamelDelta = Math.max(a.defaultEnamel - a.defaultBone, a.rangeSpan * 0.07);
  const enamelVtk = Math.min(a.dMax, boneVtk + boneEnamelDelta);
  const midBoneVtk = boneVtk + boneEnamelDelta * 0.38;
  const dentinVtk = boneVtk + boneEnamelDelta * 0.58;
  // Thin-bone ramp catches anterior sinus walls & buccal plates cleanly while keeping interproximal gaps open.
  const preBone = Math.max(a.lo + 1e-4, boneVtk - boneEnamelDelta * 0.08);
  const thinBoneEdgeVtk = Math.max(preBone + 1e-4, boneVtk - boneEnamelDelta * 0.02);
  const corticalSolidVtk = Math.min(a.dMax, boneVtk + boneEnamelDelta * 0.05);
  const denseCorticalVtk = Math.min(a.dMax, boneVtk + boneEnamelDelta * 0.14);
  const softCeiling = a.softMidVtk + Math.max(boneVtk - a.softMidVtk, 0) * 0.45;
  const preThinBone = Math.max(
    a.lo + 1e-4,
    Math.min(boneVtk - a.rangeSpan * 0.012, Math.max(softCeiling, boneVtk - boneEnamelDelta * 0.10))
  );
  const thinBoneVtk = preThinBone + (boneVtk - preThinBone) * 0.50;
  const cliffWidth = Math.max(boneEnamelDelta * 0.09, a.rangeSpan * 0.010);
  const preCliff = Math.max(a.lo + 1e-4, boneVtk - cliffWidth);
  const postCliff = Math.min(a.dMax, boneVtk + cliffWidth * 0.75);

  let colorPoints;
  let opacityPoints;
  let baseMaterial;

  switch (normalizedId) {
    case 'solid_cortical_bone': {
      colorPoints = [
        [a.lo, 0.0, 0.0, 0.0],
        [preBone, 0.58, 0.46, 0.35],
        [thinBoneEdgeVtk, 0.72, 0.60, 0.46], // warm sand (thin sinus wall & trabecular bone)
        [corticalSolidVtk, 0.84, 0.77, 0.67], // clean anatomical ivory (dense cortical bone)
        [dentinVtk, 0.90, 0.86, 0.80], // light ivory (dentin / crown transition)
        [enamelVtk, 0.94, 0.93, 0.90], // pearl white enamel (non-clipping under Key 0.68)
        [a.hi, 0.95, 0.94, 0.92],
      ];
      opacityPoints = [
        [a.lo, 0.0],
        [preBone, 0.0], // clean air & gingiva cutoff
        [thinBoneEdgeVtk, surfaceOpacity * 0.28], // preserves thin anterior maxillary sinus wall & buccal plate
        [corticalSolidVtk, Math.min(0.95, surfaceOpacity * 0.86)], // solid cortical onset
        [denseCorticalVtk, Math.min(0.98, surfaceOpacity * 0.95)], // thick cortex
        [enamelVtk, Math.min(0.98, surfaceOpacity + 0.02)], // solid enamel crowns
        [a.hi, 0.99],
      ];
      baseMaterial = {
        shade: true,
        computeNormalFromOpacity: false,
        ambient: 0.16,
        diffuse: 0.66,
        specular: 0.14,
        specularPower: 32.0,
        gradientMinOpacity: 0.78,
        gradientMaxOpacity: 1.0,
        volumetricScatteringBlending: 0.0,
        globalIlluminationReach: 0.0,
      };
      break;
    }

    case 'bone_enamel_contrast': {
      const enamelCliffStart = Math.max(midBoneVtk, enamelVtk - boneEnamelDelta * 0.22);
      colorPoints = [
        [a.lo, 0.0, 0.0, 0.0],
        [preBone, 0.52, 0.36, 0.21],
        [thinBoneEdgeVtk, 0.72, 0.54, 0.34], // warm ochre alveolar bone
        [enamelCliffStart, 0.82, 0.68, 0.49], // dense warm bone
        [enamelVtk, 0.93, 0.94, 0.95], // crisp non-clipping enamel
        [a.hi, 0.95, 0.96, 0.97],
      ];
      opacityPoints = [
        [a.lo, 0.0],
        [preBone, 0.0],
        [thinBoneEdgeVtk, surfaceOpacity * 0.28],
        [corticalSolidVtk, Math.min(0.95, surfaceOpacity * 0.86)],
        [enamelCliffStart, Math.min(0.98, surfaceOpacity * 0.95)],
        [enamelVtk, 0.98],
        [a.hi, 0.99],
      ];
      baseMaterial = {
        shade: true,
        computeNormalFromOpacity: false,
        ambient: 0.16,
        diffuse: 0.68,
        specular: 0.16,
        specularPower: 32.0,
        gradientMinOpacity: 0.76,
        gradientMaxOpacity: 1.0,
        volumetricScatteringBlending: 0.0,
        globalIlluminationReach: 0.0,
      };
      break;
    }

    case 'dental_surface_matte': {
      colorPoints = [
        [a.lo, 0.0, 0.0, 0.0],
        [preBone, 0.56, 0.52, 0.46],
        [thinBoneEdgeVtk, 0.74, 0.70, 0.64],
        [corticalSolidVtk, 0.84, 0.81, 0.75],
        [enamelVtk, 0.93, 0.92, 0.90],
        [a.hi, 0.95, 0.94, 0.93],
      ];
      opacityPoints = [
        [a.lo, 0.0],
        [preBone, 0.0],
        [thinBoneEdgeVtk, surfaceOpacity * 0.28],
        [corticalSolidVtk, Math.min(0.95, surfaceOpacity * 0.86)],
        [denseCorticalVtk, Math.min(0.98, surfaceOpacity * 0.95)],
        [enamelVtk, Math.min(0.98, surfaceOpacity + 0.02)],
        [a.hi, 0.99],
      ];
      baseMaterial = {
        shade: true,
        computeNormalFromOpacity: false,
        ambient: 0.20,
        diffuse: 0.70,
        specular: 0.06,
        specularPower: 14.0,
        gradientMinOpacity: 0.78,
        gradientMaxOpacity: 1.0,
        volumetricScatteringBlending: 0.0,
        globalIlluminationReach: 0.0,
      };
      break;
    }

    case 'translucent_bone_roots': {
      const rootStart = boneVtk + boneEnamelDelta * 0.45;
      const rootSolid = boneVtk + boneEnamelDelta * 0.78;
      colorPoints = [
        [a.lo, 0.0, 0.0, 0.0],
        [preCliff, 0.50, 0.42, 0.34],
        [boneVtk, 0.74, 0.64, 0.52], // translucent alveolar bone
        [rootStart, 0.86, 0.83, 0.76], // dentin / roots
        [rootSolid, 0.93, 0.94, 0.95], // dense roots & crowns
        [enamelVtk, 0.96, 0.96, 0.97],
        [a.hi, 0.97, 0.97, 0.98],
      ];
      opacityPoints = [
        [a.lo, 0.0],
        [preCliff, 0.0],
        [boneVtk, 0.16 * surfaceOpacity],
        [rootStart, 0.28 * surfaceOpacity],
        [rootSolid, Math.min(0.98, 0.94 * surfaceOpacity)],
        [enamelVtk, Math.min(0.99, surfaceOpacity + 0.03)],
        [a.hi, 0.99],
      ];
      baseMaterial = {
        shade: true,
        computeNormalFromOpacity: false,
        ambient: 0.18,
        diffuse: 0.72,
        specular: 0.22,
        specularPower: 24.0,
        gradientMinOpacity: 0.55,
        gradientMaxOpacity: 1.0,
      };
      break;
    }

    case 'implant': {
      const metalVtk = Math.min(a.dMax, enamelVtk + boneEnamelDelta * 0.55);
      colorPoints = [
        [a.lo, 0.0, 0.0, 0.0],
        [preThinBone, 0.50, 0.39, 0.28],
        [thinBoneVtk, 0.64, 0.52, 0.39],
        [boneVtk, 0.80, 0.69, 0.54],
        [midBoneVtk, 0.89, 0.83, 0.74],
        [enamelVtk, 0.94, 0.95, 0.96],
        [metalVtk, 0.58, 0.84, 0.96], // metallic fixtures/crowns highlight
        [a.hi, 0.68, 0.90, 0.98],
      ];
      opacityPoints = [
        [a.lo, 0.0],
        [preThinBone, 0.0],
        [thinBoneVtk, surfaceOpacity * 0.22],
        [boneVtk, surfaceOpacity * 0.72],
        [postCliff, Math.min(0.98, surfaceOpacity * 0.95)],
        [enamelVtk, Math.min(0.99, surfaceOpacity + 0.03)],
        [a.hi, 0.99],
      ];
      baseMaterial = {
        shade: true,
        computeNormalFromOpacity: false,
        ambient: 0.18,
        diffuse: 0.72,
        specular: 0.22,
        specularPower: 26.0,
        gradientMinOpacity: 0.76,
        gradientMaxOpacity: 1.0,
      };
      break;
    }

    case 'nerve_canal': {
      const trabecular = Math.max(a.softMidVtk, boneVtk - boneEnamelDelta * 0.25);
      colorPoints = [
        [a.lo, 0.0, 0.0, 0.0],
        [trabecular, 0.20, 0.52, 0.58],
        [boneVtk, 0.74, 0.66, 0.56],
        [midBoneVtk, 0.86, 0.82, 0.74],
        [enamelVtk, 0.94, 0.94, 0.94],
        [a.hi, 0.96, 0.96, 0.96],
      ];
      opacityPoints = [
        [a.lo, 0.0],
        [trabecular, 0.0],
        [boneVtk, 0.22 * surfaceOpacity],
        [midBoneVtk, 0.48 * surfaceOpacity],
        [enamelVtk, Math.min(0.98, 0.92 * surfaceOpacity)],
        [a.hi, Math.min(0.99, surfaceOpacity)],
      ];
      baseMaterial = {
        shade: true,
        computeNormalFromOpacity: false,
        ambient: 0.22,
        diffuse: 0.70,
        specular: 0.18,
        specularPower: 20.0,
        gradientMinOpacity: 0.45,
        gradientMaxOpacity: 0.95,
      };
      break;
    }

    case 'sinus': {
      const airLow = Math.max(a.dMin + a.rangeSpan * 0.005, a.airVtk);
      const airPeak = Math.min(a.softLowVtk, airLow + a.rangeSpan * 0.05);
      const airEnd = Math.min(a.softMidVtk, airPeak + a.rangeSpan * 0.05);
      colorPoints = [
        [a.lo, 0.06, 0.28, 0.82],
        [airLow, 0.10, 0.42, 0.96],
        [airPeak, 0.08, 0.56, 1.0],
        [airEnd, 0.26, 0.45, 0.66],
        [preThinBone, 0.54, 0.46, 0.38],
        [boneVtk, 0.80, 0.74, 0.64],
        [enamelVtk, 0.94, 0.94, 0.95],
        [a.hi, 0.96, 0.96, 0.97],
      ];
      opacityPoints = [
        [a.lo, 0.0],
        [airLow, 0.0],
        [airPeak, 0.05],
        [airEnd, 0.0],
        [preThinBone, 0.0],
        [thinBoneVtk, 0.25 * surfaceOpacity],
        [boneVtk, 0.62 * surfaceOpacity],
        [postCliff, 0.86 * surfaceOpacity],
        [enamelVtk, Math.min(0.99, surfaceOpacity)],
        [a.hi, Math.min(0.99, surfaceOpacity)],
      ];
      baseMaterial = {
        shade: true,
        computeNormalFromOpacity: false,
        ambient: 0.24,
        diffuse: 0.68,
        specular: 0.16,
        specularPower: 18.0,
        gradientMinOpacity: 0.55,
        gradientMaxOpacity: 0.92,
      };
      break;
    }

    case 'soft_tissue': {
      const softStart = Math.max(a.dMin + a.rangeSpan * 0.02, a.softLowVtk);
      const softPeak = Math.min(preCliff, Math.max(softStart + a.rangeSpan * 0.04, a.softMidVtk));
      colorPoints = [
        [a.lo, 0.0, 0.0, 0.0],
        [softStart, 0.68, 0.44, 0.38],
        [softPeak, 0.82, 0.58, 0.50],
        [preCliff, 0.80, 0.62, 0.52],
        [boneVtk, 0.88, 0.82, 0.72],
        [enamelVtk, 0.95, 0.94, 0.92],
        [a.hi, 0.96, 0.95, 0.94],
      ];
      opacityPoints = [
        [a.lo, 0.0],
        [softStart, 0.0],
        [softPeak, 0.12 * surfaceOpacity],
        [preCliff, 0.16 * surfaceOpacity],
        [boneVtk, 0.52 * surfaceOpacity],
        [enamelVtk, Math.min(0.98, 0.94 * surfaceOpacity)],
        [a.hi, Math.min(0.99, surfaceOpacity)],
      ];
      baseMaterial = {
        shade: true,
        computeNormalFromOpacity: false,
        ambient: 0.24,
        diffuse: 0.68,
        specular: 0.14,
        specularPower: 16.0,
        gradientMinOpacity: 0.40,
        gradientMaxOpacity: 0.88,
      };
      break;
    }

    case 'bone_density': {
      // Calibrate Misch D4 -> D3 -> D2 -> D1 across [boneVtk .. enamelVtk] so both HU and CBCT volumes map cleanly.
      const d4 = boneVtk;
      const d3 = boneVtk + boneEnamelDelta * 0.32;
      const d2 = boneVtk + boneEnamelDelta * 0.66;
      const d1 = enamelVtk;
      colorPoints = [
        [a.lo, 0.0, 0.0, 0.0],
        [preThinBone, 0.0, 0.0, 0.0],
        [thinBoneVtk, 0.82, 0.20, 0.14],
        [d4, 0.90, 0.24, 0.16], // D4 poor density (red)
        [d3, 0.94, 0.74, 0.14], // D3 adequate (amber/yellow)
        [d2, 0.16, 0.78, 0.38], // D2 good bone (emerald)
        [d1, 0.18, 0.46, 0.92], // D1 dense cortical (blue)
        [a.hi, 0.14, 0.36, 0.86],
      ];
      opacityPoints = [
        [a.lo, 0.0],
        [preThinBone, 0.0],
        [thinBoneVtk, 0.24 * surfaceOpacity],
        [d4, 0.62 * surfaceOpacity],
        [d3, 0.82 * surfaceOpacity],
        [d2, 0.94 * surfaceOpacity],
        [d1, Math.min(0.99, surfaceOpacity + 0.03)],
        [a.hi, 0.99],
      ];
      baseMaterial = {
        shade: true,
        computeNormalFromOpacity: false,
        ambient: 0.18,
        diffuse: 0.72,
        specular: 0.20,
        specularPower: 22.0,
        gradientMinOpacity: 0.72,
        gradientMaxOpacity: 0.98,
      };
      break;
    }

    case 'mip': {
      const defaultCenter = boneVtk + boneEnamelDelta * 0.25;
      const defaultWidth = Math.max(boneEnamelDelta * 1.6, a.rangeSpan * 0.35);
      const center = Number.isFinite(Number(overrides.wCenter)) ? Number(overrides.wCenter) : defaultCenter;
      const width = Math.max(Number.isFinite(Number(overrides.wWidth)) ? Number(overrides.wWidth) : defaultWidth, a.rangeSpan * 0.02);
      const low = center - width * 0.5;
      const gamma = 0.72;
      const isInverted = Boolean(overrides.isInverted);
      const fracStops = [0.0, 0.12, 0.22, 0.32, 0.42, 0.54, 0.68, 0.84, 1.0];
      colorPoints = fracStops.map((f) => {
        const val = a.dMin + f * a.rangeSpan;
        let level = clamp((val - low) / width, 0, 1);
        level = Math.pow(level, gamma);
        if (val < preCliff) level = 0;
        if (isInverted) level = 1 - level;
        return [val, level, level, level];
      });
      opacityPoints = [
        [a.lo, 0.0],
        [Math.max(a.dMin, preCliff - a.rangeSpan * 0.06), 0.0],
        [boneVtk, 0.55],
        [enamelVtk, 1.0],
        [a.hi, 1.0],
      ];
      baseMaterial = {
        shade: false,
        computeNormalFromOpacity: false,
        useGradientOpacity: false,
        ambient: 1.0,
        diffuse: 0.0,
        specular: 0.0,
        specularPower: 1.0,
        volumetricScatteringBlending: 0.0,
        globalIlluminationReach: 0.0,
        anisotropy: 0.0,
        localAmbientOcclusion: false,
      };
      break;
    }

    case 'xray': {
      // Auto-calibrated clinical DRR (Digitally Reconstructed Radiograph):
      // Anchors directly to the patient's CBCT soft-tissue -> bone -> enamel histogram
      // so clicking X-Ray immediately produces crisp diagnostic contrast with zero manual W/L tweaking.
      const xrayFloor = a.softMidVtk + (boneVtk - a.softMidVtk) * 0.20;
      const xrayCeil = Math.min(a.hi, enamelVtk + Math.max(boneEnamelDelta * 0.12, a.rangeSpan * 0.03));
      const autoCenter = (xrayFloor + xrayCeil) * 0.5;
      const autoWidth = Math.max(xrayCeil - xrayFloor, a.rangeSpan * 0.22);

      // Brightness (wCenter, default 0.50) & Contrast (wWidth, default 0.50) act as intuitive
      // fine-tune offsets around the auto-calibrated anatomical window.
      const brightnessNorm = Number.isFinite(Number(overrides.wCenter)) ? clamp(Number(overrides.wCenter), 0, 1) : 0.50;
      const contrastNorm = Number.isFinite(Number(overrides.wWidth)) ? clamp(Number(overrides.wWidth), 0.05, 1) : 0.50;
      const effectiveWidth = Math.max(autoWidth * Math.pow(2, (0.50 - contrastNorm) * 1.6), a.rangeSpan * 0.06);
      const effectiveCenter = autoCenter - (brightnessNorm - 0.50) * autoWidth * 0.85;
      const low = effectiveCenter - effectiveWidth * 0.5;
      const gamma = 0.72;
      const isInverted = Boolean(overrides.isInverted);

      const anatomicalStops = [
        a.lo,
        a.airVtk,
        a.softMidVtk,
        xrayFloor,
        thinBoneVtk,
        boneVtk,
        boneVtk + boneEnamelDelta * 0.45,
        enamelVtk,
        xrayCeil,
        a.hi,
      ];
      const uniqueStops = [];
      for (const s of anatomicalStops) {
        if (uniqueStops.length === 0 || s > uniqueStops[uniqueStops.length - 1] + 1e-6) {
          uniqueStops.push(s);
        }
      }
      colorPoints = uniqueStops.map((val) => {
        let level = val <= a.softMidVtk ? 0 : clamp((val - low) / effectiveWidth, 0, 1);
        level = Math.pow(level, gamma);
        if (isInverted) level = 1 - level;
        return [val, level, level, level];
      });

      const opacityGain = 0.85 + brightnessNorm * 0.35;
      opacityPoints = [
        [a.lo, 0.0],
        [a.airVtk, 0.0],
        [a.softMidVtk, 0.0018],
        [thinBoneVtk, Math.min(0.20, 0.018 * opacityGain)],
        [boneVtk, Math.min(0.24, 0.048 * opacityGain)],
        [enamelVtk, Math.min(0.32, 0.112 * opacityGain)],
        [a.hi, Math.min(0.38, 0.155 * opacityGain)],
      ];
      baseMaterial = {
        shade: false,
        computeNormalFromOpacity: false,
        useGradientOpacity: false,
        ambient: 1.0,
        diffuse: 0.0,
        specular: 0.0,
        specularPower: 1.0,
        volumetricScatteringBlending: 0.0,
        globalIlluminationReach: 0.0,
        anisotropy: 0.0,
        localAmbientOcclusion: false,
      };
      break;
    }

    default:
      return resolvePresetTransferFunction(DEFAULT_VOLUME_PRESET_ID, scalarStats, overrides);
  }

  const material = (normalizedId === 'mip' || normalizedId === 'xray')
    ? baseMaterial
    : applySharpnessToMaterial(baseMaterial, shadingSharpness);

  return {
    presetId: normalizedId,
    label: meta.label,
    blendMode: meta.blendMode,
    background: meta.background,
    unitDistanceMultiplier: meta.unitDistanceMultiplier,
    colorPoints: sanitizePoints(colorPoints, true),
    opacityPoints: sanitizePoints(opacityPoints, false),
    material,
    resolvedBoneVtk: boneVtk,
    resolvedEnamelVtk: enamelVtk,
    defaultThresholdVtk: a.defaultBone,
    defaultSurfaceOpacity: meta.defaultSurfaceOpacity,
    defaultShadingSharpness: meta.defaultShadingSharpness,
    thresholdBoundsVtk: [a.sliderMin, a.sliderMax],
    isTrueHu: a.isTrueHu,
  };
}
