use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::access_policy::require_case_studies_owned;
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

#[derive(Debug, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SupervisorDentistOption {
    pub id: i64,
    pub full_name: String,
    pub email: String,
    pub title: Option<String>,
    pub specialization: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateStudentSupervisorRequest {
    #[serde(alias = "supervisor_dentist_id")]
    pub supervisor_dentist_id: i64,
    #[serde(alias = "patient_id")]
    pub patient_id: Option<i64>,
    #[serde(alias = "study_id")]
    pub study_id: Option<i64>,
    #[serde(alias = "analysis_case_id")]
    pub analysis_case_id: Option<Uuid>,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListApprovalsQuery {
    pub status: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalDecisionRequest {
    pub decision: String,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResubmitApprovalRequest {
    pub note: Option<String>,
    #[serde(alias = "analysis_case_id")]
    pub analysis_case_id: Option<Uuid>,
}

#[derive(Debug, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct StudentApprovalRow {
    pub id: i64,
    pub student_user_id: i64,
    pub student_name: String,
    pub student_email: String,
    pub supervisor_dentist_id: i64,
    pub supervisor_name: String,
    pub supervisor_email: String,
    pub patient_id: Option<i64>,
    pub patient_name: Option<String>,
    pub study_id: Option<i64>,
    pub study_uid: Option<String>,
    pub study_description: Option<String>,
    pub analysis_case_id: Option<Uuid>,
    pub analysis_case_title: Option<String>,
    pub status: String,
    pub note: Option<String>,
    pub submission_version: i32,
    pub decision_history: Value,
    pub reviewed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ReadOnlySeriesItem {
    pub id: i64,
    pub study_id: i64,
    pub study_folder: String,
    pub series_uid: String,
    pub modality: Option<String>,
    pub series_description: Option<String>,
    pub instance_count: i32,
    pub metadata: Option<Value>,
}

#[derive(Debug, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ReadOnlyStudyItem {
    pub id: i64,
    pub study_uid: String,
    pub study_description: Option<String>,
    pub modality: Option<String>,
    pub study_date: Option<String>,
    pub metadata: Option<Value>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ReadOnlyAnalysisCaseItem {
    pub id: Uuid,
    pub title: String,
    pub status: String,
    pub clinical_data: Value,
    pub conclusion: Option<String>,
    pub clinical_notes: Option<String>,
    pub diagnosis_summary: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ReadOnlyImplantPlanSummary {
    pub study_id: i64,
    pub series_uid: String,
    pub implants: Value,
    pub nerve_canals: Value,
    pub version: i32,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ReadOnlyAnnotationItem {
    pub id: String,
    pub study_id: i64,
    pub series_uid: String,
    pub viewer_type: String,
    pub annotation_type: String,
    pub coordinates: Value,
    pub label: Option<String>,
    pub color: Option<String>,
    pub metadata: Value,
    pub slice_axis: Option<String>,
    pub slice_index: Option<i32>,
    pub review_status: Option<String>,
    pub created_at: DateTime<Utc>,
}

fn require_student_role(user: &AuthenticatedUser) -> Result<(), ApiError> {
    if !user.has_role("student") {
        return Err(ApiError::forbidden(
            "student_role_required",
            "Only student accounts can assign a DPJP supervisor",
        ));
    }
    Ok(())
}

fn require_dentist_role(user: &AuthenticatedUser) -> Result<(), ApiError> {
    if !user.has_role("dentist") {
        return Err(ApiError::forbidden(
            "dentist_role_required",
            "Only dentist (DPJP) accounts can review student approvals",
        ));
    }
    Ok(())
}

async fn capture_resource_snapshot(pool: &PgPool, study_id: Option<i64>) -> Value {
    let Some(sid) = study_id else {
        return Value::Null;
    };
    let implant_version: Option<i32> =
        sqlx::query_scalar("SELECT MAX(version) FROM study_implant_plans WHERE study_id = $1")
            .bind(sid)
            .fetch_optional(pool)
            .await
            .ok()
            .flatten()
            .flatten();
    let ann_stats: Option<(i64, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT COUNT(*)::BIGINT, MAX(updated_at) FROM study_annotations WHERE study_id = $1",
    )
    .bind(sid)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();
    let (annotation_count, annotations_updated_at) = ann_stats.unwrap_or((0, None));
    json!({
        "studyId": sid,
        "implantPlanVersion": implant_version.unwrap_or(0),
        "annotationCount": annotation_count,
        "annotationsUpdatedAt": annotations_updated_at.map(|ts| ts.to_rfc3339()),
    })
}

pub async fn list_supervisor_dentists(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    user.forbid_embed()?;
    let include_test_accounts = user
        .email
        .trim()
        .to_ascii_lowercase()
        .ends_with("@xcore.test");
    let dentists = sqlx::query_as::<_, SupervisorDentistOption>(
        r#"
        SELECT id, full_name, email, title, specialization
        FROM xcore_users
        WHERE is_active = TRUE
          AND 'dentist' = ANY(roles)
          AND id <> $1
          AND ($2::BOOLEAN OR LOWER(email) NOT LIKE '%@xcore.test')
        ORDER BY full_name ASC
        "#,
    )
    .bind(user.id)
    .bind(include_test_accounts)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "dentists": dentists })))
}

pub async fn list_student_supervisors(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    user.forbid_embed()?;
    require_student_role(&user)?;

    let items =
        fetch_approval_rows(pool, "WHERE ssa.student_user_id = $1", Some(user.id), None).await?;
    Ok(Json(json!({ "assignments": items })))
}

pub async fn create_student_supervisor(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Json(payload): Json<CreateStudentSupervisorRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let pool = state.require_db()?;
    user.forbid_embed()?;
    require_student_role(&user)?;

    if payload.supervisor_dentist_id == user.id {
        return Err(ApiError::bad_request(
            "invalid_supervisor",
            "You cannot assign yourself as DPJP supervisor",
        ));
    }

    if payload.patient_id.is_none()
        && payload.study_id.is_none()
        && payload.analysis_case_id.is_none()
    {
        return Err(ApiError::bad_request(
            "submission_target_required",
            "At least one of studyId, patientId, or analysisCaseId is required",
        ));
    }

    let supervisor_exists: Option<(i64,)> = sqlx::query_as(
        r#"
        SELECT id
        FROM xcore_users
        WHERE id = $1
          AND is_active = TRUE
          AND 'dentist' = ANY(roles)
        "#,
    )
    .bind(payload.supervisor_dentist_id)
    .fetch_optional(pool)
    .await?;

    if supervisor_exists.is_none() {
        return Err(ApiError::bad_request(
            "supervisor_not_found",
            "Selected DPJP supervisor must be an active dentist",
        ));
    }

    let mut resolved_patient_id = payload.patient_id;
    let mut study_patient_id_resolved: Option<i64> = None;

    // Verify ownership and patient consistency of study if provided
    if let Some(study_id) = payload.study_id {
        let study_row: Option<(Option<i64>, Option<i64>)> =
            sqlx::query_as("SELECT dentist_id, patient_id FROM imaging_studies WHERE id = $1")
                .bind(study_id)
                .fetch_optional(pool)
                .await?;

        let Some((owner_id, study_patient_id)) = study_row else {
            return Err(ApiError::not_found("study_not_found", "Study not found"));
        };
        if owner_id != Some(user.id) {
            return Err(ApiError::forbidden(
                "study_ownership_required",
                "Students can only submit studies they own",
            ));
        }
        if let (Some(req_pid), Some(st_pid)) = (payload.patient_id, study_patient_id) {
            if req_pid != st_pid {
                return Err(ApiError::bad_request(
                    "patient_study_mismatch",
                    "Selected patient does not match the patient linked to this study",
                ));
            }
        }
        study_patient_id_resolved = study_patient_id;
        if resolved_patient_id.is_none() {
            resolved_patient_id = study_patient_id;
        }
    }

    // Verify ownership and patient/study consistency of analysis case if provided
    if let Some(case_id) = payload.analysis_case_id {
        let case_row: Option<(i64, i64)> =
            sqlx::query_as("SELECT created_by, patient_id FROM xcore_analysis_cases WHERE id = $1")
                .bind(case_id)
                .fetch_optional(pool)
                .await?;

        let Some((created_by, case_patient_id)) = case_row else {
            return Err(ApiError::not_found(
                "case_not_found",
                "Analysis case not found",
            ));
        };
        if created_by != user.id {
            return Err(ApiError::forbidden(
                "case_ownership_required",
                "Students can only submit analysis cases they created",
            ));
        }
        if let Some(req_pid) = payload.patient_id {
            if req_pid != case_patient_id {
                return Err(ApiError::bad_request(
                    "patient_case_mismatch",
                    "Selected patient does not match the patient linked to this analysis case",
                ));
            }
        }
        if let Some(st_pid) = study_patient_id_resolved {
            if st_pid != case_patient_id {
                return Err(ApiError::bad_request(
                    "patient_case_mismatch",
                    "Analysis case patient does not match the selected study's patient",
                ));
            }
        }
        require_case_studies_owned(pool, case_id, user.id).await?;
        if let Some(sid) = payload.study_id {
            let (item_count, has_study): (i64, bool) = sqlx::query_as(
                r#"
                SELECT COUNT(*)::BIGINT,
                       COALESCE(BOOL_OR(study_id = $2), FALSE)
                FROM xcore_analysis_case_items
                WHERE case_id = $1
                "#,
            )
            .bind(case_id)
            .bind(sid)
            .fetch_one(pool)
            .await?;
            if item_count > 0 && !has_study {
                return Err(ApiError::bad_request(
                    "study_case_mismatch",
                    "Selected analysis case does not reference the submitted study",
                ));
            }
        }
        if resolved_patient_id.is_none() {
            resolved_patient_id = Some(case_patient_id);
        }
    }

    // Verify ownership of patient if provided
    if let Some(patient_id) = resolved_patient_id {
        let patient_owner: Option<(i64,)> =
            sqlx::query_as("SELECT owner_user_id FROM xcore_patients WHERE id = $1")
                .bind(patient_id)
                .fetch_optional(pool)
                .await?;

        let Some((owner_user_id,)) = patient_owner else {
            return Err(ApiError::not_found(
                "patient_not_found",
                "Patient not found",
            ));
        };
        if owner_user_id != user.id {
            return Err(ApiError::forbidden(
                "patient_ownership_required",
                "Students can only submit patients they own",
            ));
        }
    }

    let note = payload
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let snapshot = capture_resource_snapshot(pool, payload.study_id).await;
    let initial_history = json!([{
        "action": "submitted",
        "status": "pending",
        "version": 1,
        "actorUserId": user.id,
        "note": note,
        "resourceSnapshot": snapshot,
        "at": Utc::now().to_rfc3339(),
    }]);

    let lock_key = format!(
        "student_approval:{}:{}:{}:{}",
        user.id,
        payload.study_id.map(|v| v.to_string()).unwrap_or_default(),
        payload
            .analysis_case_id
            .map(|v| v.to_string())
            .unwrap_or_default(),
        resolved_patient_id
            .map(|v| v.to_string())
            .unwrap_or_default(),
    );

    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 902))")
        .bind(&lock_key)
        .execute(&mut *tx)
        .await?;

    let duplicate_active: Option<(i64, String)> = sqlx::query_as(
        r#"
        SELECT id, status
        FROM student_supervisor_approvals
        WHERE student_user_id = $1
          AND status IN ('pending', 'revision_requested')
          AND (
            ($2::BIGINT IS NOT NULL AND study_id = $2)
            OR ($2::BIGINT IS NULL AND $3::UUID IS NOT NULL AND study_id IS NULL AND analysis_case_id = $3)
            OR ($2::BIGINT IS NULL AND $3::UUID IS NULL AND $4::BIGINT IS NOT NULL AND study_id IS NULL AND analysis_case_id IS NULL AND patient_id = $4)
          )
        LIMIT 1
        "#,
    )
    .bind(user.id)
    .bind(payload.study_id)
    .bind(payload.analysis_case_id)
    .bind(resolved_patient_id)
    .fetch_optional(&mut *tx)
    .await?;

    if let Some((existing_id, existing_status)) = duplicate_active {
        return Err(ApiError::conflict(
            "duplicate_active_submission",
            format!(
                "An active submission (#{existing_id}, status: {existing_status}) already exists for this target"
            ),
        ));
    }

    let inserted_id: (i64,) = sqlx::query_as(
        r#"
        INSERT INTO student_supervisor_approvals (
          student_user_id,
          supervisor_dentist_id,
          patient_id,
          study_id,
          analysis_case_id,
          status,
          note,
          submission_version,
          decision_history
        )
        VALUES ($1, $2, $3, $4, $5, 'pending', $6, 1, $7)
        RETURNING id
        "#,
    )
    .bind(user.id)
    .bind(payload.supervisor_dentist_id)
    .bind(resolved_patient_id)
    .bind(payload.study_id)
    .bind(payload.analysis_case_id)
    .bind(&note)
    .bind(&initial_history)
    .fetch_one(&mut *tx)
    .await?;

    if let Some(case_id) = payload.analysis_case_id {
        let _ = sqlx::query(
            r#"
            UPDATE xcore_analysis_cases
            SET supervisor_dentist_id = $2
            WHERE id = $1 AND created_by = $3
            "#,
        )
        .bind(case_id)
        .bind(payload.supervisor_dentist_id)
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;

    let mut rows =
        fetch_approval_rows(pool, "WHERE ssa.id = $1", Some(inserted_id.0), None).await?;
    let assignment = rows.pop().ok_or_else(|| {
        ApiError::not_found(
            "approval_not_found",
            "Created supervisor assignment not found",
        )
    })?;

    Ok((
        StatusCode::CREATED,
        Json(json!({ "assignment": assignment })),
    ))
}

