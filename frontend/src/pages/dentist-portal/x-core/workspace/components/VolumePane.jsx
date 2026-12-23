import React, { useEffect, useMemo, useRef, useState } from 'react';
import '@kitware/vtk.js/Rendering/Profiles/Volume';
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume';
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkPolyDataNormals from '@kitware/vtk.js/Filters/Core/PolyDataNormals';
import vtkLight from '@kitware/vtk.js/Rendering/Core/Light';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import { resolvePresetTransferFunction } from '../../config/volumePresets';
import { computeSolidOpacityUnitDistance } from '../../utils/volumeScalarStats.mjs';
import { buildImplantVtkPolyData } from '../../utils/implantGeometry.mjs';
import { buildNerveCanalVtkPolyData } from '../../utils/nerveCanalGeometry.mjs';
import { activeArch, assessImplant } from '../state/plan.mjs';
import { SEGMENT_COLOURS } from '../state/workspaceState.mjs';
import { segmentSurface } from '../volume/segmentSurface.js';
import { GENERIC_SHAPE } from '../volume/implantShape.mjs';
import { facing, partSurfaces } from '../volume/superstructure.mjs';
import { STORED_MAX, worldToIndex } from '../volume/sourceVolume.mjs';
import { t } from '../strings.id.mjs';
import { DropButton, Tip } from './Menu';
import Glyph from './Glyph';
import { PaneHead, PaneTools } from './Panes';

const MAX_RENDER_VOXELS = 32e6;
const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

// Camera position relative to the patient (LPS) and which way is up on screen.
const VIEWS = {
  front: { label: 'Depan', from: [0, -1, 0], up: [0, 0, 1] },
  back: { label: 'Belakang', from: [0, 1, 0], up: [0, 0, 1] },
  right: { label: 'Kanan', unsure: 'Sisi 1', from: [-1, 0, 0], up: [0, 0, 1] },
  left: { label: 'Kiri', unsure: 'Sisi 2', from: [1, 0, 0], up: [0, 0, 1] },
  top: { label: 'Atas', from: [0, 0, 1], up: [0, -1, 0] },
  bottom: { label: 'Bawah', from: [0, 0, -1], up: [0, -1, 0] },
};

/** Copy for the graphics card, thinned only when the scan would not fit. Never measured on. */
function buildRenderImage(volume) {
  const { dimensions, spacing, origin, data } = volume;
  let stride = 1;
  while (dimensions.reduce((total, size) => total * Math.ceil(size / stride), 1) > MAX_RENDER_VOXELS) stride += 1;
  const [nx, ny, nz] = dimensions.map((size) => Math.ceil(size / stride));
  const values = new Float32Array(nx * ny * nz);
  for (let k = 0, p = 0; k < nz; k += 1) {
    for (let j = 0; j < ny; j += 1) {
      let offset = (k * stride * dimensions[0] * dimensions[1]) + (j * stride * dimensions[0]);
      for (let i = 0; i < nx; i += 1, p += 1, offset += stride) values[p] = data[offset] / STORED_MAX;
    }
  }
  const image = vtkImageData.newInstance();
  image.setDimensions(nx, ny, nz);
  image.setSpacing(...spacing.map((s) => s * stride));
  image.setOrigin(...origin);
  image.setDirection((volume.direction || IDENTITY).flat());
  image.getPointData().setScalars(vtkDataArray.newInstance({ name: 'grey', values, numberOfComponents: 1 }));
  return image;
}

function applyPreset(actor, image, volume) {
  const tf = resolvePresetTransferFunction('solid_cortical_bone', volume.scalarStats, { dataRange: [0, 1] });
  const colour = vtkColorTransferFunction.newInstance();
  const opacity = vtkPiecewiseFunction.newInstance();
  tf.colorPoints.forEach((point) => colour.addRGBPoint(...point));
  tf.opacityPoints.forEach((point) => opacity.addPoint(...point));
  // A haze that keeps the outline of teeth and cortex while showing what lies inside.
  const haze = vtkPiecewiseFunction.newInstance();
  tf.opacityPoints.forEach(([value, alpha, ...rest]) => haze.addPoint(value, alpha * 0.045, ...rest));
  const property = actor.getProperty();
  property.setRGBTransferFunction(0, colour);
  property.setScalarOpacity(0, opacity);
  property.setScalarOpacityUnitDistance(0, computeSolidOpacityUnitDistance(image, 1));
  property.setInterpolationTypeToLinear();
  property.setShade(true);
  property.setAmbient(tf.material?.ambient ?? 0.28);
  property.setDiffuse(tf.material?.diffuse ?? 0.72);
  property.setSpecular(tf.material?.specular ?? 0.2);
  property.setSpecularPower(tf.material?.specularPower ?? 24);
  return { opacity, haze };
}

const cross = (a, b) => [(a[1] * b[2]) - (a[2] * b[1]), (a[2] * b[0]) - (a[0] * b[2]), (a[0] * b[1]) - (a[1] * b[0])];
const LIGHTS = [{ right: -0.45, up: 0.5, back: 1, intensity: 1.06 }, { right: 0.9, up: -0.25, back: 0.7, intensity: 0.25 }];

