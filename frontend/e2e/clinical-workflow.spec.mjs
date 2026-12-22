import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';

const API_BASE = 'http://localhost:8080/api/v1';
const DB_URL = process.env.DATABASE_URL || 'postgres://xcore:xcore_dev_password@localhost:5433/xcore_phase8_test';

function psql(sql) {
  const bin = `${process.env.USERPROFILE}\\scoop\\apps\\postgresql\\current\\bin\\psql.exe`;
  return execFileSync(bin, [DB_URL, '-tAc', sql], { encoding: 'utf8' }).trim();
}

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
  const tag = Date.now();
  const rad = await registerAndLogin(request, `e2e-rad-${tag}@xcore.test`, `Dr. Rad E2E ${tag}`);
  const rec = await registerAndLogin(request, `e2e-rec-${tag}@xcore.test`, `Dr. Rec E2E ${tag}`);

  const patId = parseInt(psql(`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${rad.id}, 'Clinical Patient ${tag}') RETURNING id;`), 10);
  const studyId = parseInt(psql(`INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status) VALUES (${patId}, ${rad.id}, CURRENT_DATE, 'Clinical CBCT ${tag}', 'CBCT', 'e2e_clin_${tag}', 'ready') RETURNING id;`), 10);

  const caseId = psql(`INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status, conclusion) VALUES (gen_random_uuid(), ${patId}, ${rad.id}, 'Clinical Case ${tag}', 'FINALIZED', 'Ready') RETURNING id;`).split(/\r?\n/)[0].trim();
  psql(`INSERT INTO xcore_analysis_case_items (id, case_id, study_id, series_uid, source_instance_key, viewer_type, radiograph_type, display_order) VALUES (gen_random_uuid(), '${caseId}', ${studyId}, 'series_1', 'series:series_1:legacy', '3d', 'OTHER', 0);`);

  // Save canonical implant + nerve plan to server
  const canonicalImplant = { id: `imp-${tag}`, toothNumber: '36', diameterMm: 4.1, lengthMm: 10.0, position: [10.5, 20.25, 30.75] };
  const canonicalNerve = { id: 'ian-left', side: 'left', points: [[12.0, 22.0, 32.0], [14.0, 24.0, 34.0]] };
  const savePlan = await request.put(`${API_BASE}/x-core/studies/${studyId}/implant-plan`, {
    headers: { Authorization: `Bearer ${rad.token}` },
    data: { seriesUid: 'series_1', expectedVersion: 0, implants: [canonicalImplant], nerveCanals: [canonicalNerve] },
  });
  expect(savePlan.status()).toBe(200);

  // T103-T105: Radiologist shares complete case via UI in AnalysisCaseWorkspace
  const radCtx = await browser.newContext();
  const radPage = await radCtx.newPage();
  await loginViaUi(radPage, rad.email, rad.password);
  await radPage.getByRole('button', { name: /Analysis Cases/i }).click();
  await radPage.getByText(`Clinical Case ${tag}`).first().click();
  const shareBtn = radPage.getByRole('button', { name: /Share Complete Case/i });
  await expect(shareBtn).toBeVisible({ timeout: 15_000 });
  await shareBtn.click();
  await radPage.getByPlaceholder(/Email dokter penerima/i).fill(rec.email);
  await radPage.getByRole('button', { name: /^Bagikan$/i }).click();
  await expect(radPage.getByText(rec.email)).toBeVisible();
  await radCtx.close();

  // T106-T116: Recipient logs in on independent context, sees Shared With Me (Read-Only), and verifies exact geometry
  const recCtx = await browser.newContext();
  const recPage = await recCtx.newPage();
  await loginViaUi(recPage, rec.email, rec.password);
  await recPage.getByRole('button', { name: /Analysis Cases/i }).click();
  await recPage.getByText(`Clinical Case ${tag}`).first().click();
  await expect(recPage.getByText(/Shared With Me \(Read-Only\)/i)).toBeVisible({ timeout: 15_000 });

  // Verify exact implant & nerve geometry from server
  const recPlanRes = await request.get(`${API_BASE}/x-core/studies/${studyId}/implant-plan?seriesUid=series_1`, {
    headers: { Authorization: `Bearer ${rec.token}` },
  });
  expect(recPlanRes.status()).toBe(200);
  const recPlan = await recPlanRes.json();
  expect(recPlan.readOnly).toBe(true);
  expect(recPlan.implants[0]).toEqual(canonicalImplant);
  expect(recPlan.nerveCanals[0]).toEqual(canonicalNerve);

  // T117-T120: 4-way Authorization Matrix via API
  for (const [incImp, incRep] of [[true, true], [true, false], [false, true], [false, false]]) {
    const upd = await request.post(`${API_BASE}/x-core/analysis-cases/${caseId}/shares`, {
      headers: { Authorization: `Bearer ${rad.token}` },
      data: { email: rec.email, includeImplantPlan: incImp, includeReports: incRep },
    });
    expect(upd.status()).toBe(201);

    const pRes = await request.get(`${API_BASE}/x-core/studies/${studyId}/implant-plan?seriesUid=series_1`, {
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
