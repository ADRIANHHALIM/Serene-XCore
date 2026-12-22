import React, { useEffect, useRef, useState } from 'react';
import '@kitware/vtk.js/Rendering/Profiles/Volume';
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume';
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkLight from '@kitware/vtk.js/Rendering/Core/Light';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import { resolvePresetTransferFunction } from '../../config/volumePresets';
import { computeSolidOpacityUnitDistance } from '../../utils/volumeScalarStats.mjs';
import { STORED_MAX } from '../volume/sourceVolume.mjs';
import { t } from '../strings.id.mjs';
import { PaneHead, PaneTools } from './SlicePane';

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

export default function VolumePane({ state, dispatch }) {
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
      applyPreset(actor, image, volume);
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
      scene = { window3d, look, lightsFollow, parts: [actor, mapper, image] };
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
        scene.window3d.getRenderer().removeAllViewProps();
        scene.parts.forEach((part) => part.delete());
        scene.window3d.setContainer(null);
        scene.window3d.delete();
      }
    };
  }, [volume]);

  return (
    <section className="ws-pane is-volume" aria-label={t.planes.volume}>
      <div ref={hostRef} className="ws-volume-host" />
      {failed && <div className="ws-message"><p>{t.volumeFailed}</p></div>}
      <PaneHead name={t.planes.volume} known={volume.orientationKnown} />
      <PaneTools paneId="volume" state={state} dispatch={dispatch} />
      <div className="ws-views">
        {!failed && Object.entries(VIEWS).map(([id, view]) => (
          <button key={id} type="button" className="ws-btn" onClick={() => sceneRef.current?.look(view)}>{(!volume.orientationKnown && view.unsure) || view.label}</button>
        ))}
      </div>
    </section>
  );
}
