# Alur kolaborasi klinis

Pemilik membuka Analysis Cases, memilih studi dan seri, membuat kasus, lalu menyimpan hasil analisis. Gunakan Share Complete Case untuk memilih penerima melalui email dan mengatur akses Implant & Nerve serta PDF. Daftar penerima menunjukkan grant aktif. Gunakan pengaturan grant untuk mengubah izin atau Revoke untuk mencabut akses.

Penerima membuka Shared With Me lalu memilih Buka Workstation (Read-Only). Label Hanya lihat menandai mode tinjauan. Detail kasus menampilkan sumber dan hasil yang dibagikan. Akses rencana implan, tracing dan PDF mengikuti izin penerima yang aktif. Permintaan resource setelah pencabutan dinilai ulang oleh server.

```mermaid
flowchart LR
  A[Pemilik menyimpan hasil analisis] --> B[Pilih penerima dan izin]
  B --> C[Grant aktif]
  C --> D[Penerima meninjau kasus dan membuka workstation]
  C --> E[Pemilik mengubah izin atau mencabut grant]
  E --> F[Permintaan berikutnya diperiksa ulang]
  F --> G[Grant independen tetap dinilai terpisah]
```
