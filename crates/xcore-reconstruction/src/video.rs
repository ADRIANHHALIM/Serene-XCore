use std::{
    ffi::{OsStr, OsString},
    fs::{self, DirBuilder},
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::Duration,
};

use axum::{
    extract::{Request, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::Semaphore,
    time::timeout,
};
use uuid::Uuid;

use crate::error;

const MAX_VIDEO_BYTES: usize = 96 * 1024 * 1024;
const MAX_PLY_BYTES: u64 = 32 * 1024 * 1024;
type Failure = (StatusCode, &'static str);
const STORAGE_ERROR: Failure = (
    StatusCode::INTERNAL_SERVER_ERROR,
    "Could not access temporary reconstruction storage",
);

#[derive(Clone)]
pub struct VideoService {
    pub slots: Arc<Semaphore>,
    pub auth_client: reqwest::Client,
    pub auth_url: String,
    pub ffmpeg: OsString,
    pub colmap: OsString,
}

struct JobDirectory(PathBuf);

impl JobDirectory {
    fn create() -> std::io::Result<Self> {
        let path = std::env::temp_dir().join(format!("xcore-reconstruction-{}", Uuid::new_v4()));
        DirBuilder::new().mode(0o700).create(&path)?;
        Ok(Self(path))
    }
}

impl Drop for JobDirectory {
    fn drop(&mut self) {
        if let Err(error) = fs::remove_dir_all(&self.0) {
            eprintln!("Reconstruction temporary cleanup failed: {}", error.kind());
        }
    }
}

pub async fn reconstruct(State(service): State<VideoService>, request: Request) -> Response {
    match run(service, request).await {
        Ok(ply) => (
            [
                (header::CONTENT_TYPE, "application/octet-stream"),
                (
                    header::CONTENT_DISPOSITION,
                    "attachment; filename=\"scan-sparse.ply\"",
                ),
                (header::CACHE_CONTROL, "no-store"),
            ],
            ply,
        )
            .into_response(),
        Err((status, message)) => error(status, message),
    }
}

async fn run(service: VideoService, request: Request) -> Result<Vec<u8>, Failure> {
    let token = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|value| !value.is_empty())
        .ok_or((
            StatusCode::UNAUTHORIZED,
            "Sign in to XCore before sending a scan",
        ))?;
    let session = service
        .auth_client
        .get(&service.auth_url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                "XCore session check unavailable",
            )
        })?;
    match session.status().as_u16() {
        200 => {}
        401 | 403 => {
            return Err((
                StatusCode::UNAUTHORIZED,
                "Sign in to XCore before sending a scan",
            ));
        }
        _ => {
            return Err((
                StatusCode::SERVICE_UNAVAILABLE,
                "XCore session check unavailable",
            ));
        }
    }

    if request
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<usize>().ok())
        .is_some_and(|length| length > MAX_VIDEO_BYTES)
    {
        return Err((StatusCode::PAYLOAD_TOO_LARGE, "Video exceeds 96 MiB"));
    }

    let _permit = service
        .slots
        .try_acquire()
        .map_err(|_| (StatusCode::SERVICE_UNAVAILABLE, "Reconstruction is busy"))?;
    let job = JobDirectory::create().map_err(|_| STORAGE_ERROR)?;
    timeout(
        Duration::from_secs(180),
        save_video(request, &job.0.join("capture")),
    )
    .await
    .map_err(|_| (StatusCode::REQUEST_TIMEOUT, "Video upload timed out"))??;
    process_video(&service, &job.0).await
}

async fn save_video(request: Request, path: &Path) -> Result<(), Failure> {
    let mut file = tokio::fs::File::create(path)
        .await
        .map_err(|_| STORAGE_ERROR)?;
    let mut stream = request.into_body().into_data_stream();
    let mut size = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| (StatusCode::BAD_REQUEST, "Video upload was interrupted"))?;
        size += chunk.len();
        if size > MAX_VIDEO_BYTES {
            return Err((StatusCode::PAYLOAD_TOO_LARGE, "Video exceeds 96 MiB"));
        }
        file.write_all(&chunk).await.map_err(|_| STORAGE_ERROR)?;
    }
    file.flush().await.map_err(|_| STORAGE_ERROR)
}

