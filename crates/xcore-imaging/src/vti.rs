use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use byteorder::{LittleEndian, ReadBytesExt, WriteBytesExt};
use dicom_dictionary_std::tags;
use dicom_pixeldata::PixelDecoder;
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::dicom::open_dicom_robust;
use crate::error::ImagingError;
use crate::morita::load_jm_volume_calibrated;
use crate::scalar_stats::{compute_scalar_stats, compute_scalar_stats_chunks, ScalarStatsContext, VolumeScalarStats};
use crate::types::SeriesInfo;

pub const HU_MIN: f32 = -1000.0;
pub const HU_MAX: f32 = 3000.0;
pub const VTI_ZLIB_BLOCK_SIZE: usize = 32_768;
pub const VTI_ZLIB_LEVEL: u32 = 5;
pub const RAW_DTYPE_U16: &str = "u16";
pub const RAW_DTYPE_F32: &str = "f32";

/// Removes a temporary file automatically if dropped before being renamed into place.
struct TempFileGuard {
    path: PathBuf,
    armed: bool,
}

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QualityPreset {
    Fast,
    Standard,
    High,
    Native,
}

impl QualityPreset {
    pub fn requested_spacing(self) -> Option<[f64; 3]> {
        match self {
            Self::Fast => Some([0.85, 0.85, 0.85]),
            Self::Standard => Some([0.39, 0.39, 0.39]),
            Self::High => Some([0.30, 0.30, 0.30]),
            Self::Native => None,
        }
    }

    pub fn max_vti_dimension(self) -> Option<usize> {
        match self {
            Self::Fast => Some(160),
            Self::Standard => Some(256),
            Self::High => Some(352),
            Self::Native => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Fast => "fast",
            Self::Standard => "standard",
            Self::High => "high",
            Self::Native => "native",
        }
    }

