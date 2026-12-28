use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};

use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

const MAX_REJECTION_REASON_LEN: usize = 500;

#[derive(Debug, Deserialize)]
pub struct ListRegistrationsQuery {
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub q: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct RegistrationDecisionRequest {
    pub decision: String,
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RegistrationCounts {
    pub pending: i64,
    pub approved: i64,
    pub rejected: i64,
    pub total: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct RegistrationRecordView {
    pub id: i64,
    pub full_name: String,
    pub email: String,
    pub account_type: String,
    pub roles: Vec<String>,
    pub str_number: Option<String>,
    pub nidn: Option<String>,
    pub nim: Option<String>,
    pub registration_status: String,
    pub is_active: bool,
    pub privacy_acknowledged_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub registration_reviewed_at: Option<DateTime<Utc>>,
    pub reviewed_by_name: Option<String>,
    pub registration_rejection_reason: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ListRegistrationsResponse {
    pub registrations: Vec<RegistrationRecordView>,
    pub counts: RegistrationCounts,
}

#[derive(Debug, Serialize)]
pub struct RegistrationDecisionResponse {
    pub registration: RegistrationRecordView,
    pub counts: RegistrationCounts,
}

#[derive(Debug, FromRow)]
struct RegistrationRow {
    id: i64,
    full_name: String,
    email: String,
    roles: Vec<String>,
    str_number: Option<String>,
    nidn: Option<String>,
    nim: Option<String>,
    registration_status: String,
    is_active: bool,
    privacy_acknowledged_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    registration_reviewed_at: Option<DateTime<Utc>>,
    reviewed_by_name: Option<String>,
    registration_rejection_reason: Option<String>,
}

#[derive(Debug, FromRow)]
struct CountsRow {
    pending: i64,
    approved: i64,
    rejected: i64,
    total: i64,
}

impl From<RegistrationRow> for RegistrationRecordView {
    fn from(row: RegistrationRow) -> Self {
        let account_type = if row.roles.iter().any(|r| r == "student") {
            "student".to_string()
        } else {
            "dentist".to_string()
        };
        Self {
            id: row.id,
            full_name: row.full_name,
            email: row.email,
            account_type,
            roles: row.roles,
            str_number: row.str_number,
            nidn: row.nidn,
            nim: row.nim,
            registration_status: row.registration_status,
            is_active: row.is_active,
            privacy_acknowledged_at: row.privacy_acknowledged_at,
            created_at: row.created_at,
            registration_reviewed_at: row.registration_reviewed_at,
            reviewed_by_name: row.reviewed_by_name,
            registration_rejection_reason: row.registration_rejection_reason,
        }
    }
}

pub fn require_platform_admin(user: &AuthenticatedUser) -> Result<(), ApiError> {
    user.forbid_embed()?;
    if !user.has_role("platform_admin") {
        return Err(ApiError::forbidden(
            "admin_role_required",
            "Akses ini hanya tersedia untuk admin platform.",
        ));
    }
    Ok(())
}

async fn load_counts(pool: &PgPool) -> Result<RegistrationCounts, ApiError> {
    let row = sqlx::query_as::<_, CountsRow>(
        r#"
        SELECT
          COUNT(*) FILTER (WHERE registration_status = 'pending')::BIGINT AS pending,
          COUNT(*) FILTER (WHERE registration_status = 'approved')::BIGINT AS approved,
          COUNT(*) FILTER (WHERE registration_status = 'rejected')::BIGINT AS rejected,
          COUNT(*)::BIGINT AS total
        FROM xcore_users
        WHERE NOT ('platform_admin' = ANY(roles))
          AND lower(email) NOT LIKE '%@xcore.test'
          AND lower(email) NOT LIKE '%@example.%'
        "#,
    )
    .fetch_one(pool)
    .await?;

    Ok(RegistrationCounts {
        pending: row.pending,
        approved: row.approved,
        rejected: row.rejected,
        total: row.total,
    })
}

async fn load_registration_by_id(
    pool: &PgPool,
    id: i64,
) -> Result<Option<RegistrationRow>, ApiError> {
    let row = sqlx::query_as::<_, RegistrationRow>(
        r#"
        SELECT u.id,
               u.full_name,
               u.email,
               u.roles,
               u.str_number,
               u.nidn,
               u.nim,
               u.registration_status,
               u.is_active,
               u.privacy_acknowledged_at,
               u.created_at,
               u.registration_reviewed_at,
               reviewer.full_name AS reviewed_by_name,
               u.registration_rejection_reason
        FROM xcore_users u
        LEFT JOIN xcore_users reviewer ON reviewer.id = u.registration_reviewed_by
        WHERE u.id = $1
          AND NOT ('platform_admin' = ANY(u.roles))
        "#,
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;

    Ok(row)
}

pub async fn list_registrations(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<ListRegistrationsQuery>,
) -> Result<Json<ListRegistrationsResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let status_filter = match query
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("pending") => Some("pending"),
        Some("approved") => Some("approved"),
        Some("rejected") => Some("rejected"),
        Some("all") => None,
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_status_filter",
                "Filter status harus berupa pending, approved, rejected, atau all.",
            ))
        }
    };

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
                "Filter peran harus berupa dentist, student, atau all.",
            ))
        }
    };

    let search_pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let rows = sqlx::query_as::<_, RegistrationRow>(
        r#"
        SELECT u.id,
               u.full_name,
               u.email,
               u.roles,
               u.str_number,
               u.nidn,
               u.nim,
               u.registration_status,
               u.is_active,
               u.privacy_acknowledged_at,
               u.created_at,
               u.registration_reviewed_at,
               reviewer.full_name AS reviewed_by_name,
               u.registration_rejection_reason
        FROM xcore_users u
        LEFT JOIN xcore_users reviewer ON reviewer.id = u.registration_reviewed_by
        WHERE NOT ('platform_admin' = ANY(u.roles))
          AND lower(u.email) NOT LIKE '%@xcore.test'
          AND lower(u.email) NOT LIKE '%@example.%'
          AND ($1::TEXT IS NULL OR u.registration_status = $1)
          AND ($2::TEXT IS NULL OR $2 = ANY(u.roles))
          AND (
            $3::TEXT IS NULL
            OR lower(u.full_name) LIKE $3
            OR lower(u.email) LIKE $3
            OR lower(COALESCE(u.str_number, '')) LIKE $3
            OR lower(COALESCE(u.nidn, '')) LIKE $3
            OR lower(COALESCE(u.nim, '')) LIKE $3
          )
        ORDER BY
          CASE WHEN u.registration_status = 'pending' THEN 0 ELSE 1 END ASC,
          u.created_at DESC
        LIMIT 200
        "#,
    )
    .bind(status_filter)
    .bind(role_filter)
    .bind(search_pattern)
    .fetch_all(pool)
    .await?;

    let counts = load_counts(pool).await?;

    Ok(Json(ListRegistrationsResponse {
        registrations: rows.into_iter().map(RegistrationRecordView::from).collect(),
        counts,
    }))
}

