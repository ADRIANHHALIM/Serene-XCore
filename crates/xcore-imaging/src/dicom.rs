use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use std::path::{Path, PathBuf};

use dicom_dictionary_std::tags;
use dicom_object::file::ReadPreamble;
use dicom_object::{DefaultDicomObject, FileMetaTableBuilder, InMemDicomObject, OpenFileOptions};
use dicom_transfer_syntax_registry::entries::{
    EXPLICIT_VR_LITTLE_ENDIAN, IMPLICIT_VR_LITTLE_ENDIAN,
};
use rayon::prelude::*;
use walkdir::WalkDir;
use xcore_domain::models::{SourceInstanceKey, SourceKind};

use crate::error::ImagingError;
use crate::morita::{discover_jm_volumes, parse_morita_photo_proc};
use crate::storage_io::{read_bytes_transparent, read_prefix_transparent};
use crate::types::{
    DeviceIdentity, InstanceInfo, PatientMetadata, PixelScale, ScannedStudy, SeriesClassification,
    SeriesInfo, SpacingSource, StudyMetadata,
};
use crate::vti::VOLUME_CACHE_DIR_NAME;

const NATIVE_2D_MODALITIES: &[&str] = &[
    "DX", "PX", "CR", "IO", "RG", "MG", "XA", "XC", "OT", "SC", "OP", "RF",
];
const NATIVE_3D_MODALITIES: &[&str] = &["CT", "MR", "PT", "NM", "US", "CBCT"];
const NON_IMAGE_MODALITIES: &[&str] = &[
    "PR", "KO", "RTSTRUCT", "RTPLAN", "RTDOSE", "REG", "SEG", "DOC", "AU", "ECG",
];

const IGNORED_EXTENSIONS: &[&str] = &[
    "vti", "json", "txt", "xml", "gif", "zip", "tar", "gz", "py", "js", "html", "css", "log",
    "sql", "md", "vol", "pdf", "zsttmp", "tmp",
];

const STATIC_2D_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "bmp", "webp", "tif", "tiff"];

/// Opens both standard Part-10 DICOM files (128-byte preamble + `DICM` + File Meta Group 0002)
/// and legacy headerless raw datasets (e.g., J.Morita Implicit VR Little Endian starting directly
/// at tag `(0008,xxxx)`), wrapping raw datasets with a valid synthetic FileMetaTable so downstream
/// `dicom-pixeldata` decoding works uniformly.
pub fn open_dicom_robust(path: &Path) -> Result<DefaultDicomObject, ImagingError> {
    let raw = read_bytes_transparent(path).map_err(|_| {
        ImagingError::InvalidInput(format!("Cannot open DICOM file: {}", path.display()))
    })?;

    if let Ok(obj) = OpenFileOptions::new().from_reader(Cursor::new(&raw)) {
        return Ok(obj);
    }

    if let Ok(obj) = OpenFileOptions::new()
        .read_preamble(ReadPreamble::Never)
        .from_reader(Cursor::new(&raw))
    {
        return Ok(obj);
    }

    for ts in [
        IMPLICIT_VR_LITTLE_ENDIAN.erased(),
        EXPLICIT_VR_LITTLE_ENDIAN.erased(),
    ] {
        if let Ok(in_mem) = InMemDicomObject::read_dataset_with_ts(Cursor::new(&raw), &ts) {
            let looks_like_dicom = in_mem.element(tags::MODALITY).is_ok()
                || in_mem.element(tags::SOP_CLASS_UID).is_ok()
                || in_mem.element(tags::SERIES_INSTANCE_UID).is_ok()
                || in_mem.element(tags::PIXEL_DATA).is_ok()
                || in_mem.element(tags::ROWS).is_ok();
            if !looks_like_dicom {
                continue;
            }

            let sop_class = in_mem
                .element(tags::SOP_CLASS_UID)
                .ok()
                .and_then(|e| e.to_str().ok())
                .map(|s| s.trim().trim_end_matches('\0').to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "1.2.840.10008.5.1.4.1.1.2".to_string());
            let sop_inst = in_mem
                .element(tags::SOP_INSTANCE_UID)
                .ok()
                .and_then(|e| e.to_str().ok())
                .map(|s| s.trim().trim_end_matches('\0').to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "1.2.826.0.1.3680043.8.498.1".to_string());

            let meta = FileMetaTableBuilder::new()
                .media_storage_sop_class_uid(sop_class)
                .media_storage_sop_instance_uid(sop_inst)
                .transfer_syntax(ts.uid());

            if let Ok(file_obj) = in_mem.with_meta(meta) {
                return Ok(file_obj);
            }
        }
    }

    Err(ImagingError::Dicom(format!(
        "Unable to parse DICOM file (standard or headerless): {}",
        path.display()
    )))
}

