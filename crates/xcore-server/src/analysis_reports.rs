use std::collections::{BTreeMap, HashSet};

use axum::extract::{Path as AxumPath, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;
use xcore_domain::analysis_case::validate_finding_annotation_links;
use xcore_domain::models::StructuredFinding;
use xcore_report::fingerprint::{
    resolve_render_freshness, sha256_hex, stable_json_string, FingerprintAnnotation,
};
use xcore_report::pdf::{
    build_analysis_report_pdf, PdfMeasurementRow, PdfReportInput, PdfReportItem,
};
use xcore_report::storage::ReportStorage;

use crate::analysis_cases::{
    check_case_access, load_case_header, load_scoped_annotations_for_fingerprint,
    require_case_report_read_access, CaseItemDbRow, ItemRenderRow, ReportSummaryRow,
};
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

#[derive(Debug, Default, Deserialize)]
pub struct GenerateReportRequest {
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Debug, FromRow)]
struct ReportFileRow {
    version: i32,
    storage_path: String,
    checksum: String,
}

fn normalize_report_status(raw: Option<&str>) -> Result<&'static str, ApiError> {
    match raw.unwrap_or("DRAFT").trim().to_ascii_uppercase().as_str() {
        "DRAFT" => Ok("DRAFT"),
        "FINAL" | "FINALIZED" => Ok("FINAL"),
        _ => Err(ApiError::bad_request(
            "invalid_report_status",
            "Report status must be DRAFT or FINAL",
        )),
    }
}

fn is_measurement_annotation(ann: &FingerprintAnnotation) -> bool {
    let lower = ann.annotation_type.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "measurement"
            | "distance"
            | "line"
            | "polyline"
            | "angle"
            | "area"
            | "calibration"
            | "ruler"
            | "length"
    ) {
        return true;
    }
    ann.metadata
        .get("clinical_record_type")
        .and_then(Value::as_str)
        .map(|s| s.eq_ignore_ascii_case("measurement"))
        .unwrap_or(false)
}

fn format_measurement_value(ann: &FingerprintAnnotation) -> String {
    if let Some(v) = ann.metadata.get("value_label").and_then(Value::as_str) {
        return v.to_string();
    }
    if let Some(v) = ann.metadata.get("label").and_then(Value::as_str) {
        return v.to_string();
    }
    if let Some(mm) = ann.metadata.get("distance_mm").and_then(Value::as_f64) {
        return format!("{mm:.2} mm");
    }
    if let Some(mm) = ann.metadata.get("length_mm").and_then(Value::as_f64) {
        return format!("{mm:.2} mm");
    }
    if let Some(mm2) = ann.metadata.get("area_mm2").and_then(Value::as_f64) {
        return format!("{mm2:.2} mm2");
    }
    if let Some(lbl) = ann.label.as_deref() {
        if lbl.chars().any(|c| c.is_ascii_digit()) {
            return lbl.to_string();
        }
    }
    ann.metadata
        .get("measurement_type")
        .and_then(Value::as_str)
        .unwrap_or("Tersimpan")
        .to_string()
}

struct HydratedCaseItem {
    row: CaseItemDbRow,
    structured_findings: Vec<StructuredFinding>,
    annotations: Vec<FingerprintAnnotation>,
    annotated_render: Option<ItemRenderRow>,
    clean_render: Option<ItemRenderRow>,
    freshness: xcore_report::fingerprint::RenderFreshness,
}

