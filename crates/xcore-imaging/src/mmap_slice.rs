use std::fs::{self, File};
use std::io::Cursor;
use std::path::Path;

use dicom_dictionary_std::tags;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::{ColorType, ImageEncoder};
use memmap2::Mmap;
use serde::{Deserialize, Serialize};
use xcore_domain::models::SliceAxis;

use crate::dicom::{open_dicom_robust, rescale_of};
use crate::error::ImagingError;
use crate::scalar_stats::{compute_scalar_stats_from_normalized_samples, VolumeScalarStats};
use crate::storage_io::read_bytes_transparent;
use crate::vti::{
    decode_dicom_frame, normalized_to_hu, sidecar_sibling, write_volume_meta, VolumeCacheMeta,
    RAW_DTYPE_U16,
};

#[derive(Debug, Clone, Copy)]
pub struct WindowLevel {
    pub center: f32,
    pub width: f32,
}

impl Default for WindowLevel {
    fn default() -> Self {
        Self {
            center: 0.5,
            width: 1.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct NormalizedRoi {
    pub x_min: f64,
    pub x_max: f64,
    pub y_min: f64,
    pub y_max: f64,
    pub z_min: f64,
    pub z_max: f64,
}

impl NormalizedRoi {
    pub const fn full() -> Self {
        Self {
            x_min: 0.0,
            x_max: 1.0,
            y_min: 0.0,
            y_max: 1.0,
            z_min: 0.0,
            z_max: 1.0,
        }
    }

    pub fn from_optional_bounds(
        x_min: Option<f64>,
        x_max: Option<f64>,
        y_min: Option<f64>,
        y_max: Option<f64>,
        z_min: Option<f64>,
        z_max: Option<f64>,
    ) -> Result<Option<Self>, ImagingError> {
        if x_min.is_none()
            && x_max.is_none()
            && y_min.is_none()
            && y_max.is_none()
            && z_min.is_none()
            && z_max.is_none()
        {
            return Ok(None);
        }
        let raw = Self {
            x_min: x_min.unwrap_or(0.0),
            x_max: x_max.unwrap_or(1.0),
            y_min: y_min.unwrap_or(0.0),
            y_max: y_max.unwrap_or(1.0),
            z_min: z_min.unwrap_or(0.0),
            z_max: z_max.unwrap_or(1.0),
        };
        Ok(Some(raw.sanitized()?))
    }

    pub fn sanitized(self) -> Result<Self, ImagingError> {
        let vals = [
            self.x_min, self.x_max, self.y_min, self.y_max, self.z_min, self.z_max,
        ];
        if vals.iter().any(|v| !v.is_finite()) {
            return Err(ImagingError::InvalidInput(
                "ROI bounds must be finite numbers in [0.0, 1.0]".to_string(),
            ));
        }
        let out = Self {
            x_min: self.x_min.clamp(0.0, 1.0),
            x_max: self.x_max.clamp(0.0, 1.0),
            y_min: self.y_min.clamp(0.0, 1.0),
            y_max: self.y_max.clamp(0.0, 1.0),
            z_min: self.z_min.clamp(0.0, 1.0),
            z_max: self.z_max.clamp(0.0, 1.0),
        };
        if out.x_min >= out.x_max || out.y_min >= out.y_max || out.z_min >= out.z_max {
            return Err(ImagingError::InvalidInput(
                "ROI bounds require min < max on all axes (x, y, z)".to_string(),
            ));
        }
        Ok(out)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct DensityThresholds {
    pub d4_min: f64,
    pub d3_min: f64,
    pub d2_min: f64,
    pub d1_min: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DensityCategory {
    pub code: String,
    pub label: String,
    pub voxel_count: u64,
    pub percentage: f64,
    pub volume_ml: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoneDensityHistogram {
    pub version: u32,
    pub calibration_mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub calibration_note: Option<String>,
    pub roi_normalized: NormalizedRoi,
    pub roi_dimensions_mm: [f64; 3],
    pub roi_volume_ml: f64,
    pub thresholds_used: DensityThresholds,
    pub d1_pct: f64,
    pub d2_pct: f64,
    pub d3_pct: f64,
    pub d4_pct: f64,
    pub density_voxel_count: u64,
    pub categories: Vec<DensityCategory>,
}

pub struct MmapVolume {
    mmap: Mmap,
    is_u16: bool,
    /// Turns a stored share into one of `hu_min..hu_max` (or of the statistics' own range),
    /// the scale that windows and thresholds of the server are given in.
    scale: f32,
    offset: f32,
    pub meta: VolumeCacheMeta,
}

impl MmapVolume {
    pub fn open(meta_path: &Path) -> Result<Self, ImagingError> {
        let meta_bytes = fs::read(meta_path)?;
        let meta: VolumeCacheMeta = serde_json::from_slice(&meta_bytes)
            .map_err(|e| ImagingError::InvalidInput(format!("Invalid volume meta JSON: {e}")))?;

        let raw_path = sidecar_sibling(meta_path, &meta.raw_file)?;
        let file = File::open(&raw_path)?;
        let is_u16 = meta.raw_dtype.as_deref() == Some(RAW_DTYPE_U16);
        let bytes_per_voxel = if is_u16 { 2 } else { 4 };
        let expected_bytes =
            meta.dimensions[0] * meta.dimensions[1] * meta.dimensions[2] * bytes_per_voxel;

        // SAFETY: The raw volume cache file is written atomically via temp-file rename
        // and treated as immutable read-only memory while mapped.
        let mmap = unsafe { Mmap::map(&file)? };
        if mmap.len() < expected_bytes {
            return Err(ImagingError::InvalidInput(format!(
                "Volume cache truncated: expected {expected_bytes} bytes, got {}",
                mmap.len()
            )));
        }

        let [low, high] = meta
            .scalar_stats
            .as_ref()
            .map_or([f64::from(meta.hu_min), f64::from(meta.hu_max)], |s| {
                [s.norm_low, s.norm_high]
            });
        let (scale, offset) = match meta.raw_range {
            Some([from, to]) if (high - low).abs() > f64::EPSILON => (
                ((to - from) / (high - low)) as f32,
                ((from - low) / (high - low)) as f32,
            ),
            _ => (1.0, 0.0),
        };
        Ok(Self {
            mmap,
            is_u16,
            scale,
            offset,
            meta,
        })
    }

    #[inline]
    fn voxel_at(&self, idx: usize) -> f32 {
        if self.is_u16 {
            let off = idx * 2;
            let raw = u16::from_le_bytes([self.mmap[off], self.mmap[off + 1]]);
            (raw as f32 / 65535.0) * self.scale + self.offset
        } else {
            let off = idx * 4;
            f32::from_le_bytes([
                self.mmap[off],
                self.mmap[off + 1],
                self.mmap[off + 2],
                self.mmap[off + 3],
            ])
        }
    }

    #[inline]
    fn voxel(&self, x: usize, y: usize, z: usize) -> f32 {
        let [nx, ny, _] = self.meta.dimensions;
        let idx = x + nx * (y + ny * z);
        self.voxel_at(idx)
    }

    /// Deterministic strided sample of the stored `[0, 1]` scalars (at most ~2M voxels).
    pub fn sample_normalized(&self) -> Vec<f32> {
        const MAX_SAMPLES: usize = 2_000_000;
        let total = self.meta.dimensions[0] * self.meta.dimensions[1] * self.meta.dimensions[2];
        let stride = total.div_ceil(MAX_SAMPLES).max(1);
        (0..total)
            .step_by(stride)
            .map(|idx| self.voxel_at(idx))
            .collect()
    }

    pub fn axis_len(&self, axis: SliceAxis) -> usize {
        let [nx, ny, nz] = self.meta.dimensions;
        match axis {
            SliceAxis::Axial => nz,
            SliceAxis::Coronal => ny,
            SliceAxis::Sagittal => nx,
        }
    }

    pub fn extract_slice_gray8(
        &self,
        axis: SliceAxis,
        index: usize,
        wl: WindowLevel,
    ) -> Result<(Vec<u8>, u32, u32), ImagingError> {
        let [nx, ny, nz] = self.meta.dimensions;
        let max_len = self.axis_len(axis);
        if index >= max_len {
            return Err(ImagingError::InvalidInput(format!(
                "Slice index {index} out of bounds for {:?} (max {})",
                axis,
                max_len.saturating_sub(1)
            )));
        }

        let width_f = wl.width.max(1e-4);
        let low = wl.center - width_f * 0.5;
        let map_u8 =
            |val: f32| -> u8 { (((val - low) / width_f).clamp(0.0, 1.0) * 255.0).round() as u8 };

        match axis {
            SliceAxis::Axial => {
                let mut pixels = Vec::with_capacity(nx * ny);
                for y in 0..ny {
                    for x in 0..nx {
                        pixels.push(map_u8(self.voxel(x, y, index)));
                    }
                }
                Ok((pixels, nx as u32, ny as u32))
            }
            SliceAxis::Coronal => {
                let mut pixels = Vec::with_capacity(nx * nz);
                for z_inv in 0..nz {
                    let z = nz - 1 - z_inv;
                    for x in 0..nx {
                        pixels.push(map_u8(self.voxel(x, index, z)));
                    }
                }
                Ok((pixels, nx as u32, nz as u32))
            }
            SliceAxis::Sagittal => {
                let mut pixels = Vec::with_capacity(ny * nz);
                for z_inv in 0..nz {
                    let z = nz - 1 - z_inv;
                    for y in 0..ny {
                        pixels.push(map_u8(self.voxel(index, y, z)));
                    }
                }
                Ok((pixels, ny as u32, nz as u32))
            }
        }
    }

    pub fn render_slice_jpeg(
        &self,
        axis: SliceAxis,
        index: usize,
        wl: WindowLevel,
    ) -> Result<Vec<u8>, ImagingError> {
        let (pixels, w, h) = self.extract_slice_gray8(axis, index, wl)?;
        let mut out = Vec::new();
        let mut encoder = JpegEncoder::new_with_quality(&mut out, 90);
        encoder
            .encode(&pixels, w, h, ColorType::L8.into())
            .map_err(|e| ImagingError::InvalidInput(format!("JPEG encode failed: {e}")))?;
        Ok(out)
    }

    pub fn render_middle_axial_preview_png(&self) -> Result<Vec<u8>, ImagingError> {
        let mid_z = self.meta.dimensions[2] / 2;
        let (pixels, w, h) =
            self.extract_slice_gray8(SliceAxis::Axial, mid_z, WindowLevel::default())?;
        let mut out = Cursor::new(Vec::new());
        let encoder = PngEncoder::new(&mut out);
        encoder
            .write_image(&pixels, w, h, ColorType::L8.into())
            .map_err(|e| ImagingError::InvalidInput(format!("PNG encode failed: {e}")))?;
        Ok(out.into_inner())
    }

    pub fn compute_bone_density_histogram(&self) -> BoneDensityHistogram {
        self.compute_bone_density_histogram_with_roi(None, self.meta.scalar_stats.as_ref())
            .expect("full-volume ROI is always valid")
    }

    pub fn compute_bone_density_histogram_with_roi(
        &self,
        roi: Option<NormalizedRoi>,
        scalar_stats: Option<&VolumeScalarStats>,
    ) -> Result<BoneDensityHistogram, ImagingError> {
        let roi = match roi {
            Some(r) => r.sanitized()?,
            None => NormalizedRoi::full(),
        };

        let [nx, ny, nz] = self.meta.dimensions;
        let axis_range = |min_f: f64, max_f: f64, dim: usize| -> (usize, usize) {
            if dim == 0 {
                return (0, 0);
            }
            let lo = ((min_f * dim as f64).floor() as usize).min(dim - 1);
            let hi = ((max_f * dim as f64).ceil() as usize).clamp(lo + 1, dim);
            (lo, hi)
        };
        let (x0, x1) = axis_range(roi.x_min, roi.x_max, nx);
        let (y0, y1) = axis_range(roi.y_min, roi.y_max, ny);
        let (z0, z1) = axis_range(roi.z_min, roi.z_max, nz);

        let is_cbct_relative = scalar_stats.is_some_and(|s| !s.is_true_hu);
        let (norm_low, norm_high) = match scalar_stats {
            Some(s) if (s.norm_high - s.norm_low).abs() > f64::EPSILON => (s.norm_low, s.norm_high),
            _ => (self.meta.hu_min as f64, self.meta.hu_max as f64),
        };
        let norm_span = norm_high - norm_low;

        let (calibration_mode, calibration_note, thresholds) = if is_cbct_relative {
            let s = scalar_stats.expect("checked above");
            let bone = s.suggested_bone_threshold;
            let enamel = s.suggested_enamel_threshold.max(bone + 4.0);
            let span = (enamel - bone).max(4.0);
            let d4_min = (bone - 0.25 * span)
                .max(s.p50 + 0.35 * (bone - s.p50).max(0.0))
                .min(bone - 1.0);
            let d3_min = bone;
            let d2_min = (bone + 0.38 * span)
                .min(enamel - 0.15 * span)
                .max(d3_min + 1.0);
            let d1_min = (bone + 0.72 * span).min(enamel).max(d2_min + 1.0);
            let round1 = |v: f64| (v * 10.0).round() / 10.0;
            (
                "cbct_relative".to_string(),
                Some(
                    "Relative CBCT grayscale density calibrated to study bone range; not absolute CT Hounsfield Units"
                        .to_string(),
                ),
                DensityThresholds {
                    d4_min: round1(d4_min),
                    d3_min: round1(d3_min),
                    d2_min: round1(d2_min),
                    d1_min: round1(d1_min),
                },
            )
        } else {
            (
                "true_hu".to_string(),
                None,
                DensityThresholds {
                    d4_min: 150.0,
                    d3_min: 350.0,
                    d2_min: 850.0,
                    d1_min: 1250.0,
                },
            )
        };

        let mut d1: u64 = 0;
        let mut d2: u64 = 0;
        let mut d3: u64 = 0;
        let mut d4: u64 = 0;

        for z in z0..z1 {
            let z_off = z * ny;
            for y in y0..y1 {
                let row_off = (z_off + y) * nx;
                for x in x0..x1 {
                    let norm = self.voxel_at(row_off + x);
                    let val = if scalar_stats.is_some() || norm_span.abs() > f64::EPSILON {
                        norm_low + (norm as f64) * norm_span
                    } else {
                        normalized_to_hu(norm) as f64
                    };
                    if val > thresholds.d1_min {
                        d1 += 1;
                    } else if val >= thresholds.d2_min {
                        d2 += 1;
                    } else if val >= thresholds.d3_min {
                        d3 += 1;
                    } else if val >= thresholds.d4_min {
                        d4 += 1;
                    }
                }
            }
        }

        let bone_total = d1 + d2 + d3 + d4;
        let pct = |count: u64| -> f64 {
            if bone_total == 0 {
                0.0
            } else {
                ((count as f64 / bone_total as f64) * 10000.0).round() / 100.0
            }
        };
        let voxel_vol_ml =
            (self.meta.spacing[0] * self.meta.spacing[1] * self.meta.spacing[2]) / 1000.0;
        let vol_ml =
            |count: u64| -> f64 { ((count as f64 * voxel_vol_ml) * 1000.0).round() / 1000.0 };

        let round2 = |v: f64| (v * 100.0).round() / 100.0;
        let dx_mm = (x1 - x0) as f64 * self.meta.spacing[0];
        let dy_mm = (y1 - y0) as f64 * self.meta.spacing[1];
        let dz_mm = (z1 - z0) as f64 * self.meta.spacing[2];
        let roi_volume_ml = (((dx_mm * dy_mm * dz_mm) / 1000.0) * 1000.0).round() / 1000.0;

        let unit = if is_cbct_relative { "CBCT" } else { "HU" };
        let fmt_t = |v: f64| format!("{}", v.round() as i64);

        let d1_pct = pct(d1);
        let d2_pct = pct(d2);
        let d3_pct = pct(d3);
        let d4_pct = pct(d4);

        Ok(BoneDensityHistogram {
            version: 2,
            calibration_mode,
            calibration_note,
            roi_normalized: roi,
            roi_dimensions_mm: [round2(dx_mm), round2(dy_mm), round2(dz_mm)],
            roi_volume_ml,
            thresholds_used: thresholds,
            d1_pct,
            d2_pct,
            d3_pct,
            d4_pct,
            density_voxel_count: bone_total,
            categories: vec![
                DensityCategory {
                    code: "D1".to_string(),
                    label: format!("Dense cortical (>{} {unit})", fmt_t(thresholds.d1_min)),
                    voxel_count: d1,
                    percentage: d1_pct,
                    volume_ml: vol_ml(d1),
                },
                DensityCategory {
                    code: "D2".to_string(),
                    label: format!(
                        "Good bone ({}-{} {unit})",
                        fmt_t(thresholds.d2_min),
                        fmt_t(thresholds.d1_min)
                    ),
                    voxel_count: d2,
                    percentage: d2_pct,
                    volume_ml: vol_ml(d2),
                },
                DensityCategory {
                    code: "D3".to_string(),
                    label: format!(
                        "Adequate bone ({}-{} {unit})",
                        fmt_t(thresholds.d3_min),
                        fmt_t(thresholds.d2_min)
                    ),
                    voxel_count: d3,
                    percentage: d3_pct,
                    volume_ml: vol_ml(d3),
                },
                DensityCategory {
                    code: "D4".to_string(),
                    label: format!(
                        "Poor density ({}-{} {unit})",
                        fmt_t(thresholds.d4_min),
                        fmt_t(thresholds.d3_min)
                    ),
                    voxel_count: d4,
                    percentage: d4_pct,
                    volume_ml: vol_ml(d4),
                },
            ],
        })
    }
}

fn parse_first_dicom_float(
    obj: &dicom_object::DefaultDicomObject,
    tag: dicom_core::Tag,
) -> Option<f32> {
    obj.element(tag)
        .ok()
        .and_then(|e| {
            e.to_float64().ok().or_else(|| {
                e.to_str()
                    .ok()?
                    .split('\\')
                    .next()?
                    .trim()
                    .parse::<f64>()
                    .ok()
            })
        })
        .filter(|v| v.is_finite())
        .map(|v| v as f32)
}

fn compute_robust_window(values: &[f32]) -> (f32, f32) {
    let mut finite: Vec<f32> = values.iter().copied().filter(|v| v.is_finite()).collect();
    if finite.is_empty() {
        return (0.0, 1.0);
    }
    finite.sort_by(|a, b| a.total_cmp(b));
    let n = finite.len();
    let p1 = finite[(n as f64 * 0.01) as usize];
    let p99 = finite[((n as f64 * 0.99) as usize).min(n - 1)];
    if (p99 - p1) > 1e-3 {
        return (p1, p99);
    }
    let min_v = finite[0];
    let max_v = finite[n - 1];
    if (max_v - min_v) > 1e-6 {
        (min_v, max_v)
    } else {
        (min_v, min_v + 1.0)
    }
}

pub fn render_2d_instance_png(path: &Path) -> Result<Vec<u8>, ImagingError> {
    render_2d_instance_png_with_options(path, None, None, None)
}

struct Radiograph {
    pixels: Vec<f32>,
    is_monochrome1: bool,
}

/// First sample of every pixel in the scanner's own values.
fn rescaled_pixels(
    obj: &dicom_object::DefaultDicomObject,
    decoded: crate::vti::DecodedDicomFrame,
    frame: u32,
) -> Result<Radiograph, ImagingError> {
    let (slope, intercept) = rescale_of(obj, frame as usize);
    let is_monochrome1 = obj
        .element(tags::PHOTOMETRIC_INTERPRETATION)
        .ok()
        .and_then(|e| e.to_str().ok())
        .is_some_and(|s| s.trim().eq_ignore_ascii_case("MONOCHROME1"));
    let expected = (decoded.cols as usize) * (decoded.rows as usize);
    let pixels: Vec<f32> = decoded
        .values
        .chunks_exact(usize::from(decoded.samples_per_pixel).max(1))
        .take(expected)
        .map(|sample| sample[0] * slope + intercept)
        .collect();
    if pixels.len() < expected {
        return Err(ImagingError::Dicom(
            "Decoded 2D DICOM pixel data shorter than Rows * Columns".to_string(),
        ));
    }
    Ok(Radiograph {
        pixels,
        is_monochrome1,
    })
}

/// The window stated in the file, when it overlaps what the image holds.
fn stated_or_robust_window(obj: &dicom_object::DefaultDicomObject, pixels: &[f32]) -> (f32, f32) {
    let robust = compute_robust_window(pixels);
    let stated = parse_first_dicom_float(obj, tags::WINDOW_CENTER)
        .zip(parse_first_dicom_float(obj, tags::WINDOW_WIDTH))
        .map(|(center, width)| (center - width * 0.5, center + width * 0.5));
    match stated {
        Some((low, high)) if high - low > 1.0 && high > robust.0 && low < robust.1 => (low, high),
        _ => robust,
    }
}

/// A radiograph at the depth it was stored in, for windowing and reading in the browser.
#[derive(Debug, Clone)]
pub struct SourceImage {
    pub width: usize,
    pub height: usize,
    /// Row-major grey values, bright = dense: `u8`, or little-endian `u16`.
    pub bytes: Vec<u8>,
    pub bytes_per_pixel: usize,
    /// Scanner values that the smallest and largest stored number stand for.
    pub value_range: [f64; 2],
    /// Window to open the image with, in scanner values.
    pub window: [f64; 2],
}

fn decode_picture(
    raw: Vec<u8>,
    format: image::ImageFormat,
) -> Result<Option<image::DynamicImage>, ImagingError> {
    if format == image::ImageFormat::Tiff {
        return crate::radiograph::decode_tiff(raw).map(Some);
    }
    Ok(image::load_from_memory_with_format(&raw, format).ok())
}

pub fn load_2d_source(
    path: &Path,
    frame_index: Option<usize>,
) -> Result<SourceImage, ImagingError> {
    if let Ok(raw) = read_bytes_transparent(path) {
        if let Ok(format) = image::guess_format(&raw) {
            if let Some(picture) = decode_picture(raw, format)? {
                return Ok(source_from_picture(&picture));
            }
        }
    }

    let obj = open_dicom_robust(path)?;
    let frames = obj
        .element(tags::NUMBER_OF_FRAMES)
        .ok()
        .and_then(|e| e.to_int::<usize>().ok())
        .filter(|&n| n > 0)
        .unwrap_or(1);
    let frame = frame_index.unwrap_or(0).min(frames - 1) as u32;
    let mut decoded = decode_dicom_frame(&obj, frame)?;
    let (width, height) = (decoded.cols as usize, decoded.rows as usize);
    if decoded.samples_per_pixel == 3 {
        decoded.values = decoded
            .values
            .chunks_exact(3)
            .map(|c| 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2])
            .collect();
        decoded.samples_per_pixel = 1;
    }
    let Radiograph {
        mut pixels,
        is_monochrome1,
    } = rescaled_pixels(&obj, decoded, frame)?;
    let (mut low, mut high) = pixels
        .iter()
        .filter(|v| v.is_finite())
        .fold((f32::INFINITY, f32::NEG_INFINITY), |(lo, hi), &v| {
            (lo.min(v), hi.max(v))
        });
    if low > high {
        (low, high) = (0.0, 1.0);
    }
    let mut window = stated_or_robust_window(&obj, &pixels);
    if is_monochrome1 {
        // Stored dark-for-dense: turn it over once, here, so nothing downstream has to know.
        for value in &mut pixels {
            *value = low + high - *value;
        }
        window = (low + high - window.1, low + high - window.0);
    }
    let span = (high - low).max(1e-6);
    let mut bytes = Vec::with_capacity(pixels.len() * 2);
    for value in &pixels {
        let stored = ((value - low) / span * 65535.0).round().clamp(0.0, 65535.0) as u16;
        bytes.extend_from_slice(&stored.to_le_bytes());
    }
    Ok(SourceImage {
        width,
        height,
        bytes,
        bytes_per_pixel: 2,
        value_range: [f64::from(low), f64::from(high)],
        window: [f64::from(window.0), f64::from(window.1)],
    })
}

fn source_from_picture(picture: &image::DynamicImage) -> SourceImage {
    let (width, height) = (picture.width() as usize, picture.height() as usize);
    let is_deep = matches!(
        picture.color(),
        ColorType::L16 | ColorType::La16 | ColorType::Rgb16 | ColorType::Rgba16
    );
    let (bytes, full) = if is_deep {
        let grey = picture.to_luma16();
        let bytes = grey.as_raw().iter().flat_map(|v| v.to_le_bytes()).collect();
        (bytes, 65535.0)
    } else {
        (picture.to_luma8().into_raw(), 255.0)
    };
    SourceImage {
        width,
        height,
        bytes,
        bytes_per_pixel: if is_deep { 2 } else { 1 },
        value_range: [0.0, full],
        window: [0.0, full],
    }
}

pub fn render_2d_instance_png_with_options(
    path: &Path,
    frame_index: Option<usize>,
    wc_override: Option<f32>,
    ww_override: Option<f32>,
) -> Result<Vec<u8>, ImagingError> {
    if let Ok(raw) = read_bytes_transparent(path) {
        if let Ok(fmt) = image::guess_format(&raw) {
            if matches!(fmt, image::ImageFormat::Png) {
                return Ok(raw);
            }
            if let Some(img) = decode_picture(raw, fmt)? {
                let mut cursor = Cursor::new(Vec::new());
                img.write_to(&mut cursor, image::ImageFormat::Png)
                    .map_err(|e| ImagingError::InvalidInput(format!("PNG encode failed: {e}")))?;
                return Ok(cursor.into_inner());
            }
        }
    }

    let obj = open_dicom_robust(path)?;
    let num_frames = obj
        .element(tags::NUMBER_OF_FRAMES)
        .ok()
        .and_then(|e| e.to_int::<usize>().ok())
        .filter(|&n| n > 0)
        .unwrap_or(1);
    let target_frame = frame_index.unwrap_or(0).min(num_frames.saturating_sub(1)) as u32;

    let decoded = decode_dicom_frame(&obj, target_frame)?;

    let cols = decoded.cols;
    let rows = decoded.rows;
    let samples_per_pixel = decoded.samples_per_pixel;
    if samples_per_pixel == 3 {
        let rgb: Vec<u8> = decoded
            .values
            .into_iter()
            .take((cols as usize) * (rows as usize) * 3)
            .map(|v| v.clamp(0.0, 255.0) as u8)
            .collect();
        let mut out = Vec::new();
        PngEncoder::new(&mut out)
            .write_image(&rgb, cols, rows, ColorType::Rgb8.into())
            .map_err(|e| ImagingError::InvalidInput(format!("PNG encode failed: {e}")))?;
        return Ok(out);
    }

    let Radiograph {
        pixels,
        is_monochrome1,
    } = rescaled_pixels(&obj, decoded, target_frame)?;
    let (low, high) = match (wc_override, ww_override) {
        (Some(wc), Some(ww)) if ww.is_finite() && ww > 0.0 && wc.is_finite() => {
            (wc - ww * 0.5, wc + ww * 0.5)
        }
        (Some(_), Some(_)) => compute_robust_window(&pixels),
        _ => stated_or_robust_window(&obj, &pixels),
    };

    let span = (high - low).max(1e-6);
    let mut luma = Vec::with_capacity(pixels.len());
    for &v in &pixels {
        let mut norm = (((v - low) / span) * 255.0).clamp(0.0, 255.0) as u8;
        if is_monochrome1 {
            norm = 255 - norm;
        }
        luma.push(norm);
    }

    let mut out = Vec::new();
    PngEncoder::new(&mut out)
        .write_image(&luma, cols, rows, ColorType::L8.into())
        .map_err(|e| ImagingError::InvalidInput(format!("PNG encode failed: {e}")))?;
    Ok(out)
}

/// Returns the calibration stats recorded at conversion time, or computes them from a
/// strided sample of the `.raw` cache for older volumes and persists them in the sidecar.
pub fn load_or_compute_scalar_stats(
    meta_path: &Path,
) -> Result<Option<VolumeScalarStats>, ImagingError> {
    let vol = MmapVolume::open(meta_path)?;
    if let Some(stats) = vol.meta.scalar_stats.clone() {
        return Ok(Some(stats));
    }
    let samples = vol.sample_normalized();
    let stats = compute_scalar_stats_from_normalized_samples(
        &samples,
        vol.meta.hu_min as f64,
        vol.meta.hu_max as f64,
        vol.meta.spacing,
    );
    if let Some(ref computed) = stats {
        let mut updated = vol.meta.clone();
        updated.scalar_stats = Some(computed.clone());
        write_volume_meta(meta_path, &updated)?;
    }
    Ok(stats)
}
