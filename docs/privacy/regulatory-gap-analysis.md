# Serene X-Core — Analisis Kesenjangan Kesiapan Regulasi Indonesia

- **Tanggal:** 2026-12-27
- **Status:** Analisis Teknis Awal (Bukan Nasihat Hukum)

> [!CAUTION]
> **Bukan Klaim Kepatuhan Hukum:** Analisis ini disusun semata-mata berdasarkan inspeksi kode sumber dan dokumentasi teknis. Serene X-Core **belum dapat dinyatakan patuh hukum, tersertifikasi, atau disetujui secara regulasi** hanya dari analisis kode sumber. Seluruh simpulan hukum, dasar pemrosesan, jangka waktu retensi, dan kontrak institusi **wajib ditinjau oleh konsultan hukum berkualifikasi di Indonesia**.

---

## 1. Kerangka Regulasi yang Dinilai

1. **UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi (UU PDP)** — termasuk klasifikasi data kesehatan sebagai **Data Pribadi yang bersifat spesifik** (Pasal 4 ayat (2)), dasar pemrosesan (Pasal 20 ayat (2)), kewajiban Pengendali & Pemroses Data (Pasal 27–54), DPIA/penilaian dampak (Pasal 34), notifikasi kegagalan pelindungan data 3×24 jam (Pasal 46), penunjukan Pejabat Pelindungan Data / DPO (Pasal 53), dan transfer data ke luar wilayah hukum Indonesia (Pasal 56).
2. **Permenkes No. 24 Tahun 2022 tentang Rekam Medis** (bila Serene X-Core dipakai oleh fasilitas pelayanan kesehatan / klinik / RSGM sebagai bagian penyelenggaraan Rekam Medis Elektronik / RME) — termasuk keamanan & kerahasiaan data klinis, penyimpanan RME minimal **25 tahun** sejak tanggal kunjungan terakhir pasien (Pasal 39), kepemilikan isi rekam medis oleh pasien & dokumen oleh fasyankes, hak akses & jejak audit, serta interoperabilitas (SATUSEHAT bila dipersyaratkan).
3. **Kewajiban Penyelenggara Sistem Elektronik (PSE)** — PP No. 71 Tahun 2019 & Permenkominfo terkait pendaftaran PSE, keandalan sistem, pencatatan jejak audit, dan penempatan pusat data / rencana pemulihan bencana (*disaster recovery*).
4. **Tanggung Jawab Pengendali vs Pemroses Data Institusi** — pemisahan kewajiban antara klinik/RSGM/FKG (Pengendali Data pasien & mahasiswa) dengan operator Serene X-Core (Pemroses Data untuk data klinis, Pengendali Data untuk data akun/platform).

---

## 2. Pemetaan Dasar Pemrosesan (Non-Consent Lawful Bases — Pasal 20 ayat (2) UU PDP)

> [!IMPORTANT]
> Persetujuan (*consent*) **bukan** satu-satunya dasar hukum pemrosesan di bawah UU PDP dan sering kali **tidak tepat** sebagai satu-satunya dasar untuk layanan klinis maupun rekam medis wajib. Rincian berikut perlu divalidasi penasihat hukum:

