# HIS-02 — Hosting Provider and Verified Price Comparison (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 06 (`HIS-02`)  
**Tanggal Pengecekan Harga:** 2026-12-29  
**Kebijakan:** Hanya mencantumkan harga publik yang terverifikasi pada tanggal cek; item yang belum dikonfirmasi ditandai `Estimasi` atau `Perlu konfirmasi sales/konsol`. Belum termasuk PPN 11–12% kecuali disebutkan.

---

## 1. Perbandingan Penyedia Hosting Wilayah Indonesia

| Penyedia & Produk | Region / DC | Profile A (`2 vCPU / 4 GiB`) | Profile B (`4 vCPU / 8 GiB`) | Disk Bawaan | IPv4 & Transfer | Status Harga & Sumber |
|---|---|---|---|---|---|---|
| **Biznet Gio — NEO Lite** (`MS 4.2` / `MM 8.4`) | Indonesia (West Java / Jakarta) | **Rp 209.000/bln** *(normal, ex-PPN)* | **Rp 539.000/bln** *(normal)* / promo ~Rp 409.000/bln | `60 GB SSD` | IPv4 publik termasuk, IIX shared hingga 10 Gbps, Anti-DDoS | **Verified** (`biznetgio.com`, cek 2026-12-29) |
| **Rumahweb — VPS KVM Linux** (`Paket L` / `Paket XL`) | Indonesia (Bogor Zone A / Bekasi Zone B) | **Rp 245.000/bln** *(normal, ex-PPN)* | **Rp 500.000/bln** *(normal, ex-PPN)* | `80 GB SSD` (L) / `160 GB SSD` (XL) | IPv4 publik termasuk, Unlimited traffic (fair usage) | **Verified** (`rumahweb.com`, cek 2026-12-29) |
| **Rumahweb — Alibaba Cloud ID** | Indonesia (Jakarta) | **Rp 334.400/bln** *(ex-PPN)* | **Rp 668.800/bln** *(ex-PPN)* | `50 GB` / `70 GB SSD` | Peak 200 Mbps | **Verified** (`rumahweb.com`, cek 2026-12-29) |
| **IDCloudHost — Cloud VPS eXtreme** | Indonesia (Jakarta / Batam) | **Rp 150.000–350.000/bln** *(pay-as-you-grow)* | **Rp 400.000–700.000/bln** *(tergantung tier CPU Intel/AMD)* | NVMe SSD (dapat diskalakan di konsol) | Add-on storage & S3-compatible tersedia per GB | **Kisaran Verified** (`idcloudhost.com`, cek 2026-12-29; konfirmasi slider konsol) |
| **Hyperscaler (AWS `ap-southeast-3` / GCP `asia-southeast2` / Azure ID)** | Jakarta | Estimasi `Rp 650k–1.100k+/bln` (compute + EBS + IPv4 + egress USD) | Estimasi `Rp 1.300k–2.100k+/bln` | Terpisah (EBS/PD per GB) | IPv4 & egress ditagih terpisah dalam USD | **Estimasi** (kurang ekonomis untuk plafon PUF `Rp 500k–750k/bln`) |

---

## 2. Catatan Evaluasi Klinis & Kontraktual (Wajib Dicek Sebelum Pembelian)

- **Add-on Block Storage / Backup Offsite:** Tarif pasti add-on volume per 100 GB, snapshot otomatis, serta perjanjian pemrosesan data (DPA / lokasi replika backup) wajib dikonfirmasi langsung ke vendor sebelum menyimpan data pasien nyata.
- **Kandidat Terbaik untuk Pilot PUF FTI (`Rp 500k–750k/bln`):**
  1. **Rumahweb VPS KVM Paket XL (`4 vCPU / 8 GiB / 160 GB SSD`, Rp 500.000/bln)** — kapasitas SSD bawaan paling besar (`160 GB`) dalam anggaran.
  2. **Biznet Gio NEO Lite `MM 8.4` (`4 vCPU / 8 GiB / 60 GB SSD`, Rp 539.000/bln normal)** + add-on volume jika storage bertambah.
  3. **Opsi Hemat / Staging:** Biznet Gio `MS 4.2` (`Rp 209.000/bln`) atau Rumahweb `Paket L` (`Rp 245.000/bln`).
