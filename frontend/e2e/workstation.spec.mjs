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
    await expect(help.getByText('Ambil cuplikan 2D')).toHaveCount(query === 'readonly' ? 0 : 1);
    await expect(help.getByText('Penghapus 3D')).toHaveCount(query ? 0 : 1);
    await expect(help.getByText('Rasio CEJ–Crest (%)')).toHaveCount(query === 'flat' ? 1 : 0);
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
  });
}

test('saved views and image captures use distinct, consistent icons', async ({ page }) => {
  const errors = await open(page, 'flat');
  const save = page.getByRole('button', { name: 'Simpan tampilan', exact: true });
  const capture = page.getByRole('button', { name: 'Ambil cuplikan 2D' });
  await expect(save.locator('svg.lucide-bookmark')).toBeVisible();
  await expect(capture.locator('svg.lucide-camera')).toBeVisible();
  await page.locator('[data-surface=image]').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /Simpan tampilan/ }).locator('svg.lucide-bookmark')).toBeVisible();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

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
  for (const [search, name] of [['hapus segmentasi', 'Penghapus 3D'], ['3D Paint', 'Kuas 3D'], ['panjang lengkung', 'Panjang jalur'], ['Polyline', 'Panjang jalur'], ['sudut dua garis', 'Sudut dua garis']]) {
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill(search);
    await page.getByRole('option', { name: new RegExp(name) }).first().click();
    await expect(page.locator('.ws-rail button[aria-pressed=true][aria-label="' + name + '"]')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

async function capture(page, pane) {
  const box = await page.locator(pane).first().boundingBox();
  await page.getByRole('button', { name: 'Ambil cuplikan 2D' }).click();
  await expect(page.getByRole('button', { name: 'Bebas', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /^Satu gigi/ })).toBeVisible();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x - 48, y - 36);
  await page.mouse.down();
  await page.mouse.move(x + 48, y + 36, { steps: 4 });
  await page.mouse.up();
  if (process.env.WORKSTATION_SCREENSHOTS) await page.screenshot({ path: process.env.WORKSTATION_SCREENSHOTS + '/frame.png' });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Cuplikan 2D' })).toBeVisible();
  const title = page.getByRole('textbox', { name: 'Judul cuplikan' });
  await expect(title).toBeFocused();
  await expect(title).toHaveValue(/^Cuplikan 2D · /);
  if (process.env.WORKSTATION_SCREENSHOTS) await page.screenshot({ path: process.env.WORKSTATION_SCREENSHOTS + '/capture.png' });
  await expect(page.getByAltText('Pratinjau cuplikan 2D')).toHaveJSProperty('naturalWidth', 96);
}

test('2D PNG has no invented scale', async ({ page }) => {
  const errors = await open(page, 'flat');
  await capture(page, '[data-surface=image]');
  await expect(page.getByRole('button', { name: 'Unduh PNG' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Unduh PNG' }).click();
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
    await expect(page.getByText(/^\d+,\d{4} mm\/px$/)).toBeVisible();
    const image = page.getByAltText('Pratinjau cuplikan 2D');
    const nonEmpty = await image.evaluate((img) => {
      const c = document.createElement('canvas').getContext('2d');
      c.drawImage(img, 0, 0);
      return c.getImageData(0, 0, 96, 72).data.some((value, i) => i % 4 !== 3 && value > 0);
    });
    expect(nonEmpty).toBe(true);
    const request = page.waitForRequest('**/studies/123/captures');
    await page.getByRole('button', { name: 'Simpan ke galeri 2D' }).click();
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

test('tool variants, menu focus, fit and panel preferences on a radiograph', async ({ page }) => {
  const errors = await open(page, 'flat');
  const picker = page.locator('[data-tool="distance"] .ws-more');
  const menu = page.getByRole('menu');
  await expect(page.locator('#ws-panel')).toHaveCount(0);
  await picker.focus();
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByText('Panjang jalur').locator('..')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(menu.getByText('Ukur jarak').locator('..')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(picker).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-tool="path"] > .ws-cell')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-tool="path"] .ws-more')).toBeFocused();

  const zoom = page.locator('.ws-zoom');
  await zoom.getByRole('button', { name: 'Perbesar' }).click();
  await expect(zoom).toHaveText('125%');
  await zoom.getByRole('button', { name: 'Sesuaikan citra' }).click();
  await expect(zoom).toHaveText('100%');
  await page.locator('[data-panel="view"]').click();
  await page.locator('.ws-edge').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.ws-edge')).toHaveAttribute('aria-valuenow', '296');
  await page.reload();
  await expect(page.locator('[data-panel="view"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.ws-edge')).toHaveAttribute('aria-valuenow', '296');
  expect(errors).toEqual([]);
});

test('navigation, CBCT layouts and all dock targets fit tablet and desktop widths', async ({ page }) => {
  const errors = await open(page);
  await page.locator('.ws-identity h1').evaluate((el) => { el.textContent = 'A long study name '.repeat(12); });
  for (const width of [768, 850, 851, 991, 1071, 1171, 1201, 1261, 1440, 1500, 2548]) {
    await page.setViewportSize({ width, height: 760 });
    const outside = await page.locator('.ws-top button, .ws-rail button, .ws-status button').evaluateAll((buttons) =>
      buttons.filter((button) => {
        const { left, right, top, bottom, width, height } = button.getBoundingClientRect();
        if (!width) return false;
        return left < 0 || right > innerWidth || top < 0 || bottom > innerHeight
          || !button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      }).map((button) => button.getAttribute('aria-label')));
    expect(outside, 'width ' + width).toEqual([]);
  }
  const mpr = page.getByRole('radio', { name: /multiplanar/ });
  await mpr.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: /panoramik/ })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(mpr).toBeFocused();
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.locator('.ws-layout-picker').click();
  await page.getByRole('menuitemradio', { name: /Volume 3D/ }).click();
  await expect(page.locator('.ws-pane.is-volume')).toBeVisible();
  await page.keyboard.press('1');
  await expect(page.locator('[data-surface=axial]')).toBeVisible();
  await page.locator('[data-panel=case]').click();
  await page.locator('[data-panel=copilot]').click();
  const panel = await page.locator('#ws-panel').boundingBox();
  const assistant = await page.locator('#ws-copilot').boundingBox();
  const image = await page.locator('.ws-stage').boundingBox();
  expect(image.width).toBeGreaterThan(300);
  expect(image.x + image.width).toBeLessThanOrEqual(panel.x);
  expect(panel.y + panel.height).toBeLessThanOrEqual(assistant.y);
  expect(errors).toEqual([]);
});

test('workstation stays dark across both portal themes and prints on white', async ({ page }) => {
  const errors = await open(page, 'flat');
  const workspace = page.locator('.ws');
  const pane = page.locator('.ws-pane').first();
  const panels = page.locator('.ws-panels');
  const tool = page.locator('.ws-instruments [aria-pressed=true]');
  for (const dark of [false, true]) {
    await page.evaluate((value) => document.documentElement.classList.toggle('dark', value), dark);
    await expect(workspace).toHaveCSS('color-scheme', 'dark');
    await expect(workspace).toHaveCSS('background-color', 'rgb(17, 18, 24)');
    await expect(panels).toHaveCSS('background-color', 'rgb(29, 31, 42)');
    await expect(tool).toHaveCSS('color', 'rgb(27, 21, 53)');
    await expect(pane).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  }
  await page.locator('.ws-report-open').click();
  const sheet = page.locator('.ws-report article');
  await expect(sheet).toHaveCSS('background-color', 'rgb(29, 31, 42)');
  if (process.env.WORKSTATION_SCREENSHOTS) await page.screenshot({ path: process.env.WORKSTATION_SCREENSHOTS + '/report.png' });
  await page.emulateMedia({ media: 'print' });
  await expect(sheet).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(sheet).toHaveCSS('color', 'rgb(26, 25, 23)');
  await expect(page.locator('.ws-report-bar')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await expect(sheet).toHaveCSS('background-color', 'rgb(29, 31, 42)');
  expect(errors).toEqual([]);
});

test('focus mode gives space back to the image and restores the current panel', async ({ page }) => {
  const errors = await open(page, 'flat');
  await page.locator('[data-panel=view]').click();
  const stage = page.locator('.ws-stage');
  const panel = page.locator('#ws-panel');
  await expect(panel).toBeVisible();
  const before = await stage.boundingBox();
  await page.keyboard.press('F8');
  await expect(page.locator('.ws-instruments')).toBeHidden();
  await expect(panel).toBeHidden();
  await expect(page.locator('.ws-scale-state')).toBeVisible();
  await expect(page.locator('.ws-identity')).toBeVisible();
  const during = await stage.boundingBox();
  expect(during.width).toBeGreaterThan(before.width);
  expect(during.height).toBeGreaterThan(before.height);
  await page.keyboard.press('Escape');
  await expect(panel).toBeVisible();
  await expect(page.locator('[data-panel=view]')).toHaveAttribute('aria-expanded', 'true');
  await page.locator('.ws-focus').click();
  await expect(panel).toBeHidden();
  await page.locator('.ws-focus').click();
  await expect(panel).toBeVisible();
  await expect(page.locator('.ws-instruments')).toBeVisible();
  expect(errors).toEqual([]);
});

test('an applied filter stays visible and reversible in tablet focus mode', async ({ page }) => {
  const errors = await open(page, 'flat');
  await page.setViewportSize({ width: 768, height: 1024 });
  const filter = page.locator('.ws-adjust [aria-label^="Filter citra"]');
  await filter.click();
  await page.getByRole('menuitemradio', { name: 'Endodontik' }).click();
  await expect(filter.locator('span')).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('focus mode');
  await page.getByRole('option', { name: /Mode fokus/ }).click();
  await expect(page.locator('.ws-focus')).toHaveAttribute('aria-pressed', 'true');
  await expect(filter).toHaveText('Endodontik');
  await filter.click();
  await expect(page.getByRole('menuitemradio', { name: 'Endodontik' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemradio', { name: 'Asli' }).click();
  await expect(filter).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(filter).toHaveText('Asli');
  expect(errors).toEqual([]);
});

test('measure, review, undo and redo on a synthetic image', async ({ page }) => {
  const errors = await open(page, 'flat');
  await page.locator('[data-panel=case]').click();
  await page.locator('[data-tool=distance] .ws-cell').click();
  const box = await page.locator('[data-surface=image]').boundingBox();
  for (const offset of [-30, 30]) await page.mouse.click(box.x + box.width / 2 + offset, box.y + box.height / 2);
  const result = page.locator('#ws-panel .ws-row-main');
  await expect(result).toHaveCount(1);
  await page.getByRole('button', { name: 'Urungkan', exact: true }).click();
  await expect(result).toHaveCount(0);
  await page.getByRole('button', { name: 'Ulangi', exact: true }).click();
  await expect(result).toHaveCount(1);
  await result.click();
  await expect(page.locator('.ws-bar')).toBeVisible();
  await expect(result.locator('output')).toBeVisible();
  if (process.env.WORKSTATION_SCREENSHOTS) await page.screenshot({ path: process.env.WORKSTATION_SCREENSHOTS + '/measurement.png' });
  expect(errors).toEqual([]);
});

test('failed image request can be retried and the report can be closed on a tablet', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  const errors = await open(page, 'flat');
  await page.route('**/image-source/**', (route) => route.fulfill({ status: 503 }), { times: 1 });
  await page.reload();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Coba lagi' }).click();
  await expect(page.locator('[data-surface=image]')).toBeVisible();
  await page.locator('[data-panel=view]').click();
  const image = await page.locator('.ws-stage').boundingBox();
  const inspector = await page.locator('#ws-panel').boundingBox();
  expect(image.y + image.height).toBeLessThanOrEqual(inspector.y);
  expect(image.width).toBeGreaterThan(600);
  await page.getByRole('button', { name: 'Buat laporan' }).click();
  const report = page.getByRole('dialog');
  await expect(report).toBeVisible();
  expect(await report.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.locator('.ws-report-bar button').first().click();
  await expect(report).toHaveCount(0);
  await expect(page.locator('[data-panel=view]')).toHaveAttribute('aria-expanded', 'true');
  expect(errors).toEqual([]);
});

test('CBCT modes expose named controls, with one start action per empty view', async ({ page }) => {
  const errors = await open(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const modes = page.locator('.ws-layouts [role=radio]');
  await expect(modes.locator('span')).toHaveText(['MPR', 'Panoramik', 'Implan', 'Volume 3D', 'TMJ']);
  for (const [index, key] of ['1', '2', '3', '4', '6'].entries()) {
    await page.keyboard.press(key);
    await expect(modes.nth(index)).toHaveAttribute('aria-checked', 'true');
    await expect(modes.nth(index).locator('span')).toBeVisible();
    await expect(modes.nth(index).locator('svg > *').first()).toBeAttached();
  }
  const stage = page.locator('.ws-stage');
  await stage.getByRole('button', { name: 'Tandai manual' }).click();
  await expect(stage.getByText(/Klik bagian tengah kondilus/)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('3');
  await expect(stage.locator('[data-surface=across].is-empty')).toBeVisible();
  await expect(stage.locator('[data-surface=along]')).toHaveCount(0);
  await stage.getByRole('button', { name: 'Tempatkan implan' }).click();
  await expect(modes.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('[data-tool=implant] .ws-cell')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('4');
  await stage.getByRole('button', { name: 'Arah pandang' }).click();
  await page.getByRole('menuitem', { name: 'Depan' }).click();
  const transparent = stage.getByRole('button', { name: 'Transparansi volume' });
  await transparent.click();
  await expect(transparent).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('read-only CBCT modes keep the empty views informational', async ({ page }) => {
  const errors = await open(page, 'readonly');
  for (const key of ['2', '3', '6']) {
    await page.keyboard.press(key);
    await expect(page.locator('.ws-pane.is-empty button')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
