//! The ways in which different machines write the same scan. A block with another grey value in
//! every voxel is written in each of them and looked up again at its place in the patient.

use std::fs;
use std::path::{Path, PathBuf};

use dicom_core::value::DataSetSequence;
use dicom_core::{DataElement, PrimitiveValue, Tag, VR};
use dicom_dictionary_std::tags;
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use uuid::Uuid;
use xcore_imaging::dicom::scan_study_directory;
use xcore_imaging::mmap_slice::load_2d_source;
use xcore_imaging::types::{SeriesClassification, SeriesInfo};
use xcore_imaging::vti::{convert_series_to_vti, QualityPreset, VolumeCacheMeta};

const SIZE: [usize; 3] = [5, 4, 6];
const SPACING: [f64; 3] = [0.3, 0.3, 0.5];
const START: [f64; 3] = [-10.0, 7.5, -20.0];
const AXIAL: [f64; 6] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0];

fn native(x: usize, y: usize, z: usize) -> i16 {
    (x + 10 * y + 100 * z) as i16 * 3 - 700
}

struct Study(PathBuf);
impl Study {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("xcore-machine-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn series(&self) -> Vec<SeriesInfo> {
        scan_study_directory(&self.0).unwrap().series
    }
}
impl Drop for Study {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).ok();
    }
}

fn text(values: &[f64]) -> PrimitiveValue {
    let joined: Vec<String> = values.iter().map(f64::to_string).collect();
    joined.join("\\").into()
}

fn item(elements: Vec<(Tag, VR, PrimitiveValue)>) -> InMemDicomObject {
    let mut obj = InMemDicomObject::new_empty();
    for (tag, vr, value) in elements {
        obj.put(DataElement::new(tag, vr, value));
    }
    obj
}

fn put_group(obj: &mut InMemDicomObject, tag: Tag, items: Vec<InMemDicomObject>) {
    obj.put(DataElement::new(tag, VR::SQ, DataSetSequence::from(items)));
}

/// What every file says; `stored` are the numbers as they are written.
fn picture(uid: &str, [cols, rows]: [usize; 2], stored: &[i16]) -> InMemDicomObject {
    let bytes: Vec<u8> = stored.iter().flat_map(|v| v.to_le_bytes()).collect();
    item(vec![
        (
            tags::SOP_CLASS_UID,
            VR::UI,
            "1.2.840.10008.5.1.4.1.1.2".into(),
        ),
        (
            tags::SOP_INSTANCE_UID,
            VR::UI,
            format!("1.2.826.0.1.3680043.8.498.{}", Uuid::new_v4().as_u128()).into(),
        ),
        (tags::SERIES_INSTANCE_UID, VR::UI, uid.into()),
        (tags::MODALITY, VR::CS, "CT".into()),
        (tags::ROWS, VR::US, (rows as u16).into()),
        (tags::COLUMNS, VR::US, (cols as u16).into()),
        (tags::SAMPLES_PER_PIXEL, VR::US, 1u16.into()),
        (
            tags::PHOTOMETRIC_INTERPRETATION,
            VR::CS,
            "MONOCHROME2".into(),
        ),
        (tags::BITS_ALLOCATED, VR::US, 16u16.into()),
        (tags::BITS_STORED, VR::US, 16u16.into()),
        (tags::HIGH_BIT, VR::US, 15u16.into()),
        (tags::PIXEL_REPRESENTATION, VR::US, 1u16.into()),
        (tags::PIXEL_DATA, VR::OW, bytes.into()),
    ])
}

fn write(obj: InMemDicomObject, path: &Path) {
    let sop = obj
        .element(tags::SOP_INSTANCE_UID)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    obj.with_meta(
        FileMetaTableBuilder::new()
            .transfer_syntax("1.2.840.10008.1.2.1")
            .media_storage_sop_class_uid("1.2.840.10008.5.1.4.1.1.2")
            .media_storage_sop_instance_uid(sop),
    )
    .unwrap()
    .write_to_file(path)
    .unwrap();
}

