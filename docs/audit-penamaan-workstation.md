# Audit penamaan alat Serene X-Core

## Keputusan implementasi

Nama alat kini menggunakan istilah Inggris. Petunjuk pemakaian tetap berbahasa Indonesia. Buka **Command Palette** dengan Ctrl+K atau Cmd+K untuk mencari nama lama maupun nama baru. Tekan **?** untuk membuka **Keyboard Shortcuts**. Nama, petunjuk, dan alias ada di [kamus workstation](../frontend/src/pages/dentist-portal/x-core/workspace/strings.id.mjs). [Daftar pilihan](../frontend/src/pages/dentist-portal/x-core/workspace/commandOptions.mjs) menyatukan varian, pintasan, dan hak akses.

| Kelompok | Nama yang diterapkan |
|---|---|
| Navigasi | Select, Window/Level, Pan, Zoom |
| Pengukuran | Distance, Polyline, 3-Point Angle, Two-Line Angle, CEJ–Crest Ratio (%), Voxel Probe, Calibrate Scale |
| Anotasi | Arrow, Text Annotation, Ellipse, Freehand ROI, Freehand Drawing |
| Segmentasi | Region Growing, Interpolate Between Slices, 3D Paint, 3D Erase |
| Anatomi dan perencanaan | Locate Condyle, Mark Condylar Poles, Dental Arch, Mandibular Canal Tracing, Place Implant |

**Capture 2D Region** memakai bidang yang dipilih. Galeri menerima satu bidang MPR atau proyeksi ortografis 3D berskala. Untuk radiograf 2D, area lintas panel, perbandingan, atau area tanpa skala yang sesuai, pengguna dapat memilih **Download PNG**. Cuplikan ini tidak menyimpan skala medis. **Save View** mempertahankan fungsi menyimpan tampilan studi. Lihat [uji alur workstation](../frontend/e2e/workstation.spec.mjs).

## Audit sebelum implementasi

Bagian berikut mendokumentasikan temuan dan usulan awal. Keputusan implementasi di atas menggantikan usulan label Indonesia pada tabel audit.

**Rekomendasi utama** — Dahulukan nama yang memengaruhi cara pengguna membaca hasil atau memperkirakan dampak tindakan. Contohnya, “Lingkaran” dapat menghasilkan dua diameter berbeda, sedangkan “Hapus segmentasi” mengaktifkan kuas penghapus. Gunakan **Elips** dan **Kuas penghapus 3D**.

Audit mencakup workstation utama radiografi 2D dan CBCT pada revisi `fb4b161`. Ada 19 alat utama dan 6 varian tambahan. Dengan izin edit dan perencanaan penuh, 17 tersedia di 2D dan 23 di CBCT. Sebagian alat dibatasi lagi oleh bidang tampilan atau ketersediaan skala. Selain itu, ada 29 perintah untuk navigasi, tampilan, dan pengelolaan pekerjaan.

Semua 54 label ditemukan dalam berkas JavaScript yang disajikan server lokal. Fungsi ukur diuji dengan koordinat sintetis. Menu alat, pencarian, dan Bantuan diuji sebagai komponen terpisah di Chromium. Audit ini tidak mencakup sesi pasien setelah login, penampil lama `?ws=0`, modul eksperimental mesh, atau validasi akurasi klinis.

## Keputusan untuk 25 alat dan varian

Kolom usulan berisi teks yang dapat dipakai pada tombol atau menu. Nama yang sama berarti dipertahankan. Istilah Inggris dalam penjelasan bisa dijadikan kata kunci pencarian. Pintasan berulang dihitung dari alat lain, sebelum menggambar.

### Navigasi dan pengukuran

