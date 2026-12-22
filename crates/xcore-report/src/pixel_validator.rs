use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use image::imageops::FilterType;
use image::ImageFormat;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::error::ReportError;
use crate::fingerprint::sha256_hex;

pub const MAX_RENDER_BYTES: usize = 18 * 1024 * 1024;
pub const MIN_RENDER_EDGE: u32 = 256;
pub const MAX_RENDER_PIXELS: u64 = 40_000_000;
const SAMPLE_EDGE: u32 = 128;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PixelValidationMetrics {
    pub width: u32,
    pub height: u32,
    pub byte_size: usize,
    pub mime_type: String,
    pub mean: f64,
    pub variance: f64,
    pub entropy: f64,
    pub black_fraction: f64,
    pub white_fraction: f64,
    pub content_bbox_fraction: f64,
}

#[derive(Debug, Clone)]
pub struct ValidatedRender {
    pub bytes: Vec<u8>,
    pub checksum: String,
    pub width: u32,
    pub height: u32,
    pub mime_type: String,
    pub extension: &'static str,
    pub validation: PixelValidationMetrics,
}

fn parse_data_url(
    data_url: &str,
) -> Result<(ImageFormat, &'static str, &'static str, Vec<u8>), ReportError> {
    let trimmed = data_url.trim();
    let rest = trimmed.strip_prefix("data:image/").ok_or_else(|| {
        ReportError::bad_request(
            "invalid_render_format",
            "Render data_url must be a base64-encoded PNG or JPEG data URL",
        )
    })?;

    let (subtype, payload) = rest.split_once(";base64,").ok_or_else(|| {
        ReportError::bad_request(
            "invalid_render_format",
            "Render data_url must use base64 encoding",
        )
    })?;

    let (expected_format, mime_type, ext) = match subtype.to_ascii_lowercase().as_str() {
        "png" => (ImageFormat::Png, "image/png", "png"),
        "jpeg" | "jpg" => (ImageFormat::Jpeg, "image/jpeg", "jpg"),
        "webp" => (ImageFormat::WebP, "image/webp", "webp"),
        _ => {
            return Err(ReportError::bad_request(
                "invalid_render_format",
                "Only PNG, JPEG, and WebP canonical renders are supported",
            ))
        }
    };

    let cleaned: String = payload.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.is_empty() {
        return Err(ReportError::bad_request(
            "invalid_render_format",
            "Render base64 payload is empty",
        ));
    }

    let approx_decoded = (cleaned.len() / 4) * 3;
    if approx_decoded > MAX_RENDER_BYTES + 1024 {
        return Err(ReportError::bad_request(
            "render_too_large",
            "Render image exceeds maximum 18 MB limit",
        ));
    }

    let bytes = STANDARD.decode(&cleaned).map_err(|_| {
        ReportError::bad_request("invalid_render_format", "Invalid base64 render payload")
    })?;

    if bytes.is_empty() {
        return Err(ReportError::bad_request(
            "invalid_render_format",
            "Decoded render image is empty",
        ));
    }

    if bytes.len() > MAX_RENDER_BYTES {
        return Err(ReportError::bad_request(
            "render_too_large",
            "Render image exceeds maximum 18 MB limit",
        ));
    }

    Ok((expected_format, mime_type, ext, bytes))
}

struct RowStats {
    sum: u64,
    sum_sq: u64,
    black: u64,
    white: u64,
    hist: [u64; 256],
    min_x: u32,
    max_x: u32,
    min_y: u32,
    max_y: u32,
    has_content: bool,
}

impl Default for RowStats {
    fn default() -> Self {
        Self {
            sum: 0,
            sum_sq: 0,
            black: 0,
            white: 0,
            hist: [0u64; 256],
            min_x: 0,
            max_x: 0,
            min_y: 0,
            max_y: 0,
            has_content: false,
        }
    }
}

fn merge_stats(mut a: RowStats, b: RowStats) -> RowStats {
    a.sum += b.sum;
    a.sum_sq += b.sum_sq;
    a.black += b.black;
    a.white += b.white;
    for i in 0..256 {
        a.hist[i] += b.hist[i];
    }
    if b.has_content {
        if !a.has_content {
            a.min_x = b.min_x;
            a.max_x = b.max_x;
            a.min_y = b.min_y;
            a.max_y = b.max_y;
            a.has_content = true;
        } else {
            a.min_x = a.min_x.min(b.min_x);
            a.max_x = a.max_x.max(b.max_x);
            a.min_y = a.min_y.min(b.min_y);
            a.max_y = a.max_y.max(b.max_y);
        }
    }
    a
}

