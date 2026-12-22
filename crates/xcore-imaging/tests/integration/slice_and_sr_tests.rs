use std::fs;
use std::path::{Path, PathBuf};

use dicom_core::value::DataSetSequence;
use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::{tags, uids};
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use uuid::Uuid;
use xcore_domain::models::SliceAxis;
use xcore_imaging::mmap_slice::{MmapVolume, NormalizedRoi, WindowLevel};
use xcore_imaging::scalar_stats::VolumeScalarStats;
use xcore_imaging::sr::extract_structured_reports;
use xcore_imaging::vti::{hu_to_normalized, write_volume_cache};

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("xcore-{prefix}-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn write_synthetic_sr(path: &Path) {
    let mut obj = InMemDicomObject::new_empty();
    obj.put(DataElement::new(
        tags::SERIES_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from("1.2.3.sr"),
    ));
    obj.put(DataElement::new(
        tags::SOP_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from("1.2.3.sr.1"),
    ));
    obj.put(DataElement::new(
        tags::SOP_CLASS_UID,
        VR::UI,
        PrimitiveValue::from(uids::BASIC_TEXT_SR_STORAGE),
    ));
    obj.put(DataElement::new(
        tags::MODALITY,
        VR::CS,
        PrimitiveValue::from("SR"),
    ));
    obj.put(DataElement::new(
        tags::MANUFACTURER,
        VR::LO,
        PrimitiveValue::from("J. Morita Mfg. Corp."),
    ));

    // TEXT finding item
    let mut concept_finding = InMemDicomObject::new_empty();
    concept_finding.put(DataElement::new(
        tags::CODE_MEANING,
        VR::LO,
        PrimitiveValue::from("Clinical Finding"),
    ));
    let mut text_item = InMemDicomObject::new_empty();
    text_item.put(DataElement::new(
        tags::VALUE_TYPE,
        VR::CS,
        PrimitiveValue::from("TEXT"),
    ));
    text_item.put(DataElement::new(
        tags::CONCEPT_NAME_CODE_SEQUENCE,
        VR::SQ,
        DataSetSequence::from(vec![concept_finding]),
    ));
    text_item.put(DataElement::new(
        tags::TEXT_VALUE,
        VR::UT,
        PrimitiveValue::from("Periapical radiolucency at tooth 36"),
    ));

    // NUM measurement item
    let mut concept_len = InMemDicomObject::new_empty();
    concept_len.put(DataElement::new(
        tags::CODE_MEANING,
        VR::LO,
        PrimitiveValue::from("Canal Length"),
    ));
    let mut unit_mm = InMemDicomObject::new_empty();
    unit_mm.put(DataElement::new(
        tags::CODE_MEANING,
        VR::LO,
        PrimitiveValue::from("mm"),
    ));
    let mut mv = InMemDicomObject::new_empty();
    mv.put(DataElement::new(
        tags::NUMERIC_VALUE,
        VR::DS,
        PrimitiveValue::from("11.4"),
    ));
    mv.put(DataElement::new(
        tags::MEASUREMENT_UNITS_CODE_SEQUENCE,
        VR::SQ,
        DataSetSequence::from(vec![unit_mm]),
    ));
    let mut num_item = InMemDicomObject::new_empty();
    num_item.put(DataElement::new(
        tags::VALUE_TYPE,
        VR::CS,
        PrimitiveValue::from("NUM"),
    ));
    num_item.put(DataElement::new(
        tags::CONCEPT_NAME_CODE_SEQUENCE,
        VR::SQ,
        DataSetSequence::from(vec![concept_len]),
    ));
    num_item.put(DataElement::new(
        tags::MEASURED_VALUE_SEQUENCE,
        VR::SQ,
        DataSetSequence::from(vec![mv]),
    ));

    obj.put(DataElement::new(
        tags::CONTENT_SEQUENCE,
        VR::SQ,
        DataSetSequence::from(vec![text_item, num_item]),
    ));

    obj.with_meta(
        FileMetaTableBuilder::new()
            .transfer_syntax(uids::EXPLICIT_VR_LITTLE_ENDIAN)
            .media_storage_sop_class_uid(uids::BASIC_TEXT_SR_STORAGE)
            .media_storage_sop_instance_uid("1.2.3.sr.1"),
    )
    .unwrap()
    .write_to_file(path)
    .unwrap();
}

