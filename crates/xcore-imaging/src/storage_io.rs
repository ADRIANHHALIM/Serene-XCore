use std::borrow::Cow;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Cursor, Read, Write};
use std::path::Path;

use crate::error::ImagingError;

pub const ZSTD_MAGIC: [u8; 4] = [0x28, 0xB5, 0x2F, 0xFD];
pub const ZSTD_CLINICAL_LEVEL: i32 = 3;
pub const MIN_COMPRESS_BYTES: usize = 16 * 1024;
const ANTI_EXPANSION_NUMERATOR: usize = 92;
const ANTI_EXPANSION_DENOMINATOR: usize = 100;

const ALREADY_COMPRESSED_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "png", "webp", "pdf", "zip", "gz", "zst", "vti",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LosslessWriteOutcome {
    pub raw_bytes: usize,
    pub stored_bytes: usize,
    pub compressed: bool,
}

pub fn is_zstd_bytes(bytes: &[u8]) -> bool {
    bytes.len() >= ZSTD_MAGIC.len() && bytes[..ZSTD_MAGIC.len()] == ZSTD_MAGIC
}

pub fn is_already_compressed_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| {
            let lower = ext.to_ascii_lowercase();
            ALREADY_COMPRESSED_EXTENSIONS.contains(&lower.as_str())
        })
}

/// Transparently reads a clinical source file from disk.
/// If the file starts with Zstd magic bytes, it is losslessly decompressed in memory
/// back to the exact original bytes; otherwise the raw bytes are returned unchanged.
pub fn read_bytes_transparent(path: &Path) -> Result<Vec<u8>, ImagingError> {
    let raw = fs::read(path)?;
    if is_zstd_bytes(&raw) {
        let decoded = zstd::stream::decode_all(Cursor::new(&raw)).map_err(|e| {
            ImagingError::InvalidInput(format!(
                "Failed to decompress Zstd clinical file {}: {e}",
                path.display()
            ))
        })?;
        Ok(decoded)
    } else {
        Ok(raw)
    }
}

/// Transparently reads at most `max_bytes` from the logical start of a file
/// without decompressing the entire payload when only a header/magic prefix is needed.
pub fn read_prefix_transparent(path: &Path, max_bytes: usize) -> Result<Vec<u8>, ImagingError> {
    if max_bytes == 0 {
        return Ok(Vec::new());
    }
    let mut file = File::open(path)?;
    let mut magic = [0u8; 4];
    let n = file.read(&mut magic)?;
    if n == 0 {
        return Ok(Vec::new());
    }

    if n == 4 && magic == ZSTD_MAGIC {
        let chained = Cursor::new(magic).chain(BufReader::new(file));
        let decoder = zstd::stream::read::Decoder::new(chained).map_err(|e| {
            ImagingError::InvalidInput(format!(
                "Failed to open Zstd stream {}: {e}",
                path.display()
            ))
        })?;
        let mut out = Vec::with_capacity(max_bytes.min(64 * 1024));
        decoder.take(max_bytes as u64).read_to_end(&mut out)?;
        Ok(out)
    } else {
        let mut out = Vec::with_capacity(max_bytes.min(64 * 1024));
        let take_head = n.min(max_bytes);
        out.extend_from_slice(&magic[..take_head]);
        if max_bytes > take_head {
            file.take((max_bytes - take_head) as u64)
                .read_to_end(&mut out)?;
        }
        Ok(out)
    }
}

/// Read a bounded header and measure the complete logical file. Zstd frames can
/// omit the content size, and even a declared size cannot detect a truncated tail.
pub(crate) fn read_prefix_and_size(
    path: &Path,
    max_bytes: usize,
) -> Result<(Vec<u8>, u64), ImagingError> {
    let mut file = BufReader::with_capacity(128 * 1024, File::open(path)?);
    let mut prefix = Vec::with_capacity(max_bytes);
    let size = if is_zstd_bytes(file.fill_buf()?) {
        let mut decoder = zstd::stream::read::Decoder::with_buffer(file)?;
        decoder
            .by_ref()
            .take(max_bytes as u64)
            .read_to_end(&mut prefix)?;
        prefix.len() as u64 + io::copy(&mut decoder, &mut io::sink())?
    } else {
        let size = file.get_ref().metadata()?.len();
        file.take(max_bytes as u64).read_to_end(&mut prefix)?;
        size
    };
    Ok((prefix, size))
}

