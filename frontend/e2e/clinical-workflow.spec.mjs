import { uploadPhantom } from './phantom.mjs';
import { openVolume, waitForSave, place } from './viewer.mjs';
import { test, expect } from '@playwright/test';
import { API_BASE, psql, runId } from './fixtures.mjs';

async function registerAndLogin(request, email, fullName) {
  const password = 'Password123!';
  const reg = await request.post(`${API_BASE}/auth/register`, {
    data: { email, password, full_name: fullName },
  });
  expect(reg.status()).toBe(201);
  const regJson = await reg.json();
  return { id: regJson.user.id, email, password, token: regJson.accessToken };
}

async function loginViaUi(page, email, password) {
  await page.goto('/login');
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"], input[name="password"]').first().fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 15_000 });
}

test('Clinical Workflow: Implant & Nerve Persistence, Share Complete Case UI, and 4-Way Authorization Matrix', async ({ browser, request }) => {
  test.setTimeout(1_200_000);
  const tag = runId();
  const rad = await registerAndLogin(request, `e2e-rad-${tag}@xcore.test`, `Dr. Rad E2E ${tag}`);
  const rec = await registerAndLogin(request, `e2e-rec-${tag}@xcore.test`, `Dr. Rec E2E ${tag}`);

  const patId = parseInt(psql`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${rad.id}, ${'Clinical Patient ' + tag}) RETURNING id;`, 10);
  const { studyId, uid } = await uploadPhantom(request, rad, patId);

  // T103-T105: Radiologist shares complete case via UI in AnalysisCaseWorkspace
  const radCtx = await browser.newContext();
  const radPage = await radCtx.newPage();
  await loginViaUi(radPage, rad.email, rad.password);
  await expect(radPage.getByRole('heading', { name: 'Clinical Patient ' + tag })).toBeVisible();
  await radPage.getByRole('button', { name: /Analysis Cases/i }).click();
  const source = radPage.getByLabel('Studi / series');
  await source.selectOption({ index: 1 });
  const creation = radPage.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/analysis-cases'));
  await radPage.getByRole('button', { name: 'Buat kasus', exact: true }).click();
  const created = await creation;
  expect(created.status(), created.ok() ? '' : await created.text()).toBe(201);
  const { id: caseId, title, items } = (await created.json()).case;
  expect(Number(items[0].study_id)).toBe(studyId);
  expect(items[0].series_uid).toBe(uid);
  await radCtx.close();
  const owner = await browser.newContext({ viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 0.6 });
  const page = await owner.newPage();
  page.setDefaultTimeout(240_000);
  page.on("pageerror", error => console.error(error.name, error.message));
  await loginViaUi(page, rad.email, rad.password);
  const canvas = await openVolume(page, 'Clinical Patient ' + tag, uid);
  await page.getByRole('button', { name: 'Virtual implant planner' }).click({ timeout: 240_000 });
  const first = await place(page, canvas, studyId, 1, 0.47);
  expect(first.seriesUid).toBe(uid);
  await place(page, canvas, studyId, 2, 0.53);
  await page.getByRole('button', { name: /Nerve Canal .*tracing panel/ }).click();
  await page.getByRole('button', { name: /^Trace / }).first().click();
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  const traced = waitForSave(page, studyId, plan => plan.nerveCanals.some(c => c.points.length >= 3));
  for (const x of [0.46, 0.50, 0.54]) await page.mouse.click(box.x + x * box.width, box.y + 0.53 * box.height);
  await page.keyboard.press('Enter');
  const saved = await traced;
  expect(saved.status()).toBe(200);
  const canonical = await saved.json();
  expect(canonical.implants).toHaveLength(2);
  expect(canonical.nerveCanals.some(c => c.points.length === 3)).toBeTruthy();
  await owner.close();

  const fresh = await browser.newContext();
  const freshPage = await fresh.newPage();
  await loginViaUi(freshPage, rad.email, rad.password);
  await freshPage.getByRole('button', { name: /Analysis Cases/i }).click();
  await freshPage.getByText(title).first().click();
  const shareBtn = freshPage.getByRole('button', { name: /Share Complete Case/i });
  await expect(shareBtn).toBeVisible({ timeout: 15_000 });
  await shareBtn.click();
  await freshPage.getByPlaceholder(/Email dokter penerima/i).fill(rec.email);
  await freshPage.getByRole('button', { name: /^Bagikan$/i }).click();
  await expect(freshPage.getByText(rec.email, { exact: true })).toBeVisible();
  await fresh.close();

  // T106-T116: Recipient logs in on independent context, sees Shared With Me (Read-Only), and verifies exact geometry
  const recCtx = await browser.newContext();
  const recPage = await recCtx.newPage();
  await loginViaUi(recPage, rec.email, rec.password);
  await recPage.getByRole('button', { name: /Analysis Cases/i }).click();
  await recPage.getByText(title).first().click();
  await expect(recPage.getByText(/Shared With Me \(Read-Only\)/i)).toBeVisible({ timeout: 15_000 });

  // Verify exact implant & nerve geometry from server
  const recPlanRes = await request.get(`${API_BASE}/x-core/studies/${studyId}/implant-plan?seriesUid=${uid}`, {
    headers: { Authorization: `Bearer ${rec.token}` },
  });
  expect(recPlanRes.status()).toBe(200);
  const recPlan = await recPlanRes.json();
  expect(recPlan.readOnly).toBe(true);
  expect(recPlan.implants).toEqual(canonical.implants);
  expect(recPlan.nerveCanals).toEqual(canonical.nerveCanals);

  // T117-T120: 4-way Authorization Matrix via API
  for (const [incImp, incRep] of [[true, true], [true, false], [false, true], [false, false]]) {
    const upd = await request.post(`${API_BASE}/x-core/analysis-cases/${caseId}/shares`, {
      headers: { Authorization: `Bearer ${rad.token}` },
      data: { email: rec.email, includeImplantPlan: incImp, includeReports: incRep },
    });
    expect(upd.status()).toBe(201);

    const pRes = await request.get(`${API_BASE}/x-core/studies/${studyId}/implant-plan?seriesUid=${uid}`, {
      headers: { Authorization: `Bearer ${rec.token}` },
    });
    expect(pRes.status()).toBe(incImp ? 200 : 403);

    const rRes = await request.get(`${API_BASE}/x-core/analysis-cases/${caseId}/reports`, {
      headers: { Authorization: `Bearer ${rec.token}` },
    });
    expect(rRes.status()).toBe(incRep ? 200 : 403);
  }

  await recCtx.close();
});

