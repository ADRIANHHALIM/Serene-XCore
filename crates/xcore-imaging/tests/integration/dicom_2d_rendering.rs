use std::fs::{self, File};
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::tags;
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use dicom_transfer_syntax_registry::entries::IMPLICIT_VR_LITTLE_ENDIAN;
use image::{GrayImage, ImageFormat, Luma};
use xcore_imaging::dicom::{open_dicom_robust, scan_study_directory};
use xcore_imaging::mmap_slice::{load_2d_source, render_2d_instance_png};
use xcore_imaging::types::{SeriesClassification, SpacingSource};

struct TempDirGuard(PathBuf);

impl TempDirGuard {
    fn new(prefix: &str) -> Self {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "xcore_img_test_{prefix}_{}_{id}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn build_synthetic_dicom_dataset(
    modality: &str,
    series_uid: &str,
    sop_uid: &str,
    instance_number: i32,
    cols: u16,
    rows: u16,
    signed: bool,
    photometric: &str,
    wc: Option<f64>,
    ww: Option<f64>,
    pixels_i16: &[i16],
) -> InMemDicomObject {
    let mut obj = InMemDicomObject::new_empty();
    obj.put(DataElement::new(
        tags::MODALITY,
        VR::CS,
        PrimitiveValue::from(modality),
    ));
    obj.put(DataElement::new(
        tags::SOP_CLASS_UID,
        VR::UI,
        PrimitiveValue::from(if modality == "CT" {
            "1.2.840.10008.5.1.4.1.1.2"
        } else {
            "1.2.840.10008.5.1.4.1.1.1.1"
        }),
    ));
    obj.put(DataElement::new(
        tags::STUDY_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from("1.2.826.0.1.3680043.8.498.100"),
    ));
    obj.put(DataElement::new(
        tags::SERIES_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from(series_uid),
    ));
    obj.put(DataElement::new(
        tags::SOP_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from(sop_uid),
    ));
    obj.put(DataElement::new(
        tags::SERIES_NUMBER,
        VR::IS,
        PrimitiveValue::from("1"),
    ));
    obj.put(DataElement::new(
        tags::INSTANCE_NUMBER,
        VR::IS,
        PrimitiveValue::from(instance_number.to_string()),
    ));
    obj.put(DataElement::new(
        tags::ROWS,
        VR::US,
        PrimitiveValue::from(rows),
    ));
    obj.put(DataElement::new(
        tags::COLUMNS,
        VR::US,
        PrimitiveValue::from(cols),
    ));
    obj.put(DataElement::new(
        tags::SAMPLES_PER_PIXEL,
        VR::US,
        PrimitiveValue::from(1u16),
    ));
    obj.put(DataElement::new(
        tags::PHOTOMETRIC_INTERPRETATION,
        VR::CS,
        PrimitiveValue::from(photometric),
    ));
    obj.put(DataElement::new(
        tags::BITS_ALLOCATED,
        VR::US,
        PrimitiveValue::from(16u16),
    ));
    obj.put(DataElement::new(
        tags::BITS_STORED,
        VR::US,
        PrimitiveValue::from(16u16),
    ));
    obj.put(DataElement::new(
        tags::HIGH_BIT,
        VR::US,
        PrimitiveValue::from(15u16),
    ));
    obj.put(DataElement::new(
        tags::PIXEL_REPRESENTATION,
        VR::US,
        PrimitiveValue::from(if signed { 1u16 } else { 0u16 }),
    ));
    obj.put(DataElement::new(
        tags::RESCALE_SLOPE,
        VR::DS,
        PrimitiveValue::from("1.0"),
    ));
    obj.put(DataElement::new(
        tags::RESCALE_INTERCEPT,
        VR::DS,
        PrimitiveValue::from("0.0"),
    ));
    obj.put(DataElement::new(
        tags::IMAGER_PIXEL_SPACING,
        VR::DS,
        PrimitiveValue::from("0.15\\0.15"),
    ));
    if let (Some(c), Some(w)) = (wc, ww) {
        obj.put(DataElement::new(
            tags::WINDOW_CENTER,
            VR::DS,
            PrimitiveValue::from(format!("{c:.2}")),
        ));
        obj.put(DataElement::new(
            tags::WINDOW_WIDTH,
            VR::DS,
            PrimitiveValue::from(format!("{w:.2}")),
        ));
    }

    let mut raw = Vec::with_capacity(pixels_i16.len() * 2);
    for &px in pixels_i16 {
        raw.extend_from_slice(&px.to_le_bytes());
    }
    obj.put(DataElement::new(
        tags::PIXEL_DATA,
        VR::OW,
        PrimitiveValue::from(raw),
    ));
    obj
}

fn write_part10_dicom(path: &Path, obj: InMemDicomObject, sop_uid: &str) {
    let file_obj = obj
        .with_meta(
            FileMetaTableBuilder::new()
                .media_storage_sop_class_uid("1.2.840.10008.5.1.4.1.1.1.1")
                .media_storage_sop_instance_uid(sop_uid)
                .transfer_syntax("1.2.840.10008.1.2.1"),
        )
        .expect("build part-10 file meta");
    file_obj.write_to_file(path).expect("write part-10 dicom");
}

fn write_headerless_implicit_vr_dicom(path: &Path, obj: &InMemDicomObject) {
    let file = File::create(path).expect("create headerless dicom");
    let mut writer = BufWriter::new(file);
    obj.write_dataset_with_ts(&mut writer, &IMPLICIT_VR_LITTLE_ENDIAN.erased())
        .expect("write headerless implicit vr dicom");
}

fn gradient_pixels(cols: u16, rows: u16, offset: i16) -> Vec<i16> {
    let mut pixels = Vec::with_capacity((cols as usize) * (rows as usize));
    for y in 0..rows {
        for x in 0..cols {
            let v = offset + (x as i16 * 12) + (y as i16 * 8);
            pixels.push(v);
        }
    }
    pixels
}

fn luminance_variance(img: &GrayImage) -> f64 {
    let pixels: Vec<f64> = img.pixels().map(|p| p[0] as f64).collect();
    let n = pixels.len() as f64;
    let mean = pixels.iter().sum::<f64>() / n;
    pixels.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / n
}

#[test]
fn mixed_nested_dx_single_slice_and_panoramic_jpg_both_classify_2d_and_render_non_square() {
    let dir = TempDirGuard::new("mixed_dx");
    let dcm_dir = dir.path().join("dcm");
    fs::create_dir_all(&dcm_dir).unwrap();

    // Non-square 64x32 DX single-slice DICOM in nested dcm/ subfolder
    let cols = 64u16;
    let rows = 32u16;
    let pixels = gradient_pixels(cols, rows, 100);
    let ds = build_synthetic_dicom_dataset(
        "DX",
        "1.2.3.4.5.dx.1",
        "1.2.3.4.5.dx.1.1",
        1,
        cols,
        rows,
        false,
        "MONOCHROME2",
        None,
        None,
        &pixels,
    );
    write_part10_dicom(&dcm_dir.join("radiograph.dcm"), ds, "1.2.3.4.5.dx.1.1");

    // Standard 2D panoramic JPEG at study root
    let mut jpg = GrayImage::new(80, 40);
    for (x, y, px) in jpg.enumerate_pixels_mut() {
        *px = Luma([((x * 3 + y * 2) % 255) as u8]);
    }
    jpg.save_with_format(dir.path().join("panoramic-p0193.jpg"), ImageFormat::Jpeg)
        .unwrap();

    let scanned = scan_study_directory(dir.path()).unwrap();
    assert_eq!(scanned.series.len(), 2);

    for s in &scanned.series {
        assert_eq!(
            s.classification,
            SeriesClassification::TwoD,
            "series {} ({}) must be classified 2D",
            s.series_uid,
            s.modality
        );
        assert!(
            !s.series_description.contains("3D Volume"),
            "2D series description should not mention 3D Volume: {}",
            s.series_description
        );
    }

    let dx_series = scanned
        .series
        .iter()
        .find(|s| s.series_uid == "1.2.3.4.5.dx.1")
        .expect("DX series found");
    assert_eq!(dx_series.modality, "DX");
    assert_eq!(dx_series.num_slices, 1);
    assert!((dx_series.spacing[0] - 0.15).abs() < 1e-6);

    let png_bytes = render_2d_instance_png(&dx_series.instances[0].file_path).unwrap();
    assert!(png_bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
    let decoded = image::load_from_memory(&png_bytes).unwrap().to_luma8();
    assert_eq!(decoded.dimensions(), (cols as u32, rows as u32));
    assert!(
        luminance_variance(&decoded) > 100.0,
        "rendered DX DICOM PNG must not be blank"
    );
}

#[test]
fn single_slice_ct_is_2d_and_multi_slice_ct_remains_3d() {
    let single_dir = TempDirGuard::new("ct_single");
    let pixels = gradient_pixels(32, 32, -500);
    let ds = build_synthetic_dicom_dataset(
        "CT",
        "1.2.3.ct.single",
        "1.2.3.ct.single.1",
        1,
        32,
        32,
        true,
        "MONOCHROME2",
        Some(500.0),
        Some(2000.0),
        &pixels,
    );
    write_part10_dicom(&single_dir.path().join("ct1.dcm"), ds, "1.2.3.ct.single.1");

    let scanned_single = scan_study_directory(single_dir.path()).unwrap();
    assert_eq!(scanned_single.series.len(), 1);
    assert_eq!(
        scanned_single.series[0].classification,
        SeriesClassification::TwoD
    );

    let multi_dir = TempDirGuard::new("ct_multi");
    for i in 1..=3 {
        let ds_i = build_synthetic_dicom_dataset(
            "CT",
            "1.2.3.ct.multi",
            &format!("1.2.3.ct.multi.{i}"),
            i,
            32,
            32,
            true,
            "MONOCHROME2",
            Some(500.0),
            Some(2000.0),
            &pixels,
        );
        write_part10_dicom(
            &multi_dir.path().join(format!("slice_{i:02}.dcm")),
            ds_i,
            &format!("1.2.3.ct.multi.{i}"),
        );
    }

    let scanned_multi = scan_study_directory(multi_dir.path()).unwrap();
    assert_eq!(scanned_multi.series.len(), 1);
    assert_eq!(
        scanned_multi.series[0].classification,
        SeriesClassification::ThreeD
    );
    assert_eq!(scanned_multi.series[0].dental_modality, "CBCT");
    assert_eq!(scanned_multi.series[0].num_slices, 3);
}

#[test]
fn headerless_implicit_vr_little_endian_dicom_parses_and_renders() {
    let dir = TempDirGuard::new("mixed_dx");
    let dcm_path = dir.path().join("SLZ+000.dcm");
    let pixels = gradient_pixels(48, 36, -200);
    let ds = build_synthetic_dicom_dataset(
        "DX",
        "1.2.392.200036.morita.1",
        "1.2.392.200036.morita.1.1",
        1,
        48,
        36,
        true,
        "MONOCHROME2",
        Some(400.0),
        Some(1200.0),
        &pixels,
    );
    write_headerless_implicit_vr_dicom(&dcm_path, &ds);

    // Verify file genuinely lacks the 128-byte DICM preamble
    let raw = fs::read(&dcm_path).unwrap();
    assert!(raw.len() > 132);
    assert_ne!(&raw[128..132], b"DICM");

    let opened = open_dicom_robust(&dcm_path).expect("open headerless dicom");
    assert_eq!(
        opened
            .element(tags::MODALITY)
            .unwrap()
            .to_str()
            .unwrap()
            .trim(),
        "DX"
    );

    let scanned = scan_study_directory(dir.path()).unwrap();
    assert_eq!(scanned.series.len(), 1);
    assert_eq!(scanned.series[0].classification, SeriesClassification::TwoD);

    let png = render_2d_instance_png(&dcm_path).expect("render headerless dicom");
    let img = image::load_from_memory(&png).unwrap().to_luma8();
    assert_eq!(img.dimensions(), (48, 36));
    assert!(luminance_variance(&img) > 50.0);
}

#[test]
fn monochrome1_inverts_luminance_and_out_of_range_window_falls_back_to_auto() {
    let dir = TempDirGuard::new("mixed_dx");
    let pixels = gradient_pixels(40, 30, 0);

    let m2_path = dir.path().join("m2.dcm");
    let m1_path = dir.path().join("m1.dcm");
    let bad_wl_path = dir.path().join("bad_wl.dcm");

    let ds_m2 = build_synthetic_dicom_dataset(
        "DX",
        "1.2.3.wl.m2",
        "1.2.3.wl.m2.1",
        1,
        40,
        30,
        true,
        "MONOCHROME2",
        Some(350.0),
        Some(700.0),
        &pixels,
    );
    let ds_m1 = build_synthetic_dicom_dataset(
        "DX",
        "1.2.3.wl.m1",
        "1.2.3.wl.m1.1",
        1,
        40,
        30,
        true,
        "MONOCHROME1",
        Some(350.0),
        Some(700.0),
        &pixels,
    );
    // Deliberately bogus W/L completely outside pixel range [0..708]
    let ds_bad_wl = build_synthetic_dicom_dataset(
        "DX",
        "1.2.3.wl.bad",
        "1.2.3.wl.bad.1",
        1,
        40,
        30,
        true,
        "MONOCHROME2",
        Some(20000.0),
        Some(100.0),
        &pixels,
    );

    write_part10_dicom(&m2_path, ds_m2, "1.2.3.wl.m2.1");
    write_part10_dicom(&m1_path, ds_m1, "1.2.3.wl.m1.1");
    write_part10_dicom(&bad_wl_path, ds_bad_wl, "1.2.3.wl.bad.1");

    let img_m2 = image::load_from_memory(&render_2d_instance_png(&m2_path).unwrap())
        .unwrap()
        .to_luma8();
    let img_m1 = image::load_from_memory(&render_2d_instance_png(&m1_path).unwrap())
        .unwrap()
        .to_luma8();
    let img_bad_wl = image::load_from_memory(&render_2d_instance_png(&bad_wl_path).unwrap())
        .unwrap()
        .to_luma8();

    for (p2, p1) in img_m2.pixels().zip(img_m1.pixels()) {
        assert_eq!(
            p2[0] as u16 + p1[0] as u16,
            255,
            "MONOCHROME1 pixel must be exact inverse of MONOCHROME2"
        );
    }

    assert!(
        luminance_variance(&img_bad_wl) > 500.0,
        "out-of-range DICOM W/L must fall back to p1-p99 auto-windowing"
    );
}

#[test]
fn real_rsgm_p0193_dataset_scans_and_renders_when_present() {
    let rsgm_dir = Path::new("/Users/adrianhalim/Downloads/RSGM_P0193");
    if !rsgm_dir.exists() {
        return;
    }

    let scanned = scan_study_directory(rsgm_dir).expect("scan real RSGM_P0193");
    assert_eq!(
        scanned.series.len(),
        2,
        "RSGM_P0193 should contain 2 series (CBCT + Panoramic JPG)"
    );

    let cbct = scanned
        .series
        .iter()
        .find(|s| s.modality == "CT")
        .expect("401-slice CT CBCT series must be parsed");
    assert_eq!(cbct.classification, SeriesClassification::ThreeD);
    assert_eq!(cbct.num_slices, 401);
    assert_eq!(cbct.dental_modality, "CBCT");

    let pano = scanned
        .series
        .iter()
        .find(|s| s.series_description.to_lowercase().contains("panoramic"))
        .expect("Panoramic-P0193.jpg series must be detected");
    assert_eq!(pano.classification, SeriesClassification::TwoD);
    assert_eq!(pano.num_slices, 1);

    let mid_slice = &cbct.instances[cbct.instances.len() / 2];
    let png_bytes = render_2d_instance_png(&mid_slice.file_path).expect("render real Morita slice");
    let img = image::load_from_memory(&png_bytes).unwrap().to_luma8();
    let var = luminance_variance(&img);
    eprintln!(
        "[RSGM_P0193] rendered mid slice {} => {}x{}, {} bytes, luminance_var={:.2}",
        mid_slice.file_path.display(),
        img.width(),
        img.height(),
        png_bytes.len(),
        var
    );
    assert_eq!(img.dimensions(), (401, 401));
    assert!(png_bytes.len() > 1024);
    assert!(
        var > 100.0,
        "real RSGM DICOM slice render must not be blank"
    );
}

fn stored_u16(bytes: &[u8]) -> Vec<u16> {
    bytes
        .chunks_exact(2)
        .map(|b| u16::from_le_bytes([b[0], b[1]]))
        .collect()
}

#[test]
fn source_pixels_keep_the_depth_of_the_file() {
    let dir = TempDirGuard::new("source_depth");
    let pixels: Vec<i16> = (0..64).map(|i| i * 40).collect();
    let make = |photometric: &str, name: &str| {
        let obj = build_synthetic_dicom_dataset(
            "DX",
            "1.2.3.9",
            name,
            1,
            8,
            8,
            true,
            photometric,
            Some(1000.0),
            Some(400.0),
            &pixels,
        );
        let path = dir.path().join(format!("{name}.dcm"));
        write_part10_dicom(&path, obj, name);
        load_2d_source(&path, None).unwrap()
    };

    let normal = make("MONOCHROME2", "1.2.3.9.1");
    assert_eq!(
        (normal.width, normal.height, normal.bytes_per_pixel),
        (8, 8, 2)
    );
    assert_eq!(normal.value_range, [0.0, 2520.0]);
    assert_eq!(normal.window, [800.0, 1200.0]);
    let stored = stored_u16(&normal.bytes);
    assert_eq!((stored[0], stored[63]), (0, 65535));
    assert!(
        stored.windows(2).all(|w| w[1] > w[0]),
        "all 64 levels stay apart"
    );

    // Dark-for-dense files arrive turned over, window included.
    let inverted = make("MONOCHROME1", "1.2.3.9.2");
    let turned = stored_u16(&inverted.bytes);
    assert_eq!((turned[0], turned[63]), (65535, 0));
    assert_eq!(inverted.window, [1320.0, 1720.0]);
}

#[test]
fn source_of_an_ordinary_picture_is_its_own_grey() {
    let dir = TempDirGuard::new("source_png");
    let path = dir.path().join("foto.png");
    GrayImage::from_fn(5, 3, |x, y| Luma([(x * 10 + y) as u8]))
        .save_with_format(&path, ImageFormat::Png)
        .unwrap();
    let source = load_2d_source(&path, None).unwrap();
    assert_eq!(
        (source.width, source.height, source.bytes_per_pixel),
        (5, 3, 1)
    );
    assert_eq!(source.bytes[..5], [0, 10, 20, 30, 40]);
    assert_eq!(source.value_range, [0.0, 255.0]);
}

#[test]
fn a_pixel_size_is_only_reported_with_its_source() {
    let cases: [(
        &str,
        Option<&str>,
        Option<&str>,
        Option<&str>,
        Option<SpacingSource>,
    ); 5] = [
        ("tanpa skala", None, None, None, None),
        (
            "hanya detektor",
            None,
            Some("0.15\\0.15"),
            None,
            Some(SpacingSource::Detector),
        ),
        (
            "belum dikoreksi",
            Some("0.15\\0.15"),
            Some("0.15\\0.15"),
            None,
            Some(SpacingSource::Detector),
        ),
        (
            "sudah dikoreksi",
            Some("0.11\\0.11"),
            Some("0.15\\0.15"),
            None,
            Some(SpacingSource::Object),
        ),
        (
            "dikalibrasi fidusial",
            Some("0.15\\0.15"),
            Some("0.15\\0.15"),
            Some("FIDUCIAL"),
            Some(SpacingSource::Object),
        ),
    ];
    for (name, object, detector, calibration, expected) in cases {
        let dir = TempDirGuard::new("spacing_source");
        let mut obj = build_synthetic_dicom_dataset(
            "DX",
            "1.2.3.8",
            "1.2.3.8.1",
            1,
            4,
            4,
            false,
            "MONOCHROME2",
            None,
            None,
            &[7; 16],
        );
        obj.remove_element(tags::IMAGER_PIXEL_SPACING);
        for (tag, value) in [
            (tags::PIXEL_SPACING, object),
            (tags::IMAGER_PIXEL_SPACING, detector),
        ] {
            if let Some(value) = value {
                obj.put(DataElement::new(tag, VR::DS, PrimitiveValue::from(value)));
            }
        }
        if let Some(value) = calibration {
            obj.put(DataElement::new(
                tags::PIXEL_SPACING_CALIBRATION_TYPE,
                VR::CS,
                PrimitiveValue::from(value),
            ));
        }
        write_part10_dicom(&dir.path().join("a.dcm"), obj, "1.2.3.8.1");
        let scanned = scan_study_directory(dir.path()).unwrap();
        assert_eq!(scanned.series[0].spacing_source, expected, "{name}");
    }
}
