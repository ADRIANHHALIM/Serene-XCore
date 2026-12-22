use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::DomainError;
use crate::fdi::{normalize_tooth_numbers, validate_tooth_numbers};
use crate::models::{RadiographType, SourceInstanceKey, SourceKind, StructuredFinding, ViewerType};

pub const MAX_CASE_ITEMS: usize = 50;
pub const MAX_STRUCTURED_FINDINGS: usize = 100;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StructuredFindingInput {
    pub id: String,
    #[serde(alias = "markerNumber")]
    pub marker_number: i32,
    #[serde(alias = "annotationId")]
    pub annotation_id: String,
    #[serde(default, alias = "measurementId")]
    pub measurement_id: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default, alias = "toothNumbers")]
    pub tooth_numbers: Vec<String>,
    #[serde(default)]
    pub title: Option<String>,
    pub description: String,
    #[serde(default, alias = "annotationType")]
    pub annotation_type: Option<String>,
    #[serde(default, alias = "displayOrder")]
    pub display_order: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaseItemInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(alias = "studyId")]
    pub study_id: i64,
    #[serde(default, alias = "seriesId")]
    pub series_id: Option<i64>,
    #[serde(alias = "seriesUid")]
    pub series_uid: String,
    #[serde(default, alias = "sopInstanceUid")]
    pub sop_instance_uid: Option<String>,
    #[serde(default, alias = "instanceNumber")]
    pub instance_number: Option<i32>,
    #[serde(default, alias = "frameIndex")]
    pub frame_index: Option<i32>,
    #[serde(default, alias = "imageIndex")]
    pub image_index: Option<i32>,
    #[serde(default, alias = "sourceKind")]
    pub source_kind: Option<SourceKind>,
    #[serde(default = "default_viewer_type", alias = "viewerType")]
    pub viewer_type: ViewerType,
    #[serde(alias = "radiographType")]
    pub radiograph_type: RadiographType,
    #[serde(default, alias = "toothNumbers")]
    pub tooth_numbers: Vec<String>,
    #[serde(default, alias = "displayOrder")]
    pub display_order: Option<i32>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub findings: Option<String>,
    #[serde(default, alias = "structuredFindings")]
    pub structured_findings: Vec<StructuredFindingInput>,
}

fn default_viewer_type() -> ViewerType {
    ViewerType::TwoD
}

