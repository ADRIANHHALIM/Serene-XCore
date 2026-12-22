use std::path::Path;

use xcore_imaging::dicom::scan_study_directory;
use xcore_imaging::scalar_stats::{
    compute_scalar_stats, compute_scalar_stats_from_normalized_samples, ScalarStatsContext,
};
use xcore_imaging::types::SeriesClassification;
use xcore_imaging::vti::{
    convert_series_to_vti, hu_to_normalized, write_volume_cache_with_stats, QualityPreset,
    VolumeCacheMeta,
};

struct Lcg(u64);

impl Lcg {
    fn next_unit(&mut self) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((self.0 >> 11) as f64 + 1.0) / ((1u64 << 53) as f64 + 1.0)
    }

    fn gaussian(&mut self, mean: f64, sigma: f64) -> f32 {
        let (u1, u2) = (self.next_unit(), self.next_unit());
        let z = (-2.0 * u1.ln()).sqrt() * (std::f64::consts::TAU * u2).cos();
        (mean + sigma * z) as f32
    }
}

fn synth(classes: &[(f64, f64, f64)], total: usize, seed: u64) -> Vec<f32> {
    let mut rng = Lcg(seed);
    let mut out = Vec::with_capacity(total);
    for &(share, mean, sigma) in classes {
        for _ in 0..(share * total as f64) as usize {
            out.push(rng.gaussian(mean, sigma));
        }
    }
    out
}

fn ctx(norm_low: f64, norm_high: f64) -> ScalarStatsContext {
    ScalarStatsContext {
        spacing: [0.25; 3],
        dicom_window_center: None,
        dicom_window_width: None,
        norm_low,
        norm_high,
    }
}

#[test]
fn true_hu_ct_is_detected_and_uses_standard_bone_thresholds() {
    let values = synth(
        &[
            (0.35, -1000.0, 15.0),
            (0.40, 40.0, 40.0),
            (0.15, 700.0, 200.0),
            (0.10, 1800.0, 300.0),
        ],
        400_000,
        7,
    );
    let stats = compute_scalar_stats(&values, ctx(-1000.0, 3000.0)).unwrap();

    assert!(stats.is_true_hu);
    assert!(stats.scalar_min <= -900.0 && stats.scalar_max >= 2000.0);
    assert!(stats.p05 < stats.p50 && stats.p50 < stats.p95 && stats.p95 <= stats.p995);
    assert!((350.0..=450.0).contains(&stats.suggested_bone_threshold));
    assert!((1400.0..=1800.0).contains(&stats.suggested_enamel_threshold));
    let expected_norm = hu_to_normalized(stats.suggested_bone_threshold as f32) as f64;
    assert!((stats.suggested_bone_threshold_norm - expected_norm).abs() < 1e-6);
}

#[test]
fn true_hu_with_fov_padding_is_still_detected() {
    let mut values = synth(
        &[
            (0.30, -1000.0, 15.0),
            (0.35, 40.0, 40.0),
            (0.12, 700.0, 200.0),
            (0.08, 1800.0, 300.0),
        ],
        300_000,
        11,
    );
    values.extend(std::iter::repeat(-3024.0).take(100_000));
    let stats = compute_scalar_stats(&values, ctx(-1000.0, 3000.0)).unwrap();

    assert!(stats.is_true_hu);
    assert_eq!(stats.scalar_min, -3024.0);
    assert!((350.0..=450.0).contains(&stats.suggested_bone_threshold));
}

#[test]
fn pseudo_hu_cbct_adapts_thresholds_to_the_actual_distribution() {
    let values = synth(
        &[
            (0.40, 200.0, 60.0),
            (0.30, 900.0, 120.0),
            (0.15, 1800.0, 250.0),
            (0.10, 2800.0, 300.0),
            (0.05, 3800.0, 250.0),
        ],
        400_000,
        23,
    );
    let mut context = ctx(-1000.0, 3000.0);
    context.dicom_window_center = Some(1700.99);
    context.dicom_window_width = Some(3400.0);
    let stats = compute_scalar_stats(&values, context).unwrap();

    assert!(!stats.is_true_hu);
    assert!(stats.scalar_min >= -100.0);
    assert!(
        (1100.0..=2300.0).contains(&stats.suggested_bone_threshold),
        "bone {}",
        stats.suggested_bone_threshold
    );
    assert!(stats.suggested_enamel_threshold > stats.suggested_bone_threshold);
    assert!(stats.suggested_enamel_threshold <= stats.p995);
    assert_eq!(stats.dicom_window_center, Some(1700.99));
}

#[test]
fn empty_and_non_finite_input_yield_no_stats() {
    assert!(compute_scalar_stats(&[], ctx(0.0, 1.0)).is_none());
    assert!(compute_scalar_stats(&[f32::NAN, f32::INFINITY], ctx(0.0, 1.0)).is_none());
}

