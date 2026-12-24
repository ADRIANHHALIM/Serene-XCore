import { uploadPhantom } from './phantom.mjs';
import { test, expect } from '@playwright/test';
import { API_BASE, psql, runId } from './fixtures.mjs';

async function registerAndLoginApi(request, email, fullName, role = 'dentist') {
  const password = 'Password123!';
  const reg = await request.post(`${API_BASE}/auth/register`, {
    data: { email, password, full_name: fullName },
  });
  expect(reg.status()).toBe(201);
  const regJson = await reg.json();
  const userId = regJson.user.id;
  if (role === 'student') {
    psql`UPDATE xcore_users SET roles = ARRAY['student']::text[] WHERE id = ${userId};`;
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
  const tag = runId();
  const student = await registerAndLoginApi(request, `e2e-stu-${tag}@xcore.test`, `Student E2E ${tag}`, 'student');
  const dpjp = await registerAndLoginApi(request, `e2e-dpjp-${tag}@xcore.test`, `Dr. DPJP E2E ${tag}`, 'dentist');
  const outsider = await registerAndLoginApi(request, `e2e-out-${tag}@xcore.test`, `Dr. Outsider E2E ${tag}`, 'dentist');

  // Seed synthetic patient, study, and analysis case for student
  const patId = parseInt(psql`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${student.id}, ${'Synthetic Academic Patient ' + tag}) RETURNING id;`, 10);
  const { studyId, uid, folderName } = await uploadPhantom(request, student, patId);

  // Separate browser contexts for Student, DPJP, and Outsider
  const stuCtx = await browser.newContext();
  const dpjpCtx = await browser.newContext();
  const outCtx = await browser.newContext();
  const stuPage = await stuCtx.newPage();
  const dpjpPage = await dpjpCtx.newPage();
  const outPage = await outCtx.newPage();

  // T59-T60: Student logs in and sees My Submissions
  await loginViaUi(stuPage, student.email, student.password);
  const patientName = 'Synthetic Academic Patient ' + tag;
  await expect(stuPage.getByText(patientName, { exact: true }).first()).toBeVisible();
  await stuPage.getByRole('button', { name: 'Change patient assignment' }).click();
  const dialog = stuPage.getByRole('dialog', { name: 'Change Patient' });
  await dialog.getByPlaceholder(/Cari nama/).fill(patientName);
  await dialog.getByText(patientName, { exact: true }).click();
  await dialog.getByRole('combobox').filter({ hasText: 'Select DPJP' }).selectOption(String(dpjp.id));
  const submissions = [];
  stuPage.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/student-supervisors'))
      submissions.push(request.postDataJSON());
  });
  const result = stuPage.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/student-supervisors'));
  await dialog.getByRole('button', { name: 'Change Patient', exact: true }).dblclick();
  const subRes = await result;
  expect(subRes.status()).toBe(201);
  const approvalId = (await subRes.json()).assignment.id;
  await expect(dialog).toBeHidden();
  expect(submissions).toEqual([{ supervisorDentistId: dpjp.id, patientId: patId, studyId }]);
  await stuPage.getByRole('button', { name: /My Submissions/i }).click();
  await expect(stuPage.getByText(new RegExp(`Dr\\. DPJP E2E ${tag}`)).first()).toBeVisible();

  // T65-T69: DPJP logs in, inspects read-only, and requests revision
  await loginViaUi(dpjpPage, dpjp.email, dpjp.password);
  await dpjpPage.getByRole('button', { name: /Student Approval/i }).click();
  await expect(dpjpPage.getByText(`Student E2E ${tag}`)).toBeVisible();
  await dpjpPage.getByRole('button', { name: /Inspect Read-Only/i }).first().click();
  await expect(dpjpPage.getByText(/Read-Only · Student Submission/i)).toBeVisible();
  const link = dpjpPage.getByRole('link', { name: /Open Viewer/ });
  await expect(link).toHaveAttribute('href', new RegExp(`^/\\?studyId=${studyId}&readOnly=1(&approvalId=\\d+)?$`));
  await link.click();
  const viewer = dpjpPage;
  await expect(viewer).toHaveURL(new RegExp('studyId=' + studyId + '&readOnly=1'));
  await expect(viewer.getByText(patientName, { exact: true }).first()).toBeVisible();
  // The workspace reads the original data (/volume-source/), the older viewer a rendered copy (/volume/).
  const volume = viewer.waitForResponse(r => /\/volume(-source)?\//.test(r.url()) && r.url().includes(folderName) && r.url().includes(uid));
  await viewer.getByRole('button', { name: /Buka Viewer/ }).click();
  expect((await volume).ok()).toBeTruthy();
  await expect(viewer.locator('canvas').first()).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'New Scan' })).toHaveCount(0);
  await dpjpPage.goto('/student-approvals');
  await dpjpPage.getByRole('button', { name: /Inspect Read-Only/i }).first().click();
  await expect(dpjpPage.getByText(/Read-Only · Student Submission/i)).toBeVisible();
  await dpjpPage.getByPlaceholder(/Optional note for the student/i).fill('Please refine nerve tracing');
  await dpjpPage.getByRole('button', { name: /Request Revision/i }).click();
  await expect(dpjpPage.getByText(/Decision Locked \(revision_requested\)/i)).toBeVisible();

  // T70-T75: Student reloads, sees revision_requested + note, and clicks Resubmit Revision
  await stuPage.reload();
  await stuPage.getByRole('button', { name: /View Details/i }).first().click();
  await expect(stuPage.getByText(/Revision Requested by DPJP/i)).toBeVisible();
  await expect(stuPage.getByText(/Please refine nerve tracing/).first()).toBeVisible();
  await stuPage.getByPlaceholder(/Describe the revisions made/i).fill('Updated nerve tracing v2');
  await stuPage.getByRole('button', { name: /Resubmit Revision/i }).click();
  await expect(stuPage.getByText(/v2/i).first()).toBeVisible();

  // T76-T79: DPJP switches to Pending, approves, and decision is locked
  await dpjpPage.reload();
  await dpjpPage.getByRole('button', { name: /Inspect Read-Only/i }).first().click();
  // The list has an Approve of its own; the one meant here comes with the detail.
  await expect(dpjpPage.getByText(/Read-Only · Student Submission/i)).toBeVisible();
  await dpjpPage.getByRole('button', { name: /^Approve$/i }).last().click();
  await expect(dpjpPage.getByText(/Decision Locked \(approved\)/i)).toBeVisible();

  await stuPage.reload();
  await stuPage.getByRole('button', { name: /View Details/i }).first().click();
  await expect(stuPage.getByText(/Current status:/)).toContainText('approved');
  await expect(stuPage.getByRole('button', { name: /Resubmit Revision/ })).toHaveCount(0);
  await expect(stuPage.getByText(/Please refine nerve tracing/).first()).toBeVisible();
  const locked = await request.post(API_BASE + '/student-approvals/' + approvalId + '/decision', {
    headers: { Authorization: 'Bearer ' + dpjp.token }, data: { decision: 'reject' },
  });
  expect(locked.status()).toBe(409);

  // T80: Unauthorized outsider cannot access approval detail via API
  await loginViaUi(outPage, outsider.email, outsider.password);
  await outPage.getByRole('button', { name: /Student Approval/i }).click();
  await expect(outPage.getByText('Student E2E ' + tag)).toHaveCount(0);
  const outDetail = await request.get(`${API_BASE}/student-approvals/${approvalId}/detail`, {
    headers: { Authorization: `Bearer ${outsider.token}` },
  });
  expect(outDetail.status()).toBe(403);

  await stuCtx.close();
  await dpjpCtx.close();
  await outCtx.close();
});
