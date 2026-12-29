use argon2::password_hash::rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::extract::{FromRequestParts, State};
use axum::http::header;
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::Json;
use chrono::{Duration, Utc};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;
use xcore_domain::access_policy::StudyAction;
use xcore_domain::models::ClinicRole;

use crate::access_policy::{require_patient_access, require_study_access};
use crate::error::ApiError;
use crate::AppState;

const ACCESS_TOKEN_TTL_HOURS: i64 = 24;
const DEFAULT_EMBED_TOKEN_TTL_SECONDS: i64 = 900;
const MIN_EMBED_TOKEN_TTL_SECONDS: i64 = 60;
const MAX_EMBED_TOKEN_TTL_SECONDS: i64 = 900;
const DEFAULT_FREE_LIMIT_BYTES: i64 = 10_737_418_240;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct EmbedScope {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clinic_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub patient_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_patient_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub study_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub case_id: Option<Uuid>,
    #[serde(default)]
    pub readonly: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JwtClaims {
    pub sub: String,
    pub roles: Vec<String>,
    #[serde(rename = "clinicId")]
    pub clinic_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub embed_scope: Option<EmbedScope>,
    pub iat: usize,
    pub exp: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClinicMembershipView {
    pub id: i64,
    pub clinic_id: i64,
    pub clinic_name: String,
    pub role: ClinicRole,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageQuotaSummary {
    pub plan_code: String,
    pub usage: i64,
    pub limit: i64,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserProfileView {
    pub id: i64,
    pub email: String,
    pub full_name: String,
    pub name: String,
    pub roles: Vec<String>,
    pub title: Option<String>,
    pub specialization: Option<String>,
    pub phone: Option<String>,
    pub avatar_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub str_number: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nidn: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nim: Option<String>,
    pub registration_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegisterPendingResponse {
    #[serde(rename = "pendingApproval")]
    pub pending_approval: bool,
    #[serde(rename = "registrationStatus")]
    pub registration_status: String,
    pub message: String,
    pub user: UserProfileView,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthResponse {
    #[serde(rename = "accessToken")]
    pub access_token: String,
    pub token: String,
    pub user: UserProfileView,
    pub memberships: Vec<ClinicMembershipView>,
    #[serde(rename = "storageQuota")]
    pub storage_quota: StorageQuotaSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeResponse {
    pub user: UserProfileView,
    pub memberships: Vec<ClinicMembershipView>,
    #[serde(rename = "storageQuota")]
    pub storage_quota: StorageQuotaSummary,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub embed_scope: Option<EmbedScope>,
}

#[derive(Debug, Deserialize)]
pub struct EmbedTokenRequest {
    #[serde(default)]
    pub ttl_seconds: Option<i64>,
    #[serde(default)]
    pub clinic_id: Option<i64>,
    #[serde(default)]
    pub patient_id: Option<i64>,
    #[serde(default)]
    pub external_patient_ref: Option<String>,
    #[serde(default)]
    pub study_id: Option<i64>,
    #[serde(default)]
    pub case_id: Option<Uuid>,
    #[serde(default)]
    pub readonly: Option<bool>,
}

#[derive(Debug, Serialize)]
pub struct EmbedTokenResponse {
    pub embed_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
    pub expires_at: String,
    pub scope: EmbedScope,
}

#[derive(Debug, Deserialize)]
pub struct RegisterRequest {
    pub email: String,
    pub password: String,
    #[serde(alias = "name")]
    pub full_name: String,
    #[serde(default, alias = "role", alias = "accountType")]
    pub account_type: Option<String>,
    #[serde(default, alias = "strNumber", alias = "str")]
    pub str_number: Option<String>,
    #[serde(default)]
    pub nidn: Option<String>,
    #[serde(default)]
    pub nim: Option<String>,
    #[serde(default, alias = "privacyAcknowledged")]
    pub privacy_acknowledged: Option<bool>,
    #[serde(default, alias = "privacyPolicyVersion")]
    pub privacy_policy_version: Option<String>,
    #[serde(default, alias = "termsVersion")]
    pub terms_version: Option<String>,
    #[serde(default, alias = "marketingConsent")]
    pub marketing_consent: Option<bool>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub specialization: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default, alias = "clinicName")]
    pub clinic_name: Option<String>,
    #[serde(default, alias = "clinicAddress")]
    pub clinic_address: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
}

#[derive(Debug, Clone)]
pub struct AuthenticatedUser {
    pub id: i64,
    pub email: String,
    pub full_name: String,
    pub roles: Vec<String>,
    pub active_membership: Option<ClinicMembershipView>,
    pub embed_scope: Option<EmbedScope>,
}

impl AuthenticatedUser {
    pub fn active_clinic_id(&self) -> Option<i64> {
        self.embed_scope
            .as_ref()
            .and_then(|s| s.clinic_id)
            .or_else(|| self.active_membership.as_ref().map(|m| m.clinic_id))
    }

    pub fn active_clinic_role(&self) -> Option<ClinicRole> {
        self.active_membership.as_ref().map(|m| m.role)
    }

    pub fn has_role(&self, role: &str) -> bool {
        self.roles.iter().any(|r| r == role)
    }

    pub fn is_embed_readonly(&self) -> bool {
        self.embed_scope
            .as_ref()
            .map(|s| s.readonly)
            .unwrap_or(false)
    }

    pub fn enforce_embed_write(&self) -> Result<(), ApiError> {
        if self.is_embed_readonly() {
            return Err(ApiError::forbidden(
                "embed_readonly",
                "Write operations are not permitted with a read-only embed token",
            ));
        }
        Ok(())
    }

    /// Approvals, supervision and other account-wide workflows have no embed scope,
    /// so an embed token must never reach them.
    pub fn forbid_embed(&self) -> Result<(), ApiError> {
        if self.embed_scope.is_some() {
            return Err(ApiError::forbidden(
                "embed_not_permitted",
                "This action is not available with an embed token",
            ));
        }
        Ok(())
    }

    pub fn enforce_embed_study(&self, study_id: i64, action: StudyAction) -> Result<(), ApiError> {
        let Some(scope) = &self.embed_scope else {
            return Ok(());
        };
        if scope.readonly && action != StudyAction::Read {
            return Err(ApiError::forbidden(
                "embed_readonly",
                "Read-only embed token cannot modify this study",
            ));
        }
        if let Some(scoped_study_id) = scope.study_id {
            if scoped_study_id != study_id {
                return Err(ApiError::forbidden(
                    "embed_scope_mismatch",
                    "Embed token is not authorized for this study",
                ));
            }
        }
        Ok(())
    }

    pub fn enforce_embed_patient(&self, patient_id: i64, write: bool) -> Result<(), ApiError> {
        let Some(scope) = &self.embed_scope else {
            return Ok(());
        };
        if scope.readonly && write {
            return Err(ApiError::forbidden(
                "embed_readonly",
                "Read-only embed token cannot modify patient records",
            ));
        }
        if let Some(scoped_patient_id) = scope.patient_id {
            if scoped_patient_id != patient_id {
                return Err(ApiError::forbidden(
                    "embed_scope_mismatch",
                    "Embed token is not authorized for this patient",
                ));
            }
        }
        Ok(())
    }

    pub fn enforce_embed_case(&self, case_id: Uuid, write: bool) -> Result<(), ApiError> {
        let Some(scope) = &self.embed_scope else {
            return Ok(());
        };
        if scope.readonly && write {
            return Err(ApiError::forbidden(
                "embed_readonly",
                "Read-only embed token cannot modify analysis cases",
            ));
        }
        if let Some(scoped_case_id) = scope.case_id {
            if scoped_case_id != case_id {
                return Err(ApiError::forbidden(
                    "embed_scope_mismatch",
                    "Embed token is not authorized for this analysis case",
                ));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone)]
pub struct OptionalClinicContext(pub Option<ClinicMembershipView>);

#[derive(Debug, FromRow)]
struct UserRow {
    id: i64,
    email: String,
    password_hash: String,
    full_name: String,
    roles: Vec<String>,
    title: Option<String>,
    specialization: Option<String>,
    phone: Option<String>,
    avatar_url: Option<String>,
    str_number: Option<String>,
    nidn: Option<String>,
    nim: Option<String>,
    registration_status: String,
    registration_rejection_reason: Option<String>,
    is_active: bool,
}

#[derive(Debug, FromRow)]
struct MembershipRow {
    id: i64,
    clinic_id: i64,
    clinic_name: String,
    role: String,
    is_active: bool,
}

#[derive(Debug, FromRow)]
struct QuotaRow {
    plan_code: String,
    storage_usage: i64,
    storage_limit: i64,
}

impl From<&UserRow> for UserProfileView {
    fn from(row: &UserRow) -> Self {
        Self {
            id: row.id,
            email: row.email.clone(),
            full_name: row.full_name.clone(),
            name: row.full_name.clone(),
            roles: row.roles.clone(),
            title: row.title.clone(),
            specialization: row.specialization.clone(),
            phone: row.phone.clone(),
            avatar_url: row.avatar_url.clone(),
            str_number: row.str_number.clone(),
            nidn: row.nidn.clone(),
            nim: row.nim.clone(),
            registration_status: row.registration_status.clone(),
        }
    }
}

fn is_valid_email_format(email: &str) -> bool {
    let mut parts = email.split('@');
    let (Some(local), Some(domain), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    if local.is_empty()
        || domain.is_empty()
        || local.chars().any(char::is_whitespace)
        || domain.chars().any(char::is_whitespace)
    {
        return false;
    }
    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2 {
        return false;
    }
    labels.iter().all(|label| {
        !label.is_empty()
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    }) && labels.last().map(|tld| tld.len() >= 2).unwrap_or(false)
}

/// University/academic email check for Indonesian (`*.ac.id`) and international
/// (`*.edu`, `*.edu.<cc>`, `*.ac.<cc>`) campus domains.
pub fn is_campus_email(email: &str) -> bool {
    if !is_valid_email_format(email) {
        return false;
    }
    let Some((_, domain)) = email.split_once('@') else {
        return false;
    };
    let domain = domain.to_ascii_lowercase();
    let labels: Vec<&str> = domain.split('.').collect();
    let n = labels.len();
    if n >= 2 && labels[n - 1] == "edu" {
        return true;
    }
    if n >= 3
        && (labels[n - 2] == "ac" || labels[n - 2] == "edu")
        && labels[n - 1].len() == 2
        && labels[n - 1].chars().all(|c| c.is_ascii_alphabetic())
    {
        return true;
    }
    false
}

fn validate_password_policy(password: &str) -> Result<(), ApiError> {
    let char_count = password.chars().count();
    let has_digit = password.chars().any(|c| c.is_ascii_digit());
    let has_special = password
        .chars()
        .any(|c| !c.is_alphanumeric() && !c.is_whitespace());
    if char_count < 8 || !has_digit || !has_special {
        return Err(ApiError::bad_request(
            "weak_password",
            "Password minimal 8 karakter serta wajib mengandung angka (0-9) dan karakter spesial (mis. !@#$%).",
        ));
    }
    if char_count > 128 {
        return Err(ApiError::bad_request(
            "password_too_long",
            "Password maksimal 128 karakter.",
        ));
    }
    Ok(())
}

fn normalize_identifier(
    raw: Option<&str>,
    code: &'static str,
    label: &str,
    min_len: usize,
    max_len: usize,
) -> Result<Option<String>, ApiError> {
    let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let len = trimmed.chars().count();
    if len < min_len || len > max_len {
        return Err(ApiError::bad_request(
            code,
            format!("{label} harus terdiri dari {min_len} sampai {max_len} karakter."),
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '/' | ' '))
    {
        return Err(ApiError::bad_request(
            code,
            format!(
                "{label} hanya boleh berisi huruf, angka, titik, tanda hubung, atau garis miring."
            ),
        ));
    }
    Ok(Some(trimmed.to_string()))
}

pub async fn ensure_bootstrap_admin(
    pool: &PgPool,
    email: &str,
    password: &str,
    full_name: &str,
) -> Result<(), ApiError> {
    let normalized_email = email.trim().to_lowercase();
    if !is_valid_email_format(&normalized_email) || password.trim().is_empty() {
        return Ok(());
    }
    let existing: Option<(i64, String, Vec<String>)> = sqlx::query_as(
        "SELECT id, password_hash, roles FROM xcore_users WHERE lower(email) = lower($1)",
    )
    .bind(&normalized_email)
    .fetch_optional(pool)
    .await?;

    if let Some((user_id, current_hash, roles)) = existing {
        if roles.iter().any(|r| r == "platform_admin")
            && !verify_password_async(password.to_string(), current_hash.clone()).await
        {
            let password_hash = hash_password_async(password.to_string()).await?;
            sqlx::query(
                r#"
                UPDATE xcore_users
                SET password_hash = $2, is_active = TRUE, registration_status = 'approved'
                WHERE id = $1
                "#,
            )
            .bind(user_id)
            .bind(&password_hash)
            .execute(pool)
            .await?;
        }
        return Ok(());
    }

    let password_hash = hash_password_async(password.to_string()).await?;
    let display_name = if full_name.trim().is_empty() {
        "Admin Serene X-Core"
    } else {
        full_name.trim()
    };

    sqlx::query(
        r#"
        INSERT INTO xcore_users (
            email, password_hash, full_name, roles, is_active, registration_status
        )
        VALUES ($1, $2, $3, ARRAY['platform_admin']::TEXT[], TRUE, 'approved')
        "#,
    )
    .bind(&normalized_email)
    .bind(&password_hash)
    .bind(display_name)
    .execute(pool)
    .await?;

    Ok(())
}

pub fn hash_password(password: &str) -> Result<String, ApiError> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|_| ApiError::internal("Failed to hash password"))
}

pub fn verify_password(password: &str, password_hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(password_hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

/// Offloads CPU/memory-intensive Argon2 password hashing to Tokio's blocking pool
/// so concurrent registrations do not starve async HTTP worker threads.
pub async fn hash_password_async(password: String) -> Result<String, ApiError> {
    tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|_| ApiError::internal("Password hashing worker failed"))?
}

/// Offloads CPU/memory-intensive Argon2 password verification to Tokio's blocking pool
/// so concurrent logins do not starve async HTTP worker threads.
pub async fn verify_password_async(password: String, password_hash: String) -> bool {
    tokio::task::spawn_blocking(move || verify_password(&password, &password_hash))
        .await
        .unwrap_or(false)
}

pub fn sign_access_token(
    secret: &str,
    user_id: i64,
    roles: &[String],
    clinic_id: Option<i64>,
) -> Result<String, ApiError> {
    let now = Utc::now();
    let exp = (now + Duration::hours(ACCESS_TOKEN_TTL_HOURS)).timestamp() as usize;
    let claims = JwtClaims {
        sub: user_id.to_string(),
        roles: roles.to_vec(),
        clinic_id,
        token_type: Some("access".to_string()),
        embed_scope: None,
        iat: now.timestamp() as usize,
        exp,
    };

    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|_| ApiError::internal("Failed to issue access token"))
}

pub fn decode_access_token(secret: &str, token: &str) -> Result<JwtClaims, ApiError> {
    decode::<JwtClaims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::default(),
    )
    .map(|data| data.claims)
    .map_err(|_| ApiError::unauthorized("invalid_token", "Invalid or expired access token"))
}

async fn load_memberships(
    pool: &PgPool,
    user_id: i64,
) -> Result<Vec<ClinicMembershipView>, ApiError> {
    let rows = sqlx::query_as::<_, MembershipRow>(
        r#"
        SELECT m.id, m.clinic_id, c.name AS clinic_name, m.role, m.is_active
        FROM xcore_clinic_members m
        INNER JOIN xcore_clinics c ON c.id = m.clinic_id
        WHERE m.user_id = $1
        ORDER BY m.is_active DESC, m.id ASC
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let role = ClinicRole::from_legacy_str(&row.role)?;
            Some(ClinicMembershipView {
                id: row.id,
                clinic_id: row.clinic_id,
                clinic_name: row.clinic_name,
                role,
                is_active: row.is_active,
            })
        })
        .collect())
}

pub async fn load_storage_quota_summary(
    pool: &PgPool,
    user_id: i64,
) -> Result<StorageQuotaSummary, ApiError> {
    let row = sqlx::query_as::<_, QuotaRow>(
        r#"
        SELECT plan_code, storage_usage, storage_limit
        FROM xcore_storage_quotas
        WHERE user_id = $1
        "#,
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;

    let (plan_code, usage, limit) = match row {
        Some(q) => (q.plan_code, q.storage_usage, q.storage_limit),
        None => ("free".to_string(), 0, DEFAULT_FREE_LIMIT_BYTES),
    };

    let percent = if limit > 0 {
        ((usage as f64 / limit as f64) * 10000.0).round() / 100.0
    } else {
        0.0
    };

    Ok(StorageQuotaSummary {
        plan_code,
        usage,
        limit,
        percent,
    })
}

pub async fn authenticate_token_str(
    state: &AppState,
    token: &str,
) -> Result<AuthenticatedUser, ApiError> {
    let claims = decode_access_token(&state.config.jwt_secret, token)?;
    let user_id: i64 = claims
        .sub
        .parse()
        .map_err(|_| ApiError::unauthorized("invalid_token", "Invalid token subject"))?;

    let pool = state.require_db()?;

    let user = sqlx::query_as::<_, UserRow>(
        r#"
        SELECT id, email, password_hash, full_name, roles, title, specialization,
               phone, avatar_url, str_number, nidn, nim,
               registration_status, registration_rejection_reason, is_active
        FROM xcore_users
        WHERE id = $1
        "#,
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::unauthorized("invalid_token", "Invalid access token"))?;

    if !user.is_active || user.registration_status != "approved" {
        return Err(ApiError::unauthorized(
            "account_inactive",
            "User account is inactive or pending approval",
        ));
    }

    let memberships = load_memberships(pool, user.id).await?;
    let scoped_clinic = claims
        .embed_scope
        .as_ref()
        .and_then(|s| s.clinic_id)
        .or(claims.clinic_id);
    let active_membership = scoped_clinic
        .and_then(|cid| {
            memberships
                .iter()
                .find(|m| m.clinic_id == cid && m.is_active)
                .cloned()
        })
        .or_else(|| memberships.into_iter().find(|m| m.is_active));

    let embed_scope = if claims.token_type.as_deref() == Some("embed") {
        Some(claims.embed_scope.unwrap_or_default())
    } else {
        None
    };

    Ok(AuthenticatedUser {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        roles: user.roles,
        active_membership,
        embed_scope,
    })
}

impl FromRequestParts<AppState> for AuthenticatedUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let auth_header = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| ApiError::unauthorized("token_required", "Access token required"))?;

        let token = auth_header
            .strip_prefix("Bearer ")
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| ApiError::unauthorized("token_required", "Access token required"))?;

        authenticate_token_str(state, token).await
    }
}

impl FromRequestParts<AppState> for OptionalClinicContext {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let user = AuthenticatedUser::from_request_parts(parts, state).await?;
        Ok(OptionalClinicContext(user.active_membership))
    }
}

