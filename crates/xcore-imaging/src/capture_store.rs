use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use image::codecs::webp::WebPEncoder;
use image::{ExtendedColorType, GenericImageView};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::ImagingError;

pub const CAPTURE_MIN_EDGE_PX: u32 = 64;
pub const CAPTURE_MAX_EDGE_PX: u32 = 4096;

#[derive(Debug, Clone)]
pub struct TranscodedWebp {
    pub bytes: Vec<u8>,
    pub sha256: String,
    pub width: u32,
    pub height: u32,
    pub byte_size: u64,
}

#[derive(Debug, Clone)]
pub struct StoredCaptureBlob {
    pub storage_key: String,
    pub sha256: String,
    pub byte_size: u64,
    pub width: u32,
    pub height: u32,
    pub deduplicated: bool,
}

/// Decodes a PNG/WebP/JPEG input image, validates medical dimensions (64..=4096 px),
/// and re-encodes it as 100% lossless pure-Rust WebP (VP8L).
pub fn transcode_to_lossless_webp(input_bytes: &[u8]) -> Result<TranscodedWebp, ImagingError> {
    if input_bytes.is_empty() {
        return Err(ImagingError::InvalidInput(
            "Capture image payload is empty".to_string(),
        ));
    }

    let img = image::load_from_memory(input_bytes)
        .map_err(|err| ImagingError::InvalidInput(format!("Invalid capture image bytes: {err}")))?;

    let (width, height) = img.dimensions();
    if !(CAPTURE_MIN_EDGE_PX..=CAPTURE_MAX_EDGE_PX).contains(&width)
        || !(CAPTURE_MIN_EDGE_PX..=CAPTURE_MAX_EDGE_PX).contains(&height)
    {
        return Err(ImagingError::InvalidInput(format!(
            "Capture dimensions {width}x{height} are outside allowed bounds ({CAPTURE_MIN_EDGE_PX}..={CAPTURE_MAX_EDGE_PX})"
        )));
    }

    let rgba = img.to_rgba8();
    let is_fully_opaque = rgba.pixels().all(|px| px.0[3] == 255);

    let mut webp_bytes = Vec::with_capacity(input_bytes.len().min(512 * 1024));
    let encoder = WebPEncoder::new_lossless(&mut webp_bytes);
    if is_fully_opaque {
        let rgb = img.to_rgb8();
        encoder
            .encode(rgb.as_raw(), width, height, ExtendedColorType::Rgb8)
            .map_err(|err| {
                ImagingError::InvalidInput(format!("Lossless WebP encoding failed: {err}"))
            })?;
    } else {
        encoder
            .encode(rgba.as_raw(), width, height, ExtendedColorType::Rgba8)
            .map_err(|err| {
                ImagingError::InvalidInput(format!("Lossless WebP encoding failed: {err}"))
            })?;
    }

    let sha256 = hex::encode(Sha256::digest(&webp_bytes));
    let byte_size = webp_bytes.len() as u64;

    Ok(TranscodedWebp {
        bytes: webp_bytes,
        sha256,
        width,
        height,
        byte_size,
    })
}

/// Storage abstraction for derived clinical captures so Phase 7 can swap in S3/R2
/// without modifying PostgreSQL schema or HTTP handlers.
pub trait CaptureBlobStore: Send + Sync {
    fn put_lossless_webp(
        &self,
        scope_id: i64,
        webp: &TranscodedWebp,
    ) -> Result<StoredCaptureBlob, ImagingError>;
    fn get_bytes(&self, storage_key: &str) -> Result<Vec<u8>, ImagingError>;
    fn delete_key(&self, storage_key: &str) -> Result<bool, ImagingError>;
    fn exists(&self, storage_key: &str) -> bool;
}

#[derive(Debug, Clone)]
pub struct LocalCaptureBlobStore {
    root: PathBuf,
}

impl LocalCaptureBlobStore {
    pub fn new(storage_root: impl AsRef<Path>) -> Self {
        Self {
            root: storage_root.as_ref().to_path_buf(),
        }
    }

    pub fn build_storage_key(scope_id: i64, sha256: &str) -> String {
        let prefix = &sha256[..2.min(sha256.len())];
        format!("captures/{scope_id}/{prefix}/{sha256}.webp")
    }

    fn resolve_safe_path(&self, storage_key: &str) -> Result<PathBuf, ImagingError> {
        let rel = Path::new(storage_key);
        if rel.is_absolute()
            || rel.components().any(|c| {
                matches!(
                    c,
                    Component::ParentDir | Component::RootDir | Component::Prefix(_)
                )
            })
        {
            return Err(ImagingError::InvalidInput(
                "Invalid capture storage key".to_string(),
            ));
        }
        Ok(self.root.join(rel))
    }
}

impl CaptureBlobStore for LocalCaptureBlobStore {
    fn put_lossless_webp(
        &self,
        scope_id: i64,
        webp: &TranscodedWebp,
    ) -> Result<StoredCaptureBlob, ImagingError> {
        let storage_key = Self::build_storage_key(scope_id, &webp.sha256);
        let target_path = self.resolve_safe_path(&storage_key)?;

        if target_path.is_file() {
            return Ok(StoredCaptureBlob {
                storage_key,
                sha256: webp.sha256.clone(),
                byte_size: webp.byte_size,
                width: webp.width,
                height: webp.height,
                deduplicated: true,
            });
        }

        if let Some(parent) = target_path.parent() {
            fs::create_dir_all(parent)?;
        }

        let tmp_name = format!(".{}.{}.tmp", webp.sha256, Uuid::new_v4());
        let tmp_path = target_path.parent().unwrap_or(&self.root).join(tmp_name);

        let write_result = (|| -> std::io::Result<()> {
            let mut file = fs::File::create(&tmp_path)?;
            file.write_all(&webp.bytes)?;
            file.sync_all()?;
            Ok(())
        })();

        if let Err(err) = write_result {
            let _ = fs::remove_file(&tmp_path);
            return Err(ImagingError::Io(err));
        }

        // Handle concurrent identical write gracefully
        if target_path.is_file() {
            let _ = fs::remove_file(&tmp_path);
            return Ok(StoredCaptureBlob {
                storage_key,
                sha256: webp.sha256.clone(),
                byte_size: webp.byte_size,
                width: webp.width,
                height: webp.height,
                deduplicated: true,
            });
        }

        if let Err(err) = fs::rename(&tmp_path, &target_path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(ImagingError::Io(err));
        }

        Ok(StoredCaptureBlob {
            storage_key,
            sha256: webp.sha256.clone(),
            byte_size: webp.byte_size,
            width: webp.width,
            height: webp.height,
            deduplicated: false,
        })
    }

    fn get_bytes(&self, storage_key: &str) -> Result<Vec<u8>, ImagingError> {
        let path = self.resolve_safe_path(storage_key)?;
        Ok(fs::read(path)?)
    }

    fn delete_key(&self, storage_key: &str) -> Result<bool, ImagingError> {
        let path = self.resolve_safe_path(storage_key)?;
        if !path.exists() {
            return Ok(false);
        }
        fs::remove_file(path)?;
        Ok(true)
    }

    fn exists(&self, storage_key: &str) -> bool {
        self.resolve_safe_path(storage_key)
            .map(|p| p.is_file())
            .unwrap_or(false)
    }
}
