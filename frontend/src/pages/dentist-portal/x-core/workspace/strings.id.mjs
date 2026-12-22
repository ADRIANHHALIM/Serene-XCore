/** Every word the workspace shows. Components never contain literal copy. */
export const t = Object.freeze({
  back: 'Kembali ke galeri',
  noPatient: 'Belum terhubung ke pasien',
  readOnly: 'Hanya lihat',
  simulation: 'Untuk pendidikan dan simulasi',

  tasks: { review: 'Tinjau', measure: 'Ukur', plan: 'Rencana', report: 'Lapor' },
  taskSoon: 'Bagian ini dibangun pada tahap berikutnya.',

  save: {
    idle: 'Belum ada perubahan',
    saving: 'Menyimpan…',
    saved: 'Tersimpan',
    failed: 'Belum tersimpan',
    retry: 'Coba lagi',
  },

  groups: {
    select: 'Pilih', window: 'Jendela', navigate: 'Navigasi', measure: 'Ukur', annotate: 'Anotasi',
    arch: 'Lengkung', nerve: 'Saraf', implant: 'Implan', capture: 'Tangkap',
  },

  commands: {
    select: ['Pilih', 'Klik objek untuk memilih, seret titiknya untuk mengubah. Seret di citra untuk memindahkan garis bidik.'],
    window: ['Jendela (W/L)', 'Seret mendatar mengubah lebar, seret tegak mengubah tengah.'],
    pan: ['Geser', 'Seret untuk menggeser citra. Tahan Spasi untuk geser sementara.'],
    zoom: ['Perbesar', 'Seret ke atas untuk memperbesar. Ctrl + roda mouse juga bisa.'],
    distance: ['Jarak', 'Klik dua titik.'],
    angle: ['Sudut', 'Klik tiga titik. Titik kedua adalah puncak sudut.'],
    probe: ['Nilai abu', 'Klik satu titik untuk membaca nilai abu di voxel itu.'],
    arrow: ['Panah', 'Tunjuk temuan di citra.'],
    freehand: ['Gambar bebas', 'Tandai batas temuan.'],
    text: ['Teks', 'Tulis catatan di citra.'],
    arch: ['Kurva lengkung', 'Buat panoramik dan potongan melintang.'],
    nerve: ['Lacak saraf', 'Tandai kanal mandibularis.'],
    implant: ['Tempatkan implan', 'Simulasikan posisi implan.'],
    capture: ['Tangkap citra', 'Simpan tampilan ke kasus.'],
    undo: ['Urungkan', ''],
    redo: ['Ulangi', ''],
    keepTool: ['Alat tetap aktif', 'Pakai alat berulang tanpa memilihnya lagi.'],
    invert: ['Balik hitam putih', ''],
    crosshairVisible: ['Tampilkan garis bidik', ''],
    resetViews: ['Kembalikan tampilan', 'Zoom, geser, jendela, dan slab ke awal. Objek tidak berubah.'],
    layoutMpr: ['Tata letak MPR', 'Aksial, 3D, koronal, dan sagital.'],
    layoutAxial: ['Hanya aksial', ''],
    layoutCoronal: ['Hanya koronal', ''],
    layoutSagittal: ['Hanya sagital', ''],
    layoutVolume: ['Hanya 3D', ''],
    inspector: ['Buka atau tutup panel kanan', ''],
    palette: ['Cari perintah', ''],
    help: ['Daftar pintasan', ''],
  },
  notReady: 'Tersedia pada tahap berikutnya',
  lockedReadOnly: 'Tidak tersedia pada studi yang hanya bisa dilihat',

  planes: { axial: 'Aksial', coronal: 'Koronal', sagittal: 'Sagital', volume: '3D' },
  maximize: 'Perbesar panel',
  restore: 'Kembalikan panel',
  sliceOf: (number, total) => `${number} / ${total}`,
  sliceSlider: (plane) => `Irisan ${plane}`,

  presets: { auto: 'Otomatis', bone: 'Tulang', teeth: 'Gigi', soft: 'Jaringan lunak', full: 'Rentang penuh' },
  custom: 'Diatur sendiri',

  inspector: {
    properties: 'Properti',
    objects: 'Objek',
    view: 'Tampilan',
    windowTitle: 'Jendela',
    center: 'Tengah',
    width: 'Lebar',
    invert: 'Balik hitam putih',
    slabTitle: 'Tebal irisan',
    slabSingle: 'Satu irisan',
    slabMean: 'Rata-rata',
    slabMax: 'Tertinggi (MIP)',
    scan: 'Data pemindaian',
    voxel: 'Ukuran voxel',
    matrix: 'Jumlah voxel',
    orientation: 'Orientasi',
    orientationKnown: 'Dari DICOM',
    greyScale: 'Skala nilai',
    trueHu: 'HU',
    relative: 'Nilai abu relatif',
    relativeNote: 'Nilai abu CBCT tidak setara HU dan tidak bisa dibandingkan antarpemindaian.',
    value: 'Hasil',
    method: 'Cara ukur',
    methodSource: 'Pada data asli',
    planeOf: 'Bidang',
    note: 'Catatan',
    notePlaceholder: 'Misalnya: tinggi tulang regio 36',
    lock: 'Kunci',
    unlock: 'Buka kunci',
    lockHint: 'Mencegah objek bergeser tanpa sengaja. Bukan tanda persetujuan.',
    remove: 'Hapus',
    hide: 'Sembunyikan',
    show: 'Tampilkan',
    goTo: 'Buka irisannya',
    emptyTitle: 'Belum ada objek',
    emptyBody: 'Ukuran, anotasi, dan rencana yang kamu buat muncul di sini.',
    emptyAction: 'Ukur jarak',
    showAll: 'Tampilkan semua',
  },
  kinds: { distance: 'Jarak', angle: 'Sudut', probe: 'Nilai abu' },

  status: {
    tool: 'Alat',
    keep: 'tetap aktif',
    pointsLeft: (count) => (count === 1 ? 'klik 1 titik lagi' : `klik ${count} titik lagi`),
    source: (mm) => `Data asli ${mm} mm`,
    orientationUnknown: 'Orientasi tidak diketahui: sisi kanan dan kiri tidak bisa dipastikan',
    unevenSlices: 'Jarak antaririsan tidak rata: ukuran tegak lurus irisan bisa meleset',
    hidden: (count) => `${count} objek disembunyikan`,
    outside: 'di luar citra',
  },

  loading: { title: 'Memuat data asli', of: (done, total) => `${done} dari ${total} MB` },
  loadFailed: 'Volume tidak bisa dimuat',
  tryAgain: 'Coba lagi',
  volumeFailed: '3D tidak bisa ditampilkan di browser ini. Irisan tetap bisa dipakai.',

  palette: { placeholder: 'Cari alat atau perintah', empty: 'Tidak ada yang cocok. Coba kata lain, misalnya "jarak".' },
  help: { title: 'Pintasan', tools: 'Alat', actions: 'Tindakan', mouse: 'Mouse', close: 'Tutup' },
  mouse: [
    ['Roda', 'Ganti irisan'],
    ['Ctrl + roda', 'Perbesar di posisi kursor'],
    ['Seret kanan', 'Atur jendela'],
    ['Seret tengah atau Spasi + seret', 'Geser citra'],
    ['Klik ganda', 'Perbesar atau kembalikan panel'],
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