/**
 * A key light over the viewer's shoulder and a weak fill that turn with the camera.
 * vtk.js reads volume lights in world space, so they are placed again on every move.
 */
function followCameraWithLights(renderer) {
  renderer.removeAllLights();
  const lights = LIGHTS.map(({ intensity }) => {
    const light = vtkLight.newInstance();
    light.setLightTypeToSceneLight();
    light.setPositional(true);
    light.setConeAngle(180);
    light.setAttenuationValues(1, 0, 0);
    light.setIntensity(intensity);
    renderer.addLight(light);
    return light;
  });
  const camera = renderer.getActiveCamera();
  const place = () => {
    const forward = camera.getDirectionOfProjection();
    const right = cross(forward, camera.getViewUp());
    const up = cross(right, forward);
    const focal = camera.getFocalPoint();
    const reach = camera.getDistance() * 2;
    lights.forEach((light, index) => {
      const offset = LIGHTS[index];
      light.setPosition(...focal.map((value, axis) => (
        value + (reach * ((right[axis] * offset.right) + (up[axis] * offset.up) - (forward[axis] * offset.back)))
      )));
      light.setFocalPoint(...focal);
    });
  };
  place();
  return camera.onModified(place);
}

const WAX = [0.97, 0.83, 0.22];
const WARN = [1, 0.57, 0.4];
const METAL = [0.86, 0.88, 0.9];

const PART_LOOK = { crown: { colour: [0.96, 0.94, 0.88], opacity: 0.5 }, sleeve: { colour: [0.64, 0.7, 0.78], opacity: 0.8 } };
/** What stands on the implants. A crown is see-through, so the implant under it stays visible. */
function partActors(implants, volume, arch, toScene) {
  return implants.filter(({ parts }) => parts).flatMap((implant) => partSurfaces(implant, facing(volume, arch, implant)).map(({ id, points, triangles }) => {
    const shape = vtkPolyData.newInstance();
    shape.getPoints().setData(Float32Array.from(points.flatMap(toScene)), 3);
    shape.getPolys().setData(Uint32Array.from(triangles.flatMap((corners) => [3, ...corners])));
    const smooth = vtkPolyDataNormals.newInstance();
    smooth.setInputData(shape);
    const mapper = vtkMapper.newInstance();
    mapper.setInputData(smooth.getOutputData());
    mapper.setScalarVisibility(false);
    const actor = vtkActor.newInstance();
    actor.setMapper(mapper);
    const { colour, opacity } = PART_LOOK[id] || { colour: METAL, opacity: 1 };
    actor.getProperty().setColor(...colour);
    actor.getProperty().setOpacity(opacity);
    actor.getProperty().setAmbient(0.35);
    return actor;
  }));
}

/** Implants and canals as solids. Rebuilt when the plan changes; there are only a few. */
function planActors(objects, volume, toScene, failing) {
  return objects.map((object) => {
    const mapper = vtkMapper.newInstance();
    const actor = vtkActor.newInstance();
    if (object.kind === 'implant') {
      const [a, b] = object.points.map(toScene);
      mapper.setInputData(buildImplantVtkPolyData(
        { diameter: object.diameter, length: object.length, geometryType: GENERIC_SHAPE },
        { center: a.map((value, axis) => (value + b[axis]) / 2), axis: b.map((value, axis) => value - a[axis]), radialSegments: 48 },
      ));
      actor.getProperty().setColor(...(failing.has(object.id) ? WARN : METAL));
    } else if (object.kind === 'segment') {
      mapper.setInputData(segmentSurface(object.mask, volume, toScene));
      const hex = SEGMENT_COLOURS[object.colour % SEGMENT_COLOURS.length];
      actor.getProperty().setColor(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));
    } else {
      mapper.setInputData(buildNerveCanalVtkPolyData({ ...object, diameterMm: object.diameter, points: object.points.map(toScene) }));
      actor.getProperty().setColor(...WAX);
    }
    mapper.setScalarVisibility(false);
    actor.setMapper(mapper);
    actor.getProperty().setAmbient(0.35);
    return actor;
  });
}

