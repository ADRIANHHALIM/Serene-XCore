# Alur akademik

Di workstation, pilih Kirim ke DPJP, pilih supervisor, isi catatan, lalu kirim. Status Menunggu DPJP muncul setelah server menerima pengajuan. Bila DPJP meminta revisi, baca catatan lalu kirim ulang. Keputusan akhir tidak dapat ditimpa.

DPJP membuka Student Approval, memilih pengajuan sesuai pasien, lalu memilih Inspect Read-Only. Periksa waktu pengajuan dan citra. Gunakan permintaan revisi untuk mengembalikan kasus beserta catatan. Gunakan Approve atau Reject untuk keputusan akhir.

```mermaid
flowchart LR
  A[Student memilih DPJP] --> B[Student mengirim pengajuan]
  B --> C[DPJP membuka tinjauan read-only]
  C --> D[DPJP meminta revisi]
  D --> E[Student membaca catatan dan mengirim ulang]
  E --> C
  C --> F[DPJP menyetujui atau menolak]
  F --> G[Keputusan akhir dikunci]
```
