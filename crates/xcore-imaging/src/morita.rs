use std::path::Path;

use byteorder::{LittleEndian, ReadBytesExt};
use md5::{Digest, Md5};
use walkdir::WalkDir;

use crate::error::ImagingError;
use crate::storage_io::read_bytes_transparent;
use crate::types::MoritaVolumeHeader;

pub const JM_VOLUME_MAGIC: &[u8] = b"JmVolumeVersion=";
pub const JM_VOLUME_ARRAY_MARKER: &[u8] = b"CArray3D";
pub const JM_VOLUME_BACKGROUND: i16 = -32768;
pub const DEFAULT_PIXEL_SPACING: f64 = 0.25;
pub const DEFAULT_SLICE_THICKNESS: f64 = 1.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MoritaProcMetadata {
    pub pixel_spacing: f64,
    pub slice_thickness: f64,
}

impl Default for MoritaProcMetadata {
    fn default() -> Self {
        Self {
            pixel_spacing: DEFAULT_PIXEL_SPACING,
            slice_thickness: DEFAULT_SLICE_THICKNESS,
        }
    }
}

fn find_subsequence(haystack: &[u8], needle: &[u8], start: usize) -> Option<usize> {
    if needle.is_empty() || start >= haystack.len() || haystack.len() - start < needle.len() {
        return None;
    }
    haystack[start..]
        .windows(needle.len())
        .position(|window| window == needle)
        .map(|pos| start + pos)
}

fn extract_xml_float_attr(xml: &str, tag_name: &str, fallback: f64) -> f64 {
    let needle = format!("<{tag_name}");
    let Some(tag_pos) = xml.find(&needle) else {
        return fallback;
    };
    let rest = &xml[tag_pos + needle.len()..];
    let Some(end_pos) = rest.find('>') else {
        return fallback;
    };
    let tag_body = &rest[..end_pos];
    let Some(val_pos) = tag_body.find("value=") else {
        return fallback;
    };
    let after_eq = &tag_body[val_pos + 6..].trim_start();
    let quote = match after_eq.chars().next() {
        Some('"') => '"',
        Some('\'') => '\'',
        _ => return fallback,
    };
    let quoted = &after_eq[1..];
    let Some(close) = quoted.find(quote) else {
        return fallback;
    };
    match quoted[..close].trim().parse::<f64>() {
        Ok(val) if val.is_finite() && val > 0.0 => val,
        _ => fallback,
    }
}

fn morita_volume_uid(file_path: &Path, study_path: &Path) -> String {
    let relative = file_path
        .strip_prefix(study_path)
        .unwrap_or(file_path)
        .to_string_lossy()
        .replace('\\', "/");
    let digest = Md5::digest(relative.as_bytes());
    format!("morita_volume_{}", hex::encode(digest))
}

