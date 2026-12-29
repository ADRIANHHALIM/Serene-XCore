import { t } from './strings.id.mjs';

// The gallery accepts one calibrated plane and a single spacing for both axes.
// A composite or an uncalibrated image may still be exported explicitly as PNG.
export function captureGeometry({ rect, panes, density, spacingKnown, comparing }) {
  const widthPx = Math.round(rect.width * density);
  const heightPx = Math.round(rect.height * density);
  const layers = [];
  for (const pane of panes) {
    const left = Math.max(rect.x, pane.box.left);
    const top = Math.max(rect.y, pane.box.top);
    const width = Math.min(rect.x + rect.width, pane.box.right) - left;
    const height = Math.min(rect.y + rect.height, pane.box.bottom) - top;
    if (width <= 0 || height <= 0) continue;
    const { source } = pane;
    const sx = source.width / pane.bounds.width;
    const sy = source.height / pane.bounds.height;
    layers.push({
      pane,
      args: [(left - pane.bounds.left) * sx, (top - pane.bounds.top) * sy, width * sx, height * sy,
        (left - rect.x) * density, (top - rect.y) * density, width * density, height * density],
    });
  }
  if (!layers.length || widthPx < 1 || heightPx < 1) throw new Error(t.regionCapture.empty);
  const { pane, args } = layers[0];
  const spacing = pane.mmPerPx / density;
  const single = layers.length === 1 && args[6] >= widthPx - 0.5 && args[7] >= heightPx - 0.5;
  const calibrated = single && !comparing && spacingKnown && spacing >= 0.001 && spacing <= 5;
  const captureMode = calibrated ? (pane.id === 'volume' ? 'ortho_3d' : 'mpr_native') : null;
  return { layers, widthPx, heightPx, captureMode, pixelSpacingMm: calibrated ? spacing : null };
}

export function captureRegion(root, { rect, preset }, volume, scene, comparing) {
  const origin = root.getBoundingClientRect();
  const selection = { ...rect, x: origin.left + rect.x, y: origin.top + rect.y };
  const panes = [];
  for (const element of root.querySelectorAll('.ws-center .ws-pane')) {
    const box = element.getBoundingClientRect();
    const isVolume = element.classList.contains('is-volume');
    if (box.right <= selection.x || box.left >= selection.x + rect.width ||
        box.bottom <= selection.y || box.top >= selection.y + rect.height) continue;
    const source = isVolume ? scene?.captureCanvas() : element.querySelector(':scope > canvas');
    if (!source?.width || !source.height) continue;
    const bounds = source.getBoundingClientRect();
    if (!bounds.width || !bounds.height) continue;
    const id = isVolume ? 'volume' : element.dataset.surface;
    const mmPerPx = isVolume ? scene.mmPerPx() : Number(source.dataset.mmPerPx);
    panes.push({ id, source, bounds, box, mmPerPx });
  }
  const { layers, widthPx, heightPx, captureMode, pixelSpacingMm } = captureGeometry({
    rect: selection, panes, density: window.devicePixelRatio || 1, comparing,
    spacingKnown: !volume.flat && volume.spacingKnown,
  });
  const output = document.createElement('canvas');
  output.width = widthPx;
  output.height = heightPx;
  const context = output.getContext('2d');
  context.fillRect(0, 0, widthPx, heightPx);
  for (const { pane, args } of layers) context.drawImage(pane.source, ...args);
  const previewUrl = output.toDataURL('image/png');
  if (previewUrl === 'data:,') throw new Error(t.regionCapture.failed);
  const physicalWidthMm = captureMode ? widthPx * pixelSpacingMm : null;
  const physicalHeightMm = captureMode ? heightPx * pixelSpacingMm : null;
  return {
    previewUrl, widthPx, heightPx, captureMode, pixelSpacingMm, physicalWidthMm, physicalHeightMm,
    provenance: { surface: layers[0].pane.id, physical_width_mm: physicalWidthMm, physical_height_mm: physicalHeightMm },
    radiographType: ['periapical', 'anterior_pa'].includes(preset?.id) ? 'PERIAPICAL' : preset?.radiographType || 'OTHER',
    defaultTitle: [
      t.regionCapture.title,
      preset?.id !== 'free' && (t.regionCapture.presets[preset?.id] ?? preset?.label),
      new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    ].filter(Boolean).join(' · '),
    toBlob: () => new Promise((resolve, reject) => output.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error(t.regionCapture.failed));
    }, 'image/png')),
  };
}
