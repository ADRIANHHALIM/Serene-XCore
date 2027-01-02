use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;
use xcore_domain::access_policy::StudyAction;
use xcore_domain::models::ClinicRole;

use crate::access_policy::{
    require_case_studies_owned, require_eligible_share_recipient, require_study_access,
    validate_public_share_token,
};
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::studies::{list_clinic_studies_rows, ListStudiesQuery, SeriesRowView};
use crate::AppState;

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct EligibleDentistView {
    pub id: i64,
    pub name: String,
    pub email: String,
    #[serde(rename = "avatarUrl")]
    pub avatar_url: Option<String>,
    pub title: Option<String>,
    pub specialization: Option<String>,
    #[serde(rename = "clinicId")]
    pub clinic_id: i64,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct DentistShareView {
    #[serde(rename = "canEdit")]
    pub can_edit: bool,
    pub id: i64,
    #[serde(rename = "studyId")]
    pub study_id: i64,
    #[serde(rename = "ownerDentistId")]
    pub owner_dentist_id: i64,
    #[serde(rename = "recipientDentistId")]
    pub recipient_dentist_id: i64,
    #[serde(rename = "recipientName")]
    pub recipient_name: String,
    #[serde(rename = "recipientEmail")]
    pub recipient_email: String,
    #[serde(rename = "revokedAt")]
    pub revoked_at: Option<DateTime<Utc>>,
    #[serde(rename = "createdAt")]
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct PublicShareView {
    pub id: i64,
    #[serde(rename = "studyId")]
    pub study_id: i64,
    pub token: String,
    #[serde(rename = "pinProtected")]
    pub pin_protected: bool,
    #[serde(rename = "expiresAt")]
    pub expires_at: DateTime<Utc>,
    #[serde(rename = "createdAt")]
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateDentistShareRequest {
    #[serde(default, rename = "canEdit")]
    pub can_edit: bool,
    #[serde(default, rename = "recipientDentistId", alias = "recipient_dentist_id")]
    pub recipient_dentist_id: Option<i64>,
    #[serde(default)]
    pub email: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCaseShareRequest {
    #[serde(default, alias = "recipient_dentist_id")]
    pub recipient_dentist_id: Option<i64>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default = "default_true", alias = "include_implant_plan")]
    pub include_implant_plan: bool,
    #[serde(default = "default_true", alias = "include_reports")]
    pub include_reports: bool,
    #[serde(default)]
    pub note: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct CaseShareView {
    pub id: i64,
    pub case_id: Uuid,
    pub owner_dentist_id: i64,
    pub recipient_dentist_id: i64,
    pub recipient_name: String,
    pub recipient_email: String,
    pub include_implant_plan: bool,
    pub include_reports: bool,
    pub note: Option<String>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreatePublicShareRequest {
    #[serde(default)]
    pub patient: bool,
    #[serde(default, alias = "expiresInHours")]
    pub expires_in_hours: Option<i64>,
    #[serde(default, alias = "expiresAt")]
    pub expires_at: Option<DateTime<Utc>>,
}

#[derive(Debug, FromRow)]
struct SharedStudyRow {
    id: i64,
    study_date: chrono::NaiveDate,
    description: Option<String>,
    modality: String,
    folder_name: String,
    original_name: Option<String>,
    status: String,
    metadata: Value,
    created_at: DateTime<Utc>,
}

pub async fn get_eligible_dentists(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let access = require_study_access(pool, &user, study_id, StudyAction::ManageShares).await?;

    let owner_clinic_id = user.active_clinic_id().ok_or_else(|| {
        ApiError::forbidden(
            "clinic_membership_required",
            "Only active clinic dentists can share X-Core studies with same-clinic dentists",
        )
    })?;

    if let Some(study_cid) = access.clinic_id {
        if study_cid != owner_clinic_id {
            return Err(ApiError::forbidden(
                "study_clinic_mismatch",
                "Study is not scoped to your active clinic",
            ));
        }
    }

    let dentists = sqlx::query_as::<_, EligibleDentistView>(
        r#"
        SELECT u.id, u.full_name AS name, u.email, u.avatar_url,
               u.title, u.specialization, m.clinic_id
        FROM xcore_clinic_members m
        INNER JOIN xcore_users u ON u.id = m.user_id
        WHERE m.clinic_id = $1
          AND m.is_active = TRUE
          AND u.is_active = TRUE
          AND u.id <> $2
        ORDER BY u.full_name ASC, u.id ASC
        "#,
    )
    .bind(owner_clinic_id)
    .bind(user.id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "dentists": dentists })))
}

async fn resolve_dentist_recipient_by_email(
    pool: &sqlx::PgPool,
    owner_user_id: i64,
    email: &str,
) -> Result<i64, ApiError> {
    let trimmed = email.trim();
    if trimmed.is_empty() || !trimmed.contains('@') {
        return Err(ApiError::bad_request(
            "invalid_email",
            "A valid dentist email address is required",
        ));
    }

    let recipient_id: Option<i64> = sqlx::query_scalar(
        r#"
        SELECT id
        FROM xcore_users
        WHERE LOWER(email) = LOWER($1)
          AND is_active = TRUE
          AND 'dentist' = ANY(roles)
        LIMIT 1
        "#,
    )
    .bind(trimmed)
    .fetch_optional(pool)
    .await?;

    let Some(id) = recipient_id else {
        return Err(ApiError::not_found(
            "recipient_not_found",
            "No active registered dentist found for that email address",
        ));
    };

    if id == owner_user_id {
        return Err(ApiError::bad_request(
            "cannot_share_with_self",
            "You cannot share with yourself",
        ));
    }

    Ok(id)
}

pub async fn create_dentist_share(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Json(payload): Json<CreateDentistShareRequest>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;

    let recipient_id = if let Some(id) = payload.recipient_dentist_id {
        require_eligible_share_recipient(pool, &user, study_id, id).await?;
        id
    } else if let Some(email) = payload.email.as_deref() {
        require_study_access(pool, &user, study_id, StudyAction::ManageShares).await?;
        resolve_dentist_recipient_by_email(pool, user.id, email).await?
    } else {
        return Err(ApiError::bad_request(
            "recipient_required",
            "Either recipientDentistId or email is required",
        ));
    };

    let share = sqlx::query_as::<_, DentistShareView>(
        r#"
        WITH upserted AS (
            INSERT INTO study_dentist_shares (
                study_id, owner_dentist_id, recipient_dentist_id, created_by, source, revoked_at, can_edit
            )
            VALUES ($1, $2, $3, $2, 'direct', NULL, $4)
            ON CONFLICT (study_id, recipient_dentist_id) DO UPDATE SET
                owner_dentist_id = EXCLUDED.owner_dentist_id,
                created_by = EXCLUDED.created_by,
                source = 'direct',
                can_edit = EXCLUDED.can_edit,
                revoked_at = NULL
            RETURNING id, study_id, owner_dentist_id, recipient_dentist_id, revoked_at, created_at, can_edit
        )
        SELECT up.id, up.study_id, up.owner_dentist_id, up.recipient_dentist_id,
               u.full_name AS recipient_name, u.email AS recipient_email,
               up.revoked_at, up.created_at, up.can_edit
        FROM upserted up
        INNER JOIN xcore_users u ON u.id = up.recipient_dentist_id
        "#,
    )
    .bind(study_id)
    .bind(user.id)
    .bind(recipient_id)
    .bind(payload.can_edit)
    .fetch_one(pool)
    .await?;

    Ok(Json(json!({ "share": share })))
}

pub async fn create_case_share(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(case_id): AxumPath<Uuid>,
    Json(payload): Json<CreateCaseShareRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let pool = state.require_db()?;
    let header = crate::analysis_cases::load_case_header(pool, case_id).await?;
    crate::analysis_cases::check_case_access(&user, &header, true)?;
    require_case_studies_owned(pool, case_id, user.id).await?;

    let recipient_id = if let Some(id) = payload.recipient_dentist_id {
        if id == user.id {
            return Err(ApiError::bad_request(
                "cannot_share_with_self",
                "You cannot share a case with yourself",
            ));
        }
        let exists: Option<i64> = sqlx::query_scalar(
            "SELECT id FROM xcore_users WHERE id = $1 AND is_active = TRUE AND 'dentist' = ANY(roles)",
        )
        .bind(id)
        .fetch_optional(pool)
        .await?;
        if exists.is_none() {
            return Err(ApiError::not_found(
                "recipient_not_found",
                "Recipient must be an active dentist",
            ));
        }
        id
    } else if let Some(email) = payload.email.as_deref() {
        resolve_dentist_recipient_by_email(pool, user.id, email).await?
    } else {
        return Err(ApiError::bad_request(
            "recipient_required",
            "Either recipientDentistId or email is required",
        ));
    };

    let note = payload
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let mut tx = pool.begin().await?;

    let share = sqlx::query_as::<_, CaseShareView>(
        r#"
        WITH upserted AS (
            INSERT INTO analysis_case_shares (
                case_id, owner_dentist_id, recipient_dentist_id, created_by,
                include_implant_plan, include_reports, note, revoked_at
            )
            VALUES ($1, $2, $3, $2, $4, $5, $6, NULL)
            ON CONFLICT (case_id, recipient_dentist_id) DO UPDATE SET
                include_implant_plan = EXCLUDED.include_implant_plan,
                include_reports = EXCLUDED.include_reports,
                note = EXCLUDED.note,
                revoked_at = NULL
            RETURNING id, case_id, owner_dentist_id, recipient_dentist_id,
                      include_implant_plan, include_reports, note, revoked_at, created_at
        )
        SELECT up.id, up.case_id, up.owner_dentist_id, up.recipient_dentist_id,
               u.full_name AS recipient_name, u.email AS recipient_email,
               up.include_implant_plan, up.include_reports, up.note, up.revoked_at, up.created_at
        FROM upserted up
        INNER JOIN xcore_users u ON u.id = up.recipient_dentist_id
        "#,
    )
    .bind(case_id)
    .bind(user.id)
    .bind(recipient_id)
    .bind(payload.include_implant_plan)
    .bind(payload.include_reports)
    .bind(&note)
    .fetch_one(&mut *tx)
    .await?;

    // Bundle all referenced studies in the case so recipient gets DICOM/CBCT + implant plan + nerve tracing.
    let study_ids: Vec<i64> = sqlx::query_scalar(
        "SELECT DISTINCT study_id FROM xcore_analysis_case_items WHERE case_id = $1",
    )
    .bind(case_id)
    .fetch_all(&mut *tx)
    .await?;

    for sid in &study_ids {
        sqlx::query(
            r#"
            INSERT INTO study_dentist_shares (
                study_id, owner_dentist_id, recipient_dentist_id, created_by, source, revoked_at
            )
            VALUES ($1, $2, $3, $2, 'case_bundle', NULL)
            ON CONFLICT (study_id, recipient_dentist_id) DO UPDATE SET
                source = CASE
                    WHEN study_dentist_shares.revoked_at IS NULL AND study_dentist_shares.source = 'direct' THEN 'direct'
                    ELSE 'case_bundle'
                END,
                revoked_at = NULL
            "#,
        )
        .bind(sid)
        .bind(user.id)
        .bind(recipient_id)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "share": share,
            "bundledStudyIds": study_ids
        })),
    ))
}

