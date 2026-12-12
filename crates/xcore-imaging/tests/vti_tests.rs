use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use byteorder::{LittleEndian, WriteBytesExt};
use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::{tags, uids};
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use uuid::Uuid;
use xcore_imaging::dicom::scan_study_directory;
use xcore_imaging::vti::{
    convert_series_to_vti, hu_to_normalized, read_vti_zlib, write_vti_zlib, QualityPreset,
};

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

fn write_ct_slice(path: &Path, series_uid: &str, idx: i32, raw_u16_value: u16) {
    let sop_uid = format!("{series_uid}.{idx}");
    let mut obj = InMemDicomObject::new_empty();
    obj.put(DataElement::new(
        tags::SERIES_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from(series_uid),
    ));
    obj.put(DataElement::new(
        tags::SOP_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from(sop_uid.clone()),
    ));
    obj.put(DataElement::new(
        tags::SOP_CLASS_UID,
        VR::UI,
        PrimitiveValue::from(uids::CT_IMAGE_STORAGE),
    ));
    obj.put(DataElement::new(
        tags::MODALITY,
        VR::CS,
        PrimitiveValue::from("CT"),
    ));
    obj.put(DataElement::new(
        tags::INSTANCE_NUMBER,
        VR::IS,
        PrimitiveValue::from(idx.to_string()),
    ));
    obj.put(DataElement::new(
        tags::IMAGE_POSITION_PATIENT,
        VR::DS,
        PrimitiveValue::from(format!("0.0\\0.0\\{:.2}", (idx as f64) * 0.5)),
    ));
    obj.put(DataElement::new(
        tags::PIXEL_SPACING,
        VR::DS,
        PrimitiveValue::from("0.25\\0.25"),
    ));
    obj.put(DataElement::new(
        tags::RESCALE_SLOPE,
        VR::DS,
        PrimitiveValue::from("1.0"),
    ));
    obj.put(DataElement::new(
        tags::RESCALE_INTERCEPT,
        VR::DS,
        PrimitiveValue::from("-1000.0"),
    ));
    obj.put(DataElement::new(tags::ROWS, VR::US, PrimitiveValue::from(4u16)));
    obj.put(DataElement::new(tags::COLUMNS, VR::US, PrimitiveValue::from(4u16)));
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

    let mut pixel_bytes = Vec::with_capacity(16 * 2);
    for _ in 0..16 {
        pixel_bytes.extend_from_slice(&raw_u16_value.to_le_bytes());
    }
    obj.put(DataElement::new(
        tags::PIXEL_DATA,
        VR::OW,
        PrimitiveValue::from(pixel_bytes),
    ));

    obj.with_meta(
        FileMetaTableBuilder::new()
            .transfer_syntax(uids::EXPLICIT_VR_LITTLE_ENDIAN)
            .media_storage_sop_class_uid(uids::CT_IMAGE_STORAGE)
            .media_storage_sop_instance_uid(sop_uid),
    )
    .unwrap()
    .write_to_file(path)
    .unwrap();
}

#[test]
fn vti_zlib_roundtrip_preserves_header_dimensions_spacing_and_voxels() {
    let tmp = TempDir::new("vti-roundtrip");
    let vti_path = tmp.path().join("test.vti");
    let dims = [4, 3, 2];
    let spacing = [0.25, 0.25, 0.5];
    let origin = [-1.0, -2.0, 3.0];
    let voxels: Vec<f32> = (0..24).map(|i| i as f32 / 23.0).collect();

    write_vti_zlib(&vti_path, &voxels, dims, spacing, origin).unwrap();

    let raw_xml = fs::read(&vti_path).unwrap();
    let header_str = String::from_utf8_lossy(&raw_xml[..raw_xml.len().min(600)]);
    assert!(header_str.contains("VTKFile type=\"ImageData\""));
    assert!(header_str.contains("compressor=\"vtkZLibDataCompressor\""));
    assert!(header_str.contains("WholeExtent=\"0 3 0 2 0 1\""));

    let (decoded, dec_dims, dec_spacing, dec_origin) = read_vti_zlib(&vti_path).unwrap();
    assert_eq!(dec_dims, dims);
    assert!((dec_spacing[0] - 0.25).abs() < 1e-5);
    assert!((dec_spacing[2] - 0.5).abs() < 1e-5);
    assert!((dec_origin[2] - 3.0).abs() < 1e-5);
    assert_eq!(decoded.len(), voxels.len());
    for (a, b) in decoded.iter().zip(voxels.iter()) {
        assert!((a - b).abs() < 1e-6);
    }
}