| ID | Saat ini | Usulan | Fungsi dan alasan |
|---|---|---|---|
| `select` | Pilih | Pilih | Memilih dan menyunting objek. Jelaskan juga fungsi memindahkan garis posisi di CBCT. |
| `window` | Kecerahan | **Kecerahan dan kontras** | Seret vertikal mengubah pusat rentang, horizontal mengubah lebarnya. Tambahkan *Window/Level* dan *W/L* di bantuan. |
| `pan` | Geser | Geser | Menggeser citra. Tambahkan *Pan* untuk pencarian. |
| `zoom` | Perbesar | **Zoom** | Seret ke atas untuk memperbesar dan ke bawah untuk memperkecil. |
| `distance` | Jarak | Jarak | Dua titik. Tampilkan mm atau piksel sesuai skala. |
| `path` | Panjang lengkung | **Panjang jalur** | Menjumlahkan ruas lurus antartitik. Kata kunci *Polyline*. |
| `angle` | Sudut | **Sudut 3 titik** | Titik kedua menjadi titik sudut. |
| `axes` | Sudut dua garis | Sudut dua garis | Empat titik menentukan dua arah. Urutan titik pada setiap garis memengaruhi hasil. |
| `perio` | Kehilangan tulang | **Rasio CEJ–puncak tulang (%)** | Hasil berupa posisi puncak tulang yang diukur dari CEJ sepanjang sumbu akar, dalam persen. |
| `probe` | Nilai abu | **Nilai voxel** | Membaca satu voxel terdekat. Tampilkan jenis skala di samping angka. Kata kunci *Probe* dan *nilai keabuan*. |
| `calibrate` | Kalibrasi skala | Kalibrasi skala | Dua ujung objek acuan dan panjang yang diketahui pada radiografi 2D. |