async fn process_video(service: &VideoService, directory: &Path) -> Result<Vec<u8>, Failure> {
    let mut signature = [0u8; 12];
    let mut capture = tokio::fs::File::open(directory.join("capture"))
        .await
        .map_err(|_| STORAGE_ERROR)?;
    capture.read_exact(&mut signature).await.map_err(|_| {
        (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Choose an MP4, MOV, or WebM video",
        )
    })?;
    let mut decode_options = vec![];
    let format = if &signature[4..8] == b"ftyp" {
        decode_options.extend(["-enable_drefs", "0"]);
        "mov"
    } else if signature.starts_with(b"\x1a\x45\xdf\xa3") {
        "matroska"
    } else {
        return Err((
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Choose an MP4, MOV, or WebM video",
        ));
    };
    drop(capture);

    for folder in ["images", "models"] {
        tokio::fs::create_dir(directory.join(folder))
            .await
            .map_err(|_| STORAGE_ERROR)?;
    }

    let mut ffmpeg_args = vec![
        "-nostdin",
        "-v",
        "error",
        "-max_alloc",
        "134217728",
        "-protocol_whitelist",
        "file",
        "-threads",
        "2",
        "-f",
        format,
    ];
    ffmpeg_args.extend(decode_options);
    ffmpeg_args.extend([
        "-i",
        "capture",
        "-map",
        "0:v:0",
        "-an",
        "-filter_threads",
        "1",
        "-vf",
        "fps=1/2,scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-frames:v",
        "48",
        "-threads",
        "1",
        "images/frame-%04d.png",
    ]);
    command(
        &service.ffmpeg,
        directory,
        &ffmpeg_args,
        "Video decoding failed",
    )
    .await?;
    if fs::read_dir(directory.join("images"))
        .map_err(|_| STORAGE_ERROR)?
        .take(3)
        .count()
        < 3
    {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            "Video needs at least three sampled views",
        ));
    }

    command(
        &service.colmap,
        directory,
        &[
            "feature_extractor",
            "--database_path",
            "scan.db",
            "--image_path",
            "images",
            "--ImageReader.single_camera",
            "1",
            "--FeatureExtraction.use_gpu",
            "0",
            "--FeatureExtraction.num_threads",
            "2",
            "--SiftExtraction.max_num_features",
            "4096",
        ],
        "Feature extraction failed",
    )
    .await?;
    command(
        &service.colmap,
        directory,
        &[
            "sequential_matcher",
            "--database_path",
            "scan.db",
            "--FeatureMatching.use_gpu",
            "0",
            "--FeatureMatching.num_threads",
            "2",
        ],
        "Frame matching failed",
    )
    .await?;
    command(
        &service.colmap,
        directory,
        &[
            "mapper",
            "--database_path",
            "scan.db",
            "--image_path",
            "images",
            "--output_path",
            "models",
            "--Mapper.num_threads",
            "2",
            "--Mapper.ba_use_gpu",
            "0",
        ],
        "Could not reconstruct the video",
    )
    .await?;

    let model = largest_model(directory)?;
    command(
        &service.colmap,
        directory,
        &[
            "model_converter",
            "--input_path",
            &model,
            "--output_path",
            "scan.ply",
            "--output_type",
            "PLY",
        ],
        "Could not export the point cloud",
    )
    .await?;

    let path = directory.join("scan.ply");
    let size = tokio::fs::metadata(&path)
        .await
        .map_err(|_| STORAGE_ERROR)?
        .len();
    if size > MAX_PLY_BYTES {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            "Point cloud exceeds the local export limit",
        ));
    }
    tokio::fs::read(path).await.map_err(|_| STORAGE_ERROR)
}

fn largest_model(directory: &Path) -> Result<String, Failure> {
    use std::io::Read;
    fs::read_dir(directory.join("models"))
        .map_err(|_| STORAGE_ERROR)?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let mut header = [0; 8];
            fs::File::open(entry.path().join("points3D.bin"))
                .ok()?
                .read_exact(&mut header)
                .ok()?;
            let count = u64::from_le_bytes(header);
            let model = entry.file_name().into_string().ok()?;
            (count > 0).then_some((count, model))
        })
        .max()
        .map(|(_, name)| format!("models/{name}"))
        .ok_or((
            StatusCode::UNPROCESSABLE_ENTITY,
            "No 3D points found; try a scan with more overlap and camera movement",
        ))
}

async fn command(
    binary: &OsStr,
    directory: &Path,
    args: &[&str],
    failure: &'static str,
) -> Result<(), Failure> {
    let mut child = Command::new(binary)
        .args(args)
        .current_dir(directory)
        .env("QT_QPA_PLATFORM", "offscreen")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                "FFmpeg or COLMAP is unavailable; check the reconstruction service setup",
            )
        })?;
    let result = timeout(Duration::from_secs(180), child.wait()).await;
    match result {
        Ok(Ok(status)) if status.success() => Ok(()),
        Ok(_) => Err((StatusCode::UNPROCESSABLE_ENTITY, failure)),
        Err(_) => {
            let _ = child.kill().await;
            Err((
                StatusCode::GATEWAY_TIMEOUT,
                "CPU processing exceeded the time limit",
            ))
        }
    }
}