pub async fn list_case_shares(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(case_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let header = crate::analysis_cases::load_case_header(pool, case_id).await?;
    crate::analysis_cases::check_case_access(&user, &header, true)?;

    let shares = sqlx::query_as::<_, CaseShareView>(
        r#"
        SELECT s.id, s.case_id, s.owner_dentist_id, s.recipient_dentist_id,
               u.full_name AS recipient_name, u.email AS recipient_email,
               s.include_implant_plan, s.include_reports, s.note, s.revoked_at, s.created_at
        FROM analysis_case_shares s
        INNER JOIN xcore_users u ON u.id = s.recipient_dentist_id
        WHERE s.case_id = $1 AND s.revoked_at IS NULL
        ORDER BY s.created_at DESC
        "#,
    )
    .bind(case_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "shares": shares })))
}

pub async fn revoke_case_share(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath((case_id, recipient_id)): AxumPath<(Uuid, i64)>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let header = crate::analysis_cases::load_case_header(pool, case_id).await?;
    crate::analysis_cases::check_case_access(&user, &header, true)?;

    let mut tx = pool.begin().await?;

    let revoked: Option<i64> = sqlx::query_scalar(
        r#"
        UPDATE analysis_case_shares
        SET revoked_at = NOW()
        WHERE case_id = $1 AND recipient_dentist_id = $2 AND revoked_at IS NULL
        RETURNING id
        "#,
    )
    .bind(case_id)
    .bind(recipient_id)
    .fetch_optional(&mut *tx)
    .await?;

    if revoked.is_none() {
        return Err(ApiError::not_found(
            "case_share_not_found",
            "Active case share not found",
        ));
    }

    // Revoke ONLY case_bundle-sourced study shares for studies not covered by another active case share.
    // Independent direct study shares (source = 'direct') are strictly preserved.
    sqlx::query(
        r#"
        UPDATE study_dentist_shares sds
        SET revoked_at = NOW()
        WHERE sds.recipient_dentist_id = $2
          AND sds.owner_dentist_id = $3
          AND sds.source = 'case_bundle'
          AND sds.revoked_at IS NULL
          AND sds.study_id IN (
            SELECT DISTINCT study_id FROM xcore_analysis_case_items WHERE case_id = $1
          )
          AND NOT EXISTS (
            SELECT 1
            FROM analysis_case_shares other_acs
            INNER JOIN xcore_analysis_case_items other_ci ON other_ci.case_id = other_acs.case_id
            WHERE other_acs.recipient_dentist_id = $2
              AND other_acs.revoked_at IS NULL
              AND other_ci.study_id = sds.study_id
          )
        "#,
    )
    .bind(case_id)
    .bind(recipient_id)
    .bind(user.id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    // Report which overlapping studies remain accessible via independent direct shares or other active cases
    let remaining_direct_studies: Vec<(i64, bool)> = sqlx::query_as(
        r#"
        SELECT DISTINCT sds.study_id, sds.can_edit
        FROM study_dentist_shares sds
        INNER JOIN xcore_analysis_case_items ci ON ci.study_id = sds.study_id
        WHERE ci.case_id = $1
          AND sds.recipient_dentist_id = $2
          AND sds.source = 'direct'
          AND sds.revoked_at IS NULL
        ORDER BY sds.study_id
        "#,
    )
    .bind(case_id)
    .bind(recipient_id)
    .fetch_all(pool)
    .await?;

    let remaining_other_case_titles: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT DISTINCT other_c.title
        FROM analysis_case_shares other_acs
        INNER JOIN xcore_analysis_cases other_c ON other_c.id = other_acs.case_id
        INNER JOIN xcore_analysis_case_items other_ci ON other_ci.case_id = other_acs.case_id
        WHERE other_acs.case_id <> $1
          AND other_acs.recipient_dentist_id = $2
          AND other_acs.revoked_at IS NULL
          AND other_ci.study_id IN (
            SELECT DISTINCT study_id FROM xcore_analysis_case_items WHERE case_id = $1
          )
        ORDER BY other_c.title
        "#,
    )
    .bind(case_id)
    .bind(recipient_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({
        "revoked": true,
        "recipientDentistId": recipient_id,
        "remainingDirectShares": remaining_direct_studies
            .into_iter()
            .map(|(study_id, can_edit)| json!({ "studyId": study_id, "canEdit": can_edit }))
            .collect::<Vec<_>>(),
        "remainingOtherCaseTitles": remaining_other_case_titles,
        "downloadNotice": "Pencabutan menghentikan akses berikutnya melalui aplikasi. Berkas atau PDF yang sebelumnya telah diunduh atau disalin tidak dapat ditarik dari perangkat penerima.",
    })))
}