[OHIF](https://docs.ohif.org/user-guide/viewer/toolbar/) memakai istilah *Window/Level*, *Pan*, *Zoom*, *Probe* dan *Ellipse*. [DICOM PS3.3 C.11.2](https://dicom.nema.org/medical/dicom/current/output/chtml/part03/sect_C.11.2.html) mendefinisikan *Window Center* dan *Window Width*. [Carestream CS 3D Imaging](https://help.carestreamdental.com/rh/web/server/CS_3D_Imaging/projects_responsive/SMA22/Drawing_a_Polyline.htm) menjelaskan pengukuran panjang kumulatif beberapa ruas. Padanan Indonesia di sini merupakan usulan antarmuka X-Core.

### Anotasi dan segmentasi

| ID | Saat ini | Usulan | Fungsi dan alasan |
|---|---|---|---|
| `arrow` | Panah | Panah | Penunjuk dengan keterangan opsional. |
| `text` | Catatan | Catatan | Menempatkan teks di lokasi yang dipilih. |
| `ellipse` | Lingkaran | **Elips** | Dua sumbu bisa berbeda panjang. Hasil utama di layar berupa dua diameter. |
| `region` | Batas lesi | **Luas kontur bebas** | Kontur tertutup dengan klik atau goresan. Mengukur luas dalam mm² atau px². Pengguna bisa memberi label lesi jika sesuai. |
| `brush` | Kuas | **Gambar bebas** | Membuat goresan tanpa pengukuran atau perubahan volume. |
| `segment` | Tandai area | **Segmentasi 3D dari titik** | Klik untuk memulai perluasan area berdasarkan nilai voxel. Batas dapat dikoreksi. Hasilnya estimasi volume. |
| `segmentOutline` | Segmentasi per irisan | **Segmentasi antaririsan** | Pengguna menggambar kontur pada beberapa irisan. Aplikasi mengisi irisan di antaranya dengan interpolasi. |
| `segmentPaint` | Tambah segmentasi | **Kuas tambah 3D** | Menambahkan voxel pada segmen aktif atau memulai segmen jika belum ada pilihan. |
| `segmentErase` | Hapus segmentasi | **Kuas penghapus 3D** | Mengurangi voxel di jalur kuas. Segmen hilang jika seluruh isinya terhapus. |

Perbedaan antara *Paint*, *Erase* dan interpolasi kontur juga dipakai di [3D Slicer Segment Editor](https://slicer.readthedocs.io/en/latest/user_guide/modules/segmenteditor.html). Untuk menu sempit, gunakan nama grup **Segmentasi 3D** dengan pilihan **Dari titik**, **Antaririsan**, **Kuas tambah**, dan **Kuas penghapus**. Pertahankan nama lengkap pada tooltip dan label pembaca layar.

### Rahang, sendi dan implan

| ID | Saat ini | Usulan | Fungsi dan alasan |
|---|---|---|---|
| `joint` | Sendi rahang (TMJ) | **Tandai kondilus** | Klik kepala kondilus untuk memperkirakan sumbu dan celah sendi. Gunakan “Sendi rahang (TMJ)” untuk tata letak. |
| `jointPoles` | Sendi rahang, dua kutub | **Tandai dua kutub kondilus** | Dua klik di irisan aksial menentukan sumbu secara manual. |
| `arch` | Garis rahang | **Lengkung gigi** | Kurva acuan untuk rekonstruksi panoramik dan potongan melintang. |
| `nerve` | Lacak saraf | **Telusuri kanalis mandibula** | Pengguna menandai jalur kanal. Perhitungan CBCT memakai garis tengah beserta diameter model kanal. |
| `implant` | Tempatkan implan | Tempatkan implan | Menentukan posisi leher dan arah implan virtual. |

[Carestream](https://help.carestreamdental.com/rh/web/server/CS_3D_Imaging/projects_responsive/SMA22/Drawing_a_Trace_along_a_Dental_Arch.htm) membedakan kurva lengkung gigi dan [penelusuran kanal mandibula](https://help.carestreamdental.com/rh/web/server/CS_3D_Imaging/projects_responsive/SMA22/Drawing_a_Mandibular_Canal.htm). Istilah “kanalis mandibula” juga dipakai dalam [PNPK Tata Laksana Impaksi Gigi, Kementerian Kesehatan](https://www.kemkes.go.id/app_asset/file_content_download/1700096393655569895343e2.43668052.pdf#page=120). Untuk istilah kondilus dan TMJ, lihat [Jurnal Kedokteran Gigi Universitas Padjadjaran](https://jurnal.unpad.ac.id/jkg/article/download/21440/11774#page=2).

## Cara menamai hasil yang mudah disalahartikan

1. **Periodontal** — Gunakan **Rasio CEJ–puncak tulang (%)** pada alat dan hasil. Petunjuk yang disarankan berbunyi “Klik batas email–sementum (CEJ), puncak tulang alveolar, lalu apeks akar. Persentase dihitung dari CEJ ke arah apeks.” Kode memproyeksikan titik puncak ke sumbu CEJ–apeks, membatasi posisi ke 0–100%, dan menampilkan jarak bila skala memungkinkan. Angka 2 mm hanya dipakai untuk petunjuk “masih dalam batas normal”. Rumus tidak menguranginya. Sebaiknya hapus kesimpulan otomatis itu dari tooltip dan tampilkan jarak terukur. [Studi pengukuran radiografis](https://pubmed.ncbi.nlm.nih.gov/28774432/) menggunakan tiga penanda serupa. [Konsensus periodontitis](https://www.efp.org/fileadmin/uploads/efp/Documents/Campaigns/New_Classification/Reports/Consensus_report__Workgroup_2__Papapanou_et_al-2018-Journal_of_Clinical_Periodontology.pdf) memberi konteks untuk membedakan pengukuran dari penilaian klinis.
2. **Nilai voxel** — Gunakan “Nilai keabuan relatif” bila skala belum terverifikasi. Pada jalur yang diperiksa, fungsi [detect_true_hu](../crates/xcore-imaging/src/scalar_stats.rs#L208) memperkirakan skala dari puncak histogram. Status dan panel Info dapat menampilkan HU berdasarkan indikator tersebut. Sebaiknya tampilkan HU hanya jika sumber dan kalibrasinya mendukung. Lihat [tinjauan sistematis mengenai nilai keabuan CBCT dan HU](https://pubmed.ncbi.nlm.nih.gov/34148350/).
3. **Kanal mandibula** — Pada tombol gunakan “Telusuri kanalis mandibula”, di panel hasil “Kanalis mandibula kanan/kiri”, dan pada evaluasi implan 3D “Jarak ke dinding kanal yang ditandai”. Di 2D, nyatakan bahwa ukuran berasal dari proyeksi. Pertahankan “saraf” sebagai kata kunci pencarian.

## Perintah lain dan kontrol tampilan

| Saat ini | Usulan | Keterangan |
|---|---|---|
| Coretan | **Anotasi dan rencana** | Klik untuk mengatur visibilitas. Tahan Q untuk menyembunyikan sementara, termasuk garis posisi. |
| Hapus coretan | **Hapus objek…** | Menu dapat mencakup pengukuran, segmen, implan, jalur kanal, dan draf AI. Sebutkan kategori dan jumlah sebelum dihapus. Objek terkunci, lengkung gigi dan tampilan tersimpan dikecualikan. |
| Garis posisi | **Garis referensi** | Tambahkan *Crosshairs* sebagai kata kunci. |
| Simpan tampilan ini | **Simpan tampilan** | Menyimpan posisi dan pengaturan tampilan agar dapat dibuka kembali. |
| Capture 2D Region | **Simpan cuplikan 2D** | Memilih area lalu menyimpan gambar PNG ke galeri. Gunakan “Pilih area”, “Simpan cuplikan” dan “Cuplikan tersimpan di galeri” sepanjang alur. |
| Irisan / Panoramik / Implan / 3D / Sendi | **Irisan (MPR)** / **Panoramik CBCT** / **Irisan sejajar implan** / **Volume 3D** / **Sendi rahang (TMJ)** | Bedakan tata letak dari alat untuk membuat atau mengubah objek. |
| Tulang tembus pandang di 3D | **Transparansi volume 3D** | Kontrol menurunkan opasitas seluruh volume yang dirender. |
| Balik hitam putih / Cerminkan | **Inversi skala abu-abu** / **Cerminkan horizontal** | Bedakan pembalikan intensitas dari pertukaran sisi. |
| Putar ke kiri / Putar ke kanan | **Putar 90° ke kiri** / **Putar 90° ke kanan** | Sebutkan besar rotasi. |
| Mundur / Maju 1 mm di sepanjang rahang | **Mundur / Maju 1 mm di lengkung gigi** | Samakan dengan alat untuk mengubah kurva. |
| Kuas segmentasi lebih kecil / lebih besar | **Perkecil / Perbesar kuas 3D** | Sesuai dengan pengaturan ukuran kuas. |
| Cari | **Cari alat dan objek** | Pencarian juga mendukung nomor gigi. |

Pertahankan **Bandingkan**, **Citra sebelumnya di studi ini**, **Citra berikutnya di studi ini**, **Urungkan**, **Ulangi**, **Alat tetap aktif**, **Kembalikan tampilan**, **Buka atau tutup panel kanan**, **Buat laporan**, dan **Bantuan**. Untuk filter 2D, beri judul **Filter tampilan** dan jelaskan bahwa preset Karies, Saluran akar, dan Tulang tepi hanya mengubah tampilan kontras dan ketajaman.

## Masalah implementasi terkait penamaan

| Prioritas | Temuan | Tindak lanjut yang disarankan |
|---|---|---|
| Tinggi | Bantuan gagal dirender dalam pengujian komponen 2D dan CBCT dengan akses edit. Perintah `regionCapture` tidak memiliki pintasan, sementara `Key` memanggil `of.split`. Mode hanya lihat berhasil. | Di [ShortcutHelp](../frontend/src/pages/dentist-portal/x-core/workspace/components/Chrome.jsx#L324), tampilkan komponen tombol pintasan hanya bila ada nilai `key`. |
| Tinggi | Menu segmentasi mencetak `Y, Y` untuk tiga varian berbeda. | [ToolRail](../frontend/src/pages/dentist-portal/x-core/workspace/components/ToolRail.jsx#L10) perlu mengikuti urutan [VARIANTS](../frontend/src/pages/dentist-portal/x-core/workspace/state/measurements.mjs#L12). Tampilkan “Tekan Y berulang untuk berganti mode”. Dari alat lain urutannya titik → kontur → tambah → hapus. |
| Sedang | Pencarian “hapus segmentasi” dan “tambah segmentasi” tidak menghasilkan perintah. “Panjang lengkung” menampilkan Jarak dan Panoramik. | [Pencarian](../frontend/src/pages/dentist-portal/x-core/workspace/components/Chrome.jsx#L278) mencocokkan nama dan petunjuk perintah induk. Daftarkan enam varian sebagai pilihan langsung dan tambahkan alias Indonesia serta Inggris, termasuk nama lama. |
| Sedang | Nama cuplikan ditulis langsung di [tombol dan tooltip](../frontend/src/pages/dentist-portal/x-core/workspace/components/Chrome.jsx#L115), [overlay](../frontend/src/pages/dentist-portal/x-core/components/RegionCaptureOverlay.jsx#L263) dan [pesan hasil](../frontend/src/pages/dentist-portal/x-core/workspace/AnalysisWorkspace.jsx#L598). | Ambil label, petunjuk, pesan, dan nama aksesibel dari kamus terpusat. |
| Perlu uji integrasi | [Tata letak 3D](../frontend/src/pages/dentist-portal/x-core/workspace/AnalysisWorkspace.jsx#L134) memakai `volume`. Jalur cuplikan memeriksa `3d` saat [mengambil gambar](../frontend/src/pages/dentist-portal/x-core/workspace/AnalysisWorkspace.jsx#L505) dan [menentukan jenisnya](../frontend/src/pages/dentist-portal/x-core/workspace/AnalysisWorkspace.jsx#L548). | Periksa apakah cuplikan volume tersimpan sebagai `mpr_native` dan apakah skalanya benar pada beberapa tingkat zoom. Dampak pada berkas pasien belum diuji. |

## Bukti pengujian dan lokasi perubahan

- Pada skala sintetis 1 mm per piksel, elips 10 × 4 mm menghasilkan luas internal 31,42 mm². Pemformat hasil menampilkan dua diameter. Kontur persegi panjang 8 × 6 mm menghasilkan 48 mm². Jalur siku dengan ruas 3 dan 4 mm menghasilkan 7 mm. Dua garis tegak lurus menghasilkan 90°.
- Dengan CEJ di (0, 0), puncak di (3, 2), dan apeks di (0, 10), alat periodontal menghasilkan 20% dan 2 mm. Ini menunjukkan efek proyeksi ke sumbu akar.
- Tujuh tes yang sudah ada di `workspace/state` lulus. Pengujian menu, pencarian, dan Bantuan di atas dilakukan terpisah dari ketujuh tes tersebut.
- Mulai dari [daftar perintah](../frontend/src/pages/dentist-portal/x-core/workspace/toolRegistry.mjs), [kamus Indonesia](../frontend/src/pages/dentist-portal/x-core/workspace/strings.id.mjs), [perhitungan](../frontend/src/pages/dentist-portal/x-core/workspace/state/measurements.mjs#L112), [rumus periodontal](../frontend/src/pages/dentist-portal/x-core/utils/annotationGeometry.mjs#L839), [model kanal](../frontend/src/pages/dentist-portal/x-core/workspace/state/plan.mjs#L140), [nama objek](../frontend/src/pages/dentist-portal/x-core/workspace/describe.mjs#L11) dan [laporan](../frontend/src/pages/dentist-portal/x-core/workspace/state/figures.mjs#L390). Pertahankan ID internal, data tersimpan dan label yang ditulis pengguna.
