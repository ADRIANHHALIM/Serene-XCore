# HIS-03 — Final Server Sizing and Total Cost of Ownership (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 06 (`HIS-03`)  
**Plafon Hibah PUF FTI:** Rp 20.000.000 / 12 bulan (mencakup kegiatan di luar hosting)  
**Target Anggaran Infrastruktur Awal:** Rp 500.000 – Rp 750.000 / bulan  
**Tanggal:** 2026-12-29

---

## 1. Evaluasi 5 Plafon Belanja Bulanan (Termasuk PPN ~11%, Domain, & Cadangan Backup)

Asumsi biaya tetap non-VPS: Domain `.id`/`.com` (`~Rp 20.000/bln` diamortisasi dari `~Rp 240.000/thn`), SSL Let's Encrypt via Caddy (`Rp 0`), Monitoring Admin Portal internal (`Rp 0`).

| Plafon Bulanan | Konfigurasi Maksimal yang Masuk | Kapasitas Pengguna Aktif | Konversi CBCT Serentak (`MAX_CONCURRENT_CONVERSIONS`) | Kompromi & Risiko |
|---|---|---|---|---|
| **Rp 250.000/bln** | Profile A minimal (`2 vCPU / 4 GiB / 60 GB SSD`, mis. Biznet Gio `MS 4.2` Rp 209k + PPN) | `10–25` aktif | `1` | **Sangat sempit:** disk 60 GB cepat penuh (~250 studi CBCT), tidak ada anggaran backup offsite |
| **Rp 500.000/bln** | Profile A + backup/storage (`2 vCPU / 4 GiB / 80–160 GB`) **atau** Profile B dasar (`4 vCPU / 8 GiB / 160 GB`, mis. Rumahweb Paket XL Rp 500k ex-PPN) | `25–50` aktif | `1–2` | Jika ambil Profile B Rp 500k + PPN (`~Rp 555k`), total sedikit melewati Rp 500k |
| **Rp 750.000/bln** *(Target Utama)* | **RECOMMENDED:** Profile B (`4 vCPU / 8 GiB / 160 GB SSD`, Rp 500k–539k) + PPN (`~Rp 55k–60k`) + Backup offsite terenkripsi (`~Rp 100k`) + Domain (`~Rp 20k`) = **`~Rp 675.000–719.000/bln`** | **`50–100` aktif** (`10–25` serentak) | **`2`** | **Optimal:** Headroom RAM/CPU ≥ 20%, ruang disk awal cukup untuk 1 tahun pilot, masuk plafon PUF (`~Rp 8,1–8,6 juta/tahun` = ~41–43% plafon hibah) |
| **Rp 1.000.000/bln** | Profile B + Add-on Block Storage `250–300 GB` + Backup harian | `100–150` aktif | `2` | Siap pertumbuhan volume CBCT tahun ke-2 tanpa migrasi host |
| **Rp 1.250.000/bln** | Profile C awal (`8 vCPU / 16 GiB / 200+ GB`) atau Profile B + Block Storage `500 GB` + Snapshot | `150–250` aktif | `3` | Cocok untuk multi-klinik / praktikum kelas besar serentak |

---

## 2. Tiga Rekomendasi Final

| Paket | Spesifikasi | Estimasi Bulanan (incl. PPN + Domain + Backup) | Estimasi Tahunan | Kapan Memilih |
|---|---|---:|---:|---|
| **ECONOMY** | `2 vCPU / 4 GiB RAM / 80 GB SSD` + backup minimal (`MAX_CONCURRENT_CONVERSIONS=1`, `DB_POOL_MAX_CONNECTIONS=8`) | `~Rp 350.000/bln` | `~Rp 4.200.000/thn` | Staging internal atau pilot kecil ≤ 25 pengguna aktif |
| **RECOMMENDED** *(Pilihan Utama)* | `4 vCPU / 8 GiB RAM / 160 GB SSD` + backup offsite terenkripsi (`MAX_CONCURRENT_CONVERSIONS=2`, `DB_POOL_MAX_CONNECTIONS=10`, `VOLUME_CACHE_MAX_MB=8192`) | **`~Rp 675.000–720.000/bln`** | **`~Rp 8.100.000–8.640.000/thn`** | **Pilot universitas / RSGM 25–100 pengguna aktif** — seimbang performa, keamanan, & anggaran PUF FTI |
| **GROWTH** | `8 vCPU / 16 GiB RAM / 200 GB SSD` + `500 GB` block storage + backup harian (`MAX_CONCURRENT_CONVERSIONS=3`, `DB_POOL_MAX_CONNECTIONS=15`) | `~Rp 1.200.000–1.500.000/bln` | `~Rp 14.400.000–18.000.000/thn` | Skala institusional > 150 pengguna aktif atau > 500 GB studi/tahun |

---

## 3. Ambang Batas Upgrade (Upgrade Triggers)

Lakukan upgrade vertikal / tambah block storage segera ketika salah satu kondisi tercapai:
1. Utilisasi disk `/data/uploads` menembus **75%** (terpantau di Admin Portal → Storage).
2. Antrean konversi 3D (`MAX_CONCURRENT_CONVERSIONS`) rutin menahan pengguna > 60 detik pada jam sibuk.
3. RAM terpakai berkelanjutan > **80%** atau `database_busy` (`503`) muncul pada log operasional.
