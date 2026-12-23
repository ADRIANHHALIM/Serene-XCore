import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

const ref = z.string().max(8).describe('ref objek dari read_case atau draw, misalnya o3');
const picture = z.string().max(8).describe('nama citra dari look, misalnya p2');
const tooth = z.string().max(2).describe('nomor gigi FDI, misalnya 36');
const reads = { annotations: { readOnlyHint: true } };

const spot = z.array(z.number()).length(2);
const words = {
  tooth: tooth.optional(),
  finding: z.string().max(80).optional().describe('nama temuan baku bila ada yang cocok; nama yang tidak dikenal dijawab dengan daftarnya'),
  note: z.string().max(400).optional().describe('nama singkat; tertulis di samping gambarnya di citra dan di daftar. Ukuran dan nomor gigi sudah tampil sendiri'),
};

/**
 * Everything the assistant can do. The work happens in the open workspace, on the scan that
 * is there; `ask` carries a call to it and brings back what came of it.
 */
export const toolsFor = (ask) => [
  tool('read_case', 'Isi kasus yang sedang dibuka: jenis citra, setiap objek dan draf dengan nilai dan catatannya, batas jarak, hal yang belum selesai, serta pandangan, kecerahan, dan ukuran implan yang bisa dipakai di alat lain. verdict: open belum dinilai, review perlu dilihat lagi, fail melanggar batas, pass hanya berarti batas yang diperiksa terpenuhi.', {}, (args) => ask('read_case', args), reads),
  tool('look', 'Melihat satu citra dari data aslinya. Layar pengguna tidak berubah. Tanpa tooth, ref, atau point, yang dilihat adalah tempat pengguna sekarang. Objek yang sudah digambar tampak dengan ref-nya: kuning buatan pengguna, biru draf.', {
    view: z.enum(['axial', 'coronal', 'sagittal', 'panoramic', 'section', 'cut', 'photo']).describe('panoramic: kedua rahang sekaligus dengan letak tiap gigi, untuk mengenali dan membandingkan; detail kecil kabur. section: potongan melintang rahang. cut: potongan miring yang tegak lurus di atas line, misalnya sepanjang sumbu akar. photo hanya untuk foto 2D, yang lain hanya untuk CBCT.'),
    tooth: tooth.optional().describe('perkiraan letak gigi ini di lengkung rahang; bisa bergeser satu gigi, dan tingginya tetap di tempat pengguna. point lebih tepat'),
    ref: ref.optional(),
    point: z.object({ picture, x: z.number(), y: z.number() }).optional().describe('ke titik ini di citra yang sudah dilihat, dalam piksel'),
    line: z.object({ picture, from: spot, to: spot }).optional().describe('untuk cut: garis di citra yang sudah dilihat, dalam piksel'),
    offsetMm: z.number().optional().describe('geser irisan sejauh ini, untuk melihat irisan di sebelahnya'),
    zoom: z.number().min(1).optional().describe('1 berarti seluruh citra'),
    brightness: z.string().max(20).optional().describe('salah satu brightness dari read_case'),
    thicknessMm: z.number().min(0).optional().describe('tebal irisan yang digabung'),
    projection: z.enum(['mean', 'max']).optional().describe('cara menggabungkannya: rata-rata, atau yang paling terang'),
  }, (args) => ask('look', args), reads),
  tool('probe', 'Membaca nilai abu asli di titik-titik satu citra, atau sepanjang garis antara dua titik dengan along. Nilai CBCT hanya bisa dibandingkan di dalam pemindaian yang sama.', {
    picture, points: z.array(spot).min(1), along: z.boolean().optional(),
  }, (args) => ask('probe', args), reads),
  tool('draw', 'Menggambar satu draf di citra yang sudah dilihat. Aplikasi menghitung ukurannya dan mengembalikan nilainya. Dengan ref sebuah draf, draf itu digambar ulang. Dengan ref buatan pengguna, hasilnya usulan pengganti yang baru berlaku setelah pengguna menerimanya.', {
    kind: z.enum(['distance', 'path', 'angle', 'axes', 'ellipse', 'region', 'arrow', 'text', 'implant', 'nerve', 'perio']).describe('yang disampaikan tiap jenis kepada pembacanya. distance: jarak lurus. path: panjang yang mengikuti lengkung. angle: sudut di satu titik. axes: kemiringan dua arah terhadap satu sama lain. ellipse: letak dan ukuran sesuatu yang membulat. region: bentuk dan luas yang sebenarnya. implant: rencana implan dengan ukurannya. nerve: perjalanan saluran saraf, yang jaraknya ke implan lalu dipantau aplikasi. perio, hanya foto: tinggi tulang penyangga terhadap panjang akar. arrow dan text: satu tempat, tanpa bentuk atau ukuran.'),
    picture: picture.optional(),
    points: z.array(spot).optional().describe('[x, y] dalam piksel citra itu, dari kiri atas. distance: dua ujung. path: titik sepanjang garis. angle: titik kedua adalah sudutnya. axes: dua garis, masing-masing dua titik. ellipse: dua pojok kotak yang mengelilinginya. region: titik sepanjang batasnya. arrow: pangkal lalu ujung. text: satu titik, tulisannya di note. implant: leher lalu ujung akar. perio: CEJ, puncak tulang, ujung akar.'),
    trace: z.array(z.object({ picture, x: z.number(), y: z.number() })).optional().describe('pengganti picture dan points untuk nerve: tengah saluran saraf, titik demi titik dari potongan yang berbeda'),
    ref: ref.optional(),
    ...words,
    diameter: z.number().optional().describe('implant atau nerve, mm'),
    length: z.number().optional().describe('implant, mm'),
  }, (args) => ask('draw', args)),
  tool('segment', 'Menandai rongga, jaringan, atau kelainan yang bervolume di CBCT sebagai draf, dan menghitung isinya. Satu titik: batas area yang abunya seragam dicari otomatis. Tiga titik atau lebih: batasnya digambar di satu irisan, dan irisan di antara dua batas terisi sendiri. Dengan ref, ditambahkan ke segmentasi itu. edgeClear false berarti batasnya tidak jelas; lihat hasilnya.', {
    picture, points: z.array(spot).min(1), ref: ref.optional(), ...words,
  }, (args) => ask('segment', args)),
  tool('erase', 'Menghapus satu draf. Objek milik pengguna tidak bisa dihapus.', { ref }, (args) => ask('erase', args)),
  tool('show', 'Membawa layar pengguna ke satu objek, draf, atau citra yang sudah kamu lihat. Untuk objek, pengguna juga mendapat tombol menuju ke sana.', { ref: ref.optional(), picture: picture.optional() }, (args) => ask('show', args)),
].map((one) => ({ ...one, handler: async (args) => contentOf(await one.handler(args)) }));

const contentOf = ({ text, image, error }) => ({
  content: [{ type: 'text', text }, ...(image ? [{ type: 'image', data: image, mimeType: 'image/jpeg' }] : [])],
  ...(error ? { isError: true } : {}),
});