#[derive(Debug, Clone)]
pub struct ValidatedCaseItem {
    pub id: Uuid,
    pub study_id: i64,
    pub series_id: Option<i64>,
    pub series_uid: String,
    pub sop_instance_uid: Option<String>,
    pub instance_number: Option<i32>,
    pub frame_index: Option<i32>,
    pub image_index: Option<i32>,
    pub source_instance_key: SourceInstanceKey,
    pub source_kind: Option<SourceKind>,
    pub viewer_type: ViewerType,
    pub radiograph_type: RadiographType,
    pub tooth_numbers: Vec<String>,
    pub display_order: i32,
    pub title: Option<String>,
    pub findings: Option<String>,
    pub structured_findings: Vec<StructuredFinding>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FindingLinkIssue {
    pub code: &'static str,
    pub marker_number: i32,
    pub annotation_id: Option<String>,
    pub measurement_id: Option<String>,
    pub message: String,
}

fn trim_truncate(raw: &str, max_chars: usize) -> String {
    raw.trim().chars().take(max_chars).collect()
}

pub fn normalize_structured_findings(
    inputs: &[StructuredFindingInput],
) -> Result<Vec<StructuredFinding>, DomainError> {
    if inputs.len() > MAX_STRUCTURED_FINDINGS {
        return Err(DomainError::bad_request(
            "too_many_structured_findings",
            "Satu radiografi tidak dapat memiliki lebih dari 100 temuan.",
        ));
    }

    let mut normalized = Vec::with_capacity(inputs.len());
    for (index, finding) in inputs.iter().enumerate() {
        let id = Uuid::parse_str(finding.id.trim()).map_err(|_| {
            DomainError::bad_request(
                "invalid_finding_id",
                format!("Temuan {} harus memiliki ID UUID yang stabil.", index + 1),
            )
        })?;

        let annotation_id = trim_truncate(&finding.annotation_id, 120);
        if annotation_id.is_empty() {
            return Err(DomainError::bad_request(
                "finding_annotation_required",
                format!("Temuan {} harus terhubung ke anotasi lokasi.", index + 1),
            ));
        }

        if !(1..=999).contains(&finding.marker_number) {
            return Err(DomainError::bad_request(
                "invalid_finding_marker",
                format!("Nomor marker temuan {} tidak valid.", index + 1),
            ));
        }

        let display_order = finding.display_order.unwrap_or(index as i32);
        if display_order < 0 {
            return Err(DomainError::bad_request(
                "invalid_finding_order",
                format!("Urutan temuan {} tidak valid.", index + 1),
            ));
        }

        let description = trim_truncate(&finding.description, 10_000);
        if description.is_empty() {
            return Err(DomainError::bad_request(
                "finding_description_required",
                format!("Uraian temuan {} wajib diisi.", finding.marker_number),
            ));
        }

        let measurement_id = finding
            .measurement_id
            .as_deref()
            .map(|v| trim_truncate(v, 120))
            .filter(|v| !v.is_empty());

        normalized.push(StructuredFinding {
            id,
            marker_number: finding.marker_number,
            annotation_id,
            measurement_id,
            region: finding
                .region
                .as_deref()
                .map(|v| trim_truncate(v, 255))
                .filter(|v| !v.is_empty()),
            tooth_numbers: normalize_tooth_numbers(&finding.tooth_numbers),
            title: finding
                .title
                .as_deref()
                .map(|v| trim_truncate(v, 255))
                .filter(|v| !v.is_empty()),
            description,
            annotation_type: finding
                .annotation_type
                .as_deref()
                .map(|v| trim_truncate(v, 32))
                .filter(|v| !v.is_empty()),
            display_order,
        });
    }

    normalized.sort_by_key(|f| (f.display_order, f.marker_number));

    let mut marker_numbers = HashSet::with_capacity(normalized.len());
    let mut ids = HashSet::with_capacity(normalized.len());
    for finding in &normalized {
        if !marker_numbers.insert(finding.marker_number) {
            return Err(DomainError::bad_request(
                "duplicate_finding_marker",
                "Nomor marker harus unik di dalam satu radiografi.",
            ));
        }
        if !ids.insert(finding.id) {
            return Err(DomainError::bad_request(
                "duplicate_finding_id",
                "ID temuan harus unik di dalam satu radiografi.",
            ));
        }
    }

    Ok(normalized)
}

pub fn validate_finding_annotation_links(
    findings: &[StructuredFinding],
    available_annotation_ids: &HashSet<String>,
) -> Vec<FindingLinkIssue> {
    let mut issues = Vec::new();
    for finding in findings {
        if !available_annotation_ids.contains(&finding.annotation_id) {
            issues.push(FindingLinkIssue {
                code: "finding_annotation_not_found",
                marker_number: finding.marker_number,
                annotation_id: Some(finding.annotation_id.clone()),
                measurement_id: None,
                message: format!(
                    "Marker {} merujuk anotasi yang tidak tersedia pada radiografi ini.",
                    finding.marker_number
                ),
            });
            continue;
        }

        if let Some(ref measurement_id) = finding.measurement_id {
            if !available_annotation_ids.contains(measurement_id) {
                issues.push(FindingLinkIssue {
                    code: "finding_measurement_not_found",
                    marker_number: finding.marker_number,
                    annotation_id: None,
                    measurement_id: Some(measurement_id.clone()),
                    message: format!(
                        "Pengukuran untuk marker {} tidak tersedia pada radiografi ini.",
                        finding.marker_number
                    ),
                });
            }
        }
    }
    issues
}

pub fn validate_case_items(items: &[CaseItemInput]) -> Result<Vec<ValidatedCaseItem>, DomainError> {
    if items.is_empty() {
        return Err(DomainError::bad_request(
            "case_items_required",
            "At least one image is required",
        ));
    }
    if items.len() > MAX_CASE_ITEMS {
        return Err(DomainError::bad_request(
            "too_many_case_items",
            "A case cannot contain more than 50 images",
        ));
    }

    let mut validated = Vec::with_capacity(items.len());
    let mut seen_orders = HashSet::with_capacity(items.len());
    let mut seen_instance_keys = HashSet::with_capacity(items.len());

    for (index, item) in items.iter().enumerate() {
        let mut errors = Vec::new();

        if item.study_id <= 0 {
            errors.push("study_id is required".to_string());
        }
        let series_uid = trim_truncate(&item.series_uid, 512);
        if series_uid.is_empty() {
            errors.push("series_uid is required".to_string());
        }

        let tooth_numbers = match validate_tooth_numbers(item.radiograph_type, &item.tooth_numbers)
        {
            Ok(teeth) => teeth,
            Err(mut tooth_errors) => {
                errors.append(&mut tooth_errors);
                Vec::new()
            }
        };

        let display_order = item.display_order.unwrap_or(index as i32);
        if display_order < 0 {
            errors.push("display_order must be a non-negative integer".to_string());
        }
        if item.instance_number.is_some_and(|n| n <= 0) {
            errors.push("instance_number must be a positive integer".to_string());
        }
        if item.frame_index.is_some_and(|n| n < 0) {
            errors.push("frame_index must be a non-negative integer".to_string());
        }
        if item.image_index.is_some_and(|n| n < 0) {
            errors.push("image_index must be a non-negative integer".to_string());
        }

        if !errors.is_empty() {
            return Err(DomainError::bad_request_with_details(
                "invalid_case_item",
                format!("Item {}: {}", index + 1, errors.join(", ")),
                errors,
            ));
        }

        let id = match item.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw_id) => Uuid::parse_str(raw_id).map_err(|_| {
                DomainError::bad_request("invalid_case_item_id", "Case item id must be a UUID")
            })?,
            None => Uuid::new_v4(),
        };

