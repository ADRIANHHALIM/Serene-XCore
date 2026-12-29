# PSO-08 — Integritas kuota
PARTIAL. studies.rs membebankan sumber setelah kompresi, captures.rs mereservasi capture. Estimasi frontend memakai ukuran kandidat. Cache dan staging terpisah dari kuota ini. PDF dan keselarasan dashboard belum diaudit sampai transaksi akhir.

deletion.rs mengunci baris pekerjaan FOR UPDATE dan menyimpan status bersama perubahan kuota. storage_quota.rs mendukung koneksi transaksi yang sama. Savepoint membatalkan seluruh batch jika satu akun gagal. Tidak ada migrasi.

| PostgreSQL sintetis, byte | Sebelum | Sesudah | Ekspektasi |
|---|---|---|---|
| Saldo penggunaan setelah kegagalan kedua |80,100|100,100|100,100|
| Setelah retry | NOT TESTED |80,70|80,70|
| Pelepasan tambahan saat diulang | NOT TESTED |0|0|

cargo test -p xcore-server --lib lulus 27, satu diabaikan. Jalankan terpisah dengan PSO_TEST_PORT pada PostgreSQL loopback terisolasi pengguna pso DB postgres, cargo test -p xcore-server --lib atomic_quota_retry -- --ignored. Tes tabel sementara gagal sebelum dan lulus 1/1 setelah. Selisih akhir 0 byte untuk kasus ini.

Risiko tersisa meliputi pekerjaan lama yang sudah terpotong sebagian, transaksi terbuka selama I/O, kompetisi multi-koneksi, batas fisik staging dan disk penuh. Rekonsiliasi kasus lama sebelum retry. Perubahan ini tidak memulihkan saldo historis. Latensi, visual dan kapasitas riil NOT TESTED. Lanjut validasi pemulihan.
