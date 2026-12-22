use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use byteorder::{LittleEndian, WriteBytesExt};
use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::{tags, uids};
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use uuid::Uuid;
use xcore_imaging::dicom::{classify_series, detect_dental_modality, scan_study_directory};
use xcore_imaging::morita::{
    discover_jm_volumes, load_jm_volume_normalized, parse_morita_photo_proc,
};
use xcore_imaging::types::SeriesClassification;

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

fn write_synthetic_dicom(
    path: &Path,
    series_uid: &str,
    sop_uid: &str,
    sop_class_uid: &str,
    modality: &str,
    desc: &str,
    instance_number: i32,
    z_pos: Option<f64>,
    with_pixels: bool,
    num_frames: Option<i32>,
) {
    let mut obj = InMemDicomObject::new_empty();
    obj.put(DataElement::new(
        tags::PATIENT_NAME,
        VR::PN,
        PrimitiveValue::from("DOE^JANE"),
    ));
    obj.put(DataElement::new(
        tags::PATIENT_ID,
        VR::LO,
        PrimitiveValue::from("MRN-1001"),
    ));
    obj.put(DataElement::new(
        tags::STUDY_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from("1.2.840.10008.99.1"),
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
        tags::SOP_CLASS_UID,
        VR::UI,
        PrimitiveValue::from(sop_class_uid),
    ));
    obj.put(DataElement::new(
        tags::MODALITY,
        VR::CS,
        PrimitiveValue::from(modality),
    ));
    obj.put(DataElement::new(
        tags::SERIES_DESCRIPTION,
        VR::LO,
        PrimitiveValue::from(desc),
    ));
    obj.put(DataElement::new(
        tags::INSTANCE_NUMBER,
        VR::IS,
        PrimitiveValue::from(instance_number.to_string()),
    ));
    obj.put(DataElement::new(
        tags::PIXEL_SPACING,
        VR::DS,
        PrimitiveValue::from("0.20\\0.20"),
    ));
    obj.put(DataElement::new(
        tags::SLICE_THICKNESS,
        VR::DS,
        PrimitiveValue::from("0.50"),
    ));

    if let Some(z) = z_pos {
        obj.put(DataElement::new(
            tags::IMAGE_POSITION_PATIENT,
            VR::DS,
            PrimitiveValue::from(format!("0.0\\0.0\\{z:.2}")),
        ));
    }

    if let Some(frames) = num_frames {
        obj.put(DataElement::new(
            tags::NUMBER_OF_FRAMES,
            VR::IS,
            PrimitiveValue::from(frames.to_string()),
        ));
    }

    if with_pixels {
        let frames = num_frames.unwrap_or(1) as usize;
        obj.put(DataElement::new(
            tags::ROWS,
            VR::US,
            PrimitiveValue::from(4u16),
        ));
        obj.put(DataElement::new(
            tags::COLUMNS,
            VR::US,
            PrimitiveValue::from(4u16),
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
            PrimitiveValue::from(0u16),
        ));
        obj.put(DataElement::new(
            tags::SAMPLES_PER_PIXEL,
            VR::US,
            PrimitiveValue::from(1u16),
        ));
        let pixels = vec![0u8; 4 * 4 * 2 * frames];
        obj.put(DataElement::new(
            tags::PIXEL_DATA,
            VR::OW,
            PrimitiveValue::from(pixels),
        ));
    }

    let file_obj = obj
        .with_meta(
            FileMetaTableBuilder::new()
                .transfer_syntax(uids::EXPLICIT_VR_LITTLE_ENDIAN)
                .media_storage_sop_class_uid(sop_class_uid)
                .media_storage_sop_instance_uid(sop_uid),
        )
        .unwrap();
    file_obj.write_to_file(path).unwrap();
}

fn write_synthetic_morita_vol(study_dir: &Path) -> PathBuf {
    let target = study_dir.join("CT_0.vol");
    let xml = b"<?xml version='1.0' encoding='Shift_JIS' ?><JmVolume><Attribute><tfXGridSize value=\"0.25\"/><tfYGridSize value=\"0.25\"/><tfZGridSize value=\"0.25\"/></Attribute></JmVolume>";
    let mut f = File::create(&target).unwrap();
    f.write_u32::<LittleEndian>(17).unwrap();
    f.write_all(b"JmVolumeVersion=1").unwrap();
    f.write_u32::<LittleEndian>(xml.len() as u32).unwrap();
    f.write_all(xml).unwrap();
    f.write_u32::<LittleEndian>(8).unwrap();
    f.write_all(b"CArray3D").unwrap();
    for bound in [-1i32, 1, -1, 1, -1, 2] {
        f.write_i32::<LittleEndian>(bound).unwrap();
    }
    for i in 0..36i16 {
        let val = if i == 0 { -32768 } else { i - 20 };
        f.write_i16::<LittleEndian>(val).unwrap();
    }
    target
}