test('Clinical PDF: capture a synthetic slice and enforce report permission on the PDF bytes', async ({ browser, request }) => {
  const tag = runId();
  const rad = await registerAndLogin(request, `e2e-rad-${tag}@xcore.test`, `Dr. Rad E2E ${tag}`);
  const rec = await registerAndLogin(request, `e2e-rec-${tag}@xcore.test`, `Dr. Rec E2E ${tag}`);

  const patId = parseInt(psql`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${rad.id}, ${'Clinical Patient ' + tag}) RETURNING id;`, 10);
  const { studyId, uid } = await uploadPhantom(request, rad, patId);

  // T103-T105: Radiologist shares complete case via UI in AnalysisCaseWorkspace
  const radCtx = await browser.newContext();
  const radPage = await radCtx.newPage();
  await loginViaUi(radPage, rad.email, rad.password);
  await expect(radPage.getByRole('heading', { name: 'Clinical Patient ' + tag })).toBeVisible();
  await radPage.getByRole('button', { name: /Analysis Cases/i }).click();
  const source = radPage.getByLabel('Studi / series');
  await source.selectOption({ index: 1 });
  const creation = radPage.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/analysis-cases'));
  await radPage.getByRole('button', { name: 'Buat kasus', exact: true }).click();
  const created = await creation;
  expect(created.status(), created.ok() ? '' : await created.text()).toBe(201);
  const { id: caseId, title, items } = (await created.json()).case;
  expect(Number(items[0].study_id)).toBe(studyId);
  expect(items[0].series_uid).toBe(uid);

  await radPage.getByRole('button', { name: /Buka di Viewer/ }).click();
  await expect(radPage.getByText(/MPR Slice Viewer/)).toBeVisible();
  await expect(radPage.locator('canvas').first()).toBeVisible();
  await radPage.getByRole('button', { name: 'Simpan Gambar Laporan' }).click();
  await expect(radPage.getByText('Siap untuk laporan')).toBeVisible();
  await radPage.getByRole('button', { name: 'Back to case' }).click();
  await radPage.getByText(title, { exact: true }).first().click();
  await radPage.getByRole('button', { name: 'Buat Laporan PDF' }).click();
  await expect(radPage.getByText(/PDF versi 1 berhasil/)).toBeVisible();
  const pdf = radPage.waitForResponse(r => r.url().endsWith('/pdf'));
  await radPage.getByRole('button', { name: /Versi 1 .*DRAFT/ }).click();
  const report = await pdf;
  expect(report.status()).toBe(200);
  // The page has already read this answer, and the browser does not keep a copy for the test.
  const bytes = await (await request.get(report.url(), { headers: { Authorization: 'Bearer ' + rad.token } })).body();
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.subarray(-64).toString()).toContain('%%EOF');
  for (const [includeImplantPlan, includeReports] of [[true,true], [true,false], [false,true], [false,false]]) {
    const changed = await request.post(API_BASE + '/x-core/analysis-cases/' + caseId + '/shares', {
      headers: { Authorization: 'Bearer ' + rad.token },
      data: { email: rec.email, includeImplantPlan, includeReports },
    });
    expect(changed.status()).toBe(201);
    const result = await request.get(report.url(), { headers: { Authorization: 'Bearer ' + rec.token } });
    expect(result.status()).toBe(includeReports ? 200 : 403);
    if (includeReports) expect((await result.body()).equals(bytes)).toBeTruthy();
  }
  await radCtx.close();
});