pub async fn list_dpjp_approvals(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Query(query): Query<ListApprovalsQuery>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    user.forbid_embed()?;
    require_dentist_role(&user)?;

    let status_filter = query
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
        .map(|s| match s {
            "pending" | "approved" | "rejected" | "revision_requested" => Ok(s.to_string()),
            _ => Err(ApiError::bad_request(
                "invalid_status",
                "status must be pending, approved, rejected, or revision_requested",
            )),
        })
        .transpose()?;

    let items = fetch_approval_rows(
        pool,
        "WHERE ssa.supervisor_dentist_id = $1",
        Some(user.id),
        status_filter.as_deref(),
    )
    .await?;

    let pending_count: (i64,) = sqlx::query_as(
        r#"
        SELECT COUNT(*)
        FROM student_supervisor_approvals
        WHERE supervisor_dentist_id = $1 AND status = 'pending'
        "#,
    )
    .bind(user.id)
    .fetch_one(pool)
    .await?;

    Ok(Json(json!({
        "approvals": items,
        "pendingCount": pending_count.0
    })))
}

pub async fn decide_student_approval(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(approval_id): Path<i64>,
    Json(payload): Json<ApprovalDecisionRequest>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    user.forbid_embed()?;
    require_dentist_role(&user)?;

    let next_status = match payload.decision.trim().to_ascii_lowercase().as_str() {
        "approve" | "approved" => "approved",
        "reject" | "rejected" => "rejected",
        "request_revision" | "revision_requested" | "revision" => "revision_requested",
        _ => {
            return Err(ApiError::bad_request(
                "invalid_decision",
                "decision must be approve, reject, or request_revision",
            ))
        }
    };

    let existing: Option<(i64, String, i32, Option<i64>)> = sqlx::query_as(
        r#"
        SELECT supervisor_dentist_id, status, submission_version, study_id
        FROM student_supervisor_approvals
        WHERE id = $1
        "#,
    )
    .bind(approval_id)
    .fetch_optional(pool)
    .await?;

    let Some((supervisor_id, current_status, submission_version, study_id)) = existing else {
        return Err(ApiError::not_found(
            "approval_not_found",
            "Student approval request not found",
        ));
    };

    if supervisor_id != user.id {
        return Err(ApiError::forbidden(
            "dpjp_forbidden",
            "Only the assigned DPJP supervisor can decide this approval",
        ));
    }

    if current_status != "pending" {
        return Err(ApiError::conflict(
            "approval_already_finalized",
            format!(
                "Cannot change decision for approval in '{}' status; only pending submissions can be decided",
                current_status
            ),
        ));
    }

    let note = payload
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if next_status == "revision_requested" && note.is_none() {
        return Err(ApiError::bad_request(
            "revision_note_required",
            "A revision note is required when requesting revision",
        ));
    }

    let snapshot = capture_resource_snapshot(pool, study_id).await;
    let history_entry = json!([{
        "action": "decided",
        "status": next_status,
        "version": submission_version,
        "actorUserId": user.id,
        "note": note,
        "resourceSnapshot": snapshot,
        "at": Utc::now().to_rfc3339(),
    }]);

    let updated = sqlx::query(
        r#"
        UPDATE student_supervisor_approvals
        SET status = $2,
            note = COALESCE($3, note),
            reviewed_at = NOW(),
            decision_history = decision_history || $4::jsonb
        WHERE id = $1 AND status = 'pending' AND submission_version = $5 AND supervisor_dentist_id = $6
        "#,
    )
    .bind(approval_id)
    .bind(next_status)
    .bind(&note)
    .bind(&history_entry)
    .bind(submission_version)
    .bind(user.id)
    .execute(pool)
    .await?;

    if updated.rows_affected() != 1 {
        return Err(ApiError::conflict(
            "approval_changed",
            "The submission changed during review. Reload before continuing.",
        ));
    }

    let mut rows = fetch_approval_rows(pool, "WHERE ssa.id = $1", Some(approval_id), None).await?;
    let approval = rows.pop().ok_or_else(|| {
        ApiError::not_found("approval_not_found", "Student approval request not found")
    })?;

    Ok(Json(json!({ "approval": approval })))
}

