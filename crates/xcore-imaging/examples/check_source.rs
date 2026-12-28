//! Local QA on real exports. Never print source paths, study IDs or DICOM tags.
use std::{env, path::Path, time::Instant};

use sha2::{Digest, Sha256};
use xcore_imaging::{
    dicom::scan_study_directory,
    mmap_slice::{load_2d_source, render_2d_instance_png},
    morita::read_jm_volume_header,
};

fn check(mode: &str, path: &Path) -> Result<String, Box<dyn std::error::Error>> {
    match mode {
        "header" => {
            let reference = read_jm_volume_header(path, None)?;
            let mut times = [0; 5];
            for elapsed in &mut times {
                let start = Instant::now();
                let header = read_jm_volume_header(path, None)?;
                *elapsed = start.elapsed().as_micros();
                if header.dimensions != reference.dimensions
                    || header.spacing != reference.spacing
                    || header.data_offset != reference.data_offset
                {
                    return Err("unstable metadata".into());
                }
            }
            times.sort_unstable();
            let status = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
            let peak = status
                .lines()
                .find(|s| s.starts_with("VmHWM:"))
                .unwrap_or("");
            Ok(format!(
                "{:?} {:?} offset={} median_us={} {peak}",
                reference.dimensions, reference.spacing, reference.data_offset, times[2]
            ))
        }
        "picture" => {
            let image = load_2d_source(path, None)?;
            let png = render_2d_instance_png(path)?;
            let preview = image::load_from_memory_with_format(&png, image::ImageFormat::Png)?;
            if (preview.width() as usize, preview.height() as usize) != (image.width, image.height)
            {
                return Err("inconsistent dimensions".into());
            }
            Ok(format!(
                "{}x{} bpp={} sha256={:x}",
                image.width,
                image.height,
                image.bytes_per_pixel,
                Sha256::digest(image.bytes)
            ))
        }
        "study" => {
            let study = scan_study_directory(path)?;
            if study.series.is_empty() {
                return Err("empty study".into());
            }
            Ok(format!(
                "{:?}",
                study
                    .series
                    .iter()
                    .map(|s| (s.classification, s.num_slices, s.dimensions))
                    .collect::<Vec<_>>()
            ))
        }
        _ => Err("unknown mode".into()),
    }
}

fn main() -> std::process::ExitCode {
    let mut args = env::args_os().skip(1);
    let mode = args.next().unwrap_or_default();
    let mut paths = args.peekable();
    if paths.peek().is_none() || !matches!(mode.to_str(), Some("header" | "picture" | "study")) {
        eprintln!("check_source <header|picture|study> <path> ...");
        return std::process::ExitCode::FAILURE;
    }
    let mut status = std::process::ExitCode::SUCCESS;
    for (index, path) in paths.enumerate() {
        match check(&mode.to_string_lossy(), Path::new(&path)) {
            Ok(result) => println!("{} OK {result}", index + 1),
            Err(_) => {
                eprintln!("{} FAILED", index + 1);
                status = std::process::ExitCode::FAILURE;
            }
        }
    }
    status
}
