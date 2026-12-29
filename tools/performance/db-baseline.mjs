#!/usr/bin/env node
/**
 * Isolated PostgreSQL Query Performance & Table Growth Benchmark (DPR-01 / DPR-04)
 * Seeds 10,000 synthetic users, 20,000 synthetic studies, and 3,000 synthetic captures
 * into a temporary database, runs EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) on core queries,
 * measures relation/index sizes, and drops the temporary database on exit.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const REPO_ROOT = path.resolve(process.cwd());
const IS_WIN = process.platform === 'win32';
const PG_HOST = process.env.PRP_PG_HOST || 'localhost';
const PG_PORT = process.env.PRP_PG_PORT || '5433';
const PG_USER = process.env.PRP_PG_USER || 'xcore';
const PG_PASS = process.env.PRP_PG_PASSWORD || 'xcore_dev_password';

function findPsql() {
  const candidates = [
    process.env.PSQL_BIN,
    'psql',
    IS_WIN ? path.join(os.homedir(), 'scoop', 'apps', 'postgresql', 'current', 'bin', 'psql.exe') : null,
  ].filter(Boolean);
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next
    }
  }
  throw new Error('psql not found');
}

function runPsql(psqlBin, db, args) {
  return execFileSync(
    psqlBin,
    ['-h', PG_HOST, '-p', PG_PORT, '-U', PG_USER, '-d', db, '-v', 'ON_ERROR_STOP=1', ...args],
    { env: { ...process.env, PGPASSWORD: PG_PASS }, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  ).trim();
}

function explainQuery(psqlBin, db, name, sql) {
  const raw = runPsql(psqlBin, db, ['-tA', '-c', `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`]);
  const parsed = JSON.parse(raw)[0];
  const plan = parsed.Plan || {};
  return {
    name,
    planningMs: +(parsed['Planning Time'] || 0).toFixed(3),
    executionMs: +(parsed['Execution Time'] || 0).toFixed(3),
    nodeType: plan['Node Type'] || 'unknown',
    actualRows: plan['Actual Rows'] ?? 0,
    sharedHitBlocks: plan['Shared Hit Blocks'] ?? 0,
    sharedReadBlocks: plan['Shared Read Blocks'] ?? 0,
  };
}

function main() {
  const psqlBin = findPsql();
  const dbName = `xcore_prp_db_${Date.now()}`;
  runPsql(psqlBin, 'postgres', ['-tA', '-c', `CREATE DATABASE ${dbName};`]);

  try {
    const migDir = path.join(REPO_ROOT, 'migrations');
    const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      runPsql(psqlBin, dbName, ['-q', '-f', path.join(migDir, file)]);
    }

    // Seed 10,000 synthetic users, 20,000 studies, 3,000 captures
    runPsql(psqlBin, dbName, ['-q', '-c', `
      INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status)
      SELECT
        'syn_user_' || g || '@example.invalid',
        '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$hashplaceholder',
        'Synthetic User ' || g,
        CASE WHEN g % 3 = 0 THEN ARRAY['student'] ELSE ARRAY['dentist'] END,
        TRUE,
        'approved'
      FROM generate_series(1, 10000) AS g;

      INSERT INTO imaging_studies (dentist_id, study_date, description, modality, folder_name, original_name, status, size_in_bytes)
      SELECT
        ((g - 1) % 10000) + 1,
        CURRENT_DATE - ((g % 365)::int),
        'Synthetic Study ' || g,
        CASE WHEN g % 2 = 0 THEN 'CBCT' ELSE 'OPG' END,
        'study_syn_' || g,
        'SYN_' || g,
        'ready',
        CASE WHEN g % 2 = 0 THEN 125829120::bigint ELSE 4194304::bigint END
      FROM generate_series(1, 20000) AS g;

      INSERT INTO derived_captures (id, study_id, dentist_id, series_uid, title, capture_mode, image_url, storage_key, sha256, byte_size, width_px, height_px, pixel_spacing_mm)
      SELECT
        md5('cap-' || g)::uuid,
        ((g - 1) % 20000) + 1,
        ((g - 1) % 10000) + 1,
        '1.2.3.4.' || g,
        'Capture ' || g,
        'mpr_native',
        '/captures/' || g || '.webp',
        'captures/' || g || '.webp',
        repeat('a', 64),
        131072,
        1024,
        768,
        0.2
      FROM generate_series(1, 3000) AS g;

      ANALYZE;
    `]);

    const queries = [
      explainQuery(
        psqlBin,
        dbName,
        'studies_by_dentist_ordered',
        `SELECT id, study_date, modality, status, size_in_bytes, created_at FROM imaging_studies WHERE dentist_id = 42 ORDER BY created_at DESC LIMIT 50`,
      ),
      explainQuery(
        psqlBin,
        dbName,
        'storage_quota_sum_by_user',
        `SELECT COALESCE(SUM(size_in_bytes), 0) FROM imaging_studies WHERE dentist_id = 42`,
      ),
      explainQuery(
        psqlBin,
        dbName,
        'admin_storage_top_users',
        `SELECT u.id, u.email, COUNT(s.id) AS study_count, COALESCE(SUM(s.size_in_bytes), 0) AS total_bytes FROM xcore_users u LEFT JOIN imaging_studies s ON s.dentist_id = u.id GROUP BY u.id, u.email ORDER BY total_bytes DESC LIMIT 25`,
      ),
      explainQuery(
        psqlBin,
        dbName,
        'captures_by_study',
        `SELECT id, title, byte_size, created_at FROM derived_captures WHERE study_id = 42 ORDER BY created_at DESC`,
      ),
      explainQuery(
        psqlBin,
        dbName,
        'admin_users_filter_approved',
        `SELECT id, email, full_name, roles, registration_status FROM xcore_users WHERE registration_status = 'approved' ORDER BY created_at DESC LIMIT 25`,
      ),
    ];

    const sizesRaw = runPsql(psqlBin, dbName, ['-tA', '-c', `
      SELECT json_agg(row_to_json(t)) FROM (
        SELECT
          relname AS table_name,
          pg_table_size(relid) AS table_bytes,
          pg_indexes_size(relid) AS index_bytes,
          pg_total_relation_size(relid) AS total_bytes
        FROM pg_catalog.pg_statio_user_tables
        WHERE relname IN ('xcore_users', 'imaging_studies', 'derived_captures')
        ORDER BY pg_total_relation_size(relid) DESC
      ) t;
    `]);

    const dbBytes = Number(
      runPsql(psqlBin, dbName, ['-tA', '-c', `SELECT pg_database_size('${dbName}');`]),
    );

    console.log(JSON.stringify({
      timestamp: new Date().toISOString(),
      fixture: { users: 10000, studies: 20000, captures: 3000 },
      databaseTotalBytes: dbBytes,
      tableSizes: JSON.parse(sizesRaw),
      queries,
    }, null, 2));
  } finally {
    try {
      runPsql(psqlBin, 'postgres', ['-tA', '-c', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}';`]);
      runPsql(psqlBin, 'postgres', ['-tA', '-c', `DROP DATABASE IF EXISTS ${dbName};`]);
    } catch {
      // ignore cleanup error
    }
  }
}

main();