#[test]
fn legacy_cache_fallback_reconstructs_native_scale_from_normalized_samples() {
    let hu = synth(
        &[
            (0.4, -1000.0, 10.0),
            (0.4, 50.0, 40.0),
            (0.2, 1200.0, 300.0),
        ],
        200_000,
        3,
    );
    let normalized: Vec<f32> = hu.iter().map(|&v| hu_to_normalized(v)).collect();
    let stats =
        compute_scalar_stats_from_normalized_samples(&normalized, -1000.0, 3000.0, [0.3; 3])
            .unwrap();
    assert!(stats.is_true_hu);
    assert_eq!(stats.spacing, [0.3; 3]);
    assert!((350.0..=450.0).contains(&stats.suggested_bone_threshold));
}

#[test]
fn legacy_meta_json_without_stats_still_deserializes() {
    let legacy = r#"{
        "dimensions": [2, 2, 2],
        "spacing": [0.5, 0.5, 0.5],
        "origin": [0.0, 0.0, 0.0],
        "hu_min": -1000.0,
        "hu_max": 3000.0,
        "raw_file": "volume_a.raw",
        "vti_file": "volume_a.vti"
    }"#;
    let meta: VolumeCacheMeta = serde_json::from_str(legacy).unwrap();
    assert!(meta.scalar_stats.is_none());
    let round_trip = serde_json::to_string(&meta).unwrap();
    assert!(!round_trip.contains("scalar_stats"));
}

#[test]
fn volume_cache_persists_scalar_stats_in_meta_sidecar() {
    let dir = std::env::temp_dir().join(format!("xcore-stats-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let voxels = vec![hu_to_normalized(-1000.0), hu_to_normalized(500.0)];
    let stats = compute_scalar_stats(&[-1000.0, 500.0], ctx(-1000.0, 3000.0)).unwrap();
    let (_, meta_path) = write_volume_cache_with_stats(
        &dir,
        "s",
        &voxels,
        [2, 1, 1],
        [0.5; 3],
        [0.0; 3],
        Some(stats.clone()),
    )
    .unwrap();
    let meta: VolumeCacheMeta = serde_json::from_slice(&std::fs::read(meta_path).unwrap()).unwrap();
    let stored = meta.scalar_stats.expect("stats persisted in sidecar");
    assert!((stored.suggested_bone_threshold - stats.suggested_bone_threshold).abs() < 1e-6);
    assert!((stored.p50 - stats.p50).abs() < 1e-6);
    assert_eq!(stored.is_true_hu, stats.is_true_hu);
    assert_eq!(stored.spacing, stats.spacing);
    std::fs::remove_dir_all(dir).ok();
}

/// Non-destructive inspection of the real J. Morita export; skipped when absent.
#[test]
fn rsgm_p0193_export_reports_pseudo_hu_stats_when_available() {
    let dir = Path::new("/Users/adrianhalim/Downloads/RSGM_P0193");
    if !dir.is_dir() {
        return;
    }
    let scanned = scan_study_directory(dir).unwrap();
    let series = scanned
        .series
        .iter()
        .find(|s| s.classification == SeriesClassification::ThreeD)
        .unwrap();
    let tmp = std::env::temp_dir().join(format!("xcore-rsgm-{}", std::process::id()));
    std::fs::create_dir_all(&tmp).unwrap();
    let converted =
        convert_series_to_vti(&tmp, series, QualityPreset::Standard, |_, _| {}).unwrap();
    let vti_bytes = std::fs::metadata(&converted.vti_path).unwrap().len();
    let raw_bytes = std::fs::metadata(&converted.raw_path).unwrap().len();
    let meta: VolumeCacheMeta =
        serde_json::from_slice(&std::fs::read(&converted.meta_path).unwrap()).unwrap();
    std::fs::remove_dir_all(&tmp).ok();

    let stats = meta
        .scalar_stats
        .expect("conversion must record scalar stats");
    println!(
        "RSGM_P0193 cache sizes: vti={:.2} MB ({} B), raw={:.2} MB ({} B)",
        vti_bytes as f64 / 1_048_576.0,
        vti_bytes,
        raw_bytes as f64 / 1_048_576.0,
        raw_bytes
    );
    assert_eq!(raw_bytes, (401 * 401 * 401 * 2) as u64);
    assert!(
        vti_bytes <= 25 * 1024 * 1024,
        "Standard 256^3 POT .vti should stay <= 25 MB, got {vti_bytes} B"
    );
    assert!(!stats.is_true_hu);
    assert_eq!(stats.spacing, [0.25; 3]);
    assert!(stats.dicom_window_center.is_some());
    assert!(stats.suggested_bone_threshold > stats.p75);
    assert!(stats.suggested_enamel_threshold > stats.suggested_bone_threshold);
}
