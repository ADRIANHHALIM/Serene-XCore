import { expect, test } from '@playwright/test';
import { createServer } from 'vite';

// Mount the real workspace with synthetic source data and no patient session.
let server;
test.beforeAll(async () => {
  server = await createServer({
    server: { host: '127.0.0.1', port: 15184, hmr: false },
    plugins: [{
      name: 'workspace-test-entry',
      enforce: 'pre',
      load(id) {
        if (!id.endsWith('/src/index.jsx')) return null;
        return `
          import React from 'react';
          import { createRoot } from 'react-dom/client';
          import { AuthProvider } from './contexts/AuthContext';
          import Workspace from './pages/dentist-portal/x-core/workspace/AnalysisWorkspace';
          import './styles/index.css';
          const query = new URLSearchParams(location.search);
          const study = { id: 123, selectedSeriesUid: 'sample', readOnly: query.has('readonly') };
          createRoot(document.getElementById('root')).render(
            <AuthProvider><Workspace study={study} flat={query.has('flat')} /></AuthProvider>
          );`;
      },
    }],
  });
  await server.listen();
});
test.afterAll(async () => server?.close());

async function open(page, query = '') {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const voxels = Uint16Array.from({ length: 64 ** 3 }, (_, i) => (i % 64) * 1024);
  await page.route(/\/(api\/v1|gallery)\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/gallery/')) return route.fulfill({ json: { series: [] } });
    if (path.includes('/image-source/')) {
      const info = { width: 64, height: 64, seriesUid: 'sample', bytesPerPixel: 2, valueRange: [0, 65535], window: [0, 65535] };
      return route.fulfill({ headers: { 'X-Image-Info': JSON.stringify(info) }, body: Buffer.from(voxels.buffer, 0, 8192) });
    }
    if (path.endsWith('/data')) return route.fulfill({ body: Buffer.from(voxels.buffer) });
    if (path.includes('/volume-source/')) return route.fulfill({ json: {
      dimensions: [64, 64, 64], origin: [0, 0, 0], spacing: [0.5, 0.5, 0.5], seriesUid: 'sample',
      valueRange: [-1024, 3072], byteLength: voxels.byteLength, scalarStats: { is_true_hu: true },
    } });
    return route.fulfill({ json: { implants: [], nerveCanals: [], annotations: [], items: [], version: 0 } });
  });
  await page.goto(server.resolvedUrls.local[0] + '?' + query);
  await expect(page.getByRole('button', { name: 'Window/Level', exact: true }).first()).toBeVisible({ timeout: 20000 });
  return errors;
}

for (const query of ['flat', 'readonly', '']) {
  test('keyboard help and permissions ' + (query || 'CBCT'), async ({ page }) => {
    const errors = await open(page, query);
    await page.keyboard.press('?');
    const help = page.getByRole('dialog');
    await expect(help).toBeVisible();
    if (!query && process.env.WORKSTATION_SCREENSHOTS) await page.screenshot({ path: process.env.WORKSTATION_SCREENSHOTS + '/help.png' });
    await expect(help.getByText('Capture 2D Region')).toHaveCount(query === 'readonly' ? 0 : 1);
    await expect(help.getByText('3D Erase')).toHaveCount(query ? 0 : 1);
    await expect(help.getByText('CEJ–Crest Ratio (%)')).toHaveCount(query === 'flat' ? 1 : 0);
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
  });
}

test('variant shortcuts and Indonesian and English searches', async ({ page }) => {
  const errors = await open(page);
  await page.locator('[data-tool="segment"] .ws-more').click();
  await expect(page.locator('[role="menu"] kbd')).toHaveText(['Y', 'Y, Y', 'Y, Y, Y', 'Y, Y, Y, Y']);
  await page.keyboard.press('Escape');
  for (const id of ['segment', 'segmentOutline', 'segmentPaint', 'segmentErase']) {
    await page.keyboard.press('y');
    await expect(page.locator('[data-tool="' + id + '"] > [aria-pressed=true]')).toBeVisible();
  }
  if (process.env.WORKSTATION_SCREENSHOTS) {
    await page.locator('[data-tool=segmentErase] > .ws-cell').hover();
    await page.waitForTimeout(500);
    await page.screenshot({ path: process.env.WORKSTATION_SCREENSHOTS + '/tool.png' });
  }
  for (const [search, name] of [['hapus segmentasi', '3D Erase'], ['3D Paint', '3D Paint'], ['panjang lengkung', 'Polyline'], ['sudut dua garis', 'Two-Line Angle']]) {
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill(search);
    await page.getByRole('option', { name: new RegExp(name) }).first().click();
    await expect(page.locator('.ws-rail button[aria-pressed=true][aria-label="' + name + '"]')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

async function capture(page, pane) {
  const box = await page.locator(pane).first().boundingBox();
  await page.getByRole('button', { name: 'Capture 2D Region' }).click();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x - 48, y - 36);
  await page.mouse.down();
  await page.mouse.move(x + 48, y + 36, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByAltText('Pratinjau cuplikan 2D')).toHaveJSProperty('naturalWidth', 96);
}

test('2D PNG has no invented scale', async ({ page }) => {
  const errors = await open(page, 'flat');
  await capture(page, '[data-surface=image]');
  await expect(page.getByRole('button', { name: 'Download PNG' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('MPR and 3D capture save the selected projection', async ({ page }) => {
  const errors = await open(page);
  for (const [pane, mode] of [['[data-surface=axial]', 'mpr_native'], ['.ws-pane.is-volume', 'ortho_3d']]) {
    if (mode === 'ortho_3d') {
      await page.keyboard.press('4');
      await expect(page.locator('.ws-volume-host[aria-busy=false] canvas')).toBeVisible();
      await expect(page.locator('.ws-volume-skeleton')).toHaveCount(0);
    }
    await capture(page, pane);
    const image = page.getByAltText('Pratinjau cuplikan 2D');
    const nonEmpty = await image.evaluate((img) => {
      const c = document.createElement('canvas').getContext('2d');
      c.drawImage(img, 0, 0);
      return c.getImageData(0, 0, 96, 72).data.some((value, i) => i % 4 !== 3 && value > 0);
    });
    expect(nonEmpty).toBe(true);
    const request = page.waitForRequest('**/studies/123/captures');
    await page.getByRole('button', { name: 'Save to 2D Captures' }).click();
    const payload = (await request).postDataBuffer().toString('latin1');
    const spacing = Number(payload.match(/"pixel_spacing_mm":([\d.]+)/)[1]);
    expect(spacing).toBeGreaterThan(0);
    if (mode === 'mpr_native') {
      const mm = await page.locator('[data-surface=axial] > canvas').getAttribute('data-mm-per-px');
      expect(spacing).toBeCloseTo(Number(mm), 6);
    }
    expect(payload).toContain('"capture_mode":"' + mode + '"');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
