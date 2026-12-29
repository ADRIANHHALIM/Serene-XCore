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
import { solids } from '../state/measurements.mjs';
import { activeArch, assessImplant } from '../state/plan.mjs';
import { SEGMENT_COLOURS } from '../state/workspaceState.mjs';
import { GENERIC_SHAPE } from './implantShape.mjs';
import { segmentSurface } from './segmentSurface.js';
import { STORED_MAX, worldToIndex } from './sourceVolume.mjs';
import { facing, partSurfaces } from './superstructure.mjs';

const MOST_VOXELS = 32e6;
const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

/** Copy for the graphics card, thinned only when the scan would not fit. Never measured on. */
function buildRenderImage(volume, mostVoxels) {
  const { dimensions, spacing, origin, data } = volume;
  let stride = 1;
  while (dimensions.reduce((total, size) => total * Math.ceil(size / stride), 1) > mostVoxels) stride += 1;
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

/**
 * The scan as a solid in `host`, with what was planned in it: one on the screen, and one for
 * whoever looks at it without a screen. Throws where there is no 3D at all.
 */
export function openScene(host, volume, mostVoxels = MOST_VOXELS, { onRenderError, onFirstRender } = {}) {
  const window3d = vtkGenericRenderWindow.newInstance({ listenWindowResize: false, background: [0, 0, 0] });
  window3d.setContainer(host);
  // vtkGenericRenderWindow.resize also renders. Size the empty scene before
  // attaching the volume so camera calculations use the actual aspect ratio.
  window3d.resize();
  const image = buildRenderImage(volume, mostVoxels);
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
  let frame = null;
  const renderNow = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    window3d.getRenderWindow().render();
    onFirstRender?.();
    onFirstRender = null;
  };
  // The first animation frame lets the slice canvases paint. Coalesce the
  // initial camera, overlays and subsequent changes into one draw per frame.
  const render = () => {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      try {
        renderNow();
      } catch (error) {
        if (!onRenderError) throw error;
        onRenderError(error);
      }
    });
  };
  frame = requestAnimationFrame(() => {
    frame = null;
    render();
  });

  // Coarser while turning, full detail when still.
  const interactor = window3d.getInteractor();
  interactor.onStartAnimation(() => mapper.setSampleDistance(step * 1.6));
  interactor.onEndAnimation(() => { mapper.setSampleDistance(step * 0.7); render(); });

  // Volume millimetres to scene position: the scene turns the scan by its recorded orientation.
  const stride = image.getSpacing()[0] / volume.spacing[0];
  const toScene = (point) => Array.from(image.indexToWorld(worldToIndex(volume, point).map((value) => value / stride)));
  let plan = [];
  let displayed = null;
  return {
    /** `at`: a place in the patient to have in the middle, instead of the whole scan. */
    look({ from, up }, { at = null, zoom = 1 } = {}) {
      const [x0, x1, y0, y1, z0, z1] = renderer.computeVisiblePropBounds();
      const focal = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
      const camera = renderer.getActiveCamera();
      camera.setFocalPoint(...focal);
      camera.setPosition(...focal.map((value, axis) => value + (from[axis] * 100)));
      camera.setViewUp(...up);
      renderer.resetCamera();
      if (at) {
        const by = toScene(at).map((value, axis) => value - camera.getFocalPoint()[axis]);
        camera.setPosition(...camera.getPosition().map((value, axis) => value + by[axis]));
        camera.setFocalPoint(...camera.getFocalPoint().map((value, axis) => value + by[axis]));
      }
      camera.zoom(1.35 * zoom);
      renderer.resetCameraClippingRange();
      render();
    },
    show(state, seeThrough) {
      const objects = solids(state);
      const implants = objects.filter((o) => o.kind === 'implant');
      const failing = new Set(implants.filter((o) => assessImplant(state, o).verdict === 'fail').map(({ id }) => id));
      const arch = implants.some((o) => o.parts) ? activeArch(state) : null;
      // Visibility changes create a new filtered array even for purely 2D drawings.
      // Compare immutable solids plus the inputs to implant colour and orientation.
      const unchanged = displayed && displayed.arch === arch
        && displayed.objects.length === objects.length
        && objects.every((object, i) => object === displayed.objects[i])
        && failing.size === displayed.failing.size
        && [...failing].every((id) => displayed.failing.has(id));
      if (unchanged && displayed.seeThrough === seeThrough) return;
      if (!unchanged) {
        plan.forEach((one) => { renderer.removeActor(one); one.delete(); });
        plan = [...planActors(objects, volume, toScene, failing), ...partActors(implants, volume, arch, toScene)];
        plan.forEach((one) => renderer.addActor(one));
      }
      displayed = { objects, failing, arch, seeThrough };
      actor.getProperty().setScalarOpacity(0, seeThrough ? densities.haze : densities.opacity);
      render();
    },
    // An orthographic preview and its export share one scale, independent of depth.
    beginCapture() {
      const camera = renderer.getActiveCamera();
      const parallel = camera.getParallelProjection();
      const scale = camera.getParallelScale();
      if (!parallel) {
        camera.setParallelScale(camera.getDistance() * Math.tan(camera.getViewAngle() * Math.PI / 360));
        camera.setParallelProjection(true);
        render();
      }
      return () => {
        if (!parallel && !window3d.isDeleted()) {
          camera.setParallelProjection(false);
          camera.setParallelScale(scale);
          render();
        }
      };
    },
    mmPerPx() {
      const camera = renderer.getActiveCamera();
      return camera.getParallelProjection() ? (2 * camera.getParallelScale()) / host.getBoundingClientRect().height : null;
    },
    captureCanvas() {
      renderNow();
      return host.querySelector('canvas');
    },
    picture(widest, quality, visibleWidth = host.parentElement?.clientWidth || host.clientWidth) {
      const source = host.querySelector('canvas');
      if (!source || !host.clientWidth || !visibleWidth) return null;
      renderNow(); // the drawing buffer is only valid right after this
      const canvas = document.createElement('canvas');
      // Match the centered, visible part of the canvas when a side panel is open.
      const visible = Math.min(1, visibleWidth / host.clientWidth);
      const width = Math.max(1, Math.round(source.width * visible));
      const shrink = Math.min(1, widest / width);
      canvas.width = Math.round(width * shrink);
      canvas.height = Math.round(source.height * shrink);
      canvas.getContext('2d').drawImage(source, (source.width - width) / 2, 0, width, source.height, 0, 0, canvas.width, canvas.height);
      return { url: canvas.toDataURL('image/jpeg', quality), width: canvas.width, height: canvas.height };
    },
    resize() {
      const canvas = host.querySelector('canvas');
      const { width, height } = host.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      if (canvas && canvas.width === Math.floor(width * ratio) && canvas.height === Math.floor(height * ratio)) return;
      window3d.resize();
    },
    close() {
      if (frame !== null) cancelAnimationFrame(frame);
      lightsFollow.unsubscribe();
      plan.forEach((one) => one.delete());
      renderer.removeAllViewProps();
      [actor, mapper, image].forEach((part) => part.delete());
      window3d.setContainer(null);
      window3d.delete();
    },
  };
}