async fn load_hydrated_items(
    pool: &sqlx::PgPool,
    case_id: Uuid,
) -> Result<Vec<HydratedCaseItem>, ApiError> {
    let items = sqlx::query_as::<_, CaseItemDbRow>(
        r#"
        SELECT id, case_id, study_id, series_id, series_uid,
               sop_instance_uid, instance_number, frame_index, image_index,
               source_instance_key, source_kind, viewer_type, radiograph_type,
               tooth_numbers, display_order, title, findings, structured_findings,
               render_storage_path, render_checksum, created_at, updated_at
        FROM xcore_analysis_case_items
        WHERE case_id = $1
        ORDER BY display_order ASC
        "#,
    )
    .bind(case_id)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::with_capacity(items.len());
    for row in items {
        let annotated_render = sqlx::query_as::<_, ItemRenderRow>(
            r#"
            SELECT id, case_item_id, render_type, storage_path, checksum, width, height,
                   mime_type, render_metadata, analysis_fingerprint, validation_result,
                   created_by, created_at
            FROM xcore_analysis_case_item_renders
            WHERE case_item_id = $1 AND render_type = 'ANNOTATED'
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            "#,
        )
        .bind(row.id)
        .fetch_optional(pool)
        .await?;

        let clean_render = sqlx::query_as::<_, ItemRenderRow>(
            r#"
            SELECT id, case_item_id, render_type, storage_path, checksum, width, height,
                   mime_type, render_metadata, analysis_fingerprint, validation_result,
                   created_by, created_at
            FROM xcore_analysis_case_item_renders
            WHERE case_item_id = $1 AND render_type = 'CLEAN'
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            "#,
        )
        .bind(row.id)
        .fetch_optional(pool)
        .await?;

        let structured_findings: Vec<StructuredFinding> =
            serde_json::from_value(row.structured_findings.clone()).unwrap_or_default();
        let annotations = load_scoped_annotations_for_fingerprint(
            pool,
            row.study_id,
            &row.series_uid,
            &row.viewer_type,
            &row.source_instance_key,
        )
        .await?;
        let fp_item = row.to_fingerprint_item(structured_findings.clone());
        let freshness = resolve_render_freshness(
            &fp_item,
            &annotations,
            annotated_render
                .as_ref()
                .map(|r| r.analysis_fingerprint.as_str()),
            row.render_storage_path.as_deref(),
        );

        out.push(HydratedCaseItem {
            row,
            structured_findings,
            annotations,
            annotated_render,
            clean_render,
            freshness,
        });
    }
    Ok(out)
}

fn build_preflight_issues(items: &[HydratedCaseItem]) -> Vec<Value> {
    items
        .iter()
        .filter(|item| !item.freshness.ready)
        .map(|item| {
            let status_str = serde_json::to_value(item.freshness.status)
                .ok()
                .and_then(|v| v.as_str().map(ToString::to_string))
                .unwrap_or_else(|| "MISSING".to_string());
            json!({
                "item_id": item.row.id,
                "display_order": item.row.display_order,
                "status": status_str,
                "code": format!("render_{}", status_str.to_ascii_lowercase()),
                "message": item.freshness.message,
                "current_fingerprint": item.freshness.current_fingerprint,
                "annotated_fingerprint": item.freshness.annotated_fingerprint,
            })
        })
        .collect()
}

pub async fn preflight_report(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(case_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let header = load_case_header(pool, case_id).await?;
    check_case_access(&user, &header, false)?;

    let items = load_hydrated_items(pool, case_id).await?;
    let issues = build_preflight_issues(&items);
    let ready = !items.is_empty() && issues.is_empty();

    Ok(Json(json!({
        "preflight": {
            "ready": ready,
            "issues": issues,
        }
    })))
}

pub async fn list_reports(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(case_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let header = load_case_header(pool, case_id).await?;
    require_case_report_read_access(pool, &user, &header).await?;

    let reports = sqlx::query_as::<_, ReportSummaryRow>(
        r#"
        SELECT id, case_id, version, status, checksum, created_by, created_at
        FROM xcore_analysis_reports
        WHERE case_id = $1
        ORDER BY version DESC
        "#,
    )
    .bind(case_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "reports": reports })))
}

