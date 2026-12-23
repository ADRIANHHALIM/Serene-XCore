use std::collections::HashSet;

use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;
use xcore_domain::access_policy::{evaluate_case_access, StudyAction};
use xcore_domain::analysis_case::{
    validate_case_items, validate_finding_annotation_links, CaseItemInput, ValidatedCaseItem,
};
use xcore_domain::models::{ClinicRole, StructuredFinding};
use xcore_report::fingerprint::{resolve_render_freshness, FingerprintAnnotation, FingerprintItem};

use crate::access_policy::{actor_from_user, require_patient_access, require_study_access};
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct CreateCaseRequest {
    pub patient_id: i64,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub clinical_data: Option<Value>,
    #[serde(default)]
    pub conclusion: Option<String>,
    pub items: Vec<CaseItemInput>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateCaseRequest {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub clinical_data: Option<Value>,
    #[serde(default)]
    pub conclusion: Option<String>,
    #[serde(default)]
    pub items: Option<Vec<CaseItemInput>>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct CaseListRow {
    pub id: Uuid,
    pub patient_id: i64,
    pub created_by: i64,
    pub title: String,
    pub status: String,
    pub clinical_data: Value,
    pub conclusion: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub patient_name: String,
    pub creator_name: String,
    pub creator_email: String,
    pub item_count: i64,
    pub report_count: i64,
    pub shared_include_implant_plan: Option<bool>,
    pub shared_include_reports: Option<bool>,
    pub shared_note: Option<String>,
}

#[derive(Debug, Clone, FromRow)]
pub struct CaseHeaderRow {
    pub id: Uuid,
    pub patient_id: i64,
    pub created_by: i64,
    pub title: String,
    pub status: String,
    pub clinical_data: Value,
    pub conclusion: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub patient_name: String,
    pub patient_email: Option<String>,
    pub patient_clinic_id: Option<i64>,
    pub creator_name: String,
    pub creator_email: String,
    pub creator_clinic_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct CaseItemDbRow {
    pub id: Uuid,
    pub case_id: Uuid,
    pub study_id: i64,
    pub series_id: Option<i64>,
    pub series_uid: String,
    pub sop_instance_uid: Option<String>,
    pub instance_number: Option<i32>,
    pub frame_index: Option<i32>,
    pub image_index: Option<i32>,
    pub source_instance_key: String,
    pub source_kind: Option<String>,
    pub viewer_type: String,
    pub radiograph_type: String,
    pub tooth_numbers: Vec<String>,
    pub display_order: i32,
    pub title: Option<String>,
    pub findings: Option<String>,
    pub structured_findings: Value,
    pub render_storage_path: Option<String>,
    pub render_checksum: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl CaseItemDbRow {
    pub fn to_fingerprint_item(
        &self,
        structured_findings: Vec<StructuredFinding>,
    ) -> FingerprintItem {
        FingerprintItem {
            id: self.id,
            study_id: self.study_id,
            series_uid: self.series_uid.clone(),
            sop_instance_uid: self.sop_instance_uid.clone(),
            instance_number: self.instance_number,
            frame_index: self.frame_index,
            image_index: self.image_index,
            source_instance_key: self.source_instance_key.clone(),
            viewer_type: self.viewer_type.clone(),
            radiograph_type: self.radiograph_type.clone(),
            tooth_numbers: self.tooth_numbers.clone(),
            findings: self.findings.clone(),
            structured_findings,
        }
    }
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct ReportSummaryRow {
    pub id: Uuid,
    pub case_id: Uuid,
    pub version: i32,
    pub status: String,
    pub checksum: String,
    pub created_by: i64,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct ItemRenderRow {
    pub id: Uuid,
    pub case_item_id: Uuid,
    pub render_type: String,
    pub storage_path: String,
    pub checksum: String,
    pub width: i32,
    pub height: i32,
    pub mime_type: String,
    pub render_metadata: Value,
    pub analysis_fingerprint: String,
    pub validation_result: Value,
    pub created_by: i64,
    pub created_at: DateTime<Utc>,
}

fn normalize_case_status(raw: Option<&str>) -> Result<String, ApiError> {
    let status = raw.unwrap_or("DRAFT").trim().to_uppercase();
    if !matches!(status.as_str(), "DRAFT" | "FINALIZED") {
        return Err(ApiError::bad_request(
            "invalid_case_status",
            "Case status must be DRAFT or FINALIZED",
        ));
    }
    Ok(status)
}

fn normalize_clinical_data(val: Option<Value>) -> Result<Value, ApiError> {
    match val {
        None => Ok(json!({})),
        Some(v) if v.is_object() => Ok(v),
        Some(_) => Err(ApiError::bad_request(
            "invalid_clinical_data",
            "clinical_data must be a JSON object",
        )),
    }
}

#[derive(Debug, Clone, FromRow)]
struct ScopedAnnotationRow {
    id: String,
    annotation_type: String,
    coordinates: Value,
    label: Option<String>,
    color: Option<String>,
    metadata: Value,
    slice_axis: Option<String>,
    slice_index: Option<i32>,
}

pub async fn load_scoped_annotations_for_fingerprint(
    pool: &PgPool,
    study_id: i64,
    series_uid: &str,
    viewer_type: &str,
    source_instance_key: &str,
) -> Result<Vec<FingerprintAnnotation>, ApiError> {
    let legacy_key = format!("series:{series_uid}:legacy");
    let rows = sqlx::query_as::<_, ScopedAnnotationRow>(
        r#"
        SELECT id, type AS annotation_type, coordinates, label, color, metadata, slice_axis, slice_index
        FROM study_annotations
        WHERE study_id = $1
          AND series_uid = $2
          AND viewer_type = $3
          AND (
              source_instance_key = $4
              OR source_instance_key IS NULL
              OR source_instance_key = $5
          )
        ORDER BY id ASC
        "#,
    )
    .bind(study_id)
    .bind(series_uid)
    .bind(viewer_type)
    .bind(source_instance_key)
    .bind(&legacy_key)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| FingerprintAnnotation {
            id: r.id,
            annotation_type: r.annotation_type,
            coordinates: r.coordinates,
            label: r.label,
            color: r.color,
            metadata: r.metadata,
            slice_axis: r.slice_axis,
            slice_index: r.slice_index,
        })
        .collect())
}

pub async fn load_scoped_annotation_ids(
    pool: &PgPool,
    study_id: i64,
    series_uid: &str,
    viewer_type: &str,
    source_instance_key: &str,
) -> Result<HashSet<String>, ApiError> {
    let legacy_key = format!("series:{series_uid}:legacy");
    let ids: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT id
        FROM study_annotations
        WHERE study_id = $1
          AND series_uid = $2
          AND viewer_type = $3
          AND (
              source_instance_key = $4
              OR source_instance_key IS NULL
              OR source_instance_key = $5
          )
        "#,
    )
    .bind(study_id)
    .bind(series_uid)
    .bind(viewer_type)
    .bind(source_instance_key)
    .bind(&legacy_key)
    .fetch_all(pool)
    .await?;

    Ok(ids.into_iter().collect())
}

async fn verify_case_items_access_and_links(
    pool: &PgPool,
    user: &AuthenticatedUser,
    patient_id: i64,
    items: &[ValidatedCaseItem],
) -> Result<(), ApiError> {
    for item in items {
        require_study_access(pool, user, item.study_id, StudyAction::Read).await?;

        let study_patient_id: Option<i64> =
            sqlx::query_scalar("SELECT patient_id FROM imaging_studies WHERE id = $1")
                .bind(item.study_id)
                .fetch_one(pool)
                .await?;

        if study_patient_id != Some(patient_id) {
            return Err(ApiError::bad_request(
                "case_patient_mismatch",
                "Every image in a case must belong to the selected patient",
            ));
        }

        if let Some(series_id) = item.series_id {
            let exists: Option<i64> =
                sqlx::query_scalar("SELECT id FROM imaging_series WHERE id = $1 AND study_id = $2")
                    .bind(series_id)
                    .bind(item.study_id)
                    .fetch_optional(pool)
                    .await?;
            if exists.is_none() {
                return Err(ApiError::bad_request(
                    "series_study_mismatch",
                    "series_id does not belong to study_id",
                ));
            }
        }

        if !item.structured_findings.is_empty() {
            let available = load_scoped_annotation_ids(
                pool,
                item.study_id,
                &item.series_uid,
                item.viewer_type.as_str(),
                item.source_instance_key.as_str(),
            )
            .await?;
            let issues = validate_finding_annotation_links(&item.structured_findings, &available);
            if !issues.is_empty() {
                return Err(ApiError {
                    status: StatusCode::CONFLICT,
                    code: "finding_marker_mismatch",
                    message: "Temuan dan marker belum lengkap atau anotasi tidak ditemukan."
                        .to_string(),
                    details: Some(issues.into_iter().map(|i| i.message).collect()),
                });
            }
        }
    }
    Ok(())
}

pub async fn load_case_header(pool: &PgPool, case_id: Uuid) -> Result<CaseHeaderRow, ApiError> {
    sqlx::query_as::<_, CaseHeaderRow>(
        r#"
        SELECT c.id, c.patient_id, c.created_by, c.title, c.status, c.clinical_data,
               c.conclusion, c.created_at, c.updated_at,
               p.full_name AS patient_name, p.email AS patient_email, p.clinic_id AS patient_clinic_id,
               u.full_name AS creator_name, u.email AS creator_email,
               (
                 SELECT m.clinic_id FROM xcore_clinic_members m
                 WHERE m.user_id = u.id AND m.is_active = TRUE
                 LIMIT 1
               ) AS creator_clinic_id
        FROM xcore_analysis_cases c
        INNER JOIN xcore_patients p ON p.id = c.patient_id
        INNER JOIN xcore_users u ON u.id = c.created_by
        WHERE c.id = $1
        "#,
    )
    .bind(case_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("case_not_found", "Analysis case not found"))
}

pub async fn has_case_report_read_access(
    pool: &PgPool,
    user: &AuthenticatedUser,
    header: &CaseHeaderRow,
) -> Result<bool, ApiError> {
    enforce_embed_case_scope(user, header, false)?;
    if check_case_access(user, header, false).is_ok() {
        return Ok(true);
    }
    let allowed: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS (
            SELECT 1
            FROM analysis_case_shares
            WHERE case_id = $1
              AND recipient_dentist_id = $2
              AND revoked_at IS NULL
              AND include_reports = TRUE
        )
        OR EXISTS (
            SELECT 1
            FROM student_supervisor_approvals ssa
            WHERE ssa.supervisor_dentist_id = $2
              AND (
                ssa.analysis_case_id = $1
                OR (
                  ssa.analysis_case_id IS NULL
                  AND ssa.study_id IS NOT NULL
                  AND ssa.student_user_id = $3
                  AND EXISTS (
                    SELECT 1
                    FROM xcore_analysis_case_items ci
                    WHERE ci.case_id = $1
                      AND ci.study_id = ssa.study_id
                  )
                )
              )
        )
        "#,
    )
    .bind(header.id)
    .bind(user.id)
    .bind(header.created_by)
    .fetch_one(pool)
    .await?;
    Ok(allowed)
}

pub async fn require_case_report_read_access(
    pool: &PgPool,
    user: &AuthenticatedUser,
    header: &CaseHeaderRow,
) -> Result<(), ApiError> {
    if has_case_report_read_access(pool, user, header).await? {
        return Ok(());
    }
    if check_case_access_with_shares(pool, user, header, false)
        .await
        .is_ok()
    {
        return Err(ApiError::forbidden(
            "report_access_denied",
            "Reports are not included in this shared case",
        ));
    }
    check_case_access(user, header, false)
}

fn enforce_embed_case_scope(
    user: &AuthenticatedUser,
    header: &CaseHeaderRow,
    write: bool,
) -> Result<(), ApiError> {
    user.enforce_embed_case(header.id, write)?;
    user.enforce_embed_patient(header.patient_id, write)
}

pub async fn check_case_access_with_shares(
    pool: &PgPool,
    user: &AuthenticatedUser,
    header: &CaseHeaderRow,
    write: bool,
) -> Result<(), ApiError> {
    // Must run before the share lookup: a share widens who may read a case, never
    // which cases an embed token was issued for.
    enforce_embed_case_scope(user, header, write)?;
    if check_case_access(user, header, write).is_ok() {
        return Ok(());
    }
    if !write {
        let has_case_share: bool = sqlx::query_scalar(
            r#"
            SELECT EXISTS (
                SELECT 1
                FROM analysis_case_shares
                WHERE case_id = $1
                  AND recipient_dentist_id = $2
                  AND revoked_at IS NULL
            )
            OR EXISTS (
                SELECT 1
                FROM student_supervisor_approvals ssa
                WHERE ssa.supervisor_dentist_id = $2
                  AND (
                    ssa.analysis_case_id = $1
                    OR (
                      ssa.analysis_case_id IS NULL
                      AND ssa.study_id IS NOT NULL
                      AND ssa.student_user_id = $3
                      AND EXISTS (
                        SELECT 1
                        FROM xcore_analysis_case_items ci
                        WHERE ci.case_id = $1
                          AND ci.study_id = ssa.study_id
                      )
                    )
                  )
            )
            "#,
        )
        .bind(header.id)
        .bind(user.id)
        .bind(header.created_by)
        .fetch_one(pool)
        .await?;

        if has_case_share {
            return Ok(());
        }
    }
    check_case_access(user, header, write)
}

pub fn check_case_access(
    user: &AuthenticatedUser,
    header: &CaseHeaderRow,
    write: bool,
) -> Result<(), ApiError> {
    enforce_embed_case_scope(user, header, write)?;
    let mut clinic_ids = Vec::new();
    if let Some(cid) = header.patient_clinic_id {
        clinic_ids.push(cid);
    }
    if let Some(cid) = header.creator_clinic_id {
        if !clinic_ids.contains(&cid) {
            clinic_ids.push(cid);
        }
    }
    evaluate_case_access(
        &actor_from_user(user),
        header.created_by,
        &clinic_ids,
        write,
    )?;
    Ok(())
}

pub async fn load_case_detail_json(pool: &PgPool, case_id: Uuid) -> Result<Value, ApiError> {
    let header = load_case_header(pool, case_id).await?;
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

    let mut hydrated_items = Vec::with_capacity(items.len());
    for item in items {
        let annotated = sqlx::query_as::<_, ItemRenderRow>(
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
        .bind(item.id)
        .fetch_optional(pool)
        .await?;

        let clean = sqlx::query_as::<_, ItemRenderRow>(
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
        .bind(item.id)
        .fetch_optional(pool)
        .await?;

        let structured_findings: Vec<StructuredFinding> =
            serde_json::from_value(item.structured_findings.clone()).unwrap_or_default();
        let scoped_annotations = load_scoped_annotations_for_fingerprint(
            pool,
            item.study_id,
            &item.series_uid,
            &item.viewer_type,
            &item.source_instance_key,
        )
        .await?;
        let fp_item = item.to_fingerprint_item(structured_findings);
        let freshness = resolve_render_freshness(
            &fp_item,
            &scoped_annotations,
            annotated.as_ref().map(|r| r.analysis_fingerprint.as_str()),
            item.render_storage_path.as_deref(),
        );

        let mut item_val = serde_json::to_value(&item).unwrap_or_else(|_| json!({}));
        if let Some(obj) = item_val.as_object_mut() {
            obj.insert(
                "report_renders".to_string(),
                json!({ "annotated": annotated, "clean": clean }),
            );
            obj.insert(
                "render_status".to_string(),
                serde_json::to_value(&freshness).unwrap_or_else(|_| json!({})),
            );
            obj.insert(
                "analysis_fingerprint".to_string(),
                json!(freshness.current_fingerprint),
            );
        }
        hydrated_items.push(item_val);
    }

    Ok(json!({
        "id": header.id,
        "patient_id": header.patient_id,
        "created_by": header.created_by,
        "title": header.title,
        "status": header.status,
        "clinical_data": header.clinical_data,
        "conclusion": header.conclusion,
        "created_at": header.created_at,
        "updated_at": header.updated_at,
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
        "items": hydrated_items,
        "reports": reports,
    }))
}

async fn upsert_case_item(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    case_id: Uuid,
    item: &ValidatedCaseItem,
) -> Result<(), ApiError> {
    let source_kind = item.source_kind.map(|sk| {
        serde_json::to_value(sk)
            .ok()
            .and_then(|v| v.as_str().map(ToString::to_string))
            .unwrap_or_default()
    });
    let radiograph_type = serde_json::to_value(item.radiograph_type)
        .ok()
        .and_then(|v| v.as_str().map(ToString::to_string))
        .unwrap_or_else(|| "OTHER".to_string());
    let structured_json =
        serde_json::to_value(&item.structured_findings).unwrap_or_else(|_| json!([]));

    let res = sqlx::query(
        r#"
        INSERT INTO xcore_analysis_case_items (
            id, case_id, study_id, series_id, series_uid,
            sop_instance_uid, instance_number, frame_index, image_index,
            source_instance_key, source_kind, viewer_type, radiograph_type,
            tooth_numbers, display_order, title, findings, structured_findings
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
        ON CONFLICT (id) DO UPDATE SET
            study_id = EXCLUDED.study_id,
            series_id = EXCLUDED.series_id,
            series_uid = EXCLUDED.series_uid,
            sop_instance_uid = EXCLUDED.sop_instance_uid,
            instance_number = EXCLUDED.instance_number,
            frame_index = EXCLUDED.frame_index,
            image_index = EXCLUDED.image_index,
            source_instance_key = EXCLUDED.source_instance_key,
            source_kind = EXCLUDED.source_kind,
            viewer_type = EXCLUDED.viewer_type,
            radiograph_type = EXCLUDED.radiograph_type,
            tooth_numbers = EXCLUDED.tooth_numbers,
            display_order = EXCLUDED.display_order,
            title = EXCLUDED.title,
            findings = EXCLUDED.findings,
            structured_findings = EXCLUDED.structured_findings
        WHERE xcore_analysis_case_items.case_id = EXCLUDED.case_id
        "#,
    )
    .bind(item.id)
    .bind(case_id)
    .bind(item.study_id)
    .bind(item.series_id)
    .bind(&item.series_uid)
    .bind(&item.sop_instance_uid)
    .bind(item.instance_number)
    .bind(item.frame_index)
    .bind(item.image_index)
    .bind(item.source_instance_key.as_str())
    .bind(&source_kind)
    .bind(item.viewer_type.as_str())
    .bind(&radiograph_type)
    .bind(&item.tooth_numbers)
    .bind(item.display_order)
    .bind(&item.title)
    .bind(&item.findings)
    .bind(&structured_json)
    .execute(&mut **tx)
    .await?;

    if res.rows_affected() != 1 {
        return Err(ApiError::conflict(
            "case_item_id_conflict",
            "Case item id is already used by another case",
        ));
    }
    Ok(())
}

pub async fn list_cases(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let clinic_read_only_cid = user
        .active_membership
        .as_ref()
        .filter(|m| ClinicRole::is_clinic_portal_authorized(m.role))
        .map(|m| m.clinic_id);

    let rows = sqlx::query_as::<_, CaseListRow>(
        r#"
        SELECT c.id, c.patient_id, c.created_by, c.title, c.status, c.clinical_data,
               c.conclusion, c.created_at, c.updated_at,
               p.full_name AS patient_name,
               u.full_name AS creator_name,
               u.email AS creator_email,
               (SELECT COUNT(*) FROM xcore_analysis_case_items i WHERE i.case_id = c.id) AS item_count,
               CASE
                 WHEN c.created_by = $1
                   OR ($2::BIGINT IS NOT NULL AND p.clinic_id = $2)
                   OR EXISTS (
                     SELECT 1
                     FROM student_supervisor_approvals ssa
                     WHERE ssa.supervisor_dentist_id = $1
                       AND (
                         ssa.analysis_case_id = c.id
                         OR (
                           ssa.analysis_case_id IS NULL
                           AND ssa.study_id IS NOT NULL
                           AND ssa.student_user_id = c.created_by
                           AND EXISTS (
                             SELECT 1
                             FROM xcore_analysis_case_items ci
                             WHERE ci.case_id = c.id
                               AND ci.study_id = ssa.study_id
                           )
                         )
                       )
                   )
                   OR EXISTS (
                     SELECT 1
                     FROM analysis_case_shares acs_r
                     WHERE acs_r.case_id = c.id
                       AND acs_r.recipient_dentist_id = $1
                       AND acs_r.revoked_at IS NULL
                       AND acs_r.include_reports = TRUE
                   )
                 THEN (SELECT COUNT(*) FROM xcore_analysis_reports r WHERE r.case_id = c.id)
                 ELSE 0
               END AS report_count,
               my_share.include_implant_plan AS shared_include_implant_plan,
               my_share.include_reports AS shared_include_reports,
               my_share.note AS shared_note
        FROM xcore_analysis_cases c
        INNER JOIN xcore_patients p ON p.id = c.patient_id
        INNER JOIN xcore_users u ON u.id = c.created_by
        LEFT JOIN LATERAL (
          SELECT acs_m.include_implant_plan, acs_m.include_reports, acs_m.note
          FROM analysis_case_shares acs_m
          WHERE acs_m.case_id = c.id
            AND acs_m.recipient_dentist_id = $1
            AND acs_m.revoked_at IS NULL
          LIMIT 1
        ) my_share ON TRUE
        WHERE ($3::UUID IS NULL OR c.id = $3)
          AND ($4::BIGINT IS NULL OR c.patient_id = $4)
          AND (c.created_by = $1
           OR ($2::BIGINT IS NOT NULL AND p.clinic_id = $2)
           OR EXISTS (
             SELECT 1
             FROM analysis_case_shares acs
             WHERE acs.case_id = c.id
               AND acs.recipient_dentist_id = $1
               AND acs.revoked_at IS NULL
           )
           OR EXISTS (
             SELECT 1
             FROM student_supervisor_approvals ssa
             WHERE ssa.supervisor_dentist_id = $1
               AND (
                 ssa.analysis_case_id = c.id
                 OR (
                   ssa.analysis_case_id IS NULL
                   AND ssa.study_id IS NOT NULL
                   AND ssa.student_user_id = c.created_by
                   AND EXISTS (
                     SELECT 1
                     FROM xcore_analysis_case_items ci
                     WHERE ci.case_id = c.id
                       AND ci.study_id = ssa.study_id
                   )
                 )
               )
           ))
        ORDER BY c.updated_at DESC
        "#,
    )
    .bind(user.id)
    .bind(clinic_read_only_cid)
    .bind(user.embed_scope.as_ref().and_then(|s| s.case_id))
    .bind(user.embed_scope.as_ref().and_then(|s| s.patient_id))
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "cases": rows })))
}

pub async fn get_case(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(case_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let header = load_case_header(pool, case_id).await?;
    check_case_access_with_shares(pool, &user, &header, false).await?;
    let mut detail = load_case_detail_json(pool, case_id).await?;
    if !has_case_report_read_access(pool, &user, &header).await? {
        if let Some(obj) = detail.as_object_mut() {
            obj.insert("reports".to_string(), json!([]));
        }
    }
    Ok(Json(json!({ "case": detail })))
}

pub async fn create_case(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Json(payload): Json<CreateCaseRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let pool = state.require_db()?;

    require_patient_access(pool, &user, payload.patient_id, true).await?;

    let title = payload
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Analisis X-Core")
        .chars()
        .take(255)
        .collect::<String>();
    let status = normalize_case_status(payload.status.as_deref())?;
    let clinical_data = normalize_clinical_data(payload.clinical_data)?;
    let conclusion = payload
        .conclusion
        .as_deref()
        .map(|s| s.chars().take(20_000).collect::<String>());

    let items = validate_case_items(&payload.items)?;
    verify_case_items_access_and_links(pool, &user, payload.patient_id, &items).await?;

    let case_id = Uuid::new_v4();
    let mut tx = pool.begin().await?;
    sqlx::query(
        r#"
        INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status, clinical_data, conclusion)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(case_id)
    .bind(payload.patient_id)
    .bind(user.id)
    .bind(&title)
    .bind(&status)
    .bind(&clinical_data)
    .bind(&conclusion)
    .execute(&mut *tx)
    .await?;

    for item in &items {
        upsert_case_item(&mut tx, case_id, item).await?;
    }
    tx.commit().await?;

    crate::webhooks::enqueue_webhook_event(
        pool,
        user.id,
        user.active_clinic_id(),
        "case.updated",
        json!({
            "event": "case.updated",
            "action": "created",
            "case_id": case_id,
            "patient_id": payload.patient_id,
            "title": title,
            "status": status,
        }),
    )
    .await;

    let detail = load_case_detail_json(pool, case_id).await?;
    Ok((StatusCode::CREATED, Json(json!({ "case": detail }))))
}

pub async fn update_case(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(case_id): AxumPath<Uuid>,
    Json(payload): Json<UpdateCaseRequest>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let header = load_case_header(pool, case_id).await?;
    check_case_access(&user, &header, true)?;

    if header.status == "FINALIZED" && payload.items.is_some() {
        return Err(ApiError::conflict(
            "case_finalized",
            "Finalized case images cannot be changed",
        ));
    }

    let title = payload
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(255).collect::<String>())
        .unwrap_or_else(|| header.title.clone());
    let status = match payload.status.as_deref() {
        Some(s) => normalize_case_status(Some(s))?,
        None => header.status.clone(),
    };
    let clinical_data = match payload.clinical_data {
        Some(v) => normalize_clinical_data(Some(v))?,
        None => header.clinical_data.clone(),
    };
    let conclusion = match payload.conclusion {
        Some(s) => Some(s.chars().take(20_000).collect::<String>()),
        None => header.conclusion.clone(),
    };

    let validated_items = if let Some(ref raw_items) = payload.items {
        let items = validate_case_items(raw_items)?;
        verify_case_items_access_and_links(pool, &user, header.patient_id, &items).await?;
        Some(items)
    } else {
        None
    };

    let mut tx = pool.begin().await?;
    sqlx::query(
        r#"
        UPDATE xcore_analysis_cases
        SET title = $2, status = $3, clinical_data = $4, conclusion = $5
        WHERE id = $1
        "#,
    )
    .bind(case_id)
    .bind(&title)
    .bind(&status)
    .bind(&clinical_data)
    .bind(&conclusion)
    .execute(&mut *tx)
    .await?;

    if let Some(items) = validated_items {
        // Shift display_order before re-assigning to avoid transient UNIQUE(case_id, display_order) collisions
        sqlx::query(
            "UPDATE xcore_analysis_case_items SET display_order = display_order + 10000 WHERE case_id = $1",
        )
        .bind(case_id)
        .execute(&mut *tx)
        .await?;

        for item in &items {
            upsert_case_item(&mut tx, case_id, item).await?;
        }

        let keep_ids: Vec<Uuid> = items.iter().map(|i| i.id).collect();
        sqlx::query(
            "DELETE FROM xcore_analysis_case_items WHERE case_id = $1 AND NOT (id = ANY($2))",
        )
        .bind(case_id)
        .bind(&keep_ids)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;

    crate::webhooks::enqueue_webhook_event(
        pool,
        user.id,
        header.patient_clinic_id.or(header.creator_clinic_id),
        "case.updated",
        json!({
            "event": "case.updated",
            "action": "updated",
            "case_id": case_id,
            "patient_id": header.patient_id,
            "title": title,
            "status": status,
        }),
    )
    .await;

    let detail = load_case_detail_json(pool, case_id).await?;
    Ok(Json(json!({ "case": detail })))
}

pub async fn delete_case(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(case_id): AxumPath<Uuid>,
) -> Result<StatusCode, ApiError> {
    let pool = state.require_db()?;
    let header = load_case_header(pool, case_id).await?;
    check_case_access(&user, &header, true)?;

    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM xcore_analysis_reports WHERE case_id = $1")
        .bind(case_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM xcore_analysis_cases WHERE id = $1")
        .bind(case_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}

pub fn parse_structured_findings_json(value: &Value) -> Vec<StructuredFinding> {
    serde_json::from_value(value.clone()).unwrap_or_default()
}
