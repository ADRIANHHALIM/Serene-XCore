export const LEGAL_DOC_VERSION = 'v0.9-draft';
export const LEGAL_EFFECTIVE_DATE = '[BELUM BERLAKU — Menunggu konfirmasi operator & tinjauan hukum]';
export const LEGAL_AUDIT_DATE = '2026-12-27';

export const LEGAL_NAV_ITEMS = [
  { slug: 'privacy', path: '/privacy', shortLabel: 'Kebijakan Privasi', title: 'Kebijakan Privasi' },
  { slug: 'terms', path: '/terms', shortLabel: 'Ketentuan Layanan', title: 'Ketentuan Layanan' },
  { slug: 'clinical-disclaimer', path: '/clinical-disclaimer', shortLabel: 'Penafian Klinis', title: 'Penafian Klinis & Batasan Alat Bantu' },
  { slug: 'data-security', path: '/data-security', shortLabel: 'Keamanan Data', title: 'Keamanan Data & Arsitektur Akses' },
  { slug: 'data-retention', path: '/data-retention', shortLabel: 'Retensi & Penghapusan', title: 'Retensi, Penghapusan & Cadangan Data' },
  { slug: 'subprocessors', path: '/subprocessors', shortLabel: 'Subpemroses', title: 'Daftar Subpemroses & Transfer Eksternal' },
];

