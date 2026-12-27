# Draf Perjanjian Pemrosesan Data Pribadi (Data Processing Agreement / DPA) — Institusi Klinis & Akademik

- **Status Dokumen:** `DRAF KERJA — BUKAN DOKUMEN HUKUM FINAL. Wajib ditinjau dan disahkan oleh konsultan hukum kedua belah pihak sebelum ditandatangani.`
- **Versi:** `v0.9-draft`
- **Referensi Regulasi Utama:** UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi (khususnya Pasal 51 tentang kewajiban Pemroses Data Pribadi) dan Permenkes No. 24 Tahun 2022 tentang Rekam Medis (apabila relevan).

---

## Para Pihak

Perjanjian Pemrosesan Data Pribadi ini ("**DPA**") dibuat pada tanggal `[PERLU KONFIRMASI: Tanggal]` oleh dan antara:

1. **Pengendali Data Pribadi ("Institusi"):** `[PERLU KONFIRMASI: Nama Klinik / RSGM / FKG / Institusi Kesehatan]`, beralamat di `[PERLU KONFIRMASI: Alamat Institusi]`, diwakili oleh `[PERLU KONFIRMASI: Nama & Jabatan]`.
2. **Pemroses Data Pribadi ("Penyelenggara"):** `[PERLU KONFIRMASI OPERATOR: Nama Badan Hukum Penyelenggara Serene X-Core]`, beralamat di `[PERLU KONFIRMASI OPERATOR: Alamat]`, diwakili oleh `[PERLU KONFIRMASI OPERATOR: Nama & Jabatan]`.

---

## Pasal 1 — Objek, Sifat & Tujuan Pemrosesan

1. Penyelenggara memproses Data Pribadi (termasuk **Data Pribadi Spesifik berupa data kesehatan/pencitraan radiografi gigi**) semata-mata berdasarkan instruksi terdokumentasi dari Institusi melalui penggunaan aplikasi Serene X-Core untuk keperluan:
   - penyimpanan dan penayangan radiografi 2D & CBCT 3D,
   - pencatatan pengukuran, anotasi, perencanaan implan, tracing kanal saraf, dan penyusunan laporan klinis,
   - kolaborasi berbagi studi/kasus antar dokter gigi yang ditunjuk Institusi, serta
   - supervisi akademik mahasiswa kedokteran gigi dan DPJP (khusus RSGM/FKG).
2. Penyelenggara dilarang memproses, menjual, atau menggunakan data pasien Institusi untuk tujuan di luar instruksi Institusi (termasuk pelatihan model AI) tanpa persetujuan tertulis terpisah.

---

## Pasal 2 — Kategori Subjek Data & Jenis Data

- **Subjek Data:** Pasien Institusi, dokter gigi/DPJP, tenaga klinik, dan mahasiswa kedokteran gigi yang terdaftar di bawah Institusi.
- **Jenis Data:** Profil pasien (`full_name`, `mrn`, `date_of_birth`, `gender`, kontak, catatan), berkas DICOM/Morita/2D asli (termasuk metadata & teks piksel *burned-in*), hasil analisis klinis, laporan PDF, serta catatan persetujuan akademik DPJP.

---

## Pasal 3 — Kewajiban Institusi (Pengendali Data)

1. Memastikan dasar hukum pemrosesan data pasien dan pemberitahuan privasi kepada pasien telah dipenuhi di lingkungan Institusi sebelum data diunggah ke Serene X-Core.
2. Mengelola hak akses internal (keanggotaan klinik aktif, penugasan DPJP, pemberian dan pencabutan berbagi studi/kasus) dan segera menonaktifkan akses personel yang tidak lagi bertugas.
3. Melakukan de-identifikasi penuh (termasuk *private tags* DICOM dan teks piksel *burned-in*) sebelum menggunakan studi untuk keperluan non-klinis, demonstrasi, atau pelatihan tanpa identitas.
4. Menentukan kebijakan retensi rekam medis sesuai Permenkes No. 24 Tahun 2022 dan menetapkan apakah Serene X-Core beroperasi sebagai arsip RME primer atau workstation pelengkap.

---

## Pasal 4 — Kewajiban Penyelenggara (Pemroses Data)

