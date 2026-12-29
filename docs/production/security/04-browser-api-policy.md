# SAC-04 — Browser and API Security Configuration (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 05 (`SAC-04`)  
**Modul:** `crates/xcore-server/src/lib.rs` (`apply_security_headers`, `build_cors_layer`), `crates/xcore-server/src/config.rs`  
**Tanggal:** 2026-12-29

---

## 1. Header Keamanan HTTP & Kebijakan Cache Klinis

| Header / Kebijakan | Nilai Diterapkan | Tujuan & Kompatibilitas |
|---|---|---|
| `Content-Security-Policy` | `frame-ancestors <EMBED_FRAME_ANCESTORS>` (default `'self'`, tolak `*` di produksi) | Mencegah clickjacking sekaligus mempertahankan WebGL, VTK.js, Web Workers, dan iframe SereneApps yang diotorisasi |
| `X-Content-Type-Options` | `nosniff` | Mencegah MIME sniffing pada citra/PDF/JSON |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Mencegah kebocoran URL/query token ke origin eksternal |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=()` | Membatasi API browser yang tidak dipakai workstation |
| `Cache-Control` (JSON `/api/*`) | `no-store` (otomatis jika handler tidak menetapkan `Cache-Control` eksplisit) | Mencegah data pasien/studi/sesi masuk ke cache disk browser atau proxy bersama |
| `Cache-Control` (Imaging biner) | `private, max-age=300..3600` | Dipertahankan untuk performa viewer dalam sesi privat; tetap dilarang di shared cache |
| `CORS` (`ALLOWED_ORIGINS`) | Origin eksplisit `https://` di mode produksi (`BPH-01`); `allow_credentials(true)` | Tolak wildcard `*` dan loopback di produksi |
| `HSTS` | **Ditangguhkan ke reverse proxy (`DSR-02`)** | Diaktifkan hanya setelah sertifikat HTTPS produksi terverifikasi dan disetujui operator |
