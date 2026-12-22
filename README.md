# Serene X-Core

Standalone pure-Rust + React/VTK.js clinical imaging workspace for dental radiography and CBCT workflows. Handles DICOM/J. Morita volume ingestion, zero-copy MPR slicing, multi-instance clinical annotations, FDI-validated analysis cases, and immutable A4 PDF reporting in a single deployable stack.

![Rust](https://img.shields.io/badge/Rust-Workspace-000000?logo=rust&logoColor=white)
![Axum](https://img.shields.io/badge/Axum-HTTP%20%26%20WS-1f2937)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql&logoColor=white)
![React](https://img.shields.io/badge/React%20%2B%20Vite-18%20%2F%205-20232a?logo=react&logoColor=61dafb)
![VTK.js](https://img.shields.io/badge/VTK.js-3D%20Volume%20Rendering-0f766e)

> **Phase 8 Workflow Readiness:** Lihat [docs/phase-8/README.md](docs/phase-8/README.md) untuk dokumentasi Academic & Clinical Workflow, Authorization Matrix, Concurrency, Testing Runbook, dan Acceptance Report.

## Core Capabilities

- **Pure Rust Imaging Engine (`xcore-imaging`)**
  - Parses standard Part-10 DICOM, headerless Implicit/Explicit VR Little Endian datasets (including J. Morita CBCT exports), and proprietary `.vol` binary volumes, with pure-Rust pixel decoding (`dicom-pixeldata`, JPEG/Lossless/RLE/JPEG 2000), `MONOCHROME1` inversion, and `p1–p99` auto-windowing fallback.
  - Converts 3D volumes to VTK.js-compatible zlib-compressed `.vti` in parallel (`rayon` + `flate2`) with singleflight job deduplication and real-time progress broadcast over `/ws/conversion-status`.
  - Streams `axial`, `coronal`, and `sagittal` MPR slices directly from `memmap2` raw volume caches, computes Misch D1–D4 bone density histograms (HU), and extracts DICOM Structured Reports (`/sr/{study_id}`).
- **Dentist Clinical Workspace (`frontend` & `xcore-server`)**
  - Focused single-workspace interface for dentists: Study Gallery, 2D Radiograph Viewer (zoom/pan, W/L, invert, physical mm calibration), 3D Volume & MPR/Linked Viewer, side-by-side Series Comparison with synchronized zoom/pan, and inline patient search/creation.
  - Persistent multi-instance annotations, measurements, snapshots (`feature_state`), and review state isolated by `(study_id, series_uid, viewer_type, source_instance_key)`.
  - Analysis Case Workspace enforcing FDI tooth numbering (`11–18`, `21–28`, `31–38`, `41–48`, required for `PERIAPICAL`), structured findings bound to persisted annotations/measurements, parallel Rust pixel validation (`CLEAN` and `ANNOTATED` canonical renders: dimensions, luminance mean/variance, Shannon entropy, black/white pixel fractions, content bounding box), deterministic SHA-256 preflight fingerprinting (`READY`, `STALE`, `MISSING`, `LEGACY`, `INVALID`), and immutable versioned A4 PDF reports with JSONB snapshots and SHA-256 checksums.
- **External Integration Ready**
  - Frameless iframe embed mode (`?embed=true&embed_token=<jwt>`) backed by short-lived scoped embed JWTs (`POST /api/v1/auth/embed-token`) and configurable `Content-Security-Policy: frame-ancestors`.
  - Transactional webhook outbox (`study.ready`, `case.updated`, `report.generated`) with HMAC-SHA256 payload signatures and exponential backoff retries up to `dead_letter`.

## Architecture & Project Layout

```text
Serene-XCore/
├── Cargo.toml                           # Pure Rust workspace manifest (4 crates)
├── migrations/
│   ├── 001_standalone_core.sql          # Users, clinics, members, patients, storage quotas
│   ├── 002_imaging_and_annotations.sql  # Studies, series, instances, annotations, snapshots, shares
│   ├── 003_analysis_cases_and_reports.sql # Analysis cases, items, canonical renders, immutable PDFs
│   └── 004_webhooks_and_outbox.sql      # Webhook subscriptions and transactional delivery outbox
├── crates/
│   ├── xcore-domain/                    # Domain models, FDI rules, annotation & RBAC policy
│   ├── xcore-imaging/                   # DICOM/Morita parser, VTI converter, mmap MPR slicer, DICOM SR
│   ├── xcore-report/                    # Parallel pixel validator, SHA-256 fingerprinting, A4 PDF generator
│   └── xcore-server/                    # Axum HTTP/WS server, Argon2/JWT auth, outbox worker, SPA static server
├── frontend/                            # Standalone React + Vite + VTK.js workspace
├── docker-compose.yml                   # Local PostgreSQL 16 service
└── Dockerfile                           # Multi-stage single-binary production image
```

### Workspace Crates

| Crate | Responsibility |
| :--- | :--- |
| `xcore-domain` | Shared serializable domain types, FDI tooth validation, annotation & structured-finding validators, pure RBAC policy evaluation |
| `xcore-imaging` | DICOM & J. Morita parsing, series classification (`2D`/`3D`/`SR`/`Non-image`), parallel zlib `.vti` conversion, `memmap2` MPR slicing, D1–D4 histogram, DICOM SR extraction |
| `xcore-report` | Canonical render v2 storage & parallel pixel validation, deterministic SHA-256 preflight fingerprinting, multi-page A4 PDF generation |
| `xcore-server` | Axum REST & WebSocket API, Argon2/JWT auth & embed tokens, SQLx migrations, patient/quota/study/case endpoints, webhook dispatcher, optional SPA serving |

### Default Service Ports

| Service | Port | Notes |
| :--- | :--- | :--- |
| `xcore-server` (HTTP + WebSocket) | `8080` | REST API (`/api/v1/*`), imaging streams, `/ws/conversion-status`, and production SPA |
| `frontend` (Vite dev server) | `5174` | Proxies `/api`, `/ws`, `/stream/`, `/image/`, `/thumbnail/`, `/thumb/`, `/gallery/`, `/volume/`, `/preview/`, `/metadata/`, `/instances/`, `/sr/` to `:8080` |
| PostgreSQL 16 (`docker-compose.yml`) | `5433` | Host port `5433` mapped to container `5432` to avoid conflict with local Postgres on `5432` |

## Quickstart (Local Development & Testing)

### Prerequisites

- Rust toolchain (stable, `cargo`)
- Node.js `20+` and `npm`
- PostgreSQL `16` (via Docker Compose or local installation)

### 1. Configure Environment & Start PostgreSQL 16

```bash
cp .env.example .env
docker compose up -d
```

### 2. Start the Rust Backend (`:8080`)

```bash
DATABASE_URL="postgres://xcore:xcore_dev_password@localhost:5433/xcore" cargo run -p xcore-server
```

SQL migrations in `migrations/` execute automatically on server startup.

### 3. Start the Frontend Dev Server (`:5174`)

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

Open `http://localhost:5174`.

### 4. Run the Full Test Suite

```bash
DATABASE_URL="postgres://xcore:xcore_dev_password@localhost:5433/xcore" cargo test --workspace
```

Current baseline: **52/52 tests passing** across `xcore-domain`, `xcore-imaging`, `xcore-report`, and `xcore-server`.

## Configuration (Environment Variables)

### Backend (`.env.example`)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8080` | HTTP and WebSocket bind port |
| `RUST_LOG` | `info,xcore_server=debug,tower_http=debug` | Tracing filter directives |
| `POSTGRES_USER` | `xcore` | PostgreSQL user (used by `docker-compose.yml`) |
| `POSTGRES_PASSWORD` | `xcore_dev_password` | PostgreSQL password (used by `docker-compose.yml`) |
| `POSTGRES_DB` | `xcore` | PostgreSQL database name (used by `docker-compose.yml`) |
| `POSTGRES_PORT` | `5433` | Host port exposed by `docker-compose.yml` |
| `DATABASE_URL` | `postgres://xcore:xcore_dev_password@localhost:5433/xcore` | PostgreSQL 16 connection URI |
| `STORAGE_ROOT` | `./uploads` | Persistent root for uploaded studies, VTI caches, canonical renders, and PDFs |
| `VOLUME_CACHE_MAX_MB` | `8192` | Budget for derived volume caches (`.xcore-cache` inside each study); least recently viewed studies are rebuilt on demand. `0` disables the limit |
| `JWT_SECRET` | *(change in prod)* | Signing secret for access and short-lived embed JWTs (32+ chars in production) |
| `ALLOWED_ORIGINS` | `http://localhost:5174,http://127.0.0.1:5174` | Comma-separated CORS allowed origins |
| `EMBED_FRAME_ANCESTORS` | `'self'` | Space-separated origins emitted in `Content-Security-Policy: frame-ancestors` |
| `FRONTEND_DIST_DIR` | *(unset)* | Optional path to built `frontend/dist` for single-binary SPA serving |

### Frontend (`frontend/.env.example`)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | `http://localhost:8080` | Backend HTTP origin (set empty `""` for same-origin single-binary mode) |
| `VITE_WS_BASE_URL` | `ws://localhost:8080` | Backend WebSocket origin for `/ws/conversion-status` |

## Iframe Embed Mode & Webhook Verification

### Iframe Embed Mode

1. Set `EMBED_FRAME_ANCESTORS` to include the trusted host EMR origin (e.g., `'self' https://emr.example.com`).
2. Issue a short-lived embed token (TTL `60–900` seconds) from your host backend:

```http
POST /api/v1/auth/embed-token
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "ttl_seconds": 600,
  "external_patient_ref": "EMR-12345",
  "study_id": 42,
  "readonly": true
}
```

3. Mount the iframe with `?embed=true`:

```text
https://xcore.example.com/?embed=true&embed_token=<jwt>&study_id=42
```

In embed mode, the client stores the JWT in `sessionStorage` (isolated from main browser sessions), strips `embed_token` from the URL via `history.replaceState`, and hides the outer navigation shell.

### Webhooks & HMAC-SHA256 Verification

Register webhook endpoints via `POST /api/v1/webhooks` subscribing to any subset of:

- `study.ready`
- `case.updated`
- `report.generated` (payload includes `external_patient_ref`, `patient_id`, `case_id`, `report_id`, `report_version`, `download_url`, and `sha256_checksum`)

Every delivery includes these HTTP headers:

- `X-XCore-Event`: event type
- `X-XCore-Delivery-Id`: unique outbox delivery UUID
- `X-XCore-Signature-256`: `sha256=<hex(HMAC_SHA256(secret_key, raw_body))>`

Example verification in Node.js:

```js
import crypto from 'crypto';

function verifyXCoreSignature(rawBody, signatureHeader, secretKey) {
  if (!signatureHeader || !secretKey) return false;
  const expected =
    'sha256=' + crypto.createHmac('sha256', secretKey).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader, 'utf8');
  return expectedBuf.length === receivedBuf.length && crypto.timingSafeEqual(expectedBuf, receivedBuf);
}
```

Non-2xx responses are retried automatically with exponential backoff until `max_attempts` is reached, after which the record transitions to `dead_letter`.

## Production Deployment (Single-Binary Docker)

The multi-stage `Dockerfile` builds the Vite SPA (`frontend/dist`) and the release `xcore-server` binary into a minimal `debian:bookworm-slim` runtime where a single process serves the HTTP API, WebSocket stream, and static SPA (`FRONTEND_DIST_DIR=/app/public`).

```bash
docker build -t serene-xcore:latest .

docker run -d \
  --name serene-xcore \
  -p 8080:8080 \
  -e DATABASE_URL="postgres://xcore:secret@db-host:5432/xcore" \
  -e JWT_SECRET="replace-with-32-plus-char-random-secret" \
  -e ALLOWED_ORIGINS="https://xcore.example.com" \
  -e EMBED_FRAME_ANCESTORS="'self' https://emr.example.com" \
  -v xcore_uploads:/data/uploads \
  serene-xcore:latest
```

Health check endpoint: `GET /api/v1/health`.
