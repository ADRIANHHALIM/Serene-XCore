import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { uploadPhantom } from './phantom.mjs';
import { API_BASE, psql, runId } from './fixtures.mjs';
import { toStoredPlan } from '../src/pages/dentist-portal/x-core/workspace/state/plan.mjs';

// Persist a small, valid synthetic PDF. Report generation has a separate integration suite.
async function seedReport(storageRoot, caseId, authorId) {
  const stream = 'BT /F1 12 Tf 20 70 Td (Phase 9G synthetic report) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const id = randomUUID();
  const path = `${id}.pdf`;
  const checksum = createHash('sha256').update(pdf).digest('hex');
  const directory = join(storageRoot, 'analysis-reports');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, path), pdf, { flag: 'wx' });
  psql`INSERT INTO xcore_analysis_reports
    (id, case_id, version, status, storage_path, checksum, case_snapshot, created_by)
    VALUES (${id}, ${caseId}, 1, 'DRAFT', ${path}, ${checksum}, '{}'::jsonb, ${authorId});`;
  return { id, checksum };
}

async function registerAndLogin(request, email, fullName, role = 'dentist') {
  const password = 'Password123!';
  const reg = await request.post(`${API_BASE}/auth/register`, {
    data: { email, password, full_name: fullName },
  });
  expect(reg.status()).toBe(201);
  const userId = (await reg.json()).user.id;
  if (role === 'student') {
    psql`UPDATE xcore_users SET roles = ARRAY['student']::text[] WHERE id = ${userId};`;
  }
  const login = await request.post(`${API_BASE}/auth/login`, {
    data: { email, password },
  });
  expect(login.status()).toBe(200);
  const body = await login.json();
  return { id: userId, email, password, token: body.accessToken, name: fullName };
}

async function loginViaUi(page, { email, password }) {
  await page.goto('/login');
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"], input[name="password"]').first().fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 15_000 });
}