pub async fn register(
    State(state): State<AppState>,
    Json(payload): Json<RegisterRequest>,
) -> Result<(StatusCode, Json<RegisterPendingResponse>), ApiError> {
    let email = payload.email.trim().to_lowercase();
    let full_name = payload.full_name.trim().to_string();
    let account_type = match payload
        .account_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase)
        .as_deref()
    {
        None | Some("dentist") => "dentist",
        Some("student") => "student",
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_account_type",
                "Jenis akun hanya dapat dipilih antara Dokter Gigi atau Mahasiswa.",
            ));
        }
    };

    if !is_valid_email_format(&email) {
        return Err(ApiError::bad_request(
            "invalid_email",
            "Format alamat email tidak valid.",
        ));
    }
    if full_name.is_empty() {
        return Err(ApiError::bad_request(
            "invalid_full_name",
            "Nama lengkap wajib diisi.",
        ));
    }
    validate_password_policy(&payload.password)?;

    if payload.privacy_acknowledged != Some(true) {
        return Err(ApiError::bad_request(
            "privacy_disclosure_required",
            "Anda harus menyetujui pernyataan keamanan dan privasi data sebelum mendaftar.",
        ));
    }

    let (str_number, nidn, nim) = if account_type == "dentist" {
        let str_val = normalize_identifier(
            payload.str_number.as_deref(),
            "invalid_str_number",
            "Nomor STR",
            5,
            64,
        )?
        .ok_or_else(|| {
            ApiError::bad_request(
                "str_required",
                "Nomor STR wajib diisi untuk pendaftaran dokter gigi.",
            )
        })?;
        let nidn_val =
            normalize_identifier(payload.nidn.as_deref(), "invalid_nidn", "NIDN", 4, 64)?;
        (Some(str_val), nidn_val, None)
    } else {
        if !is_campus_email(&email) {
            return Err(ApiError::bad_request(
                "campus_email_required",
                "Pendaftaran mahasiswa wajib menggunakan email kampus resmi (contoh: @student.univ.ac.id atau @univ.edu).",
            ));
        }
        let nim_val = normalize_identifier(payload.nim.as_deref(), "invalid_nim", "NIM", 4, 64)?
            .ok_or_else(|| {
                ApiError::bad_request(
                    "nim_required",
                    "NIM wajib diisi untuk pendaftaran mahasiswa.",
                )
            })?;
        (None, None, Some(nim_val))
    };

    let clinic_name = if account_type == "dentist" {
        payload
            .clinic_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    } else {
        None
    };

    let pool = state.require_db()?;
    let password_hash = hash_password_async(payload.password.clone()).await?;

    let mut roles = vec![account_type.to_string()];
    if clinic_name.is_some() {
        roles.push("clinic_staff".to_string());
    }

    let mut tx = pool.begin().await?;

    let existing: Option<i64> =
        sqlx::query_scalar("SELECT id FROM xcore_users WHERE lower(email) = lower($1)")
            .bind(&email)
            .fetch_optional(&mut *tx)
            .await?;

    if existing.is_some() {
        return Err(ApiError::conflict(
            "email_already_registered",
            "Email ini sudah terdaftar. Silakan masuk atau gunakan email lain.",
        ));
    }

    let privacy_policy_version = payload
        .privacy_policy_version
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 32)
        .unwrap_or("v0.9-draft")
        .to_string();
    let terms_version = payload
        .terms_version
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 32)
        .unwrap_or("v0.9-draft")
        .to_string();
    let marketing_consent = payload.marketing_consent.unwrap_or(false);

    let user = sqlx::query_as::<_, UserRow>(
        r#"
        INSERT INTO xcore_users (
            email, password_hash, full_name, roles, title, specialization, phone,
            str_number, nidn, nim, is_active, registration_status,
            privacy_acknowledged_at, privacy_policy_version, terms_version,
            marketing_consent, marketing_consent_at
        )
        VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE, 'pending',
            NOW(), $11, $12, $13, CASE WHEN $13 THEN NOW() ELSE NULL END
        )
        RETURNING id, email, password_hash, full_name, roles, title, specialization,
                  phone, avatar_url, str_number, nidn, nim,
                  registration_status, registration_rejection_reason, is_active
        "#,
    )
    .bind(&email)
    .bind(&password_hash)
    .bind(&full_name)
    .bind(&roles)
    .bind(
        payload
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    )
    .bind(
        payload
            .specialization
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    )
    .bind(
        payload
            .phone
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    )
    .bind(&str_number)
    .bind(&nidn)
    .bind(&nim)
    .bind(&privacy_policy_version)
    .bind(&terms_version)
    .bind(marketing_consent)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO xcore_storage_quotas (user_id, plan_code, storage_usage, storage_limit)
        SELECT $1, code, 0, storage_limit_bytes
        FROM xcore_storage_plans
        WHERE code = 'free'
        "#,
    )
    .bind(user.id)
    .execute(&mut *tx)
    .await?;

    if let Some(name) = clinic_name {
        let created_clinic_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO xcore_clinics (name, address, created_by)
            VALUES ($1, $2, $3)
            RETURNING id
            "#,
        )
        .bind(&name)
        .bind(
            payload
                .clinic_address
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty()),
        )
        .bind(user.id)
        .fetch_one(&mut *tx)
        .await?;

        sqlx::query(
            r#"
            INSERT INTO xcore_clinic_members (clinic_id, user_id, role, is_active)
            VALUES ($1, $2, 'clinic_owner', TRUE)
            "#,
        )
        .bind(created_clinic_id)
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(RegisterPendingResponse {
            pending_approval: true,
            registration_status: "pending".to_string(),
            message: "Pendaftaran berhasil dikirim dan sedang menunggu persetujuan admin."
                .to_string(),
            user: UserProfileView::from(&user),
        }),
    ))
}