pub fn read_jm_volume_header(
    file_path: &Path,
    study_path: Option<&Path>,
) -> Result<MoritaVolumeHeader, ImagingError> {
    let full_bytes = read_bytes_transparent(file_path)?;
    let file_size = full_bytes.len();
    let header_len = file_size.min(1024 * 1024);
    let header_bytes = &full_bytes[..header_len];

    let magic_window = &header_bytes[..header_bytes.len().min(128)];
    if find_subsequence(magic_window, JM_VOLUME_MAGIC, 0).is_none() {
        return Err(ImagingError::Morita("Not a J. Morita volume".to_string()));
    }

    let xml_start = find_subsequence(&header_bytes, b"<?xml", 0).ok_or_else(|| {
        ImagingError::Morita("J. Morita volume XML header is incomplete".to_string())
    })?;
    let xml_close =
        find_subsequence(&header_bytes, b"</JmVolume>", xml_start).ok_or_else(|| {
            ImagingError::Morita("J. Morita volume XML header is incomplete".to_string())
        })?;
    let xml_end = xml_close + b"</JmVolume>".len();
    let xml_str = String::from_utf8_lossy(&header_bytes[xml_start..xml_end]);

    let array_marker_offset = find_subsequence(&header_bytes, JM_VOLUME_ARRAY_MARKER, xml_end)
        .ok_or_else(|| {
            ImagingError::Morita("J. Morita volume pixel array marker is missing".to_string())
        })?;

    let bounds_offset = array_marker_offset + JM_VOLUME_ARRAY_MARKER.len();
    if header_bytes.len() < bounds_offset + 24 {
        return Err(ImagingError::Morita(
            "J. Morita volume bounds are incomplete".to_string(),
        ));
    }

    let mut cursor = std::io::Cursor::new(&header_bytes[bounds_offset..bounds_offset + 24]);
    let x_min = cursor.read_i32::<LittleEndian>()?;
    let x_max = cursor.read_i32::<LittleEndian>()?;
    let y_min = cursor.read_i32::<LittleEndian>()?;
    let y_max = cursor.read_i32::<LittleEndian>()?;
    let z_min = cursor.read_i32::<LittleEndian>()?;
    let z_max = cursor.read_i32::<LittleEndian>()?;

    if x_max < x_min || y_max < y_min || z_max < z_min {
        return Err(ImagingError::Morita(
            "J. Morita volume dimensions are invalid".to_string(),
        ));
    }

    let dims = [
        (x_max - x_min + 1) as usize,
        (y_max - y_min + 1) as usize,
        (z_max - z_min + 1) as usize,
    ];
    let data_offset = bounds_offset + 24;
    let expected_bytes = dims[0]
        .checked_mul(dims[1])
        .and_then(|v| v.checked_mul(dims[2]))
        .and_then(|v| v.checked_mul(2))
        .ok_or_else(|| ImagingError::Morita("J. Morita volume size overflow".to_string()))?;

    if file_size.saturating_sub(data_offset) != expected_bytes {
        return Err(ImagingError::Morita(
            "J. Morita volume pixel data size does not match its header".to_string(),
        ));
    }

    let spacing = [
        extract_xml_float_attr(&xml_str, "tfXGridSize", DEFAULT_PIXEL_SPACING),
        extract_xml_float_attr(&xml_str, "tfYGridSize", DEFAULT_PIXEL_SPACING),
        extract_xml_float_attr(&xml_str, "tfZGridSize", DEFAULT_PIXEL_SPACING),
    ];
    let origin = [
        x_min as f64 * spacing[0],
        y_min as f64 * spacing[1],
        z_min as f64 * spacing[2],
    ];

    let resolved_study = study_path.unwrap_or_else(|| file_path.parent().unwrap_or(Path::new(".")));
    let filename = file_path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "volume.vol".to_string());

    Ok(MoritaVolumeHeader {
        file_path: file_path.to_path_buf(),
        series_uid: morita_volume_uid(file_path, resolved_study),
        dimensions: dims,
        spacing,
        origin,
        data_offset,
        num_slices: dims[2],
        description: format!("J. Morita CBCT ({filename})"),
    })
}

pub fn discover_jm_volumes(study_path: &Path) -> Vec<MoritaVolumeHeader> {
    let mut volumes = Vec::new();
    for entry in WalkDir::new(study_path).into_iter().filter_map(Result::ok) {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let is_vol = path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("vol"));
        if !is_vol {
            continue;
        }
        if let Ok(header) = read_jm_volume_header(path, Some(study_path)) {
            volumes.push(header);
        }
    }
    volumes.sort_by(|a, b| a.file_path.cmp(&b.file_path));
    volumes
}

pub fn parse_morita_photo_proc(study_path: &Path) -> MoritaProcMetadata {
    let proc_path = study_path.join("photo_proc.txt");
    let mut meta = MoritaProcMetadata::default();
    let Ok(raw_bytes) = read_bytes_transparent(&proc_path) else {
        return meta;
    };
    let raw = String::from_utf8_lossy(&raw_bytes);

    for line in raw.lines() {
        let Some((key, val)) = line.trim().split_once('=') else {
            continue;
        };
        match key.trim() {
            "PixelSize" => {
                if let Ok(parsed) = val.trim().parse::<f64>() {
                    if parsed.is_finite() && parsed > 0.0 {
                        meta.pixel_spacing = parsed;
                    }
                }
            }
            "SlicePitch" => {
                if let Ok(parsed) = val.trim().parse::<f64>() {
                    if parsed.is_finite() && parsed > 0.0 {
                        meta.slice_thickness = parsed;
                    }
                }
            }
            _ => {}
        }
    }
    meta
}

fn percentile_sorted(sorted: &[f32], p: f64) -> f32 {
    if sorted.is_empty() {
        return 0.0;
    }
    if sorted.len() == 1 {
        return sorted[0];
    }
    let idx = (p / 100.0) * (sorted.len() - 1) as f64;
    let lo = idx.floor() as usize;
    let hi = idx.ceil() as usize;
    let frac = (idx - lo as f64) as f32;
    sorted[lo] + frac * (sorted[hi] - sorted[lo])
}

/// Loads a J. Morita `.vol` CArray3D (X, Y, Z order) into a normalized `[0.0, 1.0]`
/// float32 volume with optional isotropic stride downsampling, matching `morita_volume.py`.
pub fn load_jm_volume_normalized(
    header: &MoritaVolumeHeader,
    requested_spacing: Option<[f64; 3]>,
) -> Result<(Vec<f32>, [usize; 3], [f64; 3], [f64; 3]), ImagingError> {
    let loaded = load_jm_volume_calibrated(header, requested_spacing)?;
    Ok((
        loaded.normalized,
        loaded.dims,
        loaded.spacing,
        loaded.origin,
    ))
}

