# PSO-03 — Kesetaraan volume
PARTIAL. Lima folder prioritas ditemukan melalui Google Drive. Penelusuran metadata per induk hanya memperlihatkan 18 berkas, tanpa pasangan .vol dan .dcm. Cakupan konektor tidak cukup untuk mereproduksi total awal. Tidak ada berkas klinis yang diunduh.

| Sampel | Pasangan diuji | Kelas | Pengurangan otomatis |
|---|---:|---|---:|
| Lima folder |0|F INSUFFICIENT_EVIDENCE|0 byte|

dicom.rs membaca orientasi pasien dan menukar urutan spacing baris/kolom ke x/y. morita.rs read_jm_volume_header menghitung asal dari indeks minimum dan spacing serta memiliki perlakuan khusus geometri. Dimensi sama tidak menjamin pemetaan sama. imaging.rs mengakses cache per seri. Seri yang benar-benar dipilih dan sumber pembuat cache tiap studi belum diketahui.

Sebelum klasifikasi ulang, bandingkan jumlah seri, urutan dan posisi irisan, arah, asal, extent, FOV, crop, signedness, bit tersimpan, rescale dan kalibrasi. Setelah pemetaan lossless terdokumentasi ukur kesamaan eksak, maksimum selisih, MAE, RMSE dan histogram. Seluruh metrik NOT TESTED. VISUAL NOT TESTED untuk tiga bidang, crosshair, pengukuran dan VTK. Pertahankan semua sumber dan metadata. PSO-04 hanya boleh menghindari pekerjaan yang terbukti sia-sia.