pub async fn resubmit_student_approval(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(approval_id): Path<i64>,
    Json(payload): Json<ResubmitApprovalRequest>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    user.forbid_embed()?;
    require_student_role(&user)?;

    let existing: Option<(i64, String, i32, i64, Option<i64>, Option<i64>)> = sqlx::query_as(
        r#"
        SELECT student_user_id, status, submission_version, supervisor_dentist_id, patient_id, study_id
        FROM student_supervisor_approvals
        WHERE id = $1
        "#,
    )
    .bind(approval_id)
    .fetch_optional(pool)
    .await?;

    let Some((
        student_id,
        current_status,
        current_version,
        supervisor_id,
        existing_patient_id,
        existing_study_id,
    )) = existing
    else {
        return Err(ApiError::not_found(
            "approval_not_found",
            "Student approval request not found",
        ));
    };

    if student_id != user.id {
        return Err(ApiError::forbidden(
            "student_forbidden",
            "Only the submitting student can resubmit this approval",
        ));
    }

    if current_status != "revision_requested" {
        return Err(ApiError::conflict(
            "resubmit_not_allowed",
            format!(
                "Only submissions in 'revision_requested' status can be resubmitted (current: '{}')",
                current_status
            ),
        ));
    }

    if let Some(case_id) = payload.analysis_case_id {
        let case_row: Option<(i64, i64)> =
            sqlx::query_as("SELECT created_by, patient_id FROM xcore_analysis_cases WHERE id = $1")
                .bind(case_id)
                .fetch_optional(pool)
                .await?;
        let Some((case_owner, case_patient_id)) = case_row else {
            return Err(ApiError::not_found(
                "case_not_found",
                "Analysis case not found",
            ));
        };
        if case_owner != user.id {
            return Err(ApiError::forbidden(
                "case_ownership_required",
                "Students can only attach analysis cases they created",
            ));
        }
        if let Some(pat_id) = existing_patient_id {
            if pat_id != case_patient_id {
                return Err(ApiError::bad_request(
                    "patient_case_mismatch",
                    "Attached analysis case does not match the patient of this submission",
                ));
            }
        }
        require_case_studies_owned(pool, case_id, user.id).await?;
        if let Some(sid) = existing_study_id {
            let (item_count, has_study): (i64, bool) = sqlx::query_as(
                r#"
                SELECT COUNT(*)::BIGINT,
                       COALESCE(BOOL_OR(study_id = $2), FALSE)
                FROM xcore_analysis_case_items
                WHERE case_id = $1
                "#,
            )
            .bind(case_id)
            .bind(sid)
            .fetch_one(pool)
            .await?;
            if item_count > 0 && !has_study {
                return Err(ApiError::bad_request(
                    "study_case_mismatch",
                    "Attached analysis case does not reference the study of this submission",
                ));
            }
        }
        let _ = sqlx::query(
            "UPDATE xcore_analysis_cases SET supervisor_dentist_id = $2 WHERE id = $1 AND created_by = $3",
        )
        .bind(case_id)
        .bind(supervisor_id)
        .bind(user.id)
        .execute(pool)
        .await?;
    }

    let note = payload
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let next_version = current_version + 1;

    let snapshot = capture_resource_snapshot(pool, existing_study_id).await;
    let history_entry = json!([{
        "action": "resubmitted",
        "status": "pending",
        "version": next_version,
        "actorUserId": user.id,
        "note": note,
        "resourceSnapshot": snapshot,
        "at": Utc::now().to_rfc3339(),
    }]);

    let updated = sqlx::query(
        r#"
        UPDATE student_supervisor_approvals
        SET status = 'pending',
            submission_version = $2,
            note = COALESCE($3, note),
            analysis_case_id = COALESCE($4, analysis_case_id),
            reviewed_at = NULL,
            decision_history = decision_history || $5::jsonb
        WHERE id = $1 AND status = 'revision_requested' AND submission_version = $6 AND student_user_id = $7 AND supervisor_dentist_id = $8
        "#,
    )
    .bind(approval_id)
    .bind(next_version)
    .bind(&note)
    .bind(payload.analysis_case_id)
    .bind(&history_entry)
    .bind(current_version)
    .bind(user.id)
    .bind(supervisor_id)
    .execute(pool)
    .await?;

    if updated.rows_affected() != 1 {
        return Err(ApiError::conflict(
            "approval_changed",
            "The submission changed during review. Reload before continuing.",
        ));
    }

    let mut rows = fetch_approval_rows(pool, "WHERE ssa.id = $1", Some(approval_id), None).await?;
    let approval = rows.pop().ok_or_else(|| {
        ApiError::not_found("approval_not_found", "Student approval request not found")
    })?;

    Ok(Json(json!({ "approval": approval })))
}