pub async fn decide_registration(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Path(user_id): Path<i64>,
    Json(payload): Json<RegistrationDecisionRequest>,
) -> Result<Json<RegistrationDecisionResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let decision = payload.decision.trim().to_lowercase();
    let (next_status, next_active) = match decision.as_str() {
        "approve" | "approved" => ("approved", true),
        "reject" | "rejected" => ("rejected", false),
        _ => {
            return Err(ApiError::bad_request(
                "invalid_decision",
                "Keputusan harus berupa approve atau reject.",
            ))
        }
    };

    let reason = if next_status == "rejected" {
        let trimmed = payload
            .reason
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        if let Some(ref text) = trimmed {
            if text.chars().count() > MAX_REJECTION_REASON_LEN {
                return Err(ApiError::bad_request(
                    "reason_too_long",
                    "Alasan penolakan maksimal 500 karakter.",
                ));
            }
        }
        trimmed
    } else {
        None
    };

    let updated_id: Option<i64> = sqlx::query_scalar(
        r#"
        UPDATE xcore_users
        SET registration_status = $2,
            is_active = $3,
            registration_reviewed_at = NOW(),
            registration_reviewed_by = $4,
            registration_rejection_reason = $5
        WHERE id = $1
          AND NOT ('platform_admin' = ANY(roles))
          AND registration_status = 'pending'
        RETURNING id
        "#,
    )
    .bind(user_id)
    .bind(next_status)
    .bind(next_active)
    .bind(auth_user.id)
    .bind(&reason)
    .fetch_optional(pool)
    .await?;

    if updated_id.is_none() {
        let existing: Option<(String, Vec<String>)> =
            sqlx::query_as("SELECT registration_status, roles FROM xcore_users WHERE id = $1")
                .bind(user_id)
                .fetch_optional(pool)
                .await?;

        return match existing {
            None => Err(ApiError::not_found(
                "registration_not_found",
                "Data pendaftaran akun tidak ditemukan.",
            )),
            Some((_, roles)) if roles.iter().any(|r| r == "platform_admin") => {
                Err(ApiError::forbidden(
                    "cannot_modify_admin",
                    "Akun admin tidak dapat diubah di sini.",
                ))
            }
            Some((status, _)) => Err(ApiError::conflict(
                "registration_already_reviewed",
                format!(
                    "Pendaftaran ini sudah berstatus '{status}' dan tidak dapat diputuskan ulang."
                ),
            )),
        };
    }

    let registration = load_registration_by_id(pool, user_id)
        .await?
        .ok_or_else(|| {
            ApiError::not_found(
                "registration_not_found",
                "Data pendaftaran akun tidak ditemukan.",
            )
        })?;
    let counts = load_counts(pool).await?;

    crate::admin_operations::record_admin_audit(
        pool,
        auth_user.id,
        if next_status == "approved" {
            "registration.approved"
        } else {
            "registration.rejected"
        },
        "user_registration",
        &user_id.to_string(),
        "success",
        serde_json::json!({
            "decision": next_status,
            "has_reason": reason.is_some(),
        }),
    )
    .await;

    Ok(Json(RegistrationDecisionResponse {
        registration: RegistrationRecordView::from(registration),
        counts,
    }))
}