pub async fn login(
    State(state): State<AppState>,
    Json(payload): Json<LoginRequest>,
) -> Result<Json<AuthResponse>, ApiError> {
    let email = payload.email.trim().to_lowercase();
    if email.is_empty() || payload.password.is_empty() {
        return Err(ApiError::bad_request(
            "credentials_required",
            "Email dan password wajib diisi.",
        ));
    }

    let pool = state.require_db()?;

    let user = sqlx::query_as::<_, UserRow>(
        r#"
        SELECT id, email, password_hash, full_name, roles, title, specialization,
               phone, avatar_url, str_number, nidn, nim,
               registration_status, registration_rejection_reason, is_active
        FROM xcore_users
        WHERE lower(email) = lower($1)
        "#,
    )
    .bind(&email)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| {
        ApiError::unauthorized("invalid_credentials", "Email atau password tidak valid.")
    })?;

    // Verify password before checking registration status so unauthenticated
    // callers cannot enumerate pending/rejected accounts without valid credentials.
    if !verify_password_async(payload.password.clone(), user.password_hash.clone()).await {
        return Err(ApiError::unauthorized(
            "invalid_credentials",
            "Email atau password tidak valid.",
        ));
    }

    match user.registration_status.as_str() {
        "pending" => {
            return Err(ApiError::forbidden(
                "registration_pending",
                "Akun Anda masih menunggu persetujuan admin. Silakan coba masuk kembali setelah disetujui.",
            ));
        }
        "rejected" => {
            let reason_suffix = user
                .registration_rejection_reason
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|r| format!(" Alasan: {r}"))
                .unwrap_or_default();
            return Err(ApiError::forbidden(
                "registration_rejected",
                format!("Pendaftaran akun Anda ditolak oleh admin.{reason_suffix}"),
            ));
        }
        _ => {}
    }

    if !user.is_active {
        return Err(ApiError::forbidden(
            "account_inactive",
            "Akun Anda sedang tidak aktif. Hubungi admin untuk bantuan.",
        ));
    }

    sqlx::query("UPDATE xcore_users SET last_login_at = NOW() WHERE id = $1")
        .bind(user.id)
        .execute(pool)
        .await?;

    let memberships = load_memberships(pool, user.id).await?;
    let clinic_id = memberships
        .iter()
        .find(|m| m.is_active)
        .map(|m| m.clinic_id);
    let storage_quota = load_storage_quota_summary(pool, user.id).await?;
    let token = sign_access_token(&state.config.jwt_secret, user.id, &user.roles, clinic_id)?;

    Ok(Json(AuthResponse {
        access_token: token.clone(),
        token,
        user: UserProfileView::from(&user),
        memberships,
        storage_quota,
    }))
}