#[test]
fn scans_dicom_2d_3d_sr_nonimage_and_extensionless_with_deterministic_sorting() {
    let tmp = TempDir::new("dicom-scan");

    // 3D CT series written out of Z order (including extensionless filename!)
    write_synthetic_dicom(
        &tmp.path().join("0003"),
        "1.2.3.ct",
        "1.2.3.ct.3",
        uids::CT_IMAGE_STORAGE,
        "CT",
        "Dental CBCT",
        3,
        Some(1.0),
        true,
        None,
    );
    write_synthetic_dicom(
        &tmp.path().join("0001.dcm"),
        "1.2.3.ct",
        "1.2.3.ct.1",
        uids::CT_IMAGE_STORAGE,
        "CT",
        "Dental CBCT",
        1,
        Some(0.0),
        true,
        None,
    );
    write_synthetic_dicom(
        &tmp.path().join("0002.dcm"),
        "1.2.3.ct",
        "1.2.3.ct.2",
        uids::CT_IMAGE_STORAGE,
        "CT",
        "Dental CBCT",
        2,
        Some(0.5),
        true,
        None,
    );

    // 2D multi-frame panoramic series
    write_synthetic_dicom(
        &tmp.path().join("pano.dcm"),
        "1.2.3.px",
        "1.2.3.px.1",
        uids::DIGITAL_X_RAY_IMAGE_STORAGE_FOR_PRESENTATION,
        "PX",
        "Panoramic OPG",
        1,
        None,
        true,
        Some(2),
    );

    // Structured Report (SR)
    write_synthetic_dicom(
        &tmp.path().join("report.dcm"),
        "1.2.3.sr",
        "1.2.3.sr.1",
        uids::BASIC_TEXT_SR_STORAGE,
        "SR",
        "Dental Report",
        1,
        None,
        false,
        None,
    );

    // Non-image Presentation State (PR)
    write_synthetic_dicom(
        &tmp.path().join("state.dcm"),
        "1.2.3.pr",
        "1.2.3.pr.1",
        uids::GRAYSCALE_SOFTCOPY_PRESENTATION_STATE_STORAGE,
        "PR",
        "Presentation State",
        1,
        None,
        false,
        None,
    );

    let scanned = scan_study_directory(tmp.path()).unwrap();
    assert_eq!(scanned.metadata.patient.name.as_deref(), Some("DOE^JANE"));
    assert_eq!(
        scanned.metadata.patient.patient_id.as_deref(),
        Some("MRN-1001")
    );
    assert_eq!(scanned.series.len(), 4);

    let ct = scanned
        .series
        .iter()
        .find(|s| s.series_uid == "1.2.3.ct")
        .unwrap();
    assert_eq!(ct.classification, SeriesClassification::ThreeD);
    assert_eq!(ct.dental_modality, "CBCT");
    assert_eq!(ct.num_slices, 3);
    assert!((ct.spacing[0] - 0.20).abs() < 1e-6);
    assert!((ct.spacing[2] - 0.50).abs() < 1e-6);
    assert_eq!(
        ct.instances
            .iter()
            .map(|i| i.source_instance_key.as_str())
            .collect::<Vec<_>>(),
        vec!["sop:1.2.3.ct.1", "sop:1.2.3.ct.2", "sop:1.2.3.ct.3"]
    );

    let px = scanned
        .series
        .iter()
        .find(|s| s.series_uid == "1.2.3.px")
        .unwrap();
    assert_eq!(px.classification, SeriesClassification::TwoD);
    assert_eq!(px.dental_modality, "Panoramic");
    assert_eq!(
        px.instances
            .iter()
            .map(|i| i.source_instance_key.as_str())
            .collect::<Vec<_>>(),
        vec!["sop:1.2.3.px.1:frame:0", "sop:1.2.3.px.1:frame:1"]
    );

    let sr = scanned
        .series
        .iter()
        .find(|s| s.series_uid == "1.2.3.sr")
        .unwrap();
    assert_eq!(sr.classification, SeriesClassification::Sr);

    let pr = scanned
        .series
        .iter()
        .find(|s| s.series_uid == "1.2.3.pr")
        .unwrap();
    assert_eq!(pr.classification, SeriesClassification::NonImage);
}

