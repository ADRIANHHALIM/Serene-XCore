# SAC-01 — Authentication and Session Controls (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 05 (`SAC-01`)  
**Modul Diaudit:** `crates/xcore-server/src/auth.rs`, `crates/xcore-server/src/config.rs`, `frontend/src/contexts/AuthContext.jsx`  
**Tanggal:** 2026-12-29

---

## 1. Evaluasi Kontrol Autentikasi Aktual

| Kontrol | Implementasi Aktual | Status |
|---|---|---|
| **Password Hashing** | `argon2::Argon2::default()` (Argon2id, salt acak via `OsRng`) dijalankan di `spawn_blocking` (`BPH-02`) | **PASS** |
| **JWT Signing & Validation** | `HS256` dengan validasi `exp` wajib (`ACCESS_TOKEN_TTL_HOURS = 24`); embed token dibatasi `60–900` detik (`MAX_EMBED_TOKEN_TTL_SECONDS = 900`) | **PASS** |
| **Secret Hygiene** | `XCORE_ENV=production` menolak `JWT_SECRET` < 32 karakter atau nilai default (`BPH-01`); `Debug` menyamarkan seluruh secret | **PASS** |
| **Account Deactivation & Approval Check** | `authenticate_token_str` (`auth.rs:692`) memverifikasi `user.is_active && user.registration_status == "approved"` di database pada **setiap request**, sehingga akun yang dinonaktifkan langsung tertolak tanpa menunggu token kedaluwarsa | **PASS** |
| **Logout Client Cleanup** | `clearClinicalClientCache` menghapus token, profil sesi, cache volume RAM, dan kunci klinis `localStorage`/`sessionStorage` | **PASS** |
| **Error & Log Safety** | Respons login gagal tidak membedakan "email tidak ditemukan" vs "password salah"; password dan token tidak pernah ditulis ke log | **PASS** |

---

## 2. Prosedur Rotasi Secret Produksi

1. Generate `JWT_SECRET` baru minimal 32 byte acak (`openssl rand -base64 48`).
2. Perbarui file env produksi di luar Git (`/etc/serene-xcore/prod.env`).
3. Restart container `xcore` (`docker compose -f deploy/docker-compose.prod.yml restart xcore`).
4. Seluruh sesi aktif akan diminta login ulang secara otomatis (tidak ada secret lama yang tertinggal di repo).
5. Hapus/kosongkan `ADMIN_BOOTSTRAP_PASSWORD` dari env setelah akun admin awal berhasil dibuat.