test('Phase 9E Academic Rejection & Concurrent Decision Lock via Latest AnalysisWorkspace', async ({ browser, request }) => {
  const tag = runId().slice(0, 8);
  const stu = await registerAndLogin(request, `e2e-p9a-stu-${tag}@xcore.test`, `Student P9A ${tag}`, 'student');
  const dpjp = await registerAndLogin(request, `e2e-p9a-dpjp-${tag}@xcore.test`, `Dr. DPJP P9A ${tag}`, 'dentist');

  const pat1Name = `P9E Reject Pat ${tag}`;
  const pat1 = parseInt(psql`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${stu.id}, ${pat1Name}) RETURNING id;`, 10);
  const { studyId: study1 } = await uploadPhantom(request, stu, pat1);

  const pat2 = parseInt(psql`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${stu.id}, ${'P9E Race Pat ' + tag}) RETURNING id;`, 10);
  const { studyId: study2 } = await uploadPhantom(request, stu, pat2);

  // Student submits study1 through actual AnalysisWorkspace UI
  const stuCtx = await browser.newContext();
  const stuPage = await stuCtx.newPage();
  await loginViaUi(stuPage, stu);
  await stuPage.getByRole('heading', { name: pat1Name, exact: true }).click();
  await stuPage.getByRole('button', { name: /Buka Viewer/ }).click();
  await expect(stuPage.locator('.ws canvas').first()).toBeVisible({ timeout: 60_000 });

  const submitBtn = stuPage.locator('.ws-submit');
  await expect(submitBtn).toHaveText('Kirim ke DPJP');
  await submitBtn.click();
  const modal = stuPage.getByRole('dialog');
  await modal.getByRole('combobox').filter({ hasText: new RegExp(`Dr\\. DPJP P9A ${tag}`) }).selectOption(String(dpjp.id));
  await modal.locator('textarea').fill('Pengajuan untuk uji tolak final');
  const subPromise = stuPage.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/student-supervisors'));
  await modal.getByRole('button', { name: /Submit|Kirim/ }).last().click();
  const subRes = await subPromise;
  expect(subRes.status()).toBe(201);
  const approvalId = (await subRes.json()).assignment.id;
  await expect(submitBtn).toHaveText('Menunggu DPJP');

  // DPJP opens Student Approvals, verifies patient & timestamp, rejects with note
  const dpjpCtx = await browser.newContext();
  const dpjpPage = await dpjpCtx.newPage();
  await loginViaUi(dpjpPage, dpjp);
  await dpjpPage.getByRole('button', { name: /Student Approval/i }).click();
  await dpjpPage.getByRole('button', { name: /Inspect Read-Only/i }).first().click();
  await expect(dpjpPage.getByText(/Read-Only · Student Submission/i)).toBeVisible();
  await expect(dpjpPage.getByText(pat1Name).first()).toBeVisible();
  await expect(dpjpPage.getByText(/Submitted:/)).toBeVisible();
  await dpjpPage.getByPlaceholder(/Optional note for the student/i).fill('Belum memenuhi standar klinis');
  await dpjpPage.getByRole('button', { name: /^Reject$/i }).last().click();
  await expect(dpjpPage.getByText(/Decision Locked \(rejected\)/i)).toBeVisible();

  // Rejected is immutable (409 on both re-decision and resubmit)
  const redecide = await request.post(`${API_BASE}/student-approvals/${approvalId}/decision`, {
    headers: { Authorization: `Bearer ${dpjp.token}` },
    data: { decision: 'approve' },
  });
  expect(redecide.status()).toBe(409);
  const reresubmit = await request.post(`${API_BASE}/student-approvals/${approvalId}/resubmit`, {
    headers: { Authorization: `Bearer ${stu.token}` },
    data: { note: 'Coba resubmit setelah reject' },
  });
  expect(reresubmit.status()).toBe(409);

  // Separate fixture: concurrent approve vs reject -> exactly one 200 and one 409
  const sub2 = await request.post(`${API_BASE}/student-supervisors`, {
    headers: { Authorization: `Bearer ${stu.token}` },
    data: { supervisorDentistId: dpjp.id, patientId: pat2, studyId: study2, note: 'Race test' },
  });
  expect(sub2.status()).toBe(201);
  const approval2 = (await sub2.json()).assignment.id;
  const [raceA, raceB] = await Promise.all([
    request.post(`${API_BASE}/student-approvals/${approval2}/decision`, {
      headers: { Authorization: `Bearer ${dpjp.token}` },
      data: { decision: 'approve', note: 'Approve race' },
    }),
    request.post(`${API_BASE}/student-approvals/${approval2}/decision`, {
      headers: { Authorization: `Bearer ${dpjp.token}` },
      data: { decision: 'reject', note: 'Reject race' },
    }),
  ]);
  expect([raceA.status(), raceB.status()].sort()).toEqual([200, 409]);

  await stuCtx.close();
  await dpjpCtx.close();
});