#[test]
fn morita_volume_discovery_normalization_and_photo_proc_parity() {
    let tmp = TempDir::new("morita-vol");
    write_synthetic_morita_vol(tmp.path());
    fs::write(
        tmp.path().join("photo_proc.txt"),
        "PixelSize=0.16\nSlicePitch=0.8\n",
    )
    .unwrap();
    // Ignored .tif should not appear as a 2D series
    fs::write(tmp.path().join("Capture.tif"), b"fake").unwrap();

    let proc_meta = parse_morita_photo_proc(tmp.path());
    assert!((proc_meta.pixel_spacing - 0.16).abs() < 1e-6);
    assert!((proc_meta.slice_thickness - 0.8).abs() < 1e-6);

    let volumes = discover_jm_volumes(tmp.path());
    assert_eq!(volumes.len(), 1);
    assert_eq!(volumes[0].dimensions, [3, 3, 4]);
    assert_eq!(volumes[0].num_slices, 4);
    assert!(volumes[0].series_uid.starts_with("morita_volume_"));

    let (vol_std, dims_std, spacing_std, origin_std) =
        load_jm_volume_normalized(&volumes[0], Some([0.5, 0.5, 0.5])).unwrap();
    assert_eq!(dims_std, [2, 2, 2]);
    assert_eq!(spacing_std, [0.5, 0.5, 0.5]);
    assert_eq!(origin_std, [-0.25, -0.25, -0.25]);
    assert_eq!(vol_std.len(), 8);
    assert!(vol_std.iter().all(|&v| (0.0..=1.0).contains(&v)));

    let (vol_hq, dims_hq, spacing_hq, _) =
        load_jm_volume_normalized(&volumes[0], Some([0.3, 0.3, 0.3])).unwrap();
    assert_eq!(dims_hq, [3, 3, 4]);
    assert_eq!(spacing_hq, [0.25, 0.25, 0.25]);
    assert_eq!(vol_hq[0], 0.0); // background -32768 masked to 0.0

    let scanned = scan_study_directory(tmp.path()).unwrap();
    assert_eq!(scanned.series.len(), 1);
    assert_eq!(
        scanned.series[0].classification,
        SeriesClassification::ThreeD
    );
}

#[test]
fn classification_and_dental_modality_helpers_match_legacy() {
    assert_eq!(
        classify_series(1, "IO", true, None),
        SeriesClassification::TwoD
    );
    assert_eq!(
        classify_series(20, "OT", true, None),
        SeriesClassification::TwoD
    );
    assert_eq!(
        classify_series(15, "UNKNOWN", true, None),
        SeriesClassification::ThreeD
    );
    assert_eq!(
        detect_dental_modality("IO", "Periapikal 36", "", 1),
        "Intraoral Periapical"
    );
    assert_eq!(
        detect_dental_modality("DX", "Lateral Cephalometric", "", 1),
        "Cephalometric"
    );
}

#[test]
fn morita_source_volume_keeps_scanner_resolution_at_every_render_quality() {
    use xcore_imaging::vti::{convert_series_to_vti, QualityPreset};
    let tmp = TempDir::new("morita-native");
    write_synthetic_morita_vol(tmp.path());
    let scanned = scan_study_directory(tmp.path()).unwrap();
    // Fast rendering asks for 0.85 mm; the volume clinicians measure on must not follow it.
    for quality in [
        QualityPreset::Fast,
        QualityPreset::Standard,
        QualityPreset::Native,
    ] {
        let converted =
            convert_series_to_vti(tmp.path(), &scanned.series[0], quality, |_, _| {}).unwrap();
        assert_eq!(converted.dimensions, [3, 3, 4], "{quality:?}");
        assert_eq!(converted.spacing, [0.25, 0.25, 0.25], "{quality:?}");
        assert_eq!(
            fs::metadata(&converted.raw_path).unwrap().len(),
            3 * 3 * 4 * 2
        );
    }
}
