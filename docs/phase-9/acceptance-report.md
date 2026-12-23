# Laporan penerimaan Phase 9

Phase 9A–9E tersedia sampai commit `f3cae59`. Pengujian lokal menggunakan basis data PostgreSQL terisolasi dan phantom sintetis.

| Suite | Lulus | Gagal | Diabaikan |
| --- | ---: | ---: | ---: |
| Rust workspace | 139 | 0 | 0 |
| Frontend Node | 471 | 0 | 0 |
| Chrome / Playwright | 5 | 0 | 0 |

Rust formatting, build Vite dan git diff check lulus. Build Vite tetap menampilkan peringatan ukuran chunk. Audit GitHub mencatat lima job lulus pada Phase 9F, termasuk E2E browser. Run Phase 9E dibatalkan dan cakupannya dijalankan kembali oleh Phase 9F. [Run Phase 9F](https://github.com/ADRIANHHALIM/Serene-XCore/actions/runs/51421536296)

## Bukti per kriteria

| ID | Kriteria | Bukti | Status |
| --- | --- | --- | --- |
| AC01 | Student memilih DPJP | Browser | PASS |
| AC02 | Student submit lewat UI | Browser | PASS |
| AC03 | DPJP menerima submission | Browser | PASS |
| AC04 | DPJP membuka workstation | Browser | PASS |
| AC05 | DPJP meminta revisi | Browser | PASS |
| AC06 | Student membaca catatan revisi | Browser | PASS |
| AC07 | Student mengirim ulang | Browser | PASS |
| AC08 | Approve dan reject | Browser | PASS |
| AC09 | Final decision lock | Browser + PostgreSQL | PASS |
| AC10 | Decision history | PostgreSQL | PASS |
| AC11 | Radiologist membuka analysis case | Browser | PASS |
| AC12 | Hasil analisis persisten | PostgreSQL | PASS |
| AC13 | Radiologist memilih penerima | Browser | PASS |
| AC14 | Share Complete Case | Browser | PASS |
| AC15 | Cross-clinic policy | PostgreSQL | PASS |
| AC16 | Shared With Me | Browser | PASS |
| AC17 | Workstation read-only yang sesuai | Browser | PASS |
| AC18 | Kesamaan hasil analisis | Kesimpulan read-only di Chrome dan persamaan item kasus melalui API | PASS |
| AC19 | Implant dan nerve sesuai izin | Implan dan tracing sintetis dibandingkan dengan data pemilik pada sesi penerima. Overlay tracing belum diperiksa secara visual. | PARTIAL |
| AC20 | PDF sintetis dibuka dari UI dan respons cocok dengan SHA-256 fixture. API menolak PDF saat izin dimatikan. | PASS |
| AC21 | Empat kombinasi dipilih lewat UI pemilik, dengan respons plan dan PDF diverifikasi pada sesi penerima yang sama. | PASS |
| AC22 | Read-only enforcement | Browser + PostgreSQL | PASS |
| AC23 | Akun tanpa grant ditolak | Browser + PostgreSQL | PASS |
| AC24 | Permission update | Browser + PostgreSQL | PASS |
| AC25 | Revoke | Browser + PostgreSQL | PASS |
| AC26 | Grant independen | Browser + PostgreSQL | PASS |
| AC27 | Isolasi multiple grant | PostgreSQL | PASS |
| AC28 | Sesi aktif mengikuti izin | Browser + PostgreSQL pada permintaan berikutnya | PASS |
| AC29 | Logout membersihkan cache klinis | Browser | PASS |
| AC30 | Isolasi antar-akun | Browser | PASS |


Bukti PostgreSQL merujuk pada suite workflow readiness dan phase9 authorization. Bukti browser merujuk pada empat spec penerimaan. Lihat batas tiap lingkungan sebelum memberi persetujuan UAT atau produksi. [Batas verifikasi](./known-limitations.md)

Phase 9E mengubah cara Gallery dan Analysis Case Workspace mengambil detail studi penerima lewat endpoint dengan pemeriksaan izin per studi. Diff tidak mencakup renderer, algoritme klinis atau layout workstation. UAT internal dan persetujuan produksi masih terbuka.


| Area | Status |
| --- | --- |
| Akademik | PASS pada browser sintetis dan PostgreSQL |
| Clinical sharing | PARTIAL. Visualisasi overlay tracing penerima masih terbuka pada AC19. |
| Authorization, read-only dan revocation | PASS untuk skenario otomatis yang dijalankan |
| PostgreSQL | PASS |
| Browser E2E | PASS untuk lima skenario |
| GitHub Actions | Phase 9F lulus 5/5 menurut audit. CI Phase 9G perlu verifikasi terpisah. |
| Workstation integrity | PASS pada review diff |
| Internal UAT | NOT RUN |
| Produksi | UNVERIFIED |