fn axial(z: usize, slope: f64, intercept: f64) -> Vec<i16> {
    let mut out = Vec::new();
    for y in 0..SIZE[1] {
        for x in 0..SIZE[0] {
            out.push(((f64::from(native(x, y, z)) - intercept) / slope).round() as i16);
        }
    }
    out
}

fn axial_slice(uid: &str, z: usize, slope: f64, intercept: f64) -> InMemDicomObject {
    let mut obj = picture(uid, [SIZE[0], SIZE[1]], &axial(z, slope, intercept));
    for (tag, value) in [
        (tags::IMAGE_ORIENTATION_PATIENT, text(&AXIAL)),
        (
            tags::IMAGE_POSITION_PATIENT,
            text(&[START[0], START[1], START[2] + z as f64 * SPACING[2]]),
        ),
        (tags::PIXEL_SPACING, text(&[SPACING[1], SPACING[0]])),
        (tags::RESCALE_SLOPE, text(&[slope])),
        (tags::RESCALE_INTERCEPT, text(&[intercept])),
        (tags::INSTANCE_NUMBER, (z as i32 + 1).to_string().into()),
    ] {
        obj.put(DataElement::new(tag, VR::DS, value));
    }
    obj
}

/// Every voxel of the converted volume, looked up in the block by where it says it lies.
fn assert_in_place(study: &Study, series: &SeriesInfo) {
    let converted =
        convert_series_to_vti(&study.0, series, QualityPreset::Standard, |_, _| {}).unwrap();
    let meta: VolumeCacheMeta =
        serde_json::from_slice(&fs::read(&converted.meta_path).unwrap()).unwrap();
    let [low, high] = meta.raw_range.unwrap();
    let raw = fs::read(&converted.raw_path).unwrap();
    let axes = series
        .direction
        .unwrap_or([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]);
    let [nx, ny, nz] = meta.dimensions;
    assert_eq!(nx * ny * nz, SIZE.iter().product::<usize>());
    for (at, bytes) in raw.chunks_exact(2).enumerate() {
        let index = [at % nx, (at / nx) % ny, at / (nx * ny)];
        let place = [0, 1, 2].map(|k| {
            let mm = meta.origin[k]
                + (0..3)
                    .map(|a| index[a] as f64 * meta.spacing[a] * axes[a][k])
                    .sum::<f64>();
            let steps = (mm - START[k]) / SPACING[k];
            assert!(
                (steps - steps.round()).abs() < 1e-3,
                "{index:?} lies between voxels"
            );
            steps.round() as usize
        });
        let stored = f64::from(u16::from_le_bytes([bytes[0], bytes[1]]));
        let value = low + stored / 65535.0 * (high - low);
        assert_eq!(
            value.round() as i16,
            native(place[0], place[1], place[2]),
            "{index:?}"
        );
    }
}

#[test]
fn slope_and_intercept_are_applied_once() {
    for (slope, intercept) in [(1.0, 0.0), (1.0, -1000.0), (3.0, -1024.0), (0.5, 20.0)] {
        let study = Study::new();
        for z in 0..SIZE[2] {
            write(
                axial_slice("1.2.5.1", z, slope, intercept),
                &study.0.join(format!("{z}.dcm")),
            );
        }
        // A slope that does not divide the values evenly cannot give them back exactly.
        if slope != 3.0 {
            assert_in_place(&study, &study.series()[0]);
        }
        let picture = load_2d_source(&study.0.join("2.dcm"), None).unwrap();
        let [low, high] = picture.value_range;
        assert!((low - f64::from(native(0, 0, 2))).abs() <= 3.0, "{low}");
        assert!((high - f64::from(native(4, 3, 2))).abs() <= 3.0, "{high}");
    }
}

