import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import vtkRenderer from '@kitware/vtk.js/Rendering/Core/Renderer.js';
import vtkCellPicker from '@kitware/vtk.js/Rendering/Core/CellPicker.js';
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor.js';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper.js';
import vtkCubeSource from '@kitware/vtk.js/Filters/Sources/CubeSource.js';

import {
  CLINICAL_VOLUME_PRESETS,
  DEFAULT_VOLUME_PRESET_ID,
  resolvePresetTransferFunction,
} from '../config/volumePresets.js';
import { computeAdaptiveSampleDistances } from './volumeScalarStats.mjs';
import {
  DEFAULT_VOLUME_TIER,
  VOLUME_TIERS,
  VOLUME_TIER_KEYS,
  applySafeCameraClippingRange,
  computeSafeCameraClippingRange,
  getPresetBadgeInfo,
  normalizeVolumeTier,
  resolveExclusiveToolState,
  resolveSafeClippingSpecs,
  sanitizeCropBounds,
  sanitizeTransferFunctionPoints,
} from './volumeStateIntegrity.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const viewerSourcePath = path.resolve(__dirname, '../components/VolumeViewer3D.jsx');

const RSGM_P0193_STATS = {
  is_true_hu: false,
  scalar_min: 0,
  scalar_max: 2475,
  p50: 155,
  p85: 551,
  p95: 896,
  p99: 1559,
  suggested_bone_threshold: 551,
  suggested_enamel_threshold: 1559,
  suggested_bone_threshold_norm: 0.39,
  suggested_enamel_threshold_norm: 0.64,
};

test('all 11 presets round-trip cleanly (Solid Bone -> Roots -> MIP -> X-Ray -> Solid Bone)', () => {
  const sequence = [
    'solid_cortical_bone',
    'translucent_bone_roots',
    'mip',
    'xray',
    'solid_cortical_bone',
    ...CLINICAL_VOLUME_PRESETS.map((p) => p.id),
  ];

  for (const presetId of sequence) {
    const resolved = resolvePresetTransferFunction(presetId, RSGM_P0193_STATS, {
      dataRange: [0, 1],
    });
    const safeColors = sanitizeTransferFunctionPoints(resolved.colorPoints, 4);
    const safeOpacities = sanitizeTransferFunctionPoints(resolved.opacityPoints, 2);

    assert.equal(safeColors.length, resolved.colorPoints.length, `${presetId} color points must be finite`);
    assert.equal(safeOpacities.length, resolved.opacityPoints.length, `${presetId} opacity points must be finite`);
    assert.ok(safeColors.length >= 2, `${presetId} must have color stops`);
    assert.ok(safeOpacities.length >= 2, `${presetId} must have opacity stops`);

    const maxOpacity = Math.max(...safeOpacities.map(([, a]) => a));
    const minExpectedOpacity = presetId === 'xray' ? 0.01 : 0.1;
    assert.ok(maxOpacity > minExpectedOpacity, `${presetId} max opacity (${maxOpacity}) must be visible`);

    if (presetId === 'solid_cortical_bone') {
      assert.equal(resolved.material.shade, true);
      assert.ok(maxOpacity >= 0.9, 'solid_cortical_bone must keep solid opacity after MIP/X-Ray round-trip');
    }
  }
});

test('viewport preset badge maps all 11 presets accurately and never defaults to X-Ray Panoramic', () => {
  const seenLabels = new Set();
  for (const preset of CLINICAL_VOLUME_PRESETS) {
    const badge = getPresetBadgeInfo(preset.id, false);
    assert.equal(badge.id, preset.id);
    assert.ok(badge.label.length > 0);
    assert.ok(badge.toneClass.length > 0);
    seenLabels.add(badge.label);

    if (preset.id !== 'xray') {
      assert.notEqual(badge.label, 'X-Ray — Panoramic', `${preset.id} must not render X-Ray Panoramic badge`);
    }
  }
  assert.equal(seenLabels.size, CLINICAL_VOLUME_PRESETS.length, 'each preset badge should have a distinct label');

  assert.equal(getPresetBadgeInfo('translucent_bone_roots', false).label, 'Bone + Roots');
  assert.equal(getPresetBadgeInfo('xray', true).label, 'X-Ray — Panoramic (Inv)');
  assert.equal(getPresetBadgeInfo('solid_cortical_bone', true).label, 'Solid Bone');
});

