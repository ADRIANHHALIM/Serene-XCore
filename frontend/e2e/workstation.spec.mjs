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
            <AuthProvider><Workspace study={study} flat={query.has('flat')}
              onSubmit={query.has('student') ? () => {} : null} /></AuthProvider>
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

test('tooltip keeps the action short, distinguishes variants and leaves instructions in help', async ({ page }) => {
  const errors = await open(page);
  const measure = page.locator('[data-tool=distance] .ws-cell');
  const variants = page.locator('[data-tool=distance] .ws-more');
  const tip = page.getByRole('tooltip');
  await expect(page.locator('.ws [title]')).toHaveCount(0);
  await measure.hover();
  await expect(tip).toHaveCount(0);
  await expect(tip.locator('span')).toHaveText('Ukur jarak');
  await expect(tip.locator('kbd')).toHaveText('D');
  await tip.hover();
  await page.waitForTimeout(180);
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await variants.hover();
  await expect(tip).toHaveText('Varian alat');
  await variants.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(tip).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('?');
  const guide = page.locator('.ws-help details').filter({ hasText: 'Ukur jarak' });
  await expect(guide.locator('p')).toBeHidden();
  await guide.locator('summary').click();
  await expect(guide.locator('p')).toContainText('Klik dua titik');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('tooltip follows keyboard focus, explains disabled actions and stays within the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const errors = await open(page, 'flat');
  const tip = page.getByRole('tooltip');
  const history = page.locator('.ws-history');
  await history.getByRole('button', { name: 'Urungkan' }).hover();
  await expect(tip).toHaveText('Belum ada perubahan');
  expect((await tip.boundingBox()).x).toBeGreaterThanOrEqual(8);
  await page.keyboard.press('d');
  const distance = page.locator('[data-tool=distance] .ws-cell');
  await expect(distance).toHaveAttribute('aria-pressed', 'true');
  await distance.focus();
  await expect(tip.locator('span')).toHaveText('Ukur jarak');
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await expect(distance).toBeFocused();
  await expect(distance).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Tab');
  await expect(tip).toHaveText('Varian alat');
  await page.setViewportSize({ width: 980, height: 760 });
  await expect(tip).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('saved views and image captures use distinct, consistent icons', async ({ page }) => {
  const errors = await open(page, 'flat');
  const save = page.getByRole('button', { name: 'Simpan tampilan', exact: true });
  const capture = page.getByRole('button', { name: 'Ambil cuplikan 2D' });
  await expect(save.locator('svg.lucide-save')).toBeVisible();
  await expect(capture.locator('svg.lucide-camera')).toBeVisible();
  await page.locator('[data-surface=image]').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /Simpan tampilan/ }).locator('svg.lucide-save')).toBeVisible();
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
  await expect(menu).toHaveCSS('backdrop-filter', /blur\(/);
  const bounds = await menu.boundingBox();
  expect(bounds.y + bounds.height).toBeLessThan((await page.locator('.ws-instruments').boundingBox()).y);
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

for (const mode of ['flat', 'CBCT']) {
  test('centered navigation and symmetric tool groups in ' + mode, async ({ page }) => {
    const errors = await open(page, mode === 'flat' ? 'flat' : '');
    await page.locator('.ws-identity h1').evaluate((el) => { el.textContent = 'A long study name '.repeat(12); });
    for (const width of [768, 800, 940, 941, 1000, 1001, 1024, 1100, 1101, 1280, 1366, 1440, 1920]) {
      await page.setViewportSize({ width, height: 760 });
      const geometry = await page.evaluate(() => {
        const box = (selector) => document.querySelector(selector).getBoundingClientRect();
        const center = (rect) => Math.round(rect.x + rect.width / 2);
        const panels = box('.ws-panels');
        const tools = box('.ws-instruments');
        return {
          centers: [center(panels), center(tools)],
          gaps: [tools.left - box('.ws-history').right, box('.ws-modes').left - tools.right].map(Math.round),
          heights: ['.ws-study button', '.ws-panels', '.ws-utilities', '.ws-report-open'].map((s) => box(s).height),
          topClear: panels.right + 8 <= box('.ws-utilities').left,
          overflow: document.querySelector('.ws').scrollWidth > innerWidth,
        };
      });
      const gap = width > 1100 ? 12 : 8;
      expect(geometry, 'width ' + width).toEqual({
        centers: [Math.round(width / 2), Math.round(width / 2)],
        gaps: [gap, gap], heights: [44, 44, 44, 44], topClear: true, overflow: false,
      });
    }
    expect(errors).toEqual([]);
  });
}

test('student actions leave the navigation and title reachable at tablet and desktop widths', async ({ page }) => {
  const errors = await open(page, 'flat&student');
  await page.locator('.ws-identity h1').evaluate((el) => { el.textContent = 'A long study name '.repeat(12); });
  const submit = page.getByRole('button', { name: 'Kirim ke DPJP' });
  await expect(submit).toBeVisible();
  for (const width of [768, 1024, 1121, 1241, 1381, 1440, 1681]) {
    await page.setViewportSize({ width, height: 900 });
    const nav = await page.locator('.ws-panels').boundingBox();
    const identity = await page.locator('.ws-study').boundingBox();
    expect(identity.y + identity.height <= nav.y || identity.x + identity.width + 8 <= nav.x).toBe(true);
    const actions = await page.locator('.ws-utilities').boundingBox();
    expect(nav.y >= actions.y + actions.height + 8 || nav.x + nav.width + 8 <= actions.x, 'width ' + width).toBe(true);
    expect(Math.round(nav.x + nav.width / 2)).toBe(Math.round(width / 2));
    await expect(page.locator('[data-panel=approval]')).toBeVisible();
    await expect(page.locator('.ws-report-open')).toBeInViewport({ ratio: 1 });
  }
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
        return width < 24 || height < 24 || left < 0 || right > innerWidth || top < 0 || bottom > innerHeight
          || !button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      }).map((button) => button.getAttribute('aria-label')));
    expect(outside, 'width ' + width).toEqual([]);
  }
  const lines = page.locator('.ws-status').getByRole('button', { name: 'Garis referensi' });
  await lines.click();
  await expect(lines).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('x');
  await expect(lines).toHaveAttribute('aria-pressed', 'true');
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
    await expect(workspace).toHaveCSS('background-color', 'rgb(8, 9, 14)');
    await expect(panels).toHaveCSS('backdrop-filter', /blur\(/);
    await expect(tool).toHaveCSS('color', 'rgb(250, 248, 255)');
    await expect(pane).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  }
  await page.locator('.ws-report-open').click();
  await expect(page.locator('.ws-report-bar')).toHaveCSS('backdrop-filter', /blur\(/);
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

test('glass is a persistent keyboard setting and leaves the radiograph unchanged', async ({ page }) => {
  const errors = await open(page, 'flat');
  await page.locator('[data-panel=view]').click();
  const toggle = page.getByRole('switch', { name: 'Efek kaca' });
  await expect(toggle).toBeChecked();
  const canvas = page.locator('[data-surface=image] > canvas').first();
  await expect(canvas).toBeVisible();
  for (const layer of ['.ws-center', '.ws-stage', '.ws-pane', '.ws-pane canvas']) {
    await expect(page.locator(layer).first()).toHaveCSS('filter', 'none');
    await expect(page.locator(layer).first()).toHaveCSS('backdrop-filter', 'none');
  }
  const pixels = () => canvas.evaluate((c) => c.toDataURL());
  const original = await pixels();
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeFocused();
  await expect(page.locator('.ws-panels')).toHaveCSS('background-color', 'rgb(29, 31, 42)');
  await expect(page.locator('.ws-instruments')).toHaveCSS('backdrop-filter', 'none');
  expect(await pixels()).toBe(original);
  await page.reload();
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(page.locator('.ws-instruments')).toHaveCSS('backdrop-filter', /blur\(/);
  expect(errors).toEqual([]);
});

test('the glass highlight follows rapid changes and respects reduced motion', async ({ page }) => {
  const errors = await open(page, 'flat');
  const lens = page.locator('.ws-instruments .ws-lens');
  const active = page.locator('.ws-instruments .ws-tool:has(> [aria-pressed=true])');
  const aligned = () => lens.evaluate((el) => {
    const selected = el.parentElement.querySelector('.ws-tool:has(> [aria-pressed=true])');
    const a = selected.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    return Math.abs(a.left - b.left) < 1 && Math.abs(a.right - b.right) < 1;
  });
  await expect(lens).toBeVisible();
  await expect.poll(aligned).toBe(true);
  await page.keyboard.press('d');
  await expect(active).toHaveAttribute('data-tool', 'distance');
  await page.keyboard.press('v');
  await page.keyboard.press('d');
  await expect.poll(aligned).toBe(true);
  await page.setViewportSize({ width: 768, height: 760 });
  await expect.poll(aligned).toBe(true);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('v');
  await expect(active).toHaveAttribute('data-tool', 'select');
  expect(await aligned()).toBe(true);
  expect(await lens.evaluate((el) => el.getAnimations().length)).toBe(0);
  await page.locator('[data-tool=distance] .ws-more').click();
  await expect(page.getByRole('menu')).toHaveCSS('animation-name', 'none');
  await expect(page.getByRole('menu')).toHaveCSS('backdrop-filter', /blur\(/);
  expect(errors).toEqual([]);
});

test('system contrast and transparency preferences override glass without changing the setting', async ({ page, browserName }) => {
  const errors = await open(page);
  await page.locator('[data-panel=view]').click();
  const toggle = page.getByRole('switch', { name: 'Efek kaca' });
  const panels = page.locator('.ws-panels');
  await expect(toggle).toBeChecked();
  for (const media of [{ contrast: 'more' }, { forcedColors: 'active', contrast: 'no-preference' }]) {
    await page.emulateMedia(media);
    await expect(panels).toHaveCSS('backdrop-filter', 'none');
    await expect(toggle).toBeHidden();
  }
  await page.emulateMedia({ forcedColors: 'none' });
  await expect(toggle).toBeChecked();
  if (browserName === 'chromium') {
    // Playwright currently exposes reduced transparency only via CDP.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });
    await expect(panels).toHaveCSS('backdrop-filter', 'none');
    await expect(page.locator('.ws-views')).toHaveCSS('background-color', 'rgb(29, 31, 42)');
    await expect(toggle).toBeHidden();
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    await expect(toggle).toBeChecked();
  }
  await expect(panels).toHaveCSS('backdrop-filter', /blur\(/);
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
  const dismiss = page.getByRole('button', { name: 'Lepas pilihan', exact: true });
  const line = page.locator('.ws-overlay .ws-mark').first();
  const geometry = await line.getAttribute('d');
  await dismiss.click();
  await expect(page.locator('.ws-bar')).toHaveCount(0);
  await expect(line).toHaveAttribute('d', geometry);
  await expect(page.locator('.ws-overlay .ws-label rect')).toBeVisible();
  await result.click();
  await expect(dismiss).toBeVisible();
  await result.press('Enter');
  await expect(dismiss).toHaveCount(0);
  await expect(result).toHaveCount(1);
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

async function openCopilot(page, calls) {
  await page.route('**/copilot/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/models')) return route.fulfill({ json: {
      provider: 'codex', providers: [{ id: 'codex', enabled: true }],
      models: [{ id: 'sample', name: 'Sample', efforts: ['low'] }],
    } });
    if (path.endsWith('/ask')) {
      const events = [{ type: 'start' }, ...calls().map((call, i) => ({ ...call, call: String(i) })),
        { type: 'text', text: 'Selesai.' }, { type: 'done' }];
      return route.fulfill({ contentType: 'application/x-ndjson', body: events.map((e) => JSON.stringify(e)).join('\n') });
    }
    return route.fulfill({ json: {} });
  });
  await page.locator('[data-panel=copilot]').click();
  const panel = page.locator('#ws-copilot');
  await expect(panel.locator('.ws-talk-start')).toBeVisible();
  return panel;
}

test('Copilot switches to DeepSeek Flash and keeps drafts and turns with their provider', async ({ page }) => {
  const errors = await open(page);
  const providers = [{ id: 'codex', enabled: true }, { id: 'deepseek', enabled: true }];
  const requests = [];
  await page.route('**/copilot/**', route => {
    const request = route.request();
    const data = request.postDataJSON();
    if (request.url().endsWith('/models')) {
      const provider = data?.provider ?? 'codex';
      const model = provider === 'deepseek' ? { id: 'deepseek-flash', name: 'Flash' } : { id: 'sample', name: 'Sample' };
      return route.fulfill({ json: { provider, providers, models: [{ ...model, efforts: [] }] } });
    }
    requests.push(data);
    return route.fulfill({ contentType: 'application/x-ndjson', body: '{"type":"start"}\n{"type":"text","text":"Siap."}\n{"type":"done"}\n' });
  });
  await page.locator('[data-panel=copilot]').click();
  const panel = page.locator('#ws-copilot');
  const input = panel.locator('textarea');
  const select = async name => {
    await panel.locator('.ws-provider').click();
    await page.getByRole('menuitemradio', { name, exact: true }).click();
    await expect(panel.locator('.ws-provider')).toHaveText(name);
  };
  await input.fill('Draf lokal');
  await select('DeepSeek');
  await expect(input).toHaveValue('');
  await expect(panel.getByText('Flash', { exact: true })).toBeVisible();
  await input.fill('Uji Flash');
  await input.press('Enter');
  await expect(panel.locator('.ws-turn')).toHaveAttribute('aria-busy', 'false');
  expect(requests).toMatchObject([{ provider: 'deepseek', model: 'deepseek-flash', question: 'Uji Flash' }]);
  await select('OpenAI');
  await expect(input).toHaveValue('Draf lokal');
  await expect(panel.locator('.ws-turn')).toHaveCount(0);
  await select('DeepSeek');
  await expect(panel.locator('.ws-turn')).toContainText('Siap.');
  expect(errors).toEqual([]);
});

test('Copilot shows the actual navigation, folds long runs and keeps rejected steps accessible', async ({ page }) => {
  const errors = await open(page);
  const show = (layout) => ({ type: 'call', name: 'show', args: { screen: { layout } } });
  let layouts = ['mpr', 'volume', 'mpr'];
  const panel = await openCopilot(page, () => layouts.map(show));
  const send = async (question) => {
    await panel.locator('textarea').fill(question);
    await panel.locator('textarea').press('Enter');
    const turn = panel.locator('.ws-turn').filter({ hasText: question });
    await expect(turn).toHaveAttribute('aria-busy', 'false');
    return turn.locator('.ws-trail');
  };
  const trail = await send('Buka 3D dan kembali.');
  await expect(trail.locator('summary')).toContainText('3 langkah');
  await expect(trail.locator('ol')).toBeHidden();
  await expect(panel.getByText('Selesai.', { exact: true })).toBeVisible();
  await trail.locator('summary').press('Enter');
  await expect(trail.locator('ol')).toBeVisible();
  await expect(trail.locator('.ws-step-title')).toHaveText(['Menampilkan MPR', 'Beralih ke Volume 3D', 'Kembali ke MPR']);
  await page.keyboard.press('Space');
  await expect(trail.locator('ol')).toBeHidden();
  layouts = ['mpr', 'volume', 'mpr', 'volume', 'mpr'];
  const long = await send('Urutan panjang.');
  await expect(long.locator('ol')).toBeHidden();
  await long.locator('summary').click();
  await expect(long.locator('.ws-step-title')).toHaveCount(5);
  layouts = ['unknown', 'mpr'];
  const recovered = await send('Coba lagi.');
  await expect(recovered.locator('summary').first()).toContainText('1 ditolak');
  await recovered.locator('summary').first().click();
  await recovered.locator('.ws-step-error summary').press('Space');
  await expect(recovered.locator('.ws-step-error p')).toBeVisible();
  await expect(recovered.locator('.ws-step-error p')).toBeInViewport();
  await expect(recovered.locator('.ws-step-title').last()).toContainText('Menampilkan MPR');
  expect(errors).toEqual([]);
});

test('the drawing hotspot follows the image and yields to keyboard, pan and refused surfaces', async ({ page }) => {
  const errors = await open(page);
  const axial = page.locator('[data-surface=axial]');
  const zone = axial.locator('.ws-draw-zone');
  await expect(zone).toHaveCount(0);
  await page.locator('[data-tool=distance] .ws-cell').click();
  await expect(zone).toBeVisible();
  const cursorAt = (x) => axial.evaluate((el, position) => {
    const box = el.getBoundingClientRect();
    return getComputedStyle(document.elementFromPoint(box.x + box.width * position, box.y + box.height / 2)).cursor;
  }, x);
  const aim = axial.locator('.ws-pointer-aim');
  const bounds = await axial.boundingBox();
  const x = Math.round(bounds.x + bounds.width / 2 + 22);
  const y = Math.round(bounds.y + bounds.height / 2 - 25);
  await page.mouse.move(x, y);
  await expect(aim).toBeVisible();
  const mark = await aim.boundingBox();
  expect(mark.x + mark.width / 2).toBeCloseTo(x);
  expect(mark.y + mark.height / 2).toBeCloseTo(y);
  expect(await cursorAt(0.5)).toBe('none');
  if (process.env.WORKSTATION_SCREENSHOTS) await axial.screenshot({ path: process.env.WORKSTATION_SCREENSHOTS + '/aim-pointer.png' });
  await page.mouse.move(bounds.x + 8, y);
  await expect(aim).toBeHidden();
  expect(await cursorAt(0.05)).toBe('not-allowed');
  await page.keyboard.down('Space');
  await expect(zone).toHaveCount(0);
  expect(await cursorAt(0.5)).toBe('grab');
  await page.keyboard.up('Space');
  await expect(zone).toBeVisible();
  await axial.focus();
  if (!await axial.locator('.ws-aim:not(.ws-pointer-aim)').count()) await page.keyboard.press('Enter');
  await expect(axial.locator('.ws-aim:not(.ws-pointer-aim)')).toBeVisible();
  await expect(zone).toHaveCount(0);
  await axial.hover();
  await expect(zone).toBeVisible();
  const before = await zone.boundingBox();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await zone.boundingBox()).width).toBeGreaterThan(before.width);
  await page.locator('[data-tool=implant] .ws-cell').click();
  await expect(zone).toHaveCount(0);
  await expect(axial).toHaveCSS('cursor', 'not-allowed');
  await expect(page.getByRole('radio', { name: /panoramik/ })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.ws-draw-zone')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Copilot aims on a draft without taking over the user tool or intercepting clicks', async ({ page }) => {
  const errors = await open(page, 'flat');
  const panel = await openCopilot(page, () => [
    { type: 'call', name: 'look', args: { view: 'photo' } },
    { type: 'call', name: 'draw', args: { kind: 'distance', picture: 'p1', points: [[400, 550], [800, 650]] } },
  ]);
  await panel.locator('textarea').fill('Uji draf lokal');
  await panel.locator('textarea').press('Enter');
  await expect(page.locator('.ws-hand-aim')).toBeVisible();
  await expect(page.locator('.ws-hand')).toHaveCSS('pointer-events', 'none');
  await expect(page.locator('[data-tool=select] .ws-cell')).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('.ws-turn')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.ws-hand')).toHaveCount(0);
  await expect(page.locator('.ws-proposed .ws-mark').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('empty results actions align and reflow as the panel is resized', async ({ page }) => {
  const errors = await open(page);
  await page.keyboard.press('2');
  await page.locator('[data-panel=case]').click();
  const panel = page.locator('#ws-panel');
  const measure = panel.getByRole('button', { name: 'Ukur jarak' });
  const plan = panel.getByRole('button', { name: 'Tempatkan implan' });
  await expect(plan).toBeVisible();
  const bounds = async () => {
    const [a, b] = await Promise.all([measure.boundingBox(), plan.boundingBox()]);
    expect(a.height).toBe(b.height);
    expect(a.width).toBe(b.width);
    expect(await panel.locator('.ws-panel-body').evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    return [a, b];
  };
  const [first, second] = await bounds();
  expect(first.x).toBe(second.x);
  expect(first.y + first.height).toBeLessThan(second.y);
  await panel.getByRole('button', { name: 'Perlebar' }).click();
  const [left, right] = await bounds();
  expect(left.y).toBe(right.y);
  expect(left.x + left.width).toBeLessThan(right.x);
  await plan.click();
  await expect(page.locator('[data-tool=implant] .ws-cell')).toHaveAttribute('aria-pressed', 'true');
  await measure.click();
  await expect(page.locator('[data-tool=distance] .ws-cell')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('focus results from comprehensive analysis', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = await open(page);
  const panel = await openCopilot(page, () => [
    { type: 'call', name: 'look', args: { view: 'axial' } },
    { type: 'call', name: 'draw', args: { kind: 'arrow', picture: 'p1', note: 'Titik tepi', points: [[1000, 520], [1140, 570]] } },
    { type: 'call', name: 'draw', args: { kind: 'distance', picture: 'p1', note: 'Garis tengah', points: [[410, 600], [790, 600]] } },
    { type: 'call', name: 'look', args: { view: 'cut', line: { picture: 'p1', from: [330, 330], to: [870, 870] } } },
    { type: 'call', name: 'draw', args: { kind: 'arrow', picture: 'p2', note: 'Titik oblik', points: [[320, 400], [690, 700]] } },
    { type: 'call', name: 'look', args: { view: 'sagittal' } },
    { type: 'call', name: 'draw', args: { kind: 'arrow', picture: 'p3', note: 'Titik kedua', points: [[760, 720], [690, 700]] } },
  ]);
  await panel.locator('.ws-talk-start button').first().click();
  await expect(panel.locator('.ws-turn')).toHaveAttribute('aria-busy', 'false');
  await panel.locator('.ws-review-group summary').click();
  const oblique = page.locator('[data-surface=oblique]');
  await panel.locator('.ws-draft-main').filter({ hasText: 'Titik oblik' }).click();
  await expect(oblique.locator('.ws-proposed .is-selected .ws-mark').first()).toBeVisible();
  await panel.locator('.ws-drafts-all button').last().click();
  await page.locator('[data-panel=case]').click();
  const rows = page.locator('.ws-results .ws-row-main');
  await expect(rows).toHaveCount(4);
  const row = (name) => rows.filter({ hasText: name });
  const clear = async (surface) => {
    const pane = page.locator(`[data-surface="${surface}"]`);
    await expect(pane.locator('.is-selected .ws-label rect')).toBeVisible();
    await expect(page.locator('.ws-bar')).toBeVisible();
    await expect.poll(() => pane.evaluate((node) => {
      const bar = node.closest('.ws-stage').querySelector('.ws-bar').getBoundingClientRect();
      const bounds = node.getBoundingClientRect();
      const parts = node.querySelectorAll('.is-selected :is(.ws-hit, .ws-label rect)');
      return parts.length > 1 && [...parts].every((part) => {
        const r = part.getBoundingClientRect();
        const inside = r.left >= bounds.left && r.right <= bounds.right && r.top >= bounds.top && r.bottom <= bounds.bottom;
        return inside && (r.right < bar.left || r.left > bar.right || r.bottom < bar.top || r.top > bar.bottom);
      });
    })).toBe(true);
  };
  await row('Garis tengah').click();
  await clear('axial');
  await clear('coronal');
  const released = async () => {
    await expect(page.locator('.ws-bar')).toHaveCount(0);
    await expect(page.locator('.ws-results .is-selected, .ws-overlay .is-selected')).toHaveCount(0);
    await expect(oblique).toHaveCount(0);
    await expect(rows).toHaveCount(4);
  };
  await page.locator('.ws-layout-picker').click();
  await page.getByRole('menuitemradio', { name: 'Volume 3D' }).click();
  await expect(page.locator('.ws-stage .is-volume')).toBeVisible();
  await released();
  await row('Garis tengah').click();
  await clear('axial');
  // Move the toolbar onto the second projection. The saved preference must yield to the mark.
  const grip = page.locator('.ws-bar .ws-grip');
  const start = await grip.boundingBox();
  const target = await page.locator('[data-surface=coronal] .is-selected .ws-label rect').boundingBox();
  await page.mouse.move(start.x + 5, start.y + 5);
  await page.mouse.down();
  await page.mouse.move(target.x - 20, target.y);
  await page.mouse.up();
  await clear('coronal');
  await row('Titik oblik').click();
  await clear('oblique');
  if (process.env.WORKSTATION_SCREENSHOTS) await page.screenshot({ path: process.env.WORKSTATION_SCREENSHOTS + '/review-oblique.png' });
  await oblique.locator('.ws-pane-tools button').click();
  await expect(page.locator('.ws-stage .ws-pane')).toHaveCount(1);
  await row('Titik kedua').click();
  await expect(oblique).toHaveCount(0);
  await expect(page.locator('.ws-stage .is-volume')).toBeVisible();
  await clear('sagittal');
  await row('Titik tepi').click();
  await clear('axial');
  await page.locator('.ws-results .is-selected .ws-row-acts button').first().click();
  await page.getByRole('button', { name: 'Anotasi dan rencana', exact: true }).click();
  await expect(page.locator('.ws-overlay .is-selected')).toHaveCount(0);
  await row('Titik tepi').press('Enter');
  await clear('axial');
  for (const width of [1024, 768]) {
    await page.setViewportSize({ width, height: 768 });
    await row('Titik oblik').click();
    await clear('oblique');
    const bar = page.locator('.ws-bar');
    if (process.env.WORKSTATION_SCREENSHOTS) await page.screenshot({ path: process.env.WORKSTATION_SCREENSHOTS + '/review-' + width + '.png' });
    await expect.poll(() => bar.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    if (width === 1024) await row('Titik oblik').click();
    else await bar.getByRole('button', { name: 'Lepas pilihan' }).click();
    await released();
  }
  await row('Titik oblik').press('Enter');
  await clear('oblique');
  await page.keyboard.press('Escape');
  await released();
  expect(errors).toEqual([]);
});

test('panel grips resize and reset both inspectors by pointer and keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 900 });
  const errors = await open(page);
  await openCopilot(page, () => []);
  await page.locator('[data-panel=case]').click();
  for (const id of ['ws-panel', 'ws-copilot']) {
    const edge = page.locator(`.ws-edge[aria-controls="${id}"]`);
    const panel = page.locator('#' + id);
    const width = () => panel.evaluate((el) => el.offsetWidth);
    const initial = await width();
    await expect(edge).toHaveAttribute('aria-valuenow', String(initial));
    await edge.hover();
    const tip = page.getByRole('tooltip');
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('Klik dua kali');
    if (process.env.WORKSTATION_SCREENSHOTS) await page.screenshot({ path: process.env.WORKSTATION_SCREENSHOTS + '/' + id + '-grip.png' });
    const box = await edge.boundingBox();
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 42, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect.poll(width).toBe(initial + 42);
    await edge.dblclick();
    await expect.poll(width).toBe(initial);
    await edge.focus();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(width).toBe(initial + 16);
    await page.keyboard.press('Enter');
    await expect.poll(width).toBe(initial);
  }
  expect(errors).toEqual([]);
});
