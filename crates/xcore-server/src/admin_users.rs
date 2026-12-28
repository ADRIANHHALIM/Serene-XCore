use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use crate::admin_registrations::require_platform_admin;
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

const DEFAULT_PAGE_SIZE: i64 = 25;
const MAX_PAGE_SIZE: i64 = 100;
const DEFAULT_FREE_PLAN_CODE: &str = "free";
const DEFAULT_FREE_PLAN_NAME: &str = "Free";
const DEFAULT_FREE_LIMIT_BYTES: i64 = 10_737_418_240;

#[derive(Debug, Deserialize)]
pub struct ListAdminUsersQuery {
    #[serde(default)]
    pub q: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub registration_status: Option<String>,
    #[serde(default)]
    pub enabled: Option<String>,
    #[serde(default)]
    pub sort_by: Option<String>,
    #[serde(default)]
    pub sort_dir: Option<String>,
    #[serde(default)]
    pub page: Option<i64>,
    #[serde(default)]
    pub page_size: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUserListItem {
    pub id: i64,
    pub full_name: String,
    pub email: String,
    pub primary_role: String,
    pub roles: Vec<String>,
    pub registration_status: String,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub last_login_at: Option<DateTime<Utc>>,
    pub owned_studies_count: i64,
    pub ready_studies_count: i64,
    pub storage_plan_code: String,
    pub storage_plan_name: String,
    pub storage_usage_bytes: i64,
    pub storage_limit_bytes: i64,
    pub storage_utilization_percent: f64,
    pub ai_tokens_total: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUsersSummary {
    pub total: i64,
    pub dentists: i64,
    pub students: i64,
    pub enabled: i64,
    pub disabled: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct PaginationMeta {
    pub page: i64,
    pub page_size: i64,
    pub total_items: i64,
    pub total_pages: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ListAdminUsersResponse {
    pub users: Vec<AdminUserListItem>,
    pub pagination: PaginationMeta,
    pub summary: AdminUsersSummary,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUserAccountInfo {
    pub id: i64,
    pub full_name: String,
    pub email: String,
    pub primary_role: String,
    pub roles: Vec<String>,
    pub registration_status: String,
    pub is_active: bool,
    pub str_number: Option<String>,
    pub nidn: Option<String>,
    pub nim: Option<String>,
    pub title: Option<String>,
    pub specialization: Option<String>,
    pub created_at: DateTime<Utc>,
    pub last_login_at: Option<DateTime<Utc>>,
    pub email_verified_at: Option<DateTime<Utc>>,
    pub privacy_acknowledged_at: Option<DateTime<Utc>>,
    pub registration_reviewed_at: Option<DateTime<Utc>>,
    pub reviewed_by_name: Option<String>,
    pub registration_rejection_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUserStudyStats {
    pub owned_total: i64,
    pub ready_total: i64,
    pub processing_total: i64,
    pub failed_or_incomplete_total: i64,
    pub cbct_3d_total: i64,
    pub standalone_2d_total: i64,
    pub mixed_total: i64,
    pub unknown_total: i64,
    pub total_series: i64,
    pub derived_captures_count: i64,
    pub shared_out_dentist_count: i64,
    pub shared_in_dentist_count: i64,
    pub shared_in_case_count: i64,
    pub latest_study_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUserStorageInfo {
    pub plan_code: String,
    pub plan_name: String,
    pub usage_bytes: i64,
    pub limit_bytes: i64,
    pub remaining_bytes: i64,
    pub utilization_percent: f64,
    pub is_nearing_quota: bool,
    pub is_exceeding_quota: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUserAcademicRoleSummary {
    pub total: i64,
    pub pending: i64,
    pub revision_requested: i64,
    pub approved: i64,
    pub rejected: i64,
    pub latest_activity_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUserAcademicInfo {
    pub as_student: AdminUserAcademicRoleSummary,
    pub as_dpjp: AdminUserAcademicRoleSummary,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUserAiModelCount {
    pub model: String,
    pub requests: i64,
    pub total_tokens: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUserAiSummary {
    pub tracked: bool,
    pub status: String,
    pub message: String,
    pub total_requests: Option<i64>,
    pub failed_requests: Option<i64>,
    pub known_input_tokens: Option<i64>,
    pub known_output_tokens: Option<i64>,
    pub known_total_tokens: Option<i64>,
    pub estimated_cost_usd: Option<f64>,
    pub last_request_at: Option<DateTime<Utc>>,
    pub models: Vec<AdminUserAiModelCount>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUserActivityEntry {
    pub kind: String,
    pub label: String,
    pub timestamp: DateTime<Utc>,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUserDetailResponse {
    pub account: AdminUserAccountInfo,
    pub studies: AdminUserStudyStats,
    pub storage: AdminUserStorageInfo,
    pub academic: AdminUserAcademicInfo,
    pub ai_usage: AdminUserAiSummary,
    pub activity: Vec<AdminUserActivityEntry>,
}

#[derive(Debug, FromRow)]
struct AdminUserListRow {
    id: i64,
    full_name: String,
    email: String,
    roles: Vec<String>,
    registration_status: String,
    is_active: bool,
    created_at: DateTime<Utc>,
    last_login_at: Option<DateTime<Utc>>,
    owned_studies_count: i64,
    ready_studies_count: i64,
    storage_plan_code: String,
    storage_plan_name: String,
    storage_usage_bytes: i64,
    storage_limit_bytes: i64,
    storage_utilization_percent: f64,
    ai_tokens_total: Option<i64>,
    total_filtered: i64,
}

#[derive(Debug, FromRow)]
struct AdminUsersSummaryRow {
    total: i64,
    dentists: i64,
    students: i64,
    enabled: i64,
    disabled: i64,
}

#[derive(Debug, FromRow)]
struct AdminUserAccountRow {
    id: i64,
    full_name: String,
    email: String,
    roles: Vec<String>,
    registration_status: String,
    is_active: bool,
    str_number: Option<String>,
    nidn: Option<String>,
    nim: Option<String>,
    title: Option<String>,
    specialization: Option<String>,
    created_at: DateTime<Utc>,
    last_login_at: Option<DateTime<Utc>>,
    email_verified_at: Option<DateTime<Utc>>,
    privacy_acknowledged_at: Option<DateTime<Utc>>,
    registration_reviewed_at: Option<DateTime<Utc>>,
    reviewed_by_name: Option<String>,
    registration_rejection_reason: Option<String>,
    storage_plan_code: String,
    storage_plan_name: String,
    storage_usage_bytes: i64,
    storage_limit_bytes: i64,
}

#[derive(Debug, FromRow)]
struct UserStudyStatsRow {
    owned_total: i64,
    ready_total: i64,
    processing_total: i64,
    failed_or_incomplete_total: i64,
    cbct_3d_total: i64,
    standalone_2d_total: i64,
    mixed_total: i64,
    unknown_total: i64,
    total_series: i64,
    derived_captures_count: i64,
    shared_out_dentist_count: i64,
    shared_in_dentist_count: i64,
    shared_in_case_count: i64,
    latest_study_at: Option<DateTime<Utc>>,
}

#[derive(Debug, FromRow)]
struct UserAcademicRow {
    s_total: i64,
    s_pending: i64,
    s_revision: i64,
    s_approved: i64,
    s_rejected: i64,
    s_latest: Option<DateTime<Utc>>,
    d_total: i64,
    d_pending: i64,
    d_revision: i64,
    d_approved: i64,
    d_rejected: i64,
    d_latest: Option<DateTime<Utc>>,
}

pub fn resolve_primary_role(roles: &[String]) -> String {
    if roles.iter().any(|r| r == "student") {
        "student".to_string()
    } else if roles.iter().any(|r| r == "dentist") {
        "dentist".to_string()
    } else {
        roles
            .first()
            .cloned()
            .unwrap_or_else(|| "unknown".to_string())
    }
}

pub fn resolve_user_sort_clause(
    sort_by: Option<&str>,
    sort_dir: Option<&str>,
) -> Result<&'static str, ApiError> {
    let field = sort_by
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("created_at");
    let dir = sort_dir
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("desc");

    let is_asc = match dir {
        "asc" => true,
        "desc" => false,
        _ => {
            return Err(ApiError::bad_request(
                "invalid_sort_dir",
                "Parameter sort_dir harus asc atau desc.",
            ))
        }
    };

    match (field, is_asc) {
        ("created_at", true) => Ok("created_at ASC, id ASC"),
        ("created_at", false) => Ok("created_at DESC, id DESC"),
        ("last_login_at", true) => Ok("last_login_at ASC NULLS LAST, id ASC"),
        ("last_login_at", false) => Ok("last_login_at DESC NULLS LAST, id DESC"),
        ("study_count", true) => Ok("owned_studies_count ASC, id ASC"),
        ("study_count", false) => Ok("owned_studies_count DESC, id DESC"),
        ("storage_utilization", true) => Ok("storage_utilization_percent ASC, id ASC"),
        ("storage_utilization", false) => Ok("storage_utilization_percent DESC, id DESC"),
        ("storage_usage", true) => Ok("storage_usage_bytes ASC, id ASC"),
        ("storage_usage", false) => Ok("storage_usage_bytes DESC, id DESC"),
        ("full_name", true) => Ok("lower(full_name) ASC, id ASC"),
        ("full_name", false) => Ok("lower(full_name) DESC, id DESC"),
        _ => Err(ApiError::bad_request(
            "invalid_sort_by",
            "Parameter sort_by tidak didukung.",
        )),
    }
}

pub async fn list_admin_users(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<ListAdminUsersQuery>,
) -> Result<Json<ListAdminUsersResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let role_filter = match query
        .role
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some("dentist") => Some("dentist"),
        Some("student") => Some("student"),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_role_filter",
                "Filter role harus dentist, student, atau all.",
            ))
        }
    };

    let reg_status_filter = match query
        .registration_status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some("pending") => Some("pending"),
        Some("approved") => Some("approved"),
        Some("rejected") => Some("rejected"),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_registration_status",
                "Filter registration_status harus pending, approved, rejected, atau all.",
            ))
        }
    };

    let enabled_filter: Option<bool> = match query
        .enabled
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some("enabled") | Some("true") => Some(true),
        Some("disabled") | Some("false") => Some(false),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_enabled_filter",
                "Filter enabled harus enabled, disabled, atau all.",
            ))
        }
    };

    let search_pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let page = query.page.unwrap_or(1).max(1);
    let page_size = query
        .page_size
        .unwrap_or(DEFAULT_PAGE_SIZE)
        .clamp(1, MAX_PAGE_SIZE);
    let offset = (page - 1) * page_size;

    let order_by = resolve_user_sort_clause(query.sort_by.as_deref(), query.sort_dir.as_deref())?;

    let summary_row = sqlx::query_as::<_, AdminUsersSummaryRow>(
        r#"
        SELECT
          COUNT(*)::BIGINT AS total,
          COUNT(*) FILTER (WHERE 'dentist' = ANY(u.roles) AND NOT ('student' = ANY(u.roles)))::BIGINT AS dentists,
          COUNT(*) FILTER (WHERE 'student' = ANY(u.roles))::BIGINT AS students,
          COUNT(*) FILTER (WHERE u.is_active = TRUE)::BIGINT AS enabled,
          COUNT(*) FILTER (WHERE u.is_active = FALSE)::BIGINT AS disabled
        FROM xcore_users u
        WHERE NOT ('platform_admin' = ANY(u.roles))
          AND lower(u.email) NOT LIKE '%@xcore.test'
          AND lower(u.email) NOT LIKE '%@example.%'
        "#,
    )
    .fetch_one(pool)
    .await?;

    let list_sql = format!(
        r#"
        WITH base AS (
          SELECT
            u.id,
            u.full_name,
            u.email,
            u.roles,
            u.registration_status,
            u.is_active,
            u.created_at,
            u.last_login_at,
            COALESCE(st.owned_studies_count, 0)::BIGINT AS owned_studies_count,
            COALESCE(st.ready_studies_count, 0)::BIGINT AS ready_studies_count,
            COALESCE(q.plan_code, '{DEFAULT_FREE_PLAN_CODE}') AS storage_plan_code,
            COALESCE(p.name, '{DEFAULT_FREE_PLAN_NAME}') AS storage_plan_name,
            COALESCE(q.storage_usage, 0)::BIGINT AS storage_usage_bytes,
            COALESCE(q.storage_limit, {DEFAULT_FREE_LIMIT_BYTES})::BIGINT AS storage_limit_bytes,
            CASE
              WHEN COALESCE(q.storage_limit, {DEFAULT_FREE_LIMIT_BYTES}) > 0 THEN
                ROUND(
                  (COALESCE(q.storage_usage, 0)::NUMERIC
                    / COALESCE(q.storage_limit, {DEFAULT_FREE_LIMIT_BYTES})::NUMERIC) * 100.0,
                  2
                )::DOUBLE PRECISION
              ELSE 0.0
            END AS storage_utilization_percent,
            ai.ai_tokens_total
          FROM xcore_users u
          LEFT JOIN xcore_storage_quotas q ON q.user_id = u.id
          LEFT JOIN xcore_storage_plans p ON p.code = q.plan_code
          LEFT JOIN LATERAL (
            SELECT
              COUNT(*)::BIGINT AS owned_studies_count,
              COUNT(*) FILTER (WHERE s.status = 'ready' AND s.size_in_bytes > 0)::BIGINT AS ready_studies_count
            FROM imaging_studies s
            WHERE s.dentist_id = u.id
          ) st ON TRUE
          LEFT JOIN LATERAL (
            SELECT SUM(e.total_tokens)::BIGINT AS ai_tokens_total
            FROM xcore_ai_usage_events e
            WHERE e.user_id = u.id
          ) ai ON TRUE
          WHERE NOT ('platform_admin' = ANY(u.roles))
            AND lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
            AND (
              $1::TEXT IS NULL
              OR ($1 = 'student' AND 'student' = ANY(u.roles))
              OR ($1 = 'dentist' AND 'dentist' = ANY(u.roles) AND NOT ('student' = ANY(u.roles)))
            )
            AND ($2::TEXT IS NULL OR u.registration_status = $2)
            AND ($3::BOOLEAN IS NULL OR u.is_active = $3)
            AND (
              $4::TEXT IS NULL
              OR lower(u.full_name) LIKE $4
              OR lower(u.email) LIKE $4
            )
        )
        SELECT
          base.*,
          COUNT(*) OVER()::BIGINT AS total_filtered
        FROM base
        ORDER BY {order_by}
        LIMIT $5 OFFSET $6
        "#
    );

    let rows = sqlx::query_as::<_, AdminUserListRow>(&list_sql)
        .bind(role_filter)
        .bind(reg_status_filter)
        .bind(enabled_filter)
        .bind(search_pattern.as_deref())
        .bind(page_size)
        .bind(offset)
        .fetch_all(pool)
        .await?;

    let total_items = rows.first().map(|r| r.total_filtered).unwrap_or(0);
    let total_pages = if total_items == 0 {
        1
    } else {
        (total_items + page_size - 1) / page_size
    };

    let users = rows
        .into_iter()
        .map(|row| {
            let primary_role = resolve_primary_role(&row.roles);
            AdminUserListItem {
                id: row.id,
                full_name: row.full_name,
                email: row.email,
                primary_role,
                roles: row.roles,
                registration_status: row.registration_status,
                is_active: row.is_active,
                created_at: row.created_at,
                last_login_at: row.last_login_at,
                owned_studies_count: row.owned_studies_count,
                ready_studies_count: row.ready_studies_count,
                storage_plan_code: row.storage_plan_code,
                storage_plan_name: row.storage_plan_name,
                storage_usage_bytes: row.storage_usage_bytes,
                storage_limit_bytes: row.storage_limit_bytes,
                storage_utilization_percent: row.storage_utilization_percent,
                ai_tokens_total: row.ai_tokens_total,
            }
        })
        .collect();

    Ok(Json(ListAdminUsersResponse {
        users,
        pagination: PaginationMeta {
            page,
            page_size,
            total_items,
            total_pages,
        },
        summary: AdminUsersSummary {
            total: summary_row.total,
            dentists: summary_row.dentists,
            students: summary_row.students,
            enabled: summary_row.enabled,
            disabled: summary_row.disabled,
        },
    }))
}