/// One file with all slices; geometry and grey scale in functional groups, frames upside down.
#[test]
fn a_file_with_many_frames_is_a_stack_of_different_slices() {
    let study = Study::new();
    let order: Vec<usize> = (0..SIZE[2]).rev().collect();
    let stored: Vec<i16> = order.iter().flat_map(|z| axial(*z, 1.0, -500.0)).collect();
    let mut obj = picture("1.2.5.2", [SIZE[0], SIZE[1]], &stored);
    obj.put(DataElement::new(
        tags::NUMBER_OF_FRAMES,
        VR::IS,
        PrimitiveValue::from(SIZE[2].to_string()),
    ));
    let mut shared = InMemDicomObject::new_empty();
    put_group(
        &mut shared,
        tags::PIXEL_MEASURES_SEQUENCE,
        vec![item(vec![
            (tags::PIXEL_SPACING, VR::DS, text(&[SPACING[1], SPACING[0]])),
            (tags::SLICE_THICKNESS, VR::DS, text(&[SPACING[2]])),
        ])],
    );
    put_group(
        &mut shared,
        tags::PLANE_ORIENTATION_SEQUENCE,
        vec![item(vec![(
            tags::IMAGE_ORIENTATION_PATIENT,
            VR::DS,
            text(&AXIAL),
        )])],
    );
    put_group(
        &mut shared,
        tags::PIXEL_VALUE_TRANSFORMATION_SEQUENCE,
        vec![item(vec![
            (tags::RESCALE_SLOPE, VR::DS, text(&[1.0])),
            (tags::RESCALE_INTERCEPT, VR::DS, text(&[-500.0])),
        ])],
    );
    put_group(
        &mut obj,
        tags::SHARED_FUNCTIONAL_GROUPS_SEQUENCE,
        vec![shared],
    );
    let frames = order
        .iter()
        .map(|z| {
            let mut frame = InMemDicomObject::new_empty();
            let place = [START[0], START[1], START[2] + *z as f64 * SPACING[2]];
            put_group(
                &mut frame,
                tags::PLANE_POSITION_SEQUENCE,
                vec![item(vec![(
                    tags::IMAGE_POSITION_PATIENT,
                    VR::DS,
                    text(&place),
                )])],
            );
            frame
        })
        .collect();
    put_group(&mut obj, tags::PER_FRAME_FUNCTIONAL_GROUPS_SEQUENCE, frames);
    write(obj, &study.0.join("volume.dcm"));

    let series = study.series();
    assert_eq!(series.len(), 1);
    assert_eq!(series[0].num_slices, SIZE[2]);
    assert!(series[0].direction.is_some() && series[0].spacing_source.is_some());
    assert_in_place(&study, &series[0]);
}

#[test]
fn an_older_file_with_many_frames_steps_on_from_the_first() {
    let study = Study::new();
    let stored: Vec<i16> = (0..SIZE[2]).flat_map(|z| axial(z, 1.0, 0.0)).collect();
    let mut obj = picture("1.2.5.3", [SIZE[0], SIZE[1]], &stored);
    for (tag, vr, value) in [
        (tags::NUMBER_OF_FRAMES, VR::IS, SIZE[2].to_string().into()),
        (tags::IMAGE_ORIENTATION_PATIENT, VR::DS, text(&AXIAL)),
        (tags::IMAGE_POSITION_PATIENT, VR::DS, text(&START)),
        (tags::PIXEL_SPACING, VR::DS, text(&[SPACING[1], SPACING[0]])),
        (tags::SPACING_BETWEEN_SLICES, VR::DS, text(&[SPACING[2]])),
    ] {
        obj.put(DataElement::new(tag, vr, value));
    }
    write(obj, &study.0.join("volume.dcm"));
    assert_in_place(&study, &study.series()[0]);
}

