import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const runId = () => randomUUID();
export const API_BASE = (process.env.E2E_BACKEND_URL || 'http://127.0.0.1:18081') + '/api/v1';

export function target(raw) {
  if (!raw) throw Error('DATABASE_URL is required for browser tests');
  const db = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(db.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(db.hostname) ||
      !/^\/xcore_(?:e2e|test)(?:_[a-z0-9]+)*$/.test(db.pathname) || db.search || db.hash)
    throw Error('Expected a dedicated local xcore_e2e or xcore_test database');
  return db;
}

export function psql(parts, ...values) {
  const db = target(process.env.DATABASE_URL);
  const args = ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', db.hostname.replace(/[\[\]]/g, ''),
    '-p', db.port || '5432', '-U', decodeURIComponent(db.username), '-d', db.pathname.slice(1)];
  const input = values.reduce((sql, value, i) => {
    args.push('-v', 'arg' + i + '=' + value);
    return sql + ":'arg" + i + "'" + parts[i + 1];
  }, parts[0]);
  return execFileSync(process.env.PSQL_BIN || 'psql', args, {
    input, encoding: 'utf8', env: { ...process.env, PGPASSWORD: decodeURIComponent(db.password) },
  }).trim();
}
