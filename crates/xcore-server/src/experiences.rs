use axum::{
    extract::{Path as AxumPath, Query, State},
    http::{header, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::FromRow;
use uuid::Uuid;

use crate::admin_registrations::require_platform_admin;
use crate::auth::AuthenticatedUser;
use crate::{error::ApiError, AppState};

pub const DEFAULT_PUBLICATION_CONSENT_VERSION: &str = "v0.9-draft";

#[derive(Deserialize)]
pub struct Submission {
    #[serde(flatten)]
    experience: Experience,
    email: String,
    #[serde(default, alias = "publicationConsent")]
    publication_consent: bool,
    #[serde(default, alias = "consentVersion")]
    consent_version: Option<String>,
}

#[derive(Deserialize, Serialize, FromRow)]
pub struct Experience {
    pub role: String,
    pub name: String,
    pub story: String,
}

#[derive(Deserialize)]
pub struct WithdrawRequest {
    pub email: String,
    #[serde(alias = "removalReference", alias = "removalCode")]
    pub removal_code: String,
}

#[derive(Deserialize, Default)]
pub struct AdminListExperiencesQuery {
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Deserialize)]
pub struct AdminExperienceDecision {
    pub decision: String,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Serialize, FromRow)]
pub struct AdminExperienceRow {
    pub id: i64,
    pub role: String,
    pub name: String,
    pub story: String,
    pub email: Option<String>,
    pub moderation_status: String,
    pub publication_consent: bool,
    pub publication_consent_at: Option<DateTime<Utc>>,
    pub publication_consent_version: Option<String>,
    pub published_at: Option<DateTime<Utc>>,
    pub reviewed_at: Option<DateTime<Utc>>,
    pub moderation_note: Option<String>,
    pub created_at: DateTime<Utc>,
}

pub fn hash_withdrawal_code(code: &str) -> String {
    hex::encode(Sha256::digest(code.trim().as_bytes()))
}

/// Heuristic guardrail to prevent accidental publication of identifiable patient data
/// (e.g., 16-digit Indonesian NIK or explicit MRN/patient-name tags) in public testimonials.
pub fn contains_suspected_patient_identifier(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    let explicit_markers = [
        "no. rm",
        "no rm",
        "nomor rm",
        "rekam medis:",
        "mrn:",
        "mrn ",
        "nama pasien:",
        "pasien atas nama",
        "nik:",
    ];
    if explicit_markers.iter().any(|m| lower.contains(m)) {
        return true;
    }

    // Detect contiguous 16-digit sequence (Indonesian NIK length) or 10+ digit phone/ID runs
    let mut digit_run = 0usize;
    for ch in text.chars() {
        if ch.is_ascii_digit() {
            digit_run += 1;
            if digit_run >= 10 {
                return true;
            }
        } else {
            digit_run = 0;
        }
    }
    false
}

fn is_valid_email(email: &str) -> bool {
    email.len() <= 254
        && !email.contains(char::is_whitespace)
        && !email.contains(char::is_control)
        && email.split_once('@').is_some_and(|(local, domain)| {
            !local.is_empty()
                && !domain.contains('@')
                && domain.contains('.')
                && domain.split('.').all(|part| !part.is_empty())
        })
}

pub async fn list(
    State(state): State<AppState>,
) -> Result<
    (
        [(header::HeaderName, &'static str); 1],
        Json<Vec<Experience>>,
    ),
    ApiError,
> {
    let stories = sqlx::query_as(
        "SELECT role, name, story FROM xcore_experiences
         WHERE moderation_status = 'approved' AND published_at IS NOT NULL
         ORDER BY published_at DESC, id DESC LIMIT 60",
    )
    .fetch_all(state.require_db()?)
    .await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(stories)))
}

pub async fn create(
    State(state): State<AppState>,
    Json(submission): Json<Submission>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    if !submission.publication_consent {
        return Err(ApiError::bad_request(
            "publication_consent_required",
            "Persetujuan publikasi eksplisit diperlukan sebelum mengirim pengalaman.",
        ));
    }

    let input = submission.experience;
    let email = submission.email.trim().to_ascii_lowercase();
    let name = input.name.trim();
    let story = input.story.trim();

    if !is_valid_email(&email)
        || !matches!(input.role.as_str(), "dentist" | "student")
        || !(2..=80).contains(&name.chars().count())
        || !(1..=500).contains(&story.chars().count())
        || name.contains(char::is_control)
        || story
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return Err(ApiError::bad_request(
            "invalid_experience",
            "Periksa kembali nama, email, peran, dan teks pengalaman Anda.",
        ));
    }

    if contains_suspected_patient_identifier(story) || contains_suspected_patient_identifier(name) {
        return Err(ApiError::bad_request(
            "patient_identifier_not_allowed",
            "Jangan sertakan nama pasien, nomor rekam medis (MRN/RM), NIK, atau nomor telepon pada formulir pengalaman publik.",
        ));
    }

    let consent_version = submission
        .consent_version
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 32)
        .unwrap_or(DEFAULT_PUBLICATION_CONSENT_VERSION);

    let removal_code = format!("EXP-{}", &Uuid::new_v4().simple().to_string()[..12]);
    let token_hash = hash_withdrawal_code(&removal_code);

    sqlx::query(
        r#"
        INSERT INTO xcore_experiences (
            role, name, story, email, published_at,
            moderation_status, publication_consent, publication_consent_at,
            publication_consent_version, withdrawal_token_hash
        )
        VALUES ($1, $2, $3, $4, NULL, 'pending', TRUE, NOW(), $5, $6)
        ON CONFLICT (role, name, story) DO UPDATE
        SET email = EXCLUDED.email,
            moderation_status = CASE
                WHEN xcore_experiences.moderation_status = 'approved' THEN 'approved'
                ELSE 'pending'
            END,
            publication_consent = TRUE,
            publication_consent_at = NOW(),
            publication_consent_version = EXCLUDED.publication_consent_version,
            withdrawal_token_hash = EXCLUDED.withdrawal_token_hash
        "#,
    )
    .bind(input.role)
    .bind(name)
    .bind(story)
    .bind(&email)
    .bind(consent_version)
    .bind(&token_hash)
    .execute(state.require_db()?)
    .await?;

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "status": "pending_review",
            "moderationStatus": "pending",
            "consentVersion": consent_version,
            "removalReference": removal_code,
            "message": "Pengalaman Anda telah diterima dan menunggu peninjauan moderator sebelum ditampilkan di halaman publik. Simpan kode referensi jika suatu saat ingin menarik cerita.",
        })),
    ))
}

