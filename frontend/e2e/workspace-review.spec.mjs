import { test, expect } from '@playwright/test';
import { uploadPhantom } from './phantom.mjs';
import { API_BASE, psql, runId } from './fixtures.mjs';
import { toStoredPlan } from '../src/pages/dentist-portal/x-core/workspace/state/plan.mjs';
async function account(request, email, fullName, student) {
  const password = 'Password123!';
  const id = (await (await request.post(`${API_BASE}/auth/register`, { data: { email, password, full_name: fullName } })).json()).user.id;
  if (student) psql`UPDATE xcore_users SET roles = ARRAY['student']::text[] WHERE id = ${id};`;
  const login = await (await request.post(`${API_BASE}/auth/login`, { data: { email, password } })).json();
  return { id, email, password, token: login.accessToken };
}
async function login(page, { email, password }) {
  await page.goto('/login');
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"], input[name="password"]').first().fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((url) => !url.pathname.includes('/login'));
}
// A student's work goes to the supervisor and back without either of them leaving the pictures.
test('Workspace review: send, ask for a revision, send again, approve', async ({ browser, request }) => {
  const tag = runId().slice(0, 8);
  const student = await account(request, `e2e-rv-stu-${tag}@xcore.test`, `Student ${tag}`, true);
  const dpjp = await account(request, `e2e-rv-dpjp-${tag}@xcore.test`, `Dr. DPJP ${tag}`, false);
  const patient = 'Synthetic Review Patient ' + tag;
  const patId = parseInt(psql`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${student.id}, ${patient}) RETURNING id;`, 10);
  const { studyId, uid } = await uploadPhantom(request, student, patId);
  const plan = toStoredPlan([{ id: 'i1', kind: 'implant', points: [[2, 2, 12], [2, 2, 2]], diameter: 4.1, length: 10, tooth: '36', label: '', locked: false }]);
  await request.put(`${API_BASE}/x-core/studies/${studyId}/implant-plan`, { headers: { Authorization: `Bearer ${student.token}` }, data: { series_uid: uid, ...plan, expected_version: 0 } });

  const page = await (await browser.newContext()).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push('student: ' + e.message));
  await login(page, student);
  const open = async () => {
    await page.goto('/');
    await page.getByRole('heading', { name: patient, exact: true }).click();
    await page.getByRole('button', { name: /Buka Viewer/ }).click();
    await expect(page.locator('.ws canvas').first()).toBeVisible({ timeout: 60_000 });
  };
  await open();
  const box = await page.locator('.ws canvas').first().boundingBox();
  await page.keyboard.press('d');
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.5);
  // A menu of the bar beside an object opens where it can be seen and pressed.
  await page.locator('[data-panel="case"]').click();
  if (!(await page.locator('.ws-row').count())) await page.locator('[data-panel="case"]').click();
  await page.locator('.ws-row-main', { hasText: 'Implan 36' }).click();
  await page.getByRole('button', { name: /^Mahkota dan abutment/ }).click();
  await expect(page.locator('.ws-menu')).toBeInViewport({ ratio: 1 });
  await page.mouse.click(...await page.locator('.ws-menu').getByText('Mahkota', { exact: true }).boundingBox().then((b) => [b.x + b.width / 2, b.y + b.height / 2]));
  await expect(page.getByRole('button', { name: 'Mahkota dan abutment: Mahkota' })).toBeVisible();
  const send = page.locator('.ws-submit');
  await expect(send).toHaveText('Kirim ke DPJP');
  await expect(send).toBeDisabled(); // still saving
  await expect(send).toBeEnabled({ timeout: 15_000 });
  await send.click();
  const modal = page.getByRole('dialog');
  await modal.getByRole('combobox').filter({ hasText: /Dr\. DPJP/ }).selectOption(String(dpjp.id));
  const before = await page.locator('.ws-row').count();
  await modal.locator('textarea').fill('mohon dicek d n i');
  expect(await page.locator('.ws-row').count()).toBe(before);
  await modal.getByRole('button', { name: /Submit|Kirim/ }).last().click();
  await expect(send).toHaveText('Menunggu DPJP');

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const review = await ctx.newPage(); review.on('pageerror', (e) => errors.push('dpjp: ' + e.message));
  await login(review, dpjp);
  await review.getByRole('button', { name: /Student Approval/i }).click();
  await review.getByRole('button', { name: /Inspect Read-Only/i }).first().click();
  await expect(review.getByText(/Clinical Tags/)).toBeVisible();
  // What the review page shows comes from the workspace's own records.
  await expect(review.getByText('Ø4.1 × L10.0 mm')).toBeVisible();
  await expect(review.getByText(/^Jarak 1, /)).toBeVisible();
  await expect(review.getByText(/Severity:/)).toHaveCount(0);
  for (const [mode, layout] of [['3d', '3D'], ['slice', 'Irisan'], ['linked', 'Irisan']]) {
    await review.goto(`/?studyId=${studyId}&seriesUid=${encodeURIComponent(uid)}&viewMode=${mode}&readOnly=1`);
    await expect(review.getByRole('radio', { name: layout, exact: true })).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
  }
  await review.locator('[data-panel="approval"]').click();
  await expect(review.getByRole('button', { name: 'Minta perbaikan' })).toBeDisabled();
  await review.getByLabel('Catatan untuk mahasiswa').fill('Geser implan 2 mm ke lingual.');
  await review.getByRole('button', { name: 'Minta perbaikan' }).click();
  await expect(review.locator('.ws-approval-state')).toContainText('Perlu perbaikan');

  await open();
  await expect(send).toHaveText('Kirim perbaikan');
  await page.locator('[data-panel="approval"]').click();
  await expect(page.locator('.ws-approval blockquote')).toHaveText('Geser implan 2 mm ke lingual.');
  await send.click();
  await page.getByRole('dialog').locator('form button[type="submit"], button[type="submit"]').last().click();
  await expect(send).toHaveText('Menunggu DPJP');

  await review.reload();
  await expect(review.locator('.ws canvas').first()).toBeVisible({ timeout: 60_000 });
  if (!(await review.locator('.ws-approval').count())) await review.locator('[data-panel="approval"]').click();
  await review.getByRole('button', { name: 'Setujui', exact: true }).click();
  await review.getByRole('button', { name: 'Ya, setujui' }).click();
  await expect(review.locator('.ws-approval-state')).toContainText('Disetujui DPJP');
  await expect(review.locator('.ws-approval blockquote')).toHaveCount(0);
  expect(errors).toEqual([]);
});