test('Phase 9E Clinical Share -> Shared With Me -> AnalysisWorkspace Read-Only, Permission Toggles, Direct Preservation & Logout Cleanup', async ({ browser, request }, testInfo) => {
  const tag = runId().slice(0, 8);
  const rad = await registerAndLogin(request, `e2e-p9c-rad-${tag}@xcore.test`, `Dr. Rad P9E ${tag}`);
  const rec = await registerAndLogin(request, `e2e-p9c-rec-${tag}@xcore.test`, `Dr. Rec P9E ${tag}`);
  const out = await registerAndLogin(request, `e2e-p9c-out-${tag}@xcore.test`, `Dr. Out P9E ${tag}`);
  const directPeer = await registerAndLogin(request, `e2e-p9c-dir-${tag}@xcore.test`, `Dr. Dir P9E ${tag}`);

  const patName = `P9E Clinical Pat ${tag}`;
  const patId = parseInt(psql`INSERT INTO xcore_patients (owner_user_id, full_name) VALUES (${rad.id}, ${patName}) RETURNING id;`, 10);
  const { studyId, uid } = await uploadPhantom(request, rad, patId);

  // Seed canonical implant + nerve plan on server
  const plan = toStoredPlan([
    { id: 'imp-p9e', kind: 'implant', points: [[2, 2, 12], [2, 2, 2]], diameter: 4.1, length: 10, tooth: '36', label: '', locked: false },
    { id: 'ian-p9e', kind: 'nerve', side: 'left', points: [[5, 2, 2], [5, 5, 2], [5, 8, 2]], diameter: 2.5, label: 'Synthetic IAN', locked: false },
  ]);
  const savePlan = await request.put(`${API_BASE}/x-core/studies/${studyId}/implant-plan`, {
    headers: { Authorization: `Bearer ${rad.token}` },
    data: { series_uid: uid, ...plan, expected_version: 0 },
  });
  expect(savePlan.status()).toBe(200);
  const canonicalPlan = await savePlan.json();

  // Grant independent direct study share to Account F (directPeer)
  const dirRes = await request.post(`${API_BASE}/x-core/studies/${studyId}/share`, {
    headers: { Authorization: `Bearer ${rad.token}` },
    data: { email: directPeer.email },
  });
  expect(dirRes.status()).toBe(200);

  // Account C (Radiologist) creates Analysis Case & shares complete case via UI
  const radCtx = await browser.newContext();
  const radPage = await radCtx.newPage();
  await loginViaUi(radPage, rad);
  await expect(radPage.getByRole('heading', { name: patName, exact: true })).toBeVisible();
  const historicalRecipient = radPage.getByRole('combobox', { name: /Pilih dokter yang pernah menerima share/ });
  await radPage.getByRole('button', { name: 'Share Study', exact: true }).first().click();
  await historicalRecipient.selectOption(directPeer.email);
  await expect(radPage.getByRole('textbox', { name: /Dentist's Registered Email/ }).or(radPage.getByPlaceholder('dentist@example.com'))).toHaveValue(directPeer.email);
  await radPage.getByRole('button', { name: 'Close', exact: true }).click();

  await radPage.getByRole('button', { name: /Analysis Cases/i }).click();
  await radPage.getByLabel('Studi / series').selectOption({ index: 1 });
  const createdPromise = radPage.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/analysis-cases'));
  await radPage.getByRole('button', { name: 'Buat kasus', exact: true }).click();
  const createdRes = await createdPromise;
  expect(createdRes.status()).toBe(201);
  const createdCase = (await createdRes.json()).case;
  const caseId = createdCase.id;
  const conclusion = `Kesimpulan sintetis ${tag}`;
  const ownerHeaders = { Authorization: `Bearer ${rad.token}` };
  const saved = await request.put(`${API_BASE}/x-core/analysis-cases/${caseId}`, {
    headers: ownerHeaders,
    data: { title: createdCase.title, conclusion, clinical_data: {}, items: createdCase.items },
  });
  expect(saved.status()).toBe(200);
  const savedCase = (await saved.json()).case;
  expect(savedCase.conclusion).toBe(conclusion);
  const report = await seedReport(testInfo.config.metadata.storageRoot, caseId, rad.id);
  const pdfUrl = `${API_BASE}/x-core/analysis-cases/${caseId}/reports/${report.id}/pdf`;

  await radPage.getByRole('button', { name: /Share Complete Case/i }).click();
  await radPage.getByPlaceholder(/Email dokter penerima/i).fill(rec.email);
  await radPage.getByRole('button', { name: /^Bagikan$/i }).click();
  await expect(radPage.getByText(rec.email, { exact: true })).toBeVisible();

  const directContext = await browser.newContext();
  try {
    const directPage = await directContext.newPage();
    await loginViaUi(directPage, directPeer);
    await directPage.getByRole('button', { name: /Shared With Me/i }).click();
    await expect(directPage.getByRole('heading', { name: patName, exact: true })).toBeVisible();
  } finally {
    await directContext.close();
  }

  // Account D (Recipient) opens Shared With Me in Gallery -> opens actual latest AnalysisWorkspace Read-Only
  const recCtx = await browser.newContext();
  const recPage = await recCtx.newPage();
  const recErrors = [];
  recPage.on('pageerror', (e) => recErrors.push(e.message));
  await loginViaUi(recPage, rec);
  await recPage.getByRole('button', { name: /Shared With Me/i }).click();
  await expect(recPage.getByText(/Shared Complete Cases — Read-Only/i)).toBeVisible();
  await expect(recPage.getByText(new RegExp(`Dari: Dr\\. Rad P9E ${tag}`))).toBeVisible();
  const detailPage = await recCtx.newPage();
  await detailPage.goto('/');
  await detailPage.getByRole('button', { name: /Shared With Me/i }).click();
  await detailPage.getByRole('button', { name: 'Detail & PDF', exact: true }).first().click();
  const sharedConclusion = detailPage.getByRole('textbox', { name: 'Kesimpulan', exact: true });
  await expect(sharedConclusion).toHaveValue(conclusion);
  await expect(sharedConclusion).toBeDisabled();
  const browserPdf = detailPage.waitForResponse(response => response.url().endsWith(`/reports/${report.id}/pdf`));
  await detailPage.getByRole('button', { name: /Versi 1.*DRAFT/ }).click();
  const pdfResponse = await browserPdf;
  expect(pdfResponse.status()).toBe(200);
  expect(pdfResponse.headers()['content-type']).toBe('application/pdf');
  expect(createHash('sha256').update(await pdfResponse.body()).digest('hex')).toBe(report.checksum);
  await detailPage.close();

  await recPage.getByRole('button', { name: /Buka Workstation \(Read-Only\)/i }).first().click();
  await expect(recPage.locator('.ws canvas').first()).toBeVisible({ timeout: 60_000 });
  await expect(recPage.locator('.ws-top-end')).toContainText(/Hanya lihat/i);
  expect(recErrors).toEqual([]);

  // Verify exact implant plan matches owner & recipient cannot mutate annotations/implants
  const recPlanRes = await request.get(`${API_BASE}/x-core/studies/${studyId}/implant-plan?seriesUid=${uid}`, {
    headers: { Authorization: `Bearer ${rec.token}` },
  });
  expect(recPlanRes.status()).toBe(200);
  const recPlan = await recPlanRes.json();
  expect(recPlan.readOnly).toBe(true);
  expect(recPlan.implants).toEqual(canonicalPlan.implants);
  const recMutateAnn = await request.post(`${API_BASE}/x-core/studies/${studyId}/annotations`, {
    headers: { Authorization: `Bearer ${rec.token}` },
    data: { series_uid: uid, viewer_type: '2d', annotations: [], deletedAnnotationIds: [] },
  });
  expect(recMutateAnn.status()).toBe(403);

  const recipientHeaders = { Authorization: `Bearer ${rec.token}` };
  const caseUrl = `${API_BASE}/x-core/analysis-cases/${caseId}`;
  const planUrl = `${API_BASE}/x-core/studies/${studyId}/implant-plan?seriesUid=${uid}`;
  expect(recPlan.nerveCanals).toEqual(canonicalPlan.nerveCanals);
  expect(recPlan.nerveCanals).toHaveLength(1);

  // Change one permission at a time through the owner UI. Keep the same recipient session.
  for (const [button, implant, reports] of [
    [null, true, true],
    ['Implant & Nerve: Ya', false, true],
    ['Laporan PDF: Ya', false, false],
    ['Implant & Nerve: Tidak', true, false],
    ['Implant & Nerve: Ya', false, false],
  ]) {
    if (button) await radPage.getByRole('button', { name: button, exact: true }).click();
    await expect(radPage.getByRole('button', { name: `Implant & Nerve: ${implant ? 'Ya' : 'Tidak'}`, exact: true })).toBeVisible();
    await expect(radPage.getByRole('button', { name: `Laporan PDF: ${reports ? 'Ya' : 'Tidak'}`, exact: true })).toBeVisible();

    const detail = await request.get(caseUrl, { headers: recipientHeaders });
    expect(detail.status()).toBe(200);
    const sharedCase = (await detail.json()).case;
    expect(sharedCase.conclusion).toBe(savedCase.conclusion);
    expect(sharedCase.items).toEqual(savedCase.items);
    const list = await request.get(`${API_BASE}/x-core/analysis-cases`, { headers: recipientHeaders });
    expect(list.status()).toBe(200);
    const sharedEntry = (await list.json()).cases.find(entry => entry.id === caseId);
    expect(sharedEntry.shared_include_implant_plan).toBe(implant);
    expect(sharedEntry.shared_include_reports).toBe(reports);
    expect(sharedCase.reports.map(item => item.id)).toEqual(reports ? [report.id] : []);
    const sharedPdf = await request.get(pdfUrl, { headers: recipientHeaders });
    expect(sharedPdf.status()).toBe(reports ? 200 : 403);
    const sharedPlan = await request.get(planUrl, { headers: recipientHeaders });
    expect(sharedPlan.status()).toBe(implant ? 200 : 403);
    if (implant) {
      const body = await sharedPlan.json();
      expect(body.implants).toEqual(canonicalPlan.implants);
      expect(body.nerveCanals).toEqual(canonicalPlan.nerveCanals);
    }
  }

  // Owner revokes case share via UI -> D loses access (403), F (directPeer) retains study & implant access (200)
  await radPage.getByRole('button', { name: /^Revoke$/i }).first().click();
  await expect(radPage.getByText(/Belum ada dokter penerima aktif/i)).toBeVisible();
  expect((await request.get(`${API_BASE}/x-core/analysis-cases/${caseId}`, { headers: { Authorization: `Bearer ${rec.token}` } })).status()).toBe(403);
  expect((await request.get(`${API_BASE}/x-core/studies/${studyId}/implant-plan?seriesUid=${uid}`, { headers: { Authorization: `Bearer ${directPeer.token}` } })).status()).toBe(200);

  // Logout & account switching cleanup (D -> E)
  await recPage.evaluate(() => {
    window.localStorage.setItem('xcore.annotationDraft.999.s.slice.', '{"stale":true}');
    window.localStorage.setItem('xcore.workspace.prefs', '{"keep":true}');
  });
  await recPage.goto('/');
  await recPage.getByRole('button', { name: new RegExp(`Dr\\. Rec P9E ${tag}`) }).click();
  await recPage.getByRole('button', { name: /Logout|Sign Out|Keluar/i }).click();
  await recPage.waitForURL((url) => url.pathname.includes('/login'), { timeout: 10_000 });
  const leftover = await recPage.evaluate(() => ({
    draft: window.localStorage.getItem('xcore.annotationDraft.999.s.slice.'),
    prefs: window.localStorage.getItem('xcore.workspace.prefs'),
  }));
  expect(leftover.draft).toBeNull();
  expect(leftover.prefs).toBe('{"keep":true}');

  // Account E (Unauthorized) logs in on same context and cannot see study or case
  await loginViaUi(recPage, out);
  await recPage.getByRole('button', { name: /Shared With Me/i }).click();
  await expect(recPage.getByText(patName)).toHaveCount(0);
  expect((await request.get(`${API_BASE}/x-core/analysis-cases/${caseId}`, { headers: { Authorization: `Bearer ${out.token}` } })).status()).toBe(403);

  await radCtx.close();
  await recCtx.close();
});
