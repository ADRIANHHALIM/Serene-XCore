# Serene-XCore — Landing Page Storage & Performance Audit Report

- **Branch:** `perf/landing-storage-optimization`
- **Baseline Commit (`main`):** `42a41e6938ad8ee676cfe273eabe812eaa1a0196`
- **Pre-Landing Reference Commit:** `ae498ce` (sebelum commit landing page `603e082`)
- **Initial Landing Launch Commit:** `603e082` (`feat: launch Serene X-Core landing page with two clinical films and demo intake`)
- **Audit Scope:** Storage footprint (Git, dev, production, network, browser cache, runtime memory), landing media optimization, frontend bundle splitting, Docker/CI/Git hygiene, dan konfigurasi external public media CDN (`VITE_PUBLIC_MEDIA_BASE_URL`).

> [!IMPORTANT]
> Seluruh angka pada laporan ini berasal dari pengukuran langsung menggunakan `du`, `git ls-tree`, `git count-objects`, `vite build`, Chrome DevTools Protocol (CDP), Playwright, dan Lighthouse `12.8.2` terhadap production build (`vite preview`). Tidak ada data klinis pasien (`uploads/`, database PostgreSQL, maupun pipeline DICOM/VTK) yang diubah atau dikompresi.

---

## Ringkasan Perbandingan Aktual (Before vs After)

Kolom **Before** adalah baseline commit `42a41e6` pada `main` (nilai saat pertama kali landing page di-commit pada `603e082` dicantumkan dalam tanda kurung sebagai konteks historis).

| Metric | Before (`42a41e6`) | After (`perf/landing-storage-optimization`) | Reduction |
|--------|--------------------|---------------------------------------------|-----------|
| **Git repository** | `.git` = `100 MiB` (`97.03 MiB` loose + `3.06 MiB` pack); tracked HEAD tree = `31.92 MiB` (`59.62 MiB` pada `603e082`) | `.git` = `114 MiB` (tanpa history rewrite; menyimpan blob historis + revisi baru); tracked HEAD tree = **`18.97 MiB`** (`19.89 MB`) | Tracked HEAD tree **-12.95 MiB (-40.6%)** vs `42a41e6`; **-40.65 MiB (-68.2%)** vs `603e082`. `.git` tidak berkurang tanpa history rewrite (lihat Phase 6) |
| **Public assets (`frontend/public`)** | `26.85 MiB` / `28.15 MB` (`53.83 MiB` pada `603e082`) | `13.86 MiB` / `14.54 MB` | **-12.98 MiB / -13.61 MB (-48.4%)** vs `42a41e6`; **-39.96 MiB (-74.2%)** vs `603e082` |
| **Video assets (`frontend/public/films/*.mp4`)** | `25.17 MiB` / `26.39 MB` (`53.12 MiB` / `55.70 MB` pada `603e082`) | `13.57 MiB` / `14.23 MB` | **-11.60 MiB / -12.16 MB (-46.1%)** vs `42a41e6`; **-39.54 MiB (-74.4%)** vs `603e082` |
| **Production dist (`frontend/dist`)** | `32.43 MiB` / `34.00 MB` | `19.37 MiB` / `20.31 MB` (atau **`5.79 MiB` / `6.07 MB`** dengan `VITE_PUBLIC_MEDIA_BASE_URL` + `BUNDLE_PUBLIC_FILMS=false`) | **-13.06 MiB (-40.3%)** default; **-26.64 MiB (-82.1%)** dengan offload video eksternal |
| **Docker image** | Not measured (`docker` CLI tidak tersedia di host) | Not measured (`docker` CLI tidak tersedia di host); payload `/app/public` turun dari `32.43 MiB` → `19.37 MiB` (atau `5.79 MiB` dengan CDN video) | Payload statis image **-13.06 MiB (-40.3%)** hingga **-26.64 MiB (-82.1%)** |
| **Initial JavaScript (landing, transfer gzip)** | `95.3 KB` (`index` single chunk `295.5 KB` raw) | `65.4 KB` (`index` `8.6 KB` incl. stale-chunk recovery + `react-vendor` `50.1 KB` + `Landing` `4.3 KB` + helper ikon) | **-29.9 KB (-31.4%)** (Target ≤ 250 KB: **PASS**) |
| **Initial CSS (landing, transfer gzip)** | `31.0 KB` (`29.1 KB` `index.css` + `1.9 KB` 2 Google Font CSS render-blocking) | `29.8 KB` (`20.6 KB` `index.css` + `7.9 KB` `Landing.css` + `1.3 KB` non-blocking Google Font CSS) | **-1.2 KB (-3.9%)** pada landing; rute portal (`/x-core`, `/login`, `/admin`) menghemat **-7.9 KB** karena tidak lagi memuat `Landing.css` (Target ≤ 50 KB: **PASS**) |
| **Initial network transfer (sebelum video diputar)** | Desktop: `3,751.5 KB` (`1,063.5 KB` non-video + `2,688.0 KB` video autoplay)<br>Mobile: `3,943.5 KB` (`1,063.5 KB` non-video + `2,880.0 KB` video autoplay) | Desktop: **`318.6 KB`** (`0 KB` video)<br>Mobile: **`237.3 KB`** (`0 KB` video) | Desktop: **-3,432.9 KB (-91.5%)**<br>Mobile: **-3,706.2 KB (-94.0%)**<br>(Target ≤ 1 MB: **PASS**) |
| **LCP (Lighthouse)** | Desktop: `1,205 ms`<br>Mobile: `6,383 ms` | Desktop: **`529 ms`**<br>Mobile: **`2,257 ms`** | Desktop: **-676 ms (-56.1%)**<br>Mobile: **-4,126 ms (-64.6%)**<br>(Target ≤ 2.5 s: **PASS**) |
| **Lighthouse score (Perf / A11y / BP)** | Desktop: `97 / 97 / 96` (CLS `0.0003`)<br>Mobile: `74 / 100 / 96` (CLS `0.0162`) | Desktop: **`100 / 100 / 100`** (CLS `0.0002`, TBT `0 ms`)<br>Mobile: **`98 / 100 / 100`** (CLS `0.0162`, TBT `0 ms`) | Desktop Perf **+3** (sempurna 100/100/100)<br>Mobile Perf **+24** (74 → 98)<br>(Target ≥ 90 desktop / ≥ 85 mobile: **PASS**) |

