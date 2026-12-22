use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use xcore_domain::analysis_case::validate_finding_annotation_links;
use xcore_domain::models::{ReportPreflightStatus, StructuredFinding};

use crate::error::ReportError;

pub const CANONICAL_REPORT_RENDER_VERSION: i64 = 2;

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Recursively normalizes JSON object keys in deterministic lexicographical order
/// so identical logical payloads always produce identical SHA-256 digests.
pub fn stable_json_value(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let sorted: BTreeMap<&String, Value> =
                map.iter().map(|(k, v)| (k, stable_json_value(v))).collect();
            let mut out = Map::with_capacity(sorted.len());
            for (k, v) in sorted {
                out.insert(k.clone(), v);
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(arr.iter().map(stable_json_value).collect()),
        other => other.clone(),
    }
}

pub fn stable_json_string(value: &Value) -> String {
    serde_json::to_string(&stable_json_value(value)).unwrap_or_else(|_| "null".to_string())
}

#[derive(Debug, Clone)]
pub struct FingerprintAnnotation {
    pub id: String,
    pub annotation_type: String,
    pub coordinates: Value,
    pub label: Option<String>,
    pub color: Option<String>,
    pub metadata: Value,
    pub slice_axis: Option<String>,
    pub slice_index: Option<i32>,
}

#[derive(Debug, Clone)]
pub struct FingerprintItem {
    pub id: Uuid,
    pub study_id: i64,
    pub series_uid: String,
    pub sop_instance_uid: Option<String>,
    pub instance_number: Option<i32>,
    pub frame_index: Option<i32>,
    pub image_index: Option<i32>,
    pub source_instance_key: String,
    pub viewer_type: String,
    pub radiograph_type: String,
    pub tooth_numbers: Vec<String>,
    pub findings: Option<String>,
    pub structured_findings: Vec<StructuredFinding>,
}

pub fn compute_analysis_fingerprint(
    item: &FingerprintItem,
    annotations: &[FingerprintAnnotation],
) -> String {
    let mut sorted_annotations: Vec<&FingerprintAnnotation> = annotations.iter().collect();
    sorted_annotations.sort_by(|a, b| a.id.cmp(&b.id));

    let normalized_annotations: Vec<Value> = sorted_annotations
        .into_iter()
        .map(|ann| {
            json!({
                "id": ann.id,
                "type": ann.annotation_type,
                "coordinates": ann.coordinates,
                "label": ann.label,
                "color": ann.color,
                "metadata": ann.metadata,
                "slice_axis": ann.slice_axis,
                "slice_index": ann.slice_index,
            })
        })
        .collect();

    let mut findings = item.structured_findings.clone();
    findings.sort_by_key(|f| f.marker_number);

    let payload = json!({
        "schema": "xcore-report-render-v2",
        "item": {
            "id": item.id.to_string(),
            "study_id": item.study_id.to_string(),
            "series_uid": item.series_uid,
            "sop_instance_uid": item.sop_instance_uid,
            "instance_number": item.instance_number,
            "frame_index": item.frame_index,
            "image_index": item.image_index,
            "source_instance_key": item.source_instance_key,
            "viewer_type": item.viewer_type,
            "radiograph_type": item.radiograph_type,
            "tooth_numbers": item.tooth_numbers,
            "findings": item.findings.as_deref().map(str::trim).unwrap_or(""),
            "structured_findings": findings,
        },
        "annotations": normalized_annotations,
    });

    sha256_hex(stable_json_string(&payload).as_bytes())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenderFreshness {
    pub status: ReportPreflightStatus,
    pub ready: bool,
    pub message: String,
    pub current_fingerprint: String,
    pub annotated_fingerprint: Option<String>,
    pub issues: Vec<String>,
}

pub fn resolve_render_freshness(
    item: &FingerprintItem,
    annotations: &[FingerprintAnnotation],
    latest_annotated_fingerprint: Option<&str>,
    legacy_render_storage_path: Option<&str>,
) -> RenderFreshness {
    let current_fingerprint = compute_analysis_fingerprint(item, annotations);
    let annotation_ids: HashSet<String> = annotations.iter().map(|a| a.id.clone()).collect();
    let link_issues = validate_finding_annotation_links(&item.structured_findings, &annotation_ids);

    if !link_issues.is_empty() {
        return RenderFreshness {
            status: ReportPreflightStatus::Invalid,
            ready: false,
            message: "Temuan dan marker belum konsisten dengan anotasi aktif.".to_string(),
            current_fingerprint,
            annotated_fingerprint: latest_annotated_fingerprint.map(ToString::to_string),
            issues: link_issues.into_iter().map(|i| i.message).collect(),
        };
    }

    let Some(annotated_fp) = latest_annotated_fingerprint else {
        if legacy_render_storage_path
            .map(|p| !p.trim().is_empty())
            .unwrap_or(false)
        {
            return RenderFreshness {
                status: ReportPreflightStatus::Legacy,
                ready: false,
                message:
                    "Citra laporan masih menggunakan format render lama dan perlu di-render ulang."
                        .to_string(),
                current_fingerprint,
                annotated_fingerprint: None,
                issues: Vec::new(),
            };
        }
        return RenderFreshness {
            status: ReportPreflightStatus::Missing,
            ready: false,
            message: "Canonical render beranotasi belum tersedia untuk citra ini.".to_string(),
            current_fingerprint,
            annotated_fingerprint: None,
            issues: Vec::new(),
        };
    };

    if annotated_fp != current_fingerprint {
        return RenderFreshness {
            status: ReportPreflightStatus::Stale,
            ready: false,
            message:
                "Anotasi atau temuan berubah setelah render terakhir. Render ulang diperlukan."
                    .to_string(),
            current_fingerprint,
            annotated_fingerprint: Some(annotated_fp.to_string()),
            issues: Vec::new(),
        };
    }

    RenderFreshness {
        status: ReportPreflightStatus::Ready,
        ready: true,
        message: "Canonical render valid dan sinkron dengan anotasi terbaru.".to_string(),
        current_fingerprint,
        annotated_fingerprint: Some(annotated_fp.to_string()),
        issues: Vec::new(),
    }
}

pub struct RenderMetadataContext<'a> {
    pub item_id: Uuid,
    pub study_id: i64,
    pub series_uid: &'a str,
    pub source_instance_key: &'a str,
    pub viewer_type: &'a str,
    pub render_type: &'a str,
    pub structured_findings_count: usize,
}