pub async fn list_recent_share_recipients(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::ManageShares).await?;

    let recipients = sqlx::query_as::<_, (i64, String, String)>(
        r#"
        SELECT u.id, u.full_name, u.email
        FROM study_dentist_shares s
        JOIN xcore_users u ON u.id = s.recipient_dentist_id
        WHERE s.owner_dentist_id = $1 AND s.source = 'direct'
          AND u.is_active AND 'dentist' = ANY(u.roles) AND u.id <> $1
        GROUP BY u.id, u.full_name, u.email
        ORDER BY MAX(s.created_at) DESC, u.id
        LIMIT 30
        "#,
    )
    .bind(user.id)
    .fetch_all(pool)
    .await?;

    let active = sqlx::query_as::<_, (i64, String, bool)>(
        r#"
        SELECT s.recipient_dentist_id, u.email, s.can_edit
        FROM study_dentist_shares s
        JOIN xcore_users u ON u.id = s.recipient_dentist_id
        WHERE s.study_id = $1 AND s.owner_dentist_id = $2
          AND s.source = 'direct' AND s.revoked_at IS NULL
        "#,
    )
    .bind(study_id)
    .bind(user.id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({
        "dentists": recipients.into_iter().map(|(id, name, email)|
            json!({ "id": id, "name": name, "email": email })).collect::<Vec<_>>(),
        "activeGrants": active.into_iter().map(|(recipient_id, email, can_edit)|
            json!({ "recipientDentistId": recipient_id, "email": email, "canEdit": can_edit })).collect::<Vec<_>>(),
    })))
}