#[test]
fn mmap_volume_slices_all_axes_preview_png_and_bone_density_histogram() {
    let tmp = TempDir::new("mmap-slice");
    let dims = [4, 3, 2]; // 24 voxels
    let mut voxels = vec![0.0f32; 24];
    // Populate distinct HU bands: 6 air (-1000), 6 D4 (250), 4 D3 (500), 4 D2 (1000), 4 D1 (1500)
    for i in 0..6 {
        voxels[i] = hu_to_normalized(-1000.0);
    }
    for i in 6..12 {
        voxels[i] = hu_to_normalized(250.0);
    }
    for i in 12..16 {
        voxels[i] = hu_to_normalized(500.0);
    }
    for i in 16..20 {
        voxels[i] = hu_to_normalized(1000.0);
    }
    for i in 20..24 {
        voxels[i] = hu_to_normalized(1500.0);
    }

    let (_raw, meta_path) = write_volume_cache(
        tmp.path(),
        "test_series",
        &voxels,
        dims,
        [0.5, 0.5, 0.5],
        [0.0; 3],
    )
    .unwrap();
    let vol = MmapVolume::open(&meta_path).unwrap();

    // Axial JPEG (4x3)
    let axial_jpg = vol
        .render_slice_jpeg(SliceAxis::Axial, 0, WindowLevel::default())
        .unwrap();
    assert_eq!(&axial_jpg[0..2], &[0xFF, 0xD8]); // JPEG SOI magic

    // Coronal JPEG (4x2)
    let coronal_jpg = vol
        .render_slice_jpeg(SliceAxis::Coronal, 1, WindowLevel::default())
        .unwrap();
    assert_eq!(&coronal_jpg[0..2], &[0xFF, 0xD8]);

    // Sagittal JPEG (3x2)
    let sagittal_jpg = vol
        .render_slice_jpeg(SliceAxis::Sagittal, 2, WindowLevel::default())
        .unwrap();
    assert_eq!(&sagittal_jpg[0..2], &[0xFF, 0xD8]);

    // Out of bounds rejected
    assert!(vol
        .render_slice_jpeg(SliceAxis::Axial, 2, WindowLevel::default())
        .is_err());

    // Middle axial PNG preview
    let png = vol.render_middle_axial_preview_png().unwrap();
    assert_eq!(&png[0..8], &[137, 80, 78, 71, 13, 10, 26, 10]); // PNG signature

    // Misch D1-D4 bone density histogram (18 bone voxels out of 24)
    let hist = vol.compute_bone_density_histogram();
    assert_eq!(hist.density_voxel_count, 18);
    assert_eq!(hist.categories.len(), 4);
    assert_eq!(hist.categories[0].voxel_count, 4); // D1
    assert_eq!(hist.categories[1].voxel_count, 4); // D2
    assert_eq!(hist.categories[2].voxel_count, 4); // D3
    assert_eq!(hist.categories[3].voxel_count, 6); // D4
}

#[test]
fn dicom_sr_extractor_reads_findings_measurements_and_manufacturer() {
    let tmp = TempDir::new("dicom-sr");
    write_synthetic_sr(&tmp.path().join("report.dcm"));

    let sr = extract_structured_reports(tmp.path()).unwrap();
    assert!(sr.has_report);
    assert_eq!(sr.manufacturer.as_deref(), Some("J. Morita Mfg. Corp."));
    assert_eq!(sr.findings.len(), 1);
    assert_eq!(sr.findings[0].label, "Clinical Finding");
    assert!(sr.findings[0].text.contains("tooth 36"));
    assert_eq!(sr.measurements.len(), 1);
    assert_eq!(sr.measurements[0].label, "Canal Length");
    assert_eq!(sr.measurements[0].value, "11.4");
    assert_eq!(sr.measurements[0].unit.as_deref(), Some("mm"));
}

