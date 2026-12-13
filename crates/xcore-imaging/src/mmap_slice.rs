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

use crate::dicom::open_dicom_robust;
use crate::error::ImagingError;
use crate::scalar_stats::{compute_scalar_stats_from_normalized_samples, VolumeScalarStats};
use crate::storage_io::read_bytes_transparent;
use crate::vti::{
    decode_dicom_frame, normalized_to_hu, write_volume_meta, VolumeCacheMeta, RAW_DTYPE_U16,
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
    pub meta: VolumeCacheMeta,
}

impl MmapVolume {
    pub fn open(meta_path: &Path) -> Result<Self, ImagingError> {
        let meta_bytes = fs::read(meta_path)?;
        let meta: VolumeCacheMeta = serde_json::from_slice(&meta_bytes)
            .map_err(|e| ImagingError::InvalidInput(format!("Invalid volume meta JSON: {e}")))?;

        let raw_path = meta_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join(&meta.raw_file);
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

        Ok(Self { mmap, is_u16, meta })
    }

    #[inline]
    fn voxel_at(&self, idx: usize) -> f32 {
        if self.is_u16 {
            let off = idx * 2;
            let raw = u16::from_le_bytes([self.mmap[off], self.mmap[off + 1]]);
            raw as f32 / 65535.0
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
        let map_u8 = |val: f32| -> u8 { (((val - low) / width_f).clamp(0.0, 1.0) * 255.0).round() as u8 };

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
        let total = self.meta.dimensions[0] * self.meta.dimensions[1] * self.meta.dimensions[2];
        let mut d1: u64 = 0;
        let mut d2: u64 = 0;
        let mut d3: u64 = 0;
        let mut d4: u64 = 0;

        for idx in 0..total {
            let norm = self.voxel_at(idx);
            let hu = normalized_to_hu(norm);
            if hu > 1250.0 {
                d1 += 1;
            } else if hu >= 850.0 {
                d2 += 1;
            } else if hu >= 350.0 {
                d3 += 1;
            } else if hu >= 150.0 {
                d4 += 1;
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
        let vol_ml = |count: u64| -> f64 { ((count as f64 * voxel_vol_ml) * 1000.0).round() / 1000.0 };

        let d1_pct = pct(d1);
        let d2_pct = pct(d2);
        let d3_pct = pct(d3);
        let d4_pct = pct(d4);

        BoneDensityHistogram {
            version: 1,
            d1_pct,
            d2_pct,
            d3_pct,
            d4_pct,
            density_voxel_count: bone_total,
            categories: vec![
                DensityCategory {
                    code: "D1".to_string(),
                    label: "Dense cortical (>1250 HU)".to_string(),
                    voxel_count: d1,
                    percentage: d1_pct,
                    volume_ml: vol_ml(d1),
                },
                DensityCategory {
                    code: "D2".to_string(),
                    label: "Good bone (850-1250 HU)".to_string(),
                    voxel_count: d2,
                    percentage: d2_pct,
                    volume_ml: vol_ml(d2),
                },
                DensityCategory {
                    code: "D3".to_string(),
                    label: "Adequate bone (350-850 HU)".to_string(),
                    voxel_count: d3,
                    percentage: d3_pct,
                    volume_ml: vol_ml(d3),
                },
                DensityCategory {
                    code: "D4".to_string(),
                    label: "Poor density (150-350 HU)".to_string(),
                    voxel_count: d4,
                    percentage: d4_pct,
                    volume_ml: vol_ml(d4),
                },
            ],
        }
    }
}

fn parse_first_dicom_float(obj: &dicom_object::DefaultDicomObject, tag: dicom_core::Tag) -> Option<f32> {
    obj.element(tag)
        .ok()
        .and_then(|e| {
            e.to_float64()
                .ok()
                .or_else(|| {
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
            if let Ok(img) = image::load_from_memory_with_format(&raw, fmt) {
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

    let slope = parse_first_dicom_float(&obj, tags::RESCALE_SLOPE)
        .filter(|&v| v != 0.0)
        .unwrap_or(1.0);
    let intercept = parse_first_dicom_float(&obj, tags::RESCALE_INTERCEPT).unwrap_or(0.0);
    let is_monochrome1 = obj
        .element(tags::PHOTOMETRIC_INTERPRETATION)
        .ok()
        .and_then(|e| e.to_str().ok())
        .map(|s| s.trim().eq_ignore_ascii_case("MONOCHROME1"))
        .unwrap_or(false);

    let expected = (cols as usize) * (rows as usize);
    let pixels: Vec<f32> = if samples_per_pixel == 1 {
        decoded
            .values
            .into_iter()
            .take(expected)
            .map(|v| v * slope + intercept)
            .collect()
    } else {
        decoded
            .values
            .chunks_exact(samples_per_pixel as usize)
            .take(expected)
            .map(|c| c[0] * slope + intercept)
            .collect()
    };

    if pixels.len() < expected {
        return Err(ImagingError::Dicom(
            "Decoded 2D DICOM pixel data shorter than Rows * Columns".to_string(),
        ));
    }

    let (p_low, p_high) = compute_robust_window(&pixels);
    let (low, high) = if let (Some(wc), Some(ww)) = (wc_override, ww_override) {
        if ww.is_finite() && ww > 0.0 && wc.is_finite() {
            (wc - ww * 0.5, wc + ww * 0.5)
        } else {
            (p_low, p_high)
        }
    } else if let (Some(wc), Some(ww)) = (
        parse_first_dicom_float(&obj, tags::WINDOW_CENTER),
        parse_first_dicom_float(&obj, tags::WINDOW_WIDTH),
    ) {
        let wl_low = wc - ww * 0.5;
        let wl_high = wc + ww * 0.5;
        // Use DICOM W/L only when it is valid and actually overlaps the pixel distribution
        if ww > 1.0 && wl_high > p_low && wl_low < p_high {
            (wl_low, wl_high)
        } else {
            (p_low, p_high)
        }
    } else {
        (p_low, p_high)
    };

    let span = (high - low).max(1e-6);
    let mut luma = Vec::with_capacity(expected);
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
