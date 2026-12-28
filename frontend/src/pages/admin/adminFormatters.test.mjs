import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatBytes,
  formatInteger,
  formatPercent,
  formatShortDay,
  formatUsd,
} from './adminFormatters.mjs';
import { ADMIN_NAV_ITEMS, resolveActiveAdminNav } from './adminNav.mjs';

test('formatBytes uses consistent binary GiB/MiB/KiB units and handles null honestly', () => {
  assert.equal(formatBytes(null), 'Tidak tersedia');
  assert.equal(formatBytes(undefined), 'Tidak tersedia');
  assert.equal(formatBytes(-5), 'Tidak tersedia');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.0 KiB');
  assert.equal(formatBytes(50 * 1024 * 1024), '50.00 MiB');
  assert.equal(formatBytes(10 * 1024 * 1024 * 1024), '10.00 GiB');
});

test('formatPercent and formatInteger handle zero denominators and null values safely', () => {
  assert.equal(formatPercent(0, 0), '0%');
  assert.equal(formatPercent(25, 100), '25.0%');
  assert.equal(formatInteger(null), '—');
  assert.equal(formatInteger(0), '0');
  assert.equal(formatUsd(null), 'Tidak diketahui');
  assert.equal(formatUsd(0.12345), '$0.1235');
  assert.ok(formatShortDay('2026-12-28').length > 0);
});

test('adminNav exposes only valid routes and resolves active destination accurately', () => {
  assert.ok(ADMIN_NAV_ITEMS.length >= 2);
  for (const item of ADMIN_NAV_ITEMS) {
    assert.ok(item.path.startsWith('/admin/'));
    assert.ok(item.label.length > 0);
  }
  assert.equal(resolveActiveAdminNav('/admin/overview').id, 'overview');
  assert.equal(resolveActiveAdminNav('/admin/registrations').id, 'registrations');
  assert.equal(resolveActiveAdminNav('/admin/users').id, 'users');
  assert.equal(resolveActiveAdminNav('/admin/studies').id, 'studies');
  assert.equal(resolveActiveAdminNav('/admin/storage').id, 'storage');
  assert.equal(resolveActiveAdminNav('/admin/ai-usage').id, 'ai-usage');
  assert.equal(resolveActiveAdminNav('/admin/activity').id, 'activity');
  assert.equal(resolveActiveAdminNav('/admin/system-health').id, 'system-health');
  assert.equal(resolveActiveAdminNav('/admin/audit-logs').id, 'audit-logs');
});