pub async fn me(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
) -> Result<Json<MeResponse>, ApiError> {
    let pool = state.require_db()?;

    let user = sqlx::query_as::<_, UserRow>(
        r#"
        SELECT id, email, password_hash, full_name, roles, title, specialization,
               phone, avatar_url, str_number, nidn, nim,
               registration_status, registration_rejection_reason, is_active
        FROM xcore_users
        WHERE id = $1
        "#,
    )
    .bind(auth_user.id)
    .fetch_one(pool)
    .await?;

    let memberships = load_memberships(pool, user.id).await?;
    let storage_quota = load_storage_quota_summary(pool, user.id).await?;

    Ok(Json(MeResponse {
        user: UserProfileView::from(&user),
        memberships,
        storage_quota,
        embed_scope: auth_user.embed_scope,
    }))
}

pub fn sign_embed_token(
    secret: &str,
    user_id: i64,
    roles: &[String],
    scope: EmbedScope,
    ttl_seconds: i64,
) -> Result<(String, chrono::DateTime<Utc>), ApiError> {
    let now = Utc::now();
    let expires_at = now + Duration::seconds(ttl_seconds);
    let claims = JwtClaims {
        sub: user_id.to_string(),
        roles: roles.to_vec(),
        clinic_id: scope.clinic_id,
        token_type: Some("embed".to_string()),
        embed_scope: Some(scope),
        iat: now.timestamp() as usize,
        exp: expires_at.timestamp() as usize,
    };

    let token = encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|_| ApiError::internal("Failed to sign embed token"))?;

    Ok((token, expires_at))
}

