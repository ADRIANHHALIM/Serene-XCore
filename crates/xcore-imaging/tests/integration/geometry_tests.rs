//! Patient orientation, slice geometry and cache isolation. A mistake here shows the
//! wrong side or the wrong length, so every case is checked against known positions.

use std::fs;
use std::path::Path;

use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::tags;
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use uuid::Uuid;
use xcore_imaging::dicom::{direction_from_image_orientation, scan_study_directory};
use xcore_imaging::mmap_slice::MmapVolume;
use xcore_imaging::vti::{
    convert_series_to_vti, safe_series_uid, volume_cache_dir, write_volume_cache, QualityPreset,
    VolumeCacheMeta,
};

struct Slice<'a> {
    uid: &'a str,
    instance: i32,
    position: [f64; 3],
    orientation: Option<[f64; 6]>,
    value: i16,
}

fn text(values: &[f64]) -> PrimitiveValue {
    let joined: Vec<String> = values.iter().map(f64::to_string).collect();
    joined.join("\\").into()
}

fn write_slice(dir: &Path, name: &str, slice: &Slice) {
    let sop = format!("1.2.826.0.1.3680043.8.498.{}", Uuid::new_v4().as_u128());
    let mut obj = InMemDicomObject::new_empty();
    let mut put = |tag, vr, value: PrimitiveValue| {
        obj.put(DataElement::new(tag, vr, value));
    };
    put(
        tags::SOP_CLASS_UID,
        VR::UI,
        "1.2.840.10008.5.1.4.1.1.2".into(),
    );
    put(tags::SOP_INSTANCE_UID, VR::UI, sop.as_str().into());
    put(tags::SERIES_INSTANCE_UID, VR::UI, slice.uid.into());
    put(tags::MODALITY, VR::CS, "CT".into());
    put(
        tags::INSTANCE_NUMBER,
        VR::IS,
        slice.instance.to_string().into(),
    );
    put(tags::IMAGE_POSITION_PATIENT, VR::DS, text(&slice.position));
    if let Some(iop) = slice.orientation {
        put(tags::IMAGE_ORIENTATION_PATIENT, VR::DS, text(&iop));
    }
    put(tags::PIXEL_SPACING, VR::DS, text(&[0.25, 0.25]));
    put(tags::SLICE_THICKNESS, VR::DS, "9.0".into());
    put(tags::ROWS, VR::US, 4u16.into());
    put(tags::COLUMNS, VR::US, 4u16.into());
    put(tags::SAMPLES_PER_PIXEL, VR::US, 1u16.into());
    put(
        tags::PHOTOMETRIC_INTERPRETATION,
        VR::CS,
        "MONOCHROME2".into(),
    );
    put(tags::BITS_ALLOCATED, VR::US, 16u16.into());
    put(tags::BITS_STORED, VR::US, 16u16.into());
    put(tags::HIGH_BIT, VR::US, 15u16.into());
    put(tags::PIXEL_REPRESENTATION, VR::US, 1u16.into());
    put(tags::RESCALE_INTERCEPT, VR::DS, "0".into());
    put(tags::RESCALE_SLOPE, VR::DS, "1".into());
    let pixels: Vec<u8> = (0..16).flat_map(|_| slice.value.to_le_bytes()).collect();
    put(tags::PIXEL_DATA, VR::OW, pixels.into());
    obj.with_meta(
        FileMetaTableBuilder::new()
            .transfer_syntax("1.2.840.10008.1.2.1")
            .media_storage_sop_class_uid("1.2.840.10008.5.1.4.1.1.2")
            .media_storage_sop_instance_uid(sop),
    )
    .unwrap()
    .write_to_file(dir.join(name))
    .unwrap();
}

