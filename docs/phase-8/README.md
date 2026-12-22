# Serene-XCore — Phase 8 Workflow Readiness

Dokumentasi ini merangkum kesiapan teknis dan hasil pengujian untuk dua workflow utama Serene-XCore pada tested code SHA `b8f5a55a45156736eaa93c83e456d43bddb3aa2e`.

## Daftar Dokumen
- [Academic Workflow (Student → DPJP)](./academic-workflow.md)
- [Clinical Workflow (Radiologist → Other Dentist)](./clinical-workflow.md)
- [Authorization Matrix](./authorization-matrix.md)
- [Implant & Nerve Concurrency](./implant-concurrency.md)
- [Testing Runbook](./testing-runbook.md)
- [Acceptance Report](./acceptance-report.md)
- [Release Readiness](./release-readiness.md)

## Ringkasan Status
- **Academic Workflow:** Terverifikasi melalui PostgreSQL integration test & Playwright E2E (`My Submissions`, `Request Revision`, `Resubmit Revision`, `Approve`, `Final Decision Lock`).
- **Clinical Workflow:** Terverifikasi melalui PostgreSQL integration test & Playwright E2E (server-side implant & nerve persistence, `Share Complete Case`, read-only recipient, 4-way permission matrix, dan atomic revocation).
- **Automated Gates:** Rust `89/89` PASS, Frontend Node `174/174` PASS, Vite build PASS, Playwright E2E `3/3` PASS.