pub async fn get_student_approval_detail(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(approval_id): Path<i64>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    user.forbid_embed()?;

    let mut rows = fetch_approval_rows(pool, "WHERE ssa.id = $1", Some(approval_id), None).await?;
    let approval = rows.pop().ok_or_else(|| {
        ApiError::not_found("approval_not_found", "Student approval request not found")
    })?;

    let is_assigned_dpjp = approval.supervisor_dentist_id == user.id && user.has_role("dentist");
    let is_owner_student = approval.student_user_id == user.id;
    if !is_assigned_dpjp && !is_owner_student {
        return Err(ApiError::forbidden(
            "approval_access_denied",
            "You do not have permission to view this student submission",
        ));
    }

    // Strict study isolation: only studies explicitly scoped by study_id, analysis_case_id, or patient_id.
    let studies: Vec<ReadOnlyStudyItem> = if let Some(study_id) = approval.study_id {
        sqlx::query_as::<_, ReadOnlyStudyItem>(
            r#"
            SELECT s.id,
                   s.folder_name AS study_uid,
                   COALESCE(s.description, s.original_name, s.folder_name) AS study_description,
                   s.modality,
                   s.study_date::TEXT AS study_date,
                   s.metadata,
                   s.created_at
            FROM imaging_studies s
            WHERE s.dentist_id = $1 AND s.id = $2
            ORDER BY s.created_at DESC
            "#,
        )
        .bind(approval.student_user_id)
        .bind(study_id)
        .fetch_all(pool)
        .await?
    } else if let Some(case_id) = approval.analysis_case_id {
        sqlx::query_as::<_, ReadOnlyStudyItem>(
            r#"
            SELECT DISTINCT s.id,
                   s.folder_name AS study_uid,
                   COALESCE(s.description, s.original_name, s.folder_name) AS study_description,
                   s.modality,
                   s.study_date::TEXT AS study_date,
                   s.metadata,
                   s.created_at
            FROM imaging_studies s
            INNER JOIN xcore_analysis_case_items ci ON ci.study_id = s.id
            WHERE s.dentist_id = $1 AND ci.case_id = $2
            ORDER BY s.created_at DESC
            "#,
        )
        .bind(approval.student_user_id)
        .bind(case_id)
        .fetch_all(pool)
        .await?
    } else if let Some(patient_id) = approval.patient_id {
        sqlx::query_as::<_, ReadOnlyStudyItem>(
            r#"
            SELECT s.id,
                   s.folder_name AS study_uid,
                   COALESCE(s.description, s.original_name, s.folder_name) AS study_description,
                   s.modality,
                   s.study_date::TEXT AS study_date,
                   s.metadata,
                   s.created_at
            FROM imaging_studies s
            WHERE s.dentist_id = $1 AND s.patient_id = $2
            ORDER BY s.created_at DESC
            "#,
        )
        .bind(approval.student_user_id)
        .bind(patient_id)
        .fetch_all(pool)
        .await?
    } else {
        Vec::new()
    };

    let study_ids: Vec<i64> = studies.iter().map(|s| s.id).collect();
    let series = if study_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as::<_, ReadOnlySeriesItem>(
            r#"
            SELECT ser.id,
                   ser.study_id,
                   st.folder_name AS study_folder,
                   ser.folder_path AS series_uid,
                   ser.modality,
                   ser.description AS series_description,
                   ser.num_slices AS instance_count,
                   jsonb_build_object(
                     'pixelSpacing', ser.pixel_spacing,
                     'sliceThickness', ser.slice_thickness,
                     'seriesNumber', ser.series_number,
                     'bodyPart', ser.body_part
                   ) AS metadata
            FROM imaging_series ser
            INNER JOIN imaging_studies st ON st.id = ser.study_id
            WHERE ser.study_id = ANY($1)
            ORDER BY ser.id ASC
            "#,
        )
        .bind(&study_ids)
        .fetch_all(pool)
        .await?
    };

    // Strict analysis case isolation: never leak unrelated cases belonging to the student.
    let analysis_cases: Vec<ReadOnlyAnalysisCaseItem> = if let Some(case_id) =
        approval.analysis_case_id
    {
        sqlx::query_as::<_, ReadOnlyAnalysisCaseItem>(
            r#"
            SELECT id,
                   title,
                   status,
                   clinical_data,
                   conclusion,
                   COALESCE(clinical_data->>'clinical_notes', clinical_data->>'notes', clinical_data->>'chief_complaint') AS clinical_notes,
                   conclusion AS diagnosis_summary,
                   created_at,
                   updated_at
            FROM xcore_analysis_cases
            WHERE created_by = $1 AND id = $2
            ORDER BY updated_at DESC
            "#,
        )
        .bind(approval.student_user_id)
        .bind(case_id)
        .fetch_all(pool)
        .await?
    } else if !study_ids.is_empty() || approval.patient_id.is_some() {
        sqlx::query_as::<_, ReadOnlyAnalysisCaseItem>(
            r#"
            SELECT DISTINCT c.id,
                   c.title,
                   c.status,
                   c.clinical_data,
                   c.conclusion,
                   COALESCE(c.clinical_data->>'clinical_notes', c.clinical_data->>'notes', c.clinical_data->>'chief_complaint') AS clinical_notes,
                   c.conclusion AS diagnosis_summary,
                   c.created_at,
                   c.updated_at
            FROM xcore_analysis_cases c
            LEFT JOIN xcore_analysis_case_items ci ON ci.case_id = c.id
            WHERE c.created_by = $1
              AND (
                (cardinality($2::BIGINT[]) > 0 AND ci.study_id = ANY($2::BIGINT[]))
                OR ($4::BOOLEAN AND $3::BIGINT IS NOT NULL AND c.patient_id = $3)
              )
            ORDER BY c.updated_at DESC
            "#,
        )
        .bind(approval.student_user_id)
        .bind(&study_ids)
        .bind(approval.patient_id)
        .bind(approval.study_id.is_none())
        .fetch_all(pool)
        .await?
    } else {
        Vec::new()
    };

    let implant_plans: Vec<ReadOnlyImplantPlanSummary> = if study_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as::<_, ReadOnlyImplantPlanSummary>(
            r#"
            SELECT study_id, series_uid, implants, nerve_canals, version, updated_at
            FROM study_implant_plans
            WHERE study_id = ANY($1)
            ORDER BY updated_at DESC
            "#,
        )
        .bind(&study_ids)
        .fetch_all(pool)
        .await?
    };

    let annotations: Vec<ReadOnlyAnnotationItem> = if study_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as::<_, ReadOnlyAnnotationItem>(
            r#"
            SELECT id,
                   study_id,
                   series_uid,
                   viewer_type,
                   type AS annotation_type,
                   coordinates,
                   label,
                   color,
                   metadata,
                   slice_axis,
                   slice_index,
                   review_status,
                   created_at
            FROM study_annotations
            WHERE study_id = ANY($1)
            ORDER BY created_at ASC, id ASC
            "#,
        )
        .bind(&study_ids)
        .fetch_all(pool)
        .await?
    };

    Ok(Json(json!({
        "read_only": true,
        "approval": approval,
        "studies": studies,
        "series": series,
        "analysisCases": analysis_cases,
        "implantPlans": implant_plans,
        "annotations": annotations
    })))
}

