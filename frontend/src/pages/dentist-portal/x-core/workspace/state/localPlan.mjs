import { computeImplant2DOverlayGeometry, getImage2DStorageKey, loadImage2DPlanFromStorage } from '../../utils/radiographImplant2d.mjs';
import { NERVE_DIAMETER, sideOf } from './plan.mjs';

/**
 * Plans on radiographs used to be kept in the browser only. They are offered once to be
 * moved into the case, and stay where they are either way. Implants need a scale: their
 * drawn size was an assumption without one.
 */
const settledKey = (id) => `${getImage2DStorageKey(id)}.settled`;

export function readLocalPlan(id, volume) {
  try {
    if (!volume.scale || localStorage.getItem(settledKey(id))) return null;
  } catch { return null; }
  const { implants2d, nerveLines2d } = loadImage2DPlanFromStorage(id);
  const [mm] = volume.scale.mm;
  const objects = [
    ...implants2d.map((implant) => {
      const shape = computeImplant2DOverlayGeometry(implant, { isCalibrated: true, mmPerPx: mm, pxPerMm: 1 / mm });
      return shape && {
        id: String(implant.id), kind: 'implant', planeId: 'image', points: [[...shape.collarPx, 0], [...shape.apexPx, 0]],
        diameter: implant.diameterMm, length: implant.lengthMm, tooth: '', label: '', locked: false, boneChecked: false,
      };
    }),
    ...nerveLines2d.filter(({ pointsPx }) => pointsPx?.length > 1).map((line) => ({
      id: String(line.id), kind: 'nerve', planeId: null, side: sideOf(volume, line.pointsPx[0]), points: line.pointsPx.map(([x, y]) => [x, y, 0]),
      diameter: NERVE_DIAMETER, unchecked: [], label: '', locked: false,
    })),
  ].filter(Boolean);
  return objects.length ? objects : null;
}

export function settleLocalPlan(id) {
  try { localStorage.setItem(settledKey(id), '1'); } catch { /* it will be offered again */ }
}