pub async fn create_embed_token(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Json(payload): Json<EmbedTokenRequest>,
) -> Result<(StatusCode, Json<EmbedTokenResponse>), ApiError> {
    if auth_user.embed_scope.is_some() {
        return Err(ApiError::forbidden(
            "embed_cannot_mint_embed",
            "An embed token cannot be used to mint another embed token",
        ));
    }

    let pool = state.require_db()?;
    let ttl_seconds = payload
        .ttl_seconds
        .unwrap_or(DEFAULT_EMBED_TOKEN_TTL_SECONDS)
        .clamp(MIN_EMBED_TOKEN_TTL_SECONDS, MAX_EMBED_TOKEN_TTL_SECONDS);

    let memberships = load_memberships(pool, auth_user.id).await?;
    let clinic_id = match payload.clinic_id {
        Some(cid) => {
            if !memberships
                .iter()
                .any(|m| m.clinic_id == cid && m.is_active)
            {
                return Err(ApiError::forbidden(
                    "clinic_membership_required",
                    "User does not belong to the requested clinic",
                ));
            }
            Some(cid)
        }
        None => auth_user.active_clinic_id(),
    };

    let external_ref = payload
        .external_patient_ref
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let patient_id = match payload.patient_id {
        Some(pid) => {
            require_patient_access(pool, &auth_user, pid, false).await?;
            Some(pid)
        }
        None => match external_ref.as_deref() {
            Some(ext) => {
                sqlx::query_scalar::<_, i64>(
                    r#"
                    SELECT id
                    FROM xcore_patients
                    WHERE external_patient_ref = $1
                      AND (owner_user_id = $2 OR ($3::bigint IS NOT NULL AND clinic_id = $3))
                    LIMIT 1
                    "#,
                )
                .bind(ext)
                .bind(auth_user.id)
                .bind(clinic_id)
                .fetch_optional(pool)
                .await?
            }
            None => None,
        },
    };

    if let Some(study_id) = payload.study_id {
        require_study_access(pool, &auth_user, study_id, StudyAction::Read).await?;
    }

    let scope = EmbedScope {
        clinic_id,
        patient_id,
        external_patient_ref: external_ref,
        study_id: payload.study_id,
        case_id: payload.case_id,
        readonly: payload.readonly.unwrap_or(false),
    };

    let (embed_token, expires_at) = sign_embed_token(
        &state.config.jwt_secret,
        auth_user.id,
        &auth_user.roles,
        scope.clone(),
        ttl_seconds,
    )?;

    Ok((
        StatusCode::CREATED,
        Json(EmbedTokenResponse {
            embed_token,
            token_type: "embed",
            expires_in: ttl_seconds,
            expires_at: expires_at.to_rfc3339(),
            scope,
        }),
    ))
}