pub async fn list_dentist_shares(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::ManageShares).await?;

    let shares = sqlx::query_as::<_, DentistShareView>(
        r#"
        SELECT s.id, s.study_id, s.owner_dentist_id, s.recipient_dentist_id,
               u.full_name AS recipient_name, u.email AS recipient_email,
               s.revoked_at, s.created_at, s.can_edit
        FROM study_dentist_shares s
        INNER JOIN xcore_users u ON u.id = s.recipient_dentist_id
        WHERE s.study_id = $1 AND s.revoked_at IS NULL
        ORDER BY s.created_at DESC
        "#,
    )
    .bind(study_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "shares": shares })))
}

pub async fn revoke_dentist_share(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath((study_id, recipient_id)): AxumPath<(i64, i64)>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::ManageShares).await?;

    let revoked: Option<i64> = sqlx::query_scalar(
        r#"
        UPDATE study_dentist_shares
        SET revoked_at = NOW()
        WHERE study_id = $1 AND recipient_dentist_id = $2 AND revoked_at IS NULL
        RETURNING id
        "#,
    )
    .bind(study_id)
    .bind(recipient_id)
    .fetch_optional(pool)
    .await?;

    if revoked.is_none() {
        return Err(ApiError::not_found(
            "share_not_found",
            "Active dentist share not found",
        ));
    }

    // The owner may still be sharing this study through a case of their own.
    let shared_by_case_titles: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT DISTINCT c.title
        FROM analysis_case_shares acs
        INNER JOIN xcore_analysis_cases c ON c.id = acs.case_id
        INNER JOIN xcore_analysis_case_items ci ON ci.case_id = acs.case_id
        INNER JOIN imaging_studies s ON s.id = ci.study_id
        WHERE ci.study_id = $1
          AND acs.recipient_dentist_id = $2
          AND acs.owner_dentist_id = s.dentist_id
          AND acs.revoked_at IS NULL
        ORDER BY c.title
        "#,
    )
    .bind(study_id)
    .bind(recipient_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({
        "revoked": true,
        "recipientDentistId": recipient_id,
        "stillSharedByCases": shared_by_case_titles,
        "downloadNotice": "Pencabutan menghentikan akses berikutnya melalui aplikasi. Berkas atau gambar yang sebelumnya telah diunduh atau disalin tidak dapat ditarik dari perangkat penerima.",
    })))
}