    pub fn from_str_opt(raw: Option<&str>) -> Self {
        match raw.map(str::trim).unwrap_or("").to_ascii_lowercase().as_str() {
            "fast" | "eco" => Self::Fast,
            "high" => Self::High,
            "native" | "ultra" => Self::Native,
            _ => Self::Standard,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VolumeCacheMeta {
    pub dimensions: [usize; 3],
    pub spacing: [f64; 3],
    pub origin: [f64; 3],
    pub hu_min: f32,
    pub hu_max: f32,
    pub raw_file: String,
    pub vti_file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_dtype: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vti_quality: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scalar_stats: Option<VolumeScalarStats>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConvertedVolume {
    pub series_uid: String,
    pub vti_path: PathBuf,
    pub raw_path: PathBuf,
    pub meta_path: PathBuf,
    pub dimensions: [usize; 3],
    pub spacing: [f64; 3],
    pub origin: [f64; 3],
}

pub fn safe_series_uid(series_uid: &str) -> String {
    series_uid
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .take(50)
        .collect()
}

#[inline]
pub fn hu_to_normalized(hu: f32) -> f32 {
    ((hu - HU_MIN) / (HU_MAX - HU_MIN)).clamp(0.0, 1.0)
}

#[inline]
pub fn normalized_to_hu(norm: f32) -> f32 {
    norm * (HU_MAX - HU_MIN) + HU_MIN
}

pub struct DecodedDicomFrame {
    pub cols: u32,
    pub rows: u32,
    pub samples_per_pixel: u16,
    pub values: Vec<f32>,
}

pub fn decode_dicom_frame(
    obj: &dicom_object::DefaultDicomObject,
    frame_index: u32,
) -> Result<DecodedDicomFrame, ImagingError> {
    if let Ok(decoded) = obj.decode_pixel_data_frame(frame_index) {
        let cols = decoded.columns();
        let rows = decoded.rows();
        let samples_per_pixel = decoded.samples_per_pixel();
        if cols == 0 || rows == 0 {
            return Err(ImagingError::InvalidInput(
                "DICOM frame has zero dimensions".to_string(),
            ));
        }
        let values = decoded
            .to_vec::<f32>()
            .map_err(|e| ImagingError::Dicom(format!("Failed to convert pixels to f32: {e}")))?;
        return Ok(DecodedDicomFrame {
            cols,
            rows,
            samples_per_pixel,
            values,
        });
    }

    // Fallback for sparse uncompressed DICOM files missing optional attributes
    // (e.g. PhotometricInterpretation, HighBit, SamplesPerPixel)
    let rows = obj
        .element(tags::ROWS)
        .map_err(|_| ImagingError::Dicom("Missing Rows tag".to_string()))?
        .to_int::<u32>()
        .map_err(|e| ImagingError::Dicom(format!("Invalid Rows: {e}")))?;
    let cols = obj
        .element(tags::COLUMNS)
        .map_err(|_| ImagingError::Dicom("Missing Columns tag".to_string()))?
        .to_int::<u32>()
        .map_err(|e| ImagingError::Dicom(format!("Invalid Columns: {e}")))?;
    if cols == 0 || rows == 0 {
        return Err(ImagingError::InvalidInput(
            "DICOM frame has zero dimensions".to_string(),
        ));
    }

    let bits_allocated = obj
        .element(tags::BITS_ALLOCATED)
        .ok()
        .and_then(|e| e.to_int::<u16>().ok())
        .unwrap_or(16);
    let pixel_repr = obj
        .element(tags::PIXEL_REPRESENTATION)
        .ok()
        .and_then(|e| e.to_int::<u16>().ok())
        .unwrap_or(0);
    let samples_per_pixel = obj
        .element(tags::SAMPLES_PER_PIXEL)
        .ok()
        .and_then(|e| e.to_int::<u16>().ok())
        .filter(|&s| s > 0)
        .unwrap_or(1);

    let pixel_el = obj
        .element(tags::PIXEL_DATA)
        .map_err(|_| ImagingError::Dicom("Missing PixelData tag".to_string()))?;
    let raw_bytes = pixel_el
        .to_bytes()
        .map_err(|e| ImagingError::Dicom(format!("PixelData cannot be decoded as raw bytes: {e}")))?;

    let samples_per_frame = (rows as usize) * (cols as usize) * (samples_per_pixel as usize);
    let bytes_per_sample = match bits_allocated {
        8 => 1usize,
        16 => 2usize,
        other => {
            return Err(ImagingError::Dicom(format!(
                "Unsupported BitsAllocated={other}"
            )));
        }
    };
    let frame_byte_len = samples_per_frame * bytes_per_sample;
    let frame_offset = (frame_index as usize) * frame_byte_len;
    if raw_bytes.len() < frame_offset + frame_byte_len {
        return Err(ImagingError::Dicom(
            "PixelData shorter than Rows * Columns * SamplesPerPixel".to_string(),
        ));
    }
    let slice_bytes = &raw_bytes[frame_offset..frame_offset + frame_byte_len];

    let mut values = Vec::with_capacity(samples_per_frame);
    match (bits_allocated, pixel_repr) {
        (8, 0) => {
            for &b in slice_bytes {
                values.push(b as f32);
            }
        }
        (8, _) => {
            for &b in slice_bytes {
                values.push((b as i8) as f32);
            }
        }
        (16, 0) => {
            for chunk in slice_bytes.chunks_exact(2) {
                values.push(u16::from_le_bytes([chunk[0], chunk[1]]) as f32);
            }
        }
        (16, _) => {
            for chunk in slice_bytes.chunks_exact(2) {
                values.push(i16::from_le_bytes([chunk[0], chunk[1]]) as f32);
            }
        }
        _ => unreachable!(),
    }

    Ok(DecodedDicomFrame {
        cols,
        rows,
        samples_per_pixel,
        values,
    })
}

pub fn read_dicom_slice_hu(path: &Path) -> Result<(Vec<f32>, usize, usize), ImagingError> {
    let obj = open_dicom_robust(path)?;

    let rescale_slope = obj
        .element(tags::RESCALE_SLOPE)
        .ok()
        .and_then(|e| e.to_float64().ok())
        .filter(|v| v.is_finite() && *v != 0.0)
        .unwrap_or(1.0) as f32;
    let rescale_intercept = obj
        .element(tags::RESCALE_INTERCEPT)
        .ok()
        .and_then(|e| e.to_float64().ok())
        .filter(|v| v.is_finite())
        .unwrap_or(0.0) as f32;

    let decoded = decode_dicom_frame(&obj, 0)?;

    let cols = decoded.cols as usize;
    let rows = decoded.rows as usize;
    let samples_per_pixel = decoded.samples_per_pixel as usize;
    let expected_pixels = rows * cols;

    let mut hu_pixels = Vec::with_capacity(expected_pixels);
    if samples_per_pixel == 1 {
        for &val in decoded.values.iter().take(expected_pixels) {
            hu_pixels.push(val * rescale_slope + rescale_intercept);
        }
    } else {
        for chunk in decoded
            .values
            .chunks_exact(samples_per_pixel)
            .take(expected_pixels)
        {
            let luma = if samples_per_pixel >= 3 {
                0.299 * chunk[0] + 0.587 * chunk[1] + 0.114 * chunk[2]
            } else {
                chunk[0]
            };
            hu_pixels.push(luma * rescale_slope + rescale_intercept);
        }
    }

    if hu_pixels.len() < expected_pixels {
        return Err(ImagingError::Dicom(
            "Decoded PixelData shorter than Rows * Columns".to_string(),
        ));
    }

    Ok((hu_pixels, cols, rows))
}

/// Writes a VTK XML ImageData (`.vti`) file using `vtkZLibDataCompressor` and
/// `header_type="UInt32"` raw appended data, directly compatible with VTK.js
/// `vtkXMLImageDataReader`.
///
/// `voxels_x_fastest` MUST be ordered with X varying fastest: `idx = x + nx * (y + ny * z)`.
pub fn write_vti_zlib(
    path: &Path,
    voxels_x_fastest: &[f32],
    dims: [usize; 3],
    spacing: [f64; 3],
    origin: [f64; 3],
) -> Result<(), ImagingError> {
    let [nx, ny, nz] = dims;
    if nx == 0 || ny == 0 || nz == 0 {
        return Err(ImagingError::InvalidInput(
            "Volume dimensions must be positive".to_string(),
        ));
    }
    if voxels_x_fastest.len() != nx * ny * nz {
        return Err(ImagingError::InvalidInput(format!(
            "Expected {} voxels, got {}",
            nx * ny * nz,
            voxels_x_fastest.len()
        )));
    }

    let mut raw_le = Vec::with_capacity(voxels_x_fastest.len() * 4);
    for &val in voxels_x_fastest {
        raw_le.extend_from_slice(&val.to_le_bytes());
    }

    let chunks: Vec<&[u8]> = raw_le.chunks(VTI_ZLIB_BLOCK_SIZE).collect();
    let num_blocks = chunks.len() as u32;
    let block_size = VTI_ZLIB_BLOCK_SIZE as u32;
    let last_block_size = chunks.last().map(|c| c.len() as u32).unwrap_or(0);

    let compressed_blocks: Result<Vec<Vec<u8>>, ImagingError> = chunks
        .par_iter()
        .map(|chunk| {
            let mut encoder = ZlibEncoder::new(Vec::new(), Compression::new(VTI_ZLIB_LEVEL));
            encoder.write_all(chunk)?;
            Ok(encoder.finish()?)
        })
        .collect();
    let compressed_blocks = compressed_blocks?;

    let xml_header = format!(
        "<?xml version=\"1.0\"?>\n\
         <VTKFile type=\"ImageData\" version=\"0.1\" byte_order=\"LittleEndian\" header_type=\"UInt32\" compressor=\"vtkZLibDataCompressor\">\n\
           <ImageData WholeExtent=\"0 {} 0 {} 0 {}\" Origin=\"{:.6} {:.6} {:.6}\" Spacing=\"{:.6} {:.6} {:.6}\">\n\
             <Piece Extent=\"0 {} 0 {} 0 {}\">\n\
               <PointData Scalars=\"ImageScalars\">\n\
                 <DataArray type=\"Float32\" Name=\"ImageScalars\" NumberOfComponents=\"1\" format=\"appended\" offset=\"0\"/>\n\
               </PointData>\n\
               <CellData/>\n\
             </Piece>\n\
           </ImageData>\n\
           <AppendedData encoding=\"raw\">\n_",
        nx - 1,
        ny - 1,
        nz - 1,
        origin[0],
        origin[1],
        origin[2],
        spacing[0],
        spacing[1],
        spacing[2],
        nx - 1,
        ny - 1,
        nz - 1,
    );

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }

    let tmp_path = path.with_extension("vti.tmp");
    let mut tmp_guard = TempFileGuard::new(tmp_path.clone());
    {
        let mut out = File::create(&tmp_path)?;
        out.write_all(xml_header.as_bytes())?;
        out.write_u32::<LittleEndian>(num_blocks)?;
        out.write_u32::<LittleEndian>(block_size)?;
        out.write_u32::<LittleEndian>(last_block_size)?;
        for block in &compressed_blocks {
            out.write_u32::<LittleEndian>(block.len() as u32)?;
        }
        for block in &compressed_blocks {
            out.write_all(block)?;
        }
        // Non-whitespace guard byte prevents VTK.js XMLReader's `/\n\s*<\/AppendedData>/m`
        // regex from trimming trailing whitespace bytes (e.g. 0x0a) inside the last zlib block's
        // Adler-32 checksum.
        out.write_all(b"\0\n  </AppendedData>\n</VTKFile>\n")?;
        out.flush()?;
    }
    fs::rename(&tmp_path, path)?;
    tmp_guard.disarm();
    Ok(())
}

fn parse_xml_attr(xml: &str, attr_name: &str) -> Result<String, ImagingError> {
    let needle = format!("{attr_name}=\"");
    let start = xml
        .find(&needle)
        .ok_or_else(|| ImagingError::InvalidInput(format!("Missing VTI attribute {attr_name}")))?
        + needle.len();
    let end = xml[start..]
        .find('"')
        .ok_or_else(|| ImagingError::InvalidInput(format!("Unterminated VTI attribute {attr_name}")))?;
    Ok(xml[start..start + end].to_string())
}

pub fn read_vti_zlib(
    path: &Path,
) -> Result<(Vec<f32>, [usize; 3], [f64; 3], [f64; 3]), ImagingError> {
    let bytes = fs::read(path)?;
    let marker = b"<AppendedData encoding=\"raw\">";
    let marker_pos = bytes
        .windows(marker.len())
        .position(|w| w == marker)
        .ok_or_else(|| ImagingError::InvalidInput("Missing AppendedData marker".to_string()))?;

    let xml_part = String::from_utf8_lossy(&bytes[..marker_pos]);
    let extent_vals: Vec<usize> = parse_xml_attr(&xml_part, "WholeExtent")?
        .split_whitespace()
        .filter_map(|s| s.parse::<usize>().ok())
        .collect();
    if extent_vals.len() != 6 {
        return Err(ImagingError::InvalidInput("Invalid WholeExtent".to_string()));
    }
    let dims = [
        extent_vals[1] - extent_vals[0] + 1,
        extent_vals[3] - extent_vals[2] + 1,
        extent_vals[5] - extent_vals[4] + 1,
    ];

    let spacing_vals: Vec<f64> = parse_xml_attr(&xml_part, "Spacing")?
        .split_whitespace()
        .filter_map(|s| s.parse::<f64>().ok())
        .collect();
    let origin_vals: Vec<f64> = parse_xml_attr(&xml_part, "Origin")?
        .split_whitespace()
        .filter_map(|s| s.parse::<f64>().ok())
        .collect();
    if spacing_vals.len() != 3 || origin_vals.len() != 3 {
        return Err(ImagingError::InvalidInput(
            "Invalid Spacing or Origin in VTI".to_string(),
        ));
    }

    let underscore_pos = bytes[marker_pos..]
        .iter()
        .position(|&b| b == b'_')
        .ok_or_else(|| ImagingError::InvalidInput("Missing raw underscore delimiter".to_string()))?
        + marker_pos
        + 1;

    let mut cursor = Cursor::new(&bytes[underscore_pos..]);
    let num_blocks = cursor.read_u32::<LittleEndian>()? as usize;
    let _block_size = cursor.read_u32::<LittleEndian>()? as usize;
    let _last_block_size = cursor.read_u32::<LittleEndian>()? as usize;

    let mut comp_sizes = Vec::with_capacity(num_blocks);
    for _ in 0..num_blocks {
        comp_sizes.push(cursor.read_u32::<LittleEndian>()? as usize);
    }

    let mut decompressed = Vec::with_capacity(dims[0] * dims[1] * dims[2] * 4);
    for comp_len in comp_sizes {
        let pos = cursor.position() as usize;
        let slice = &cursor.get_ref()[pos..pos + comp_len];
        let mut decoder = ZlibDecoder::new(slice);
        decoder.read_to_end(&mut decompressed)?;
        cursor.set_position((pos + comp_len) as u64);
    }

    if decompressed.len() != dims[0] * dims[1] * dims[2] * 4 {
        return Err(ImagingError::InvalidInput(
            "Decompressed VTI payload size mismatch".to_string(),
        ));
    }

    let voxels: Vec<f32> = decompressed
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect();

    Ok((
        voxels,
        dims,
        [spacing_vals[0], spacing_vals[1], spacing_vals[2]],
        [origin_vals[0], origin_vals[1], origin_vals[2]],
    ))
}

pub fn write_volume_cache(
    study_dir: &Path,
    safe_uid: &str,
    voxels_x_fastest: &[f32],
    dims: [usize; 3],
    spacing: [f64; 3],
    origin: [f64; 3],
) -> Result<(PathBuf, PathBuf), ImagingError> {
    write_volume_cache_with_stats(
        study_dir,
        safe_uid,
        voxels_x_fastest,
        dims,
        spacing,
        origin,
        None,
    )
}

pub fn write_volume_cache_with_stats(
    study_dir: &Path,
    safe_uid: &str,
    voxels_x_fastest: &[f32],
    dims: [usize; 3],
    spacing: [f64; 3],
    origin: [f64; 3],
    scalar_stats: Option<VolumeScalarStats>,
) -> Result<(PathBuf, PathBuf), ImagingError> {
    write_volume_cache_with_quality(
        study_dir,
        safe_uid,
        voxels_x_fastest,
        dims,
        spacing,
        origin,
        scalar_stats,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn write_volume_cache_with_quality(
    study_dir: &Path,
    safe_uid: &str,
    voxels_x_fastest: &[f32],
    dims: [usize; 3],
    spacing: [f64; 3],
    origin: [f64; 3],
    scalar_stats: Option<VolumeScalarStats>,
    vti_quality: Option<QualityPreset>,
) -> Result<(PathBuf, PathBuf), ImagingError> {
    let raw_name = format!("volume_{safe_uid}.raw");
    let vti_name = format!("volume_{safe_uid}.vti");
    let raw_path = study_dir.join(&raw_name);
    let meta_path = study_dir.join(format!("volume_{safe_uid}.meta.json"));

    let expected_u16_bytes = (dims[0] * dims[1] * dims[2] * 2) as u64;
    let can_reuse_canonical_raw = raw_path.exists()
        && fs::metadata(&raw_path).is_ok_and(|m| m.len() == expected_u16_bytes)
        && fs::read(&meta_path)
            .ok()
            .and_then(|b| serde_json::from_slice::<VolumeCacheMeta>(&b).ok())
            .is_some_and(|existing| {
                existing.dimensions == dims && existing.raw_dtype.as_deref() == Some(RAW_DTYPE_U16)
            });

    if !can_reuse_canonical_raw {
        let tmp_raw = study_dir.join(format!("volume_{safe_uid}.raw.tmp"));
        let mut raw_guard = TempFileGuard::new(tmp_raw.clone());
        {
            let mut out = File::create(&tmp_raw)?;
            let mut buf = Vec::with_capacity(voxels_x_fastest.len() * 2);
            for &val in voxels_x_fastest {
                let q = (val.clamp(0.0, 1.0) * 65535.0).round() as u16;
                buf.extend_from_slice(&q.to_le_bytes());
            }
            out.write_all(&buf)?;
            out.flush()?;
        }
        fs::rename(&tmp_raw, &raw_path)?;
        raw_guard.disarm();
    }

    let meta = VolumeCacheMeta {
        dimensions: dims,
        spacing,
        origin,
        hu_min: HU_MIN,
        hu_max: HU_MAX,
        raw_file: raw_name,
        vti_file: vti_name,
        raw_dtype: Some(RAW_DTYPE_U16.to_string()),
        vti_quality: vti_quality.map(|q| q.as_str().to_string()),
        scalar_stats,
    };
    write_volume_meta(&meta_path, &meta)?;

    Ok((raw_path, meta_path))
}

/// Atomically rewrites a `.meta.json` sidecar.
pub fn write_volume_meta(meta_path: &Path, meta: &VolumeCacheMeta) -> Result<(), ImagingError> {
    let tmp = meta_path.with_extension("json.tmp");
    let mut guard = TempFileGuard::new(tmp.clone());
    let bytes = serde_json::to_vec_pretty(meta)
        .map_err(|e| ImagingError::InvalidInput(format!("Cannot serialize volume meta: {e}")))?;
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, meta_path)?;
    guard.disarm();
    Ok(())
}

/// Removes stale multi-tier `.vti` or orphan `.tmp` files for one series so only
/// the active `.vti` and canonical `.raw` remain on disk.
pub fn prune_stale_series_vti_caches(study_dir: &Path, safe_uid: &str) -> u64 {
    let Ok(entries) = fs::read_dir(study_dir) else {
        return 0;
    };
    let active_vti = format!("volume_{safe_uid}.vti");
    let active_raw = format!("volume_{safe_uid}.raw");
    let active_meta = format!("volume_{safe_uid}.meta.json");
    let tier_prefix = format!("volume_{safe_uid}_");
    let base_prefix = format!("volume_{safe_uid}.");

    let mut freed = 0u64;
    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let is_stale_tier = name.starts_with(&tier_prefix)
            && (name.ends_with(".vti") || name.ends_with(".raw") || name.ends_with(".meta.json"));
        let is_orphan_tmp = (name.starts_with(&base_prefix) || name.starts_with(&tier_prefix))
            && name.ends_with(".tmp");

        if (is_stale_tier || is_orphan_tmp)
            && name != active_vti
            && name != active_raw
            && name != active_meta
        {
            if let Ok(meta) = fs::metadata(&path) {
                freed += meta.len();
            }
            let _ = fs::remove_file(&path);
        }
    }
    freed
}

/// Fast-path lookup: returns an existing valid `ConvertedVolume` if the active
/// `.vti`, `.raw`, and `.meta.json` on disk already match `quality`.
pub fn find_cached_vti_for_quality(
    study_dir: &Path,
    series_uid: &str,
    quality: QualityPreset,
) -> Option<ConvertedVolume> {
    let safe_uid = safe_series_uid(series_uid);
    let vti_path = study_dir.join(format!("volume_{safe_uid}.vti"));
    let meta_path = study_dir.join(format!("volume_{safe_uid}.meta.json"));
    if !vti_path.is_file() || !meta_path.is_file() {
        return None;
    }

    let meta_bytes = fs::read(&meta_path).ok()?;
    let meta: VolumeCacheMeta = serde_json::from_slice(&meta_bytes).ok()?;
    let raw_path = study_dir.join(&meta.raw_file);
    if !raw_path.is_file() {
        return None;
    }

    let quality_matches = match meta.vti_quality.as_deref() {
        Some(recorded) => recorded == quality.as_str(),
        None => quality == QualityPreset::Standard,
    };
    if !quality_matches {
        return None;
    }

    Some(ConvertedVolume {
        series_uid: series_uid.to_string(),
        vti_path,
        raw_path,
        meta_path,
        dimensions: meta.dimensions,
        spacing: meta.spacing,
        origin: meta.origin,
    })
}

/// Enforces an optional global byte budget on derived volume caches (`volume_*.vti`,
/// `volume_*.raw`, `volume_*.meta.json`, `*.tmp`) across `storage_root` using LRU
/// by last-modified time. Original DICOM, `.vol`, static images, and analysis
/// reports are never touched.
pub fn enforce_volume_cache_budget(
    storage_root: &Path,
    max_bytes: u64,
    protected_study_dir: Option<&Path>,
) -> u64 {
    if max_bytes == 0 || !storage_root.is_dir() {
        return 0;
    }

    struct CacheGroup {
        study_dir: PathBuf,
        files: Vec<PathBuf>,
        bytes: u64,
        mtime: SystemTime,
    }

    let protected_canon = protected_study_dir.and_then(|p| fs::canonicalize(p).ok());
    let mut groups: HashMap<(PathBuf, String), CacheGroup> = HashMap::new();
    let mut total_bytes = 0u64;

    let Ok(study_entries) = fs::read_dir(storage_root) else {
        return 0;
    };

    for study_entry in study_entries.filter_map(Result::ok) {
        let study_dir = study_entry.path();
        if !study_dir.is_dir() {
            continue;
        }
        let Ok(files) = fs::read_dir(&study_dir) else {
            continue;
        };
        for file_entry in files.filter_map(Result::ok) {
            let path = file_entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let stem_key = if let Some(s) = name.strip_suffix(".meta.json") {
                if s.starts_with("volume_") { Some(s.to_string()) } else { None }
            } else if let Some(s) = name.strip_suffix(".vti") {
                if s.starts_with("volume_") || s == "volume" { Some(s.to_string()) } else { None }
            } else if let Some(s) = name.strip_suffix(".raw") {
                if s.starts_with("volume_") { Some(s.to_string()) } else { None }
            } else if name.starts_with("volume_") && name.ends_with(".tmp") {
                Some(name.to_string())
            } else {
                None
            };

            let Some(stem) = stem_key else {
                continue;
            };
            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };
            let len = meta.len();
            let mtime = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            total_bytes = total_bytes.saturating_add(len);

            let entry = groups
                .entry((study_dir.clone(), stem))
                .or_insert_with(|| CacheGroup {
                    study_dir: study_dir.clone(),
                    files: Vec::new(),
                    bytes: 0,
                    mtime,
                });
            entry.files.push(path);
            entry.bytes = entry.bytes.saturating_add(len);
            if mtime > entry.mtime {
                entry.mtime = mtime;
            }
        }
    }

    if total_bytes <= max_bytes {
        return 0;
    }

    let mut evictable: Vec<CacheGroup> = groups
        .into_values()
        .filter(|g| {
            let Some(ref prot) = protected_canon else {
                return true;
            };
            fs::canonicalize(&g.study_dir).ok().as_ref() != Some(prot)
        })
        .collect();
    evictable.sort_by_key(|g| g.mtime);

    let mut freed = 0u64;
    for group in evictable {
        if total_bytes.saturating_sub(freed) <= max_bytes {
            break;
        }
        for file in group.files {
            let _ = fs::remove_file(&file);
        }
        freed = freed.saturating_add(group.bytes);
    }

    freed
}

/// Precomputed 1D area-weighted box-filter tap list for resampling `src_len` samples
/// to `dst_len` samples without dropping thin (1-2 voxel) cortical structures.
fn build_box_resample_weights(src_len: usize, dst_len: usize) -> Vec<Vec<(usize, f32)>> {
    let scale = src_len as f64 / dst_len as f64;
    let half_support = (scale * 0.5).max(0.5);
    (0..dst_len)
        .map(|dst| {
            let center = (dst as f64 + 0.5) * scale;
            let left = (center - half_support).max(0.0);
            let right = (center + half_support).min(src_len as f64);
            let first = (left.floor() as usize).min(src_len.saturating_sub(1));
            let last = ((right.ceil() as usize).saturating_sub(1)).min(src_len.saturating_sub(1));
            let mut taps = Vec::with_capacity((last - first) + 1);
            let mut weight_sum = 0.0f64;
            for src in first..=last {
                let lo = left.max(src as f64);
                let hi = right.min((src + 1) as f64);
                let overlap = (hi - lo).max(0.0);
                if overlap > 1e-9 {
                    taps.push((src, overlap as f32));
                    weight_sum += overlap;
                }
            }
            if weight_sum > 0.0 {
                let inv = (1.0 / weight_sum) as f32;
                for (_, w) in &mut taps {
                    *w *= inv;
                }
            } else {
                let clamped = (center.floor() as usize).min(src_len.saturating_sub(1));
                taps.push((clamped, 1.0));
            }
            taps
        })
        .collect()
}

/// Separable 3-pass area-weighted box downsampling in X-fastest order (`idx = x + nx * (y + ny * z)`).
/// Preserves thin bone walls (sinus anterior wall, buccal plate, mandibular ramus) without aliasing.
pub fn resample_x_fastest_box(
    voxels: &[f32],
    dims: [usize; 3],
    spacing: [f64; 3],
    quality: QualityPreset,
) -> (Vec<f32>, [usize; 3], [f64; 3]) {
    let [nx, ny, nz] = dims;
    if nx < 32 || ny < 32 || nz < 32 {
        return (voxels.to_vec(), dims, spacing);
    }

    let req = quality.requested_spacing();
    let max_dim = quality.max_vti_dimension();
    if req.is_none() && max_dim.is_none() {
        return (voxels.to_vec(), dims, spacing);
    }

    let mut target_dims = dims;
    if let Some(req_sp) = req {
        for axis in 0..3 {
            if spacing[axis].is_finite()
                && spacing[axis] > 0.0
                && req_sp[axis].is_finite()
                && req_sp[axis] > spacing[axis] * 1.05
            {
                let phys_extent = spacing[axis] * (dims[axis].saturating_sub(1)) as f64;
                let desired = ((phys_extent / req_sp[axis]).round() as usize + 1).clamp(16, dims[axis]);
                target_dims[axis] = desired;
            }
        }
    }

    if let Some(cap) = max_dim {
        let current_max = target_dims[0].max(target_dims[1]).max(target_dims[2]);
        if current_max > cap {
            let ratio = cap as f64 / current_max as f64;
            for axis in 0..3 {
                target_dims[axis] = ((target_dims[axis] as f64 * ratio).round() as usize)
                    .clamp(16, dims[axis]);
            }
        }
    }

    if target_dims == dims {
        return (voxels.to_vec(), dims, spacing);
    }

    let [ox, oy, oz] = target_dims;
    let x_weights = build_box_resample_weights(nx, ox);
    let y_weights = build_box_resample_weights(ny, oy);
    let z_weights = build_box_resample_weights(nz, oz);

    // Pass 1: resample along X (nx -> ox)
    let mut pass_x = vec![0.0f32; ox * ny * nz];
    pass_x
        .par_chunks_mut(ox * ny)
        .enumerate()
        .for_each(|(z, dst_slice)| {
            let src_z = z * nx * ny;
            for y in 0..ny {
                let src_row = &voxels[src_z + y * nx..src_z + (y + 1) * nx];
                let dst_row = &mut dst_slice[y * ox..(y + 1) * ox];
                for (dx, taps) in x_weights.iter().enumerate() {
                    let mut acc = 0.0f32;
                    for &(sx, w) in taps {
                        acc += src_row[sx] * w;
                    }
                    dst_row[dx] = acc;
                }
            }
        });

    // Pass 2: resample along Y (ny -> oy)
    let mut pass_y = vec![0.0f32; ox * oy * nz];
    pass_y
        .par_chunks_mut(ox * oy)
        .enumerate()
        .for_each(|(z, dst_slice)| {
            let src_slice = &pass_x[z * ox * ny..(z + 1) * ox * ny];
            for (dy, taps) in y_weights.iter().enumerate() {
                let dst_row = &mut dst_slice[dy * ox..(dy + 1) * ox];
                for &(sy, w) in taps {
                    let src_row = &src_slice[sy * ox..(sy + 1) * ox];
                    for x in 0..ox {
                        dst_row[x] += src_row[x] * w;
                    }
                }
            }
        });
    drop(pass_x);

    // Pass 3: resample along Z (nz -> oz)
    let mut pass_z = vec![0.0f32; ox * oy * oz];
    let plane_len = ox * oy;
    pass_z
        .par_chunks_mut(plane_len)
        .enumerate()
        .for_each(|(dz, dst_plane)| {
            for &(sz, w) in &z_weights[dz] {
                let src_plane = &pass_y[sz * plane_len..(sz + 1) * plane_len];
                for i in 0..plane_len {
                    dst_plane[i] += src_plane[i] * w;
                }
            }
        });

    let eff_spacing = [
        if ox > 1 {
            spacing[0] * (nx.saturating_sub(1)) as f64 / (ox - 1) as f64
        } else {
            spacing[0]
        },
        if oy > 1 {
            spacing[1] * (ny.saturating_sub(1)) as f64 / (oy - 1) as f64
        } else {
            spacing[1]
        },
        if oz > 1 {
            spacing[2] * (nz.saturating_sub(1)) as f64 / (oz - 1) as f64
        } else {
            spacing[2]
        },
    ];

    (pass_z, target_dims, eff_spacing)
}

/// Mild 3-tap separable Gaussian smoothing (`[0.20, 0.60, 0.20]` along X, Y, Z) applied
/// strictly to the 3D `.vti` rendering volume (never to the canonical `.raw` MPR cache)
/// to suppress CBCT shot noise and voxel stair-stepping in WebGL surface normals.
pub fn smooth_vti_3d_separable(voxels: &[f32], dims: [usize; 3]) -> Vec<f32> {
    let [nx, ny, nz] = dims;
    if nx < 32 || ny < 32 || nz < 32 || voxels.len() != nx * ny * nz {
        return voxels.to_vec();
    }

    const W_SIDE: f32 = 0.20;
    const W_CENTER: f32 = 0.60;
    let plane_len = nx * ny;

    // Pass 1: X
    let mut tmp_x = vec![0.0f32; voxels.len()];
    tmp_x
        .par_chunks_mut(plane_len)
        .enumerate()
        .for_each(|(z, dst_plane)| {
            let src_plane = &voxels[z * plane_len..(z + 1) * plane_len];
            for y in 0..ny {
                let row = y * nx;
                let src = &src_plane[row..row + nx];
                let dst = &mut dst_plane[row..row + nx];
                dst[0] = (W_CENTER + W_SIDE) * src[0] + W_SIDE * src[1];
                for x in 1..(nx - 1) {
                    dst[x] = W_SIDE * src[x - 1] + W_CENTER * src[x] + W_SIDE * src[x + 1];
                }
                dst[nx - 1] = W_SIDE * src[nx - 2] + (W_CENTER + W_SIDE) * src[nx - 1];
            }
        });

    // Pass 2: Y
    let mut tmp_y = vec![0.0f32; voxels.len()];
    tmp_y
        .par_chunks_mut(plane_len)
        .enumerate()
        .for_each(|(z, dst_plane)| {
            let src_plane = &tmp_x[z * plane_len..(z + 1) * plane_len];
            for y in 0..ny {
                let y_prev = y.saturating_sub(1);
                let y_next = (y + 1).min(ny - 1);
                let prev_row = &src_plane[y_prev * nx..(y_prev + 1) * nx];
                let cur_row = &src_plane[y * nx..(y + 1) * nx];
                let next_row = &src_plane[y_next * nx..(y_next + 1) * nx];
                let dst_row = &mut dst_plane[y * nx..(y + 1) * nx];
                for x in 0..nx {
                    dst_row[x] = W_SIDE * prev_row[x] + W_CENTER * cur_row[x] + W_SIDE * next_row[x];
                }
            }
        });
    drop(tmp_x);

    // Pass 3: Z (+ binary-exact 1/4096 quantization so smoothed Float32 values keep sub-1-HU
    // precision — 4x finer than VTK.js's 1024-wide TF texture — while eliminating random low
    // mantissa bits for ~2.5x tighter zlib compression).
    const QUANT_SCALE: f32 = 4096.0;
    const QUANT_INV: f32 = 1.0 / 4096.0;
    let mut out = vec![0.0f32; voxels.len()];
    out.par_chunks_mut(plane_len)
        .enumerate()
        .for_each(|(z, dst_plane)| {
            let z_prev = z.saturating_sub(1);
            let z_next = (z + 1).min(nz - 1);
            let prev = &tmp_y[z_prev * plane_len..(z_prev + 1) * plane_len];
            let cur = &tmp_y[z * plane_len..(z + 1) * plane_len];
            let next = &tmp_y[z_next * plane_len..(z_next + 1) * plane_len];
            for i in 0..plane_len {
                let v = W_SIDE * prev[i] + W_CENTER * cur[i] + W_SIDE * next[i];
                dst_plane[i] = (v.clamp(0.0, 1.0) * QUANT_SCALE).round() * QUANT_INV;
            }
        });

    out
}

fn read_first_window(path: &Path) -> (Option<f64>, Option<f64>) {
    let Ok(obj) = open_dicom_robust(path) else {
        return (None, None);
    };
    let first = |tag| {
        obj.element(tag)
            .ok()
            .and_then(|e| e.to_float64().ok())
            .filter(|v| v.is_finite())
    };
    (first(tags::WINDOW_CENTER), first(tags::WINDOW_WIDTH))
}

pub fn convert_series_to_vti<F>(
    study_dir: &Path,
    series: &SeriesInfo,
    quality: QualityPreset,
    mut on_progress: F,
) -> Result<ConvertedVolume, ImagingError>
where
    F: FnMut(&str, u8),
{
    on_progress("loading", 10);

    let (voxels_x_fastest, dims, spacing, origin, scalar_stats) = if let Some(ref morita_header) =
        series.morita_volume
    {
        let loaded = load_jm_volume_calibrated(morita_header, quality.requested_spacing())?;
        let (vol_xyz, dims, spacing, origin) =
            (loaded.normalized, loaded.dims, loaded.spacing, loaded.origin);
        let stats = compute_scalar_stats(
            &loaded.native_samples,
            ScalarStatsContext {
                spacing,
                dicom_window_center: None,
                dicom_window_width: None,
                norm_low: loaded.native_low,
                norm_high: loaded.native_high,
            },
        );
        // Convert Morita CArray3D (x,y,z) where z varies fastest into VTK X-fastest order.
        let [nx, ny, nz] = dims;
        let mut x_fastest = vec![0.0f32; nx * ny * nz];
        for x in 0..nx {
            for y in 0..ny {
                for z in 0..nz {
                    let src_idx = (x * ny + y) * nz + z;
                    let dst_idx = x + nx * (y + ny * z);
                    x_fastest[dst_idx] = vol_xyz[src_idx];
                }
            }
        }
        (x_fastest, dims, spacing, origin, stats)
    } else {
        if series.instances.is_empty() {
            return Err(ImagingError::InvalidInput(
                "Series has no DICOM instances to convert".to_string(),
            ));
        }

        let slices: Result<Vec<(Vec<f32>, usize, usize)>, ImagingError> = series
            .instances
            .par_iter()
            .map(|inst| read_dicom_slice_hu(&inst.file_path))
            .collect();
        let slices = slices?;

        let (_, nx, ny) = slices[0];
        let nz = slices.len();
        let mut x_fastest = vec![0.0f32; nx * ny * nz];

        for (z, (slice_hu, cols, rows)) in slices.iter().enumerate() {
            if *cols != nx || *rows != ny {
                return Err(ImagingError::InvalidInput(
                    "Inconsistent DICOM slice dimensions within 3D series".to_string(),
                ));
            }
            let z_offset = z * nx * ny;
            for (xy_idx, &hu) in slice_hu.iter().enumerate() {
                x_fastest[z_offset + xy_idx] = hu_to_normalized(hu);
            }
        }

        let (window_center, window_width) = read_first_window(&series.instances[0].file_path);
        let chunks: Vec<&[f32]> = slices.iter().map(|(hu, _, _)| hu.as_slice()).collect();
        let stats = compute_scalar_stats_chunks(
            &chunks,
            ScalarStatsContext {
                spacing: series.spacing,
                dicom_window_center: window_center,
                dicom_window_width: window_width,
                norm_low: HU_MIN as f64,
                norm_high: HU_MAX as f64,
            },
        );

        (x_fastest, [nx, ny, nz], series.spacing, series.origin, stats)
    };

    on_progress("compressing_vti", 65);
    let safe_uid = safe_series_uid(&series.series_uid);
    let vti_path = study_dir.join(format!("volume_{safe_uid}.vti"));
    let (vti_resampled, vti_dims, vti_spacing) = if series.morita_volume.is_some() {
        (voxels_x_fastest.clone(), dims, spacing)
    } else {
        resample_x_fastest_box(&voxels_x_fastest, dims, spacing, quality)
    };
    let vti_voxels = smooth_vti_3d_separable(&vti_resampled, vti_dims);
    write_vti_zlib(&vti_path, &vti_voxels, vti_dims, vti_spacing, origin)?;
    prune_stale_series_vti_caches(study_dir, &safe_uid);

    on_progress("writing_mmap_cache", 90);
    let (raw_path, meta_path) = write_volume_cache_with_quality(
        study_dir,
        &safe_uid,
        &voxels_x_fastest,
        dims,
        spacing,
        origin,
        scalar_stats,
        Some(quality),
    )?;

    on_progress("complete", 100);

    Ok(ConvertedVolume {
        series_uid: series.series_uid.clone(),
        vti_path,
        raw_path,
        meta_path,
        dimensions: dims,
        spacing,
        origin,
    })
}