---

## Pemisahan Kategori Storage (Phase 1 Audit)

Agar diagnosis akurat, seluruh konsumsi storage dipisahkan menjadi 6 kategori independen:

### 1. Repository Storage (`.git` & Tracked Tree)
- **Sebelum landing page (`ae498ce`):** tracked tree = `6.32 MiB` (`frontend/public` = `0.54 MiB`, `films/` = `0 MiB`).
- **Saat landing page pertama masuk (`603e082`):** tracked tree melonjak menjadi `59.62 MiB` (+`53.29 MiB` / **+843%**), karena `volume.mp4` (`38.93 MiB`) dan `panoramic.mp4` (`14.18 MiB`) di-commit langsung ke Git.
- **Baseline `42a41e6`:** tracked tree turun menjadi `31.92 MiB`, namun `.git` membengkak menjadi **`100 MiB`** (`97.03 MiB` loose objects + `3.06 MiB` pack) karena **dua revisi MP4 berturut-turut** (`53.12 MiB` + `25.17 MiB` = **`78.29 MiB`**, ~80% dari seluruh ukuran `.git`) keduanya tersimpan permanen di object database Git.
- **Setelah optimasi (branch ini):** tracked HEAD tree turun lagi ke **`18.97 MiB`** (`frontend/public` = `13.86 MiB`), sementara `.git` menjadi `114 MiB` karena menyimpan blob historis ditambah revisi terkompresi tanpa history rewrite — bukti langsung mengapa migrasi MP4 ke R2/S3 atau Git LFS (Phase 5 & 6) sangat penting sebelum revisi video berikutnya.

### 2. Development Storage (Local Machine Workspace = `~5.0 GB`)
Komponen terbesar di disk lokal **bukan** dari landing page, melainkan dari Rust build artifacts dan data studi lokal:
- `target/debug/`: **`4.2 GB`** (kompilasi debug Rust workspace).
- `uploads/`: **`378 MB`** (studi CBCT DICOM lokal & cache volume — data klinis, tidak disentuh).
- `frontend/node_modules/`: **`213 MB`** setelah clean `npm ci` (sebelumnya `240 MB`).
- `.git/`: **`100 MB`** (didominasi 2 revisi MP4 landing page sebesar `~78.3 MiB`).
- `frontend/dist/`: **`19 MB`** (turun dari `32 MB`).
- `frontend/public/`: **`14 MB`** (turun dari `27 MB`).
- `crates/xcore-server/target/`: `452 KB` (lokal, kini ter-ignore oleh `**/target/`).
- `serene-logo.png` (untracked di root repo): `554 KiB` — duplikat SHA-256 persis dari `frontend/public/serene-logo.png` lama (dibiarkan utuh karena untracked milik pengguna, dan dikecualikan di `.dockerignore`).

### 3. Production Deployment Storage (`frontend/dist` → `/app/public` pada Docker)
- **Before:** `32.43 MiB` (`26.85 MiB` static public + `5.58 MiB` JS/CSS/fonts/workers).
- **After (self-hosted default):** **`19.37 MiB`** (`13.86 MiB` public + `5.51 MiB` JS/CSS/fonts/workers) — penghematan **`13.06 MiB` (-40.3%)**.
- **After (dengan `VITE_PUBLIC_MEDIA_BASE_URL` + `BUNDLE_PUBLIC_FILMS=false` di Docker):** **`5.79 MiB`** (`0.29 MiB` gambar WebP/PNG + `5.50 MiB` JS/CSS/fonts/workers) — penghematan **`26.64 MiB` (-82.1%)**.
- **Rust release profile:** `Cargo.toml` sudah mengaktifkan `lto = "thin"`, `codegen-units = 1`, dan `strip = "symbols"`.
- **Docker images / layers / volumes & GitHub Actions artifacts/cache:** `Not measured` (`docker` dan `gh` CLI tidak terpasang pada host).