#[test]
fn dicom_3d_series_converts_to_vti_and_mmap_cache_with_hu_rescale() {
    let tmp = TempDir::new("dicom-vti");
    // raw 0 -> -1000 HU (0.0); raw 1000 -> 0 HU (0.25); raw 2000 -> 1000 HU (0.50)
    write_ct_slice(&tmp.path().join("s1.dcm"), "1.2.3.ct", 1, 0);
    write_ct_slice(&tmp.path().join("s2.dcm"), "1.2.3.ct", 2, 1000);
    write_ct_slice(&tmp.path().join("s3.dcm"), "1.2.3.ct", 3, 2000);

    let scanned = scan_study_directory(tmp.path()).unwrap();
    assert_eq!(scanned.series.len(), 1);

    let mut stages = Vec::new();
    let converted = convert_series_to_vti(
        tmp.path(),
        &scanned.series[0],
        QualityPreset::Standard,
        |stage, progress| stages.push((stage.to_string(), progress)),
    )
    .unwrap();

    assert!(converted.vti_path.exists());
    assert!(converted.raw_path.exists());
    assert!(converted.meta_path.exists());
    assert_eq!(converted.dimensions, [4, 4, 3]);
    assert_eq!(stages.last().unwrap().1, 100);

    let (decoded, dims, _, _) = read_vti_zlib(&converted.vti_path).unwrap();
    assert_eq!(dims, [4, 4, 3]);
    assert!((decoded[0] - hu_to_normalized(-1000.0)).abs() < 1e-5);
    assert!((decoded[16] - hu_to_normalized(0.0)).abs() < 1e-5);
    assert!((decoded[32] - hu_to_normalized(1000.0)).abs() < 1e-5);
}

#[test]
fn morita_vol_converts_to_vti_and_mmap_cache() {
    let tmp = TempDir::new("morita-vti");
    let xml = b"<?xml version='1.0' encoding='Shift_JIS' ?><JmVolume><Attribute><tfXGridSize value=\"0.25\"/><tfYGridSize value=\"0.25\"/><tfZGridSize value=\"0.25\"/></Attribute></JmVolume>";
    let mut f = File::create(tmp.path().join("CT_0.vol")).unwrap();
    f.write_u32::<LittleEndian>(17).unwrap();
    f.write_all(b"JmVolumeVersion=1").unwrap();
    f.write_u32::<LittleEndian>(xml.len() as u32).unwrap();
    f.write_all(xml).unwrap();
    f.write_u32::<LittleEndian>(8).unwrap();
    f.write_all(b"CArray3D").unwrap();
    for bound in [0i32, 3, 0, 3, 0, 3] {
        f.write_i32::<LittleEndian>(bound).unwrap();
    }
    for i in 0..64i16 {
        f.write_i16::<LittleEndian>(i * 10 - 100).unwrap();
    }
    drop(f);

    let scanned = scan_study_directory(tmp.path()).unwrap();
    let converted = convert_series_to_vti(
        tmp.path(),
        &scanned.series[0],
        QualityPreset::High,
        |_, _| {},
    )
    .unwrap();
    assert_eq!(converted.dimensions, [4, 4, 4]);
    let (decoded, dims, _, _) = read_vti_zlib(&converted.vti_path).unwrap();
    assert_eq!(dims, [4, 4, 4]);
    assert_eq!(decoded.len(), 64);
}
