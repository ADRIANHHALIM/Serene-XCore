# PSO-07 — Eviksi cache
PARTIAL. vti.rs enforce_volume_cache_budget kini menjumlahkan panjang masing-masing file hanya jika penghapusan berhasil. Eviksi dapat melanjutkan ke grup berikutnya saat file terkunci. Tidak mengubah pembentukan volume, warna, sampling, kebijakan mtime atau pengecualian studi aktif.

| Windows, 200 byte cache, batas 100 | Sebelum | Sesudah |
|---|---:|---:|
| Byte dilaporkan bebas saat satu file terkunci dan lainnya aktif |100|0|
| Setelah kunci dilepas | NOT TESTED |100|

Tes Windows gagal sebelum koreksi. cargo test -p xcore-imaging --test storage lulus 2/2 setelahnya. Sumber sintetis dan cache aktif tetap ada. Ini ukuran file logis, bukan blok fisik. Batas bisa terlampaui saat semua kandidat aktif atau terkunci. Hit rate, mmap serentak, restart, CPU, RAM, kuota dan visual NOT TESTED. Lanjut uji pelepasan kuota.