fn require_link_owner(user: &AuthenticatedUser) -> Result<(), ApiError> {
    user.forbid_embed()?;
    if !user.has_role("dentist") || user.has_role("student") {
        return Err(ApiError::forbidden(
            "dentist_required",
            "Tautan hanya dapat dikelola dokter pemilik studi.",
        ));
    }
    Ok(())
}

fn pin_mac(secret: &str, token: &str, pin: &str) -> hmac::Hmac<sha2::Sha256> {
    use hmac::Mac;
    let mut mac =
        hmac::Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).expect("valid HMAC key");
    mac.update(b"xcore-patient-pin-v1:");
    mac.update(token.as_bytes());
    mac.update(pin.as_bytes());
    mac
}

#[derive(Deserialize)]
pub struct PatientChallenge {
    token: String,
    pin: String,
}

pub async fn unlock_patient_share(
    State(state): State<AppState>,
    Json(body): Json<PatientChallenge>,
) -> Result<Json<Value>, ApiError> {
    use hmac::Mac;
    use sha2::{Digest, Sha256};
    let invalid = || ApiError::unauthorized("invalid_pin", "PIN salah atau tautan tidak berlaku.");
    let locked = || ApiError {
        status: StatusCode::TOO_MANY_REQUESTS,
        code: "pin_locked",
        message: "Terlalu banyak percobaan. Coba lagi dalam 15 menit.".into(),
        details: None,
    };
    if !body.token.starts_with("p_")
        || body.token.len() != 66
        || body.pin.len() != 6
        || !body.pin.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(invalid());
    }
    let mut tx = state.require_db()?.begin().await?;
    let (id,expected,until):(i64,Vec<u8>,Option<DateTime<Utc>>)=sqlx::query_as(
      "SELECT id,patient_pin_mac,pin_locked_until FROM study_shares WHERE token=$1 AND patient_pin_mac IS NOT NULL AND expires_at>now() FOR UPDATE")
       .bind(&body.token).fetch_optional(&mut *tx).await?.ok_or_else(invalid)?;
    if until.is_some_and(|t| t > Utc::now()) {
        return Err(locked());
    }
    if pin_mac(&state.config.jwt_secret, &body.token, &body.pin)
        .verify_slice(&expected)
        .is_err()
    {
        let limited: bool = sqlx::query_scalar(
            "UPDATE study_shares SET
         pin_locked_until=CASE WHEN pin_failures>=4 THEN now()+interval '15 minutes' END,
         pin_failures=(pin_failures+1)%5 WHERE id=$1 RETURNING pin_locked_until IS NOT NULL",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        return Err(if limited { locked() } else { invalid() });
    }
    sqlx::query("UPDATE study_shares SET pin_failures=0,pin_locked_until=NULL WHERE id=$1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM patient_share_sessions WHERE expires_at<=now()")
        .execute(&mut *tx)
        .await?;
    let session = format!("p_s{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    sqlx::query("INSERT INTO patient_share_sessions(digest,share_id,expires_at) VALUES($1,$2,now()+interval '30 minutes')")
      .bind(Sha256::digest(session.as_bytes()).to_vec()).bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(json!({"session":session})))
}