pub fn decode_and_validate_data_url(data_url: &str) -> Result<ValidatedRender, ReportError> {
    let (expected_format, mime_type, extension, bytes) = parse_data_url(data_url)?;

    let detected_format = image::guess_format(&bytes).map_err(|_| {
        ReportError::bad_request(
            "render_mime_mismatch",
            "Render binary header is not a valid image format",
        )
    })?;

    if detected_format != expected_format {
        return Err(ReportError::bad_request(
            "render_mime_mismatch",
            format!(
                "Declared MIME {mime_type} does not match detected image format {:?}",
                detected_format
            ),
        ));
    }

    let img = image::load_from_memory_with_format(&bytes, detected_format).map_err(|err| {
        ReportError::bad_request(
            "invalid_render_format",
            format!("Failed to decode render image: {err}"),
        )
    })?;

    let width = img.width();
    let height = img.height();

    if width < MIN_RENDER_EDGE || height < MIN_RENDER_EDGE {
        return Err(ReportError::bad_request_with_details(
            "render_resolution_too_low",
            format!("Render dimensions {width}x{height} are below minimum {MIN_RENDER_EDGE}x{MIN_RENDER_EDGE}"),
            json!({ "width": width, "height": height, "min_edge": MIN_RENDER_EDGE }),
        ));
    }

    let total_pixels = (width as u64) * (height as u64);
    if total_pixels > MAX_RENDER_PIXELS {
        return Err(ReportError::bad_request_with_details(
            "render_resolution_too_high",
            format!("Render pixel count {total_pixels} exceeds maximum {MAX_RENDER_PIXELS}"),
            json!({ "width": width, "height": height, "max_pixels": MAX_RENDER_PIXELS }),
        ));
    }

    let min_bytes = 512usize.max((total_pixels / 1000) as usize);
    if bytes.len() < min_bytes {
        return Err(ReportError::bad_request_with_details(
            "render_file_too_small",
            "Render image file size is suspiciously small for its dimensions",
            json!({ "byte_size": bytes.len(), "min_bytes": min_bytes, "width": width, "height": height }),
        ));
    }

    let sample = img
        .resize_exact(SAMPLE_EDGE, SAMPLE_EDGE, FilterType::Triangle)
        .to_luma8();
    let sample_w = sample.width();
    let sample_h = sample.height();
    let raw = sample.as_raw();
    let sample_total = (sample_w as f64) * (sample_h as f64);

    let stats = (0..sample_h)
        .into_par_iter()
        .fold(RowStats::default, |mut acc, y| {
            let row_start = (y as usize) * (sample_w as usize);
            let row = &raw[row_start..row_start + (sample_w as usize)];
            for (x_idx, &v) in row.iter().enumerate() {
                let x = x_idx as u32;
                let v64 = v as u64;
                acc.sum += v64;
                acc.sum_sq += v64 * v64;
                acc.hist[v as usize] += 1;
                if v <= 4 {
                    acc.black += 1;
                }
                if v >= 251 {
                    acc.white += 1;
                }
                if v > 10 && v < 250 {
                    if !acc.has_content {
                        acc.min_x = x;
                        acc.max_x = x;
                        acc.min_y = y;
                        acc.max_y = y;
                        acc.has_content = true;
                    } else {
                        acc.min_x = acc.min_x.min(x);
                        acc.max_x = acc.max_x.max(x);
                        acc.min_y = acc.min_y.min(y);
                        acc.max_y = acc.max_y.max(y);
                    }
                }
            }
            acc
        })
        .reduce(RowStats::default, merge_stats);

    let mean = (stats.sum as f64) / sample_total;
    let variance = ((stats.sum_sq as f64) / sample_total - mean * mean).max(0.0);
    let mut entropy = 0.0f64;
    for &count in &stats.hist {
        if count > 0 {
            let p = (count as f64) / sample_total;
            entropy -= p * p.log2();
        }
    }
    let black_fraction = (stats.black as f64) / sample_total;
    let white_fraction = (stats.white as f64) / sample_total;
    let content_bbox_fraction = if stats.has_content {
        let bw = (stats.max_x - stats.min_x + 1) as f64;
        let bh = (stats.max_y - stats.min_y + 1) as f64;
        (bw * bh) / sample_total
    } else {
        0.0
    };

    let metrics = PixelValidationMetrics {
        width,
        height,
        byte_size: bytes.len(),
        mime_type: mime_type.to_string(),
        mean: (mean * 100.0).round() / 100.0,
        variance: (variance * 100.0).round() / 100.0,
        entropy: (entropy * 1000.0).round() / 1000.0,
        black_fraction: (black_fraction * 10000.0).round() / 10000.0,
        white_fraction: (white_fraction * 10000.0).round() / 10000.0,
        content_bbox_fraction: (content_bbox_fraction * 10000.0).round() / 10000.0,
    };

    if variance < 6.0 || entropy < 0.55 {
        return Err(ReportError::bad_request_with_details(
            "render_nearly_uniform",
            "Render image appears blank or nearly uniform and cannot be used for clinical reports",
            serde_json::to_value(&metrics).unwrap_or_else(|_| json!({})),
        ));
    }

    if black_fraction > 0.88 && content_bbox_fraction < 0.28 && entropy < 2.2 {
        return Err(ReportError::bad_request_with_details(
            "render_empty_area_dominant",
            "Render image is dominated by empty black area with insufficient diagnostic content",
            serde_json::to_value(&metrics).unwrap_or_else(|_| json!({})),
        ));
    }

    let checksum = sha256_hex(&bytes);

    Ok(ValidatedRender {
        bytes,
        checksum,
        width,
        height,
        mime_type: mime_type.to_string(),
        extension,
        validation: metrics,
    })
}
