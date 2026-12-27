# Ketentuan Layanan Serene X-Core (Draf)

- **Status Dokumen:** `DRAF BELUM DITERBITKAN — Menunggu konfirmasi operator & tinjauan hukum sebelum publikasi.`
- **Versi:** `v0.9-draft`
- **Tanggal Efektif:** `[PERLU KONFIRMASI OPERATOR: Tanggal berlaku resmi]`
- **Rute Publik Aplikasi:** `/terms`

---

## 1. Pihak & Penerimaan Ketentuan

Ketentuan Layanan ini mengatur penggunaan platform web **Serene X-Core** yang diselenggarakan oleh `[PERLU KONFIRMASI OPERATOR: Nama badan hukum penyelenggara]`. Dengan mendaftar atau menggunakan layanan, Anda menyatakan memahami ketentuan ini beserta Kebijakan Privasi (`/privacy`) dan Penafian Klinis (`/clinical-disclaimer`).

---

## 2. Kelayakan Akun & Verifikasi

1. **Dokter Gigi:** Wajib mencantumkan nama lengkap, email aktif, dan nomor Surat Tanda Registrasi (**STR**) yang sah (serta NIDN opsional bila berafiliasi sebagai pendidik/DPJP).
2. **Mahasiswa Kedokteran Gigi / Koas:** Wajib menggunakan alamat email institusi kampus resmi dan Nomor Induk Mahasiswa (**NIM**) yang sah.
3. **Persetujuan Aktivasi:** Setiap akun baru berstatus `pending` dan tidak dapat masuk ke portal sebelum diverifikasi dan disetujui oleh admin platform. Penyelenggara berhak menolak atau menonaktifkan akun dengan identitas tidak valid atau melanggar ketentuan.
4. **Kerahasiaan Kredensial:** Pengguna bertanggung jawab menjaga keamanan kata sandi (minimal 8 karakter, mengandung angka dan karakter spesial) serta tidak membagikan sesi atau akun kepada pihak lain.

---

## 3. Kewajiban Terkait Data Pasien & Unggahan Radiografi

1. Pengguna menjamin bahwa setiap profil pasien, berkas DICOM, berkas Morita, dan radiograf 2D yang diunggah telah memiliki dasar kewenangan klinis atau pendidikan yang sah.
2. **Tidak Ada Anonimisasi Otomatis:** Serene X-Core menyimpan citra diagnostik secara utuh (*lossless*) tanpa menghapus header DICOM, *private tags*, ataupun teks identitas yang tercetak di piksel gambar. Jika pengguna mengunggah kasus untuk demonstrasi, pelatihan publik, atau riset tanpa identitas, pengguna wajib melakukan de-identifikasi penuh (termasuk pemotongan/penghapusan teks piksel) sebelum mengunggah.
3. Pengguna dilarang mengunggah konten melanggar hukum, perangkat lunak berbahaya, atau data pasien tanpa kewenangan.

---

## 4. Kolaborasi Klinis, Supervisi DPJP & Batas Pencabutan Akses

1. **Berbagi Studi & Kasus:** Pemilik studi dapat membagikan studi secara langsung (hanya lihat atau boleh edit hasil) maupun membagikan kasus melalui *Share Complete Case* dengan kontrol terpisah atas rencana implan/kanal saraf dan laporan PDF.
2. **Integritas Atribusi:** Pada mode edit kolaboratif, dokter penerima hanya dapat membuat atau mengubah anotasi miliknya sendiri dan tidak dapat menimpa atau menghapus anotasi pemilik studi maupun kolaborator lain. Nama dan email akun tampil bersama kontribusi kolaboratif.
3. **Batas Pencabutan:** Mencabut akses menghentikan akses berikutnya melalui aplikasi. Pencabutan berbagi kasus tidak otomatis mencabut berbagi studi langsung independen (dan sebaliknya); sistem menampilkan peringatan atas izin yang masih aktif. Pencabutan akses **tidak dapat** menarik paksa berkas PDF, citra, atau tangkapan layar yang sebelumnya telah diunduh ke perangkat penerima.
4. **Supervisi Akademik:** Pengajuan mahasiswa ke DPJP memberi akses baca-saja kepada DPJP tertugaskan untuk meninjau studi dan memberikan keputusan (`Approved`, `Revision Requested`, `Rejected`). Keputusan final bersifat terkunci untuk menjaga integritas catatan akademik.

---

## 5. Integrasi Webhook & Penggunaan Wajar

1. Pengelolaan webhook hanya tersedia bagi peran dokter gigi atau admin yang berwenang (tidak tersedia untuk mahasiswa).
2. Endpoint webhook wajib menggunakan `https://` yang sah dan dilarang diarahkan ke alamat internal/lokal/metadata infrastruktur.
3. Paket Free menyediakan kuota penyimpanan bawaan `10 GiB` per akun untuk byte unggahan studi tersimpan dan tangkapan 2D baru yang tidak terdeduplikasi. Ketentuan paket berbayar, ketersediaan layanan (SLA), dan batas tanggung jawab akan dilengkapi pada `[PERLU KONFIRMASI OPERATOR: Kebijakan komersial, SLA, dan batas pertanggungjawaban hukum]`.

---

## 6. Pengalaman Publik & Konten Pengguna

Pengguna yang mengirimkan pengalaman melalui halaman publik wajib memberikan persetujuan publikasi eksplisit, dilarang menyertakan data pengenal pasien, dan memahami bahwa setiap kiriman ditinjau moderator sebelum tayang serta dapat ditarik kembali kapan saja memakai kode referensi penarikan.

---

## 7. Hukum yang Berlaku & Penyelesaian Sengketa

`[PERLU KONFIRMASI OPERATOR & KONSULTAN HUKUM: Hukum Republik Indonesia, mekanisme musyawarah, serta forum penyelesaian sengketa yang disepakati]`