pub async fn create_public_share(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Json(payload): Json<CreatePublicShareRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    require_link_owner(&user)?;
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::ManageShares).await?;

    let now = Utc::now();
    let expires_at = match payload.expires_at {
        Some(ts) => {
            if ts <= now {
                return Err(ApiError::bad_request(
                    "invalid_expiration",
                    "expires_at must be in the future",
                ));
            }
            ts
        }
        None => {
            let hours = payload.expires_in_hours.unwrap_or(72).clamp(1, 720);
            now + Duration::hours(hours)
        }
    };

    if expires_at > now + Duration::days(30) {
        return Err(ApiError::bad_request(
            "invalid_expiration",
            "Maksimal 30 hari.",
        ));
    }
    // Existing public links never acquire access to findings.
    let prefix = if payload.patient { "p_" } else { "" };
    let token = format!(
        "{prefix}{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    );

    use hmac::Mac;
    let pin = payload
        .patient
        .then(|| format!("{:06}", Uuid::new_v4().as_u128() % 1_000_000));
    let mac = pin.as_ref().map(|p| {
        pin_mac(&state.config.jwt_secret, &token, p)
            .finalize()
            .into_bytes()
            .to_vec()
    });
    let share = sqlx::query_as::<_, PublicShareView>(
        r#"
        INSERT INTO study_shares (study_id, token, expires_at, patient_pin_mac)
        VALUES ($1, $2, $3, $4)
        RETURNING id, study_id, token, expires_at, created_at, patient_pin_mac IS NOT NULL AS pin_protected
        "#,
    )
    .bind(study_id)
    .bind(&token)
    .bind(expires_at)
    .bind(mac)
    .fetch_one(pool)
    .await?;

    if let Some(pin) = pin {
        return Ok((StatusCode::CREATED, Json(json!({"share":share,"pin":pin}))));
    }
    Ok((StatusCode::CREATED, Json(json!({ "share": share }))))
}

pub async fn list_public_shares(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
) -> Result<Json<Value>, ApiError> {
    require_link_owner(&user)?;
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::ManageShares).await?;

    let shares = sqlx::query_as::<_, PublicShareView>(
        r#"
        SELECT id, study_id, token, expires_at, created_at, patient_pin_mac IS NOT NULL AS pin_protected
        FROM study_shares
        WHERE study_id = $1
        ORDER BY created_at DESC
        "#,
    )
    .bind(study_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "shares": shares })))
}

pub async fn revoke_public_share(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath((study_id, share_id)): AxumPath<(i64, i64)>,
) -> Result<Json<Value>, ApiError> {
    require_link_owner(&user)?;
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::ManageShares).await?;

    let deleted: Option<i64> =
        sqlx::query_scalar("DELETE FROM study_shares WHERE id = $1 AND study_id = $2 RETURNING id")
            .bind(share_id)
            .bind(study_id)
            .fetch_optional(pool)
            .await?;

    if deleted.is_none() {
        return Err(ApiError::not_found(
            "share_not_found",
            "Public share link not found",
        ));
    }

    Ok(Json(json!({ "revoked": true, "id": share_id })))
}

