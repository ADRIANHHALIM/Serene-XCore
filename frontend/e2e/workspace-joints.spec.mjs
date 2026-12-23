import { test, expect } from '@playwright/test';
import { JAW_JOINTS, uploadPhantom } from './phantom.mjs';
import { API_BASE, psql, runId } from './fixtures.mjs';

// Both jaw joints on planes that follow each condyle: found, corrected, stored and reported.
test('Workspace jaw joints: find both, correct an axis, mark one by hand, put them in the report', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const tag = runId().slice(0, 8);
  const [email, password] = [`e2e-tmj-${tag}@xcore.test`, 'Password123!'];
  const { user } = await (await request.post(`${API_BASE}/auth/register`, { data: { email, password, full_name: `Dentist ${tag}` } })).json();
  const { accessToken: token } = await (await request.post(`${API_BASE}/auth/login`, { data: { email, password } })).json();
  const owner = { id: user.id, token };
  const patient = parseInt(psql`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${user.id}, ${`Synthetic Joint Patient ${tag}`}) RETURNING id;`, 10);
  const [jaw, ball] = [await uploadPhantom(request, owner, patient, JAW_JOINTS), await uploadPhantom(request, owner, patient)];

  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/login');
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"], input[name="password"]').first().fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((url) => !url.pathname.includes('/login'));
  const open = async ({ studyId, uid }) => {
    await page.goto(`/?studyId=${studyId}&seriesUid=${encodeURIComponent(uid)}&viewMode=slice`);
    await expect(page.locator('[data-surface="axial"] canvas')).toBeVisible({ timeout: 60_000 });
    await page.keyboard.press('6');
  };
  const find = page.getByRole('button', { name: 'Cari kedua sendi' });
  const rows = page.locator('.ws-row-main');
  const values = page.locator('.ws-row-main output');
  const saved = page.locator('.ws-save');

  // A scan without joints says so, and nothing is made up.
  await open(ball);
  await find.click();
  await expect(page.locator('.ws-status')).toContainText('Kedua sendi tidak ketemu', { timeout: 30_000 });
  await expect(find).toBeEnabled();

  await open(jaw);
  await find.click();
  for (const pane of ['jointRight', 'jointLeft', 'poleRight', 'poleLeft']) await expect(page.locator(`[data-surface="${pane}"] canvas`)).toBeVisible({ timeout: 30_000 });
  await expect(rows).toHaveText([/Sendi kanan/, /Sendi kiri/]);
  await expect(values).toHaveText([/^\d,\d\/2,\d\/\d,\d mm$/, /^\d,\d\/2,\d\/\d,\d mm$/]);
  await expect(saved).toHaveText('Tersimpan', { timeout: 15_000 });
  const stored = async () => { const body = await (await request.get(`${API_BASE}/x-core/studies/${jaw.studyId}/annotations`, { headers: { Authorization: `Bearer ${token}` } })).json(); return (Array.isArray(body) ? body : body.annotations).filter((a) => a.metadata.measurement_kind === 'jaw_joint'); };
  await expect.poll(async () => (await stored()).map(({ metadata: { joint } }) => joint.side).sort()).toEqual(['left', 'right']);
  expect((await stored()).every(({ metadata: { joint }, coordinates }) => joint.spaces.length === 3 && coordinates.world_points.length === 8 && !joint.checked)).toBe(true);

  // Opened again they are where they were.
  await open(jaw);
  await expect(rows).toHaveCount(2);
  const before = await values.allTextContents();

  // Turning the axis in the axial picture takes other slices and reads the spaces again.
  await rows.first().click();
  const poles = page.locator('[data-surface="axial"] .ws-joint.is-selected circle.ws-hit');
  await expect(poles).toHaveCount(2);
  const spots = await Promise.all([0, 1].map(async (i) => { const box = await poles.nth(i).boundingBox(); return [box.x + (box.width / 2), box.y + (box.height / 2)]; }));
  const turned = page.locator('[data-surface="axial"] .ws-joint.is-selected .ws-label');
  const degrees = await turned.textContent();
  await page.mouse.move(...spots[0]);
  await page.mouse.down();
  await page.mouse.move(spots[0][0], spots[0][1] - 14, { steps: 5 });
  await page.mouse.up();
  await expect(turned).not.toHaveText(degrees);
  await expect(values.first()).toHaveText(/\d,\d mm$/);
  await page.keyboard.press('Control+z');
  await expect(values).toHaveText(before);

  // Somebody has looked at it: one open matter less.
  await expect(page.locator('.ws-row[data-matter]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Sumbu dan celahnya sudah kulihat di irisan' }).click();
  await expect(page.locator('.ws-row[data-matter]')).toHaveCount(1);

  // Taken away, and brought back with one click on the condyle itself.
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('[data-surface="jointRight"]')).toContainText('Belum ditandai');
  await page.keyboard.press('c');
  const axial = await page.locator('[data-surface="axial"]').boundingBox();
  await page.mouse.click(axial.x + (axial.width / 2), axial.y + (axial.height / 2));
  await expect(page.locator('.ws-status')).toContainText('Kepala sendi tidak dikenali di titik itu', { timeout: 15_000 });
  await page.mouse.click((spots[0][0] + spots[1][0]) / 2, (spots[0][1] + spots[1][1]) / 2);
  await expect(rows).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.ws-bar')).toContainText('Depan');

  // A shape nothing recognises is marked by its two poles.
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(1);
  await page.keyboard.press('c');
  await page.keyboard.press('c');
  await page.mouse.click(...spots[0]);
  await page.mouse.click(...spots[1]);
  await expect(rows).toHaveCount(2);
  await expect(values.first()).toHaveText(/\d,\d mm$/, { timeout: 15_000 });

  await expect(saved).toHaveText('Tersimpan', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Buat laporan', exact: true }).click();
  await expect(page.locator('.ws-report tbody')).toContainText('Sendi rahang kanan');
  await expect(page.locator('.ws-report tbody')).toContainText(/Celah depan \d,\d mm, atas 2,\d mm, belakang \d,\d mm/);
  await expect(page.locator('.ws-report figcaption').filter({ hasText: 'Sendi rahang kanan (kiri gambar)' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByRole('link', { name: 'Buka PDF' })).toBeVisible({ timeout: 60_000 });
  expect(errors).toEqual([]);
});