pub fn classify_series(
    num_files: usize,
    modality: &str,
    has_pixel_data: bool,
    sop_class_uid: Option<&str>,
) -> SeriesClassification {
    let mod_upper = modality.trim().to_uppercase();
    if mod_upper == "SR"
        || sop_class_uid.is_some_and(|uid| uid.starts_with("1.2.840.10008.5.1.4.1.1.88."))
    {
        return SeriesClassification::Sr;
    }

    if NON_IMAGE_MODALITIES.contains(&mod_upper.as_str()) || !has_pixel_data {
        return SeriesClassification::NonImage;
    }

    if NATIVE_2D_MODALITIES.contains(&mod_upper.as_str()) {
        return SeriesClassification::TwoD;
    }

    if NATIVE_3D_MODALITIES.contains(&mod_upper.as_str()) {
        return if num_files > 1 {
            SeriesClassification::ThreeD
        } else {
            SeriesClassification::TwoD
        };
    }

    if num_files > 10 {
        SeriesClassification::ThreeD
    } else {
        SeriesClassification::TwoD
    }
}

fn detect_intraoral_subtype(desc: &str, proto: &str) -> &'static str {
    if ["periapical", "periapikal", "pa", "peri"]
        .iter()
        .any(|kw| desc.contains(kw) || proto.contains(kw))
    {
        return "Intraoral Periapical";
    }
    if ["bitewing", "bw", "bite-wing"]
        .iter()
        .any(|kw| desc.contains(kw) || proto.contains(kw))
    {
        return "Intraoral Bitewing";
    }
    if ["occlusal", "oklusal", "occ", "occl"]
        .iter()
        .any(|kw| desc.contains(kw) || proto.contains(kw))
    {
        return "Intraoral Occlusal";
    }
    "Intraoral"
}

pub fn detect_dental_modality(
    modality: &str,
    series_description: &str,
    protocol_name: &str,
    num_slices: usize,
) -> String {
    let mod_upper = modality.trim().to_uppercase();
    let desc = series_description.to_lowercase();
    let proto = protocol_name.to_lowercase();

    if mod_upper == "SR" {
        return "Structured Report".to_string();
    }
    if (matches!(mod_upper.as_str(), "CT" | "MR" | "CBCT") && num_slices > 1) || num_slices > 10 {
        return "CBCT".to_string();
    }
    if ["ceph", "cephalometric", "sefalometri", "cephalogram"]
        .iter()
        .any(|kw| desc.contains(kw) || proto.contains(kw))
    {
        return "Cephalometric".to_string();
    }
    if ["pan", "pano", "opg", "ortho", "panoramik", "panoramic"]
        .iter()
        .any(|kw| desc.contains(kw) || proto.contains(kw))
    {
        return "Panoramic".to_string();
    }
    if mod_upper == "IO" || desc.contains("intraoral") || proto.contains("intraoral") {
        return detect_intraoral_subtype(&desc, &proto).to_string();
    }
    if matches!(mod_upper.as_str(), "CR" | "DX") {
        let intra = detect_intraoral_subtype(&desc, &proto);
        if intra != "Intraoral" {
            return intra.to_string();
        }
    }
    if mod_upper == "PX" {
        return "Panoramic".to_string();
    }
    if mod_upper.is_empty() {
        "2D Image".to_string()
    } else {
        modality.trim().to_string()
    }
}

fn tag_string(obj: &InMemDicomObject, tag: dicom_core::Tag) -> Option<String> {
    obj.element(tag)
        .ok()
        .and_then(|el| el.to_str().ok())
        .map(|s| s.trim().trim_end_matches('\0').to_string())
        .filter(|s| !s.is_empty())
}

fn tag_i32(obj: &InMemDicomObject, tag: dicom_core::Tag) -> Option<i32> {
    obj.element(tag)
        .ok()
        .and_then(|el| el.to_int::<i32>().ok())
        .or_else(|| {
            tag_string(obj, tag).and_then(|s| s.split('\\').next()?.trim().parse::<i32>().ok())
        })
}

fn tag_u32(obj: &InMemDicomObject, tag: dicom_core::Tag) -> Option<u32> {
    obj.element(tag)
        .ok()
        .and_then(|el| el.to_int::<u32>().ok())
        .or_else(|| {
            tag_string(obj, tag).and_then(|s| s.split('\\').next()?.trim().parse::<u32>().ok())
        })
}

fn tag_f64(obj: &InMemDicomObject, tag: dicom_core::Tag) -> Option<f64> {
    obj.element(tag)
        .ok()
        .and_then(|el| el.to_float64().ok())
        .or_else(|| {
            tag_string(obj, tag).and_then(|s| s.split('\\').next()?.trim().parse::<f64>().ok())
        })
}

/// Files that hold a whole scan describe their frames in functional groups: once for all of
/// them, or for each one apart. What is said about the frame itself comes first.
fn functional_group(
    obj: &InMemDicomObject,
    frame: usize,
    group: dicom_core::Tag,
) -> Option<&InMemDicomObject> {
    let within = |holder: dicom_core::Tag, item: usize| {
        obj.element(holder)
            .ok()?
            .items()?
            .get(item)?
            .element(group)
            .ok()?
            .items()?
            .first()
    };
    within(tags::PER_FRAME_FUNCTIONAL_GROUPS_SEQUENCE, frame)
        .or_else(|| within(tags::SHARED_FUNCTIONAL_GROUPS_SEQUENCE, 0))
}

