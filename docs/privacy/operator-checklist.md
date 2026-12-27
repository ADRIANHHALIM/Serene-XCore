# Serene X-Core — Daftar Periksa Konfirmasi Operator Produksi

- **Tanggal:** 2026-12-27
- **Tujuan:** Memisahkan secara tegas **fakta teknis yang terverifikasi dari kode sumber** dari **deklarasi operasional produksi** yang wajib dikonfirmasi, diisi, dan ditandatangani oleh penyelenggara sebelum mempublikasikan dokumen hukum final atau memproses data pasien nyata.

---

## Bagian A — Fakta Teknis yang Sudah Terverifikasi dari Kode Sumber

Butir-butir berikut terverifikasi langsung pada cabang `security/privacy-data-governance`:

1. **Hashing kata sandi:** Argon2 dengan salt acak per akun (`crates/xcore-server/src/auth.rs`).
2. **Persetujuan pendaftaran & pencatatan versi:** Akun baru berstatus `pending`, diaktifkan hanya oleh `platform_admin`; menyimpan `privacy_acknowledged_at`, `privacy_policy_version`, `terms_version`, dan `marketing_consent` opsional terpisah (default `false`).
3. **Otorisasi sumber daya:** Default deny; pemeriksaan kepemilikan, keanggotaan klinik aktif, penugasan DPJP, berbagi studi langsung (`can_edit`), dan berbagi kasus per-resource (`include_implant_plan`, `include_reports`).
4. **Integritas citra diagnostik:** Kompresi lossless (Zstd & WebP lossless); tidak ada kompresi lossy pada citra diagnostik; tidak ada anonimisasi DICOM/piksel otomatis.
5. **Penghapusan aktif teramati:** `xcore_deletion_jobs` mencatat status `pending` / `partial_cleanup_failed` / `completed` tanpa PII, membersihkan direktori studi, blob capture tak dirujuk, dan direktori laporan kasus, serta mengembalikan `202` jika pembersihan disk parsial.
6. **Keamanan integrasi:** Webhook dibatasi peran non-mahasiswa, wajib HTTPS secara bawaan, bertanda tangan HMAC-SHA256, tanpa redirect otomatis, dilengkapi proteksi anti-SSRF (URL & DNS), dan payload diminimalkan ke pengenal tanpa nama pasien/judul bebas. Copilot dev (`xcore-agent`) tereliminasi sepenuhnya dari bundle produksi.
7. **Kuota & cache:** Kuota Free bawaan `10 GiB` (byte unggahan tersimpan + capture baru non-duplikat); `VOLUME_CACHE_MAX_MB` bawaan `8192 MiB` (8 GiB global LRU) tanpa menyentuh DICOM asli.
8. **Testimoni publik:** Wajib persetujuan publikasi eksplisit, pagar anti-identitas pasien, moderasi `pending` oleh admin, dan penarikan mandiri via kode referensi.

---

## Bagian B — Deklarasi Wajib Operator Produksi (Harus Diisi Sebelum Publikasi / Go-Live)

Gunakan status `[ ] Belum` / `[x] Terkonfirmasi` dan lampirkan bukti konfigurasi/kebijakan internal untuk setiap butir:

