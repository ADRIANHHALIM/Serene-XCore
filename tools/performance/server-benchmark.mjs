#!/usr/bin/env node
/**
 * Reproducible Release Server Resource, Network & Concurrency Benchmark Harness
 * Program: Serene-XCore Production Readiness Program (SRPA-02 / SRPA-03 / SRPA-04)
 *
 * Runs against an ISOLATED temporary PostgreSQL database and ISOLATED temporary
 * STORAGE_ROOT directory using the compiled release binary (`xcore-server`).
 * Never touches live patient data, operational databases, or production caches.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn, execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const REPO_ROOT = path.resolve(process.cwd());
const IS_WIN = process.platform === 'win32';
const RELEASE_BIN = path.join(
  REPO_ROOT,
  'target',
  'release',
  IS_WIN ? 'xcore-server.exe' : 'xcore-server',
);

const PG_HOST = process.env.PRP_PG_HOST || 'localhost';
const PG_PORT = process.env.PRP_PG_PORT || '5433';
const PG_USER = process.env.PRP_PG_USER || 'xcore';
const PG_PASS = process.env.PRP_PG_PASSWORD || 'xcore_dev_password';
const BENCH_PORT = Number(process.env.PRP_BENCH_PORT || 18088);
const BASE_URL = `http://127.0.0.1:${BENCH_PORT}`;
const MODE = process.argv[2] || 'all'; // resource | network | capacity | all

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
  throw new Error('psql not found in PATH or scoop postgresql directory');
}

function runPsql(psqlBin, db, sql) {
  return execFileSync(
    psqlBin,
    ['-h', PG_HOST, '-p', PG_PORT, '-U', PG_USER, '-d', db, '-v', 'ON_ERROR_STOP=1', '-tA', '-c', sql],
    { env: { ...process.env, PGPASSWORD: PG_PASS }, encoding: 'utf8' },
  ).trim();
}

function sampleProcess(pid) {
  if (!pid) return null;
  if (IS_WIN) {
    try {
      const out = execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `$p = Get-Process -Id ${pid} -ErrorAction Stop; "$($p.WorkingSet64),$($p.PrivateMemorySize64),$($p.VirtualMemorySize64),$($p.CPU),$($p.Threads.Count),$($p.HandleCount)"`,
        ],
        { encoding: 'utf8' },
      ).trim();
      const [ws, priv, virt, cpuSec, threads, handles] = out.split(',').map(Number);
      return {
        rssMb: +(ws / 1048576).toFixed(2),
        privateMb: +(priv / 1048576).toFixed(2),
        virtualMb: +(virt / 1048576).toFixed(2),
        cpuSec: +(cpuSec || 0).toFixed(3),
        threads: threads || 0,
        handles: handles || 0,
      };
    } catch {
      return null;
    }
  }
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const vmRssKb = Number((status.match(/VmRSS:\s+(\d+)/) || [])[1] || 0);
    const vmSizeKb = Number((status.match(/VmSize:\s+(\d+)/) || [])[1] || 0);
    const threads = Number((status.match(/Threads:\s+(\d+)/) || [])[1] || 0);
    return {
      rssMb: +(vmRssKb / 1024).toFixed(2),
      privateMb: +(vmRssKb / 1024).toFixed(2),
      virtualMb: +(vmSizeKb / 1024).toFixed(2),
      cpuSec: 0,
      threads,
      handles: 0,
    };
  } catch {
    return null;
  }
}

/** Generate a valid synthetic grayscale PNG (width x height) without external deps. */
function makeSyntheticPng(width = 512, height = 512) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * (width + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < width; x += 1) {
      raw[rowOff + 1 + x] = (x * 3 + y * 5) & 0xff;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return +sorted[idx].toFixed(2);
}