/// Slope and intercept from stored numbers to the scanner's own values.
pub(crate) fn rescale_of(obj: &InMemDicomObject, frame: usize) -> (f32, f32) {
    let nested = functional_group(obj, frame, tags::PIXEL_VALUE_TRANSFORMATION_SEQUENCE);
    let read = |tag| {
        tag_f64(obj, tag)
            .or_else(|| nested.and_then(|group| tag_f64(group, tag)))
            .filter(|v| v.is_finite())
    };
    (
        read(tags::RESCALE_SLOPE)
            .filter(|v| *v != 0.0)
            .unwrap_or(1.0) as f32,
        read(tags::RESCALE_INTERCEPT).unwrap_or(0.0) as f32,
    )
}

fn point(values: &[f64]) -> Option<[f64; 3]> {
    <[f64; 3]>::try_from(values.get(..3)?).ok()
}

/// Where each frame of a file lies. Older files with several frames give the place of the
/// first one and the steps to the others, or only how thick a slice is.
fn frame_positions(
    obj: &InMemDicomObject,
    frames: usize,
    first: Option<[f64; 3]>,
    orientation: Option<[f64; 6]>,
    thickness: Option<f64>,
) -> Vec<Option<[f64; 3]>> {
    let stated: Vec<_> = (0..frames)
        .map(|frame| {
            functional_group(obj, frame, tags::PLANE_POSITION_SEQUENCE)
                .and_then(|group| point(&tag_f64_vec(group, tags::IMAGE_POSITION_PATIENT)))
        })
        .collect();
    if stated.iter().all(Option::is_some) {
        return stated;
    }
    let normal = orientation
        .and_then(direction_from_image_orientation)
        .map(|d| d[2]);
    let (Some(first), Some(normal)) = (first, normal) else {
        return vec![None; frames];
    };
    let steps = [tags::GRID_FRAME_OFFSET_VECTOR, tags::SLICE_LOCATION_VECTOR]
        .into_iter()
        .map(|tag| tag_f64_vec(obj, tag))
        .find(|steps| steps.len() == frames);
    let step = tag_f64(obj, tags::SPACING_BETWEEN_SLICES)
        .map(f64::abs)
        .filter(|v| *v > 0.0)
        .or(thickness);
    (0..frames)
        .map(|frame| {
            let by = match (&steps, step) {
                (Some(steps), _) => steps[frame] - steps[0],
                (None, Some(step)) => step * frame as f64,
                (None, None) => return None,
            };
            Some([0, 1, 2].map(|axis| first[axis] + normal[axis] * by))
        })
        .collect()
}

fn tag_f64_vec(obj: &InMemDicomObject, tag: dicom_core::Tag) -> Vec<f64> {
    if let Ok(el) = obj.element(tag) {
        if let Ok(multi) = el.to_multi_float64() {
            return multi;
        }
        if let Ok(text) = el.to_str() {
            return text
                .split('\\')
                .filter_map(|part| part.trim().parse::<f64>().ok())
                .collect();
        }
    }
    Vec::new()
}

fn has_dicom_preamble(path: &Path) -> bool {
    let Ok(buf) = read_prefix_transparent(path, 132) else {
        return false;
    };
    buf.len() >= 132 && &buf[128..132] == b"DICM"
}

fn is_dicom_candidate(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase());

    if let Some(ref ext_str) = ext {
        if matches!(ext_str.as_str(), "dcm" | "dcom" | "dicom" | "ima") {
            return true;
        }
        if IGNORED_EXTENSIONS.contains(&ext_str.as_str())
            || STATIC_2D_EXTENSIONS.contains(&ext_str.as_str())
        {
            return false;
        }
    }

    // Extensionless or numeric-suffix files (common in Morita / Planmeca / Vatech exports)
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    let numeric_name = !file_name.is_empty()
        && file_name
            .chars()
            .all(|c| c.is_ascii_digit() || c == '.' || c == '_' || c == '-');

    ext.is_none() || numeric_name || has_dicom_preamble(path)
}

#[derive(Debug, Clone)]
struct ParsedDicomFile {
    file_path: PathBuf,
    study_uid: Option<String>,
    study_date: Option<String>,
    study_description: Option<String>,
    institution_name: Option<String>,
    manufacturer: Option<String>,
    patient: PatientMetadata,
    series_uid: String,
    series_number: Option<i32>,
    series_description: Option<String>,
    protocol_name: Option<String>,
    modality: String,
    sop_class_uid: Option<String>,
    sop_instance_uid: Option<String>,
    instance_number: Option<i32>,
    slice_location: Option<f64>,
    image_position_patient: Option<[f64; 3]>,
    image_orientation_patient: Option<[f64; 6]>,
    pixel_spacing: Option<[f64; 2]>,
    pixel_scale: Option<PixelScale>,
    device: Option<DeviceIdentity>,
    slice_thickness: Option<f64>,
    rows: Option<u32>,
    columns: Option<u32>,
    /// Set when the file holds several frames; each is listed as a picture of its own.
    frame_index: Option<usize>,
    has_pixel_data: bool,
}