        let sop_instance_uid = item
            .sop_instance_uid
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);

        let source_instance_key = SourceInstanceKey::compute(
            &series_uid,
            sop_instance_uid.as_deref(),
            item.frame_index,
            item.image_index,
        );

        let structured_findings = normalize_structured_findings(&item.structured_findings)?;

        if !seen_orders.insert(display_order) {
            return Err(DomainError::bad_request(
                "duplicate_display_order",
                "display_order values must be unique",
            ));
        }
        if !seen_instance_keys.insert((
            item.study_id,
            series_uid.clone(),
            source_instance_key.clone(),
        )) {
            return Err(DomainError::bad_request(
                "duplicate_source_instance_key",
                "Every image instance in a case must be distinct",
            ));
        }

        validated.push(ValidatedCaseItem {
            id,
            study_id: item.study_id,
            series_id: item.series_id,
            series_uid,
            sop_instance_uid,
            instance_number: item.instance_number,
            frame_index: item.frame_index,
            image_index: item.image_index,
            source_instance_key,
            source_kind: item.source_kind,
            viewer_type: item.viewer_type,
            radiograph_type: item.radiograph_type,
            tooth_numbers,
            display_order,
            title: item
                .title
                .as_deref()
                .map(|v| trim_truncate(v, 255))
                .filter(|v| !v.is_empty()),
            findings: item
                .findings
                .as_deref()
                .map(|v| v.chars().take(20_000).collect::<String>()),
            structured_findings,
        });
    }

    validated.sort_by_key(|item| item.display_order);
    Ok(validated)
}
