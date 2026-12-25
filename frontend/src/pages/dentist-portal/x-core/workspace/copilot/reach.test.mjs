import test from 'node:test';
import assert from 'node:assert/strict';
import { createRadiograph } from '../volume/radiograph.mjs';
import { createSourceVolume } from '../volume/sourceVolume.mjs';
import { buildWindowPresets } from '../volume/windowing.mjs';
import { createWorkspaceState, LAYOUTS } from '../state/workspaceState.mjs';
import { VARIANTS } from '../state/measurements.mjs';
import { PANELS } from '../panelRegistry.mjs';
import { COMMANDS } from '../toolRegistry.mjs';
import { VIEWS } from './pictures.mjs';
import { screenOf } from './screen.mjs';

/**
 * Everything the workspace offers a person, and by which tool the assistant reaches it. Whatever
 * is new in the workspace has to be given a way here, or be named as what only a person does.
 */
const scan = createSourceVolume({ seriesUid: '1', dimensions: [40, 40, 40], spacing: [1, 1, 1], origin: [0, 0, 0], direction: null, valueRange: [0, 100] }, new Uint16Array(64000));
const photo = createRadiograph({ width: 40, height: 30, bytesPerPixel: 1, seriesUid: '2', modality: 'IO', valueRange: [0, 255], window: [0, 65535] }, new Uint8Array(1200));
const deskOf = (volume) => ({ state: createWorkspaceState({ volume, presets: buildWindowPresets(volume) }), compare: true, approval: true, readOnly: false });
const canBe = Object.assign({}, ...[scan, photo].map((volume) => screenOf(deskOf(volume), { refOf: String }).screenCanBe));

const SCREEN = { rotateLeft: 'turned', rotateRight: 'turned', mirror: 'mirrored', invert: 'inverted', crosshairVisible: 'positionLines', resetViews: 'reset', seeThrough: 'seeThrough3d', peek: 'drawings', panel: 'panel', keepTool: 'toolStays' };
const TOOLS = {
  capture: 'draw keyview', compare: 'compare', imageBack: 'show image', imageNext: 'show image', archBack: 'look offsetMm', archNext: 'look offsetMm', brushSmaller: 'segment radiusMm', brushLarger: 'segment radiusMm',
  select: 'draw ref', window: 'look brightness', pan: 'look point', zoom: 'look zoom', segment: 'segment',
};
const DRAWN = ['distance', 'path', 'angle', 'axes', 'ellipse', 'region', 'brush', 'arrow', 'text', 'probe', 'implant', 'nerve', 'arch', 'joint', 'perio', 'calibrate'];
/** Someone's own word or own steps: the assistant proposes, and says what is left to do. */
const PERSON = ['undo', 'redo', 'regionCapture'];

test('setiap perintah workspace punya jalan untuk agent, atau memang milik orang', () => {
  const missing = COMMANDS.filter(({ id, action }) => !(action?.type === 'layout' ? canBe.layout.includes(action.layout) : canBe[SCREEN[id]] || TOOLS[id] || DRAWN.includes(id) || canBe.page.includes(id) || PERSON.includes(id))).map(({ id }) => id);
  assert.deepEqual(missing, []);
});

test('setiap cara memakai alat, tata letak, panel, dan bidang citra juga', () => {
  const ways = { jointPoles: 'joint', segmentOutline: 'segment', segmentPaint: 'segment', segmentErase: 'segment' };
  assert.deepEqual(Object.values(VARIANTS).flatMap(Object.values).filter((kind) => !DRAWN.includes(ways[kind] || kind) && (ways[kind] || kind) !== 'segment'), []);
  assert.deepEqual(Object.keys(LAYOUTS).filter((layout) => layout !== 'image' && !canBe.layout.includes(layout)), []);
  assert.deepEqual(PANELS.filter(({ id }) => !canBe.panel.includes(id)), []);
  const seen = { axial: 'axial', coronal: 'coronal', sagittal: 'sagittal', volume: 'volume', pano: 'panoramic', sections: 'section', across: 'across', along: 'along', jointRight: 'across', jointLeft: 'across', poleRight: 'along', poleLeft: 'along', image: 'photo' };
  assert.deepEqual([...new Set(Object.values(LAYOUTS).flat())].filter((pane) => ![...VIEWS.scan, ...VIEWS.photo].includes(seen[pane])), []);
});