pub async fn generate_report(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(case_id): AxumPath<Uuid>,
    payload: Option<Json<GenerateReportRequest>>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let pool = state.require_db()?;
    let header = load_case_header(pool, case_id).await?;
    check_case_access(&user, &header, true)?;

    let normalized_status =
        normalize_report_status(payload.as_ref().and_then(|p| p.status.as_deref()))?;

    let items = load_hydrated_items(pool, case_id).await?;
    if items.is_empty() {
        return Err(ApiError::conflict(
            "report_empty_case",
            "Kasus analisis tidak memiliki citra radiografi.",
        ));
    }

    let issues = build_preflight_issues(&items);
    if !issues.is_empty() {
        return Err(ApiError {
            status: StatusCode::CONFLICT,
            code: "report_preflight_failed",
            message: "Laporan belum dapat dibuat karena ada gambar yang belum siap.".to_string(),
            details: Some(issues.into_iter().map(|v| v.to_string()).collect()),
        });
    }

    let storage = ReportStorage::from_storage_root(&state.config.storage_root);
    let report_id = Uuid::new_v4();

    struct PreparedReportItem {
        row: CaseItemDbRow,
        structured_findings: Vec<StructuredFinding>,
        annotations_json: Value,
        measurements_json: Value,
        pdf_measurements: Vec<PdfMeasurementRow>,
        annotated_storage_path: String,
        annotated_checksum: String,
        annotated_metadata: Value,
        clean_storage_path: Option<String>,
        clean_checksum: Option<String>,
        image_bytes: Vec<u8>,
        clean_image_bytes: Option<Vec<u8>>,
        finding_severities: BTreeMap<String, String>,
    }

    let mut prepared = Vec::with_capacity(items.len());
    for item in items {
        let annotated = item.annotated_render.ok_or_else(|| {
            ApiError::conflict(
                "report_render_missing",
                format!(
                    "Citra {} belum memiliki canonical render beranotasi.",
                    item.row.display_order + 1
                ),
            )
        })?;

        let available_ids: HashSet<String> =
            item.annotations.iter().map(|a| a.id.clone()).collect();
        let link_issues =
            validate_finding_annotation_links(&item.structured_findings, &available_ids);
        if !link_issues.is_empty() {
            return Err(ApiError {
                status: StatusCode::CONFLICT,
                code: "finding_marker_mismatch",
                message: "Temuan dan marker belum konsisten dengan anotasi aktif.".to_string(),
                details: Some(link_issues.into_iter().map(|i| i.message).collect()),
            });
        }

        let image_bytes = storage.read_file(&annotated.storage_path)?;
        if sha256_hex(&image_bytes) != annotated.checksum {
            return Err(ApiError::conflict(
                "report_render_corrupt",
                format!(
                    "File gambar laporan citra {} tidak lolos verifikasi checksum.",
                    item.row.display_order + 1
                ),
            ));
        }

        let annotations_json = Value::Array(
            item.annotations
                .iter()
                .map(|a| {
                    json!({
                        "id": a.id,
                        "type": a.annotation_type,
                        "coordinates": a.coordinates,
                        "label": a.label,
                        "color": a.color,
                        "metadata": a.metadata,
                        "slice_axis": a.slice_axis,
                        "slice_index": a.slice_index,
                    })
                })
                .collect(),
        );

        let measurement_list: Vec<&FingerprintAnnotation> = item
            .annotations
            .iter()
            .filter(|a| is_measurement_annotation(a))
            .collect();

        let measurements_json = Value::Array(
            measurement_list
                .iter()
                .map(|m| {
                    json!({
                        "id": m.id,
                        "type": m.annotation_type,
                        "label": m.label,
                        "value": format_measurement_value(m),
                        "metadata": m.metadata,
                    })
                })
                .collect(),
        );

        let pdf_measurements: Vec<PdfMeasurementRow> = measurement_list
            .iter()
            .map(|m| PdfMeasurementRow {
                label: m
                    .label
                    .clone()
                    .unwrap_or_else(|| format!("Measurement {}", m.id)),
                measurement_type: m.annotation_type.clone(),
                value: format_measurement_value(m),
            })
            .collect();

        let clean_image_bytes = if let Some(ref clean) = item.clean_render {
            match storage.read_file(&clean.storage_path) {
                Ok(bytes) if sha256_hex(&bytes) == clean.checksum => Some(bytes),
                _ => None,
            }
        } else {
            None
        };

        let finding_severities: BTreeMap<String, String> = item
            .annotations
            .iter()
            .filter_map(|a| {
                a.metadata
                    .get("severity")
                    .and_then(Value::as_str)
                    .map(|s| (a.id.clone(), s.trim().to_ascii_uppercase()))
            })
            .collect();

        prepared.push(PreparedReportItem {
            row: item.row,
            structured_findings: item.structured_findings,
            annotations_json,
            measurements_json,
            pdf_measurements,
            annotated_storage_path: annotated.storage_path,
            annotated_checksum: annotated.checksum,
            annotated_metadata: annotated.render_metadata,
            clean_storage_path: item.clean_render.as_ref().map(|c| c.storage_path.clone()),
            clean_checksum: item.clean_render.as_ref().map(|c| c.checksum.clone()),
            image_bytes,
            clean_image_bytes,
            finding_severities,
        });
    }

    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(case_id.to_string())
        .execute(&mut *tx)
        .await?;

    let version: i32 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(version), 0)::int + 1 FROM xcore_analysis_reports WHERE case_id = $1",
    )
    .bind(case_id)
    .fetch_one(&mut *tx)
    .await?;

    let generated_at = Utc::now().to_rfc3339();
    let facility_name: Option<String> = if let Some(cid) = header.creator_clinic_id {
        sqlx::query_scalar("SELECT name FROM xcore_clinics WHERE id = $1")
            .bind(cid)
            .fetch_optional(&mut *tx)
            .await?
    } else {
        None
    };

    let mut header_snapshot = json!({
        "id": header.id,
        "patient_id": header.patient_id,
        "created_by": header.created_by,
        "title": header.title,
        "clinical_data": header.clinical_data,
        "conclusion": header.conclusion,
        "patient": {
            "id": header.patient_id,
            "name": header.patient_name,
            "email": header.patient_email,
        },
        "creator": {
            "id": header.created_by,
            "name": header.creator_name,
            "email": header.creator_email,
        },
        "facility_name": facility_name,
        "report_id": report_id,
        "report_version": version,
        "report_status": normalized_status,
        "generated_at": generated_at,
        "snapshot_schema": "xcore-analysis-report-v2",
    });

    let snapshot_checksum = sha256_hex(stable_json_string(&header_snapshot).as_bytes());
    if let Some(obj) = header_snapshot.as_object_mut() {
        obj.insert("snapshot_checksum".to_string(), json!(snapshot_checksum));
    }

    let pdf_input = PdfReportInput {
        title: header.title.clone(),
        report_version: version,
        report_status: normalized_status.to_string(),
        generated_at: generated_at.clone(),
        snapshot_checksum: snapshot_checksum.clone(),
        patient_name: header.patient_name.clone(),
        creator_name: header.creator_name.clone(),
        facility_name,
        clinical_data: header.clinical_data.clone(),
        conclusion: header.conclusion.clone(),
        items: prepared
            .iter()
            .map(|p| PdfReportItem {
                display_order: p.row.display_order,
                radiograph_type: p.row.radiograph_type.clone(),
                tooth_numbers: p.row.tooth_numbers.clone(),
                title: p.row.title.clone(),
                findings: p.row.findings.clone(),
                structured_findings: p.structured_findings.clone(),
                measurements: p.pdf_measurements.clone(),
                annotated_image_bytes: p.image_bytes.clone(),
                clean_image_bytes: p.clean_image_bytes.clone(),
                finding_severities: p.finding_severities.clone(),
            })
            .collect(),
    };

    let pdf_bytes = build_analysis_report_pdf(&pdf_input)?;
    let (pdf_storage_path, pdf_checksum) =
        storage.write_pdf(case_id, report_id, version, &pdf_bytes)?;

    let db_result: Result<(), ApiError> = async {
        sqlx::query(
            r#"
            INSERT INTO xcore_analysis_reports (
                id, case_id, version, status, created_by, storage_path, checksum, case_snapshot
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            "#,
        )
        .bind(report_id)
        .bind(case_id)
        .bind(version)
        .bind(normalized_status)
        .bind(user.id)
        .bind(&pdf_storage_path)
        .bind(&pdf_checksum)
        .bind(&header_snapshot)
        .execute(&mut *tx)
        .await?;

        for item in &prepared {
            let structured_json =
                serde_json::to_value(&item.structured_findings).unwrap_or_else(|_| json!([]));
            sqlx::query(
                r#"
                INSERT INTO xcore_analysis_report_items (
                    id, report_id, source_case_item_id, display_order, radiograph_type,
                    tooth_numbers, title, findings, structured_findings, study_id, series_uid,
                    sop_instance_uid, instance_number, frame_index, image_index,
                    source_instance_key, viewer_type, annotation_snapshot, measurement_snapshot,
                    render_storage_path, render_checksum, render_metadata,
                    clean_render_storage_path, clean_render_checksum
                )
                VALUES (
                    $1, $2, $3, $4, $5,
                    $6, $7, $8, $9, $10, $11,
                    $12, $13, $14, $15,
                    $16, $17, $18, $19,
                    $20, $21, $22,
                    $23, $24
                )
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(report_id)
            .bind(item.row.id)
            .bind(item.row.display_order)
            .bind(&item.row.radiograph_type)
            .bind(&item.row.tooth_numbers)
            .bind(&item.row.title)
            .bind(&item.row.findings)
            .bind(&structured_json)
            .bind(item.row.study_id)
            .bind(&item.row.series_uid)
            .bind(&item.row.sop_instance_uid)
            .bind(item.row.instance_number)
            .bind(item.row.frame_index)
            .bind(item.row.image_index)
            .bind(&item.row.source_instance_key)
            .bind(&item.row.viewer_type)
            .bind(&item.annotations_json)
            .bind(&item.measurements_json)
            .bind(&item.annotated_storage_path)
            .bind(&item.annotated_checksum)
            .bind(&item.annotated_metadata)
            .bind(&item.clean_storage_path)
            .bind(&item.clean_checksum)
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;
        Ok(())
    }
    .await;

    if let Err(err) = db_result {
        let _ = storage.remove_file(&pdf_storage_path);
        return Err(err);
    }

    let external_patient_ref: Option<String> =
        sqlx::query_scalar("SELECT external_patient_ref FROM xcore_patients WHERE id = $1")
            .bind(header.patient_id)
            .fetch_optional(pool)
            .await
            .ok()
            .flatten();

    crate::webhooks::enqueue_webhook_event(
        pool,
        user.id,
        header.patient_clinic_id.or(header.creator_clinic_id),
        "report.generated",
        json!({
            "event": "report.generated",
            "external_patient_ref": external_patient_ref,
            "patient_id": header.patient_id,
            "case_id": case_id,
            "report_id": report_id,
            "report_version": version,
            "status": normalized_status,
            "download_url": format!("/api/v1/x-core/analysis-cases/{case_id}/reports/{report_id}/pdf"),
            "sha256_checksum": pdf_checksum,
            "generated_at": generated_at,
        }),
    )
    .await;

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "report": {
                "id": report_id,
                "case_id": case_id,
                "version": version,
                "status": normalized_status,
                "checksum": pdf_checksum,
                "created_at": generated_at,
            }
        })),
    ))
}

