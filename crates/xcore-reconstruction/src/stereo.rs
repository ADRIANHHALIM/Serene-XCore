use std::io::Cursor;

use base64::{Engine, engine::general_purpose::STANDARD};
use image::{GrayImage, ImageFormat, ImageReader, Limits};
use serde::Deserialize;

const MAX_PIXELS: u32 = 1280 * 720;
const MAX_DISPARITY: usize = 63;
const RADIUS: usize = 2;
const SAMPLE_STEP: usize = 2;

#[derive(Deserialize)]
pub struct StereoPair {
    left_png: String,
    right_png: String,
    fx_px: f64,
    fy_px: f64,
    cx_px: f64,
    cy_px: f64,
    baseline_mm: f64,
}

fn decode_png(encoded: &str) -> Result<GrayImage, &'static str> {
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| "Images must be base64 PNGs")?;
    let reader = ImageReader::with_format(Cursor::new(&bytes), ImageFormat::Png);
    let (width, height) = reader
        .into_dimensions()
        .map_err(|_| "Could not read PNG dimensions")?;
    if width.saturating_mul(height) > MAX_PIXELS {
        return Err("Each image may have at most 921600 pixels");
    }

    let mut reader = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Png);
    let mut limits = Limits::default();
    limits.max_alloc = Some(16 * 1024 * 1024);
    reader.limits(limits);
    reader
        .decode()
        .map(|image| image.into_luma8())
        .map_err(|_| "Could not decode PNG within the image limits")
}

struct Match {
    best_cost: u32,
    second_cost: u32,
    disparity: usize,
}

fn disparity_map(left: &GrayImage, right: &GrayImage) -> Vec<(usize, usize, usize)> {
    let (width, height) = (left.width() as usize, left.height() as usize);
    let stride = width + 1;
    let mut integral = vec![0u32; stride * (height + 1)];
    // Keep the full search window in both images for all candidate disparities.
    let mut samples: Vec<_> = (RADIUS..height - RADIUS)
        .step_by(SAMPLE_STEP)
        .flat_map(|y| {
            (MAX_DISPARITY + RADIUS..width - RADIUS)
                .step_by(SAMPLE_STEP)
                .map(move |x| {
                    (
                        x,
                        y,
                        Match {
                            best_cost: u32::MAX,
                            second_cost: u32::MAX,
                            disparity: 0,
                        },
                    )
                })
        })
        .collect();

    let left = left.as_raw();
    let right = right.as_raw();

    for disparity in 0..=MAX_DISPARITY {
        for y in 0..height {
            let mut row_sum = 0;
            integral[(y + 1) * stride + disparity] = 0;
            for x in disparity..width {
                let offset = y * width + x;
                row_sum += u32::from(left[offset].abs_diff(right[offset - disparity]));
                let column = x + 1;
                integral[(y + 1) * stride + column] = integral[y * stride + column] + row_sum;
            }
        }

        for (x, y, best) in &mut samples {
            let (x, y) = (*x, *y);
            let top = (y - RADIUS) * stride;
            let bottom = (y + RADIUS + 1) * stride;
            let start = x - RADIUS;
            let end = x + RADIUS + 1;
            let cost = (integral[bottom + end] - integral[top + end])
                - (integral[bottom + start] - integral[top + start]);

            if cost < best.best_cost {
                best.second_cost = best.best_cost;
                best.best_cost = cost;
                best.disparity = disparity;
            } else if cost < best.second_cost {
                best.second_cost = cost;
            }
        }
    }

    samples
        .into_iter()
        .filter(|(_, _, best)| best.disparity > 0 && best.best_cost * 11 < best.second_cost * 10)
        .map(|(x, y, best)| (x, y, best.disparity))
        .collect()
}

pub fn reconstruct(input: StereoPair) -> Result<Vec<u8>, &'static str> {
    let left = decode_png(&input.left_png)?;
    let right = decode_png(&input.right_png)?;
    let (width, height) = left.dimensions();
    if left.dimensions() != right.dimensions() || width < 96 || height < 32 {
        return Err("Images must have matching dimensions of at least 96 by 32 pixels");
    }

    if !(1.0..=100_000.0).contains(&input.fx_px)
        || !(1.0..=100_000.0).contains(&input.fy_px)
        || !(0.0..=f64::from(width - 1)).contains(&input.cx_px)
        || !(0.0..=f64::from(height - 1)).contains(&input.cy_px)
        || !(0.01..=1000.0).contains(&input.baseline_mm)
    {
        return Err("Camera calibration values are out of range");
    }

    let matches = disparity_map(&left, &right);
    if matches.is_empty() {
        return Err("No usable disparity found for this stereo pair");
    }
    let mut ply = format!(
        "ply\nformat binary_little_endian 1.0\ncomment units millimeters\n\
         element vertex {}\nproperty float x\nproperty float y\nproperty float z\nend_header\n",
        matches.len()
    )
    .into_bytes();
    ply.reserve(matches.len() * 12);
    for (x, y, disparity) in matches {
        let z = input.fx_px * input.baseline_mm / disparity as f64;
        let x = (x as f64 - input.cx_px) * z / input.fx_px;
        let y = (y as f64 - input.cy_px) * z / input.fy_px;
        for coordinate in [x, y, z] {
            ply.extend_from_slice(&(coordinate as f32).to_le_bytes());
        }
    }
    Ok(ply)
}
