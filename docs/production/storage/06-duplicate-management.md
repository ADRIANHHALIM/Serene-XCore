# PSO-06 — Referensi berulang
PARTIAL. uploadValidation.mjs mempertahankan urutan dan satu salinan per objek File dalam satu seleksi. Nama, ukuran, jalur atau UID yang sama pada objek berbeda tetap independen. studies.rs memakai create_new sehingga benturan jalur dapat menggagalkan unggahan. Tidak ada indeks lintas akun atau perubahan akses.

| Seleksi sintetis | Sebelum | Sesudah | Delta |
|---|---:|---:|---:|
| Empat entri termasuk satu referensi berulang |16384|12288|-4096|

Tes baru gagal pada baseline. Setelah koreksi tipe array agar nama folder dipertahankan, 4/4 lulus, Vite lulus. Sampel PSO-02 tetap 131072 byte kandidat. Unggah ulang lintas permintaan, simultan, fisik, kuota, penghapusan dan visual NOT TESTED. Tidak ada deduplikasi permanen. Lanjut verifikasi eviksi.
