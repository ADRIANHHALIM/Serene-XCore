import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/server';

const tool = (name, description, schema, handler, options) => ({
  name, description, inputSchema: z.object(schema), handler, ...options,
});

const ref = z.string().max(8).describe('ref objek atau draf, misalnya o3');
const picture = z.string().max(8).describe('nama citra dari look, misalnya p2');
const tooth = z.string().max(2).describe('nomor gigi FDI, misalnya 36');
const spot = z.array(z.number()).length(2);
const place = z.object({ picture, x: z.number(), y: z.number() }).describe('satu titik di citra yang sudah dilihat, dalam piksel dari kiri atas');
const reads = { annotations: { readOnlyHint: true } };

const words = {
  tooth: tooth.optional(),
  finding: z.string().max(80).optional().describe('nama persis dari findingNames di read_case. Bila tidak ada yang sesuai, gunakan note saja'),
  note: z.string().max(400).optional().describe('nama singkat; tertulis di samping gambarnya di citra dan di daftar. Ukuran dan nomor gigi sudah tampil sendiri'),
};

/**
 * Everything the assistant can do: what a person can do in the workspace. The work happens in
 * the open workspace, on the picture that is there; `ask` carries a call to it and brings back
 * what came of it. How each thing works is said where it is given, not in what order to use them.
 */
