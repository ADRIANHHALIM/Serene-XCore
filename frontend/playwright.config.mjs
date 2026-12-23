import { defineConfig } from '@playwright/test';

import { API_BASE, target } from './e2e/fixtures.mjs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

target(process.env.DATABASE_URL);
const backend = new URL(API_BASE);
const frontend = new URL(process.env.E2E_FRONTEND_URL || 'http://127.0.0.1:15174');
for (const url of [backend, frontend]) {
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port)
    throw Error('Use an explicit HTTP loopback port for E2E');
}

const storageRoot = resolve('test-results', 'uploads-' + randomUUID());

export default defineConfig({
  metadata: { storageRoot },
  globalSetup: './e2e/ready.mjs',
  webServer: [
    {
      command: process.platform === 'win32' ? '..\\target\\debug\\xcore-server.exe' : '../target/debug/xcore-server',
      env: { PORT: backend.port, ALLOWED_ORIGINS: frontend.origin, JWT_SECRET: randomUUID(),
        STORAGE_ROOT: storageRoot },
      url: API_BASE + '/health',
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port ' + frontend.port,
      env: { E2E_PROXY: backend.origin, VITE_API_BASE_URL: '', VITE_XCORE_API_BASE_URL: '/py-api', VITE_DEEPDENTAL_PROXY_BASE_URL: '' },
      url: frontend.origin,
    },
  ],
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: frontend.origin,
    headless: true,
    actionTimeout: 25_000,
    viewport: { width: 1440, height: 900 },
    trace: 'off',
    screenshot: 'only-on-failure',
  },
});