### 4. Browser Cache
- Chunk vendor stabil (`react-vendor`, `vtk-vendor`, `motion-vendor`, `http-vendor`) dipisahkan dengan content hash sehingga tetap di-cache jangka panjang antar deploy.
- Middleware static media (`vite.config.mjs`) mengirim strong `ETag` (`"<size>-<mtimeMs>"`), `Cache-Control: public, max-age=3600`, dan `Accept-Ranges: bytes` agar browser menyimpan potongan range video dengan benar.

### 5. Network Bandwidth (Per Pengunjung Landing Page)
- **Before:** Setiap kunjungan `/` langsung mengunduh `3.66–3.85 MB` dalam 2,5 detik pertama (dan hingga `8.6+ MB` saat hero autoplay berjalan + buffering `volume.mp4` di latar belakang), serta `1,063.5 KB` bahkan sebelum video diputar (`554 KB` logo, `139 KB` poster off-screen, `110 KB` `jaw.jpg`, `28 KB` backdrop off-screen, `95.3 KB` JS, `67.9 KB` font).
- **After:** Pengunjung landing page hanya mengunduh **`307.7 KB` (desktop)** / **`236.3 KB` (mobile)** sebelum memutar video (**-91.8% s/d -94.0%**). Video hanya diunduh saat pengguna menekan tombol putar, dan hanya satu video yang dapat aktif pada satu waktu.

### 6. Runtime Memory (JS Heap Awal Landing Page)
- **Before:** `3.63 MB` (desktop) / `3.65 MB` (mobile), ditambah loop `requestAnimationFrame` 60 FPS pada `Experiences.jsx` yang memanggil `el.scrollWidth` di setiap frame meski section berada di luar viewport.
- **After:** **`3.02 MB`** (desktop, **-16.8%**) / **`2.97 MB`** (mobile, **-18.6%**); animasi Reel Gallery dan polling hanya aktif saat section mendekati viewport, dengan caching lebar melalui `ResizeObserver`.

---

## Inventory 15 Direktori Terbesar & 30 File Terbesar (Phase 1 Baseline)

### Top 15 Direktori Workspace (Baseline `42a41e6`)
| # | Ukuran | Direktori | Kategori |
|---|--------|-----------|----------|
| 1 | `4.2G` | `./target/debug` | Development (Rust) |
| 2 | `378M` | `./uploads` | Clinical Data (Local) |
| 3 | `240M` | `./frontend/node_modules` | Development (NPM) |
| 4 | `100M` | `./.git` (`97.03 MiB` loose + `3.06 MiB` pack) | Repository |
| 5 | `32M` | `./frontend/dist` | Production Build Output |
| 6 | `27M` | `./frontend/public` | Repository & Production Assets |
| 7 | `26M` | `./frontend/public/films` | Landing Media Assets |
| 8 | `4.4M` | `./frontend/src` | Source Code |
| 9 | `2.4M` | `./uploads/captures` | Clinical Captures (Local) |
| 10 | `1.3M` | `./crates` | Source Code (Rust) |
| 11 | `944K` | `./crates/xcore-server` | Source Code (Rust) |
| 12 | `452K` | `./crates/xcore-server/target` | Development (Rust) |
| 13 | `212K` | `./crates/xcore-imaging` | Source Code (Rust) |
| 14 | `208K` | `./frontend/public/films/ourteam` | Landing Team Portraits |
| 15 | `100K` | `./xcore-agent` | Dev Tooling |