export const toolsFor = (ask) => [
  tool('read_case', 'Isi kasus yang sedang dibuka: jenis citra dan seberapa bisa dipercaya ukurannya, setiap objek dan draf dengan nilai dan catatannya, batas jarak, hal yang belum selesai, keadaan layar pengguna (screen) dan pilihannya (screenCanBe), citra lain di studi ini, pemeriksaan lain pasien ini, isi laporan, dan tinjauan.', {}, (args) => ask('read_case', args), reads),

  tool('look', 'Melihat satu citra dari data aslinya. Layar pengguna tidak berubah. Tanpa tooth, ref, atau point, yang dilihat adalah tempat pengguna sekarang. Objek yang sudah digambar tampak dengan ref-nya: kuning buatan pengguna, biru draf, putih garis rahang otomatis. Yang disembunyikan di layar tidak ikut, jadi citra di bawahnya terlihat.', {
    view: z.enum(['axial', 'coronal', 'sagittal', 'panoramic', 'section', 'cut', 'across', 'along', 'volume', 'photo']).describe('panoramic: kedua rahang sekaligus dengan letak tiap gigi, untuk mengenali dan membandingkan; detail kecil kabur. section: potongan melintang rahang. cut: potongan miring yang tegak lurus di atas line, misalnya sepanjang sumbu akar. across dan along: melintang dan memanjang implan atau sendi rahang pada ref. volume: pemindaian sebagai benda 3D, hanya untuk melihat bentuk. photo hanya untuk foto 2D, yang lain hanya untuk CBCT.'),
    tooth: tooth.optional().describe('perkiraan letak gigi ini di lengkung rahang; bisa bergeser satu gigi, dan tingginya tetap di tempat pengguna. point lebih tepat'),
    ref: ref.optional().describe('ke objek ini. Dengan draf garis rahang, panoramic dan section dibuat mengikuti draf itu'),
    point: place.optional(),
    line: z.object({ picture, from: spot, to: spot }).optional().describe('untuk cut: garis di citra yang sudah dilihat, dalam piksel'),
    from: z.array(z.enum(['front', 'back', 'right', 'left', 'top', 'bottom'])).min(1).max(3).optional().describe('untuk volume: dari sisi mana; beberapa sisi berarti serong di antaranya'),
    exam: z.string().max(8).optional().describe('di pemeriksaan lain ini, di tempat yang sama. Buka dulu dengan compare'),
    offsetMm: z.number().optional().describe('geser irisan sejauh ini, untuk melihat irisan di sebelahnya'),
    zoom: z.number().min(1).optional().describe('1 berarti seluruh citra'),
    brightness: z.union([z.string().max(20), z.object({ width: z.number().positive(), center: z.number() })]).optional().describe('salah satu brightness atau filter dari screenCanBe, atau lebar dan tengahnya sendiri'),
    thicknessMm: z.number().min(0).optional().describe('tebal irisan yang digabung'),
    projection: z.enum(['mean', 'max']).optional().describe('cara menggabungkannya: rata-rata, atau yang paling terang'),
  }, (args) => ask('look', args), reads),

  tool('probe', 'Membaca nilai abu asli di titik-titik satu citra, atau sepanjang garis antara dua titik dengan along. Nilai CBCT hanya bisa dibandingkan di dalam pemindaian yang sama.', {
    picture, points: z.array(spot).min(1), along: z.boolean().optional(),
  }, (args) => ask('probe', args), reads),

  tool('draw', 'Membuat satu draf di citra yang sudah dilihat. Aplikasi menghitung ukurannya dan mengembalikan nilainya. Dengan ref sebuah draf, draf itu dibuat ulang. Dengan ref buatan pengguna, hasilnya usulan pengganti yang baru berlaku setelah pengguna menerimanya. Dengan ref tanpa picture, tempatnya tetap dan hanya yang disebut yang berubah.', {
    kind: z.enum(['distance', 'path', 'angle', 'axes', 'ellipse', 'region', 'brush', 'arrow', 'text', 'probe', 'implant', 'nerve', 'arch', 'joint', 'perio', 'calibrate', 'keyview']).optional().describe('yang disampaikan tiap jenis kepada pembacanya. distance: jarak lurus. path: panjang yang mengikuti lengkung. angle: sudut di satu titik. axes: kemiringan dua arah terhadap satu sama lain. ellipse: letak dan ukuran sesuatu yang membulat. region: bentuk dan luas yang sebenarnya. brush: sapuan bebas. arrow: tunjuk satu fokus kecil yang sulit dikenali. text: label lokasi. Untuk batas gigi atau temuan yang terlihat, pilih region atau ellipse sesuai bentuknya. Untuk kemiringan dua gigi gunakan axes bila kedua sumbu jelas. probe: nilai abu di satu titik. implant: rencana implan dengan ukurannya. nerve: perjalanan saluran saraf, yang jaraknya ke implan lalu dipantau aplikasi. arch: garis rahang yang diikuti panoramik, potongan melintang, dan perkiraan nomor gigi; satu untuk kedua rahang. joint: sendi rahang dengan sumbu kepala sendi dan celah depan, atas, dan belakangnya. perio, hanya foto: tinggi tulang penyangga terhadap panjang akar. calibrate, hanya foto: skala dari benda yang panjangnya diketahui. keyview: hanya saat canSaveView benar (potongan miring tidak bisa disimpan), citra itu sendiri, disimpan ke hasil dan laporan; selama pemeriksaan lain terbuka di sampingnya, bersama tempat yang sama di sana.'),
    picture: picture.optional(),
    points: z.array(spot).optional().describe('[x, y] dalam piksel picture itu, dari kiri atas, sesuai widthPx dan heightPx. Hanya jika canMark benar. distance: dua ujung. path dan brush: titik sepanjang garis. angle: titik kedua adalah sudutnya. axes: dua garis, masing-masing dua titik. ellipse: dua pojok kotak yang mengelilinginya. region: minimal tiga titik sepanjang batasnya. arrow: tepat dua titik, pangkal lalu ujung, keduanya di dalam citra. text dan probe: satu titik. implant: leher lalu ujung akar. arch: di axial, dari ujung satu sisi rahang ke ujung sisi lain, dan bisa dilihat hasilnya lewat look dengan ref-nya. joint: satu titik di kepala sendi, atau kedua kutubnya di axial; tanpa picture, kedua sendi dicari sendiri. perio: CEJ, puncak tulang, ujung akar. calibrate: kedua ujung bendanya; tanpa picture, memakai skala yang ditawarkan aplikasi bila ada. keyview: kosong.'),
    trace: z.array(place).optional().describe('pengganti picture dan points untuk nerve: tengah saluran saraf, titik demi titik dari potongan yang berbeda'),
    ref: ref.optional(),
    ...words,
    diameter: z.number().optional().describe('implant atau nerve, mm'),
    length: z.number().optional().describe('implant: panjangnya. calibrate: panjang benda yang sebenarnya. mm'),
    top: z.array(z.enum(['crown', 'abutment', 'healingCap', 'scanBody', 'sleeve'])).optional().describe('implant: semua yang berdiri di atasnya'),
    abutmentAngle: z.union([z.literal(0), z.literal(15), z.literal(30)]).optional().describe('implant: kemiringan abutment, derajat'),
    midline: place.optional().describe('arch: letak garis tengah gigi, dasar perkiraan nomor gigi'),
    locked: z.boolean().optional().describe('dikunci supaya tidak bergeser. Kunci hanya bisa dibuka pengguna'),
  }, (args) => ask('draw', args)),

  tool('segment', 'Menandai rongga, jaringan, atau kelainan yang bervolume di CBCT sebagai draf, dan menghitung isinya. Satu titik: batas area yang abunya seragam dicari otomatis. Tiga titik atau lebih: batasnya digambar di satu irisan, dan irisan di antara dua batas terisi sendiri. Dengan ref, ditambahkan ke segmentasi itu. edgeClear false berarti batasnya tidak jelas; lihat hasilnya.', {
    picture: picture.optional(), points: z.array(spot).min(1).optional(), ref: ref.optional(),
    brush: z.enum(['add', 'remove']).optional().describe('menambah atau mengurangi dengan bola sepanjang points'),
    radiusMm: z.number().min(0.5).max(12).optional().describe('jari-jari bola itu'),
    level: z.number().optional().describe('untuk area yang baru dicari dari satu titik: seluas apa, antara levelFrom dan levelTo dari hasilnya'),
    ...words,
  }, (args) => ask('segment', args)),

  tool('erase', 'Menghapus satu draf. Untuk objek pengguna, hasilnya usulan hapus yang baru berlaku setelah pengguna menerimanya.', { ref }, (args) => ask('erase', args)),

  tool('show', 'Mengatur layar pengguna: membawanya ke satu objek, draf, atau citra yang sudah kamu lihat, membuka citra lain di studi ini, atau mengubah setelannya. Untuk objek, pengguna juga mendapat tombol menuju ke sana.', {
    ref: ref.optional(), picture: picture.optional(),
    image: z.string().max(8).optional().describe('citra di studi ini dari images, misalnya f2. Sesudahnya semua alat bekerja di citra itu'),
    screen: z.looseObject({}).optional().describe('setelan yang mau diubah, dengan nama dan nilai seperti screen dan screenCanBe dari read_case. Halaman report menutupi Copilot dan hanya memuat teks yang sudah diterima. Draf ditinjau langsung di Copilot. Yang tidak disebut tetap'),
  }, (args) => ask('show', args)),

  tool('compare', 'Membuka pemeriksaan lain pasien ini di layar pengguna, di samping yang sekarang, menyejajarkan keduanya, dan mengembalikan ukuran yang ada di keduanya beserta perubahannya. Selama terbuka, look bisa melihat di sana lewat exam, dan draw di citra dari sana mengukur di sana. Tanpa exam, perbandingannya ditutup.', {
    exam: z.string().max(8).optional().describe('dari otherExams, misalnya e1'),
    how: z.enum(['beside', 'stacked']).optional().describe('di layar: berdampingan atau bertumpuk'),
    near: place.optional().describe('sejajarkan tempat ini saja, untuk CBCT yang tidak pas di semua tempat sekaligus'),
    same: z.array(z.object({ here: place, there: place })).min(1).max(2).optional().describe('titik yang sama di kedua pemeriksaan: dua pasang untuk foto, satu pasang untuk menggeser CBCT'),
  }, (args) => ask('compare', args)),

  tool('write', 'Menulis draf untuk satu bagian laporan yang diisi dengan kata-kata, menggantikan isinya bila diterima. Tabel temuan, ukuran, dan gambarnya sudah diisi aplikasi dari kasusnya.', {
    part: z.enum(['chief_complaint', 'clinical_indication', 'clinical_notes', 'general_findings', 'conclusion', 'recommendation']).describe('keluhan utama, indikasi, riwayat, gambaran umum, kesimpulan klinis, saran'),
    text: z.string().trim().min(1).max(4000),
  }, (args) => ask('write', args)),
].map((one) => ({ ...one, handler: async (args) => contentOf(await one.handler(args)) }));

const contentOf = ({ text, image, error }) => ({
  content: [{ type: 'text', text }, ...(image ? [{ type: 'image', data: image, mimeType: 'image/jpeg' }] : [])],
  ...(error ? { isError: true } : {}),
});

export function caseServer(ask) {
  const server = new McpServer({ name: 'case', version: '1.0.0' });
  for (const { name, handler, ...definition } of toolsFor(ask)) {
    server.registerTool(name, definition, handler);
  }
  return server;
}
