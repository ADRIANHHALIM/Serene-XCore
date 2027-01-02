# Local 3D reconstruction service

This standalone service runs CPU stereo matching in Rust using local block matching and calibrated triangulation and returns a metric PLY point cloud from two calibrated, rectified images. The baseline accepts horizontal stereo pairs with positive disparities from 1 to 63 px. The stereo endpoint remains an independent baseline. The video endpoint below estimates camera poses and returns a sparse point cloud.

## Run locally

From the repository root:

```sh
cargo run --release --manifest-path crates/xcore-reconstruction/Cargo.toml
curl -fsS http://127.0.0.1:8091/health
```

The service binds to loopback, processes one reconstruction at a time, and returns HTTP 503 if another reconstruction is active. Set `RECONSTRUCTION_PORT` to override the default port. Inputs and output live in memory during the request. The caller saves the returned PLY if needed. The service has its own Cargo workspace and no connection to the XCore API, database, or workstation storage. Use synthetic fixtures for local development.

## Run alongside XCore

After preparing the local database, environment, and frontend dependencies as described in the [repo setup](../../README.md), run this from the repository root:

```sh
XCORE_AGENT_USER_ID=123 bash tools/start-local.sh
```

Replace 123 with your own numeric XCore user ID. The launcher starts XCore, the loopback Vite frontend, Copilot, and reconstruction as separate processes. It reuses services already running on the expected ports. Interrupting the launcher stops only the processes it started. PostgreSQL setup continues to use the existing repository instructions.

## Mobile video pipeline

Install FFmpeg and COLMAP 4.2.x, or set `RECONSTRUCTION_FFMPEG` and `RECONSTRUCTION_COLMAP` to their executable paths. The Rust service runs both locally. Feature extraction, matching, and bundle adjustment use CPU. The [COLMAP CLI documentation](https://colmap.github.io/cli.html) describes the CPU flags.

Start the launcher, open Scan on the desktop, and scan its QR code from a phone on the same Wi-Fi. The dedicated Scan gateway listens on port 5187 by default. It proxies XCore login/session checks and the video upload only. The desktop Copilot frontend remains bound to loopback. Keep this HTTP development setup on a trusted network and use synthetic recordings.

After signing in, select a video and choose **Proses di komputer**. The browser sends the raw MP4, MOV, or WebM to `POST /v1/reconstruct/video` through the Scan gateway, with the existing XCore bearer token. The service confirms that session via `GET /api/v1/auth/me`, accepts at most 96 MiB, and samples one frame every two seconds up to 48 frames. It processes one reconstruction at a time. Video, frames, and intermediate output use a per-request temporary directory cleaned up when the request ends. The browser offers the resulting PLY as a download.

This output is the largest sparse model COLMAP can recover from the clip. Coordinates have arbitrary scale. Video mode does not produce a dense dental surface, validate full-arch coverage, combine segmented clips, or write a result back to workstation storage.

## Reconstruct a stereo pair

Send a JSON object to `POST /v1/reconstruct/stereo` with these fields:

| Field | Value |
|---|---|
| `left_png`, `right_png` | Base64 PNGs of equal size, at least 96 × 32, at most 921,600 pixels each |
| `fx_px`, `fy_px` | Focal lengths in pixels from rectified camera calibration |
| `cx_px`, `cy_px` | Shared rectified principal point in left-image pixel coordinates |
| `baseline_mm` | Distance between the two cameras in millimeters |

```sh
curl -fsS http://127.0.0.1:8091/v1/reconstruct/stereo \
  -H 'Content-Type: application/json' --data-binary @stereo-pair.json -o cloud.ply
```

Requests are capped at 4 MiB. A successful response is a binary little-endian PLY with coordinates in millimeters relative to the left camera. Invalid stereo input and pairs with no usable disparity receive HTTP 422.
