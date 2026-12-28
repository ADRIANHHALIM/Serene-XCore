use std::path::Path;

use byteorder::{LittleEndian, ReadBytesExt};
use md5::{Digest, Md5};
use rayon::prelude::*;
use walkdir::WalkDir;

use crate::error::ImagingError;
use crate::storage_io::{read_bytes_transparent, read_prefix_and_size};
use crate::types::MoritaVolumeHeader;

pub const JM_VOLUME_MAGIC: &[u8] = b"JmVolumeVersion=";
pub const JM_VOLUME_ARRAY_MARKER: &[u8] = b"CArray3D";
pub const JM_VOLUME_BACKGROUND: i16 = -32768;

/// How a `.vol` lies in the patient. Its x and y axes run at 45 degrees to the body and in
/// mirrored order: patient x = (y - x) / sqrt 2, patient y = (x + y) / sqrt 2, z unchanged.
/// Found by laying eight volumes over the DICOM export of the same scan (0.08, 0.125 and
/// 0.25 mm, three fields of view): all agree within 0.1 degree. The matrix is its own inverse.
pub const STORED_TURN: [[f64; 2]; 2] = [
    [
        -std::f64::consts::FRAC_1_SQRT_2,
        std::f64::consts::FRAC_1_SQRT_2,
    ],
    [
        std::f64::consts::FRAC_1_SQRT_2,
        std::f64::consts::FRAC_1_SQRT_2,
    ],
];
/// The start angle of the machine in every file this was found on. A file with another one
/// may lie differently, and is then reported as of unknown orientation.
const KNOWN_START_ANGLE: f64 = 2.26893;
/// The DICOM export holds a hundred times the value that `MinValue..MaxValue` spans.
const EXPORT_SCALE: f64 = 100.0;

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
    xml_float(xml, tag_name)
        .filter(|v| *v > 0.0)
        .unwrap_or(fallback)
}

fn xml_float(xml: &str, tag_name: &str) -> Option<f64> {
    let tag_pos = xml.find(&format!("<{tag_name}"))?;
    let rest = &xml[tag_pos + tag_name.len() + 1..];
    let tag_body = &rest[..rest.find('>')?];
    let after_eq = tag_body[tag_body.find("value=")? + 6..].trim_start();
    let quote = after_eq
        .chars()
        .next()
        .filter(|c| matches!(c, '"' | '\''))?;
    let quoted = &after_eq[1..];
    quoted[..quoted.find(quote)?]
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
}

/// A volume that is laid straight gets another name than the mirrored one it used to be:
/// what was drawn on that one would now lie in the wrong place.
fn morita_volume_uid(file_path: &Path, study_path: &Path, turned: bool) -> String {
    let relative = file_path
        .strip_prefix(study_path)
        .unwrap_or(file_path)
        .to_string_lossy()
        .replace('\\', "/");
    let digest = Md5::digest(relative.as_bytes());
    let kind = if turned {
        "morita_lps"
    } else {
        "morita_volume"
    };
    format!("{kind}_{}", hex::encode(digest))
}

pub fn read_jm_volume_header(
    file_path: &Path,
    study_path: Option<&Path>,
) -> Result<MoritaVolumeHeader, ImagingError> {
    let (header_bytes, file_size) = read_prefix_and_size(file_path, 1024 * 1024)?;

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

    let extent = |min: i32, max: i32| {
        usize::try_from(i64::from(max) - i64::from(min) + 1)
            .map_err(|_| ImagingError::Morita("J. Morita volume size overflow".to_string()))
    };
    let dims = [
        extent(x_min, x_max)?,
        extent(y_min, y_max)?,
        extent(z_min, z_max)?,
    ];
    let data_offset = bounds_offset + 24;
    let expected_bytes = dims[0]
        .checked_mul(dims[1])
        .and_then(|v| v.checked_mul(dims[2]))
        .and_then(|v| v.checked_mul(2))
        .ok_or_else(|| ImagingError::Morita("J. Morita volume size overflow".to_string()))?;

    if file_size.checked_sub(data_offset as u64) != Some(expected_bytes as u64) {
        return Err(ImagingError::Morita(
            "J. Morita volume pixel data size does not match its header".to_string(),
        ));
    }

    let spacing = [
        extract_xml_float_attr(&xml_str, "tfXGridSize", DEFAULT_PIXEL_SPACING),
        extract_xml_float_attr(&xml_str, "tfYGridSize", DEFAULT_PIXEL_SPACING),
        extract_xml_float_attr(&xml_str, "tfZGridSize", DEFAULT_PIXEL_SPACING),
    ];
    let mut origin = [
        x_min as f64 * spacing[0],
        y_min as f64 * spacing[1],
        z_min as f64 * spacing[2],
    ];
    let turned = dims[0] == dims[1]
        && (spacing[0] - spacing[1]).abs() < 1e-9
        && xml_float(&xml_str, "tfInitialAngleInRadian")
            .is_some_and(|angle| (angle - KNOWN_START_ANGLE).abs() < 1e-3);
    if turned {
        // The same square field about the same middle, along the body's own axes.
        let half = (dims[0] - 1) as f64 / 2.0 * spacing[0];
        let middle = [origin[0] + half, origin[1] + half];
        for (axis, row) in STORED_TURN.iter().enumerate() {
            origin[axis] = row[0] * middle[0] + row[1] * middle[1] - half;
        }
    }
    let grey = xml_float(&xml_str, "MinValue")
        .zip(xml_float(&xml_str, "MaxValue"))
        .filter(|(low, high)| high > low)
        .map(|(low, high)| {
            let slope = EXPORT_SCALE * (high - low) / 65534.0;
            [slope, EXPORT_SCALE * low + 32767.0 * slope]
        });

    let resolved_study = study_path.unwrap_or_else(|| file_path.parent().unwrap_or(Path::new(".")));
    let filename = file_path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "volume.vol".to_string());

    Ok(MoritaVolumeHeader {
        file_path: file_path.to_path_buf(),
        series_uid: morita_volume_uid(file_path, resolved_study, turned),
        dimensions: dims,
        spacing,
        origin,
        data_offset,
        num_slices: dims[2],
        description: format!("J. Morita CBCT ({filename})"),
        grey,
        turned,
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
        loaded.normalized(),
        loaded.dims,
        loaded.spacing,
        loaded.origin,
    ))
}

