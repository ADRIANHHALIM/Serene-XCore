# PSO-09 — Pemulihan dan cadangan
PARTIAL. deletion.rs sebelumnya mengartikan JSON target atau kuota yang gagal dibaca sebagai daftar kosong. Kini kesalahan membatalkan transaksi sebelum pembersihan. Gagal menyandikan sisa target juga membatalkan pencatatan. Tes atomic_quota_retry pada PostgreSQL terisolasi lulus untuk kedua bentuk JSON salah, status tetap pending dan penggunaan 80/70 byte. Tes server reguler 27 lulus.

| Latihan sintetis | Asal | Pulih | Hasil |
|---|---:|---:|---|
| File biner dan manifest SHA-256 |65536|65536|identik|
| pg_dump -Fc lalu pg_restore ke DB kosong lain |1 baris|1 baris|dump 1337 byte|

## Prosedur operator
1. Hentikan penulisan atau ambil snapshot terkoordinasi. Simpan DB, WAL sesuai strategi, direktori sumber, metadata, anotasi, capture, PDF, pemetaan volume, konfigurasi dan versi aplikasi. Sertakan cache sampai rekonstruksi dibuktikan. Pisahkan pemulihan kunci enkripsi dan batasi akses.
2. Pulihkan DB dan salinan berkas ke host terisolasi. Cocokkan ukuran, checksum, pemilik, izin dan kuota. Uji buka studi, tiga bidang, VTK, capture dan PDF sebelum menerima pemulihan.
3. Gunakan GET /api/v1/admin/storage/orphans sebagai inventaris baca saja. Pisahkan data permanen, staging aktif, cache regeneratif dan operasi terputus. Tahan kepemilikan ambigu. Verifikasi referensi DB, pekerjaan, aktivitas dan backup sebelum tindakan manual terhadap orphan terkonfirmasi. Jangan menghapus otomatis.
4. Periksa saldo historis sebelum retry pekerjaan lama. Perbaiki data pekerjaan rusak dari cadangan tervalidasi. Jangan menganggap transaksi DB dapat mengembalikan file yang terhapus.

RTO/RPO, startup setelah crash, disk penuh, injeksi gagal tulis, restore klinis, rekonstruksi dan visual NOT TESTED. Uji sintetis terbatas pada manifest dan satu berkas. Lanjut proyeksi skenario.
