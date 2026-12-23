import { test, expect } from '@playwright/test';
import { uploadPhantom } from './phantom.mjs';
import { API_BASE, psql, runId } from './fixtures.mjs';

// Two examinations of one patient beside each other. What is measured on either side is
// saved with the examination it was measured on, and never with the other one.
test('Workspace comparison: measure at both visits, see the difference, come back to it', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const tag = runId().slice(0, 8);
  const [email, password] = [`e2e-cmp-${tag}@xcore.test`, 'Password123!'];
  const { user } = await (await request.post(`${API_BASE}/auth/register`, { data: { email, password, full_name: `Dentist ${tag}` } })).json();
  const { accessToken: token } = await (await request.post(`${API_BASE}/auth/login`, { data: { email, password } })).json();
  const owner = { id: user.id, token };
  const patient = (name) => parseInt(psql`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${user.id}, ${name}) RETURNING id;`, 10);
  const [mine, stranger] = [patient(`Synthetic Compare Patient ${tag}`), patient(`Synthetic Other Patient ${tag}`)];
  const [older, newer, other] = [await uploadPhantom(request, owner, mine), await uploadPhantom(request, owner, mine), await uploadPhantom(request, owner, stranger)];
  psql`UPDATE imaging_studies SET study_date = '2024-01-15' WHERE id = ${older.studyId};`;
  psql`UPDATE imaging_studies SET study_date = '2025-03-20' WHERE id = ${newer.studyId};`;
  psql`UPDATE imaging_studies SET study_date = '2023-05-05' WHERE id = ${other.studyId};`;

  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/login');
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"], input[name="password"]').first().fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((url) => !url.pathname.includes('/login'));
  const open = async ({ studyId, uid }) => {
    await page.goto(`/?studyId=${studyId}&seriesUid=${encodeURIComponent(uid)}&viewMode=slice`);
    await expect(page.locator('[data-surface="axial"] canvas')).toBeVisible({ timeout: 60_000 });
  };
  const compare = page.getByRole('button', { name: 'Bandingkan', exact: true }).first();

  // Nobody else's scan is ever offered, and without a second one there is nothing to press.
  await open(other);
  await page.keyboard.press('5');
  await expect(page.locator('.ws-status')).toContainText('belum punya pemeriksaan lain');
  await expect(page.locator('.ws-top').getByRole('button', { name: 'Bandingkan' })).toHaveCount(0);

  await open(newer);
  await compare.click();
  const far = page.locator('[data-surface="there-axial"]');
  await expect(far.locator('canvas')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.ws-exam')).toHaveCount(1);
  await expect(far).toContainText('15 Jan 2024');
  await expect(page.locator('[data-surface="axial"]')).toContainText('20 Mar 2025');
  // Time runs downwards: the older examination is the upper one.
  const near = page.locator('[data-surface="axial"]');
  expect((await far.boundingBox()).y).toBeLessThan((await near.boundingBox()).y);

  const measure = async (pane, from, to) => {
    const box = await pane.boundingBox();
    await page.keyboard.press('d');
    await page.mouse.click(box.x + box.width * from, box.y + box.height * 0.45);
    await page.mouse.click(box.x + box.width * to, box.y + box.height * 0.45);
  };
  const saved = async ({ studyId }) => (await (await request.get(`${API_BASE}/x-core/studies/${studyId}/annotations`, { headers: { Authorization: `Bearer ${token}` } })).json());
  const lengths = async (study) => { const body = await saved(study); const list = Array.isArray(body) ? body : body.annotations; return list.filter((a) => a.metadata.measurement_kind === 'distance_slice').map((a) => a.metadata.distance_mm); };
  await measure(near, 0.44, 0.56);
  await measure(far, 0.42, 0.58);
  const change = page.locator('.ws-change');
  await expect(change).toHaveCount(1);
  await expect(change.locator('strong')).toHaveText(/^−\d+,\d mm$/); // shorter now than it was
  await expect(page.locator('.ws-save')).toHaveText('Tersimpan', { timeout: 15_000 });
  await expect.poll(async () => [(await lengths(older)).length, (await lengths(newer)).length]).toEqual([1, 1]);
  expect((await lengths(older))[0]).toBeGreaterThan((await lengths(newer))[0]);

  // One step back belongs to the side where the last one was made.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => [(await lengths(older)).length, (await lengths(newer)).length], { timeout: 15_000 }).toEqual([0, 1]);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await lengths(older)).length, { timeout: 15_000 }).toBe(1);

  // The report speaks of both, unless somebody leaves the other one out.
  await expect(page.locator('.ws-save')).toHaveText('Tersimpan', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Buat laporan', exact: true }).click();
  const table = page.locator('.ws-report-compared');
  await expect(table).toContainText('15 Jan 2024');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('.ws-report figcaption').filter({ hasText: '15 Jan 2024 (kiri) dan 20 Mar 2025 (kanan)' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Tanpa perbandingan' }).click();
  await expect(table).toHaveCount(0);
  await page.getByRole('button', { name: 'Bandingkan dengan 15 Jan 2024' }).click();
  await expect(table).toHaveCount(1);
  await page.getByRole('button', { name: 'Buat PDF' }).click();
  await expect(page.getByRole('link', { name: 'Buka PDF' })).toBeVisible({ timeout: 60_000 });
  const headers = { Authorization: `Bearer ${token}` };
  const { cases } = await (await request.get(`${API_BASE}/x-core/analysis-cases`, { headers })).json();
  const { comparison } = cases[0].clinical_data;
  expect([comparison.older, comparison.newer, comparison.study_id]).toEqual(['15 Jan 2024', '20 Mar 2025', older.studyId]);
  expect(comparison.rows).toHaveLength(1);
  expect(comparison.rows[0].change).toMatch(/^−\d+,\d mm$/);
  await page.keyboard.press('Escape');
  await page.locator('.ws-top').getByRole('button', { name: 'Bandingkan' }).click();
  await expect(far.locator('canvas')).toBeVisible({ timeout: 60_000 });

  await page.getByRole('radio', { name: 'Bertumpuk' }).click();
  await expect(far).toHaveCount(0);
  await expect(page.locator('.ws-legend')).toContainText('15 Jan 2024');
  await page.keyboard.press('1');
  await expect(page.locator('.is-comparison')).toHaveCount(0);

  // Opened by itself, the older examination shows what was measured while comparing.
  await open(older);
  await page.locator('[data-panel="case"]').click();
  if (!(await page.locator('.ws-row').count())) await page.locator('[data-panel="case"]').click();
  await expect(page.locator('.ws-row')).toHaveCount(1);
  expect(errors).toEqual([]);
});