pub async fn withdraw(
    State(state): State<AppState>,
    Json(payload): Json<WithdrawRequest>,
) -> Result<Json<Value>, ApiError> {
    let email = payload.email.trim().to_ascii_lowercase();
    let code = payload.removal_code.trim();
    if !is_valid_email(&email) || code.len() < 8 || code.len() > 64 {
        return Err(ApiError::bad_request(
            "invalid_withdrawal_request",
            "Email dan kode referensi penarikan yang valid diperlukan.",
        ));
    }

    let token_hash = hash_withdrawal_code(code);
    let updated: Option<i64> = sqlx::query_scalar(
        r#"
        UPDATE xcore_experiences
        SET moderation_status = 'withdrawn',
            published_at = NULL,
            moderation_note = 'Ditarik oleh pengirim melalui kode referensi.'
        WHERE lower(email) = lower($1)
          AND withdrawal_token_hash = $2
          AND moderation_status <> 'withdrawn'
        RETURNING id
        "#,
    )
    .bind(&email)
    .bind(&token_hash)
    .fetch_optional(state.require_db()?)
    .await?;

    if updated.is_none() {
        return Err(ApiError::not_found(
            "experience_not_found",
            "Cerita tidak ditemukan atau sudah ditarik sebelumnya.",
        ));
    }

    Ok(Json(json!({
        "withdrawn": true,
        "message": "Cerita Anda telah ditarik dan tidak lagi ditampilkan di halaman publik.",
    })))
}

pub async fn admin_list(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Query(query): Query<AdminListExperiencesQuery>,
) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    let status_filter = query
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all");

    let rows = sqlx::query_as::<_, AdminExperienceRow>(
        r#"
        SELECT id, role, name, story, email, moderation_status,
               publication_consent, publication_consent_at, publication_consent_version,
               published_at, reviewed_at, moderation_note, created_at
        FROM xcore_experiences
        WHERE ($1::TEXT IS NULL OR moderation_status = $1)
        ORDER BY created_at DESC, id DESC
        LIMIT 200
        "#,
    )
    .bind(status_filter)
    .fetch_all(state.require_db()?)
    .await?;

    Ok(Json(json!({ "experiences": rows })))
}

pub async fn admin_decide(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(id): AxumPath<i64>,
    Json(payload): Json<AdminExperienceDecision>,
) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    let next_status = match payload.decision.trim().to_ascii_lowercase().as_str() {
        "approve" | "approved" => "approved",
        "reject" | "rejected" => "rejected",
        "withdraw" | "withdrawn" => "withdrawn",
        _ => {
            return Err(ApiError::bad_request(
                "invalid_decision",
                "Keputusan moderasi harus berupa approve, reject, atau withdraw.",
            ));
        }
    };
    let note = payload
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(500).collect::<String>());

    let updated = sqlx::query_as::<_, AdminExperienceRow>(
        r#"
        UPDATE xcore_experiences
        SET moderation_status = $2,
            published_at = CASE WHEN $2 = 'approved' THEN COALESCE(published_at, NOW()) ELSE NULL END,
            reviewed_by = $3,
            reviewed_at = NOW(),
            moderation_note = COALESCE($4, moderation_note)
        WHERE id = $1
        RETURNING id, role, name, story, email, moderation_status,
                  publication_consent, publication_consent_at, publication_consent_version,
                  published_at, reviewed_at, moderation_note, created_at
        "#,
    )
    .bind(id)
    .bind(next_status)
    .bind(user.id)
    .bind(&note)
    .fetch_optional(state.require_db()?)
    .await?
    .ok_or_else(|| ApiError::not_found("experience_not_found", "Pengalaman tidak ditemukan."))?;

    Ok(Json(json!({ "experience": updated })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_suspected_patient_identifiers_in_public_testimonials() {
        assert!(contains_suspected_patient_identifier(
            "Kasus pasien No. RM 12345 sangat terbantu"
        ));
        assert!(contains_suspected_patient_identifier(
            "Pasien NIK 3174011205920001 selesai direncanakan"
        ));
        assert!(contains_suspected_patient_identifier(
            "MRN: 882192 hasil panoramik jelas"
        ));
        assert!(!contains_suspected_patient_identifier(
            "MPR 3D dan perencanaan implan sangat membantu alur klinis harian saya."
        ));
    }

    #[test]
    fn hashes_withdrawal_code_deterministically() {
        let a = hash_withdrawal_code("EXP-abc123456789");
        let b = hash_withdrawal_code("  EXP-abc123456789  ");
        assert_eq!(a, b);
        assert_eq!(a.len(), 64);
    }
}