async function timedFetch(url, options = {}) {
  const t0 = performance.now();
  const res = await fetch(url, options);
  const ttfbMs = +(performance.now() - t0).toFixed(2);
  const buf = Buffer.from(await res.arrayBuffer());
  const totalMs = +(performance.now() - t0).toFixed(2);
  return {
    status: res.status,
    ok: res.ok,
    ttfbMs,
    totalMs,
    bytes: buf.length,
    cacheControl: res.headers.get('cache-control') || '',
    contentEncoding: res.headers.get('content-encoding') || '',
    contentType: res.headers.get('content-type') || '',
    body: buf,
  };
}

async function waitForHealth(timeoutMs = 15000) {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE_URL}/api/v1/health`);
      if (r.ok) return +(performance.now() - start).toFixed(1);
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`xcore-server failed to become healthy within ${timeoutMs}ms`);
}

async function run() {
  if (!fs.existsSync(RELEASE_BIN)) {
    throw new Error(`Release binary not found at ${RELEASE_BIN}. Run: cargo build --release -p xcore-server`);
  }
  const psqlBin = findPsql();
  const dbName = `xcore_prp_bench_${Date.now()}`;
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xcore-prp-storage-'));

  console.error(`[bench] Creating isolated DB ${dbName} and storage ${storageRoot}`);
  runPsql(psqlBin, 'postgres', `CREATE DATABASE ${dbName};`);

  let child = null;
  try {
    const tSpawn = performance.now();
    child = spawn(RELEASE_BIN, [], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        PORT: String(BENCH_PORT),
        DATABASE_URL: `postgres://${PG_USER}:${PG_PASS}@${PG_HOST}:${PG_PORT}/${dbName}`,
        STORAGE_ROOT: storageRoot,
        JWT_SECRET: 'prp-isolated-benchmark-secret-key-at-least-32-chars',
        ADMIN_BOOTSTRAP_EMAIL: 'bench-admin@xcore.test',
        ADMIN_BOOTSTRAP_PASSWORD: 'BenchPassword123!',
        ADMIN_BOOTSTRAP_NAME: 'Bench Admin',
        VOLUME_CACHE_MAX_MB: '512',
        RUST_LOG: 'warn,xcore_server=warn',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const startupMs = await waitForHealth();
    const idleSample = sampleProcess(child.pid);

    // Login as bootstrapped admin & register synthetic dentist + approve
    const loginAdmin = await timedFetch(`${BASE_URL}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bench-admin@xcore.test', password: 'BenchPassword123!' }),
    });
    const adminToken = JSON.parse(loginAdmin.body.toString('utf8')).accessToken;

    const regRes = await timedFetch(`${BASE_URL}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'bench-dentist@xcore.test',
        password: 'BenchPassword123!',
        full_name: 'Dr. Synthetic Bench',
        account_type: 'dentist',
        str_number: 'STR-BENCH-001',
        privacy_acknowledged: true,
      }),
    });
    // Approve directly in isolated benchmark DB
    runPsql(psqlBin, dbName, `UPDATE xcore_users SET registration_status = 'approved', is_active = TRUE WHERE email = 'bench-dentist@xcore.test';`);

    const loginDentist = await timedFetch(`${BASE_URL}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bench-dentist@xcore.test', password: 'BenchPassword123!' }),
    });
    const dentistToken = JSON.parse(loginDentist.body.toString('utf8')).accessToken;
    const authHeaders = { Authorization: `Bearer ${dentistToken}` };
    const adminHeaders = { Authorization: `Bearer ${adminToken}` };

    // Create synthetic patient
    const createPatient = await timedFetch(`${BASE_URL}/api/v1/patients`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: 'Synthetic Patient 01', mrn: 'SYN-0001', gender: 'M' }),
    });
    const patientPayload = JSON.parse(createPatient.body.toString('utf8'));
    const patientId = patientPayload?.id ?? patientPayload?.patient?.id ?? null;

    // Upload 1 synthetic 2D study (512x512 PNG) + 3 concurrent uploads
    const pngBuf = makeSyntheticPng(512, 512);
    async function uploadSyntheticStudy(label) {
      const form = new FormData();
      if (patientId) form.append('patientId', String(patientId));
      form.append('originalFolderName', label);
      form.append('files', new Blob([pngBuf], { type: 'image/png' }), `${label}.png`);
      return timedFetch(`${BASE_URL}/api/v1/x-core/upload`, {
        method: 'POST',
        headers: authHeaders,
        body: form,
      });
    }

    const singleUpload = await uploadSyntheticStudy('single_bench_opg');
    const uploadedStudy = JSON.parse(singleUpload.body.toString('utf8'));
    const studyId = uploadedStudy?.study?.id || uploadedStudy?.id;
    const studyFolder = uploadedStudy?.study?.folderName || uploadedStudy?.folderName;

    const afterSingleUpload = sampleProcess(child.pid);

    const tConc = performance.now();
    const concUploads = await Promise.all([
      uploadSyntheticStudy('conc_bench_1'),
      uploadSyntheticStudy('conc_bench_2'),
      uploadSyntheticStudy('conc_bench_3'),
    ]);
    const concUploadWallMs = +(performance.now() - tConc).toFixed(2);
    const afterConcUpload = sampleProcess(child.pid);

    // Core endpoint timings & network payload sizes
    const endpoints = {};
    endpoints.health = await timedFetch(`${BASE_URL}/api/v1/health`);
    endpoints.authMe = await timedFetch(`${BASE_URL}/api/v1/auth/me`, { headers: authHeaders });
    endpoints.patientsList = await timedFetch(`${BASE_URL}/api/v1/patients`, { headers: authHeaders });
    endpoints.studiesList = await timedFetch(`${BASE_URL}/api/v1/x-core/studies`, { headers: authHeaders });
    endpoints.studyDetail = await timedFetch(`${BASE_URL}/api/v1/x-core/studies/${studyId}`, { headers: authHeaders });
    endpoints.gallery = await timedFetch(`${BASE_URL}/gallery/${studyFolder}`, { headers: authHeaders });
    const galleryJson = JSON.parse(endpoints.gallery.body.toString('utf8'));
    const firstSeriesUid = galleryJson?.series?.[0]?.series_uid;
    if (firstSeriesUid) {
      endpoints.image2dCold = await timedFetch(`${BASE_URL}/image/${studyFolder}/${encodeURIComponent(firstSeriesUid)}`, { headers: authHeaders });
      endpoints.image2dWarm = await timedFetch(`${BASE_URL}/image/${studyFolder}/${encodeURIComponent(firstSeriesUid)}`, { headers: authHeaders });
      endpoints.thumb = await timedFetch(`${BASE_URL}/thumbnail/${studyFolder}/${encodeURIComponent(firstSeriesUid)}`, { headers: authHeaders });
    }
    endpoints.storageQuota = await timedFetch(`${BASE_URL}/api/v1/x-core/storage`, { headers: authHeaders });
    endpoints.adminStorageSummary = await timedFetch(`${BASE_URL}/api/v1/admin/storage/summary`, { headers: adminHeaders });
    endpoints.adminOverview = await timedFetch(`${BASE_URL}/api/v1/admin/overview`, { headers: adminHeaders });

    // Concurrency ramp test (SRPA-04): 1, 5, 10, 25, 50, 100 concurrent active users
    const concurrencyLevels = MODE === 'resource' ? [] : [1, 5, 10, 25, 50, 100];
    const capacityResults = [];
    for (const users of concurrencyLevels) {
      const roundsPerUser = users <= 25 ? 4 : 2;
      const metaLatencies = [];
      const imgLatencies = [];
      let okCount = 0;
      let errCount = 0;
      const tStart = performance.now();

      await Promise.all(
        Array.from({ length: users }, async (_, idx) => {
          for (let r = 0; r < roundsPerUser; r += 1) {
            const pick = (idx + r) % 4;
            try {
              if (pick === 0) {
                const res = await timedFetch(`${BASE_URL}/api/v1/patients`, { headers: authHeaders });
                metaLatencies.push(res.totalMs);
                if (res.ok) okCount += 1; else errCount += 1;
              } else if (pick === 1) {
                const res = await timedFetch(`${BASE_URL}/api/v1/x-core/studies`, { headers: authHeaders });
                metaLatencies.push(res.totalMs);
                if (res.ok) okCount += 1; else errCount += 1;
              } else if (pick === 2) {
                const res = await timedFetch(`${BASE_URL}/api/v1/x-core/storage`, { headers: authHeaders });
                metaLatencies.push(res.totalMs);
                if (res.ok) okCount += 1; else errCount += 1;
              } else if (firstSeriesUid) {
                const res = await timedFetch(`${BASE_URL}/thumbnail/${studyFolder}/${encodeURIComponent(firstSeriesUid)}`, { headers: authHeaders });
                imgLatencies.push(res.totalMs);
                if (res.ok) okCount += 1; else errCount += 1;
              }
            } catch {
              errCount += 1;
            }
          }
        }),
      );

      const durationSec = Math.max(0.001, (performance.now() - tStart) / 1000);
      const totalReqs = okCount + errCount;
      const procSnap = sampleProcess(child.pid);
      capacityResults.push({
        users,
        totalReqs,
        okCount,
        errCount,
        errorRatePct: +((errCount / Math.max(1, totalReqs)) * 100).toFixed(2),
        rps: +(totalReqs / durationSec).toFixed(1),
        metaP50Ms: percentile(metaLatencies, 50),
        metaP95Ms: percentile(metaLatencies, 95),
        metaP99Ms: percentile(metaLatencies, 99),
        imgP95Ms: percentile(imgLatencies, 95),
        rssMb: procSnap?.rssMb ?? null,
        privateMb: procSnap?.privateMb ?? null,
        threads: procSnap?.threads ?? null,
        handles: procSnap?.handles ?? null,
      });
    }

    // Brief post-load settle check (3 seconds)
    await new Promise((r) => setTimeout(r, 3000));
    const postLoadSample = sampleProcess(child.pid);

    // Strip raw buffers before outputting JSON summary
    const cleanEndpoints = Object.fromEntries(
      Object.entries(endpoints).map(([k, v]) => [
        k,
        {
          status: v.status,
          ttfbMs: v.ttfbMs,
          totalMs: v.totalMs,
          bytes: v.bytes,
          cacheControl: v.cacheControl,
          contentEncoding: v.contentEncoding,
          contentType: v.contentType,
        },
      ]),
    );

    const report = {
      timestamp: new Date().toISOString(),
      host: {
        platform: process.platform,
        arch: process.arch,
        cpus: os.cpus().length,
        cpuModel: os.cpus()[0]?.model || 'unknown',
        totalRamGiB: +(os.totalmem() / 1073741824).toFixed(2),
        nodeVersion: process.version,
      },
      startupMs,
      samples: {
        idle: idleSample,
        afterSingleUpload,
        afterConcUpload,
        postLoad: postLoadSample,
      },
      uploads: {
        syntheticPngBytes: pngBuf.length,
        singleUploadMs: singleUpload.totalMs,
        singleUploadStatus: singleUpload.status,
        concurrent3WallMs: concUploadWallMs,
        concurrent3Statuses: concUploads.map((u) => u.status),
      },
      auth: {
        loginAdminMs: loginAdmin.totalMs,
        registerMs: regRes.totalMs,
        loginDentistMs: loginDentist.totalMs,
      },
      endpoints: cleanEndpoints,
      capacityResults,
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (child && !child.killed) {
      child.kill();
      await new Promise((r) => setTimeout(r, 500));
    }
    try {
      runPsql(psqlBin, 'postgres', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}';`);
      runPsql(psqlBin, 'postgres', `DROP DATABASE IF EXISTS ${dbName};`);
    } catch {
      // ignore cleanup error
    }
    try {
      fs.rmSync(storageRoot, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

run().catch((err) => {
  console.error('[bench] FAILED:', err);
  process.exit(1);
});