pub async fn validate_public_share(
    State(state): State<AppState>,
    AxumPath(token): AxumPath<String>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let share = validate_public_share_token(pool, &token).await?;
    Ok(Json(json!({
        "valid": true,
        "studyId": share.study_id,
        "expiresAt": share.expires_at,
    })))
}

pub async fn get_public_shared_study(
    State(state): State<AppState>,
    AxumPath(token): AxumPath<String>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let share = validate_public_share_token(pool, &token).await?;

    if share.token.starts_with("p_") {
        // Publish saved marks and their visible labels only. Exclude staff discussions,
        // reviewer comments, history, report drafts and raw study metadata.
        let records: Vec<Value> = sqlx::query_scalar(
            r#"SELECT jsonb_build_object(
               'id', a.id, 'series_uid', a.series_uid, 'viewer_type', a.viewer_type,
               'source_instance_key', a.source_instance_key, 'image_index', a.image_index,
               'slice_axis', a.slice_axis, 'slice_index', a.slice_index,
               'type', a.type, 'coordinates', a.coordinates, 'label', a.label, 'color', a.color,
               'metadata', COALESCE((SELECT jsonb_object_agg(key,value) FROM jsonb_each(a.metadata)
                  WHERE key IN ('record_schema','measurement_kind','measurement_source_id','axis',
                  'slice_axes','slice_index','source_width','source_height','brush_width_px',
                  'brush_width_mm','joint','edge_checked','outlines','colour','midline_mm',
                  'summary','clinical_record_type','finding_type','unit','dimensions','spacing',
                  'tooth_number','condition_code','pixel_spacing_mm','calibration_method')), '{}'::jsonb))
             FROM study_annotations a JOIN imaging_studies s ON s.id=a.study_id
             WHERE a.study_id=$1 AND a.created_by=s.dentist_id AND a.review_status <> 'rejected'
             ORDER BY a.created_at,a.id"#)
            .bind(share.study_id).fetch_all(pool).await?;
        return Ok(Json(json!({"study":{"id":share.study_id,"readOnly":true},
            "expiresAt":share.expires_at,"patient":true,"records":records})));
    }

    let study = sqlx::query_as::<_, SharedStudyRow>(
        r#"
        SELECT id, study_date, description, modality, folder_name, original_name,
               status, COALESCE(metadata, '{}'::jsonb) AS metadata, created_at
        FROM imaging_studies
        WHERE id = $1
        "#,
    )
    .bind(share.study_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("study_not_found", "Study not found"))?;

    let series = sqlx::query_as::<_, SeriesRowView>(
        r#"
        SELECT id, study_id, series_number, modality, description, body_part,
               slice_thickness, pixel_spacing, num_slices, folder_path,
               preview_image_url, created_at
        FROM imaging_series
        WHERE study_id = $1
        ORDER BY series_number ASC NULLS LAST, id ASC
        "#,
    )
    .bind(study.id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({
        "study": {
            "id": study.id,
            "studyDate": study.study_date,
            "description": study.description,
            "modality": study.modality,
            "folderName": study.folder_name,
            "originalName": study.original_name,
            "status": study.status,
            "metadata": study.metadata,
            "createdAt": study.created_at,
            "series": series,
            "xcoreAccessScope": "public",
            "readOnly": true,
        },
        "expiresAt": share.expires_at,
    })))
}

pub async fn get_clinic_studies(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Query(query): Query<ListStudiesQuery>,
) -> Result<Json<Value>, ApiError> {
    let membership = user.active_membership.as_ref().ok_or_else(|| {
        ApiError::forbidden(
            "clinic_access_required",
            "X-Core clinic access requires an authorized active clinical role",
        )
    })?;

    if !ClinicRole::is_clinic_portal_authorized(membership.role) {
        return Err(ApiError::forbidden(
            "clinic_role_unauthorized",
            "X-Core clinic access requires clinic_owner, clinical_director, authorized_clinic_doctor, or clinic_admin_xcore role",
        ));
    }

    let pool = state.require_db()?;
    let studies =
        list_clinic_studies_rows(pool, membership.clinic_id, user.id, query.q.as_deref()).await?;

    Ok(Json(json!(studies)))
}
