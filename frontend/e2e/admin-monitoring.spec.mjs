import { expect, test } from '@playwright/test';

const FRONTEND_URL = process.env.ADMIN_E2E_FRONTEND_URL || 'http://127.0.0.1:15175';
const ADMIN_EMAIL = process.env.ADMIN_E2E_EMAIL || 'admin-e2e@serene-mon.local';
const ADMIN_PASSWORD = process.env.ADMIN_E2E_PASSWORD || 'AdminPass123!';
const DENTIST_EMAIL = process.env.DENTIST_E2E_EMAIL || 'dentist-e2e@serene-mon.local';
const DENTIST_PASSWORD = process.env.DENTIST_E2E_PASSWORD || 'DentistPass123!';
const SCREENSHOT_DIR = process.env.ADMIN_E2E_SCREENSHOT_DIR || '';

async function login(page, email, password) {
  await page.goto(`${FRONTEND_URL}/login`);
  await page.locator('input[type="email"], input[name="email"]').first().fill(email);
  await page.locator('input[type="password"], input[name="password"]').first().fill(password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 20_000 });
}

test('Admin Monitoring Portal end-to-end navigation, theme, sidebar, responsive, and RBAC', async ({ browser }) => {
  test.setTimeout(180_000);

  // 1. Unauthenticated access to /admin/overview redirects to /login
  const anonCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const anonPage = await anonCtx.newPage();
  await anonPage.goto(`${FRONTEND_URL}/admin/overview`);
  await anonPage.waitForURL((url) => url.pathname.includes('/login'), { timeout: 15_000 });
  await anonCtx.close();

  // 2. Dentist cannot access /admin/overview (redirected to /x-core)
  const dentCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const dentPage = await dentCtx.newPage();
  await login(dentPage, DENTIST_EMAIL, DENTIST_PASSWORD);
  await dentPage.goto(`${FRONTEND_URL}/admin/overview`);
  await dentPage.waitForURL((url) => url.pathname.startsWith('/x-core'), { timeout: 15_000 });
  await dentCtx.close();

  // 3. Platform Admin full workflow across all 8 destinations
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await adminCtx.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  await page.waitForURL((url) => url.pathname.includes('/admin/overview'), { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Platform Overview' })).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({ path: `${SCREENSHOT_DIR}/01-admin-overview-light.png`, fullPage: false });
  }

  // Navigate to Registration
  await page.getByRole('button', { name: 'Registration', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Registration' })).toBeVisible();

  // Navigate to User Management, filter, and open user detail modal
  await page.getByRole('button', { name: 'User Management', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'User Management' })).toBeVisible();
  await page.getByLabel('Filter peran').selectOption('dentist');
  await expect(page.getByText(DENTIST_EMAIL)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Detail' }).first().click();
  await expect(page.getByText('1. Informasi Akun')).toBeVisible();
  await expect(page.getByText('5. Ringkasan Penggunaan AI Copilot')).toBeVisible();
  await page.getByLabel('Tutup detail').click();

  // Navigate to Study Management
  await page.getByRole('button', { name: 'Study Management', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Study Management' })).toBeVisible();
  await page.getByLabel('Filter modalitas').selectOption('cbct_3d');
  await page.getByLabel('Filter modalitas').selectOption('all');

  // Navigate to Storage Management
  await page.getByRole('button', { name: 'Storage Management', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Storage & Resource Management/i })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Penyimpanan Fisik Server' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Alokasi Kuota Logis Akun' })).toBeVisible();

  // Navigate to AI Usage
  await page.getByRole('button', { name: 'AI Usage', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'AI Usage Analytics' })).toBeVisible();
  await expect(page.getByText('Total Permintaan Tercatat')).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({ path: `${SCREENSHOT_DIR}/02-admin-ai-usage.png`, fullPage: false });
  }

  // Navigate to Activity
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Platform Activity' })).toBeVisible();

  // Navigate to System Health
  await page.getByRole('button', { name: 'System Health', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'System Health' })).toBeVisible();
  await expect(page.getByText('PostgreSQL Database')).toBeVisible();
  await expect(page.getByText('connected')).toBeVisible();

  // Navigate to Audit Logs
  await page.getByRole('button', { name: 'Audit Logs', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Administrative Audit Logs' })).toBeVisible();

  // Test Dark Mode toggle & Sidebar Collapse/Expand
  await page.getByRole('button', { name: 'Dark Mode' }).click();
  const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  expect(isDark).toBe(true);
  await page.getByLabel('Collapse sidebar').click();
  await expect(page.getByLabel('Expand sidebar')).toBeVisible();
  if (SCREENSHOT_DIR) {
    await page.screenshot({ path: `${SCREENSHOT_DIR}/03-admin-dark-collapsed.png`, fullPage: false });
  }
  await page.getByLabel('Expand sidebar').click();
  await expect(page.getByLabel('Collapse sidebar')).toBeVisible();
  await page.getByRole('button', { name: 'Light Mode' }).click();

  // Responsive mobile check (390px) — zero horizontal overflow on document root
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${FRONTEND_URL}/admin/overview`);
  await expect(page.getByRole('heading', { name: 'Platform Overview' })).toBeVisible();
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflowX).toBeLessThanOrEqual(2);

  // Logout
  await page.getByRole('button', { name: 'Menu admin' }).click();
  await page.getByRole('button', { name: 'Sign Out' }).click();
  await page.waitForURL((url) => url.pathname.includes('/login'), { timeout: 15_000 });

  expect(pageErrors).toEqual([]);
  await adminCtx.close();
});
