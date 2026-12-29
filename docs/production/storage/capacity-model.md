# Model kapasitas dan biaya
Jalankan node tools/storage/capacity.mjs > capacity.csv di luar direktori Git dengan jalur skrip yang sesuai. Ubah konstanta di awal skrip untuk mengganti asumsi. Seluruh harga berikut ilustratif dalam rupiah, tanpa kutipan penyedia. Tidak ada kebijakan penghapusan berdasarkan umur.

## Asumsi
Model memisahkan CBCT (20% × 300 MiB), panoramik (30% × 8), periapikal (40% × 2) dan 2D lain (10% × 4). Tambahan per studi mencakup capture 2 MiB, laporan 1, DB 0,5 dan log 0,1. Total rata-rata 67,2 MiB. Klinik contoh berisi lima pengguna. Pertumbuhan tahunan bruto sama dengan 12 kali pertumbuhan bulanan. Kolom per jenis menunjukkan akumulasi pada umur skenario.

Cache global 8 GiB ikut dicadangkan. Empat unggahan bersamaan masing-masing memakai asumsi ruang kerja 1 GiB. Sediakan 20% ruang disk kosong setelah staging dan cache. Ukuran OS, WAL ekstra, replika, fragmentasi, pajak dan lonjakan konversi belum masuk. Ingress memakai ukuran sumber rata-rata dan egress dua kali ingress per bulan. Ganti dengan hasil pengukuran sebelum pengadaan.

Komputasi 120.000 dan RAM 50.000 per bulan. Per GiB per bulan gunakan 1.000 untuk disk, 200 snapshot, 400 backup, 300 per GiB keluar dan 5 per studi untuk permintaan. Biaya tahunan adalah 12 kali biaya bulanan pada kapasitas tersebut. Model menahan komputasi konstan sehingga skenario besar hanya memberi batas anggaran awal. Kolom budget nol berarti melebihi semua plafon.

## Contoh 10 studi per pengguna per bulan selama 12 bulan
| Pengguna | Disk GiB | Backup GiB | Rp/bulan | Rp/tahun |
|---:|---:|---:|---:|---:|
|10|114|86,75|340.277|4.083.324|
|25|262|204,875|565.492|6.785.904|
|50|508|401,75|940.183|11.282.196|
|100|1000|795,5|1.689.566|20.274.792|
|250|2476|1976,75|3.937.715|47.252.580|
|500|4937|3945,5|7.685.629|92.227.548|
|1000|9859|7883|15.181.457|182.177.484|

Untuk baris di atas, Rp250.000 belum menutup 10 pengguna, Rp500.000 menutup 10, Rp750.000 menutup 25, Rp1.000.000 dan Rp1.250.000 menutup 50. Ini batas biaya model, throughput belum diuji. PUF Rp20 juta per 12 bulan juga membiayai penelitian lain. Skenario 100 pengguna sudah melebihi seluruh plafon. Pada 10 studi/bulan estimasi sumber dan capture 7,69 GiB per pengguna setahun. Pada 20 studi/bulan melebihi 10 GiB. Jangan menjanjikan pemakaian penuh semua akun tanpa kapasitas dan pendanaan. Paket tetap.

## Pilihan infrastruktur
| Pilihan | Operasi, jaringan dan pemulihan |
|---|---|
| A VPS dengan disk terenkripsi | Paling sederhana untuk pilot. Kegagalan host butuh salinan terpisah dan waktu transfer seluruh snapshot |
| B VPS dengan block storage | Ekspansi dan pemasangan ulang volume lebih mudah. Uji IOPS, jaringan dan biaya snapshot |
| C NVMe dan object storage privat | Migrasi pembaca berbasis path dan mmap membutuhkan staging. Ukur request, egress dan pemulihan cache dahulu |
| D Dedicated terenkripsi | Kendali disk tinggi. Perlu penggantian perangkat, replikasi dan operator khusus |

Mulai uji A dengan 4 vCPU, RAM 16 GiB dan NVMe 160 GiB untuk 10 pengguna contoh. Ini hipotesis pengujian. Bandingkan B saat kapasitas atau IOPS mendekati batas. Untuk semua opsi verifikasi lokasi data dan cadangan, akses privat, kunci terpisah, bandwidth puncak dan durasi restore. Tarif dan kinerja antar opsi belum dibandingkan secara empiris.