pub async fn download_report_pdf(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath((case_id, report_id)): AxumPath<(Uuid, Uuid)>,
) -> Result<Response, ApiError> {
    let pool = state.require_db()?;
    let header = load_case_header(pool, case_id).await?;
    require_case_report_read_access(pool, &user, &header).await?;

    let row = sqlx::query_as::<_, ReportFileRow>(
        r#"
        SELECT version, storage_path, checksum
        FROM xcore_analysis_reports
        WHERE id = $1 AND case_id = $2
        "#,
    )
    .bind(report_id)
    .bind(case_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("report_not_found", "Report not found"))?;

    let storage = ReportStorage::from_storage_root(&state.config.storage_root);
    let bytes = storage.read_file(&row.storage_path)?;

    let mut response = (StatusCode::OK, bytes).into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/pdf"),
    );
    if let Ok(disp) = HeaderValue::from_str(&format!(
        "inline; filename=\"xcore-analysis-v{}.pdf\"",
        row.version
    )) {
        response
            .headers_mut()
            .insert(header::CONTENT_DISPOSITION, disp);
    }
    if let Ok(etag) = HeaderValue::from_str(&format!("\"{}\"", row.checksum)) {
        response.headers_mut().insert(header::ETAG, etag);
    }
    Ok(response)
}
