use serde::{Deserialize, Serialize};
use serde_json::Value;

const ANNOTATION_TYPES: &[&str] = &[
    "arrow",
    "circle",
    "text",
    "freehand",
    "region",
    "brush",
    "measurement",
];
const VIEWER_TYPES: &[&str] = &["2d", "slice", "3d"];
const REVIEW_STATUSES: &[&str] = &["draft", "submitted", "approved", "rejected"];
const SLICE_AXES: &[&str] = &["axial", "coronal", "sagittal"];
const FINDING_TYPES: &[&str] = &[
    "caries",
    "bone_resorption",
    "implant_site",
    "fracture",
    "periapical_lesion",
    "measurement",
    "other",
];
const SEVERITIES: &[&str] = &["S1", "S2", "S3"];
const SURFACES: &[&str] = &[
    "mesial", "distal", "occlusal", "buccal", "lingual", "cervical", "root",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnnotationPayloadInput {
    pub id: String,
    #[serde(alias = "seriesUid")]
    pub series_uid: String,
    #[serde(alias = "viewerType")]
    pub viewer_type: String,
    #[serde(default, alias = "sliceAxis")]
    pub slice_axis: Option<String>,
    #[serde(default, alias = "sliceIndex")]
    pub slice_index: Option<i32>,
    #[serde(rename = "type")]
    pub annotation_type: String,
    pub coordinates: Value,
    pub metadata: Value,
    #[serde(default = "default_review_status", alias = "reviewStatus")]
    pub review_status: String,
}

fn default_review_status() -> String {
    "draft".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidationResult {
    pub valid: bool,
    pub errors: Vec<String>,
}

fn json_number(value: &Value) -> Option<f64> {
    match value {
        Value::Number(num) => num.as_f64().filter(|n| n.is_finite()),
        Value::String(text) => text.trim().parse::<f64>().ok().filter(|n| n.is_finite()),
        _ => None,
    }
}

pub fn is_normalized_point(value: &Value) -> bool {
    let Some(obj) = value.as_object() else {
        return false;
    };
    let (Some(x), Some(y)) = (
        obj.get("x").and_then(json_number),
        obj.get("y").and_then(json_number),
    ) else {
        return false;
    };
    (0.0..=1.0).contains(&x) && (0.0..=1.0).contains(&y)
}

pub fn is_world_point_3d(value: &Value) -> bool {
    let Some(arr) = value.as_array() else {
        return false;
    };
    arr.len() >= 3 && arr.iter().all(|item| json_number(item).is_some())
}

pub fn is_world_brush_3d(value: &Value) -> bool {
    let Some(obj) = value.as_object() else {
        return false;
    };
    let Some(centers) = obj.get("centers").and_then(Value::as_array) else {
        return false;
    };
    let Some(radius_mm) = obj.get("radius_mm").and_then(json_number) else {
        return false;
    };
    !centers.is_empty() && centers.iter().all(is_world_point_3d) && radius_mm > 0.0
}

pub fn is_world_line_3d(coordinates: &Value) -> bool {
    let Some(obj) = coordinates.as_object() else {
        return false;
    };
    obj.get("world_start").is_some_and(is_world_point_3d)
        && obj.get("world_end").is_some_and(is_world_point_3d)
}

pub fn is_world_text_3d(coordinates: &Value) -> bool {
    coordinates
        .as_object()
        .and_then(|obj| obj.get("world_point"))
        .is_some_and(is_world_point_3d)
}

fn has_normalized_line(coordinates: &Value) -> bool {
    let Some(obj) = coordinates.as_object() else {
        return false;
    };
    obj.get("start").is_some_and(is_normalized_point)
        && obj.get("end").is_some_and(is_normalized_point)
}

fn has_normalized_point_path(coordinates: &Value, min_points: usize) -> bool {
    coordinates
        .as_object()
        .and_then(|obj| obj.get("points"))
        .and_then(Value::as_array)
        .is_some_and(|pts| pts.len() >= min_points && pts.iter().all(is_normalized_point))
}

fn has_world_point_path(coordinates: &Value, min_points: usize) -> bool {
    coordinates
        .as_object()
        .and_then(|obj| obj.get("world_points"))
        .and_then(Value::as_array)
        .is_some_and(|pts| pts.len() >= min_points && pts.iter().all(is_world_point_3d))
}

fn is_truthy_positive_dimension(value: Option<&Value>) -> bool {
    value.and_then(json_number).is_some_and(|n| n > 0.0)
}

fn is_non_empty_string_or_number(value: Option<&Value>) -> bool {
    match value {
        Some(Value::String(s)) => !s.trim().is_empty(),
        Some(Value::Number(_)) => true,
        _ => false,
    }
}

/// Marks records written by the analysis workspace. They always carry their geometry in
/// patient millimetres, or in pixels for a radiograph, and may lie in a plane that is
/// none of the three scan axes.
const WORKSPACE_SCHEMA: &str = "workspace/1";

fn is_workspace_record(annotation: &AnnotationPayloadInput) -> bool {
    annotation.viewer_type != "3d"
        && annotation
            .metadata
            .get("record_schema")
            .and_then(Value::as_str)
            == Some(WORKSPACE_SCHEMA)
}

/// Fewest points each kind of workspace record needs to mean anything.
fn workspace_points_needed(kind: &str) -> Option<usize> {
    match kind {
        "distance_slice" | "path_slice" | "note_arrow" | "brush_slice" | "jaw_joint" => Some(2),
        "angle_slice" | "arch_curve" | "region_slice" => Some(3),
        "axes_slice" | "ellipse_slice" => Some(4),
        "probe_slice" | "note_text" | "key_view" | "segment_volume" => Some(1),
        _ => None,
    }
}

fn validate_workspace_geometry(annotation: &AnnotationPayloadInput, errors: &mut Vec<String>) {
    let kind = annotation
        .metadata
        .get("measurement_kind")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let Some(needed) = workspace_points_needed(kind) else {
        errors.push("metadata.measurement_kind is not a known workspace record".to_string());
        return;
    };
    let complete = has_world_point_path(&annotation.coordinates, needed)
        || (needed == 2 && is_world_line_3d(&annotation.coordinates));
    if !complete {
        errors.push(format!(
            "{kind} needs at least {needed} world point(s) in millimetres"
        ));
    }
    if kind == "jaw_joint" && !is_jaw_joint(annotation) {
        errors
            .push("jaw_joint needs two poles and two points for every space it names".to_string());
    }
    if kind == "segment_volume" && !is_segment_mask(annotation.coordinates.get("mask")) {
        errors.push(
            "segment_volume needs a mask whose runs fill its box and add up to its count"
                .to_string(),
        );
    }
}

/// The two poles of a condyle, then where each space begins and ends. Without the names of
/// the spaces nobody could tell later which distance is which.
fn is_jaw_joint(annotation: &AnnotationPayloadInput) -> bool {
    let points = annotation
        .coordinates
        .get("world_points")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let spaces: Option<Vec<&str>> = annotation
        .metadata
        .pointer("/joint/spaces")
        .and_then(Value::as_array)
        .and_then(|list| list.iter().map(Value::as_str).collect());
    spaces.is_some_and(|spaces| {
        let known = spaces.iter().enumerate().all(|(i, space)| {
            ["front", "top", "back"].contains(space) && !spaces[..i].contains(space)
        });
        known && points == 2 + 2 * spaces.len()
    })
}

/// A whole sinus takes about a hundred kilobytes; this leaves room for a jaw.
const MAX_MASK_TEXT: usize = 4 * 1024 * 1024;
const MAX_MASK_VOXELS: u64 = 1 << 30;

/// The voxels of a segment: run lengths of nothing and something in turn, seven bits to a
/// byte, in a box of the scan. They have to add up, or the volume in the report is not the
/// volume that is drawn.
fn is_segment_mask(value: Option<&Value>) -> bool {
    use base64::Engine;

    let triple = |key: &str| -> Option<Vec<u64>> {
        let list = value?.get(key)?.as_array()?;
        let numbers: Vec<u64> = list.iter().filter_map(Value::as_u64).collect();
        (list.len() == 3 && numbers.len() == 3).then_some(numbers)
    };
    let (Some(_), Some(size)) = (triple("origin"), triple("size")) else {
        return false;
    };
    let Some(voxels) = size
        .iter()
        .try_fold(1u64, |product, n| product.checked_mul(*n))
        .filter(|n| (1..=MAX_MASK_VOXELS).contains(n))
    else {
        return false;
    };
    let text = |key: &str| value.and_then(|v| v.get(key));
    let (Some(runs), Some(count)) = (
        text("runs").and_then(Value::as_str),
        text("count").and_then(Value::as_u64),
    ) else {
        return false;
    };
    if runs.len() > MAX_MASK_TEXT || count == 0 {
        return false;
    }
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(runs) else {
        return false;
    };
    let (mut total, mut filled, mut length, mut shift, mut something) =
        (0u64, 0u64, 0u64, 0, false);
    for byte in bytes {
        if shift > 28 {
            return false;
        }
        length |= u64::from(byte & 127) << shift;
        shift += 7;
        if byte < 128 {
            total += length;
            if something {
                filled += length;
            }
            something = !something;
            (length, shift) = (0, 0);
        }
    }
    shift == 0 && total == voxels && filled == count
}

pub fn validate_annotation_payload(annotation: &AnnotationPayloadInput) -> ValidationResult {
    let mut errors = Vec::new();

    if annotation.id.trim().is_empty() {
        errors.push("id is required".to_string());
    }
    if annotation.series_uid.trim().is_empty() {
        errors.push("series_uid is required".to_string());
    }
    if !VIEWER_TYPES.contains(&annotation.viewer_type.as_str()) {
        errors.push("viewer_type must be 2d, slice, or 3d".to_string());
    }

    let is_workspace = is_workspace_record(annotation);
    // Panoramic sections and implant planes have no scan axis; both fields are then absent.
    let is_free_plane =
        is_workspace && annotation.slice_axis.is_none() && annotation.slice_index.is_none();
    if annotation.viewer_type == "slice" && !is_free_plane {
        if !annotation
            .slice_axis
            .as_deref()
            .is_some_and(|axis| SLICE_AXES.contains(&axis))
        {
            errors.push(
                "slice_axis must be axial, coronal, or sagittal for slice annotations".to_string(),
            );
        }
        if !annotation.slice_index.is_some_and(|idx| idx >= 0) {
            errors.push(
                "slice_index must be a non-negative integer for slice annotations".to_string(),
            );
        }

        if let Some(meta) = annotation.metadata.as_object() {
            let metadata_plane = meta
                .get("anatomical_plane")
                .or_else(|| meta.get("slice_axis"))
                .and_then(Value::as_str);
            if let (Some(plane), Some(axis)) = (metadata_plane, annotation.slice_axis.as_deref()) {
                if !plane.is_empty() && plane != axis {
                    errors.push("metadata anatomical plane must match slice_axis".to_string());
                }
            }
            if let Some(meta_slice_idx) = meta.get("slice_index") {
                let parsed = json_number(meta_slice_idx);
                if parsed.map(|n| n as i64) != annotation.slice_index.map(i64::from) {
                    errors.push("metadata.slice_index must match slice_index".to_string());
                }
            }
        }
    }

    if !ANNOTATION_TYPES.contains(&annotation.annotation_type.as_str()) {
        errors.push(
            "type must be arrow, circle, text, freehand, region, brush, or measurement".to_string(),
        );
    }

    if !annotation.coordinates.is_object() {
        errors.push("coordinates must be an object".to_string());
    }

    let is_3d = annotation.viewer_type == "3d";
    match annotation.annotation_type.as_str() {
        _ if is_workspace => validate_workspace_geometry(annotation, &mut errors),
        "text" => {
            let has_norm = is_normalized_point(&annotation.coordinates);
            let has_world = is_3d && is_world_text_3d(&annotation.coordinates);
            if !has_norm && !has_world {
                errors.push(
                    "text coordinates must be normalized {x,y} or a 3d world_point".to_string(),
                );
            }
        }
        "arrow" | "circle" => {
            let has_norm = has_normalized_line(&annotation.coordinates);
            let has_world = is_3d && is_world_line_3d(&annotation.coordinates);
            if !has_norm && !has_world {
                errors.push(format!(
                    "{} coordinates must include normalized start/end points or 3d world_start/world_end points",
                    annotation.annotation_type
                ));
            }
        }
        "region" | "freehand" | "brush" => {
            let obj = annotation.coordinates.as_object();
            let has_norm_path = obj
                .and_then(|o| o.get("path"))
                .and_then(Value::as_array)
                .is_some_and(|p| p.len() >= 3 && p.iter().all(is_normalized_point));
            let has_world_path = is_3d
                && obj
                    .and_then(|o| o.get("world_path"))
                    .and_then(Value::as_array)
                    .is_some_and(|p| p.len() >= 3 && p.iter().all(is_world_point_3d));
            let has_world_brush = is_3d
                && obj
                    .and_then(|o| o.get("world_brush"))
                    .is_some_and(is_world_brush_3d);

            if !has_norm_path && !has_world_path && !has_world_brush {
                errors.push(
                    "region coordinates must include a normalized path, 3d world_path, or 3d world_brush geometry".to_string(),
                );
            }
        }
        "measurement" => {
            let has_norm = has_normalized_line(&annotation.coordinates)
                || has_normalized_point_path(&annotation.coordinates, 2);
            let has_world = is_world_line_3d(&annotation.coordinates)
                || has_world_point_path(&annotation.coordinates, 2);
            if !has_norm && !has_world {
                errors.push(
                    "measurement coordinates must include normalized start/end, normalized points, world_start/world_end, or world_points geometry".to_string(),
                );
            }
        }
        _ => {}
    }

    if let Some(meta) = annotation.metadata.as_object() {
        let is_text = annotation.annotation_type == "text";
        let is_measurement = annotation.annotation_type == "measurement";

        if !is_text && !is_measurement {
            if !meta
                .get("finding_type")
                .and_then(Value::as_str)
                .is_some_and(|ft| FINDING_TYPES.contains(&ft))
            {
                errors.push("metadata.finding_type is required".to_string());
            }
            if !meta
                .get("severity")
                .and_then(Value::as_str)
                .is_some_and(|sev| SEVERITIES.contains(&sev))
            {
                errors.push("metadata.severity is required".to_string());
            }
        }

        let review_ready =
            annotation.review_status == "submitted" || annotation.review_status == "approved";
        if review_ready {
            if !is_truthy_positive_dimension(meta.get("source_width"))
                || !is_truthy_positive_dimension(meta.get("source_height"))
            {
                errors.push(
                    "metadata.source_width and source_height are required before review"
                        .to_string(),
                );
            }
            if !is_text && !is_measurement {
                if !is_non_empty_string_or_number(meta.get("tooth_number")) {
                    errors.push("metadata.tooth_number is required before review".to_string());
                }
                if !meta
                    .get("surface")
                    .and_then(Value::as_str)
                    .is_some_and(|surface| SURFACES.contains(&surface))
                {
                    errors.push("metadata.surface is required before review".to_string());
                }
            }
            if matches!(
                annotation.annotation_type.as_str(),
                "region" | "freehand" | "brush"
            ) {
                let has_area_or_vol = is_truthy_positive_dimension(meta.get("lesion_area_px"))
                    || is_truthy_positive_dimension(meta.get("lesion_area_mm2"))
                    || is_truthy_positive_dimension(meta.get("lesion_volume_mm3"));
                if !has_area_or_vol {
                    errors.push(
                        "metadata.lesion_area_px, metadata.lesion_area_mm2, or metadata.lesion_volume_mm3 is required for region review".to_string(),
                    );
                }
            }
        }
    } else {
        errors.push("metadata must be an object".to_string());
    }

    if !REVIEW_STATUSES.contains(&annotation.review_status.as_str()) {
        errors.push("review_status must be draft, submitted, approved, or rejected".to_string());
    }

    ValidationResult {
        valid: errors.is_empty(),
        errors,
    }
}

pub fn has_required_review_metadata(annotation: &AnnotationPayloadInput) -> bool {
    let mut submitted = annotation.clone();
    submitted.review_status = "submitted".to_string();
    validate_annotation_payload(&submitted).valid
}
