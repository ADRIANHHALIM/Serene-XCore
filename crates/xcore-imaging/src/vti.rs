use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use byteorder::{LittleEndian, ReadBytesExt, WriteBytesExt};
use dicom_dictionary_std::tags;
use dicom_pixeldata::{ConvertOptions, ModalityLutOption, PixelDecoder};
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::dicom::{open_dicom_robust, rescale_of};
use crate::error::ImagingError;
use crate::morita::load_jm_volume_calibrated;
use crate::scalar_stats::{
    compute_scalar_stats, compute_scalar_stats_chunks, ScalarStatsContext, VolumeScalarStats,
};
use crate::types::{InstanceInfo, SeriesInfo};

pub const HU_MIN: f32 = -1000.0;
pub const HU_MAX: f32 = 3000.0;
pub const VTI_ZLIB_BLOCK_SIZE: usize = 32_768;
pub const VTI_ZLIB_LEVEL: u32 = 5;
pub const RAW_DTYPE_U16: &str = "u16";
pub const RAW_DTYPE_F32: &str = "f32";

/// Derived volumes live in their own folder inside the study. Uploads can never create a
/// path with this name, so a file found here was written by this server.
pub const VOLUME_CACHE_DIR_NAME: &str = ".xcore-cache";

pub fn volume_cache_dir(study_dir: &Path) -> PathBuf {
    study_dir.join(VOLUME_CACHE_DIR_NAME)
}

pub fn volume_meta_path(study_dir: &Path, series_uid: &str) -> PathBuf {
    volume_cache_dir(study_dir).join(format!("volume_{}.meta.json", safe_series_uid(series_uid)))
}

pub fn has_volume_cache(study_dir: &Path, series_uid: &str) -> bool {
    volume_cache_dir(study_dir)
        .join(format!("volume_{}.vti", safe_series_uid(series_uid)))
        .is_file()
}

/// Joins a file name recorded in a sidecar, refusing anything that is not a bare name.
pub(crate) fn sidecar_sibling(meta_path: &Path, file_name: &str) -> Result<PathBuf, ImagingError> {
    let mut components = Path::new(file_name).components();
    match (components.next(), components.next()) {
        (Some(std::path::Component::Normal(name)), None) => Ok(meta_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join(name)),
        _ => Err(ImagingError::InvalidInput(
            "Volume sidecar refers to a file outside its cache folder".to_string(),
        )),
    }
}

/// Two conversions of one series can overlap: one started by the upload, one by the first
/// person to open it. Each writes to a file of its own; the last rename wins, whole.
fn unique_temp_path(path: &Path) -> PathBuf {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("volume");
    path.with_file_name(format!("{name}.{}.tmp", uuid::Uuid::new_v4()))
}

/// Unfinished files older than this were left by a process that died.
const ORPHAN_TEMP_AGE: std::time::Duration = std::time::Duration::from_secs(60 * 60);

fn is_abandoned(path: &Path) -> bool {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|at| at.elapsed().ok())
        .is_some_and(|age| age > ORPHAN_TEMP_AGE)
}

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
            Self::High => Some([0.29, 0.29, 0.29]),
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
        match raw
            .map(str::trim)
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str()
        {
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
    /// Scanner values that stored 0 and 65535 of the `.raw` stand for. Volumes without it
    /// were cut off at `hu_min..hu_max` and are converted again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_range: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vti_quality: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scalar_stats: Option<VolumeScalarStats>,
    /// See `SeriesInfo::direction`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<[[f64; 3]; 3]>,
    #[serde(default = "default_true")]
    pub uniform_slice_spacing: bool,
    /// False when the scan states no voxel size and `spacing` is a placeholder.
    #[serde(default = "default_true")]
    pub spacing_known: bool,
    /// Slices that are not among the files. Their place in the volume is kept and left
    /// empty. Absent in caches from before places were kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub missing_slices: Option<usize>,
}

impl VolumeCacheMeta {
    /// Caches written by an earlier version that lost greys or pushed slices together.
    pub fn is_outdated(&self) -> bool {
        self.raw_range.is_none() || (!self.uniform_slice_spacing && self.missing_slices.is_none())
    }
}