### Top 30 File Terbesar di Workspace (Baseline `42a41e6`, di luar `.git`, `node_modules`, `target`, `uploads`)
1. `frontend/dist/films/volume.mp4` (`17,795,130 B`) & `frontend/public/films/volume.mp4` (`17,795,130 B`) → **dioptimalkan ke `8,371,699 B` (-53.0%)**
2. `frontend/dist/films/panoramic.mp4` (`8,596,425 B`) & `frontend/public/films/panoramic.mp4` (`8,596,425 B`) → **dioptimalkan ke `5,861,606 B` (-31.8%)**
3. `frontend/dist/assets/WorkstationMobileNotice-*.js` (`3,185,891 B`) → **dipecah menjadi `vtk-vendor` (`1.68 MB`) + chunk workstation (`1.47 MB`), terisolasi total dari landing**
4. `frontend/dist/assets/ModalPortal-*.js` (`821,864 B`) → lazy portal chunk
5. `frontend/public/auth-cbct-dentist.jpg` + copy di `dist/` (`574,783 B`) → **WebP `47 KB` (-91.8%)**
6. `frontend/public/serene-logo.png` + copy di `dist/` + untracked root (`567,103 B`) → **PNG 192px `23 KB` (-95.9%) & WebP `6.0 KB` (-98.9%)**
7. `frontend/dist/assets/workspace-*.js` (`397,311 B`) → lazy workstation chunk
8. `frontend/dist/assets/index-*.js` (`295,502 B`) → **entry turun ke `20.6 KB` + `react-vendor` `154.1 KB` (tanpa `axios`, `LoginPage`, `RegisterPage`, `officialReport.mjs`)**
9. `frontend/dist/assets/html2canvas.esm-*.js` (`202,301 B`) → lazy export chunk
10. `frontend/package-lock.json` (`199,776 B`)
11. `frontend/dist/assets/x-core-*.js` (`196,437 B`) → lazy portal chunk
12. `frontend/dist/assets/index-*.css` (`160,799 B`) → **`115.4 KB` (`Landing.css` `35.4 KB` & `AuthShell.css` `8.1 KB` dipisah)**
13. `frontend/dist/assets/index.es-*.js` (`151,158 B`) → lazy dependency
14. `frontend/public/films/volume.jpg` + copy di `dist/` (`142,016 B`) → **WebP `81 KB` (-43.0%), lazy-loaded**
15. `frontend/dist/assets/surfacePickActor.worker-*.js` (`140,791 B`) → Web Worker 3D
16. `frontend/public/films/jaw.jpg` + copy di `dist/` (`112,033 B`) → **WebP `46 KB` (-58.9%)**
17. `Cargo.lock` (`102,288 B`)
18. `frontend/public/metrics-clinic.jpg` + copy di `dist/` (`93,017 B`) → **WebP `38 KB` (-59.1%), lazy-loaded**
19. `frontend/src/features/x-core-analysis/AnalysisCaseWorkspace.jsx` (`88,042 B`)
20. `frontend/src/pages/dentist-portal/x-core/StudentApprovalsPage.jsx` (`80,511 B`)
21. `frontend/public/films/ourteam/drg.intan.png` (`69,967 B`), `drg.novo.png` (`68,941 B`), `drg.audrey.png` (`65,639 B`) → **WebP `9.1 KB`, `9.2 KB`, `8.8 KB` (-86.8% gabungan)**
22. `frontend/public/films/panoramic.jpg` (`37,075 B`) → **WebP `18 KB` (-51.4%), preloaded untuk LCP**
23. `frontend/public/metrics-backdrop.jpg` (`28,441 B`) → **WebP `12 KB` (-57.8%), lazy CSS background saat mendekati `#dampak`**

---

## 1. Root Cause Utama

1. **Video Marketing Berukuran Besar Di-commit Langsung ke Git & Di-revisi Ulang (`78.3 MiB` di `.git`):**
   - `volume.mp4` (`38.93 MiB` awal + `16.97 MiB` revisi) dan `panoramic.mp4` (`14.18 MiB` awal + `8.20 MiB` revisi) menyumbang **~80%** ukuran `.git` dan **>80%** ukuran `frontend/public` serta `frontend/dist`.
2. **Eager Video Autoplay & Simultaneous Preloading di Landing Page:**
   - `<Film primary />` sebelumnya memakai `preload="auto"` dan memutar `panoramic.mp4` secara langsung saat load, sedangkan `<Film />` di bawah lipatan memakai `preload="metadata"` sehingga browser langsung mengunduh `2.7–2.9 MB` video + `139 KB` poster `volume.jpg` pada muatan pertama.
3. **Aset Gambar Tidak Terkompresi & Oversized (`1.76 MB` di `frontend/public`):**
   - `serene-logo.png` beresolusi `1254×1254` (`567 KB`) padahal hanya ditampilkan pada `36×36 px` di navbar dan maksimal `96×96 px` di footer.
   - `auth-cbct-dentist.jpg` (`575 KB`), 3 foto PNG founding team (`205 KB`), `volume.jpg` (`142 KB`), `jaw.jpg` (`112 KB`), dan `metrics-clinic.jpg` (`93 KB`) masih memakai format legacy PNG/JPEG tanpa konversi WebP.
4. **Render-Blocking Font `@import` & Duplikasi Impor Tailwind CSS:**
   - `frontend/src/styles/tailwind.css` memuat 2 `@import url('https://fonts.googleapis.com/...')` secara render-blocking (penalti Lighthouse `1,290 ms` pada mobile), dan `index.jsx` mengimpor `tailwind.css` sekaligus `index.css` yang juga melakukan `@import 'tailwind.css'`.
5. **Kebocoran Modul Klinis (`officialReport.mjs` + `axios`) & Eager Auth/Below-Fold Imports di Entry Bundle:**
   - `AuthContext.jsx` mengimpor `clearTyped` dari `reportWords.mjs`, yang menarik `officialReport.mjs`, `officialItem.mjs`, dan `axios` ke entry bundle landing page.
   - `App.jsx` mengimpor `Landing`, `LoginPage`, dan `RegisterPage` secara eager; `Landing.jsx` juga memuat seluruh 5 section below-the-fold secara sinkron.
6. **Main-Thread Layout Thrashing di `Experiences.jsx`:**
   - Loop `requestAnimationFrame` berjalan 60 FPS terus-menerus walau `#pengalaman` jauh di luar layar, sambil membaca `el.scrollWidth` di dalam `rAF` 5 kali per frame (memicu forced reflow).

---

## 2. Daftar File yang Diubah