pub fn normalize_render_metadata(
    raw: &Value,
    ctx: &RenderMetadataContext<'_>,
) -> Result<Value, ReportError> {
    let obj = match raw {
        Value::Null => Map::new(),
        Value::Object(map) => map.clone(),
        _ => {
            return Err(ReportError::bad_request(
                "invalid_render_metadata",
                "render metadata must be a JSON object",
            ))
        }
    };

    let version = obj
        .get("report_render_version")
        .and_then(Value::as_i64)
        .unwrap_or(CANONICAL_REPORT_RENDER_VERSION);
    if version != CANONICAL_REPORT_RENDER_VERSION {
        return Err(ReportError::bad_request(
            "unsupported_render_version",
            format!("report_render_version must be {CANONICAL_REPORT_RENDER_VERSION}"),
        ));
    }

    if let Some(viewer) = obj.get("viewer_type").and_then(Value::as_str) {
        if !viewer.eq_ignore_ascii_case(ctx.viewer_type) {
            return Err(ReportError::bad_request(
                "render_viewer_mismatch",
                "Render metadata viewer_type does not match case item",
            ));
        }
    }

    if let Some(series) = obj.get("series_uid").and_then(Value::as_str) {
        if series.trim() != ctx.series_uid {
            return Err(ReportError::bad_request(
                "render_series_mismatch",
                "Render metadata series_uid does not match case item",
            ));
        }
    }

    if let Some(case_item_id) = obj.get("case_item_id").and_then(Value::as_str) {
        if case_item_id.trim() != ctx.item_id.to_string() {
            return Err(ReportError::bad_request(
                "render_item_mismatch",
                "Render metadata case_item_id does not match target item",
            ));
        }
    }

    if let Some(study_val) = obj.get("study_id") {
        let matches = match study_val {
            Value::Number(n) => n.as_i64() == Some(ctx.study_id),
            Value::String(s) => s.trim() == ctx.study_id.to_string(),
            _ => false,
        };
        if !matches {
            return Err(ReportError::bad_request(
                "render_study_mismatch",
                "Render metadata study_id does not match case item",
            ));
        }
    }

    if let Some(instance_key) = obj.get("source_instance_key").and_then(Value::as_str) {
        if !instance_key.trim().is_empty() && instance_key.trim() != ctx.source_instance_key {
            return Err(ReportError::bad_request(
                "render_instance_mismatch",
                "Render metadata source_instance_key does not match case item",
            ));
        }
    }

    let rotation = obj.get("rotation").and_then(Value::as_i64).unwrap_or(0);
    if rotation % 90 != 0 {
        return Err(ReportError::bad_request(
            "invalid_render_rotation",
            "Render rotation must be a multiple of 90 degrees",
        ));
    }

    if let Some(window_width) = obj.get("window_width").and_then(Value::as_f64) {
        if !window_width.is_finite() || window_width <= 0.0 {
            return Err(ReportError::bad_request(
                "invalid_render_window",
                "window_width must be a positive finite number",
            ));
        }
    }

    let marker_count = obj.get("marker_count").and_then(Value::as_i64).unwrap_or(0);
    if !(0..=100).contains(&marker_count) {
        return Err(ReportError::bad_request(
            "invalid_render_marker_count",
            "marker_count must be between 0 and 100",
        ));
    }

    if ctx.render_type == "ANNOTATED"
        && ctx.structured_findings_count > 0
        && obj.contains_key("marker_count")
        && marker_count == 0
    {
        return Err(ReportError::bad_request(
            "render_marker_count_mismatch",
            "ANNOTATED render must include markers when structured_findings are present",
        ));
    }

    let mut normalized = obj;
    normalized.insert(
        "report_render_version".to_string(),
        json!(CANONICAL_REPORT_RENDER_VERSION),
    );
    normalized.insert("render_type".to_string(), json!(ctx.render_type));
    normalized.insert("case_item_id".to_string(), json!(ctx.item_id.to_string()));
    normalized.insert("study_id".to_string(), json!(ctx.study_id));
    normalized.insert("series_uid".to_string(), json!(ctx.series_uid));
    normalized.insert(
        "source_instance_key".to_string(),
        json!(ctx.source_instance_key),
    );
    normalized.insert("viewer_type".to_string(), json!(ctx.viewer_type));
    normalized.insert("rotation".to_string(), json!(rotation));

    Ok(Value::Object(normalized))
}
