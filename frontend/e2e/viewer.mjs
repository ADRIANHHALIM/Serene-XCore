import { expect } from '@playwright/test';

export async function openVolume(page, patient, uid) {
  // These steps drive the older 3D viewer; without ws=0 a scan opens in the new workspace.
  await page.goto('/?ws=0');
  await page.getByRole('heading', { name: patient, exact: true }).click();
  const loaded = page.waitForResponse(r => r.url().includes('/volume/') && r.url().includes(uid));
  await page.getByRole('button', { name: /Buka Viewer/ }).click();
  expect((await loaded).ok()).toBeTruthy();
  const canvas = page.getByTestId('volume-viewport').locator('canvas').first();
  await expect(canvas).toBeVisible();
  await expect(page.getByRole('button', { name: 'Virtual implant planner' })).toBeVisible();
  return canvas;
}

export async function clickBone(canvas, x, y) {
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  await canvas.page().mouse.click(box.x + box.width * x, box.y + box.height * y);
}

export function waitForSave(page, id, predicate) {
  return page.waitForResponse(response => {
    const request = response.request();
    return request.method() === 'PUT' && response.url().endsWith('/studies/' + id + '/implant-plan')
      && predicate(request.postDataJSON());
  }, { timeout: 480_000 });
}

export async function place(page, canvas, id, count, x) {
  await page.getByRole('button', { name: 'Place Implant' }).click();
  const saved = waitForSave(page, id, plan => plan.implants.length === count);
  await clickBone(canvas, x, 0.5);
  const response = await saved;
  expect(response.status()).toBe(200);
  const plan = await response.json();
  await expect(page.getByText('Saved to server (v' + plan.version + ')')).toBeVisible();
  return plan;
}