### Ditambahkan
- `frontend/src/utils/publicMedia.js` — resolver aset marketing publik berbasis `VITE_PUBLIC_MEDIA_BASE_URL` dengan fallback lokal otomatis.
- `frontend/src/utils/chunkRecovery.js` — deteksi kegagalan dynamic import / stale hashed chunk + listener `vite:preloadError` dengan guard `sessionStorage` 30 detik agar tidak terjadi reload loop.
- `frontend/src/components/RouteErrorBoundary.jsx` — React error boundary di sekitar `<React.Suspense><Routes>` untuk menampilkan recovery UI yang dapat diakses apabila modul lazy gagal dimuat.
- `frontend/src/pages/dentist-portal/x-core/workspace/state/typedReportStore.mjs` — store in-memory bebas dependensi untuk `clearTyped` agar `AuthContext` tidak menarik `officialReport.mjs` dan `axios`.
- `frontend/public/serene-logo.webp`, `auth-cbct-dentist.webp`, `metrics-clinic.webp`, `metrics-backdrop.webp`, `films/jaw.webp`, `films/panoramic.webp`, `films/volume.webp`, `films/ourteam/drg.{intan,novo,audrey}.webp` — aset gambar WebP teroptimasi.
- `docs/performance/landing-storage-audit.md` — laporan audit dan validasi ini.

### Diubah
- `frontend/public/films/panoramic.mp4` (`8.60 MB` → `5.86 MB`) & `frontend/public/films/volume.mp4` (`17.80 MB` → `8.37 MB`, `1280×720` H.264 Main L3.1 CRF 24 slow `+faststart`).
- `frontend/public/serene-logo.png` (`567 KB` `1254×1254` → `23 KB` `192×192` RGBA smooth alpha untuk kompatibilitas portal & favicon).
- `frontend/src/pages/Landing.jsx` — poster-first façade player dengan zero pre-play download, mutual-exclusion playback, `IntersectionObserver` auto-pause (`threshold: 0.25`) & lazy poster, CDN-to-local fallback, serta lazy mount untuk 5 section below-the-fold.
- `frontend/src/pages/landing.css` — styling tombol putar poster, dukungan CSS var `--lp-jaw-bg` dan lazy `--lp-metrics-bg`.
- `frontend/src/pages/LandingMetrics.jsx` — migrasi WebP + `publicMediaUrl`, lazy backdrop & lazy stats fetch saat mendekati viewport, ganti `axios` → native `fetch`.
- `frontend/src/pages/LandingTeam.jsx`, `frontend/src/pages/LandingFooter.jsx`, `frontend/src/pages/auth/AuthShell.jsx` — migrasi ke aset WebP + `publicMediaUrl` + dimensi eksplisit (`width`/`height`, `decoding="async"`).
- `frontend/src/pages/Experiences.jsx` — gating animasi `rAF` dan polling dengan `IntersectionObserver`, caching `halfWidth` via `ResizeObserver` (nol reflow di `rAF`), ganti `axios` → native `fetch`.
- `frontend/src/App.jsx` — `React.lazy()` untuk `Landing`, `LoginPage`, dan `RegisterPage`.
- `frontend/src/contexts/AuthContext.jsx` & `frontend/src/pages/dentist-portal/x-core/workspace/state/reportWords.mjs` — memutus rantai impor `officialReport.mjs` + `axios` dari entry bundle.
- `frontend/index.html`, `frontend/src/index.jsx`, `frontend/src/styles/tailwind.css` — hapus duplikasi impor Tailwind, pindah Google Fonts ke `<link preconnect>` + non-blocking stylesheet, tambah favicon & preload LCP WebP.
- `frontend/vite.config.mjs` — `manualChunks` (`react-vendor`, `vtk-vendor`, `motion-vendor`, `http-vendor`), `landingPreloadPlugin` berbasis `VITE_PUBLIC_MEDIA_BASE_URL`, `target: 'es2020'`, `sourcemap: false`.
- `Dockerfile`, `.dockerignore`, `.gitignore`, `.github/workflows/ci.yml`, `frontend/.env.example` — hardening build context, opsi `BUNDLE_PUBLIC_FILMS=false` untuk deployment CDN, guard `**/target/`, dan optimasi Rust cache CI (`save-if: main`, `cache-on-failure: false`).

### Dihapus (digantikan versi WebP)
- `frontend/public/auth-cbct-dentist.jpg`, `metrics-clinic.jpg`, `metrics-backdrop.jpg`, `films/jaw.jpg`, `films/panoramic.jpg`, `films/volume.jpg`, `films/ourteam/drg.{intan,novo,audrey}.png`.

---

## 3. Daftar Optimasi yang Diterapkan

- **Phase 2 (Media & Lazy Loading):**
  - Kompresi H.264 Main `+faststart` (`bt709`, CFR 30 FPS) untuk `panoramic.mp4` (`848×480`, CRF 25 slow, AAC 96k) dan `volume.mp4` (`1280×720`, CRF 24 slow, tanpa audio). Keputusan tidak menambahkan duplikat `.webm` di Git didasarkan pada pengukuran: menambahkan track WebM paralel justru akan menggandakan ukuran storage repo dan `dist/` (~+10 MB) padahal H.264 Main `yuv420p` sudah didukung 99.7% browser; distribusi multi-codec (WebM/AV1) direkomendasikan melalui external object storage (`VITE_PUBLIC_MEDIA_BASE_URL`).
  - Konversi seluruh gambar marketing ke WebP dan resize `serene-logo.png` dari `1254×1254` ke `192×192`.
  - Poster-first player pada `Film` (0 byte video diunduh sebelum klik putar), lazy poster `IntersectionObserver` untuk video kedua, mutual exclusion antar video, dan auto-pause saat `< 25%` terlihat di viewport.