1. **Kerahasiaan Personel:** Memastikan seluruh personel operasional yang memiliki akses infrastruktur terikat kewajiban kerahasiaan tertulis dan prinsip hak akses minimal (*least privilege*).
2. **Keamanan Teknis & Organisasi (TOMs):**
   - Menjaga kontrol keamanan aplikasi yang terverifikasi (hashing kata sandi Argon2, otorisasi berbasis sumber daya default-deny, proteksi penimpaan anotasi kolaboratif, proteksi anti-SSRF & HMAC-SHA256 webhook, isolasi Copilot dev-only, dan pembersihan cache klinis browser saat logout).
   - Menjaga kontrol infrastruktur produksi yang dikonfirmasi pada Lampiran Konfigurasi Operator: `[PERLU KONFIRMASI OPERATOR: TLS 1.2+, enkripsi at-rest disk & PostgreSQL, lokasi pusat data Indonesia, manajemen kunci, backup terenkripsi]`.
3. **Subpemroses:** Penyelenggara hanya boleh melibatkan subpemroses yang tercantum pada [`subprocessor-register.md`](./subprocessor-register.md) dan wajib memberitahukan Institusi secara tertulis minimal `[PERLU KONFIRMASI: mis. 30 hari]` sebelumnya bila ada penambahan atau penggantian subpemroses yang memproses data pasien.
4. **Transfer Lintas Negara:** `[PERLU KONFIRMASI OPERATOR: Nyatakan apakah seluruh data pasien diproses dan disimpan sepenuhnya di wilayah Republik Indonesia, atau cantumkan mekanisme kepatuhan Pasal 56 UU PDP apabila ada pemrosesan lintas negara]`.

---

## Pasal 5 — Kegagalan Pelindungan Data (Insiden Keamanan)

1. Penyelenggara wajib memberitahukan Institusi secara tertulis tanpa penundaan yang tidak semestinya dan selambat-lambatnya dalam waktu `[PERLU KONFIRMASI: mis. 24 jam]` setelah mengetahui adanya kegagalan pelindungan data yang berdampak pada data Institusi, sehingga Institusi dapat memenuhi kewajiban pemberitahuan **3×24 jam** kepada subjek data dan lembaga pengawas PDP berdasarkan Pasal 46 UU No. 27 Tahun 2022.
2. Pemberitahuan mencakup fakta insiden, kategori data yang terdampak, waktu kejadian, langkah mitigasi yang telah diambil, dan kontak tim respons insiden `[PERLU KONFIRMASI OPERATOR: Kontak insiden 24/7]`.

---

## Pasal 6 — Bantuan Hak Subjek Data, Pengembalian & Penghapusan Data

1. Penyelenggara membantu Institusi memenuhi permintaan akses, koreksi, penghentian pemrosesan, dan penghapusan data pasien sesuai kemampuan teknis aplikasi.
2. **Pengakhiran Layanan:** Pada saat berakhirnya perjanjian utama, berdasarkan pilihan tertulis Institusi, Penyelenggara menyediakan periode ekspor selama `[PERLU KONFIRMASI: mis. 30–60 hari]` lalu menghapus data aktif Institusi (PostgreSQL & `STORAGE_ROOT`) dengan pelaporan status tuntas dari `xcore_deletion_jobs`.
3. **Batas Cadangan (Backup):** Kedua pihak memahami bahwa penghapusan pada penyimpanan aktif tidak menghapus salinan backup secara instan; salinan backup tetap terenkripsi, terisolasi, dan kedaluwarsa sesuai siklus rotasi `[PERLU KONFIRMASI OPERATOR: mis. 30 hari]`.

---

## Pasal 7 — Audit, Tinjauan & Ketentuan Penutup

1. Institusi berhak meminta ringkasan bukti kepatuhan keamanan teknis, daftar subpemroses terkini, serta hasil uji pemulihan backup paling banyak `[PERLU KONFIRMASI: 1 kali per tahun]` atau setelah terjadinya insiden keamanan.
2. Lampiran wajib sebelum penandatanganan:
   - Lampiran A: Daftar Konfigurasi Infrastruktur Operator yang telah terisi lengkap ([`operator-checklist.md`](./operator-checklist.md)).
   - Lampiran B: Register Subpemroses Final ([`subprocessor-register.md`](./subprocessor-register.md)).
   - Lampiran C: Jadwal Retensi & SLA Respons Insiden.