| Aktivitas Pemrosesan | Dasar Hukum Potensial (Pasal 20(2) UU PDP) | Catatan Teknis & Hukum |
|---|---|---|
| Pembuatan akun, verifikasi STR/NIM, login, akses workstation | Pelaksanaan kewajiban perjanjian / permintaan subjek data (`Pasal 20(2)(b)`) | Persetujuan terpisah tidak boleh mencampur syarat layanan wajib dengan pemasaran opsional (telah dipisah di `RegisterPage.jsx`). |
| Pengelolaan data pasien, radiograf, laporan radiologi oleh klinik/RSGM | Kewajiban hukum fasyankes (Permenkes 24/2022, `Pasal 20(2)(c)`) & pemenuhan layanan kesehatan/perjanjian | Klinik/RSGM sebagai Pengendali Data wajib memastikan dasar hukum pengumpulan data dari pasien di fasilitasnya. |
| Pengajuan kasus mahasiswa & supervisi DPJP di FKG/RSGM | Tugas pendidikan/pelaksanaan perjanjian akademik & kepentingan sah pengawasan klinis | Studi terikat persetujuan DPJP dilindungi dari penghapusan sepihak (`409`). |
| Pengiriman informasi pembaruan/promosi opsional | Persetujuan eksplisit sah (`Pasal 20(2)(a)`) | Checkbox terpisah, tidak tercentang otomatis (`marketing_consent = false`), dicatat timestamp-nya. |
| Publikasi testimoni pengalaman pengguna di halaman publik | Persetujuan eksplisit sah (`Pasal 20(2)(a)`) | Wajib checkbox persetujuan eksplisit + pratinjau publik + moderasi + hak penarikan mandiri kapan saja. |
| Logging keamanan, otorisasi, anti-SSRF, pencegahan penyalahgunaan | Kepentingan sah yang proporsional (`Pasal 20(2)(f)`) | Log aplikasi dijaga agar tidak mencetak nama pasien atau MRN. |

---

## 3. Matriks Kesenjangan Regulasi (Gap Assessment)