test('quality tiers align with backend VTI tiers and normalize legacy keys', () => {
  assert.equal(DEFAULT_VOLUME_TIER, 'standard');
  assert.deepEqual(VOLUME_TIER_KEYS, ['fast', 'standard', 'high', 'native']);
  assert.equal(normalizeVolumeTier('eco'), 'fast');
  assert.equal(normalizeVolumeTier('ultra'), 'native');
  assert.equal(normalizeVolumeTier('high'), 'high');
  assert.equal(normalizeVolumeTier('unknown'), 'standard');

  const fakeImageData = { getSpacing: () => [0.39, 0.39, 0.39] };
  for (const tier of VOLUME_TIER_KEYS) {
    assert.ok(VOLUME_TIERS[tier]?.label);
    const adaptive = computeAdaptiveSampleDistances(fakeImageData, tier, DEFAULT_VOLUME_PRESET_ID, 2);
    assert.ok(Number.isFinite(adaptive.stillSampleDistance) && adaptive.stillSampleDistance > 0);
    assert.ok(Number.isFinite(adaptive.interactiveSampleDistance) && adaptive.interactiveSampleDistance > 0);
  }
});

test('camera clipping range guard always encloses full volume bounds even with tiny overlay actors', () => {
  const volumeBounds = [0, 100.25, 0, 100.25, 0, 100.25];
  const cameraStates = [
    { position: [50, -180, 50], focalPoint: [50, 50, 50] }, // Anterior
    { position: [50, 280, 50], focalPoint: [50, 50, 50] },  // Posterior
    { position: [-180, 50, 50], focalPoint: [50, 50, 50] }, // Right
    { position: [280, 50, 50], focalPoint: [50, 50, 50] },  // Left
    { position: [50, 50, 280], focalPoint: [50, 50, 50] },  // Superior
    { position: [50, 50, -180], focalPoint: [50, 50, 50] }, // Inferior
    { position: [50, 10, 50], focalPoint: [50, 50, 50] },   // Zoomed inside volume
  ];

  for (const cam of cameraStates) {
    const [near, far] = computeSafeCameraClippingRange(cam, volumeBounds);
    assert.ok(Number.isFinite(near) && Number.isFinite(far));
    assert.ok(near > 0 && far > near + 100, `clipping range [${near}, ${far}] must enclose 100mm volume`);
  }

  // Verify against a real vtkRenderer containing a tiny 0.5mm overlay actor
  const renderer = vtkRenderer.newInstance();
  const tinyCube = vtkCubeSource.newInstance({ xLength: 0.5, yLength: 0.5, zLength: 0.5, center: [50, 50, 50] });
  const tinyMapper = vtkMapper.newInstance();
  tinyMapper.setInputConnection(tinyCube.getOutputPort());
  const tinyActor = vtkActor.newInstance();
  tinyActor.setMapper(tinyMapper);
  renderer.addActor(tinyActor);

  const cam = renderer.getActiveCamera();
  cam.setPosition(50, -200, 50);
  cam.setFocalPoint(50, 50, 50);
  cam.setViewUp(0, 0, 1);
  // Simulate collapsed near/far caused by resetting clipping range on tiny actor only
  cam.setClippingRange(249, 251);

  const [safeNear, safeFar] = applySafeCameraClippingRange(renderer, { getBounds: () => volumeBounds });
  assert.ok(safeNear < 200, `safeNear (${safeNear}) must be in front of front face (200mm away)`);
  assert.ok(safeFar > 300.25, `safeFar (${safeFar}) must be behind back face (300.25mm away)`);
});

test('clipping plane safety sanitizes inverted crop bounds and blocks stale slab planes on bone presets', () => {
  const sanitized = sanitizeCropBounds({
    axial: [95, 10],
    coronal: [NaN, 50],
    sagittal: [-20, 140],
  });
  assert.ok(sanitized.axial[1] - sanitized.axial[0] >= 5);
  assert.ok(sanitized.coronal[1] - sanitized.coronal[0] >= 5);
  assert.deepEqual(sanitized.sagittal, [0, 100]);

  const fakeSlabPlanes = [{ id: 1 }, { id: 2 }];
  const boneSpecs = resolveSafeClippingSpecs({
    volumeBounds: [0, 100, 0, 100, 0, 100],
    cropBounds: { axial: [0, 100], coronal: [0, 100], sagittal: [0, 100] },
    clipPlaneSpec: { origin: [0, 0, 0], normal: [0, 0, 0] }, // invalid zero normal
    slabEnabled: true,
    presetId: 'solid_cortical_bone',
    slabPlanes: fakeSlabPlanes,
  });
  assert.equal(boneSpecs.allowSlab, false, 'stale slab must NEVER activate on solid_cortical_bone');
  assert.equal(boneSpecs.validClipPlane, null, 'zero-normal clip plane must be rejected');
  assert.equal(boneSpecs.cropSpecs.length, 0);

  const xraySpecs = resolveSafeClippingSpecs({
    volumeBounds: [0, 100, 0, 100, 0, 100],
    cropBounds: { axial: [10, 90], coronal: [0, 100], sagittal: [0, 100] },
    clipPlaneSpec: { origin: [50, 50, 50], normal: [0, 1, 0] },
    slabEnabled: true,
    presetId: 'xray',
    slabPlanes: fakeSlabPlanes,
  });
  assert.equal(xraySpecs.allowSlab, true);
  assert.ok(xraySpecs.validClipPlane);
  assert.equal(xraySpecs.cropSpecs.length, 2);
});