pub async fn get_admin_user_detail(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Path(user_id): Path<i64>,
) -> Result<Json<AdminUserDetailResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let account_row = sqlx::query_as::<_, AdminUserAccountRow>(&format!(
        r#"
        SELECT
          u.id,
          u.full_name,
          u.email,
          u.roles,
          u.registration_status,
          u.is_active,
          u.str_number,
          u.nidn,
          u.nim,
          u.title,
          u.specialization,
          u.created_at,
          u.last_login_at,
          u.email_verified_at,
          u.privacy_acknowledged_at,
          u.registration_reviewed_at,
          reviewer.full_name AS reviewed_by_name,
          u.registration_rejection_reason,
          COALESCE(q.plan_code, '{DEFAULT_FREE_PLAN_CODE}') AS storage_plan_code,
          COALESCE(p.name, '{DEFAULT_FREE_PLAN_NAME}') AS storage_plan_name,
          COALESCE(q.storage_usage, 0)::BIGINT AS storage_usage_bytes,
          COALESCE(q.storage_limit, {DEFAULT_FREE_LIMIT_BYTES})::BIGINT AS storage_limit_bytes
        FROM xcore_users u
        LEFT JOIN xcore_users reviewer ON reviewer.id = u.registration_reviewed_by
        LEFT JOIN xcore_storage_quotas q ON q.user_id = u.id
        LEFT JOIN xcore_storage_plans p ON p.code = q.plan_code
        WHERE u.id = $1
          AND NOT ('platform_admin' = ANY(u.roles))
        "#
    ))
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("user_not_found", "Akun pengguna tidak ditemukan."))?;

    let study_row = sqlx::query_as::<_, UserStudyStatsRow>(
        r#"
        WITH owned AS (
          SELECT
            s.id,
            s.modality,
            s.status,
            s.size_in_bytes,
            s.created_at,
            COALESCE(ser.series_count, 0) AS series_count,
            COALESCE(ser.has_3d, FALSE) AS has_3d,
            COALESCE(ser.has_2d, FALSE) AS has_2d
          FROM imaging_studies s
          LEFT JOIN LATERAL (
            SELECT
              COUNT(*)::BIGINT AS series_count,
              BOOL_OR(UPPER(COALESCE(se.modality, '')) IN ('CBCT', 'CT') OR se.num_slices > 1) AS has_3d,
              BOOL_OR(
                NOT (UPPER(COALESCE(se.modality, '')) IN ('CBCT', 'CT') OR se.num_slices > 1)
                AND UPPER(COALESCE(se.modality, '')) IN (
                  'PX', 'DX', 'IO', 'CR', 'XC', 'OT', 'OP',
                  'PANORAMIC', 'CEPH', 'CEPHALOMETRIC', 'PERIAPICAL',
                  'INTRAORAL', 'BITEWING', 'OCCLUSAL', '2D', 'XRAY'
                )
              ) AS has_2d
            FROM imaging_series se
            WHERE se.study_id = s.id
          ) ser ON TRUE
          WHERE s.dentist_id = $1
        ),
        classified AS (
          SELECT
            owned.*,
            CASE
              WHEN series_count > 0 AND has_3d AND has_2d THEN 'mixed'
              WHEN series_count > 0 AND has_3d THEN 'cbct_3d'
              WHEN series_count > 0 AND has_2d THEN 'standalone_2d'
              WHEN series_count = 0 AND UPPER(COALESCE(modality, '')) IN ('CBCT', 'CT') THEN 'cbct_3d'
              WHEN series_count = 0 AND UPPER(COALESCE(modality, '')) IN (
                'PX', 'DX', 'IO', 'CR', 'XC', 'OT', 'OP',
                'PANORAMIC', 'CEPH', 'CEPHALOMETRIC', 'PERIAPICAL',
                'INTRAORAL', 'BITEWING', 'OCCLUSAL', '2D', 'XRAY'
              ) THEN 'standalone_2d'
              ELSE 'unknown'
            END AS modality_kind
          FROM owned
        )
        SELECT
          (SELECT COUNT(*)::BIGINT FROM classified) AS owned_total,
          (SELECT COUNT(*)::BIGINT FROM classified WHERE status = 'ready' AND size_in_bytes > 0) AS ready_total,
          (SELECT COUNT(*)::BIGINT FROM classified WHERE status IN ('uploading', 'processing')) AS processing_total,
          (SELECT COUNT(*)::BIGINT FROM classified WHERE status NOT IN ('uploading', 'processing', 'ready') OR (status = 'ready' AND size_in_bytes <= 0)) AS failed_or_incomplete_total,
          (SELECT COUNT(*)::BIGINT FROM classified WHERE modality_kind = 'cbct_3d') AS cbct_3d_total,
          (SELECT COUNT(*)::BIGINT FROM classified WHERE modality_kind = 'standalone_2d') AS standalone_2d_total,
          (SELECT COUNT(*)::BIGINT FROM classified WHERE modality_kind = 'mixed') AS mixed_total,
          (SELECT COUNT(*)::BIGINT FROM classified WHERE modality_kind = 'unknown') AS unknown_total,
          (SELECT COALESCE(SUM(series_count), 0)::BIGINT FROM classified) AS total_series,
          (SELECT COUNT(*)::BIGINT FROM derived_captures WHERE dentist_id = $1) AS derived_captures_count,
          (SELECT COUNT(*)::BIGINT FROM study_dentist_shares WHERE owner_dentist_id = $1 AND revoked_at IS NULL) AS shared_out_dentist_count,
          (SELECT COUNT(*)::BIGINT FROM study_dentist_shares WHERE recipient_dentist_id = $1 AND revoked_at IS NULL) AS shared_in_dentist_count,
          (SELECT COUNT(*)::BIGINT FROM analysis_case_shares WHERE recipient_dentist_id = $1 AND revoked_at IS NULL) AS shared_in_case_count,
          (SELECT MAX(created_at) FROM classified) AS latest_study_at
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let academic_row = sqlx::query_as::<_, UserAcademicRow>(
        r#"
        SELECT
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals WHERE student_user_id = $1) AS s_total,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals WHERE student_user_id = $1 AND status = 'pending') AS s_pending,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals WHERE student_user_id = $1 AND status = 'revision_requested') AS s_revision,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals WHERE student_user_id = $1 AND status = 'approved') AS s_approved,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals WHERE student_user_id = $1 AND status = 'rejected') AS s_rejected,
          (SELECT MAX(updated_at) FROM student_supervisor_approvals WHERE student_user_id = $1) AS s_latest,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals WHERE supervisor_dentist_id = $1) AS d_total,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals WHERE supervisor_dentist_id = $1 AND status = 'pending') AS d_pending,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals WHERE supervisor_dentist_id = $1 AND status = 'revision_requested') AS d_revision,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals WHERE supervisor_dentist_id = $1 AND status = 'approved') AS d_approved,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals WHERE supervisor_dentist_id = $1 AND status = 'rejected') AS d_rejected,
          (SELECT MAX(COALESCE(reviewed_at, updated_at)) FROM student_supervisor_approvals WHERE supervisor_dentist_id = $1) AS d_latest
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let primary_role = resolve_primary_role(&account_row.roles);
    let remaining_bytes =
        (account_row.storage_limit_bytes - account_row.storage_usage_bytes).max(0);
    let utilization_percent = if account_row.storage_limit_bytes > 0 {
        ((account_row.storage_usage_bytes as f64 / account_row.storage_limit_bytes as f64)
            * 10000.0)
            .round()
            / 100.0
    } else {
        0.0
    };
    let is_exceeding_quota = account_row.storage_limit_bytes > 0
        && account_row.storage_usage_bytes > account_row.storage_limit_bytes;
    let is_nearing_quota =
        account_row.storage_limit_bytes > 0 && !is_exceeding_quota && utilization_percent >= 80.0;

    let mut activity = Vec::new();
    activity.push(AdminUserActivityEntry {
        kind: "account_registered".to_string(),
        label: "Akun terdaftar".to_string(),
        timestamp: account_row.created_at,
        detail: Some(format!("Peran: {primary_role}")),
    });
    if let Some(reviewed_at) = account_row.registration_reviewed_at {
        activity.push(AdminUserActivityEntry {
            kind: "registration_reviewed".to_string(),
            label: format!("Status verifikasi: {}", account_row.registration_status),
            timestamp: reviewed_at,
            detail: account_row
                .reviewed_by_name
                .as_ref()
                .map(|name| format!("Ditinjau oleh {name}")),
        });
    }
    if let Some(last_login) = account_row.last_login_at {
        activity.push(AdminUserActivityEntry {
            kind: "last_login".to_string(),
            label: "Login terakhir tercatat".to_string(),
            timestamp: last_login,
            detail: None,
        });
    }
    if let Some(latest_study) = study_row.latest_study_at {
        activity.push(AdminUserActivityEntry {
            kind: "latest_study_upload".to_string(),
            label: "Unggahan studi terbaru".to_string(),
            timestamp: latest_study,
            detail: Some(format!("Total studi dimiliki: {}", study_row.owned_total)),
        });
    }
    #[derive(Debug, FromRow)]
    struct UserAiAggRow {
        total_requests: i64,
        failed_requests: i64,
        known_input_tokens: i64,
        known_output_tokens: i64,
        known_total_tokens: i64,
        estimated_cost_usd: Option<f64>,
        last_request_at: Option<DateTime<Utc>>,
    }

    #[derive(Debug, FromRow)]
    struct UserAiModelRow {
        model: String,
        requests: i64,
        total_tokens: i64,
    }

    let ai_agg = sqlx::query_as::<_, UserAiAggRow>(
        r#"
        SELECT
          COUNT(*)::BIGINT AS total_requests,
          COUNT(*) FILTER (WHERE status IN ('error', 'refused', 'budget_exceeded'))::BIGINT AS failed_requests,
          COALESCE(SUM(input_tokens), 0)::BIGINT AS known_input_tokens,
          COALESCE(SUM(output_tokens), 0)::BIGINT AS known_output_tokens,
          COALESCE(SUM(total_tokens), 0)::BIGINT AS known_total_tokens,
          SUM(estimated_cost_usd)::DOUBLE PRECISION AS estimated_cost_usd,
          MAX(created_at) AS last_request_at
        FROM xcore_ai_usage_events
        WHERE user_id = $1
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let ai_models = sqlx::query_as::<_, UserAiModelRow>(
        r#"
        SELECT
          COALESCE(model, 'unknown') AS model,
          COUNT(*)::BIGINT AS requests,
          COALESCE(SUM(total_tokens), 0)::BIGINT AS total_tokens
        FROM xcore_ai_usage_events
        WHERE user_id = $1
        GROUP BY COALESCE(model, 'unknown')
        ORDER BY total_tokens DESC, requests DESC
        LIMIT 10
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    let ai_usage = AdminUserAiSummary {
        tracked: true,
        status: if ai_agg.total_requests > 0 {
            "tracked".to_string()
        } else {
            "no_requests".to_string()
        },
        message: if ai_agg.total_requests > 0 {
            format!(
                "{} permintaan AI Copilot tercatat untuk akun ini.",
                ai_agg.total_requests
            )
        } else {
            "Belum ada permintaan AI Copilot yang tercatat untuk akun ini.".to_string()
        },
        total_requests: Some(ai_agg.total_requests),
        failed_requests: Some(ai_agg.failed_requests),
        known_input_tokens: Some(ai_agg.known_input_tokens),
        known_output_tokens: Some(ai_agg.known_output_tokens),
        known_total_tokens: Some(ai_agg.known_total_tokens),
        estimated_cost_usd: ai_agg.estimated_cost_usd,
        last_request_at: ai_agg.last_request_at,
        models: ai_models
            .into_iter()
            .map(|m| AdminUserAiModelCount {
                model: m.model,
                requests: m.requests,
                total_tokens: m.total_tokens,
            })
            .collect(),
    };

    if let Some(last_ai) = ai_agg.last_request_at {
        activity.push(AdminUserActivityEntry {
            kind: "latest_ai_request".to_string(),
            label: "Permintaan AI Copilot terbaru".to_string(),
            timestamp: last_ai,
            detail: Some(format!(
                "Total permintaan tercatat: {}",
                ai_agg.total_requests
            )),
        });
    }
    activity.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));

    Ok(Json(AdminUserDetailResponse {
        account: AdminUserAccountInfo {
            id: account_row.id,
            full_name: account_row.full_name,
            email: account_row.email,
            primary_role,
            roles: account_row.roles,
            registration_status: account_row.registration_status,
            is_active: account_row.is_active,
            str_number: account_row.str_number,
            nidn: account_row.nidn,
            nim: account_row.nim,
            title: account_row.title,
            specialization: account_row.specialization,
            created_at: account_row.created_at,
            last_login_at: account_row.last_login_at,
            email_verified_at: account_row.email_verified_at,
            privacy_acknowledged_at: account_row.privacy_acknowledged_at,
            registration_reviewed_at: account_row.registration_reviewed_at,
            reviewed_by_name: account_row.reviewed_by_name,
            registration_rejection_reason: account_row.registration_rejection_reason,
        },
        studies: AdminUserStudyStats {
            owned_total: study_row.owned_total,
            ready_total: study_row.ready_total,
            processing_total: study_row.processing_total,
            failed_or_incomplete_total: study_row.failed_or_incomplete_total,
            cbct_3d_total: study_row.cbct_3d_total,
            standalone_2d_total: study_row.standalone_2d_total,
            mixed_total: study_row.mixed_total,
            unknown_total: study_row.unknown_total,
            total_series: study_row.total_series,
            derived_captures_count: study_row.derived_captures_count,
            shared_out_dentist_count: study_row.shared_out_dentist_count,
            shared_in_dentist_count: study_row.shared_in_dentist_count,
            shared_in_case_count: study_row.shared_in_case_count,
            latest_study_at: study_row.latest_study_at,
        },
        storage: AdminUserStorageInfo {
            plan_code: account_row.storage_plan_code,
            plan_name: account_row.storage_plan_name,
            usage_bytes: account_row.storage_usage_bytes,
            limit_bytes: account_row.storage_limit_bytes,
            remaining_bytes,
            utilization_percent,
            is_nearing_quota,
            is_exceeding_quota,
        },
        academic: AdminUserAcademicInfo {
            as_student: AdminUserAcademicRoleSummary {
                total: academic_row.s_total,
                pending: academic_row.s_pending,
                revision_requested: academic_row.s_revision,
                approved: academic_row.s_approved,
                rejected: academic_row.s_rejected,
                latest_activity_at: academic_row.s_latest,
            },
            as_dpjp: AdminUserAcademicRoleSummary {
                total: academic_row.d_total,
                pending: academic_row.d_pending,
                revision_requested: academic_row.d_revision,
                approved: academic_row.d_approved,
                rejected: academic_row.d_rejected,
                latest_activity_at: academic_row.d_latest,
            },
        },
        ai_usage,
        activity,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{header, Request, StatusCode};
    use http_body_util::BodyExt;
    use jsonwebtoken::{encode, EncodingKey, Header};
    use serde_json::Value;
    use sqlx::postgres::PgPoolOptions;
    use tower::ServiceExt;

    use crate::auth::{EmbedScope, JwtClaims};
    use crate::config::ServerConfig;
    use crate::{build_router, run_migrations};

    fn test_config() -> ServerConfig {
        let mut cfg = ServerConfig::from_env();
        cfg.jwt_secret = "test-admin-users-secret".to_string();
        cfg
    }

    fn issue_jwt(
        secret: &str,
        user_id: i64,
        roles: Vec<&str>,
        embed: Option<EmbedScope>,
    ) -> String {
        let now = Utc::now().timestamp() as usize;
        let claims = JwtClaims {
            sub: user_id.to_string(),
            roles: roles.into_iter().map(String::from).collect(),
            clinic_id: None,
            token_type: Some(if embed.is_some() {
                "embed".to_string()
            } else {
                "access".to_string()
            }),
            embed_scope: embed,
            iat: now,
            exp: now + 3600,
        };
        encode(
            &Header::default(),
            &claims,
            &EncodingKey::from_secret(secret.as_bytes()),
        )
        .expect("token")
    }

    #[test]
    fn sort_clause_whitelist_rejects_arbitrary_sql() {
        assert!(resolve_user_sort_clause(Some("last_login_at"), Some("desc")).is_ok());
        assert!(resolve_user_sort_clause(Some("study_count"), Some("asc")).is_ok());
        assert!(resolve_user_sort_clause(Some("storage_utilization"), Some("desc")).is_ok());
        assert!(
            resolve_user_sort_clause(Some("id; DROP TABLE xcore_users"), Some("desc")).is_err()
        );
        assert!(resolve_user_sort_clause(Some("created_at"), Some("sideways")).is_err());
    }

    #[tokio::test]
    async fn admin_users_filters_ownership_and_detail_correctly() {
        let _guard = crate::admin_monitoring::ADMIN_DB_TEST_MUTEX.lock().await;
        let Ok(base_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let Ok(pool) = PgPoolOptions::new()
            .max_connections(5)
            .connect(&base_url)
            .await
        else {
            return;
        };
        run_migrations(&pool).await.unwrap();

        let cfg = test_config();
        let secret = cfg.jwt_secret.clone();
        let app = build_router(AppState::new(cfg, Some(pool.clone())));
        let tag = uuid::Uuid::new_v4().simple().to_string();

        let admin_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Admin Users', ARRAY['platform_admin']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("u-adm-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let dentist_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status, last_login_at) VALUES ($1, 'h', $2, ARRAY['dentist']::text[], TRUE, 'approved', NOW()) RETURNING id",
        )
        .bind(format!("u-dent-{tag}@serene-mon.local"))
        .bind(format!("Dr. Alpha {tag}"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let student_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', $2, ARRAY['student']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("u-stud-{tag}@serene-mon.local"))
        .bind(format!("Mhs Beta {tag}"))
        .fetch_one(&pool)
        .await
        .unwrap();

        // Storage quota for dentist
        sqlx::query(
            "INSERT INTO xcore_storage_quotas (user_id, plan_code, storage_usage, storage_limit) VALUES ($1, 'free', 1073741824, 10737418240)",
        )
        .bind(dentist_id)
        .execute(&pool)
        .await
        .unwrap();

        // Study owned by dentist and shared to student -> student owned_studies_count MUST remain 0
        let study_id: i64 = sqlx::query_scalar(
            "INSERT INTO imaging_studies (dentist_id, study_date, modality, folder_name, status, size_in_bytes) VALUES ($1, CURRENT_DATE, 'CBCT', $2, 'ready', 1048576) RETURNING id",
        )
        .bind(dentist_id)
        .bind(format!("u_study_{tag}"))
        .fetch_one(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO study_dentist_shares (study_id, owner_dentist_id, recipient_dentist_id, created_by) VALUES ($1, $2, $3, $2)",
        )
        .bind(study_id)
        .bind(dentist_id)
        .bind(student_id)
        .execute(&pool)
        .await
        .unwrap();

        // Student submission to dentist DPJP
        let appr_id: i64 = sqlx::query_scalar(
            "INSERT INTO student_supervisor_approvals (student_user_id, supervisor_dentist_id, study_id, status) VALUES ($1, $2, $3, 'pending') RETURNING id",
        )
        .bind(student_id)
        .bind(dentist_id)
        .bind(study_id)
        .fetch_one(&pool)
        .await
        .unwrap();

        // Dentist rejected -> 403
        let dent_token = issue_jwt(&secret, dentist_id, vec!["dentist"], None);
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/admin/users")
                    .header(header::AUTHORIZATION, format!("Bearer {dent_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);

        let admin_token = issue_jwt(&secret, admin_id, vec!["platform_admin"], None);

        // Search & filter students
        let list_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/admin/users?role=student&q={tag}&sort_by=study_count&sort_dir=desc"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(list_resp.status(), StatusCode::OK);
        let list_json: Value =
            serde_json::from_slice(&list_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(list_json["users"].as_array().unwrap().len(), 1);
        assert_eq!(list_json["users"][0]["id"].as_i64(), Some(student_id));
        assert_eq!(
            list_json["users"][0]["owned_studies_count"].as_i64(),
            Some(0),
            "Shared study must not inflate student owned_studies_count"
        );

        // User detail for student shows shared_in_dentist_count = 1 and as_student.pending = 1
        let detail_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/admin/users/{student_id}"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(detail_resp.status(), StatusCode::OK);
        let detail_json: Value =
            serde_json::from_slice(&detail_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(detail_json["studies"]["owned_total"].as_i64(), Some(0));
        assert_eq!(
            detail_json["studies"]["shared_in_dentist_count"].as_i64(),
            Some(1)
        );
        assert_eq!(
            detail_json["academic"]["as_student"]["pending"].as_i64(),
            Some(1)
        );

        // User detail for dentist shows storage 10% and as_dpjp.pending = 1
        let dent_detail_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/admin/users/{dentist_id}"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(dent_detail_resp.status(), StatusCode::OK);
        let dent_json: Value = serde_json::from_slice(
            &dent_detail_resp
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes(),
        )
        .unwrap();
        assert_eq!(dent_json["studies"]["owned_total"].as_i64(), Some(1));
        assert_eq!(
            dent_json["storage"]["utilization_percent"].as_f64(),
            Some(10.0)
        );
        assert_eq!(
            dent_json["academic"]["as_dpjp"]["pending"].as_i64(),
            Some(1)
        );
        assert!(dent_json["account"]["last_login_at"].as_str().is_some());

        // Cleanup
        let _ = sqlx::query("DELETE FROM student_supervisor_approvals WHERE id = $1")
            .bind(appr_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM imaging_studies WHERE id = $1")
            .bind(study_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM xcore_users WHERE id = ANY($1)")
            .bind(vec![admin_id, dentist_id, student_id])
            .execute(&pool)
            .await;
    }
}