| Area Regulasi | Kesiapan Teknis Saat Ini (Terverifikasi di Kode) | Kesenjangan (Gap) | Tindakan & Tinjauan Hukum yang Diperlukan |
|---|---|---|---|
| **Data Kesehatan sebagai Data Pribadi Spesifik (UU PDP Ps. 4(2) & Ps. 34)** | Otorisasi berbasis sumber daya (default deny), hashing Argon2, pembersihan cache browser klinis, proteksi metadata publik, webhook minimisasi & SSRF guard. | Belum ada **Penilaian Dampak Pelindungan Data Pribadi (DPIA)** formal (diwajibkan Ps. 34 untuk pemrosesan data spesifik berskala besar atau teknologi baru). Belum ada verifikasi enkripsi at-rest & TLS produksi. | Wajib menyusun DPIA sebelum onboarding klinik/RSGM dengan data pasien nyata; konfirmasi enkripsi at-rest/in-transit produksi. |
| **Hak Subjek Data (UU PDP Ps. 5–15: Akses, Koreksi, Hapus, Tarik Persetujuan, Portabilitas)** | Koreksi profil pasien (`PATCH /patients/{id}`), pencabutan berbagi, penghapusan studi/kasus teramati, ekspor PDF laporan, penarikan testimoni mandiri. | Belum ada fitur ekspor portabilitas akun lengkap (mis. bundel JSON/ZIP seluruh data pengguna/pasien) dan belum ada alur penghapusan/deaktivasi akun pengguna mandiri. | Tetapkan SOP layanan permintaan hak subjek data (SLA ≤ 3×24 jam untuk koreksi/penghentian pemrosesan sesuai UU PDP Ps. 39–43) dan pertimbangkan fitur ekspor & penutupan akun. |
| **Retensi Rekam Medis 25 Tahun vs Hak Penghapusan (Permenkes 24/2022 Ps. 39 vs UU PDP Ps. 43–44)** | Studi terikat kasus analisis atau persetujuan DPJP diblokir (`409`) dari penghapusan; penghapusan studi independen masih dimungkinkan oleh pemilik. | Jika digunakan sebagai RME resmi fasyankes, penghapusan permanen data klinis sebelum 25 tahun dapat melanggar Permenkes 24/2022. Sebaliknya, tanpa kebijakan retensi, data berpotensi disimpan tanpa batas waktu (melanggar prinsip pembatasan penyimpanan UU PDP). | Konsultan hukum & fasyankes wajib menetapkan apakah Serene X-Core adalah **sistem RME primer** (memerlukan mode *legal hold* / arsip 25 tahun) atau **workstation pelengkap** (rekam medis resmi tersimpan di SIMRS/RME klinik). |
| **Pencatatan Jejak Audit / Audit Trail (UU PDP Ps. 31 & Permenkes 24/2022)** | Terdapat riwayat penetapan pasien (`imaging_study_patient_assignments`), riwayat keputusan DPJP (`student_approval_events`), status penghapusan (`xcore_deletion_jobs`), dan outbox webhook. | Belum ada tabel *immutable access audit log* yang mencatat setiap peristiwa baca (*read*), unduh PDF, lihat gambar DICOM, login gagal, dan perubahan izin secara terpusat dengan kebijakan retensi log. | Evaluasi penambahan audit log akses klinis terpusat (tanpa menyimpan PII berlebih) sebelum penggunaan produksi di rumah sakit/klinik besar. |
| **Notifikasi Kegagalan Pelindungan Data 3×24 Jam (UU PDP Ps. 46)** | — (domain operasional). | Belum ada SOP tertulis respons insiden, klasifikasi insiden, kontak eskalasi, dan templat notifikasi 3×24 jam. | Operator wajib menetapkan SOP Incident Response dan mengujinya sebelum go-live. |
| **Penunjukan DPO / Pejabat Pelindungan Data (UU PDP Ps. 53)** | — (domain organisasi). | Belum ada DPO atau kontak privasi terkonfirmasi. Pemrosesan data kesehatan berskala besar umumnya memicu kewajiban DPO menurut Ps. 53(1)(c). | Konsultan hukum menilai kewajiban penunjukan DPO dan menerbitkan kontak resminya di `/privacy`. |
| **Transfer Data Lintas Negara (UU PDP Ps. 56)** | Kode produksi tidak mengirim data pasien ke layanan AI/analitik eksternal; namun `index.html` memuat Google Fonts dari server Google, dan `VITE_PUBLIC_MEDIA_BASE_URL` / webhook / lokasi cloud bergantung konfigurasi operator. | Lokasi server/database/backup produksi belum dikonfirmasi; koneksi Google Fonts belum di-self-host. | Konfirmasi lokasi server di Indonesia (atau verifikasi mekanisme transfer lintas negara Ps. 56) dan pertimbangkan self-hosting font `Inter` & `JetBrains Mono`. |
| **Pendaftaran PSE & Klasifikasi Perangkat Lunak Medis (SaMD)** | Halaman `/clinical-disclaimer` menyatakan Serene X-Core sebagai alat bantu visualisasi, bukan pengganti klinisi. | Status pendaftaran PSE (Komdigi) dan penilaian apakah fitur perencanaan implan/pengukuran CBCT termasuk alat kesehatan perangkat lunak (Kemenkes) belum dikonfirmasi. | **Wajib tinjauan hukum & regulasi alat kesehatan** sebelum pemasaran atau penggunaan klinis luas. |
| **Perjanjian Pengendali–Pemroses Data (DPA — UU PDP Ps. 51)** | Draf awal tersedia di [`dpa-draft.md`](./dpa-draft.md). | Belum ditinjau konsultan hukum dan belum ditandatangani dengan klinik/RSGM/FKG. | Gunakan `dpa-draft.md` sebagai dasar review hukum sebelum onboarding institusi mana pun. |

---

## 4. Ringkasan Butir yang Wajib Ditinjau Konsultan Hukum Berkualifikasi

1. Finalisasi peran Pengendali vs Pemroses Data pada skenario klinik mandiri, RSGM pendidikan (mahasiswa–DPJP), dan integrasi iframe/webhook SIMRS.
2. Penentuan status hukum Serene X-Core terhadap Permenkes No. 24 Tahun 2022 (RME primer vs alat bantu pelengkap) dan kewajiban interoperabilitas SATUSEHAT.
3. Penilaian regulasi alat kesehatan perangkat lunak (SaMD) atas modul visualisasi CBCT, tracing kanal saraf, dan perencanaan implan virtual.
4. Validasi teks final Kebijakan Privasi, Ketentuan Layanan, Penafian Klinis, Retensi Data, dan DPA institusi sebelum dicabut status drafnya.
5. Penilaian kewajiban DPIA (Ps. 34), DPO (Ps. 53), pendaftaran PSE, serta legalitas transfer data lintas negara (Ps. 56) berdasarkan topologi hosting final.
