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

test('Simulated Multi-Device: Concurrent 409 Conflict, UI Revocation, Direct Share Preservation, and Session Switching', async ({ browser, request }) => {
  const tag = Date.now();
  const owner = await registerAndLogin(request, `e2e-md-own-${tag}@xcore.test`, `Dr. Owner MD ${tag}`);
  const rec = await registerAndLogin(request, `e2e-md-rec-${tag}@xcore.test`, `Dr. Rec MD ${tag}`);
  const out = await registerAndLogin(request, `e2e-md-out-${tag}@xcore.test`, `Dr. Out MD ${tag}`);

  const patId = parseInt(psql(`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${owner.id}, 'MD Patient ${tag}') RETURNING id;`), 10);
  const studyId = parseInt(psql(`INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status) VALUES (${patId}, ${owner.id}, CURRENT_DATE, 'MD CBCT ${tag}', 'CBCT', 'e2e_md_${tag}', 'ready') RETURNING id;`), 10);
  const caseId = psql(`INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status) VALUES (gen_random_uuid(), ${patId}, ${owner.id}, 'MD Case ${tag}', 'FINALIZED') RETURNING id;`).split(/\r?\n/)[0].trim();
  psql(`INSERT INTO xcore_analysis_case_items (id, case_id, study_id, series_uid, source_instance_key, viewer_type, radiograph_type, display_order) VALUES (gen_random_uuid(), '${caseId}', ${studyId}, 'series_1', 'series:series_1:legacy', '3d', 'OTHER', 0);`);

  // T121-T131: Simulated Device A & Device B concurrent save on version 0
  const [rA, rB] = await Promise.all([
    request.put(`${API_BASE}/x-core/studies/${studyId}/implant-plan`, {
      headers: { Authorization: `Bearer ${owner.token}` },
      data: { seriesUid: 'series_1', expectedVersion: 0, implants: [{ id: 'devA', toothNumber: '36' }], nerveCanals: [] },
    }),
    request.put(`${API_BASE}/x-core/studies/${studyId}/implant-plan`, {
      headers: { Authorization: `Bearer ${owner.token}` },
      data: { seriesUid: 'series_1', expectedVersion: 0, implants: [{ id: 'devB', toothNumber: '46' }], nerveCanals: [] },
    }),
  ]);
  const statuses = [rA.status(), rB.status()].sort();
  expect(statuses).toEqual([200, 409]);

  // T145-T154: Owner shares case via UI, Recipient opens, Owner revokes via UI
  const devACtx = await browser.newContext();
  const devAPage = await devACtx.newPage();
  await loginViaUi(devAPage, owner.email, owner.password);
  await devAPage.getByRole('button', { name: /Analysis Cases/i }).click();
  await devAPage.getByText(`MD Case ${tag}`).first().click();
  await devAPage.getByRole('button', { name: /Share Complete Case/i }).click();
  await devAPage.getByPlaceholder(/Email dokter penerima/i).fill(rec.email);
  await devAPage.getByRole('button', { name: /^Bagikan$/i }).click();
  await expect(devAPage.getByText(rec.email)).toBeVisible();

  // Grant independent direct study share too, then revoke case share via UI
  const directRes = await request.post(`${API_BASE}/x-core/studies/${studyId}/share`, {
    headers: { Authorization: `Bearer ${owner.token}` },
    data: { email: rec.email },
  });
  expect(directRes.status()).toBe(200);

  await devAPage.getByRole('button', { name: /^Revoke$/i }).first().click();
  await expect(devAPage.getByText(/Belum ada dokter penerima aktif/i)).toBeVisible();

  // Recipient loses case access, but retains direct study + implant plan access
  const recCaseAfterRevoke = await request.get(`${API_BASE}/x-core/analysis-cases/${caseId}`, {
    headers: { Authorization: `Bearer ${rec.token}` },
  });
  expect(recCaseAfterRevoke.status()).toBe(403);
  const recPlanAfterRevoke = await request.get(`${API_BASE}/x-core/studies/${studyId}/implant-plan?seriesUid=series_1`, {
    headers: { Authorization: `Bearer ${rec.token}` },
  });
  expect(recPlanAfterRevoke.status()).toBe(200);

  // T169-T172: Session switching on same browser context (Recipient -> Outsider)
  const sharedCtx = await browser.newContext();
  const sharedPage = await sharedCtx.newPage();
  await loginViaUi(sharedPage, rec.email, rec.password);
  await sharedPage.getByRole('button', { name: new RegExp(`Dr\\. Rec MD ${tag}`) }).click();
  await sharedPage.getByRole('button', { name: /Logout|Sign Out|Keluar/i }).click();
  await sharedPage.waitForURL((url) => url.pathname.includes('/login'), { timeout: 10_000 });

  await loginViaUi(sharedPage, out.email, out.password);
  const outPlan = await request.get(`${API_BASE}/x-core/studies/${studyId}/implant-plan?seriesUid=series_1`, {
    headers: { Authorization: `Bearer ${out.token}` },
  });
  expect(outPlan.status()).toBe(403);

  await devACtx.close();
  await sharedCtx.close();
});
