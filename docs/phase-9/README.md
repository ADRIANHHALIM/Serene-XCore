# Serene-XCore — Phase 9: Academic Workflow, Clinical Collaboration & Authorization

Dokumentasi ini memetakan implementasi aktual, matriks otorisasi, analisis celah (*gap analysis*), dan *baseline* pengujian pada **Phase 9** setelah integrasi workstation terbaru (`AnalysisWorkspace`).

## Baseline & Ruang Lingkup

- **Repository:** `ADRIANHHALIM/Serene-XCore`
- **Branch:** `main`
- **Baseline SHA:** `60f959b019d1ce9aa6beb19dad3631a1d24bfb19` (`Merge pull request #1 from Gh05t666nero/feat/analysis-workspace`)
- **Workstation Freeze:** Desain visual, layout, toolbar, kualitas render VTK, shader, pencahayaan, transfer function, pipeline DICOM/CBCT/MPR/panoramic, algoritma pengukuran/implan/saraf/segmentasi/windowing, dan AI copilot **dibekukan** dan tidak diubah. Fokus Phase 9 eksklusif pada:
  1. **Academic Workflow** (`Student / Koas` → `Supervisor / DPJP`)
  2. **Clinical Workflow** (`Radiologist Dentist` → `Other Dentist / Specialist`)
  3. **Authorization** (sharing, read-only enforcement, permission enforcement, independent grants, and revocation)

## Daftar Dokumen Audit (Phase 9A)

- [Current Workflow & Resource Audit](./current-workflow-audit.md)
- [Authorization & Sharing Permission Matrix](./authorization-matrix.md)
- [Gap Analysis (P0–P3)](./gap-analysis.md)

## Baseline Pengujian Aktual (`60f959b`)

Pengujian dijalankan pada database PostgreSQL 16 terisolasi (`xcore_phase9_test`, port `5433`) tanpa menyentuh database utama `xcore`:

| Suite | Hasil | Catatan |
| :--- | :--- | :--- |
| `cargo fmt --all -- --check` | PASS | Tidak ada selisih format |
| `xcore-domain` | `18 passed; 0 failed; 0 ignored` | `tests/integration.rs` |
| `xcore-imaging` | `54 passed; 0 failed; 0 ignored` | `tests/integration.rs` |
| `xcore-report` | `15 passed; 0 failed; 0 ignored` | `3` unit + `12` integration |
| `xcore-server` | `49 passed; 0 failed; 0 ignored` | `3` unit + `46` integration |
| **Total Rust Workspace** | **`136 passed; 0 failed; 0 ignored`** | Wajib `DATABASE_URL` |
| Frontend Node Tests (`52` file `*.test.mjs`) | `469/470` lokal (macOS ARM64) / `470/470` CI (Ubuntu) | 1 gagal lokal di `radiograph.test.mjs:146` (`Math.max(...seen)` V8 stack overflow; lihat `GAP-9E-01`) |
| Frontend Production Build (`vite build`) | PASS (`6.13s`) | Ada chunk-size warning existing (>3 MB) |
| GitHub Actions CI (`51405153728`) | PASS (`4/4` jobs success) | `rust-fmt`, `rust-test`, `frontend-test`, `frontend-build` (belum ada job browser E2E) |

## Penerimaan dan UAT

- [Alur akademik](./academic-workflow.md)
- [Alur kolaborasi klinis](./clinical-workflow.md)
- [Laporan penerimaan AC01–AC30](./acceptance-report.md)
- [Runbook pengujian](./testing-runbook.md)
- [Checklist UAT internal](./uat-checklist.md)
- [Batas verifikasi](./known-limitations.md)