export default function VolumePane({ state, dispatch, snapshotRef }) {
  const { volume } = state;
  const hostRef = useRef(null);
  const sceneRef = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    let observer;
    let scene;
    try {
      const window3d = vtkGenericRenderWindow.newInstance({ listenWindowResize: false, background: [0, 0, 0] });
      window3d.setContainer(host);
      const image = buildRenderImage(volume);
      const mapper = vtkVolumeMapper.newInstance();
      mapper.setInputData(image);
      const step = Math.min(...image.getSpacing());
      mapper.setSampleDistance(step * 0.7);
      mapper.setMaximumSamplesPerRay(2000);
      const actor = vtkVolume.newInstance();
      actor.setMapper(mapper);
      const densities = applyPreset(actor, image, volume);
      const renderer = window3d.getRenderer();
      renderer.addVolume(actor);
      const lightsFollow = followCameraWithLights(renderer);

      // Coarser while turning, full detail when still.
      const interactor = window3d.getInteractor();
      interactor.onStartAnimation(() => mapper.setSampleDistance(step * 1.6));
      interactor.onEndAnimation(() => {
        mapper.setSampleDistance(step * 0.7);
        window3d.getRenderWindow().render();
      });

      const look = ({ from, up }) => {
        const [x0, x1, y0, y1, z0, z1] = renderer.computeVisiblePropBounds();
        const focal = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
        const camera = renderer.getActiveCamera();
        camera.setFocalPoint(...focal);
        camera.setPosition(...focal.map((value, axis) => value + (from[axis] * 100)));
        camera.setViewUp(...up);
        renderer.resetCamera();
        camera.zoom(1.35);
        renderer.resetCameraClippingRange();
        window3d.getRenderWindow().render();
      };
      // Volume millimetres to scene position: the scene turns the scan by its recorded orientation.
      const stride = image.getSpacing()[0] / volume.spacing[0];
      const toScene = (point) => Array.from(image.indexToWorld(worldToIndex(volume, point).map((value) => value / stride)));
      scene = { window3d, look, lightsFollow, toScene, plan: [], property: actor.getProperty(), densities, parts: [actor, mapper, image] };
      sceneRef.current = scene;
      window3d.resize();
      look(VIEWS.front);
      observer = new ResizeObserver(() => { window3d.resize(); });
      observer.observe(host);
    } catch (error) {
      console.error('[Workspace] 3D rendering failed:', error);
      setFailed(true);
    }
    return () => {
      observer?.disconnect();
      sceneRef.current = null;
      if (scene) {
        scene.lightsFollow.unsubscribe();
        scene.plan.forEach((actor) => actor.delete());
        scene.window3d.getRenderer().removeAllViewProps();
        scene.parts.forEach((part) => part.delete());
        scene.window3d.setContainer(null);
        scene.window3d.delete();
      }
    };
  }, [volume]);

  useEffect(() => { if (state.resets) sceneRef.current?.look(VIEWS.front); }, [state.resets]);

  const planned = useMemo(() => state.objects.filter((o) => (o.kind === 'implant' || o.kind === 'segment' || (o.kind === 'nerve' && o.points.length > 1)) && !state.hiddenIds.includes(o.id)), [state.objects, state.hiddenIds]);
  const stateRef = useRef(state);
  stateRef.current = state;
  const seeThrough = state.seeThrough ?? planned.length > 0;

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || state.dragging || state.tuning) return; // the 3D picture waits until a drag is over
    const renderer = scene.window3d.getRenderer();
    scene.plan.forEach((actor) => { renderer.removeActor(actor); actor.delete(); });
    const failing = new Set(planned.filter((o) => o.kind === 'implant' && assessImplant(stateRef.current, o).verdict === 'fail').map(({ id }) => id));
    const implants = planned.filter((o) => o.kind === 'implant');
    scene.plan = [...planActors(planned, volume, scene.toScene, failing), ...partActors(implants, volume, activeArch(stateRef.current), scene.toScene)];
    scene.plan.forEach((actor) => renderer.addActor(actor));
    scene.property.setScalarOpacity(0, seeThrough ? scene.densities.haze : scene.densities.opacity);
    scene.window3d.getRenderWindow().render();
  }, [planned, seeThrough, state.dragging, state.tuning, volume]);

  useEffect(() => {
    if (!snapshotRef) return undefined;
    snapshotRef.current = () => {
      const scene = sceneRef.current;
      const source = hostRef.current?.querySelector('canvas');
      if (!scene || !source) return null;
      scene.window3d.getRenderWindow().render(); // the drawing buffer is only valid right after this
      const canvas = document.createElement('canvas');
      const shrink = Math.min(1, 560 / source.width);
      canvas.width = Math.round(source.width * shrink);
      canvas.height = Math.round(source.height * shrink);
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.72);
    };
    return () => { snapshotRef.current = null; };
  }, [snapshotRef]);

  const directions = Object.entries(VIEWS).map(([id, view]) => ({ id, name: (!volume.orientationKnown && view.unsure) || view.label, onPress: () => sceneRef.current?.look(view) }));
  return (
    <section className="ws-pane is-volume" aria-label={t.planes.volume}>
      <div ref={hostRef} className="ws-volume-host" />
      {failed && <div className="ws-message"><p>{t.volumeFailed}</p></div>}
      <PaneHead name={t.planes.volume} known={volume.orientationKnown} />
      <PaneTools paneId="volume" state={state} dispatch={dispatch} />
      {!failed && (
        <div className="ws-views ws-tips">
          <DropButton sign glyph="layoutVolume" label={t.view.from} items={directions} className="is-sign is-quiet" />
          {planned.length > 0 && <span className="ws-tool"><button type="button" className="ws-btn is-icon is-quiet" aria-label={t.seeThrough} aria-pressed={seeThrough} onClick={() => dispatch({ type: 'seeThrough', value: !seeThrough })}><Glyph of="seeThrough" size={20} /></button><Tip>{t.seeThrough}</Tip></span>}
        </div>
      )}
    </section>
  );
}