/// Some machines file the scan cut three ways, and a scout view, under one series.
#[test]
fn stacks_filed_under_one_series_are_taken_apart() {
    let study = Study::new();
    let uid = "1.2.5.4";
    for z in 0..SIZE[2] {
        write(
            axial_slice(uid, z, 1.0, 0.0),
            &study.0.join(format!("SLZ+{z}.dcm")),
        );
    }
    for x in 0..SIZE[0] {
        let mut stored = Vec::new();
        for z in (0..SIZE[2]).rev() {
            stored.extend((0..SIZE[1]).map(|y| native(x, y, z)));
        }
        let mut obj = picture(uid, [SIZE[1], SIZE[2]], &stored);
        let top = START[2] + (SIZE[2] - 1) as f64 * SPACING[2];
        let place = [START[0] + x as f64 * SPACING[0], START[1], top];
        for (tag, value) in [
            (
                tags::IMAGE_ORIENTATION_PATIENT,
                text(&[0.0, 1.0, 0.0, 0.0, 0.0, -1.0]),
            ),
            (tags::IMAGE_POSITION_PATIENT, text(&place)),
            (tags::PIXEL_SPACING, text(&[SPACING[2], SPACING[1]])),
        ] {
            obj.put(DataElement::new(tag, VR::DS, value));
        }
        write(obj, &study.0.join(format!("SLX+{x}.dcm")));
    }
    let mut scout = picture(uid, [7, 9], &[40; 63]);
    scout.put(DataElement::new(
        tags::IMAGE_ORIENTATION_PATIENT,
        VR::DS,
        text(&[1.0, 0.0, 0.0, 0.0, 0.0, -1.0]),
    ));
    write(scout, &study.0.join("scout.dcm"));

    let series = study.series();
    let names: Vec<_> = series.iter().map(|s| s.series_uid.as_str()).collect();
    assert_eq!(names, [uid, "1.2.5.4~coronal-7x9", "1.2.5.4~sagittal-4x6"]);
    assert_eq!(series[1].classification, SeriesClassification::TwoD);
    assert_in_place(&study, &series[0]);
    assert_in_place(&study, &series[2]);
}

#[test]
fn an_export_that_was_copied_twice_is_still_one_stack() {
    let study = Study::new();
    for z in 0..SIZE[2] {
        let path = study.0.join(format!("a/{z}.dcm"));
        write(axial_slice("1.2.5.5", z, 1.0, 0.0), &path);
        fs::create_dir_all(study.0.join("salinan")).unwrap();
        fs::copy(&path, study.0.join(format!("salinan/{z}.dcm"))).unwrap();
    }
    let series = study.series();
    assert_eq!((series.len(), series[0].num_slices), (1, SIZE[2]));
    assert!(series[0].uniform_slice_spacing);
    assert_in_place(&study, &series[0]);
}

