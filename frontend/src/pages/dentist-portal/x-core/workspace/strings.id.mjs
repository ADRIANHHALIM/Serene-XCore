/** Every word the workspace shows. Components never contain literal copy. */
export const t = Object.freeze({
  back: 'Kembali ke galeri',
  noPatient: 'Belum terhubung ke pasien',
  readOnly: 'Hanya lihat',
  simulation: 'Untuk pendidikan dan simulasi',

  save: {
    idle: 'Belum ada perubahan',
    saving: 'Menyimpan…',
    saved: 'Tersimpan',
    failed: 'Belum tersimpan',
    retry: 'Coba lagi',
    conflict: 'Rencana diubah di tempat lain',
    reload: 'Muat ulang',
  },

  groups: { select: 'Pilih', navigate: 'Tampilan', measure: 'Ukur', annotate: 'Catatan', plan: 'Rencana' },

  // Printed under the signs in the rail, so they must fit in about eight letters.
  short: { select: 'Pilih', window: 'Jendela', pan: 'Geser', zoom: 'Zoom', distance: 'Jarak', angle: 'Sudut', probe: 'Nilai', arrow: 'Panah', text: 'Catatan', arch: 'Kurva', nerve: 'Saraf', implant: 'Implan', capture: 'Simpan' },
  rail: 'Alat',
  layouts: 'Tata letak',

  commands: {
    select: ['Pilih', 'Klik objek untuk memilih, seret titiknya untuk mengubah. Seret di citra untuk memindahkan garis bidik.'],
    window: ['Jendela (W/L)', 'Seret mendatar mengubah lebar, seret tegak mengubah tengah.'],
    pan: ['Geser', 'Seret untuk menggeser citra. Tahan Spasi untuk geser sementara.'],
    zoom: ['Perbesar', 'Seret ke atas untuk memperbesar. Ctrl + roda mouse juga bisa.'],
    distance: ['Jarak', 'Klik dua titik.'],
    angle: ['Sudut', 'Klik tiga titik. Titik kedua adalah puncak sudut.'],
    probe: ['Nilai abu', 'Klik satu titik untuk membaca nilai abu di voxel itu.'],
    arrow: ['Panah', 'Klik asal, lalu klik yang ditunjuk. Tulis keterangannya di panel kanan.'],
    text: ['Catatan', 'Klik tempatnya, lalu tulis di panel kanan.'],
    arch: ['Kurva lengkung', 'Geser titik di aksial, atau klik untuk menambah titik.'],
    nerve: ['Lacak saraf', 'Klik kanal di potongan melintang atau panoramik, urutannya bebas.'],
    implant: ['Tempatkan implan', 'Klik lehernya, lalu klik arah ujungnya. Panjang mengikuti ukuran yang tersedia.'],
    capture: ['Simpan tampilan ini', 'Masuk ke ringkasan dan bisa dibuka lagi persis seperti sekarang.'],
    archBack: ['Mundur 1 mm di lengkung', ''],
    archNext: ['Maju 1 mm di lengkung', ''],
    seeThrough: ['Tulang tembus pandang di 3D', ''],
    report: ['Ringkasan kasus', 'Semua hasil dalam satu halaman yang bisa dicetak.'],
    undo: ['Urungkan', ''],
    redo: ['Ulangi', ''],
    keepTool: ['Alat tetap aktif', 'Pakai alat berulang tanpa memilihnya lagi.'],
    invert: ['Balik hitam putih', ''],
    crosshairVisible: ['Tampilkan garis bidik', ''],
    resetViews: ['Kembalikan tampilan', 'Zoom, geser, jendela, dan slab ke awal. Objek tidak berubah.'],
    layoutMpr: ['MPR', 'Aksial, koronal, sagital, dan 3D pada satu skala.'],
    layoutArch: ['Lengkung', 'Panoramik dan potongan melintang di sepanjang rahang.'],
    layoutImplant: ['Implan', 'Dua bidang yang sejajar dengan implan terpilih.'],
    layoutVolume: ['3D', ''],
    inspector: ['Buka atau tutup panel kanan', ''],
    palette: ['Cari', ''],
    help: ['Daftar pintasan', ''],
  },

  planes: {
    axial: 'Aksial', coronal: 'Koronal', sagittal: 'Sagital', volume: '3D', pano: 'Panoramik', sections: 'Potongan melintang',
    across: 'Melintang implan', along: 'Memanjang implan',
  },
  cheek: 'Pipi',
  tongue: 'Lidah',
  proposed: 'dari kurva usulan',
  everyMm: (mm) => `tiap ${mm} mm`,
  teeth: { upper: 'Gigi atas, perkiraan letak', lower: 'Gigi bawah, perkiraan letak' },
  goToTooth: (tooth) => `Ke regio ${tooth} (perkiraan)`,
  midline: 'Garis tengah gigi',
  midlineHint: 'Geser ke garis tengah gigi supaya nomor giginya pas',
  archFailed: 'Lengkung rahang tidak dikenali otomatis di pemindaian ini.',
  seeThrough: 'Tembus pandang',
  noImplant: 'Belum ada implan. Tempatkan satu di potongan melintang.',
  implantSize: (diameter, length) => `Ø${formatNumber(diameter, Number.isInteger(Math.round(diameter * 1000) / 100) ? 1 : 2)} × ${formatNumber(length, 0)} mm`,
  refuse: {
    arch: 'Kurva hanya bisa diubah di aksial.',
    implantAxial: 'Tempatkan implan di potongan melintang, koronal, atau sagital.',
    pano: 'Panoramik meregangkan jarak. Pakai alat ini di potongan melintang.',
  },
  orientationDot: { known: 'Orientasi tercatat di DICOM', unknown: 'Orientasi tidak diketahui' },
  borders: { upper: 'Lebar panel atas', lower: 'Lebar panel bawah', middle: 'Tinggi panel' },
  maximize: 'Perbesar panel',
  restore: 'Kembalikan panel',
  sliceOf: (number, total) => `${number} / ${total}`,
  sliceSlider: (plane) => `Irisan ${plane}`,

  presets: { auto: 'Otomatis', bone: 'Tulang', teeth: 'Gigi', soft: 'Jaringan lunak', full: 'Rentang penuh' },
  custom: 'Diatur sendiri',

  inspector: {
    label: 'Kasus dan tampilan',
    matters: 'Perlu dicek',
    contents: 'Isi kasus',
    empty: 'Belum ada yang dibuat di pemindaian ini.',
    note: 'Catatan',
    notePlaceholder: { default: 'Tambah keterangan', arrow: 'Apa yang ditunjuk?', text: 'Tulis catatan', keyview: 'Judul tampilan' },
    onPlane: (plane) => `${plane}, diukur pada data asli`,
    lock: 'Kunci',
    unlock: 'Buka kunci',
    lockHint: 'Mencegah objek bergeser tanpa sengaja. Bukan tanda persetujuan.',
    remove: 'Hapus',
    hide: 'Sembunyikan',
    show: 'Tampilkan',
    showAll: 'Tampilkan semua',
    goTo: 'Tampilkan di citra',
    tooth: 'Regio',
    diameter: 'Diameter',
    length: 'Panjang',
    smaller: 'Lebih kecil',
    larger: 'Lebih besar',
    boneChecked: 'Akar dan dinding tulang sudah kulihat',
    sinusChecked: 'Akar, dinding tulang, dan dasar sinus sudah kulihat',
    align: 'Lihat sejajar implan',
    nervePoints: (count) => `${count} titik`,
    nerveOpen: (at, total) => `Titik ${at} dari ${total}: geser lingkarannya ke tengah kanal, atau`,
    nerveRight: 'Sudah tepat',

    pano: 'Tebal panoramik',
    sectionGap: 'Jarak potongan',
    sectionThickness: 'Tebal potongan',

    window: 'Jendela',
    windowLow: 'Batas hitam',
    windowHigh: 'Batas putih',
    center: 'Tengah',
    width: 'Lebar',
    invert: 'Balik hitam putih',

    slab: 'Tebal irisan',
    slabSingle: 'satu irisan',
    slabMean: 'Rata-rata',
    slabMax: 'Tertinggi (MIP)',

    scan: 'Pemindaian',
    voxel: 'Voxel',
    coverage: 'Cakupan',
    orientation: 'Orientasi',
    orientationKnown: 'dari DICOM',
    orientationUnknown: 'tidak diketahui',
    greyScale: 'Skala',
    trueHu: 'HU',
    relative: 'abu relatif',
    relativeNote: 'Nilai abu CBCT tidak setara HU dan tidak bisa dibandingkan antarpemindaian.',
  },
  kinds: { distance: 'Jarak', angle: 'Sudut', probe: 'Nilai abu', arrow: 'Panah', text: 'Catatan', nerve: 'Saraf', implant: 'Implan', arch: 'Kurva lengkung', keyview: 'Tampilan' },
  sides: { right: 'kanan', left: 'kiri', unknown: 'sisi tidak diketahui' },
  checks: { nerve: 'Saraf', implant: 'Implan lain', edge: 'Tepi pemindaian', bone: 'Akar dan tulang' },
  verdicts: { pass: 'Cukup', review: 'Cek dulu', fail: 'Terlalu dekat', open: 'Belum dinilai' },
  limit: (mm) => `batas ${formatNumber(mm, 0)} mm`,
  matters: {
    archProposed: () => 'Kurva lengkung masih usulan. Pastikan garisnya mengikuti rahang.',
    nerveOnePoint: ({ side }) => `Saraf ${t.sides[side]} baru satu titik.`,
    nerveUnchecked: ({ side, count }) => `${count} titik saraf ${t.sides[side]} belum dicek di potongan.`,
    nerveMissing: ({ name, side }) => `${name}: jarak ke saraf belum dinilai. Saraf ${t.sides[side]} belum dilacak.`,
    nerveShort: ({ name }) => `${name}: jarak ke saraf belum dinilai. Lacakannya belum sampai ke sini.`,
    byEye: ({ name, jaw }) => (jaw === 'upper' ? `${name}: akar gigi, dinding tulang, dan dasar sinus harus dilihat sendiri.` : `${name}: akar gigi dan dinding tulang harus dilihat sendiri.`),
    implantFail_nerve: ({ name, value }) => `${name}: ${formatNumber(value, 1)} mm dari saraf, batasnya 2 mm.`,
    implantFail_implant: ({ name, value }) => `${name}: ${formatNumber(value, 1)} mm dari implan lain, batasnya 3 mm.`,
    implantFail_edge: ({ name }) => `${name} keluar dari area pemindaian.`,
  },
  settle: { acceptArch: 'Pakai kurva ini', editArch: 'Ubah', nextNervePoint: 'Cek titiknya', traceNerve: 'Lacak saraf', showImplant: 'Lihat' },
  menu: { aim: 'Arahkan semua ke sini', distance: 'Ukur dari sini', text: 'Catatan di sini', nerve: 'Titik saraf di sini', implant: 'Leher implan di sini', capture: 'Simpan tampilan ini', reset: 'Kembalikan tampilan' },

  report: {
    title: 'Ringkasan kasus',
    print: 'Cetak atau simpan PDF',
    close: 'Kembali ke citra',
    patient: 'Pasien', study: 'Studi', made: 'Dibuat',
    openTitle: 'Belum selesai',
    implants: 'Implan', nerves: 'Saraf', measurements: 'Ukuran', notes: 'Catatan', views: 'Tampilan tersimpan',
    size: 'Ukuran', toNerve: 'Ke saraf', toImplant: 'Ke implan lain', byEye: 'Akar dan tulang', seen: 'dilihat', notSeen: 'belum dilihat', notApplicable: 'tidak berlaku', notAssessed: 'belum dinilai',
    hiddenNote: (names) => `Disembunyikan di layar, tetapi tetap dicantumkan di sini: ${names}.`,
    empty: 'Belum ada yang bisa diringkas. Ukur, tandai, atau rencanakan sesuatu dulu.',
    method: 'Ukuran dihitung pada data asli pemindaian. Jarak implan dihitung antarpermukaan, dengan implan dianggap silinder penuh. Nomor regio adalah perkiraan letak di lengkung.',
  },

  status: {
    keep: 'tetap aktif',
    pointsLeft: (count) => (count === 1 ? 'klik 1 titik lagi' : `klik ${count} titik lagi`),
    hints: {
      implant: ['klik leher implan di potongan', 'klik arah ujungnya'],
      arrow: ['klik asal panah', 'klik yang ditunjuk'],
      text: ['klik tempat catatannya'],
      nerve: ['klik kanal di potongan atau panoramik, urutannya bebas. Esc bila selesai'],
      arch: ['geser titiknya di aksial, atau klik untuk menambah. Esc bila selesai'],
    },
    orientationUnknown: 'Orientasi tidak diketahui: sisi kanan dan kiri tidak bisa dipastikan',
    unevenSlices: 'Jarak antaririsan tidak rata: ukuran tegak lurus irisan bisa meleset',
    hidden: (count) => `${count} objek disembunyikan`,
    outside: 'di luar citra',
    grey: 'Nilai',
    resumed: 'Dilanjutkan dari terakhir kali',
    captured: 'Tampilan disimpan ke isi kasus',
  },

  loading: { title: 'Memuat data asli', of: (done, total) => `${done} dari ${total} MB` },
  loadFailed: 'Volume tidak bisa dimuat',
  tryAgain: 'Coba lagi',
  volumeFailed: '3D tidak bisa ditampilkan di browser ini. Irisan tetap bisa dipakai.',

  palette: { placeholder: 'Ketik nomor gigi, nama objek, atau perintah', empty: 'Tidak ada yang cocok. Coba "36" atau "jarak".', tooth: (tooth) => `Ke regio ${tooth}` },
  help: { title: 'Pintasan', tools: 'Alat', actions: 'Tindakan', mouse: 'Mouse', close: 'Tutup' },
  mouse: [
    ['Roda', 'Ganti irisan'],
    ['Ctrl + roda', 'Perbesar di posisi kursor'],
    ['Seret kanan', 'Atur jendela'],
    ['Klik kanan', 'Menu di titik itu'],
    ['Seret tengah atau Spasi + seret', 'Geser citra'],
    ['Klik ganda', 'Perbesar atau kembalikan panel'],
    ['Seret garis antarpanel', 'Ubah ukuran panel'],
    ['Esc', 'Batalkan gambar, lalu lepas alat'],
  ],
});

const decimal = new Map();
export const formatNumber = (value, digits = 1) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–';
  if (!decimal.has(digits)) {
    decimal.set(digits, new Intl.NumberFormat('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  }
  return decimal.get(digits).format(value);
};

/** Precision never finer than the scan supports: 0.1 mm lengths, 0.1 degree, whole grey values. */
export const formatMeasurement = ({ value, unit }) => {
  if (value === null) return '–';
  if (unit === '°') return `${formatNumber(value, 1)}°`;
  return unit ? `${formatNumber(value, 1)} ${unit}` : formatNumber(value, 0);
};