fn default_true() -> bool {
    true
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

/// File-name form of a series UID. The digest keeps names distinct when UIDs share their
/// first 40 characters, which is common for series of one study.
pub fn safe_series_uid(series_uid: &str) -> String {
    let readable: String = series_uid
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .take(40)
        .collect();
    let digest = Sha256::digest(series_uid.as_bytes());
    format!("{readable}-{}", hex::encode(&digest[..6]))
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
        // The numbers as they are stored. Left to itself the library applies slope and
        // intercept, and whoever asked for this frame applies them as well.
        let stored = ConvertOptions::new().with_modality_lut(ModalityLutOption::None);
        let values = decoded
            .to_vec_with_options::<f32>(&stored)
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
    let raw_bytes = pixel_el.to_bytes().map_err(|_| {
        ImagingError::Dicom(format!(
            "This picture is stored with a compression that is not supported ({}). Export it again without compression, or as JPEG Lossless or JPEG 2000",
            obj.meta().transfer_syntax().trim_end_matches('\0')
        ))
    })?;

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

fn slice_values(
    obj: &dicom_object::DefaultDicomObject,
    frame: usize,
) -> Result<(Vec<f32>, usize, usize), ImagingError> {
    let (slope, intercept) = rescale_of(obj, frame);
    let decoded = decode_dicom_frame(obj, frame as u32)?;
    let cols = decoded.cols as usize;
    let rows = decoded.rows as usize;
    let samples = usize::from(decoded.samples_per_pixel).max(1);
    let grey = |sample: &[f32]| match sample {
        [r, g, b, ..] => 0.299 * r + 0.587 * g + 0.114 * b,
        _ => sample[0],
    };
    let values: Vec<f32> = decoded
        .values
        .chunks_exact(samples)
        .take(rows * cols)
        .map(|sample| grey(sample) * slope + intercept)
        .collect();
    if values.len() < rows * cols {
        return Err(ImagingError::Dicom(
            "Decoded PixelData shorter than Rows * Columns".to_string(),
        ));
    }
    Ok((values, cols, rows))
}

/// The slices of a scan in the order of `instances`. A file with many frames is opened once.
fn read_slices(instances: &[InstanceInfo]) -> Result<Vec<(Vec<f32>, usize, usize)>, ImagingError> {
    let mut by_file: Vec<(&Path, Vec<(usize, usize)>)> = Vec::new();
    let mut known: HashMap<&Path, usize> = HashMap::new();
    for (slot, instance) in instances.iter().enumerate() {
        let frame = instance.frame_index.unwrap_or(0).max(0) as usize;
        let at = *known.entry(&instance.file_path).or_insert_with(|| {
            by_file.push((&instance.file_path, Vec::new()));
            by_file.len() - 1
        });
        by_file[at].1.push((slot, frame));
    }
    let read: Result<Vec<Vec<_>>, ImagingError> = by_file
        .par_iter()
        .map(|(path, frames)| {
            let obj = open_dicom_robust(path)?;
            frames
                .par_iter()
                .map(|(slot, frame)| Ok((*slot, slice_values(&obj, *frame)?)))
                .collect()
        })
        .collect();
    let mut slices: Vec<_> = read?.into_iter().flatten().collect();
    slices.sort_by_key(|(slot, _)| *slot);
    Ok(slices.into_iter().map(|(_, slice)| slice).collect())
}

/// The place of every slice when some are missing from the files. Pushing the others
/// together would shorten the jaw and move everything behind the gap. `None` when nothing is
/// missing, or when the gaps are not whole slices and no even volume can hold them.
fn places_of_slices(series: &SeriesInfo) -> Option<Vec<usize>> {
    let step = series.spacing[2];
    if series.uniform_slice_spacing || step <= 0.0 {
        return None;
    }
    let positions: Vec<[f64; 3]> = series
        .instances
        .iter()
        .map(|instance| instance.image_position_patient)
        .collect::<Option<_>>()?;
    let first = positions.first()?;
    let places: Vec<f64> = positions
        .iter()
        .map(|p| {
            let apart: f64 = (0..3).map(|k| (p[k] - first[k]).powi(2)).sum();
            apart.sqrt() / step
        })
        .collect();
    let whole = places.iter().all(|at| (at - at.round()).abs() <= 0.2);
    let rising = places.windows(2).all(|w| w[1].round() > w[0].round());
    let sane = *places.last()? < (places.len() * 4) as f64;
    (whole && rising && sane).then(|| places.iter().map(|at| at.round() as usize).collect())
}

/// Zero-based acquisition index for opening a gapped stack. Use the same
/// physical positions as the converter, independent of modality or intensity.
pub fn initial_slice_index(series: &SeriesInfo) -> Option<usize> {
    let places = places_of_slices(series)?;
    nearest_to_middle(&places)
}

fn nearest_to_middle(places: &[usize]) -> Option<usize> {
    let last = *places.last()?;
    // A half-integer centre favours the upper slice, as in the viewer.
    places
        .iter()
        .rev()
        .copied()
        .min_by_key(|&z| z.abs_diff(last - z))
}

#[cfg(test)]
mod slice_tests {
    use super::nearest_to_middle;

    #[test]
    fn initial_slice_uses_the_nearest_acquired_position() {
        assert_eq!(nearest_to_middle(&[]), None);
        assert_eq!(nearest_to_middle(&[0, 1, 2, 6, 7]), Some(2));
        assert_eq!(nearest_to_middle(&[0, 1, 5, 6, 8]), Some(5));
        assert_eq!(nearest_to_middle(&[0, 2, 4, 6]), Some(4));
        assert_eq!(nearest_to_middle(&[0, 3, 4, 7]), Some(4));
        assert_eq!(nearest_to_middle(&[0, 2, 4]), Some(2));
    }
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

    let tmp_path = unique_temp_path(path);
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
    let end = xml[start..].find('"').ok_or_else(|| {
        ImagingError::InvalidInput(format!("Unterminated VTI attribute {attr_name}"))
    })?;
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
        return Err(ImagingError::InvalidInput(
            "Invalid WholeExtent".to_string(),
        ));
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
        .ok_or_else(|| {
            ImagingError::InvalidInput("Missing raw underscore delimiter".to_string())
        })?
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
    let range = scalar_stats
        .as_ref()
        .map_or([f64::from(HU_MIN), f64::from(HU_MAX)], |s| {
            [s.norm_low, s.norm_high]
        });
    write_volume_cache_with_quality(
        study_dir,
        safe_uid,
        &RawVoxels::normalized(voxels_x_fastest, range),
        &VolumeGeometry {
            dims,
            spacing,
            origin,
            direction: None,
            uniform_slice_spacing: true,
            spacing_known: true,
            missing_slices: 0,
        },
        scalar_stats,
        None,
    )
}

/// Voxels for the `.raw`, x fastest, with the scanner values they are spread between.
pub struct RawVoxels<'a> {
    chunks: Vec<&'a [f32]>,
    /// What 0.0 and 1.0 of the output stand for, in the units of `chunks`.
    span: [f64; 2],
    range: [f64; 2],
}

impl<'a> RawVoxels<'a> {
    /// Values already spread over `[0, 1]` between the two ends of `range`.
    pub fn normalized(voxels: &'a [f32], range: [f64; 2]) -> Self {
        Self {
            chunks: vec![voxels],
            span: [0.0, 1.0],
            range,
        }
    }

    /// Scanner values, kept from the smallest to the largest. CBCT machines go far beyond
    /// the Hounsfield range: enamel, metal and root fillings lie above 3000 on many of them.
    /// Sixteen bits hold every whole number of such a scan.
    pub fn native(chunks: Vec<&'a [f32]>) -> Self {
        let (low, high) = chunks
            .par_iter()
            .map(|chunk| {
                chunk
                    .iter()
                    .filter(|v| v.is_finite())
                    .fold((f32::INFINITY, f32::NEG_INFINITY), |(low, high), &v| {
                        (low.min(v), high.max(v))
                    })
            })
            .reduce(
                || (f32::INFINITY, f32::NEG_INFINITY),
                |a, b| (a.0.min(b.0), a.1.max(b.1)),
            );
        let range = match (f64::from(low), f64::from(high)) {
            (low, high) if low.is_finite() && high > low => [low, high],
            (low, _) if low.is_finite() => [low, low + 1.0],
            _ => [0.0, 1.0],
        };
        Self {
            chunks,
            span: range,
            range,
        }
    }

    pub fn range(&self) -> [f64; 2] {
        self.range
    }

    fn write_to(&self, out: &mut impl Write) -> std::io::Result<()> {
        let [low, high] = self.span;
        let scale = 65535.0 / (high - low);
        for chunk in &self.chunks {
            let bytes: Vec<u8> = chunk
                .par_iter()
                .flat_map_iter(|&v| {
                    let v = if v.is_finite() { f64::from(v) } else { low };
                    (((v - low) * scale).clamp(0.0, 65535.0).round() as u16).to_le_bytes()
                })
                .collect();
            out.write_all(&bytes)?;
        }
        Ok(())
    }
}

/// Where a volume sits in space. `direction` follows `SeriesInfo::direction`.
#[derive(Debug, Clone, Copy)]
pub struct VolumeGeometry {
    pub dims: [usize; 3],
    pub spacing: [f64; 3],
    pub origin: [f64; 3],
    pub direction: Option<[[f64; 3]; 3]>,
    pub uniform_slice_spacing: bool,
    pub spacing_known: bool,
    pub missing_slices: usize,
}

pub fn write_volume_cache_with_quality(
    study_dir: &Path,
    safe_uid: &str,
    voxels: &RawVoxels<'_>,
    geometry: &VolumeGeometry,
    scalar_stats: Option<VolumeScalarStats>,
    vti_quality: Option<QualityPreset>,
) -> Result<(PathBuf, PathBuf), ImagingError> {
    let VolumeGeometry {
        dims,
        spacing,
        origin,
        direction,
        uniform_slice_spacing,
        spacing_known,
        missing_slices,
    } = *geometry;
    let cache_dir = volume_cache_dir(study_dir);
    fs::create_dir_all(&cache_dir)?;
    let raw_name = format!("volume_{safe_uid}.raw");
    let vti_name = format!("volume_{safe_uid}.vti");
    let raw_path = cache_dir.join(&raw_name);
    let meta_path = cache_dir.join(format!("volume_{safe_uid}.meta.json"));

    let expected_u16_bytes = (dims[0] * dims[1] * dims[2] * 2) as u64;
    let can_reuse_canonical_raw = raw_path.exists()
        && fs::metadata(&raw_path).is_ok_and(|m| m.len() == expected_u16_bytes)
        && fs::read(&meta_path)
            .ok()
            .and_then(|b| serde_json::from_slice::<VolumeCacheMeta>(&b).ok())
            .is_some_and(|existing| {
                existing.dimensions == dims
                    && existing.raw_dtype.as_deref() == Some(RAW_DTYPE_U16)
                    && existing.raw_range == Some(voxels.range())
            });

    if !can_reuse_canonical_raw {
        let tmp_raw = unique_temp_path(&raw_path);
        let mut raw_guard = TempFileGuard::new(tmp_raw.clone());
        {
            let mut out = File::create(&tmp_raw)?;
            voxels.write_to(&mut out)?;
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
        raw_range: Some(voxels.range()),
        vti_quality: vti_quality.map(|q| q.as_str().to_string()),
        scalar_stats,
        direction,
        uniform_slice_spacing,
        spacing_known,
        missing_slices: Some(missing_slices),
    };
    write_volume_meta(&meta_path, &meta)?;

    Ok((raw_path, meta_path))
}

/// Atomically rewrites a `.meta.json` sidecar.
pub fn write_volume_meta(meta_path: &Path, meta: &VolumeCacheMeta) -> Result<(), ImagingError> {
    let tmp = unique_temp_path(meta_path);
    let mut guard = TempFileGuard::new(tmp.clone());
    let bytes = serde_json::to_vec_pretty(meta)
        .map_err(|e| ImagingError::InvalidInput(format!("Cannot serialize volume meta: {e}")))?;
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, meta_path)?;
    guard.disarm();
    Ok(())
}

/// Removes stale multi-tier `.vti` or abandoned `.tmp` files for one series so only
/// the active `.vti` and canonical `.raw` remain on disk.
pub fn prune_stale_series_vti_caches(study_dir: &Path, safe_uid: &str) -> u64 {
    let Ok(entries) = fs::read_dir(volume_cache_dir(study_dir)) else {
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
            && name.ends_with(".tmp")
            && is_abandoned(&path);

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
    let vti_path = volume_cache_dir(study_dir).join(format!("volume_{safe_uid}.vti"));
    let meta_path = volume_meta_path(study_dir, series_uid);
    if !vti_path.is_file() || !meta_path.is_file() {
        return None;
    }

    let meta_bytes = fs::read(&meta_path).ok()?;
    let meta: VolumeCacheMeta = serde_json::from_slice(&meta_bytes).ok()?;
    let raw_path = sidecar_sibling(&meta_path, &meta.raw_file).ok()?;
    if !raw_path.is_file() || meta.is_outdated() {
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

    let mut writers = HashSet::new();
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
        let Ok(files) = fs::read_dir(volume_cache_dir(&study_dir)) else {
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
                if s.starts_with("volume_") {
                    Some(s.to_string())
                } else {
                    None
                }
            } else if let Some(s) = name.strip_suffix(".vti") {
                if s.starts_with("volume_") {
                    let base = s
                        .strip_suffix("_fast")
                        .or_else(|| s.strip_suffix("_standard"))
                        .or_else(|| s.strip_suffix("_high"))
                        .or_else(|| s.strip_suffix("_native"))
                        .unwrap_or(s);
                    Some(base.to_string())
                } else if s == "volume" {
                    Some(s.to_string())
                } else {
                    None
                }
            } else if let Some(s) = name.strip_suffix(".raw") {
                if s.starts_with("volume_") {
                    Some(s.to_string())
                } else {
                    None
                }
            } else if name.starts_with("volume_") && name.ends_with(".tmp") {
                // A concurrent conversion may have published its VTI but still
                // be writing the raw data and metadata. Keep the set together.
                if !is_abandoned(&path) {
                    writers.insert(study_dir.clone());
                    continue;
                }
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
        .filter(|g| !writers.contains(&g.study_dir))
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

/// Refreshes modification timestamps on `.meta.json` and `.raw` sidecars when a
/// study is actively read so LRU eviction keeps recently viewed studies warm.
/// Deliberately leaves `.vti` mtimes untouched so HTTP `ETag` / `304 Not Modified`
/// caching stays stable while the series `CacheGroup` still inherits the fresh mtime.
pub fn touch_volume_cache_files(study_dir: &Path, series_uid: Option<&str>) {
    let Ok(entries) = fs::read_dir(volume_cache_dir(study_dir)) else {
        return;
    };
    let series_prefix = series_uid.map(|uid| format!("volume_{}", safe_series_uid(uid)));
    let now = SystemTime::now();

    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let is_touch_target =
            name.starts_with("volume_") && (name.ends_with(".raw") || name.ends_with(".meta.json"));
        if !is_touch_target {
            continue;
        }
        if let Some(ref prefix) = series_prefix {
            let expected_raw = format!("{prefix}.raw");
            let expected_meta = format!("{prefix}.meta.json");
            if name != expected_raw && name != expected_meta {
                continue;
            }
        }
        if let Ok(file) = fs::OpenOptions::new().write(true).open(&path) {
            let _ = file.set_modified(now);
        }
    }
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
                let desired =
                    ((phys_extent / req_sp[axis]).round() as usize + 1).clamp(16, dims[axis]);
                target_dims[axis] = desired;
            }
        }
    }

    if let Some(cap) = max_dim {
        let current_max = target_dims[0].max(target_dims[1]).max(target_dims[2]);
        if current_max > cap {
            let ratio = cap as f64 / current_max as f64;
            for axis in 0..3 {
                target_dims[axis] =
                    ((target_dims[axis] as f64 * ratio).round() as usize).clamp(16, dims[axis]);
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

    // Pass 3: resample along Z (nz -> oz) with binary-exact 1/4096 mantissa alignment
    // so anti-aliased Float32 voxels retain sub-1-HU precision (4x finer than VTK.js's
    // 1024-wide TF texture) while compressing ~2.5x tighter in zlib without any Gaussian blur.
    const QUANT_SCALE: f32 = 4096.0;
    const QUANT_INV: f32 = 1.0 / 4096.0;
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
            for v in dst_plane.iter_mut() {
                *v = (v.clamp(0.0, 1.0) * QUANT_SCALE).round() * QUANT_INV;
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

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct VtiCleanupReport {
    pub fov_rim_trimmed_voxels: usize,
    pub debris_components_removed: usize,
    pub debris_voxels_removed: usize,
}

/// Fast 3x3x3 edge-preserving 3D bilateral filter (parallelized with `rayon`) applied strictly
/// to the 3D `.vti` rendering volume. Attenuates CBCT quantum sandpaper noise on flat cortical
/// bone while keeping high-gradient enamel margins, interproximal gaps, and mental foramen sharp.
pub fn bilateral_denoise_3d_vti(voxels: &[f32], dims: [usize; 3], sigma_range: f32) -> Vec<f32> {
    let [nx, ny, nz] = dims;
    if nx < 3 || ny < 3 || nz < 3 || voxels.len() != nx * ny * nz {
        return voxels.to_vec();
    }

    const SIGMA_SPATIAL: f32 = 0.85;
    const TWO_SIGMA_S2: f32 = 2.0 * SIGMA_SPATIAL * SIGMA_SPATIAL;
    let w_face = (-1.0f32 / TWO_SIGMA_S2).exp();
    let w_edge = (-2.0f32 / TWO_SIGMA_S2).exp();
    let w_corner = (-3.0f32 / TWO_SIGMA_S2).exp();

    let sigma_r = sigma_range.clamp(0.025, 0.060);
    let max_diff = sigma_r * 3.5;
    let inv_two_sigma_r2 = 1.0 / (2.0 * sigma_r * sigma_r);
    const LUT_LEN: usize = 256;
    let mut range_lut = [0.0f32; LUT_LEN];
    for (i, slot) in range_lut.iter_mut().enumerate() {
        let d = (i as f32 / (LUT_LEN - 1) as f32) * max_diff;
        *slot = (-(d * d) * inv_two_sigma_r2).exp();
    }
    let diff_scale = (LUT_LEN - 1) as f32 / max_diff;

    const QUANT_SCALE: f32 = 4096.0;
    const QUANT_INV: f32 = 1.0 / 4096.0;
    let plane_len = nx * ny;
    let mut out = vec![0.0f32; voxels.len()];

    out.par_chunks_mut(plane_len)
        .enumerate()
        .for_each(|(z, dst_plane)| {
            let z_prev = z.saturating_sub(1) * plane_len;
            let z_curr = z * plane_len;
            let z_next = (z + 1).min(nz - 1) * plane_len;
            let z_planes = [(z_prev, 1usize), (z_curr, 0usize), (z_next, 1usize)];
            let spatial_by_d2 = [1.0f32, w_face, w_edge, w_corner];

            for y in 0..ny {
                let y_prev = y.saturating_sub(1) * nx;
                let y_curr = y * nx;
                let y_next = (y + 1).min(ny - 1) * nx;
                let y_rows = [(y_prev, 1usize), (y_curr, 0usize), (y_next, 1usize)];
                let dst_row = &mut dst_plane[y_curr..y_curr + nx];

                for x in 0..nx {
                    let center = voxels[z_curr + y_curr + x];
                    if center <= 0.01 {
                        dst_row[x] = center;
                        continue;
                    }
                    let x_prev = x.saturating_sub(1);
                    let x_next = (x + 1).min(nx - 1);
                    let x_cols = [(x_prev, 1usize), (x, 0usize), (x_next, 1usize)];

                    let mut sum = 0.0f32;
                    let mut w_sum = 0.0f32;

                    for &(zp, dz2) in &z_planes {
                        for &(yr, dy2) in &y_rows {
                            let row_base = zp + yr;
                            let d2_zy = dz2 + dy2;
                            for &(xc, dx2) in &x_cols {
                                let nv = voxels[row_base + xc];
                                let diff = (nv - center).abs();
                                if diff >= max_diff {
                                    continue;
                                }
                                let lut_idx = (diff * diff_scale) as usize;
                                let w = spatial_by_d2[d2_zy + dx2]
                                    * range_lut[lut_idx.min(LUT_LEN - 1)];
                                sum += nv * w;
                                w_sum += w;
                            }
                        }
                    }

                    let denoised = if w_sum > 0.0 { sum / w_sum } else { center };
                    dst_row[x] = (denoised.clamp(0.0, 1.0) * QUANT_SCALE).round() * QUANT_INV;
                }
            }
        });

    out
}

/// Trims 2-3 voxels of ragged CBCT ring-artifact fringe strictly along the outer boundary
/// where a circular scanner FOV cylinder meets exterior padding (`<= 0.01`). Never erodes
/// interior air cavities (sinus, airway) or central anatomical structures.
pub fn trim_fov_cylinder_rim(voxels: &mut [f32], dims: [usize; 3], erosion_voxels: usize) -> usize {
    let [nx, ny, nz] = dims;
    if erosion_voxels == 0 || nx < 16 || ny < 16 || nz == 0 || voxels.len() != nx * ny * nz {
        return 0;
    }

    const PAD_THRESHOLD: f32 = 0.01;
    let plane_len = nx * ny;
    let cx = (nx - 1) as f32 * 0.5;
    let cy = (ny - 1) as f32 * 0.5;
    let inv_rx2 = 1.0 / (cx.max(1.0) * cx.max(1.0));
    let inv_ry2 = 1.0 / (cy.max(1.0) * cy.max(1.0));

    voxels
        .par_chunks_mut(plane_len)
        .map(|slice| {
            // Only activate rim trim on slices with circular FOV corner padding (all 4 corners <= pad).
            let corners_padded = slice[0] <= PAD_THRESHOLD
                && slice[nx - 1] <= PAD_THRESHOLD
                && slice[(ny - 1) * nx] <= PAD_THRESHOLD
                && slice[(ny - 1) * nx + (nx - 1)] <= PAD_THRESHOLD;
            if !corners_padded {
                return 0usize;
            }

            // 2D perimeter flood-fill over exterior padding pixels (dist == 0).
            let mut dist = vec![u8::MAX; plane_len];
            let mut queue = std::collections::VecDeque::with_capacity(nx * 4);

            let mut seed = |x: usize, y: usize| {
                let idx = y * nx + x;
                if dist[idx] == u8::MAX && slice[idx] <= PAD_THRESHOLD {
                    dist[idx] = 0;
                    queue.push_back(idx);
                }
            };
            for x in 0..nx {
                seed(x, 0);
                seed(x, ny - 1);
            }
            for y in 1..(ny - 1) {
                seed(0, y);
                seed(nx - 1, y);
            }

            let mut exterior_count = 0usize;
            while let Some(idx) = queue.pop_front() {
                exterior_count += 1;
                let x = idx % nx;
                let y = idx / nx;
                let neighbors = [
                    (x > 0).then(|| idx - 1),
                    (x + 1 < nx).then(|| idx + 1),
                    (y > 0).then(|| idx - nx),
                    (y + 1 < ny).then(|| idx + nx),
                ];
                for n in neighbors.into_iter().flatten() {
                    if dist[n] == u8::MAX && slice[n] <= PAD_THRESHOLD {
                        dist[n] = 0;
                        queue.push_back(n);
                    }
                }
            }

            let ext_ratio = exterior_count as f32 / plane_len as f32;
            if !(0.05..=0.55).contains(&ext_ratio) {
                return 0usize;
            }

            // Multi-source BFS inward from exterior padding boundary up to `erosion_voxels` steps.
            let max_step = erosion_voxels.min(8) as u8;
            for idx in 0..plane_len {
                if dist[idx] == 0 {
                    let x = idx % nx;
                    let y = idx / nx;
                    let touches_interior = (x > 0 && dist[idx - 1] == u8::MAX)
                        || (x + 1 < nx && dist[idx + 1] == u8::MAX)
                        || (y > 0 && dist[idx - nx] == u8::MAX)
                        || (y + 1 < ny && dist[idx + nx] == u8::MAX);
                    if touches_interior {
                        queue.push_back(idx);
                    }
                }
            }

            let mut trimmed = 0usize;
            while let Some(idx) = queue.pop_front() {
                let d = dist[idx];
                if d >= max_step {
                    continue;
                }
                let x = idx % nx;
                let y = idx / nx;
                let neighbors = [
                    (x > 0).then(|| idx - 1),
                    (x + 1 < nx).then(|| idx + 1),
                    (y > 0).then(|| idx - nx),
                    (y + 1 < ny).then(|| idx + nx),
                ];
                for n in neighbors.into_iter().flatten() {
                    if dist[n] == u8::MAX {
                        dist[n] = d + 1;
                        let nx_pos = (n % nx) as f32 - cx;
                        let ny_pos = (n / nx) as f32 - cy;
                        // Only trim within the outer FOV annulus (>= 72% radius^2) so central anatomy is untouchable.
                        if (nx_pos * nx_pos) * inv_rx2 + (ny_pos * ny_pos) * inv_ry2 >= 0.72 {
                            if slice[n] > PAD_THRESHOLD {
                                slice[n] = 0.0;
                                trimmed += 1;
                            }
                            if d + 1 < max_step {
                                queue.push_back(n);
                            }
                        }
                    }
                }
            }
            trimmed
        })
        .sum()
}

/// 6-connected 3D Connected Component Labeling over bone-intensity voxels (`>= debris_threshold`).
/// Retains every major anatomical structure (`>= 0.5%` of the largest component, preserving
/// spatially separated maxilla & mandible) and zeroes disconnected floating debris fragments
/// without touching lower-intensity soft tissue.
pub fn remove_floating_debris_3d(
    voxels: &mut [f32],
    dims: [usize; 3],
    debris_threshold: f32,
) -> (usize, usize) {
    let [nx, ny, nz] = dims;
    let total = nx * ny * nz;
    if total == 0 || voxels.len() != total {
        return (0, 0);
    }

    let debris_threshold = debris_threshold.clamp(0.08, 0.85);
    let plane_len = nx * ny;
    let mut labels = vec![0u32; total];
    let mut comp_sizes: Vec<usize> = vec![0]; // 1-indexed component IDs
    let mut queue: Vec<usize> = Vec::with_capacity(4096);

    for start in 0..total {
        if voxels[start] < debris_threshold || labels[start] != 0 {
            continue;
        }
        let comp_id = comp_sizes.len() as u32;
        labels[start] = comp_id;
        queue.clear();
        queue.push(start);
        let mut head = 0usize;

        while head < queue.len() {
            let idx = queue[head];
            head += 1;

            let z = idx / plane_len;
            let rem = idx - z * plane_len;
            let y = rem / nx;
            let x = rem - y * nx;

            if x > 0 {
                let n = idx - 1;
                if labels[n] == 0 && voxels[n] >= debris_threshold {
                    labels[n] = comp_id;
                    queue.push(n);
                }
            }
            if x + 1 < nx {
                let n = idx + 1;
                if labels[n] == 0 && voxels[n] >= debris_threshold {
                    labels[n] = comp_id;
                    queue.push(n);
                }
            }
            if y > 0 {
                let n = idx - nx;
                if labels[n] == 0 && voxels[n] >= debris_threshold {
                    labels[n] = comp_id;
                    queue.push(n);
                }
            }
            if y + 1 < ny {
                let n = idx + nx;
                if labels[n] == 0 && voxels[n] >= debris_threshold {
                    labels[n] = comp_id;
                    queue.push(n);
                }
            }
            if z > 0 {
                let n = idx - plane_len;
                if labels[n] == 0 && voxels[n] >= debris_threshold {
                    labels[n] = comp_id;
                    queue.push(n);
                }
            }
            if z + 1 < nz {
                let n = idx + plane_len;
                if labels[n] == 0 && voxels[n] >= debris_threshold {
                    labels[n] = comp_id;
                    queue.push(n);
                }
            }
        }
        comp_sizes.push(queue.len());
    }

    if comp_sizes.len() <= 2 {
        return (0, 0);
    }

    let largest = comp_sizes.iter().skip(1).copied().max().unwrap_or(0);
    if largest < 64 {
        return (0, 0);
    }
    let min_keep = ((largest as f64) * 0.005).ceil().max(32.0) as usize;

    let mut keep = vec![false; comp_sizes.len()];
    let mut removed_components = 0usize;
    for (id, &size) in comp_sizes.iter().enumerate().skip(1) {
        if size >= min_keep {
            keep[id] = true;
        } else {
            removed_components += 1;
        }
    }
    if removed_components == 0 {
        return (0, 0);
    }

    let mut removed_voxels = 0usize;
    for i in 0..total {
        let lbl = labels[i] as usize;
        if lbl != 0 && !keep[lbl] {
            voxels[i] = 0.0;
            removed_voxels += 1;
        }
    }

    (removed_components, removed_voxels)
}

/// Applies clinical 3D VTI post-processing strictly to the `.vti` rendering buffer
/// (never to `.raw` MPR): FOV cylinder rim trim -> 3D edge-preserving bilateral denoising
/// -> 6-connected floating debris removal.
pub fn postprocess_vti_volume(
    voxels: &[f32],
    dims: [usize; 3],
    scalar_stats: Option<&VolumeScalarStats>,
) -> (Vec<f32>, VtiCleanupReport) {
    let [nx, ny, nz] = dims;
    if nx < 32 || ny < 32 || nz < 32 || voxels.len() != nx * ny * nz {
        return (voxels.to_vec(), VtiCleanupReport::default());
    }

    let bone_norm = scalar_stats
        .map(|s| s.suggested_bone_threshold_norm as f32)
        .filter(|v| v.is_finite() && *v > 0.05 && *v < 0.92)
        .unwrap_or(0.36);
    let enamel_norm = scalar_stats
        .map(|s| s.suggested_enamel_threshold_norm as f32)
        .filter(|v| v.is_finite() && *v > bone_norm + 0.04)
        .unwrap_or((bone_norm + 0.25).min(0.95));
    let adaptive_sigma_range = ((enamel_norm - bone_norm) * 0.22).clamp(0.035, 0.045);

    // Place debris threshold cleanly above soft-tissue median/p75 so floating bone-density
    // fragments disconnect from surrounding cheek tissue while preserving soft-tissue voxels.
    let soft_floor = scalar_stats
        .map(|s| {
            let span = (s.norm_high - s.norm_low).max(1.0);
            let p75_norm = ((s.p75 - s.norm_low) / span).clamp(0.0, 1.0) as f32;
            p75_norm + (bone_norm - p75_norm).max(0.0) * 0.45
        })
        .unwrap_or(bone_norm * 0.82);
    let debris_threshold = (bone_norm - (enamel_norm - bone_norm) * 0.16)
        .max(soft_floor)
        .clamp(0.10, (bone_norm * 0.95).max(0.12));

    let mut working = voxels.to_vec();
    let fov_rim_trimmed_voxels = trim_fov_cylinder_rim(&mut working, dims, 3);
    let mut denoised = bilateral_denoise_3d_vti(&working, dims, adaptive_sigma_range);
    let (debris_components_removed, debris_voxels_removed) =
        remove_floating_debris_3d(&mut denoised, dims, debris_threshold);

    (
        denoised,
        VtiCleanupReport {
            fov_rim_trimmed_voxels,
            debris_components_removed,
            debris_voxels_removed,
        },
    )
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

    // The rendering volume keeps the `[0, 1]` scale its presets were tuned on; the `.raw`
    // that people measure and read values on is written from the scanner's own numbers.
    let mut native_slices: Vec<Vec<f32>>;
    let mut missing_slices = 0;
    let mut evenly_spaced = series.uniform_slice_spacing;
    let (voxels_x_fastest, dims, spacing, origin, scalar_stats) =
        if let Some(ref morita_header) = series.morita_volume {
            // Always decode at the scanner's own resolution: the `.raw` cache is what clinicians
            // measure on. Only the 3D rendering volume below is resampled to `quality`.
            let loaded = load_jm_volume_calibrated(morita_header, None)?;
            let (dims, spacing, origin) = (loaded.dims, loaded.spacing, loaded.origin);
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
            let mut native = vec![0.0f32; nx * ny * nz];
            native
                .par_chunks_mut(nx * ny)
                .enumerate()
                .for_each(|(z, slice)| {
                    for (at, voxel) in slice.iter_mut().enumerate() {
                        *voxel = loaded.native[(at % nx * ny + at / nx) * nz + z];
                    }
                });
            let (low, span) = (
                loaded.native_low as f32,
                (loaded.native_high - loaded.native_low) as f32,
            );
            drop(loaded);
            let x_fastest: Vec<f32> = native
                .par_iter()
                .map(|v| ((v - low) / span).clamp(0.0, 1.0))
                .collect();
            native_slices = vec![native];
            (x_fastest, dims, spacing, origin, stats)
        } else {
            if series.instances.is_empty() {
                return Err(ImagingError::InvalidInput(
                    "Series has no DICOM instances to convert".to_string(),
                ));
            }

            let slices = read_slices(&series.instances)?;

            let (_, nx, ny) = slices[0];
            let places = places_of_slices(series);
            let place = |at: usize| places.as_ref().map_or(at, |places| places[at]);
            let nz = place(slices.len() - 1) + 1;
            missing_slices = nz - slices.len();
            evenly_spaced |= places.is_some();
            let mut x_fastest = vec![0.0f32; nx * ny * nz];

            for (at, (slice_hu, cols, rows)) in slices.iter().enumerate() {
                let z = place(at);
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
            native_slices = slices.into_iter().map(|(hu, _, _)| hu).collect();
            if let Some(places) = places {
                // Empty means as dark as the darkest spot: seen at once, and never tissue.
                let lowest = native_slices
                    .par_iter()
                    .flatten()
                    .copied()
                    .reduce(|| f32::INFINITY, f32::min);
                let mut placed = vec![Vec::new(); nz];
                for (slice, z) in native_slices.into_iter().zip(places) {
                    placed[z] = slice;
                }
                for slice in placed.iter_mut().filter(|slice| slice.is_empty()) {
                    *slice = vec![lowest; nx * ny];
                }
                native_slices = placed;
            }

            (
                x_fastest,
                [nx, ny, nz],
                series.spacing,
                series.origin,
                stats,
            )
        };

    on_progress("compressing_vti", 65);
    let safe_uid = safe_series_uid(&series.series_uid);
    let cache_dir = volume_cache_dir(study_dir);
    fs::create_dir_all(&cache_dir)?;
    let vti_path = cache_dir.join(format!("volume_{safe_uid}.vti"));
    let (vti_resampled, vti_dims, vti_spacing) =
        resample_x_fastest_box(&voxels_x_fastest, dims, spacing, quality);
    let (vti_voxels, _cleanup_report) =
        postprocess_vti_volume(&vti_resampled, vti_dims, scalar_stats.as_ref());
    // Keep the study protected between the three atomic renames as well.
    let marker = unique_temp_path(&vti_path);
    File::create_new(&marker)?;
    let _publishing = TempFileGuard::new(marker);
    write_vti_zlib(&vti_path, &vti_voxels, vti_dims, vti_spacing, origin)?;
    prune_stale_series_vti_caches(study_dir, &safe_uid);

    on_progress("writing_mmap_cache", 90);
    let raw = RawVoxels::native(native_slices.iter().map(Vec::as_slice).collect());
    let (raw_path, meta_path) = write_volume_cache_with_quality(
        study_dir,
        &safe_uid,
        &raw,
        &VolumeGeometry {
            dims,
            spacing,
            origin,
            direction: series.direction,
            uniform_slice_spacing: evenly_spaced,
            missing_slices,
            spacing_known: series.spacing_source.is_some(),
        },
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

#[cfg(test)]
mod budget_tests {
    use super::*;

    #[test]
    fn cache_pruning_respects_concurrent_writes_and_reclaims_abandoned_files() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let writing = volume_cache_dir(&root.join("writing"));
        let other = volume_cache_dir(&root.join("other"));
        fs::create_dir_all(&writing).unwrap();
        fs::create_dir_all(&other).unwrap();
        let published = writing.join("volume_a.vti");
        let partial = unique_temp_path(&writing.join("volume_a.raw"));
        let old = other.join("volume_b.vti");
        for path in [&published, &partial, &old] {
            fs::write(path, b"cache").unwrap();
        }
        enforce_volume_cache_budget(&root, 1, None);
        assert!(partial.exists());
        assert!(published.exists());
        assert!(!old.exists());

        File::open(&partial)
            .unwrap()
            .set_modified(SystemTime::UNIX_EPOCH)
            .unwrap();
        enforce_volume_cache_budget(&root, 1, None);
        assert!(!partial.exists());
        assert!(!published.exists());
        fs::remove_dir_all(&root).unwrap();
    }
}
