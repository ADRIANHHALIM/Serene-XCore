use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};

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
    pub analysis_case_id: Option<uuid::Uuid>,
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
    pub analysis_case_id: Option<uuid::Uuid>,
    pub analysis_case_title: Option<String>,
    pub status: String,
    pub note: Option<String>,
    pub reviewed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ReadOnlySeriesItem {
    pub id: i64,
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
    pub id: uuid::Uuid,
    pub title: String,
    pub status: String,
    pub clinical_notes: Option<String>,
    pub diagnosis_summary: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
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

pub async fn list_supervisor_dentists(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let dentists = sqlx::query_as::<_, SupervisorDentistOption>(
        r#"
        SELECT id, full_name, email, title, specialization
        FROM xcore_users
        WHERE is_active = TRUE
          AND 'dentist' = ANY(roles)
          AND id <> $1
        ORDER BY full_name ASC
        "#,
    )
    .bind(user.id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "dentists": dentists })))
}

pub async fn list_student_supervisors(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    require_student_role(&user)?;

    let items = fetch_approval_rows(pool, "WHERE ssa.student_user_id = $1", Some(user.id), None).await?;
    Ok(Json(json!({ "assignments": items })))
}

pub async fn create_student_supervisor(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Json(payload): Json<CreateStudentSupervisorRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let pool = state.require_db()?;
    require_student_role(&user)?;

    if payload.supervisor_dentist_id == user.id {
        return Err(ApiError::bad_request(
            "invalid_supervisor",
            "You cannot assign yourself as DPJP supervisor",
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

    let note = payload
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let inserted_id: (i64,) = sqlx::query_as(
        r#"
        INSERT INTO student_supervisor_approvals (
          student_user_id,
          supervisor_dentist_id,
          patient_id,
          study_id,
          analysis_case_id,
          status,
          note
        )
        VALUES ($1, $2, $3, $4, $5, 'pending', $6)
        RETURNING id
        "#,
    )
    .bind(user.id)
    .bind(payload.supervisor_dentist_id)
    .bind(payload.patient_id)
    .bind(payload.study_id)
    .bind(payload.analysis_case_id)
    .bind(note)
    .fetch_one(pool)
    .await?;

    if let Some(case_id) = payload.analysis_case_id {
        let _ = sqlx::query(
            r#"
            UPDATE xcore_analysis_cases
            SET supervisor_dentist_id = $2
            WHERE id = $1 AND dentist_id = $3
            "#,
        )
        .bind(case_id)
        .bind(payload.supervisor_dentist_id)
        .bind(user.id)
        .execute(pool)
        .await?;
    }

    let mut rows = fetch_approval_rows(pool, "WHERE ssa.id = $1", Some(inserted_id.0), None).await?;
    let assignment = rows.pop().ok_or_else(|| {
        ApiError::not_found("approval_not_found", "Created supervisor assignment not found")
    })?;

    Ok((StatusCode::CREATED, Json(json!({ "assignment": assignment }))))
}

pub async fn list_dpjp_approvals(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Query(query): Query<ListApprovalsQuery>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    require_dentist_role(&user)?;

    let status_filter = query
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
        .map(|s| match s {
            "pending" | "approved" | "rejected" => Ok(s.to_string()),
            _ => Err(ApiError::bad_request(
                "invalid_status",
                "status must be pending, approved, or rejected",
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
    require_dentist_role(&user)?;

    let next_status = match payload.decision.trim().to_ascii_lowercase().as_str() {
        "approve" | "approved" => "approved",
        "reject" | "rejected" => "rejected",
        _ => {
            return Err(ApiError::bad_request(
                "invalid_decision",
                "decision must be approve or reject",
            ))
        }
    };

    let existing: Option<(i64,)> = sqlx::query_as(
        r#"
        SELECT supervisor_dentist_id
        FROM student_supervisor_approvals
        WHERE id = $1
        "#,
    )
    .bind(approval_id)
    .fetch_optional(pool)
    .await?;

    let Some((supervisor_id,)) = existing else {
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

    let note = payload
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    sqlx::query(
        r#"
        UPDATE student_supervisor_approvals
        SET status = $2,
            note = COALESCE($3, note),
            reviewed_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(approval_id)
    .bind(next_status)
    .bind(note)
    .execute(pool)
    .await?;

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

    let studies = sqlx::query_as::<_, ReadOnlyStudyItem>(
        r#"
        SELECT s.id, s.study_uid, s.study_description, s.modality, s.study_date, s.metadata, s.created_at
        FROM imaging_studies s
        WHERE s.dentist_id = $1
          AND ($2::BIGINT IS NULL OR s.id = $2)
          AND ($3::BIGINT IS NULL OR s.patient_id = $3)
        ORDER BY s.created_at DESC
        "#,
    )
    .bind(approval.student_user_id)
    .bind(approval.study_id)
    .bind(approval.patient_id)
    .fetch_all(pool)
    .await?;

    let study_ids: Vec<i64> = studies.iter().map(|s| s.id).collect();
    let series = if study_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as::<_, ReadOnlySeriesItem>(
            r#"
            SELECT id, series_uid, modality, series_description, instance_count, metadata
            FROM imaging_series
            WHERE study_id = ANY($1)
            ORDER BY id ASC
            "#,
        )
        .bind(&study_ids)
        .fetch_all(pool)
        .await?
    };

    let analysis_cases = sqlx::query_as::<_, ReadOnlyAnalysisCaseItem>(
        r#"
        SELECT id, title, status, clinical_notes, diagnosis_summary, created_at, updated_at
        FROM xcore_analysis_cases
        WHERE dentist_id = $1
          AND ($2::BIGINT IS NULL OR id = $2)
        ORDER BY updated_at DESC
        "#,
    )
    .bind(approval.student_user_id)
    .bind(approval.analysis_case_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({
        "read_only": true,
        "approval": approval,
        "studies": studies,
        "series": series,
        "analysisCases": analysis_cases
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
               st.study_uid,
               st.study_description,
               ssa.analysis_case_id,
               ac.title AS analysis_case_title,
               ssa.status,
               ssa.note,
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
