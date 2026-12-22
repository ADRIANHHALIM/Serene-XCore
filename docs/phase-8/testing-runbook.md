# Testing Runbook

## Prasyarat
- Rust toolchain + `rustfmt`
- PostgreSQL 16+ (port `5433` untuk dev/test lokal)
- Node.js 22+ & `npm`
- Playwright Chromium (`npx --prefix frontend playwright install chromium`)

## 1. Rust & PostgreSQL Integration Tests
```powershell
$env:DATABASE_URL = "postgres://<user>:<password>@localhost:5433/xcore_phase8_test"
$env:VOLUME_CACHE_MAX_MB = "256"
cargo fmt --all -- --check
cargo test --workspace
```

## 2. Frontend Node Tests & Production Build
```powershell
node -e "
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.test.mjs') ? [path.join(d, e.name)] : []
  );
}
execFileSync(process.execPath, ['--test', ...walk('frontend/src').sort()], { stdio: 'inherit' });
"
npm.cmd --prefix frontend run build
```

## 3. Browser E2E Tests (Playwright)
Pastikan `xcore-server` (`:8080`) dan Vite dev server (`:5174`) berjalan terhadap database test terisolasi, lalu jalankan:
```powershell
npx --prefix frontend playwright test --config=frontend/playwright.config.mjs
```
