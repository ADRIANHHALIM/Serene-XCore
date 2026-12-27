# Serene X-Core — Register Subpemroses & Transfer Data Eksternal

- **Status Dokumen:** `DRAF BELUM DITERBITKAN — Subpemroses infrastruktur wajib dilengkapi operator sebelum publikasi.`
- **Versi:** `v0.9-draft`
- **Tanggal Audit Kode:** 2026-12-27
- **Rute Publik Aplikasi:** `/subprocessors`

---

## 1. Koneksi Eksternal yang Terverifikasi di Kode Sumber

| Layanan / Komponen | Arah & Lokasi Kode | Data yang Dikirim | Aktif Secara Bawaan di Produksi? | Risiko & Catatan Pengendalian |
|---|---|---|---|---|
| **Google Fonts** (`fonts.googleapis.com`, `fonts.gstatic.com`) | Browser pengguna -> Google (`frontend/index.html:11-23`) | Alamat IP pengunjung, header HTTP `User-Agent`, `Referer` (tanpa data pasien atau isi klinis) | **Ya** | Memicu koneksi pihak ketiga saat memuat `Inter` & `JetBrains Mono`. Operator dapat melakukan *self-hosting* font untuk mengeliminasi koneksi ini sepenuhnya. |
| **CDN Media Publik Opsional** (`VITE_PUBLIC_MEDIA_BASE_URL`) | Browser pengunjung landing/auth -> URL CDN terkonfigurasi (`frontend/src/utils/publicMedia.js`) | Permintaan HTTP GET aset marketing statis (`panoramic.mp4`, `volume.mp4`, WebP publik) | **Tidak** (kosong secara bawaan; fallback otomatis ke aset lokal) | **Batas mutlak:** hanya untuk aset marketing landing/auth; dilarang keras memindahkan berkas DICOM, radiograf pasien, atau laporan PDF ke CDN publik. |
| **Endpoint Webhook Klinik** | Server `xcore-server` -> URL HTTPS pilihan dokter/admin (`crates/xcore-server/src/webhooks.rs`) | Hanya metadata peristiwa ter-minimisasi: `event`, `study_id` / `case_id` / `report_id`, `patient_id`, `external_patient_ref` (bila ada), `modality`, `status`, `download_url` relatif, `sha256_checksum` — **tanpa** nama pasien, judul kasus bebas, atau nama folder internal | **Tidak** (hanya aktif jika dokter/admin mendaftarkan langganan webhook) | Wajib HTTPS, tanda tangan HMAC-SHA256, `redirect::Policy::none()`, blokir peran mahasiswa, serta proteksi anti-SSRF pada validasi URL dan resolusi DNS. |
| **Asisten AI Copilot (`xcore-agent` / Anthropic SDK)** | Browser dev -> proxy Vite `/copilot/` -> `xcore-agent` -> Anthropic API (`talk.js:17`, `vite.config.mjs:170`, `xcore-agent/src/conversation.mjs`) | Prompt, gambar/dokumen terlampir (khusus sesi pengembang lokal) | **Tidak — Dinonaktifkan di Build Produksi** (`ZERO` referensi di `frontend/dist/assets/`) | Tidak dapat diaktifkan tidak sengaja di produksi (`import.meta.env.DEV` bernilai `false` saat build). Dilarang diaktifkan di produksi tanpa DPIA, DPA subpemroses AI, dan persetujuan eksplisit. |
| **Analitik, Pelacakan Iklan, Error Monitoring (Sentry/Datadog), Layanan Email (SMTP/SendGrid)** | Tidak ditemukan pada kode sumber (`grep` seluruh `frontend/src` & `crates/`) | Tidak ada | **Tidak** | Tidak boleh ditambahkan tanpa persetujuan eksplisit dan pembaruan register ini. |

---

## 2. Subpemroses Infrastruktur Produksi (Wajib Dilengkapi Operator)

Operator wajib mengisi tabel berikut sebelum go-live dan sebelum menerbitkan `/subprocessors`:

| Kategori Subpemroses | Nama Penyedia | Tujuan Pemrosesan | Lokasi Pusat Data (Negara/Region) | Transfer Lintas Negara (UU PDP Ps. 56)? | Status Konfirmasi |
|---|---|---|---|---|---|
| Komputasi & Hosting Aplikasi (`xcore-server`) | `[PERLU KONFIRMASI OPERATOR]` | Menjalankan backend & menyajikan frontend | `[PERLU KONFIRMASI OPERATOR]` | `[PERLU KONFIRMASI OPERATOR]` | `[ ] Belum` |
| Database PostgreSQL | `[PERLU KONFIRMASI OPERATOR]` | Menyimpan akun, profil pasien, anotasi, izin, audit | `[PERLU KONFIRMASI OPERATOR]` | `[PERLU KONFIRMASI OPERATOR]` | `[ ] Belum` |
| Penyimpanan Berkas (`STORAGE_ROOT`) & Backup | `[PERLU KONFIRMASI OPERATOR]` | Menyimpan DICOM/2D, capture, PDF, dan snapshot backup | `[PERLU KONFIRMASI OPERATOR]` | `[PERLU KONFIRMASI OPERATOR]` | `[ ] Belum` |
| Reverse Proxy / WAF / DNS / TLS | `[PERLU KONFIRMASI OPERATOR]` | Terminasi TLS/HTTPS, proteksi DDoS, routing domain | `[PERLU KONFIRMASI OPERATOR]` | `[PERLU KONFIRMASI OPERATOR]` | `[ ] Belum` |
| CDN Aset Marketing Publik (opsional) | `[PERLU KONFIRMASI OPERATOR — atau Tidak Digunakan]` | Distribusi video/gambar publik landing page saja | `[PERLU KONFIRMASI OPERATOR]` | `[PERLU KONFIRMASI OPERATOR]` | `[ ] Belum` |
| Layanan Email Transaksional (jika ditambahkan nanti) | `[PERLU KONFIRMASI OPERATOR — Belum Ada di Kode]` | Notifikasi akun / persetujuan admin | `[PERLU KONFIRMASI OPERATOR]` | `[PERLU KONFIRMASI OPERATOR]` | `[ ] Belum` |