export const LEGAL_DOCUMENTS = {
  privacy: {
    slug: 'privacy',
    title: 'Kebijakan Privasi Serene X-Core',
    summary:
      'Penjelasan faktual mengenai data pribadi, data akun klinis/akademik, serta data pencitraan pasien yang diproses oleh aplikasi Serene X-Core beserta batasan yang masih menunggu konfirmasi operator produksi.',
    sections: [
      {
        id: 'identitas-operator',
        heading: '1. Identitas Operator & Peran Pemrosesan',
        paragraphs: [
          'Penyelenggara layanan: [PERLU KONFIRMASI OPERATOR: Nama badan hukum penyelenggara Serene X-Core, alamat domisili resmi, dan nomor pendaftaran PSE].',
          'Kontak pelindungan data pribadi (DPO / Privacy Contact): [PERLU KONFIRMASI OPERATOR: Alamat email resmi permintaan hak subjek data dan kanal eskalasi insiden].',
          'Untuk data akun pengguna (dokter gigi, mahasiswa, admin), operator bertindak sebagai Pengendali Data Pribadi. Untuk data pasien, radiograf, dan laporan analisis yang diunggah oleh fasilitas pelayanan kesehatan atau dokter gigi, klinik/institusi pengunggah bertindak sebagai Pengendali Data Pribadi, sedangkan operator Serene X-Core memproses data tersebut berdasarkan instruksi dan peran akses di aplikasi (lihat draf Perjanjian Pemrosesan Data / DPA institusi).',
        ],
      },
      {
        id: 'data-yang-dikumpulkan',
        heading: '2. Kategori Data yang Diproses',
        bullets: [
          'Data akun & verifikasi profesi: nama lengkap, alamat email, jenis akun (dokter gigi atau mahasiswa), nomor STR dan NIDN opsional (dokter gigi), NIM dan email kampus (mahasiswa), judul/spesialisasi/telepon opsional, status persetujuan admin, waktu dan versi pengakuan kebijakan privasi/ketentuan, serta pilihan terpisah komunikasi pembaruan opsional.',
          'Kredensial autentikasi: kata sandi disimpan hanya dalam bentuk hash Argon2 di PostgreSQL. Kata sandi teks biasa tidak disimpan dan tidak dapat dibaca kembali oleh sistem maupun admin.',
          'Data pasien & studi radiografi: profil pasien (nama, nomor rekam medis/MRN, tanggal lahir, jenis kelamin, telepon, email, catatan, dan referensi pasien eksternal bila digunakan), berkas DICOM/Morita/radiograf 2D asli (termasuk header DICOM, private tags, dan teks identitas yang tercetak di piksel gambar), serta berkas turunan (cache volume 3D/MPR, thumbnail, tangkapan 2D lossless WebP, render teranotasi, dan laporan PDF).',
          'Data kolaborasi & akademik: anotasi, pengukuran, rencana implan, tracing kanal saraf, kasus analisis, daftar penerima berbagi studi/kasus beserta izin baca/edit, serta pengajuan mahasiswa, catatan revisi, dan riwayat keputusan DPJP.',
          'Formulir publik: permintaan demo (nama, institusi, email) dan pengalaman pengguna (nama, peran, cerita yang baru diterbitkan setelah persetujuan eksplisit dan moderasi admin; alamat email disimpan terpisah secara privat dan tidak ditampilkan di halaman publik).',
        ],
      },
      {
        id: 'tujuan-dan-visibilitas',
        heading: '3. Tujuan Pemrosesan & Visibilitas Kepada Pihak Lain',
        paragraphs: [
          'Data akun digunakan untuk memverifikasi identitas profesi atau akademik, meninjau aktivasi akun oleh admin platform, menegakkan otorisasi per peran, dan menampilkan atribusi pembuat atau pengubah hasil analisis kepada kolaborator yang sah.',
          'Nama dan alamat email akun Anda dapat terlihat oleh dokter gigi yang Anda kirimi berbagi studi/kasus, DPJP atau mahasiswa dalam alur supervisi akademik yang terhubung, serta admin klinik/platform yang berwenang. Serene X-Core tidak menjual data pribadi atau data pasien.',
          'Dasar pemrosesan data tidak semata-mata bergantung pada persetujuan, melainkan juga pelaksanaan layanan klinis/akademik yang diminta pengguna, kewajiban hukum fasilitas pelayanan kesehatan terhadap rekam medis, serta kepentingan sah keamanan sistem — rincian dasar hukum final wajib dikonfirmasi bersama penasihat hukum sebelum publikasi.',
        ],
      },
      {
        id: 'penyimpanan-browser',
        heading: '4. Penyimpanan Lokal pada Browser',
        paragraphs: [
          'Browser menyimpan token sesi standalone di localStorage (atau token sesi embed di sessionStorage) serta sejumlah cache kerja klinis lokal (draf anotasi, tampilan irisan, rencana sementara, dan penanda keputusan) untuk menjaga kelangsungan kerja pada perangkat tersebut.',
          'Saat Anda menekan Sign Out atau sesi kedaluwarsa, aplikasi membersihkan token sesi, teks laporan di memori (typedReportStore), serta seluruh kunci cache klinis terdaftar di localStorage dan sessionStorage. Preferensi tampilan non-klinis (seperti tema gelap/terang dan status sidebar) dipertahankan pada perangkat.',
        ],
      },
      {
        id: 'hak-subjek-data',
        heading: '5. Hak Subjek Data & Penarikan Publikasi',
        paragraphs: [
          'Pengguna dapat memperbarui data akun/pasien sesuai kewenangan peran, mencabut izin berbagi studi atau kasus, meminta penghapusan studi yang tidak lagi terikat rujukan kasus atau catatan supervisi DPJP, serta menarik pengalaman publik kapan saja menggunakan kode penarikan yang diberikan saat pengiriman.',
          'Permintaan akses, koreksi, portabilitas, atau penghapusan akun yang memerlukan verifikasi operator dapat diajukan melalui [PERLU KONFIRMASI OPERATOR: Kanal kontak privasi resmi dan batas waktu tanggapan SLA].',
        ],
      },
    ],
  },

  terms: {
    slug: 'terms',
    title: 'Ketentuan Layanan Serene X-Core',
    summary:
      'Aturan penggunaan portal klinis, workstation radiografi 2D & CBCT, fitur berbagi kolaboratif, serta alur supervisi akademik mahasiswa–DPJP pada Serene X-Core.',
    sections: [
      {
        id: 'ruang-lingkup',
        heading: '1. Ruang Lingkup & Kelayakan Akun',
        paragraphs: [
          'Serene X-Core ditujukan bagi dokter gigi terdaftar (wajib mencantumkan nomor STR yang sah), mahasiswa kedokteran gigi/koas menggunakan email kampus dan NIM resmi, serta administrator yang ditunjuk oleh penyelenggara layanan [PERLU KONFIRMASI OPERATOR: Nama badan hukum].',
          'Setiap pendaftaran akun baru berstatus menunggu tinjauan (pending) dan baru aktif setelah disetujui oleh admin platform. Anda bertanggung jawab menjaga kerahasiaan kredensial masuk dan tidak membagikan akun kepada pihak lain.',
        ],
      },
      {
        id: 'kewajiban-data-pasien',
        heading: '2. Kewenangan Unggahan & Tanggung Jawab Klinis',
        bullets: [
          'Anda hanya boleh mengunggah berkas DICOM, Morita, radiograf 2D, dan data pasien yang secara sah berada dalam kewenangan praktik klinis atau supervisi pendidikan Anda.',
          'Serene X-Core tidak melakukan anonimisasi otomatis atas header DICOM maupun teks identitas yang tercetak pada piksel gambar. Jika identitas pasien tidak diperlukan (misalnya untuk demonstrasi atau riset), Anda wajib melakukan de-identifikasi penuh sebelum mengunggah.',
          'Keputusan diagnosis, perencanaan implan, evaluasi kanal saraf, serta tanda tangan laporan klinis sepenuhnya tetap menjadi tanggung jawab dokter gigi atau DPJP yang berwenang.',
        ],
      },
      {
        id: 'kolaborasi-dan-pencabutan',
        heading: '3. Berbagi Kasus, Supervisi DPJP & Batas Pencabutan',
        paragraphs: [
          'Pemilik studi dapat membagikan studi secara langsung (hanya lihat atau boleh edit hasil) maupun membagikan kasus lengkap melalui Share Complete Case dengan kontrol terpisah atas rencana implan/tracing saraf dan laporan PDF. Pada mode edit kolaboratif, penerima hanya dapat menambah dan mengubah anotasi miliknya sendiri serta tidak dapat menimpa atau menghapus anotasi milik pemilik studi maupun dokter lain.',
          'Pencabutan akses menghentikan akses berikutnya melalui aplikasi, tetapi tidak membatalkan izin independen yang diberikan lewat jalur terpisah (misalnya berbagi studi langsung saat berbagi kasus dicabut) dan tidak dapat menarik berkas gambar, tangkapan layar, atau laporan PDF yang sebelumnya sudah diunduh penerima.',
        ],
      },
      {
        id: 'kuota-dan-batasan',
        heading: '4. Kuota Penyimpanan & Penggunaan Wajar',
        paragraphs: [
          'Akun paket Free memiliki kuota bawaan 10 GiB per akun (10.737.418.240 byte) untuk byte unggahan studi tersimpan dan tangkapan 2D baru yang tidak terdeduplikasi. Penyelenggara berhak menyesuaikan kebijakan paket, kuota, dan pemeliharaan layanan melalui pemberitahuan resmi [PERLU KONFIRMASI OPERATOR: Ketentuan SLA, tarif, dan hukum yang berlaku].',
        ],
      },
      {
        id: 'konten-publik',
        heading: '5. Pengiriman Pengalaman & Formulir Publik',
        paragraphs: [
          'Pengalaman pengguna yang dikirim melalui halaman publik tidak langsung tayang; setiap kiriman memerlukan persetujuan publikasi eksplisit dan moderasi admin sebelum ditampilkan. Pengguna dilarang mencantumkan nama pasien, nomor rekam medis, NIK, atau data pengenal pasien pada formulir publik.',
        ],
      },
    ],
  },

  'clinical-disclaimer': {
    slug: 'clinical-disclaimer',
    title: 'Penafian Klinis & Batasan Alat Bantu',
    summary:
      'Batasan fungsi visualisasi, pengukuran, perencanaan implan, dan status regulasi perangkat lunak klinis Serene X-Core.',
    sections: [
      {
        id: 'bukan-pengganti-dokter',
        heading: '1. Alat Bantu Visualisasi — Bukan Pengganti Pertimbangan Klinis',
        paragraphs: [
          'Serene X-Core menyediakan ruang kerja visualisasi radiografi 2D, irisan MPR CBCT, render volume 3D, pengukuran jarak/sudut, pencatatan posisi implan virtual, tracing kanal saraf, serta penyusunan laporan radiologi.',
          'Seluruh pengukuran, tampilan 3D, penandaan kanal saraf, dan simulasi implan bergantung pada akurasi kalibrasi perangkat pencitraan asal, kualitas berkas DICOM/radiograf yang diunggah, serta verifikasi langsung oleh klinisi. Perangkat lunak ini tidak menggantikan pemeriksaan klinis langsung maupun penilaian profesional dokter gigi atau spesialis radiologi kedokteran gigi.',
        ],
      },
      {
        id: 'status-regulasi-alkes',
        heading: '2. Status Regulasi Perangkat Lunak Kesehatan',
        paragraphs: [
          'Status izin edar atau klasifikasi Software as a Medical Device (SaMD): [PERLU KONFIRMASI OPERATOR: Cantumkan status resmi regulasi Kementerian Kesehatan RI / izin edar alat kesehatan bila berlaku, atau nyatakan secara eksplisit bahwa versi ini digunakan terbatas untuk visualisasi pendukung / pendidikan internal].',
          'Tidak ada klaim sertifikasi medis, persetujuan regulator, atau uji validasi klinis independen yang dibuat berdasarkan inspeksi kode sumber semata.',
        ],
      },
      {
        id: 'batasan-perangkat-dan-kompresi',
        heading: '3. Batasan Perangkat Tampilan & Integritas Citra Diagnostik',
        bullets: [
          'Workstation analisis klinis dirancang untuk layar desktop/monitor diagnostik dan secara sengaja dibatasi agar tidak dibuka pada layar ponsel demi menjaga kejelasan pembacaan medis.',
          'Berkas radiografi diagnostik disimpan menggunakan kompresi lossless (Zstd untuk berkas medis memenuhi syarat, WebP lossless untuk tangkapan 2D, dan citra lossless pada PDF) tanpa kompresi lossy pada citra diagnostik pasien.',
          'Pengukuran pada radiograf 2D memerlukan kalibrasi skala piksel (mm/piksel) dari header DICOM atau referensi objek terukur; tanpa sumber skala valid, hasil tidak boleh dipakai sebagai ukuran milimeter absolut.',
        ],
      },
      {
        id: 'status-ai-copilot',
        heading: '4. Status Fitur Asisten AI (Copilot)',
        paragraphs: [
          'Pada kode produksi saat ini, fitur Copilot terkunci hanya untuk lingkungan pengembangan lokal (`import.meta.env.DEV && VITE_COPILOT_PROXY`) dan tidak aktif pada build produksi. Apabila operator suatu saat berencana mengaktifkan fitur AI pada produksi, kebijakan pemrosesan data dan persetujuan klinis terpisah wajib diterbitkan sebelum aktivasi.',
        ],
      },
    ],
  },

  'data-security': {
    slug: 'data-security',
    title: 'Keamanan Data & Arsitektur Akses',
    summary:
      'Ringkasan kontrol keamanan teknis yang terverifikasi pada kode sumber Serene X-Core serta kontrol infrastruktur yang memerlukan konfirmasi operator produksi.',
    sections: [
      {
        id: 'kontrol-terverifikasi-kode',
        heading: '1. Kontrol Keamanan yang Terverifikasi pada Aplikasi',
        bullets: [
          'Hashing kata sandi: kata sandi di-hash menggunakan Argon2 dengan salt acak per akun; kebijakan kata sandi mensyaratkan minimal 8 karakter termasuk angka dan karakter spesial.',
          'Otorisasi eksplisit berbasis sumber daya: backend memeriksa kepemilikan, keanggotaan klinik aktif, penugasan DPJP, izin berbagi langsung (baca/edit), serta izin per-resource pada berbagi kasus (implant plan & laporan PDF terpisah). Default adalah menolak akses (default deny).',
          'Perlindungan kolaborasi: penerima berbagi studi dengan izin edit tidak dapat mengubah atau menghapus anotasi milik pemilik studi maupun dokter lain; hanya pemilik studi atau pembuat anotasi yang berwenang mengubahnya.',
          'Keamanan header HTTP & CORS: server menerapkan Content-Security-Policy (frame-ancestors), X-Content-Type-Options: nosniff, Referrer-Policy: strict-origin-when-cross-origin, serta daftar origin CORS eksplisit.',
          'Perlindungan integrasi webhook: pengelolaan webhook dibatasi pada peran non-mahasiswa, menandatangani payload dengan HMAC-SHA256, menonaktifkan redirect HTTP otomatis, mewajibkan HTTPS secara bawaan, serta memblokir alamat loopback, IP privat, dan metadata cloud (anti-SSRF) baik saat pendaftaran maupun resolusi DNS.',
          'Isolasi data publik & sesi browser: tautan berbagi publik menyembunyikan nama dan ID pasien dari metadata DICOM; logout membersihkan token dan kunci cache klinis di browser.',
        ],
      },
      {
        id: 'kontrol-menunggu-konfirmasi-operator',
        heading: '2. Kontrol Infrastruktur yang Wajib Dikonfirmasi Operator',
        bullets: [
          'Enkripsi in-transit (TLS/HTTPS): [PERLU KONFIRMASI OPERATOR: Konfigurasi reverse proxy, versi TLS minimum, dan kebijakan HSTS pada domain produksi].',
          'Enkripsi at-rest: [PERLU KONFIRMASI OPERATOR: Enkripsi volume disk STORAGE_ROOT, enkripsi database PostgreSQL, dan manajemen kunci].',
          'Lokasi pemrosesan & hosting: [PERLU KONFIRMASI OPERATOR: Nama penyedia cloud/server dan negara/wilayah pusat data].',
          'Akses operasional & audit log infrastruktur: [PERLU KONFIRMASI OPERATOR: Daftar personel berwenang, MFA/SSH bastion, serta prosedur respons insiden dan notifikasi kebocoran data 3×24 jam sesuai UU PDP].',
        ],
      },
      {
        id: 'tidak-ada-klaim-sertifikasi',
        heading: '3. Batas Klaim Keamanan',
        paragraphs: [
          'Halaman ini hanya menyatakan kontrol teknis yang benar-benar ada di kode sumber dan menandai hal yang harus dipastikan oleh operator produksi. Dokumen ini bukan klaim sertifikasi ISO 27001, HIPAA, SOC 2, maupun audit penetrasi pihak ketiga.',
        ],
      },
    ],
  },

  'data-retention': {
    slug: 'data-retention',
    title: 'Retensi, Penghapusan & Cadangan Data',
    summary:
      'Bagaimana penghapusan aktif bekerja pada database dan penyimpanan berkas, perlindungan catatan wajib, kuota penyimpanan, serta perbedaan dengan kedaluwarsa backup.',
    sections: [
      {
        id: 'mekanisme-penghapusan',
        heading: '1. Semantik Penghapusan yang Aman & Teramati',
        bullets: [
          'Perlindungan integritas catatan: studi yang masih dirujuk oleh kasus analisis atau terikat pada pengajuan/persetujuan DPJP (pending, revisi, atau disetujui) dilindungi dari penghapusan langsung. Studi dengan akses berbagi aktif memerlukan pencabutan berbagi atau konfirmasi eksplisit.',
          'Konsistensi database & berkas aktif: setiap penghapusan studi atau kasus analisis mencatat pekerjaan penghapusan tanpa PII (xcore_deletion_jobs), menghapus direktori studi (berkas asli, thumbnail, cache volume) dan blob tangkapan 2D yang tidak lagi dirujuk, serta mengembalikan kuota penyimpanan sesuai byte yang dibebankan.',
          'Penanganan kegagalan parsial: apabila pembersihan berkas di disk gagal (misalnya karena galat izin filesystem), sistem tidak melaporkan penghapusan tuntas (mengembalikan status parsial yang dapat diulang secara idempoten hingga tuntas).',
          'Pemindaian berkas yatim (orphan): administrator platform dapat menjalankan pemindaian baca-saja untuk mengidentifikasi berkas sisa di disk tanpa melakukan penghapusan destruktif otomatis.',
        ],
      },
      {
        id: 'penyimpanan-aktif-vs-backup',
        heading: '2. Perbedaan Penyimpanan Aktif vs Cadangan (Backup)',
        paragraphs: [
          'Penghapusan melalui aplikasi bekerja pada penyimpanan aktif (database PostgreSQL aktif dan direktori STORAGE_ROOT). Penghapusan aktif tidak menghapus salinan pada cadangan (backup) secara instan; salinan backup akan kedaluwarsa dan tertimpa mengikuti jadwal rotasi backup operator.',
          'Jadwal dan durasi retensi backup produksi: [PERLU KONFIRMASI OPERATOR: Frekuensi backup, enkripsi backup, lokasi penyimpanan backup, dan lama retensi rotasi].',
        ],
      },
      {
        id: 'jadwal-retensi-per-kategori',
        heading: '3. Jadwal Retensi per Kategori Data (Menunggu Penetapan Operator)',
        bullets: [
          'Rekam citra & laporan klinis pasien: [PERLU KONFIRMASI OPERATOR — perhatikan kewajiban penyimpanan rekam medis elektronik minimal 25 tahun pada fasilitas pelayanan kesehatan sesuai Permenkes No. 24 Tahun 2022 apabila digunakan sebagai bagian rekam medis resmi].',
          'Akun pengguna aktif, ditolak, atau dinonaktifkan: [PERLU KONFIRMASI OPERATOR].',
          'Catatan pengajuan akademik mahasiswa & keputusan DPJP: [PERLU KONFIRMASI OPERATOR bersama institusi FKG/RSGM].',
          'Outbox webhook, log server, permintaan demo, dan cerita pengalaman yang ditarik: [PERLU KONFIRMASI OPERATOR].',
        ],
      },
      {
        id: 'kuota-dan-cache',
        heading: '4. Kuota 10 GiB vs Cache Volume Turunan',
        paragraphs: [
          'Paket Free memberikan kuota bawaan 10 GiB per akun untuk byte unggahan studi yang tersimpan di disk dan tangkapan 2D baru yang tidak terdeduplikasi. Cache volume 3D turunan (.vti/.raw/.meta.json) dikelola terpisah dengan plafon bawaan 8 GiB global (`VOLUME_CACHE_MAX_MB=8192`) memakai pembersihan LRU otomatis tanpa menghapus berkas DICOM asli.',
        ],
      },
    ],
  },

  subprocessors: {
    slug: 'subprocessors',
    title: 'Daftar Subpemroses & Transfer Eksternal',
    summary:
      'Inventaris faktual seluruh koneksi keluar (outbound) dan layanan pihak ketiga yang ada pada kode sumber maupun yang bergantung pada konfigurasi operator.',
    sections: [
      {
        id: 'terverifikasi-di-kode',
        heading: '1. Koneksi Eksternal yang Terdeteksi di Kode Sumber',
        bullets: [
          'Google Fonts (fonts.googleapis.com & fonts.gstatic.com): dimuat oleh browser pengunjung dari index.html untuk font Inter dan JetBrains Mono; browser mengirimkan alamat IP dan User-Agent pengunjung ke Google saat memuat font. Tidak ada data pasien yang dikirim. Operator dapat memindahkan font ke self-hosted untuk menghilangkan koneksi ini.',
          'CDN Media Publik Opsional (VITE_PUBLIC_MEDIA_BASE_URL): kosong secara bawaan (seluruh aset marketing dilayani lokal). Bila diaktifkan operator, hanya digunakan untuk video & gambar marketing landing page — dilarang digunakan untuk data klinis pasien.',
          'Webhook Klinis (Konfigurasi Pengguna/Klinik): hanya aktif bila dokter gigi atau admin mendaftarkan URL HTTPS tujuan. Payload diminimalkan ke pengenal numerik/UUID dan status (tanpa nama pasien, judul kasus bebas, atau nama folder internal) serta ditandatangani HMAC-SHA256.',
          'Asisten AI Copilot (xcore-agent / Anthropic SDK): terkunci khusus lingkungan pengembangan lokal dan tidak aktif di build produksi.',
          'Analitik, pelacakan iklan, error monitoring pihak ketiga, dan layanan email eksternal: tidak terpasang di kode sumber saat ini.',
        ],
      },
      {
        id: 'subpemroses-infrastruktur-operator',
        heading: '2. Subpemroses Infrastruktur Produksi (Wajib Diisi Operator)',
        bullets: [
          'Penyedia komputasi & hosting aplikasi: [PERLU KONFIRMASI OPERATOR: Nama penyedia, negara/region, dan dasar transfer lintas negara bila di luar Indonesia].',
          'Penyedia database PostgreSQL terkelola (bila terpisah): [PERLU KONFIRMASI OPERATOR].',
          'Penyedia penyimpanan objek/disk & backup: [PERLU KONFIRMASI OPERATOR].',
          'Penyedia reverse proxy / WAF / DNS / CDN: [PERLU KONFIRMASI OPERATOR].',
          'Penyedia email transaksional (jika ditambahkan di masa depan): [PERLU KONFIRMASI OPERATOR — belum ada di kode saat ini].',
        ],
      },
    ],
  },
};