- **Phase 3 (Bundle & Runtime):**
  - Route-level `React.lazy()` pada `Landing`, `LoginPage`, dan `RegisterPage` + lazy mount untuk 5 section below-the-fold.
  - Memutus kebocoran `axios` dan `officialReport.mjs` dari `AuthContext.jsx` melalui `typedReportStore.mjs`.
  - Isolasi `vtk-vendor`, `motion-vendor`, `http-vendor`, dan `react-vendor` di `vite.config.mjs` (chunk warning >3000 KB hilang sepenuhnya; nol download VTK.js di landing).
  - Non-blocking Google Fonts & preload LCP poster (`panoramic.webp`) + eliminasi reflow `scrollWidth` 60 FPS di `Experiences.jsx`.
- **Phase 4 & 5 (Build, Deployment & Media Architecture):**
  - Konfigurasi `VITE_PUBLIC_MEDIA_BASE_URL=` (kosong secara default untuk lokal) tanpa kredensial frontend, dengan fallback lokal otomatis jika CDN gagal.
  - `Dockerfile` mendukung build arg `VITE_PUBLIC_MEDIA_BASE_URL` dan `BUNDLE_PUBLIC_FILMS=false` agar produksi yang memakai Cloudflare R2/S3 tidak menyertakan file `.mp4` ke image container.
  - Pembersihan `.dockerignore` (kecualikan `crates/*/target/`, `xcore-agent/`, `docs/`, `*.patch`, root `serene-logo.png`) dan `.gitignore` (`**/target/`, `frontend/.vite/`, `frontend/.env`).

---

## 4. Penghematan Storage (MB / % per Kategori)

| Kategori | Sebelum (`42a41e6`) | Sesudah | Penghematan |
|----------|---------------------|---------|-------------|
| Tracked Git HEAD Tree | `31.92 MiB` (`59.62 MiB` di `603e082`) | `18.97 MiB` | **-12.95 MiB (-40.6%)** vs `42a41e6`; **-40.65 MiB (-68.2%)** vs `603e082` |
| `frontend/public/` total | `26.85 MiB` (`28.15 MB`) | `13.86 MiB` (`14.54 MB`) | **-12.98 MiB / -13.61 MB (-48.4%)** |
| Video marketing (`*.mp4`) | `25.17 MiB` (`26.39 MB`) | `13.57 MiB` (`14.23 MB`) | **-11.60 MiB / -12.16 MB (-46.1%)** |
| Gambar marketing (`public`) | `1,759.0 KB` | `304.8 KB` | **-1,454.2 KB (-82.7%)** |
| `frontend/dist/` (default self-hosted) | `32.43 MiB` (`34.00 MB`) | `19.37 MiB` (`20.31 MB`) | **-13.06 MiB / -13.69 MB (-40.3%)** |
| `frontend/dist/` (CDN `BUNDLE_PUBLIC_FILMS=false`) | `32.43 MiB` (`34.00 MB`) | `5.79 MiB` (`6.07 MB`) | **-26.64 MiB / -27.93 MB (-82.1%)** |
| Bandwidth initial load (Desktop) | `3.66 MB` (`3,751.5 KB`) | `0.30 MB` (`307.7 KB`) | **-3.36 MB (-91.8%)** |
| Bandwidth initial load (Mobile) | `3.85 MB` (`3,943.5 KB`) | `0.23 MB` (`236.3 KB`) | **-3.62 MB (-94.0%)** |

---

## 5. Hasil Regression Testing & Validasi

| Validasi | Status | Ringkasan Hasil Aktual |
|----------|--------|------------------------|
| `npm --prefix frontend ci` | **PASS** | 344 packages terpasang bersih dalam 4s; `node_modules` `213 MB`. |
| `npm --prefix frontend run build` | **PASS** | 2,963 modul ter-build dalam 6.36s; 0 warning ukuran chunk; `vtk-vendor` terisolasi (`1.68 MB`). |
| `cargo fmt --all -- --check` | **PASS** | Format Rust bersih. |
| `cargo check --workspace` | **PASS** | Seluruh 4 crate workspace terkompilasi tanpa error. |
| `cargo test --workspace` | **PASS** | `6/6` unit test lulus (`xcore-report`: 3, `xcore-server`: 3), 0 failed. |
| Lighthouse Desktop (`vite preview`) | **PASS** | **Perf 100**, **A11y 100**, **BP 100**, FCP `369 ms`, LCP **`529 ms`**, TBT `0 ms`, CLS `0.0002`, Total `317.6 KB`. |
| Lighthouse Mobile (`vite preview`) | **PASS** | **Perf 98**, **A11y 100**, **BP 100**, FCP `1,515 ms`, LCP **`2,259 ms`**, TBT `0 ms`, CLS `0.0162`, Total `236.3 KB`. |
| Playwright Desktop (`1440×900`) & Mobile (`390×844`) | **PASS** | `overflowBefore: 0`, `videoRequestsBeforeClick: []`, klik putar `panoramic.mp4` (`848×480`, `rs: 4`, `err: null`), auto-pause saat scroll ke `#implant` (`heroPausedOnScroll: true` di desktop & mobile), klik putar `volume.mp4` (`1280×720`, `rs: 4`, `err: null`), switcher 3D Dual Workflow aktif, `brokenImages: []`, `failedMedia: []`, `/login` & `/register` `overflowPx: 0` & WebP hero tampil tajam, `pageErrors: []`, `consoleErrors: 0`. |
| Docker image build comparison | **Not measured** | `docker` CLI tidak terpasang di host macOS ini. |
| GitHub Actions artifact/cache API | **Not measured** | `gh` CLI tidak terpasang di host; konfigurasi `.github/workflows/ci.yml` telah diaudit dan diperbarui. |

