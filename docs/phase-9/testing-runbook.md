# Menjalankan regresi Phase 9

Gunakan checkout bersih, Node 22, Rust stable, Chromium Playwright dan PostgreSQL loopback. Arahkan DATABASE_URL ke database tes khusus dengan nama berawalan xcore_test atau xcore_e2e. Gunakan data sintetis saja.

```bash
cargo fmt --all -- --check
cargo test --workspace
cargo build -p xcore-server
npm --prefix frontend ci
rg --files frontend -g '*.test.mjs' -0 | xargs -0 node --test
npm --prefix frontend run build
cd frontend
npx playwright install chromium
npx playwright test e2e/academic-workflow.spec.mjs e2e/workspace-review.spec.mjs e2e/multi-device-and-revocation.spec.mjs e2e/phase9-workflows.spec.mjs
```

Periksa hasil job per SHA di GitHub Actions. Simpan artefak yang hanya berasal dari fixture sintetis.