/// A `.vol` lies at 45 degrees and mirrored. A field that rises steadily to the patient's
/// left and back must do so in the converted volume, whatever the file looks like.
#[test]
fn a_morita_volume_is_laid_straight_and_speaks_the_scale_of_its_export() {
    const N: i32 = 41;
    let field = |left: f64, back: f64, up: f64| 40.0 * left - 25.0 * back + 60.0 * up;
    let (low, high) = (-20.0, 60.0); // MinValue..MaxValue; a hundredth of what is exported
    let write_vol = |study: &Study, angle: &str| {
        let half = N / 2;
        let xml = format!("<?xml version='1.0' encoding='Shift_JIS' ?><JmVolume><Attribute><tfXGridSize value=\"0.25\"/><tfYGridSize value=\"0.25\"/><tfZGridSize value=\"0.25\"/><MinValue value=\"{low}\"/><MaxValue value=\"{high}\"/><tfInitialAngleInRadian value=\"{angle}\"/></Attribute></JmVolume>");
        let mut out = Vec::new();
        out.extend(16u32.to_le_bytes());
        out.extend(b"JmVolumeVersion=1".iter().take(16));
        out.extend((xml.len() as u32).to_le_bytes());
        out.extend(xml.as_bytes());
        out.extend(8u32.to_le_bytes());
        out.extend(b"CArray3D");
        for bound in [-half, half, -half, half, 0, 2] {
            out.extend(bound.to_le_bytes());
        }
        let s = std::f64::consts::FRAC_1_SQRT_2;
        for x in -half..=half {
            for y in -half..=half {
                for z in 0..3 {
                    let mm = [f64::from(x) * 0.25, f64::from(y) * 0.25];
                    let value = field(
                        s * (mm[1] - mm[0]),
                        s * (mm[0] + mm[1]),
                        f64::from(z) * 0.25,
                    );
                    let stored = (value / 100.0 - low) / (high - low) * 65534.0 - 32767.0;
                    let outside = x * x + y * y > half * half;
                    let stored = if outside {
                        i16::MIN
                    } else {
                        stored.round() as i16
                    };
                    out.extend(stored.to_le_bytes());
                }
            }
        }
        fs::write(study.0.join("CT_0.vol"), out).unwrap();
    };

    let study = Study::new();
    write_vol(&study, "2.26893");
    let series = study.series().remove(0);
    assert!(series.direction.is_some());
    assert!(series.series_uid.starts_with("morita_lps_"));
    let converted =
        convert_series_to_vti(&study.0, &series, QualityPreset::Standard, |_, _| {}).unwrap();
    let meta: VolumeCacheMeta =
        serde_json::from_slice(&fs::read(&converted.meta_path).unwrap()).unwrap();
    let [from, to] = meta.raw_range.unwrap();
    let raw = fs::read(&converted.raw_path).unwrap();
    let n = N as usize;
    let mut checked = 0;
    for (at, bytes) in raw.chunks_exact(2).enumerate() {
        let index = [at % n, (at / n) % n, at / (n * n)];
        let mm = [0, 1, 2].map(|k| meta.origin[k] + index[k] as f64 * meta.spacing[k]);
        if mm[0].hypot(mm[1]) > 4.0 {
            continue;
        }
        let stored = f64::from(u16::from_le_bytes([bytes[0], bytes[1]]));
        let value = from + stored / 65535.0 * (to - from);
        let expected = field(mm[0], mm[1], mm[2]);
        assert!(
            (value - expected).abs() < 0.3,
            "{mm:?}: {value} instead of {expected}"
        );
        checked += 1;
    }
    assert!(checked > 1000);

    // Another start angle was never compared with an export: say so instead of guessing.
    let other = Study::new();
    write_vol(&other, "0.5");
    let series = other.series().remove(0);
    assert!(series.direction.is_none());
    assert!(series.series_uid.starts_with("morita_volume_"));
}

/// Files can get lost. What lies behind the gap must stay where it was, and the gap must
/// be empty instead of closed or filled with something nobody scanned.
#[test]
fn slices_behind_a_gap_stay_in_their_place() {
    let study = Study::new();
    for z in [0, 1, 2, 5] {
        write(
            axial_slice("1.2.3.77", z, 1.0, 0.0),
            &study.0.join(format!("{z}.dcm")),
        );
    }
    let series = study.series().remove(0);
    let converted =
        convert_series_to_vti(&study.0, &series, QualityPreset::Standard, |_, _| {}).unwrap();
    let meta: VolumeCacheMeta =
        serde_json::from_slice(&fs::read(&converted.meta_path).unwrap()).unwrap();
    assert_eq!(meta.dimensions, SIZE);
    assert_eq!(meta.missing_slices, Some(2));
    assert!(meta.uniform_slice_spacing && !meta.is_outdated());
    let [low, high] = meta.raw_range.unwrap();
    let raw = fs::read(&converted.raw_path).unwrap();
    for (at, bytes) in raw.chunks_exact(2).enumerate() {
        let [x, y, z] = [
            at % SIZE[0],
            (at / SIZE[0]) % SIZE[1],
            at / (SIZE[0] * SIZE[1]),
        ];
        let stored = f64::from(u16::from_le_bytes([bytes[0], bytes[1]]));
        let value = low + stored / 65535.0 * (high - low);
        let expected = if [3, 4].contains(&z) {
            low
        } else {
            f64::from(native(x, y, z))
        };
        assert!(
            (value - expected).abs() < 0.1,
            "{x} {y} {z}: {value}, {expected}"
        );
    }

    // A cache from before this was known pushed them together, so it is made again.
    let mut old: serde_json::Value =
        serde_json::from_slice(&fs::read(&converted.meta_path).unwrap()).unwrap();
    old["uniform_slice_spacing"] = false.into();
    old.as_object_mut().unwrap().remove("missing_slices");
    assert!(serde_json::from_value::<VolumeCacheMeta>(old)
        .unwrap()
        .is_outdated());
}