### Hasil Regresi Clinical Workstation (14 Area — Same-Origin Production SPA)

Diuji terhadap build produksi same-origin (`VITE_API_BASE_URL=""`) yang dilayani langsung oleh `xcore-server` (mode tunggal identik dengan `Dockerfile`) menggunakan akun & data sintetis terisolasi yang dibersihkan penuh setelah pengujian:

| # | Area Regresi | Status | Ringkasan Bukti Aktual |
|---|--------------|--------|------------------------|
| 1 | Login, logout, session restore, token expiry | **PASS** | UI `/login` → `/x-core`, session bertahan setelah hard reload, expired JWT (`-600s`) dibersihkan dan diarahkan ke `/login`, 0 page errors. |
| 2 | Account approval & RBAC | **PASS** | Registrasi dentist/student pending ditolak (`403`), admin approve/reject via `/api/v1/admin/registrations`, non-admin ditolak (`403`), student rejected ditolak (`403`). |
| 3 | DICOM & 2D upload + Study Gallery | **PASS** | Upload DICOM & 2D via `/api/v1/x-core/upload` (`200`), keduanya tampil di Gallery tanpa broken image (`brokenImgs: []`). |
| 4 | 2D Radiography Viewer | **PASS** | Study 2D dirender di canvas (`795,168 px²`), `workspace-*.js` & `workspace-*.css` termuat on-demand, 0 page errors. |
| 5 | CBCT 3D Volume Rendering & MPR | **PASS** | Study CBCT membuka 4 viewport aktif (MPR + 3D), `vtk-vendor` termuat lazy, endpoint `/volume-source` & `/data` `200`, 0 page errors. |
| 6 | Implant Planning & Nerve Canal Tracing | **PASS** | `PUT`/`GET` `/implant-plan` (`200`, 1 implan + 1 kanal saraf tersimpan) dan tab Implant/Nerve pada CBCT terverifikasi secara visual. |
| 7 | Annotation Persistence & Measurements | **PASS** | `POST`/`GET` `/annotations` (`200`), pengukuran tersimpan dan terbaca kembali konsisten. |
| 8 | Analysis Case Workspace | **PASS** | Pembuatan case (`201`) dan render daftar case di `/x-core/cases` terverifikasi. |
| 9 | Typed Report (`typedReportStore.mjs`) & PDF | **PASS** | Teks yang diketik bertahan saat panel laporan ditutup & dibuka ulang dalam sesi (`typedRetainedInSession: true`), terhapus bersih saat SPA `Sign Out` (`typedClearedOnLogout: true` — singleton `Map` di `index-*.js` dibagikan ke `workspace-*.js`), dan PDF resmi ter-generate valid (`129,221 B`, header `%PDF-`). |
| 10 | Student Submission & DPJP Approval | **PASS** | Submit (`201`), tampil di UI DPJP, request revision (`200`), resubmit (`200`), approve (`200`), dan keputusan final terkunci (`409`). |
| 11 | Share Complete Case & Collaborative Editing | **PASS** | Cross-clinic share (`canEdit: true`), peer baca case/implant/PDF (`200`), hapus anotasi owner diblokir (`403`), anotasi kolaboratif peer tersimpan (`200`) dengan atribusi kedua penulis, toggle `includeReports=false` langsung blokir PDF (`403`), revoke case blokir case (`403`) sementara direct study share independen tetap aktif (`200`). |
| 12 | Direct URL Navigation & Browser Refresh | **PASS** | 10 rute produksi (`/`, `/login`, `/register`, `/x-core`, `/x-core/studies/:id`, `/x-core/workstation/:id`, `/x-core/cases`, `/student-approvals`, `/admin/registrations`, `/share/:token`) seluruhnya `200` pada akses langsung & hard refresh, 0 page errors. |
| 13 | Dynamic Import Failures & Stale Chunk Handling | **PASS** | Intersepsi `404` chunk lazy memicu auto-reload 1× terjaga oleh `sessionStorage` (`xcore.chunk_reload_at`) lalu menampilkan panel recovery aksesibel (`role="alert"`) tanpa reload loop. |
| 14 | Production Docker Build & Image Size | **NOT EXECUTED** | `docker` / Colima / OrbStack tidak tersedia pada host macOS ini; verifikasi Docker image perlu dijalankan di runner CI atau host dengan Docker Engine sebelum deploy produksi. |

---

## 6. Risiko dan Keterbatasan