#[test]
fn bone_density_roi_subvolume_validation_and_cbct_relative_calibration() {
    let tmp = TempDir::new("mmap-roi-density");
    let dims = [4, 4, 4]; // 64 voxels, spacing 1.0mm -> 64 mm^3 = 0.064 mL
    let mut voxels = vec![0.0f32; 64];
    // Lower half (z = 0..2): D1 cortical (1600 HU)
    // Upper half (z = 2..4): D4 trabecular (250 HU)
    for z in 0..4 {
        for y in 0..4 {
            for x in 0..4 {
                let idx = x + 4 * (y + 4 * z);
                voxels[idx] = if z < 2 {
                    hu_to_normalized(1600.0)
                } else {
                    hu_to_normalized(250.0)
                };
            }
        }
    }

    let (_raw, meta_path) = write_volume_cache(
        tmp.path(),
        "roi_series",
        &voxels,
        dims,
        [1.0, 1.0, 1.0],
        [0.0; 3],
    )
    .unwrap();
    let vol = MmapVolume::open(&meta_path).unwrap();

    // Full volume in True-HU mode: 32 D1 + 32 D4
    let full = vol.compute_bone_density_histogram();
    assert_eq!(full.calibration_mode, "true_hu");
    assert!(full.calibration_note.is_none());
    assert_eq!(full.density_voxel_count, 64);
    assert_eq!(full.categories[0].voxel_count, 32); // D1
    assert_eq!(full.categories[3].voxel_count, 32); // D4
    assert_eq!(full.roi_dimensions_mm, [4.0, 4.0, 4.0]);

    // Lower Z-half ROI [0.0..0.5]: exclusively D1 (32 voxels)
    let lower_roi = NormalizedRoi {
        x_min: 0.0,
        x_max: 1.0,
        y_min: 0.0,
        y_max: 1.0,
        z_min: 0.0,
        z_max: 0.5,
    };
    let lower = vol
        .compute_bone_density_histogram_with_roi(Some(lower_roi), None)
        .unwrap();
    assert_eq!(lower.density_voxel_count, 32);
    assert_eq!(lower.categories[0].voxel_count, 32);
    assert_eq!(lower.categories[3].voxel_count, 0);
    assert_eq!(lower.roi_dimensions_mm, [4.0, 4.0, 2.0]);
    assert!((lower.roi_volume_ml - 0.032).abs() < 1e-6);

    // Inverted and non-finite ROIs rejected
    let inverted = NormalizedRoi {
        x_min: 0.8,
        x_max: 0.2,
        y_min: 0.0,
        y_max: 1.0,
        z_min: 0.0,
        z_max: 1.0,
    };
    assert!(vol
        .compute_bone_density_histogram_with_roi(Some(inverted), None)
        .is_err());

    let nan_roi = NormalizedRoi {
        x_min: f64::NAN,
        x_max: 1.0,
        y_min: 0.0,
        y_max: 1.0,
        z_min: 0.0,
        z_max: 1.0,
    };
    assert!(vol
        .compute_bone_density_histogram_with_roi(Some(nan_roi), None)
        .is_err());

    // Pseudo-HU CBCT calibration (modeled on J. Morita RSGM_P0193: [0..2475])
    let mut cbct_voxels = vec![0.0f32; 64];
    let norm = |native: f32| (native / 2475.0).clamp(0.0, 1.0);
    for (i, slot) in cbct_voxels.iter_mut().enumerate() {
        *slot = match i % 5 {
            0 => norm(80.0),   // air / soft tissue (below D4)
            1 => norm(420.0),  // D4 trabecular
            2 => norm(720.0),  // D3 adequate
            3 => norm(1080.0), // D2 good bone
            _ => norm(1480.0), // D1 dense cortical
        };
    }
    let (_raw2, cbct_meta_path) = write_volume_cache(
        tmp.path(),
        "cbct_series",
        &cbct_voxels,
        dims,
        [0.4, 0.4, 0.4],
        [0.0; 3],
    )
    .unwrap();
    let cbct_vol = MmapVolume::open(&cbct_meta_path).unwrap();
    let cbct_stats = VolumeScalarStats {
        scalar_min: 0.0,
        scalar_max: 2475.0,
        p05: 0.0,
        p10: 0.0,
        p25: 50.0,
        p50: 155.0,
        p75: 320.0,
        p85: 551.0,
        p90: 710.0,
        p95: 896.0,
        p98: 1280.0,
        p99: 1559.0,
        p995: 1850.0,
        spacing: [0.4, 0.4, 0.4],
        dicom_window_center: Some(1701.0),
        dicom_window_width: Some(3402.0),
        is_true_hu: false,
        suggested_bone_threshold: 551.0,
        suggested_enamel_threshold: 1559.0,
        norm_low: 0.0,
        norm_high: 2475.0,
        suggested_bone_threshold_norm: 551.0 / 2475.0,
        suggested_enamel_threshold_norm: 1559.0 / 2475.0,
    };

    let cbct_hist = cbct_vol
        .compute_bone_density_histogram_with_roi(None, Some(&cbct_stats))
        .unwrap();
    assert_eq!(cbct_hist.calibration_mode, "cbct_relative");
    assert!(cbct_hist
        .calibration_note
        .as_deref()
        .unwrap_or("")
        .contains("not absolute CT Hounsfield Units"));
    assert!(cbct_hist.thresholds_used.d4_min < cbct_hist.thresholds_used.d3_min);
    assert!(cbct_hist.thresholds_used.d3_min < cbct_hist.thresholds_used.d2_min);
    assert!(cbct_hist.thresholds_used.d2_min < cbct_hist.thresholds_used.d1_min);
    assert!(cbct_hist.categories[0].voxel_count > 0, "D1 populated");
    assert!(cbct_hist.categories[1].voxel_count > 0, "D2 populated");
    assert!(cbct_hist.categories[2].voxel_count > 0, "D3 populated");
    assert!(cbct_hist.categories[3].voxel_count > 0, "D4 populated");
}
