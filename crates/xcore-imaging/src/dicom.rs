use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};

use dicom_dictionary_std::tags;
use dicom_object::file::ReadPreamble;
use dicom_object::{
    open_file, DefaultDicomObject, FileMetaTableBuilder, InMemDicomObject, OpenFileOptions,
};
use dicom_transfer_syntax_registry::entries::{
    EXPLICIT_VR_LITTLE_ENDIAN, IMPLICIT_VR_LITTLE_ENDIAN,
};
use rayon::prelude::*;
use walkdir::WalkDir;
use xcore_domain::models::{SourceInstanceKey, SourceKind};

use crate::error::ImagingError;
use crate::morita::{discover_jm_volumes, parse_morita_photo_proc};
use crate::types::{
    InstanceInfo, PatientMetadata, ScannedStudy, SeriesClassification, SeriesInfo, StudyMetadata,
};

const NATIVE_2D_MODALITIES: &[&str] = &[
    "DX", "PX", "CR", "IO", "RG", "MG", "XA", "XC", "OT", "SC", "OP", "RF",
];
const NATIVE_3D_MODALITIES: &[&str] = &["CT", "MR", "PT", "NM", "US", "CBCT"];
const NON_IMAGE_MODALITIES: &[&str] = &[
    "PR", "KO", "RTSTRUCT", "RTPLAN", "RTDOSE", "REG", "SEG", "DOC", "AU", "ECG",
];

const IGNORED_EXTENSIONS: &[&str] = &[
    "vti", "json", "txt", "xml", "gif", "zip", "tar", "gz", "py", "js", "html", "css", "log",
    "sql", "md", "tif", "tiff", "vol", "pdf",
];

const STATIC_2D_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "bmp", "webp"];