async fn fetch_approval_rows(
    pool: &PgPool,
    where_clause: &str,
    bind_id: Option<i64>,
    status_filter: Option<&str>,
) -> Result<Vec<StudentApprovalRow>, ApiError> {
    let sql = format!(
        r#"
        SELECT ssa.id,
               ssa.student_user_id,
               stu.full_name AS student_name,
               stu.email AS student_email,
               ssa.supervisor_dentist_id,
               sup.full_name AS supervisor_name,
               sup.email AS supervisor_email,
               ssa.patient_id,
               pat.full_name AS patient_name,
               ssa.study_id,
               st.folder_name AS study_uid,
               COALESCE(st.description, st.original_name, st.folder_name) AS study_description,
               ssa.analysis_case_id,
               ac.title AS analysis_case_title,
               ssa.status,
               ssa.note,
               ssa.submission_version,
               ssa.decision_history,
               ssa.reviewed_at,
               ssa.created_at,
               ssa.updated_at
        FROM student_supervisor_approvals ssa
        JOIN xcore_users stu ON stu.id = ssa.student_user_id
        JOIN xcore_users sup ON sup.id = ssa.supervisor_dentist_id
        LEFT JOIN xcore_patients pat ON pat.id = ssa.patient_id
        LEFT JOIN imaging_studies st ON st.id = ssa.study_id
        LEFT JOIN xcore_analysis_cases ac ON ac.id = ssa.analysis_case_id
        {where_clause}
          AND ($2::TEXT IS NULL OR ssa.status = $2)
        ORDER BY ssa.created_at DESC
        "#
    );

    let rows = sqlx::query_as::<_, StudentApprovalRow>(&sql)
        .bind(bind_id)
        .bind(status_filter)
        .fetch_all(pool)
        .await?;

    Ok(rows)
}
