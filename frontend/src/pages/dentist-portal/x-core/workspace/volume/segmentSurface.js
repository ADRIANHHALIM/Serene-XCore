import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import { indexToWorld } from './sourceVolume.mjs';
import { softened } from './mask.mjs';
import { surfaceOf } from './surface.mjs';

const kept = new Map(); // surfaces of the shapes shown last, by their voxels
const KEEP = 8;

/** The outside of a segment for the 3D picture: rounded, because voxels are not anatomy. */
export function segmentSurface(mask, volume, toScene) {
  if (kept.has(mask.runs)) return kept.get(mask.runs);
  const soft = softened(mask);
  const { points, triangles } = surfaceOf(soft);
  for (let i = 0; i < points.length; i += 3) {
    const index = [points[i], points[i + 1], points[i + 2]].map((value, axis) => soft.origin[axis] + (value * soft.step));
    [points[i], points[i + 1], points[i + 2]] = toScene(indexToWorld(volume, index));
  }
  // Light falls on the shape by the directions of its triangles, averaged at every point.
  const normals = new Float32Array(points.length);
  const cells = new Uint32Array((triangles.length / 3) * 4);
  for (let i = 0, c = 0; i < triangles.length; i += 3, c += 4) {
    const [a, b, e] = [triangles[i] * 3, triangles[i + 1] * 3, triangles[i + 2] * 3];
    const [u, v] = [b, e].map((to) => [0, 1, 2].map((k) => points[to + k] - points[a + k]));
    const n = [(u[1] * v[2]) - (u[2] * v[1]), (u[2] * v[0]) - (u[0] * v[2]), (u[0] * v[1]) - (u[1] * v[0])];
    [a, b, e].forEach((to) => { for (let k = 0; k < 3; k += 1) normals[to + k] += n[k]; });
    cells.set([3, triangles[i], triangles[i + 1], triangles[i + 2]], c);
  }
  for (let i = 0; i < normals.length; i += 3) {
    const long = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    for (let k = 0; k < 3; k += 1) normals[i + k] /= long;
  }
  const surface = vtkPolyData.newInstance();
  surface.getPoints().setData(points, 3);
  surface.setPolys(vtkCellArray.newInstance({ values: cells }));
  surface.getPointData().setNormals(vtkDataArray.newInstance({ name: 'Normals', values: normals, numberOfComponents: 3 }));
  kept.set(mask.runs, surface);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value);
  return surface;
}