| # | Area Konfirmasi | Pertanyaan yang Wajib Dijawab Operator | Status | Deklarasi / Nilai Produksi Aktual |
|---:|---|---|---:|---|
| 1 | **Identitas Badan Hukum Operator** | Nama resmi badan hukum (PT / Yayasan / RSGM / FKG), NPWP/NIB, alamat kantor terdaftar, dan nomor pendaftaran PSE Lingkup Privat/Publik (Komdigi). | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 2 | **Peran Pengendali & Pemroses Data** | Penetapan tertulis kapan operator bertindak sebagai Pengendali Data (data akun, demo, testimoni) vs Pemroses Data atas nama klinik/RSGM (data pasien & citra), termasuk penandatanganan DPA institusi (`dpa-draft.md`). | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 3 | **Penyedia & Lokasi Hosting Aplikasi** | Nama penyedia cloud/server (mis. AWS, GCP, Biznet Gio, on-premise RSGM), negara/region pusat data, dan alasan bila berada di luar wilayah Republik Indonesia. | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 4 | **Lokasi Database & Penyimpanan Berkas** | Lokasi fisik PostgreSQL dan volume `STORAGE_ROOT` (apakah berada di region Indonesia untuk kepatuhan data kesehatan/rekam medis). | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 5 | **Enkripsi In-Transit & At-Rest** | Versi TLS minimum (wajib TLS 1.2/1.3 + HSTS pada reverse proxy), enkripsi disk volume `STORAGE_ROOT` (AES-256/LUKS/KMS), enkripsi database PostgreSQL, rotasi `JWT_SECRET` produksi (bukan default dev!), dan akses terkontrol ke secret. | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 6 | **Frekuensi & Retensi Backup** | Jadwal backup otomatis PostgreSQL & `STORAGE_ROOT`, enkripsi backup, lokasi backup, pengujian pemulihan berkala (restore drill), dan lama retensi sebelum backup kedaluwarsa/tertimpa. | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 7 | **Prosedur Penghapusan & Retensi Data** | Jadwal retensi per kategori data (pasien/rekam medis — pertimbangkan minimal 25 tahun sesuai Permenkes 24/2022 bila berlaku; akun ditolak/nonaktif; log server; outbox webhook; demo request; pengalaman ditarik), serta SOP admin menindaklanjuti `xcore_deletion_jobs` berstatus `partial_cleanup_failed` dan hasil `GET /api/v1/admin/storage/orphans`. | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 8 | **Prosedur Respons Insiden & Notifikasi Kebocoran** | Prosedur deteksi, isolasi, forensik, serta alur pemberitahuan tertulis maksimal **3×24 jam** kepada subjek data dan lembaga pengawas PDP (sesuai Pasal 46 UU No. 27 Tahun 2022) dan kepada institusi klinik terkait. | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 9 | **Kontak Privasi / Pejabat Pelindungan Data (DPO)** | Alamat email khusus privasi, unit/pejabat penanggung jawab (DPO apabila memenuhi ambang Pasal 53 UU PDP — termasuk pemrosesan data kesehatan berskala besar), dan SLA respons permintaan hak subjek data. | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 10 | **Daftar Subpemroses Aktif** | Daftar final seluruh subpemroses (cloud, DB, backup, CDN, DNS/WAF, font pihak ketiga vs self-hosted, email transaksional bila ada) dan mekanisme pemberitahuan perubahan subpemroses ke institusi. | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 11 | **Transfer Data Lintas Negara** | Identifikasi apakah ada data pribadi/kesehatan yang keluar dari Indonesia (termasuk Google Fonts, CDN marketing, webhook lintas negara, atau region cloud luar negeri) serta pemenuhan dasar hukum Pasal 56 UU PDP. | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 12 | **Konfigurasi Webhook Produksi** | Apakah fitur webhook dibuka untuk semua dokter atau dibatasi/dimonitor, konfirmasi bahwa `WEBHOOK_ALLOW_PRIVATE_URLS` **TIDAK** disetel ke `true` di produksi, serta egress firewall pada jaringan server produksi. | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 13 | **Status Integrasi AI / Copilot Produksi** | Konfirmasi tertulis bahwa `xcore-agent` / Anthropic SDK **tidak** dideploy dan tidak diproksi ke produksi; apabila suatu saat direncanakan, wajib melalui DPIA, perjanjian subpemroses AI, dan pembaruan disclosure terpisah. | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
| 14 | **Klasifikasi Regulasi Alat Kesehatan & Rekam Medis** | Konfirmasi konsultan hukum/regulasi mengenai posisi Serene X-Core (alat bantu visualisasi non-SaMD vs alat kesehatan perangkat lunak Kemenkes, serta integrasi/keterkaitan dengan RME & SATUSEHAT jika digunakan di fasyankes). | `[ ]` | `[PERLU KONFIRMASI OPERATOR]` |