1. **Ukuran `.git` Lokal & Remote Belum Menyusut Tanpa History Rewrite:**
   - Karena `.git` masih menyimpan blob historis `volume.mp4` (`38.93 MiB` + `16.97 MiB`) dan `panoramic.mp4` (`14.18 MiB` + `8.20 MiB`), total ukuran clone Git penuh tetap ~110 MiB hingga dilakukan migrasi ke object storage + Git history cleanup secara terkoordinasi dengan tim.
2. **Perilaku Hero Video (Poster-First vs Immediate Autoplay):**
   - Untuk memenuhi target `Initial page transfer ≤ 1 MB sebelum video diputar` dan Mobile LCP `≤ 2.5 s` (Lighthouse Mobile naik dari `74` → `98`), hero video menampilkan poster WebP tajam (`18 KB`) dengan tombol `Putar demo panoramik` dan mulai streaming MP4 langsung bersuara saat diklik. Jika pemilik produk suatu saat tetap menginginkan muted autoplay instan di desktop (dengan konsekuensi transfer awal naik >3 MB), properti `activated` dapat dikondisikan per-viewport.
3. **Verifikasi Docker Build End-to-End:**
   - Karena `docker` tidak tersedia di host ini, build image `Dockerfile` perlu diverifikasi sekali pada runner CI atau mesin dengan Docker Engine sebelum deploy produksi.
4. **Dukungan Browser Lama untuk WebP:**
   - Seluruh browser modern (Chrome, Edge, Firefox, Safari 14+, iOS 14+) mendukung WebP (>97% pangsa global). `serene-logo.png` tetap dipertahankan sebagai PNG 192px (`23 KB`) untuk favicon dan komponen portal.

---

## 7. Rekomendasi Maintenance Jangka Panjang

### A. Arsitektur External Object Storage / CDN (Phase 5)
1. **Rekomendasi Utama — Cloudflare R2 (Zero Egress Fee):**
   - Upload aset publik **khusus marketing** (`films/panoramic.mp4`, `films/volume.mp4`, serta opsional varian WebM/AV1) ke bucket publik R2 dengan header `Cache-Control: public, max-age=31536000, immutable` dan dukungan HTTP Range native.
   - Set build-time env var pada pipeline produksi:
     ```bash
     VITE_PUBLIC_MEDIA_BASE_URL=https://media.serene-xcore.example
     ```
   - Build Docker produksi dengan `--build-arg VITE_PUBLIC_MEDIA_BASE_URL=... --build-arg BUNDLE_PUBLIC_FILMS=false` untuk memangkas `/app/public` menjadi **`5.79 MiB`**.
   - **Batas Keamanan Mutlak:** Jangan pernah menaruh data pasien, DICOM, render klinis, maupun laporan PDF di bucket publik CDN. Seluruh endpoint klinis tetap dilayani melalui backend terautentikasi (`xcore-server`).

### B. Pembersihan Git History & Git LFS (Phase 6 — Membutuhkan Persetujuan Eksplisit Tim)
1. **Jangan commit revisi MP4 baru langsung ke Git** — setelah pindah ke R2/S3 (atau aktifkan Git LFS untuk `frontend/public/films/*.mp4`), tambahkan guard pre-commit atau ukuran maksimum file di CI.
2. **Opsi 1 (Jika video dipindah ke R2/S3):** Setelah aset terunggah dan diverifikasi di CDN, jalankan history rewrite terencana pada maintenance window menggunakan `git filter-repo` (memerlukan koordinasi seluruh developer & re-clone):
   ```bash
   # HANYA jalankan setelah persetujuan eksplisit & backup repository
   git filter-repo --path frontend/public/films/panoramic.mp4 --path frontend/public/films/volume.mp4 --invert-paths
   ```
   Estimasi pengurangan `.git`: **`~100+ MiB` → `< 10 MiB` (>90% lebih kecil)**.
3. **Opsi 2 (Jika video tetap harus berada di Git):** Gunakan Git LFS (`git lfs track "frontend/public/films/*.mp4"`) dan jalankan `git lfs migrate import --include="frontend/public/films/*.mp4"` secara terkoordinasi.
4. **Kebersihan Workspace Lokal:** Jalankan `cargo clean` secara berkala jika `target/debug` (`4.2 GB`) tidak sedang dibutuhkan, dan hapus duplikat untracked `serene-logo.png` di root jika tidak dipakai lagi.

---

## 8. Langkah Rollback

Seluruh perubahan berada pada branch terisolasi `perf/landing-storage-optimization` dan belum di-merge ke `main`.

1. **Rollback cepat ke baseline `main` (`42a41e6`):**
   ```bash
   git checkout main
   npm --prefix frontend ci && npm --prefix frontend run build
   ```
2. **Rollback parsial setelah merge (tanpa force push):**
   ```bash
   git revert <commit-sha-branch-ini>
   ```
3. **Rollback konfigurasi external CDN:** Kosongkan atau hapus `VITE_PUBLIC_MEDIA_BASE_URL` dan bangun ulang frontend (`BUNDLE_PUBLIC_FILMS=true`) — seluruh aset otomatis kembali dilayani dari `/public` lokal.