pub struct CalibratedMoritaVolume {
    /// Voxels in the scanner's own values, z fastest, nothing cut off. Outside the field of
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

impl CalibratedMoritaVolume {
    pub fn normalized(&self) -> Vec<f32> {
        let (low, span) = (
            self.native_low as f32,
            (self.native_high - self.native_low) as f32,
        );
        self.native
            .iter()
            .map(|v| ((v - low) / span).clamp(0.0, 1.0))
            .collect()
    }
}

/// The columns around a place between them and their weights, for a picture that is turned.
/// Cubic, because averaging neighbours would blur a root canal that is two voxels wide.
fn columns_around(place: [f64; 2], size: usize) -> Option<[([usize; 2], f32); 16]> {
    let base = place.map(f64::floor);
    let inside = |v: f64| v >= 1.0 && v + 2.0 <= (size - 1) as f64;
    if !(inside(base[0]) && inside(base[1])) {
        return None;
    }
    let weights = |t: f64| {
        [
            ((-0.5 * t + 1.0) * t - 0.5) * t,
            (1.5 * t - 2.5) * t * t + 1.0,
            ((-1.5 * t + 2.0) * t + 0.5) * t,
            (0.5 * t - 0.5) * t * t,
        ]
    };
    let (wx, wy) = (weights(place[0] - base[0]), weights(place[1] - base[1]));
    Some(std::array::from_fn(|i| {
        let (a, b) = (i / 4, i % 4);
        (
            [base[0] as usize + a - 1, base[1] as usize + b - 1],
            (wx[a] * wy[b]) as f32,
        )
    }))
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

    let [slope, intercept] = header.grey.unwrap_or([1.0, 0.0]).map(|v| v as f32);
    let grey = |stored: f32| stored * slope + intercept;

    let sample_stride = stride.max(4);
    let mut valid_samples = Vec::new();
    for x in (0..nx).step_by(sample_stride) {
        for y in (0..ny).step_by(sample_stride) {
            for z in (0..nz).step_by(sample_stride) {
                let v = read_i16(x, y, z);
                if v != JM_VOLUME_BACKGROUND {
                    valid_samples.push(grey(f32::from(v)));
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
                        valid_samples.push(grey(f32::from(v)));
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
    let half = (nx - 1) as f64 / 2.0;
    // Where a column of the result is found in the file.
    let place = |x: usize, y: usize| {
        let (dx, dy) = (x as f64 - half, y as f64 - half);
        STORED_TURN.map(|row| row[0] * dx + row[1] * dy + half)
    };
    let mut native = vec![0.0f32; out_x * out_y * out_z];
    let lowest = native
        .par_chunks_mut(out_y * out_z)
        .enumerate()
        .map(|(ix, sheet)| {
            let mut lowest = f32::INFINITY;
            for (iy, column) in sheet.chunks_mut(out_z).enumerate() {
                let (x, y) = (ix * stride, iy * stride);
                let at = if header.turned {
                    place(x, y)
                } else {
                    [x as f64, y as f64]
                };
                let around = header.turned.then(|| columns_around(at, nx)).flatten();
                let nearest = at.map(f64::round);
                let within = nearest
                    .iter()
                    .zip([nx, ny])
                    .all(|(v, size)| *v >= 0.0 && *v < size as f64);
                for (iz, voxel) in column.iter_mut().enumerate() {
                    let z = iz * stride;
                    let own = if within {
                        read_i16(nearest[0] as usize, nearest[1] as usize, z)
                    } else {
                        JM_VOLUME_BACKGROUND
                    };
                    if own == JM_VOLUME_BACKGROUND {
                        *voxel = f32::NAN;
                        continue;
                    }
                    let mut value = f32::from(own);
                    if let Some(columns) = &around {
                        let mut sum = 0.0;
                        let mut whole = true;
                        for ([cx, cy], weight) in columns {
                            let v = read_i16(*cx, *cy, z);
                            whole &= v != JM_VOLUME_BACKGROUND;
                            sum += f32::from(v) * weight;
                        }
                        if whole {
                            value = sum;
                        }
                    }
                    *voxel = grey(value);
                    lowest = lowest.min(*voxel);
                }
            }
            lowest
        })
        .reduce(|| f32::INFINITY, f32::min);
    native
        .par_iter_mut()
        .filter(|v| v.is_nan())
        .for_each(|v| *v = lowest);

    let eff_spacing = [
        header.spacing[0] * stride as f64,
        header.spacing[1] * stride as f64,
        header.spacing[2] * stride as f64,
    ];

    Ok(CalibratedMoritaVolume {
        native,
        dims: [out_x, out_y, out_z],
        spacing: eff_spacing,
        origin: header.origin,
        native_low: low as f64,
        native_high: high as f64,
        native_samples: valid_samples,
    })
}