test('exclusive tool state enforces mutual exclusion and deterministic draft teardown', () => {
  let state = resolveExclusiveToolState({}, 'measure3d');
  assert.equal(state.measureMode3D, true);
  assert.equal(state.clearMeasureDraft, false);

  // Measure 3D OFF clears drafts and returns all tools false
  state = resolveExclusiveToolState(state, 'measure3d');
  assert.equal(state.measureMode3D, false);
  assert.equal(state.clearMeasureDraft, true);

  // Switching Clip -> Ruler+ -> Annotate -> Implant Place -> Sync -> Escape
  state = resolveExclusiveToolState(state, 'clip');
  assert.equal(state.clippingMode, true);

  state = resolveExclusiveToolState(state, 'polyline');
  assert.equal(state.clippingMode, false);
  assert.equal(state.polylineMeasureMode, true);

  state = resolveExclusiveToolState(state, 'annotate');
  assert.equal(state.polylineMeasureMode, false);
  assert.equal(state.clearPolylineDraft, true);
  assert.equal(state.annotateMode, true);

  state = resolveExclusiveToolState(state, 'implantPlace');
  assert.equal(state.annotateMode, false);
  assert.equal(state.clearAnnotateDraft, true);
  assert.equal(state.implantPlaceMode, true);

  state = resolveExclusiveToolState(state, 'none');
  assert.equal(state.clippingMode, false);
  assert.equal(state.measureMode3D, false);
  assert.equal(state.polylineMeasureMode, false);
  assert.equal(state.annotateMode, false);
  assert.equal(state.implantPlaceMode, false);
  assert.equal(state.mprSyncEnabled, false);
});

test('off-screen surfacePickActor keeps renderer actor count at 0 (no ForwardPass zBufferPass Z-cull) while remaining pickable', () => {
  const renderer = vtkRenderer.newInstance();
  const cube = vtkCubeSource.newInstance({ xLength: 20, yLength: 20, zLength: 20 });
  const mapper = vtkMapper.newInstance();
  mapper.setInputConnection(cube.getOutputPort());
  const pickActor = vtkActor.newInstance();
  pickActor.setMapper(mapper);
  pickActor.setPickable(true);
  pickActor.setVisibility(true);
  pickActor.getProperty().setOpacity(1.0);

  // Intentionally NOT added to renderer!
  assert.equal(renderer.getActors().length, 0, 'renderer must have 0 actors so ForwardPass skips zBufferPass');

  const picker = vtkCellPicker.newInstance();
  picker.setPickFromList(true);
  picker.initializePickList();
  picker.addPickList(pickActor);
  assert.equal(picker.getPickList().length, 1);
  assert.equal(pickActor.getNestedPickable(), true);
  assert.equal(pickActor.getNestedVisibility(), true);
  assert.notEqual(pickActor.getProperty().getOpacity(), 0.0);
});

test('VolumeViewer3D regression guards: no renderer.addActor(surfacePickActor), no interactionQualitySubs kill in disableClipWidget, no sticky Annotation mode title', () => {
  const source = fs.readFileSync(viewerSourcePath, 'utf8');

  const ensureStart = source.indexOf('const ensureSurfacePickActor = useCallback');
  const ensureEnd = source.indexOf('const clearMeasurements3D = useCallback', ensureStart);
  assert.ok(ensureStart > 0 && ensureEnd > ensureStart);
  const ensureBody = source.slice(ensureStart, ensureEnd);
  assert.ok(!ensureBody.includes('renderer.addActor('), 'ensureSurfacePickActor must NEVER add pick shell to renderer');

  const disableStart = source.indexOf('const disableClipWidget = useCallback');
  const disableEnd = source.indexOf('const enableClipWidget = useCallback', disableStart);
  assert.ok(disableStart > 0 && disableEnd > disableStart);
  const disableBody = source.slice(disableStart, disableEnd);
  assert.ok(!disableBody.includes('interactionQualitySubs'), 'disableClipWidget must NOT unsubscribe drag/wheel interactionQualitySubs');

  assert.ok(!source.includes('title="Annotation mode"'), 'sticky native title="Annotation mode" must be replaced with aria-label');
  assert.ok(source.includes('aria-label="Annotation mode"'));
});