/// Every picture in a file: one, or as many as it has frames.
fn parse_single_dicom(path: &Path) -> Option<Vec<ParsedDicomFile>> {
    let obj = open_dicom_robust(path).ok()?;
    let measures = functional_group(&obj, 0, tags::PIXEL_MEASURES_SEQUENCE);

    let modality = tag_string(&obj, tags::MODALITY).unwrap_or_default();
    let sop_class_uid = tag_string(&obj, tags::SOP_CLASS_UID);
    let sop_instance_uid = tag_string(&obj, tags::SOP_INSTANCE_UID);
    let series_number = tag_i32(&obj, tags::SERIES_NUMBER);
    let series_uid = tag_string(&obj, tags::SERIES_INSTANCE_UID)
        .unwrap_or_else(|| format!("series_{}", series_number.unwrap_or(0)));

    let ipp_vals = tag_f64_vec(&obj, tags::IMAGE_POSITION_PATIENT);
    let image_position_patient = if ipp_vals.len() >= 3 {
        Some([ipp_vals[0], ipp_vals[1], ipp_vals[2]])
    } else {
        None
    };

    let iop_vals = tag_f64_vec(&obj, tags::IMAGE_ORIENTATION_PATIENT);
    let image_orientation_patient = <[f64; 6]>::try_from(iop_vals.as_slice()).ok().or_else(|| {
        let group = functional_group(&obj, 0, tags::PLANE_ORIENTATION_SEQUENCE)?;
        <[f64; 6]>::try_from(tag_f64_vec(group, tags::IMAGE_ORIENTATION_PATIENT).as_slice()).ok()
    });

    // DICOM order is row spacing, column spacing; ours is x, y.
    let spacing_of = |tag| {
        let mut values = tag_f64_vec(&obj, tag);
        if values.is_empty() {
            values = measures.map_or_else(Vec::new, |group| tag_f64_vec(group, tag));
        }
        (values.len() >= 2 && values[0] > 0.0 && values[1] > 0.0).then(|| [values[1], values[0]])
    };
    let detector_spacing = spacing_of(tags::IMAGER_PIXEL_SPACING);
    let object_spacing = spacing_of(tags::PIXEL_SPACING);
    let pixel_scale = if NATIVE_3D_MODALITIES.contains(&modality.trim().to_uppercase().as_str()) {
        object_spacing.or(detector_spacing).map(|mm| PixelScale {
            mm,
            source: SpacingSource::Object,
        })
    } else {
        projection_scale(
            object_spacing,
            detector_spacing,
            tag_string(&obj, tags::PIXEL_SPACING_CALIBRATION_TYPE).as_deref(),
            tag_f64(&obj, tags::ESTIMATED_RADIOGRAPHIC_MAGNIFICATION_FACTOR),
        )
    };
    let device = tag_string(&obj, tags::MANUFACTURER)
        .zip(tag_string(&obj, tags::MANUFACTURER_MODEL_NAME))
        .map(|(manufacturer, model)| DeviceIdentity {
            manufacturer,
            model,
            serial: tag_string(&obj, tags::DEVICE_SERIAL_NUMBER),
        });

    let has_pixel_data = obj.element(tags::PIXEL_DATA).is_ok();
    let number_of_frames = tag_i32(&obj, tags::NUMBER_OF_FRAMES)
        .filter(|&n| n > 0)
        .unwrap_or(1) as usize;

    let slice_thickness = tag_f64(&obj, tags::SLICE_THICKNESS)
        .or_else(|| measures.and_then(|group| tag_f64(group, tags::SLICE_THICKNESS)))
        .filter(|&v| v > 0.0);

    let parsed = ParsedDicomFile {
        file_path: path.to_path_buf(),
        study_uid: tag_string(&obj, tags::STUDY_INSTANCE_UID),
        study_date: tag_string(&obj, tags::STUDY_DATE),
        study_description: tag_string(&obj, tags::STUDY_DESCRIPTION),
        institution_name: tag_string(&obj, tags::INSTITUTION_NAME),
        manufacturer: tag_string(&obj, tags::MANUFACTURER),
        patient: PatientMetadata {
            name: tag_string(&obj, tags::PATIENT_NAME),
            patient_id: tag_string(&obj, tags::PATIENT_ID),
            birth_date: tag_string(&obj, tags::PATIENT_BIRTH_DATE),
            sex: tag_string(&obj, tags::PATIENT_SEX),
        },
        series_uid,
        series_number,
        series_description: tag_string(&obj, tags::SERIES_DESCRIPTION),
        protocol_name: tag_string(&obj, tags::PROTOCOL_NAME),
        modality,
        sop_class_uid,
        sop_instance_uid,
        instance_number: tag_i32(&obj, tags::INSTANCE_NUMBER),
        slice_location: tag_f64(&obj, tags::SLICE_LOCATION),
        image_position_patient,
        image_orientation_patient,
        pixel_spacing: pixel_scale.map(|scale| scale.mm),
        pixel_scale,
        device,
        slice_thickness,
        rows: tag_u32(&obj, tags::ROWS),
        columns: tag_u32(&obj, tags::COLUMNS),
        frame_index: None,
        has_pixel_data,
    };
    if number_of_frames < 2 {
        return Some(vec![parsed]);
    }
    let positions = frame_positions(
        &obj,
        number_of_frames,
        image_position_patient,
        image_orientation_patient,
        slice_thickness,
    );
    Some(
        positions
            .into_iter()
            .enumerate()
            .map(|(frame, position)| ParsedDicomFile {
                frame_index: Some(frame),
                image_position_patient: position.or(image_position_patient),
                ..parsed.clone()
            })
            .collect(),
    )
}