/// Compresses eligible uncompressed medical bytes with Zstd level 3, enforcing
/// an anti-expansion guard (>= 8% savings required) and skipping already-compressed
/// formats or files below 16 KB.
pub fn compress_clinical_bytes_if_beneficial<'a>(
    path: &Path,
    raw: &'a [u8],
) -> Result<(Cow<'a, [u8]>, bool), ImagingError> {
    if raw.len() < MIN_COMPRESS_BYTES || is_already_compressed_extension(path) || is_zstd_bytes(raw)
    {
        return Ok((Cow::Borrowed(raw), false));
    }

    let compressed = zstd::bulk::compress(raw, ZSTD_CLINICAL_LEVEL).map_err(|e| {
        ImagingError::InvalidInput(format!(
            "Failed to compress clinical file {}: {e}",
            path.display()
        ))
    })?;

    if compressed.len().saturating_mul(ANTI_EXPANSION_DENOMINATOR)
        < raw.len().saturating_mul(ANTI_EXPANSION_NUMERATOR)
    {
        Ok((Cow::Owned(compressed), true))
    } else {
        Ok((Cow::Borrowed(raw), false))
    }
}

/// Writes clinical source bytes to `path`, applying transparent lossless Zstd
/// compression whenever beneficial, via atomic temp-file replacement.
pub fn write_lossless_clinical_file(
    path: &Path,
    raw: &[u8],
) -> Result<LosslessWriteOutcome, ImagingError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let (payload, compressed) = compress_clinical_bytes_if_beneficial(path, raw)?;
    let stored_bytes = payload.len();

    let tmp_name = format!(
        ".{}.zsttmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("clinical")
    );
    let tmp_path = path.with_file_name(tmp_name);
    {
        let mut f = File::create(&tmp_path)?;
        f.write_all(&payload)?;
        f.flush()?;
    }
    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }

    Ok(LosslessWriteOutcome {
        raw_bytes: raw.len(),
        stored_bytes,
        compressed,
    })
}

/// Losslessly compresses an existing uncompressed clinical file in place if beneficial.
/// Already-compressed files (Zstd, JPEG, PNG, <16 KB, or <8% savings) are left untouched.
pub fn compress_file_in_place_lossless(path: &Path) -> Result<LosslessWriteOutcome, ImagingError> {
    let meta = fs::metadata(path)?;
    let raw_len = meta.len() as usize;
    if raw_len < MIN_COMPRESS_BYTES || is_already_compressed_extension(path) {
        return Ok(LosslessWriteOutcome {
            raw_bytes: raw_len,
            stored_bytes: raw_len,
            compressed: false,
        });
    }

    // Avoid allocating the entire source on retries of an already encoded upload.
    let mut file = File::open(path)?;
    let mut magic = [0; 4];
    file.read_exact(&mut magic)?;
    if magic == ZSTD_MAGIC {
        return Ok(LosslessWriteOutcome {
            raw_bytes: raw_len,
            stored_bytes: raw_len,
            compressed: false,
        });
    }

    let mut raw = Vec::with_capacity(raw_len);
    raw.extend_from_slice(&magic);
    file.read_to_end(&mut raw)?;
    drop(file);

    let (payload, compressed) = compress_clinical_bytes_if_beneficial(path, &raw)?;
    if !compressed {
        return Ok(LosslessWriteOutcome {
            raw_bytes: raw.len(),
            stored_bytes: raw.len(),
            compressed: false,
        });
    }

    let stored_bytes = payload.len();
    let tmp_name = format!(
        ".{}.zsttmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("clinical")
    );
    let tmp_path = path.with_file_name(tmp_name);
    {
        let mut f = File::create(&tmp_path)?;
        f.write_all(&payload)?;
        f.flush()?;
    }
    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }

    Ok(LosslessWriteOutcome {
        raw_bytes: raw.len(),
        stored_bytes,
        compressed: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_prefix_counts_raw_and_concatenated_zstd_bytes_and_checks_tail() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::write(&path, b"headerpayload").unwrap();
        let expected = (b"header".to_vec(), 13);
        assert_eq!(read_prefix_and_size(&path, 6).unwrap(), expected);

        let mut frames = zstd::bulk::compress(b"header", 1).unwrap();
        frames.extend(zstd::stream::encode_all(&b"payload"[..], 1).unwrap());
        fs::write(&path, &frames).unwrap();
        assert_eq!(read_prefix_and_size(&path, 6).unwrap(), expected);
        assert_eq!(read_prefix_and_size(&path, 32).unwrap().0, b"headerpayload");

        frames.pop();
        fs::write(&path, frames).unwrap();
        assert!(read_prefix_and_size(&path, 6).is_err());
        fs::remove_file(path).unwrap();
    }
}
