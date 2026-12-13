import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isDeepDentalAiEnabled,
  isScan3DMeshEnabled,
} from './featureFlags.js';
import {
  buildApiUrl,
  resolveDeepDentalConfig,
} from '../../ai/components/deepDentalClient.mjs';

test('feature flags default to false when env vars are unset or blank', () => {
  assert.equal(isDeepDentalAiEnabled({}), false);
  assert.equal(isDeepDentalAiEnabled({ VITE_DEEPDENTAL_PROXY_BASE_URL: '' }), false);
  assert.equal(isDeepDentalAiEnabled({ VITE_DEEPDENTAL_PROXY_BASE_URL: '   ' }), false);

  assert.equal(isScan3DMeshEnabled({}), false);
  assert.equal(isScan3DMeshEnabled({ VITE_ENABLE_3D_MESH: 'false' }), false);
  assert.equal(isScan3DMeshEnabled({ VITE_ENABLE_3D_MESH: '1' }), false);
  assert.equal(isScan3DMeshEnabled({ VITE_ENABLE_3D_MESH: '' }), false);
});

test('feature flags activate cleanly when explicitly configured', () => {
  assert.equal(
    isDeepDentalAiEnabled({ VITE_DEEPDENTAL_PROXY_BASE_URL: '/py-api/api/v1' }),
    true
  );
  assert.equal(
    isDeepDentalAiEnabled({ VITE_DEEPDENTAL_PROXY_BASE_URL: ' https://ai-proxy.local/api/v1 ' }),
    true
  );
  assert.equal(isScan3DMeshEnabled({ VITE_ENABLE_3D_MESH: 'true' }), true);
  assert.equal(isScan3DMeshEnabled({ VITE_ENABLE_3D_MESH: ' TRUE ' }), true);
});

test('deepDentalClient never silently falls back to /py-api/api/v1 when env is empty', () => {
  const unconfigured = resolveDeepDentalConfig({});
  assert.equal(unconfigured.isConfigured, false);
  assert.equal(unconfigured.baseUrl, '');
  assert.ok(unconfigured.configurationError);
  assert.throws(() => buildApiUrl('', '/analyze'), /not configured/i);

  const configured = resolveDeepDentalConfig({
    VITE_DEEPDENTAL_PROXY_BASE_URL: 'https://proxy.clinic.local/api/v1/',
  });
  assert.equal(configured.isConfigured, true);
  assert.equal(configured.baseUrl, 'https://proxy.clinic.local/api/v1');
  assert.equal(buildApiUrl(configured.baseUrl, '/analyze'), 'https://proxy.clinic.local/api/v1/analyze');
});