/// The body axis a slice looks along, for slices that say how they lie.
fn facing(file: &ParsedDicomFile) -> Option<&'static str> {
    let normal = direction_from_image_orientation(file.image_orientation_patient?)?[2];
    let along = (0..3).max_by(|a, b| normal[*a].abs().total_cmp(&normal[*b].abs()))?;
    Some(["sagittal", "coronal", "axial"][along])
}

/// Machines file more under one series than one stack of slices: a scout view, or the same
/// scan cut three ways. Those are taken apart. The largest stack keeps the number of the
/// series, so what was drawn on it stays with it; the others get a name of their own that
/// is the same at every visit.
fn split_stacks(
    series_uid: &str,
    files: Vec<ParsedDicomFile>,
) -> Vec<(String, Vec<ParsedDicomFile>)> {
    let volume = files
        .first()
        .is_some_and(|f| NATIVE_3D_MODALITIES.contains(&f.modality.trim().to_uppercase().as_str()));
    if !volume {
        return vec![(series_uid.to_string(), files)];
    }
    let mut stacks: Vec<(
        (Option<u32>, Option<u32>, &'static str),
        Vec<ParsedDicomFile>,
    )> = Vec::new();
    let mut unsure = Vec::new();
    for file in files {
        let Some(facing) = facing(&file) else {
            unsure.push(file);
            continue;
        };
        let key = (file.rows, file.columns, facing);
        match stacks.iter_mut().find(|(known, _)| *known == key) {
            Some((_, stack)) => stack.push(file),
            None => stacks.push((key, vec![file])),
        }
    }
    // A slice that does not say how it lies goes with those of its size.
    for file in unsure {
        let size = (file.rows, file.columns);
        match stacks
            .iter_mut()
            .filter(|((rows, columns, _), _)| (*rows, *columns) == size)
            .max_by_key(|(_, stack)| stack.len())
        {
            Some((_, stack)) => stack.push(file),
            None => stacks.push(((size.0, size.1, "stack"), vec![file])),
        }
    }
    let rank = |facing: &str| usize::from(facing != "axial");
    stacks.sort_by(|((r1, c1, f1), a), ((r2, c2, f2), b)| {
        b.len()
            .cmp(&a.len())
            .then_with(|| rank(f1).cmp(&rank(f2)))
            .then_with(|| f1.cmp(f2))
            .then_with(|| (r2, c2).cmp(&(r1, c1)))
    });
    stacks
        .into_iter()
        .enumerate()
        .map(|(at, ((rows, columns, facing), stack))| {
            let name = if at == 0 {
                series_uid.to_string()
            } else {
                format!(
                    "{series_uid}~{facing}-{}x{}",
                    columns.unwrap_or(0),
                    rows.unwrap_or(0)
                )
            };
            (name, stack)
        })
        .collect()
}

/// What a projection image says about its own scale (PS3.3, 10.7.1.3). Sizes at the
/// detector and sizes in the patient differ by the magnification, so which of the two a
/// number is matters as much as the number.
fn projection_scale(
    object: Option<[f64; 2]>,
    detector: Option<[f64; 2]>,
    calibration: Option<&str>,
    magnification: Option<f64>,
) -> Option<PixelScale> {
    let differs =
        |a: [f64; 2], b: [f64; 2]| a.iter().zip(b).any(|(a, b)| (a - b).abs() > a.abs() * 1e-4);
    let (mm, source) = match (object, detector) {
        (Some(size), _) if calibration.is_some_and(|c| c.eq_ignore_ascii_case("FIDUCIAL")) => {
            (size, SpacingSource::Object)
        }
        (Some(size), _) if calibration.is_some() => (size, SpacingSource::Corrected),
        (Some(size), Some(at_detector)) if differs(size, at_detector) => {
            (size, SpacingSource::Corrected)
        }
        (_, Some(at_detector)) => match magnification.filter(|m| *m > 1.0 && *m <= 5.0) {
            Some(m) => (at_detector.map(|v| v / m), SpacingSource::Corrected),
            None => (at_detector, SpacingSource::Detector),
        },
        (Some(size), None) => (size, SpacingSource::Unstated),
        (None, None) => return None,
    };
    Some(PixelScale { mm, source })
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// Row, column and slice-normal unit vectors from `ImageOrientationPatient`.
/// Returns `None` unless both vectors are unit length and perpendicular.
pub fn direction_from_image_orientation(iop: [f64; 6]) -> Option<[[f64; 3]; 3]> {
    const TOLERANCE: f64 = 1e-2;
    let row = [iop[0], iop[1], iop[2]];
    let col = [iop[3], iop[4], iop[5]];
    let row_len = dot(row, row).sqrt();
    let col_len = dot(col, col).sqrt();
    if (row_len - 1.0).abs() > TOLERANCE
        || (col_len - 1.0).abs() > TOLERANCE
        || dot(row, col).abs() > TOLERANCE
    {
        return None;
    }
    let row = row.map(|v| v / row_len);
    let col = col.map(|v| v / col_len);
    let normal = [
        row[1] * col[2] - row[2] * col[1],
        row[2] * col[0] - row[0] * col[2],
        row[0] * col[1] - row[1] * col[0],
    ];
    Some([row, col, normal])
}

/// Orientation shared by every slice, or `None` when any slice lacks it or disagrees.
fn series_direction(files: &[ParsedDicomFile]) -> Option<[[f64; 3]; 3]> {
    let first = files.first()?.image_orientation_patient?;
    let consistent = files.iter().all(|f| {
        f.image_orientation_patient
            .is_some_and(|iop| iop.iter().zip(first).all(|(a, b)| (a - b).abs() < 1e-3))
    });
    consistent
        .then(|| direction_from_image_orientation(first))
        .flatten()
}

/// Orders slices along the slice normal (the z axis when orientation is unknown), so the
/// volume's z index always increases in the direction reported by `SeriesInfo::direction`.
fn sort_dicom_files_deterministically(files: &mut [ParsedDicomFile], normal: [f64; 3]) {
    let position = |f: &ParsedDicomFile| {
        f.image_position_patient
            .map(|p| dot(p, normal))
            .or(f.slice_location)
    };
    files.sort_by(|a, b| match (position(a), position(b)) {
        (Some(za), Some(zb)) if (za - zb).abs() > 1e-6 => za.total_cmp(&zb),
        _ => {
            let inst_a = a.instance_number.unwrap_or(i32::MAX);
            let inst_b = b.instance_number.unwrap_or(i32::MAX);
            inst_a
                .cmp(&inst_b)
                .then_with(|| a.file_path.cmp(&b.file_path))
                .then_with(|| a.frame_index.cmp(&b.frame_index))
        }
    });
}

struct SliceGeometry {
    spacing: Option<f64>,
    uniform: bool,
}

/// Slice spacing measured between slice positions. Uses the median gap, so a single
/// missing slice is reported as non-uniform instead of silently stretching the volume.
fn measure_slice_geometry(files: &[ParsedDicomFile], normal: [f64; 3]) -> SliceGeometry {
    let positions: Vec<f64> = files
        .iter()
        .filter_map(|f| f.image_position_patient.map(|p| dot(p, normal)))
        .collect();
    if positions.len() < 2 || positions.len() != files.len() {
        return SliceGeometry {
            spacing: None,
            uniform: true,
        };
    }
    let mut gaps: Vec<f64> = positions.windows(2).map(|w| (w[1] - w[0]).abs()).collect();
    gaps.sort_by(f64::total_cmp);
    let median = gaps[gaps.len() / 2];
    if median <= 1e-4 {
        return SliceGeometry {
            spacing: None,
            uniform: false,
        };
    }
    let uniform = gaps.iter().all(|gap| (gap - median).abs() <= median * 0.05);
    SliceGeometry {
        spacing: Some(median),
        uniform,
    }
}

pub fn scan_study_directory(study_path: &Path) -> Result<ScannedStudy, ImagingError> {
    if !study_path.exists() || !study_path.is_dir() {
        return Err(ImagingError::InvalidInput(format!(
            "Study directory does not exist: {}",
            study_path.display()
        )));
    }

    let mut metadata = StudyMetadata::default();
    let mut series_list = Vec::new();

    // 1. Discover J. Morita proprietary `.vol` 3D volumes
    let jm_volumes = discover_jm_volumes(study_path);
    for vol in jm_volumes {
        let dims = vol.dimensions;
        let spacing = vol.spacing;
        let origin = vol.origin;
        let num_slices = vol.num_slices;
        let series_uid = vol.series_uid.clone();
        let description = vol.description.clone();
        let file_path = vol.file_path.clone();

        series_list.push(SeriesInfo {
            series_uid: series_uid.clone(),
            series_number: Some(1),
            series_description: description,
            protocol_name: None,
            modality: "CBCT".to_string(),
            dental_modality: "CBCT".to_string(),
            classification: SeriesClassification::ThreeD,
            source_kind: SourceKind::Morita,
            num_slices,
            spacing,
            spacing_source: Some(SpacingSource::Object),
            origin,
            direction: vol
                .turned
                .then_some([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]),
            uniform_slice_spacing: true,
            dimensions: Some(dims),
            instances: vec![InstanceInfo {
                file_path,
                sop_instance_uid: None,
                instance_number: Some(1),
                slice_location: None,
                image_position_patient: None,
                frame_index: None,
                image_index: 0,
                rows: Some(dims[1] as u32),
                columns: Some(dims[0] as u32),
                pixel_scale: None,
                device: None,
                source_instance_key: SourceInstanceKey::compute(&series_uid, None, None, Some(0)),
            }],
            morita_volume: Some(vol),
        });
    }

    // 2. Collect candidate DICOM files & static 2D images
    let mut dicom_candidates = Vec::new();
    let mut static_2d_files = Vec::new();
    let mut tiffs = Vec::new();

    let walker = WalkDir::new(study_path)
        .into_iter()
        .filter_entry(|e| e.file_name() != VOLUME_CACHE_DIR_NAME);
    for entry in walker.filter_map(Result::ok) {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            let ext_lower = ext.to_lowercase();
            if matches!(ext_lower.as_str(), "tif" | "tiff") {
                tiffs.push(path.to_path_buf());
                continue;
            }
            if STATIC_2D_EXTENSIONS.contains(&ext_lower.as_str()) {
                static_2d_files.push(path.to_path_buf());
                continue;
            }
        }
        if is_dicom_candidate(path) {
            dicom_candidates.push(path.to_path_buf());
        }
    }

    // Parallel DICOM header parsing via rayon
    dicom_candidates.sort();
    let mut parsed_dicoms: Vec<ParsedDicomFile> = dicom_candidates
        .par_iter()
        .filter_map(|path| parse_single_dicom(path))
        .flatten()
        .collect();
    // An export copied into two folders is still one set of slices.
    let mut seen = HashSet::new();
    parsed_dicoms.retain(|file| match &file.sop_instance_uid {
        Some(sop) => seen.insert((sop.clone(), file.frame_index)),
        None => true,
    });

    if let Some(first) = parsed_dicoms.first() {
        metadata.study_instance_uid = first.study_uid.clone();
        metadata.study_date = first.study_date.clone();
        metadata.study_description = first.study_description.clone();
        metadata.institution_name = first.institution_name.clone();
        metadata.manufacturer = first.manufacturer.clone();
        metadata.patient = first.patient.clone();
    }

    let mut grouped: HashMap<String, Vec<ParsedDicomFile>> = HashMap::new();
    for item in parsed_dicoms {
        grouped
            .entry(item.series_uid.clone())
            .or_default()
            .push(item);
    }

    let mut stacks: Vec<(String, Vec<ParsedDicomFile>)> = grouped
        .into_iter()
        .flat_map(|(series_uid, files)| split_stacks(&series_uid, files))
        .collect();
    stacks.sort_by(|a, b| a.0.cmp(&b.0));

    for (series_uid, mut files) in stacks {
        let direction = series_direction(&files);
        let normal = direction.map_or([0.0, 0.0, 1.0], |d| d[2]);
        sort_dicom_files_deterministically(&mut files, normal);
        let slice_geometry = measure_slice_geometry(&files, normal);

        let first = &files[0];
        let total_frames = files.len();
        let has_pixel = files.iter().any(|f| f.has_pixel_data);
        let classification = classify_series(
            total_frames,
            &first.modality,
            has_pixel,
            first.sop_class_uid.as_deref(),
        );

        let raw_desc = first.series_description.clone().unwrap_or_default();
        let proto = first.protocol_name.as_deref().unwrap_or("");
        let dental_modality =
            detect_dental_modality(&first.modality, &raw_desc, proto, total_frames);
        let desc = if !raw_desc.is_empty() {
            raw_desc
        } else if classification == SeriesClassification::ThreeD {
            if let Some(num) = first.series_number {
                format!("Series {num} ({dental_modality} 3D Volume)")
            } else {
                format!("{dental_modality} 3D Volume")
            }
        } else {
            let file_stem = first
                .file_path
                .file_stem()
                .and_then(|s| s.to_str())
                .filter(|s| !s.is_empty());
            match file_stem {
                Some(stem) if dental_modality.eq_ignore_ascii_case(&first.modality) => {
                    format!("{} ({stem})", first.modality)
                }
                _ => format!("{dental_modality} Radiograph"),
            }
        };

        let xy = first.pixel_spacing.unwrap_or([0.25, 0.25]);
        let sz = slice_geometry
            .spacing
            .or(first.slice_thickness)
            .unwrap_or(xy[0]);
        let origin = first.image_position_patient.unwrap_or([0.0, 0.0, 0.0]);
        let dimensions = first
            .columns
            .zip(first.rows)
            .map(|(cols, rows)| [cols as usize, rows as usize, total_frames]);

        let mut instances = Vec::with_capacity(total_frames);
        let mut image_index: i32 = 0;

        for parsed in &files {
            let frame_index = parsed.frame_index.map(|frame| frame as i32);
            instances.push(InstanceInfo {
                file_path: parsed.file_path.clone(),
                sop_instance_uid: parsed.sop_instance_uid.clone(),
                instance_number: parsed.instance_number,
                slice_location: parsed.slice_location,
                image_position_patient: parsed.image_position_patient,
                frame_index,
                image_index,
                rows: parsed.rows,
                columns: parsed.columns,
                pixel_scale: parsed.pixel_scale,
                device: parsed.device.clone(),
                source_instance_key: SourceInstanceKey::compute(
                    &series_uid,
                    parsed.sop_instance_uid.as_deref(),
                    frame_index,
                    Some(image_index),
                ),
            });
            image_index += 1;
        }

        series_list.push(SeriesInfo {
            series_uid,
            series_number: first.series_number,
            series_description: desc,
            protocol_name: first.protocol_name.clone(),
            modality: first.modality.clone(),
            dental_modality,
            classification,
            source_kind: SourceKind::Dicom,
            num_slices: total_frames,
            spacing: [xy[0], xy[1], sz],
            // Slices of a volume are not projections: their spacing is that of the patient.
            spacing_source: first.pixel_scale.map(|scale| match classification {
                SeriesClassification::ThreeD => SpacingSource::Object,
                _ => scale.source,
            }),
            origin,
            direction,
            uniform_slice_spacing: slice_geometry.uniform,
            dimensions,
            instances,
            morita_volume: None,
        });
    }

    // 3. Static 2D images or Morita BMP/JPG slice folders
    static_2d_files.sort();
    let has_photo_proc = study_path.join("photo_proc.txt").exists();
    if has_photo_proc && static_2d_files.len() > 10 && series_list.is_empty() {
        let proc_meta = parse_morita_photo_proc(study_path);
        let series_uid = "morita_default_series".to_string();
        let instances: Vec<InstanceInfo> = static_2d_files
            .iter()
            .enumerate()
            .map(|(idx, path)| InstanceInfo {
                file_path: path.clone(),
                sop_instance_uid: None,
                instance_number: Some((idx + 1) as i32),
                slice_location: None,
                image_position_patient: None,
                frame_index: None,
                image_index: idx as i32,
                rows: None,
                columns: None,
                pixel_scale: None,
                device: None,
                source_instance_key: SourceInstanceKey::compute(
                    &series_uid,
                    None,
                    None,
                    Some(idx as i32),
                ),
            })
            .collect();

        series_list.push(SeriesInfo {
            series_uid,
            series_number: Some(1),
            series_description: "J. Morita CBCT".to_string(),
            protocol_name: None,
            modality: "CBCT".to_string(),
            dental_modality: "CBCT".to_string(),
            classification: SeriesClassification::ThreeD,
            source_kind: SourceKind::Morita,
            num_slices: instances.len(),
            spacing: [
                proc_meta.pixel_spacing,
                proc_meta.pixel_spacing,
                proc_meta.slice_thickness,
            ],
            spacing_source: Some(SpacingSource::Object),
            origin: [0.0, 0.0, 0.0],
            direction: None,
            uniform_slice_spacing: true,
            dimensions: None,
            instances,
            morita_volume: None,
        });
        static_2d_files.clear();
    }

    // Keep legacy series indices stable. Standalone TIFFs must never become
    // slices of a Morita photo_proc stack.
    tiffs.sort();
    static_2d_files.extend(tiffs);
    for (idx, path) in static_2d_files.iter().enumerate() {
        let ext_lower = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_default();
        let source_kind = if matches!(ext_lower.as_str(), "tif" | "tiff") {
            SourceKind::StaticTiff
        } else if ext_lower == "png" {
            SourceKind::StaticPng
        } else {
            SourceKind::StaticJpg
        };
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("image")
            .to_string();
        let series_uid = format!("static_2d_{idx}_{stem}");
        let dental_modality = detect_dental_modality("DX", &stem, "", 1);
        series_list.push(SeriesInfo {
            series_uid: series_uid.clone(),
            series_number: Some((idx + 1) as i32),
            series_description: stem,
            protocol_name: None,
            modality: "DX".to_string(),
            dental_modality,
            classification: SeriesClassification::TwoD,
            source_kind,
            num_slices: 1,
            spacing: [0.25, 0.25, 1.0],
            spacing_source: None,
            origin: [0.0, 0.0, 0.0],
            direction: None,
            uniform_slice_spacing: true,
            dimensions: None,
            instances: vec![InstanceInfo {
                file_path: path.clone(),
                sop_instance_uid: None,
                instance_number: Some(1),
                slice_location: None,
                image_position_patient: None,
                frame_index: None,
                image_index: 0,
                rows: None,
                columns: None,
                pixel_scale: None,
                device: None,
                source_instance_key: SourceInstanceKey::compute(&series_uid, None, None, Some(0)),
            }],
            morita_volume: None,
        });
    }

    Ok(ScannedStudy {
        study_path: study_path.to_path_buf(),
        metadata,
        series: series_list,
    })
}