/// Opens both standard Part-10 DICOM files (128-byte preamble + `DICM` + File Meta Group 0002)
/// and legacy headerless raw datasets (e.g., J.Morita Implicit VR Little Endian starting directly
/// at tag `(0008,xxxx)`), wrapping raw datasets with a valid synthetic FileMetaTable so downstream
/// `dicom-pixeldata` decoding works uniformly.
pub fn open_dicom_robust(path: &Path) -> Result<DefaultDicomObject, ImagingError> {
    if let Ok(obj) = open_file(path) {
        return Ok(obj);
    }

    if let Ok(obj) = OpenFileOptions::new()
        .read_preamble(ReadPreamble::Never)
        .open_file(path)
    {
        return Ok(obj);
    }

    for ts in [
        IMPLICIT_VR_LITTLE_ENDIAN.erased(),
        EXPLICIT_VR_LITTLE_ENDIAN.erased(),
    ] {
        let Ok(file) = File::open(path) else {
            return Err(ImagingError::InvalidInput(format!(
                "Cannot open DICOM file: {}",
                path.display()
            )));
        };
        if let Ok(in_mem) = InMemDicomObject::read_dataset_with_ts(BufReader::new(file), &ts) {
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

fn tag_string(obj: &DefaultDicomObject, tag: dicom_core::Tag) -> Option<String> {
    obj.element(tag)
        .ok()
        .and_then(|el| el.to_str().ok())
        .map(|s| s.trim().trim_end_matches('\0').to_string())
        .filter(|s| !s.is_empty())
}

fn tag_i32(obj: &DefaultDicomObject, tag: dicom_core::Tag) -> Option<i32> {
    obj.element(tag)
        .ok()
        .and_then(|el| el.to_int::<i32>().ok())
        .or_else(|| {
            tag_string(obj, tag).and_then(|s| s.split('\\').next()?.trim().parse::<i32>().ok())
        })
}

fn tag_u32(obj: &DefaultDicomObject, tag: dicom_core::Tag) -> Option<u32> {
    obj.element(tag)
        .ok()
        .and_then(|el| el.to_int::<u32>().ok())
        .or_else(|| {
            tag_string(obj, tag).and_then(|s| s.split('\\').next()?.trim().parse::<u32>().ok())
        })
}

fn tag_f64(obj: &DefaultDicomObject, tag: dicom_core::Tag) -> Option<f64> {
    obj.element(tag)
        .ok()
        .and_then(|el| el.to_float64().ok())
        .or_else(|| {
            tag_string(obj, tag).and_then(|s| s.split('\\').next()?.trim().parse::<f64>().ok())
        })
}

fn tag_f64_vec(obj: &DefaultDicomObject, tag: dicom_core::Tag) -> Vec<f64> {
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
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    let mut buf = [0u8; 132];
    if file.read_exact(&mut buf).is_err() {
        return false;
    }
    &buf[128..132] == b"DICM"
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

#[derive(Debug)]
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
    pixel_spacing: Option<[f64; 2]>,
    slice_thickness: Option<f64>,
    rows: Option<u32>,
    columns: Option<u32>,
    number_of_frames: usize,
    has_pixel_data: bool,
}

fn parse_single_dicom(path: &Path) -> Option<ParsedDicomFile> {
    let obj = open_dicom_robust(path).ok()?;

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

    let ps_vals = {
        let primary = tag_f64_vec(&obj, tags::PIXEL_SPACING);
        if primary.len() >= 2 && primary[0] > 0.0 && primary[1] > 0.0 {
            primary
        } else {
            tag_f64_vec(&obj, tags::IMAGER_PIXEL_SPACING)
        }
    };
    let pixel_spacing = if ps_vals.len() >= 2 && ps_vals[0] > 0.0 && ps_vals[1] > 0.0 {
        Some([ps_vals[1], ps_vals[0]])
    } else {
        None
    };

    let has_pixel_data = obj.element(tags::PIXEL_DATA).is_ok();
    let number_of_frames = tag_i32(&obj, tags::NUMBER_OF_FRAMES)
        .filter(|&n| n > 0)
        .unwrap_or(1) as usize;

    Some(ParsedDicomFile {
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
        pixel_spacing,
        slice_thickness: tag_f64(&obj, tags::SLICE_THICKNESS).filter(|&v| v > 0.0),
        rows: tag_u32(&obj, tags::ROWS),
        columns: tag_u32(&obj, tags::COLUMNS),
        number_of_frames,
        has_pixel_data,
    })
}

fn sort_dicom_files_deterministically(files: &mut [ParsedDicomFile]) {
    files.sort_by(|a, b| {
        let z_a = a
            .image_position_patient
            .map(|p| p[2])
            .or(a.slice_location);
        let z_b = b
            .image_position_patient
            .map(|p| p[2])
            .or(b.slice_location);

        match (z_a, z_b) {
            (Some(za), Some(zb)) if (za - zb).abs() > 1e-6 => za.total_cmp(&zb),
            _ => {
                let inst_a = a.instance_number.unwrap_or(i32::MAX);
                let inst_b = b.instance_number.unwrap_or(i32::MAX);
                inst_a
                    .cmp(&inst_b)
                    .then_with(|| a.file_path.cmp(&b.file_path))
            }
        }
    });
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
            origin,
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
                source_instance_key: SourceInstanceKey::compute(&series_uid, None, None, Some(0)),
            }],
            morita_volume: Some(vol),
        });
    }

    // 2. Collect candidate DICOM files & static 2D images
    let mut dicom_candidates = Vec::new();
    let mut static_2d_files = Vec::new();

    for entry in WalkDir::new(study_path).into_iter().filter_map(Result::ok) {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            let ext_lower = ext.to_lowercase();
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
    let parsed_dicoms: Vec<ParsedDicomFile> = dicom_candidates
        .par_iter()
        .filter_map(|path| parse_single_dicom(path))
        .collect();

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

    let mut sorted_uids: Vec<String> = grouped.keys().cloned().collect();
    sorted_uids.sort();

    for series_uid in sorted_uids {
        let Some(mut files) = grouped.remove(&series_uid) else {
            continue;
        };
        sort_dicom_files_deterministically(&mut files);

        let first = &files[0];
        let total_frames: usize = files.iter().map(|f| f.number_of_frames.max(1)).sum();
        let has_pixel = files.iter().any(|f| f.has_pixel_data);
        let classification = classify_series(
            total_frames,
            &first.modality,
            has_pixel,
            first.sop_class_uid.as_deref(),
        );

        let raw_desc = first.series_description.clone().unwrap_or_default();
        let proto = first.protocol_name.as_deref().unwrap_or("");
        let dental_modality = detect_dental_modality(&first.modality, &raw_desc, proto, total_frames);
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

        // Compute Z-spacing from consecutive ImagePositionPatient if available
        let computed_z_spacing = if files.len() >= 2 {
            match (
                files[0].image_position_patient,
                files[1].image_position_patient,
            ) {
                (Some(p0), Some(p1)) => {
                    let dz = (p1[2] - p0[2]).abs();
                    if dz > 1e-4 {
                        Some(dz)
                    } else {
                        None
                    }
                }
                _ => None,
            }
        } else {
            None
        };

        let xy = first.pixel_spacing.unwrap_or([0.25, 0.25]);
        let sz = computed_z_spacing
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
            if parsed.number_of_frames > 1 {
                for frame_idx in 0..parsed.number_of_frames {
                    let key = SourceInstanceKey::compute(
                        &series_uid,
                        parsed.sop_instance_uid.as_deref(),
                        Some(frame_idx as i32),
                        Some(image_index),
                    );
                    instances.push(InstanceInfo {
                        file_path: parsed.file_path.clone(),
                        sop_instance_uid: parsed.sop_instance_uid.clone(),
                        instance_number: parsed.instance_number,
                        slice_location: parsed.slice_location,
                        image_position_patient: parsed.image_position_patient,
                        frame_index: Some(frame_idx as i32),
                        image_index,
                        rows: parsed.rows,
                        columns: parsed.columns,
                        source_instance_key: key,
                    });
                    image_index += 1;
                }
            } else {
                let key = SourceInstanceKey::compute(
                    &series_uid,
                    parsed.sop_instance_uid.as_deref(),
                    None,
                    Some(image_index),
                );
                instances.push(InstanceInfo {
                    file_path: parsed.file_path.clone(),
                    sop_instance_uid: parsed.sop_instance_uid.clone(),
                    instance_number: parsed.instance_number,
                    slice_location: parsed.slice_location,
                    image_position_patient: parsed.image_position_patient,
                    frame_index: None,
                    image_index,
                    rows: parsed.rows,
                    columns: parsed.columns,
                    source_instance_key: key,
                });
                image_index += 1;
            }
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
            origin,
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
            origin: [0.0, 0.0, 0.0],
            dimensions: None,
            instances,
            morita_volume: None,
        });
    } else {
        for (idx, path) in static_2d_files.iter().enumerate() {
            let ext_lower = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_lowercase())
                .unwrap_or_default();
            let source_kind = if ext_lower == "png" {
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
                origin: [0.0, 0.0, 0.0],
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
                    source_instance_key: SourceInstanceKey::compute(
                        &series_uid,
                        None,
                        None,
                        Some(0),
                    ),
                }],
                morita_volume: None,
            });
        }
    }

    Ok(ScannedStudy {
        study_path: study_path.to_path_buf(),
        metadata,
        series: series_list,
    })
}