fn temp_study(label: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("xcore-geo-{label}-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

const AXIAL: [f64; 6] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0];

fn write_series(dir: &Path, uid: &str, orientation: Option<[f64; 6]>, positions: &[[f64; 3]]) {
    for (idx, position) in positions.iter().enumerate() {
        write_slice(
            dir,
            &format!("{}-{idx}.dcm", safe_series_uid(uid)),
            &Slice {
                uid,
                instance: idx as i32 + 1,
                position: *position,
                orientation,
                value: idx as i16 * 100,
            },
        );
    }
}

#[test]
fn axial_orientation_and_measured_slice_spacing_are_reported() {
    let dir = temp_study("axial");
    // Written head-first: positions decrease while instance numbers increase.
    let positions: Vec<_> = (0..6)
        .map(|i| [-10.0, -20.0, 30.0 - 0.4 * f64::from(i)])
        .collect();
    write_series(&dir, "1.2.3.10", Some(AXIAL), &positions);
    let series = scan_study_directory(&dir).unwrap().series.remove(0);

    let direction = series.direction.expect("orientation");
    assert_eq!(
        direction,
        [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
    );
    assert!(
        (series.spacing[2] - 0.4).abs() < 1e-9,
        "measured gap wins over SliceThickness"
    );
    assert!(series.uniform_slice_spacing);
    assert!(
        (series.origin[2] - 28.0).abs() < 1e-9,
        "index 0 is the lowest slice"
    );

    let converted =
        convert_series_to_vti(&dir, &series, QualityPreset::Standard, |_, _| {}).unwrap();
    let meta: VolumeCacheMeta =
        serde_json::from_slice(&fs::read(&converted.meta_path).unwrap()).unwrap();
    assert_eq!(meta.direction, Some(direction));
    assert_eq!(meta.dimensions, [4, 4, 6]);
    fs::remove_dir_all(dir).ok();
}

#[test]
fn slices_are_ordered_along_the_normal_for_sagittal_acquisitions() {
    let dir = temp_study("sagittal");
    // Rows run posterior, columns run inferior: normal = row x col = -x (patient right).
    let iop = [0.0, 1.0, 0.0, 0.0, 0.0, -1.0];
    let positions: Vec<_> = [2.0, 0.0, 1.0].iter().map(|x| [*x, 0.0, 0.0]).collect();
    write_series(&dir, "1.2.3.11", Some(iop), &positions);
    let series = scan_study_directory(&dir).unwrap().series.remove(0);

    assert_eq!(series.direction.unwrap()[2], [-1.0, 0.0, 0.0]);
    let xs: Vec<f64> = series
        .instances
        .iter()
        .map(|i| i.image_position_patient.unwrap()[0])
        .collect();
    assert_eq!(
        xs,
        [2.0, 1.0, 0.0],
        "z index increases towards the reported normal"
    );
    assert!((series.spacing[2] - 1.0).abs() < 1e-9);
    fs::remove_dir_all(dir).ok();
}

#[test]
fn missing_or_conflicting_orientation_is_reported_as_unknown() {
    let positions = [[0.0; 3], [0.0, 0.0, 0.5], [0.0, 0.0, 1.0]];
    let dir = temp_study("unknown");
    write_series(&dir, "1.2.3.12", None, &positions);
    assert!(scan_study_directory(&dir).unwrap().series[0]
        .direction
        .is_none());
    fs::remove_dir_all(&dir).ok();

    let dir = temp_study("conflict");
    write_series(&dir, "1.2.3.13", Some(AXIAL), &positions[..2]);
    write_slice(
        &dir,
        "last.dcm",
        &Slice {
            uid: "1.2.3.13",
            instance: 3,
            position: positions[2],
            orientation: Some([-1.0, 0.0, 0.0, 0.0, 1.0, 0.0]),
            value: 0,
        },
    );
    assert!(scan_study_directory(&dir).unwrap().series[0]
        .direction
        .is_none());
    fs::remove_dir_all(dir).ok();

    assert!(direction_from_image_orientation([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]).is_none());
    assert!(direction_from_image_orientation([0.0; 6]).is_none());
}

#[test]
fn a_missing_slice_is_flagged_and_does_not_change_the_spacing() {
    let dir = temp_study("gap");
    let positions: Vec<_> = [0.0, 0.5, 1.0, 2.0, 2.5]
        .iter()
        .map(|z| [0.0, 0.0, *z])
        .collect();
    write_series(&dir, "1.2.3.14", Some(AXIAL), &positions);
    let series = scan_study_directory(&dir).unwrap().series.remove(0);
    assert!((series.spacing[2] - 0.5).abs() < 1e-9);
    assert!(!series.uniform_slice_spacing);
    fs::remove_dir_all(dir).ok();
}

#[test]
fn series_with_long_similar_uids_do_not_share_a_cache_file() {
    let prefix = "1.2.392.200036.9125.3.27721723022213.64951723948.10";
    assert!(prefix.len() > 50);
    assert_ne!(
        safe_series_uid(&format!("{prefix}1")),
        safe_series_uid(&format!("{prefix}2"))
    );
}

#[test]
fn uploaded_sidecars_are_never_trusted() {
    let dir = temp_study("sidecar");
    fs::write(dir.join("rahasia.txt"), b"rahasia").unwrap();
    let voxels = vec![0.5f32; 64];
    let (_, meta_path) =
        write_volume_cache(&dir, "s", &voxels, [4; 3], [1.0; 3], [0.0; 3]).unwrap();
    assert!(meta_path.starts_with(volume_cache_dir(&dir)));

    let mut meta: serde_json::Value =
        serde_json::from_slice(&fs::read(&meta_path).unwrap()).unwrap();
    for escape in ["../rahasia.txt", "/etc/passwd", "a/b.raw", ".."] {
        meta["raw_file"] = escape.into();
        fs::write(&meta_path, meta.to_string()).unwrap();
        assert!(MmapVolume::open(&meta_path).is_err(), "{escape}");
    }
    fs::remove_dir_all(dir).ok();
}

#[test]
fn overlapping_conversions_of_one_series_both_succeed() {
    let dir = temp_study("overlap");
    let positions: Vec<_> = (0..12).map(|i| [0.0, 0.0, 0.4 * f64::from(i)]).collect();
    write_series(&dir, "1.2.3.77", Some(AXIAL), &positions);
    let series = scan_study_directory(&dir).unwrap().series.remove(0);
    let (dir_ref, series_ref) = (dir.as_path(), &series);
    for _ in 0..40 {
        fs::remove_dir_all(volume_cache_dir(&dir)).ok();
        std::thread::scope(|scope| {
            let jobs: Vec<_> = [
                QualityPreset::Standard,
                QualityPreset::High,
                QualityPreset::Standard,
            ]
            .into_iter()
            .map(|quality| {
                scope.spawn(move || {
                    convert_series_to_vti(dir_ref, series_ref, quality, |_, _| {}).map(|_| ())
                })
            })
            .collect();
            for job in jobs {
                job.join()
                    .unwrap()
                    .expect("a conversion failed because another one was running");
            }
        });
    }
    let left: Vec<_> = fs::read_dir(volume_cache_dir(&dir))
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"))
        .collect();
    assert!(left.is_empty(), "no temporary files stay behind");
    fs::remove_dir_all(dir).ok();
}
