import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';

const API_BASE = 'http://localhost:8080/api/v1';
const DB_URL = process.env.DATABASE_URL || 'postgres://xcore:xcore_dev_password@localhost:5433/xcore_phase8_test';

function psql(sql) {
  const bin = `${process.env.USERPROFILE}\\scoop\\apps\\postgresql\\current\\bin\\psql.exe`;
  return execFileSync(bin, [DB_URL, '-tAc', sql], { encoding: 'utf8' }).trim();
}

async function registerAndLoginApi(request, email, fullName, role = 'dentist') {
  const password = 'Password123!';
  const reg = await request.post(`${API_BASE}/auth/register`, {
    data: { email, password, full_name: fullName },
  });
  expect(reg.status()).toBe(201);
  const regJson = await reg.json();
  const userId = regJson.user.id;
  if (role === 'student') {
    psql(`UPDATE xcore_users SET roles = ARRAY['student']::text[] WHERE id = ${userId};`);
  }
  const login = await request.post(`${API_BASE}/auth/login`, {
    data: { email, password },
  });
  expect(login.status()).toBe(200);
  const loginJson = await login.json();
  return { id: userId, email, password, token: loginJson.accessToken };
}

async function loginViaUi(page, email, password) {
  await page.goto('/login');
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"], input[name="password"]').first().fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 15_000 });
}

test('Academic Workflow: Student -> DPJP Review -> Revision -> Resubmit -> Approval -> Final Lock', async ({ browser, request }) => {
  const tag = Date.now();
  const student = await registerAndLoginApi(request, `e2e-stu-${tag}@xcore.test`, `Student E2E ${tag}`, 'student');
  const dpjp = await registerAndLoginApi(request, `e2e-dpjp-${tag}@xcore.test`, `Dr. DPJP E2E ${tag}`, 'dentist');
  const outsider = await registerAndLoginApi(request, `e2e-out-${tag}@xcore.test`, `Dr. Outsider E2E ${tag}`, 'dentist');

  // Seed synthetic patient, study, and analysis case for student
  const patId = parseInt(psql(`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${student.id}, 'Synthetic Academic Patient ${tag}') RETURNING id;`), 10);
  const studyId = parseInt(psql(`INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status) VALUES (${patId}, ${student.id}, CURRENT_DATE, 'Academic CBCT ${tag}', 'CBCT', 'e2e_acad_${tag}', 'ready') RETURNING id;`), 10);

  // Student submits to DPJP
  const subRes = await request.post(`${API_BASE}/student-supervisors`, {
    headers: { Authorization: `Bearer ${student.token}` },
    data: {
      supervisorDentistId: dpjp.id,
      patientId: patId,
      studyId,
      note: 'Initial E2E submission',
    },
  });
  expect(subRes.status()).toBe(201);
  const approvalId = (await subRes.json()).assignment.id;

  // Separate browser contexts for Student, DPJP, and Outsider
  const stuCtx = await browser.newContext();
  const dpjpCtx = await browser.newContext();
  const outCtx = await browser.newContext();
  const stuPage = await stuCtx.newPage();
  const dpjpPage = await dpjpCtx.newPage();
  const outPage = await outCtx.newPage();

  // T59-T60: Student logs in and sees My Submissions
  await loginViaUi(stuPage, student.email, student.password);
  await stuPage.getByRole('button', { name: /My Submissions/i }).click();
  await expect(stuPage.getByText(new RegExp(`Dr\\. DPJP E2E ${tag}`)).first()).toBeVisible();

  // T65-T69: DPJP logs in, inspects read-only, and requests revision
  await loginViaUi(dpjpPage, dpjp.email, dpjp.password);
  await dpjpPage.getByRole('button', { name: /Student Approval/i }).click();
  await expect(dpjpPage.getByText(`Student E2E ${tag}`)).toBeVisible();
  await dpjpPage.getByRole('button', { name: /Inspect Read-Only/i }).first().click();
  await expect(dpjpPage.getByText(/Read-Only · Student Submission/i)).toBeVisible();
  await dpjpPage.getByPlaceholder(/Optional note for the student/i).fill('Please refine nerve tracing');
  await dpjpPage.getByRole('button', { name: /Request Revision/i }).click();
  await expect(dpjpPage.getByText(/Decision Locked \(revision_requested\)/i)).toBeVisible();

  // T70-T75: Student reloads, sees revision_requested + note, and clicks Resubmit Revision
  await stuPage.reload();
  await stuPage.getByRole('button', { name: /View Details/i }).first().click();
  await expect(stuPage.getByText(/Revision Requested by DPJP/i)).toBeVisible();
  await stuPage.getByPlaceholder(/Describe the revisions made/i).fill('Updated nerve tracing v2');
  await stuPage.getByRole('button', { name: /Resubmit Revision/i }).click();
  await expect(stuPage.getByText(/v2/i).first()).toBeVisible();

  // T76-T79: DPJP switches to Pending, approves, and decision is locked
  await dpjpPage.reload();
  await dpjpPage.getByRole('button', { name: /Inspect Read-Only/i }).first().click();
  await dpjpPage.getByRole('button', { name: /^Approve$/i }).last().click();
  await expect(dpjpPage.getByText(/Decision Locked \(approved\)/i)).toBeVisible();

  // T80: Unauthorized outsider cannot access approval detail via API
  const outDetail = await request.get(`${API_BASE}/student-approvals/${approvalId}/detail`, {
    headers: { Authorization: `Bearer ${outsider.token}` },
  });
  expect(outDetail.status()).toBe(403);

  await stuCtx.close();
  await dpjpCtx.close();
  await outCtx.close();
});