pub struct CalibratedMoritaVolume {
    pub normalized: Vec<f32>,
    /// The same voxels in the scanner's own values, nothing cut off. Outside the field of
    /// view they hold the lowest value found inside it.
    pub native: Vec<f32>,
    pub dims: [usize; 3],
    pub spacing: [f64; 3],
    pub origin: [f64; 3],
    /// Native intensity mapped to stored `0.0` / `1.0`.
    pub native_low: f64,
    pub native_high: f64,
    /// Strided sample of native (non-background) voxel intensities, sorted ascending.
    pub native_samples: Vec<f32>,
}

pub fn load_jm_volume_calibrated(
    header: &MoritaVolumeHeader,
    requested_spacing: Option<[f64; 3]>,
) -> Result<CalibratedMoritaVolume, ImagingError> {
    let min_src = header.spacing.iter().copied().fold(f64::INFINITY, f64::min);
    let target = requested_spacing
        .map(|req| req.iter().copied().fold(f64::INFINITY, f64::min))
        .unwrap_or(min_src);
    let stride = ((target / min_src).floor() as usize).max(1);

    let [nx, ny, nz] = header.dimensions;
    let full_bytes = read_bytes_transparent(&header.file_path)?;
    let total_voxels = nx * ny * nz;
    let data_end = header
        .data_offset
        .checked_add(total_voxels * 2)
        .ok_or_else(|| ImagingError::Morita("J. Morita volume size overflow".to_string()))?;
    if full_bytes.len() < data_end {
        return Err(ImagingError::Morita(
            "J. Morita volume pixel payload is truncated".to_string(),
        ));
    }
    let raw_bytes = &full_bytes[header.data_offset..data_end];

    let read_i16 = |x: usize, y: usize, z: usize| -> i16 {
        let idx = (x * ny + y) * nz + z;
        let off = idx * 2;
        i16::from_le_bytes([raw_bytes[off], raw_bytes[off + 1]])
    };

    let sample_stride = stride.max(4);
    let mut valid_samples = Vec::new();
    for x in (0..nx).step_by(sample_stride) {
        for y in (0..ny).step_by(sample_stride) {
            for z in (0..nz).step_by(sample_stride) {
                let v = read_i16(x, y, z);
                if v != JM_VOLUME_BACKGROUND {
                    valid_samples.push(v as f32);
                }
            }
        }
    }

    if valid_samples.len() < 2 {
        valid_samples.clear();
        for x in 0..nx {
            for y in 0..ny {
                for z in 0..nz {
                    let v = read_i16(x, y, z);
                    if v != JM_VOLUME_BACKGROUND {
                        valid_samples.push(v as f32);
                    }
                }
            }
        }
    }

    if valid_samples.is_empty() {
        return Err(ImagingError::Morita(
            "J. Morita volume contains no visible voxels".to_string(),
        ));
    }

    valid_samples.sort_by(|a, b| a.total_cmp(b));
    let mut low = percentile_sorted(&valid_samples, 1.0);
    let mut high = percentile_sorted(&valid_samples, 99.5);
    if high <= low {
        low = valid_samples[0];
        high = *valid_samples.last().unwrap_or(&low);
    }
    if high <= low {
        return Err(ImagingError::Morita(
            "J. Morita volume intensity range is invalid".to_string(),
        ));
    }

    let out_x = nx.div_ceil(stride);
    let out_y = ny.div_ceil(stride);
    let out_z = nz.div_ceil(stride);
    let mut normalized = Vec::with_capacity(out_x * out_y * out_z);
    let mut native = Vec::with_capacity(out_x * out_y * out_z);
    let mut lowest = f32::INFINITY;
    let denom = high - low;

    for x in (0..nx).step_by(stride) {
        for y in (0..ny).step_by(stride) {
            for z in (0..nz).step_by(stride) {
                let v = read_i16(x, y, z);
                if v == JM_VOLUME_BACKGROUND {
                    normalized.push(0.0);
                    native.push(f32::NAN);
                } else {
                    lowest = lowest.min(f32::from(v));
                    native.push(f32::from(v));
                    let norm = ((v as f32 - low) / denom).clamp(0.0, 1.0);
                    normalized.push(norm);
                }
            }
        }
    }

    native
        .iter_mut()
        .filter(|v| v.is_nan())
        .for_each(|v| *v = lowest);

    let eff_spacing = [
        header.spacing[0] * stride as f64,
        header.spacing[1] * stride as f64,
        header.spacing[2] * stride as f64,
    ];

    Ok(CalibratedMoritaVolume {
        normalized,
        native,
        dims: [out_x, out_y, out_z],
        spacing: eff_spacing,
        origin: header.origin,
        native_low: low as f64,
        native_high: high as f64,
        native_samples: valid_samples,
    })
}
