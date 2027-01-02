use chrono::{DateTime, Utc};
use sqlx::{FromRow, PgPool};
use xcore_domain::access_policy::{
    evaluate_patient_access, evaluate_public_share_token, evaluate_same_clinic_share_eligibility,
    evaluate_study_access, AccessScope, ActorContext, PatientAccessFacts, StudyAccessFacts,
    StudyAction,
};
use xcore_domain::models::ClinicRole;

use crate::auth::AuthenticatedUser;
use crate::error::ApiError;

#[derive(Debug, Clone)]
pub struct ResolvedStudyAccess {
    pub study_id: i64,
    pub owner_dentist_id: Option<i64>,
    pub clinic_id: Option<i64>,
    pub scope: AccessScope,
}

#[derive(Debug, Clone)]
pub struct ResolvedPatientAccess {
    pub patient_id: i64,
    pub owner_user_id: i64,
    pub clinic_id: Option<i64>,
    pub scope: AccessScope,
}

#[derive(Debug, Clone, FromRow)]
pub struct PublicShareRecord {
    pub id: i64,
    pub study_id: i64,
    pub token: String,
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, FromRow)]
struct StudyAccessRow {
    id: i64,
    dentist_id: Option<i64>,
    clinic_id: Option<i64>,
    owner_clinic_id: Option<i64>,
    has_active_direct_share: bool,
    has_editable_direct_share: bool,
    has_active_case_share: bool,
    has_dpjp_assignment: bool,
}

#[derive(Debug, FromRow)]
struct PatientAccessRow {
    id: i64,
    owner_user_id: i64,
    clinic_id: Option<i64>,
}

#[derive(Debug, FromRow)]
struct MemberLookupRow {
    clinic_id: i64,
    role: String,
}

pub fn actor_from_user(user: &AuthenticatedUser) -> ActorContext {
    ActorContext {
        user_id: user.id,
        active_clinic_id: user.active_clinic_id(),
        active_clinic_role: user.active_clinic_role(),
    }
}

pub async fn require_study_access(
    pool: &PgPool,
    user: &AuthenticatedUser,
    study_id: i64,
    action: StudyAction,
) -> Result<ResolvedStudyAccess, ApiError> {
    user.enforce_embed_study(study_id, action)?;
    let row = sqlx::query_as::<_, StudyAccessRow>(
        r#"
        SELECT s.id,
               s.dentist_id,
               s.clinic_id,
               (
                 SELECT m.clinic_id
                 FROM xcore_clinic_members m
                 WHERE m.user_id = s.dentist_id AND m.is_active = TRUE
                 LIMIT 1
               ) AS owner_clinic_id,
               EXISTS (
                 SELECT 1
                 FROM study_dentist_shares ds
                 WHERE ds.study_id = s.id
                   AND ds.recipient_dentist_id = $2
                   AND ds.revoked_at IS NULL
                   AND ds.source = 'direct'
               ) AS has_active_direct_share,
               EXISTS (
                 SELECT 1 FROM study_dentist_shares ds
                 WHERE ds.study_id = s.id AND ds.recipient_dentist_id = $2
                   AND ds.revoked_at IS NULL AND ds.source = 'direct' AND ds.can_edit
               ) AS has_editable_direct_share,
               (
                 EXISTS (
                   SELECT 1
                   FROM study_dentist_shares ds
                   WHERE ds.study_id = s.id
                     AND ds.recipient_dentist_id = $2
                     AND ds.revoked_at IS NULL
                     AND ds.source = 'case_bundle'
                 )
                 OR EXISTS (
                   SELECT 1
                   FROM analysis_case_shares acs
                   INNER JOIN xcore_analysis_case_items ci ON ci.case_id = acs.case_id
                   WHERE ci.study_id = s.id
                     AND acs.recipient_dentist_id = $2
                     AND acs.owner_dentist_id = s.dentist_id
                     AND acs.revoked_at IS NULL
                 )
               ) AS has_active_case_share,
               EXISTS (
                 SELECT 1
                 FROM student_supervisor_approvals ssa
                 WHERE ssa.supervisor_dentist_id = $2
                   AND ssa.student_user_id = s.dentist_id
                   AND (
                     ssa.study_id = s.id
                     OR (
                       ssa.analysis_case_id IS NOT NULL
                       AND EXISTS (
                         SELECT 1
                         FROM xcore_analysis_case_items ci
                         WHERE ci.case_id = ssa.analysis_case_id
                           AND ci.study_id = s.id
                       )
                     )
                     OR (
                       ssa.study_id IS NULL
                       AND ssa.analysis_case_id IS NULL
                       AND ssa.student_user_id = s.dentist_id
                       AND ssa.patient_id IS NOT NULL
                       AND ssa.patient_id = s.patient_id
                     )
                   )
               ) AS has_dpjp_assignment
        FROM imaging_studies s
        WHERE s.id = $1
        "#,
    )
    .bind(study_id)
    .bind(user.id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("study_not_found", "Study not found"))?;

    let mut study_clinic_ids = Vec::new();
    if let Some(cid) = row.clinic_id {
        study_clinic_ids.push(cid);
    }
    if let Some(owner_cid) = row.owner_clinic_id {
        if !study_clinic_ids.contains(&owner_cid) {
            study_clinic_ids.push(owner_cid);
        }
    }

    // Case-only share grants strictly read-only study access; only an owner or an
    // independent direct study share may invoke StudyAction::Annotate.
    if action == StudyAction::Annotate
        && row.dentist_id != Some(user.id)
        && !row.has_editable_direct_share
        && (row.has_active_direct_share || row.has_active_case_share)
    {
        return Err(ApiError::forbidden(
            "case_share_read_only",
            "This share grants read-only study access",
        ));
    }

    let has_active_dentist_share = if action == StudyAction::Annotate {
        row.has_editable_direct_share
    } else {
        row.has_active_direct_share || row.has_active_case_share
    };

    let facts = StudyAccessFacts {
        owner_dentist_id: row.dentist_id,
        study_clinic_ids,
        has_active_dentist_share,
        has_dpjp_assignment: row.has_dpjp_assignment,
    };

    let scope = evaluate_study_access(&actor_from_user(user), &facts, action)?;

    Ok(ResolvedStudyAccess {
        study_id: row.id,
        owner_dentist_id: row.dentist_id,
        clinic_id: row.clinic_id,
        scope,
    })
}

/// Sharing or submitting a case exposes every study inside it, so the grantor must own
/// each one. Read access to a colleague's study is not permission to pass it on.
pub async fn require_case_studies_owned(
    pool: &PgPool,
    case_id: uuid::Uuid,
    grantor_user_id: i64,
) -> Result<(), ApiError> {
    let foreign_studies: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(DISTINCT s.id)
        FROM xcore_analysis_case_items ci
        INNER JOIN imaging_studies s ON s.id = ci.study_id
        WHERE ci.case_id = $1
          AND s.dentist_id IS DISTINCT FROM $2
        "#,
    )
    .bind(case_id)
    .bind(grantor_user_id)
    .fetch_one(pool)
    .await?;

    if foreign_studies > 0 {
        return Err(ApiError::forbidden(
            "case_contains_foreign_study",
            format!(
                "Kasus ini memuat {foreign_studies} studi milik dokter lain. Hanya pemilik studi yang dapat membagikannya."
            ),
        ));
    }
    Ok(())
}

pub async fn require_patient_access(
    pool: &PgPool,
    user: &AuthenticatedUser,
    patient_id: i64,
    write: bool,
) -> Result<ResolvedPatientAccess, ApiError> {
    user.enforce_embed_patient(patient_id, write)?;
    let row = sqlx::query_as::<_, PatientAccessRow>(
        r#"
        SELECT id, owner_user_id, clinic_id
        FROM xcore_patients
        WHERE id = $1
        "#,
    )
    .bind(patient_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("patient_not_found", "Patient not found"))?;

    let scope = evaluate_patient_access(
        &actor_from_user(user),
        &PatientAccessFacts {
            owner_user_id: row.owner_user_id,
            clinic_id: row.clinic_id,
        },
        write,
    )?;

    Ok(ResolvedPatientAccess {
        patient_id: row.id,
        owner_user_id: row.owner_user_id,
        clinic_id: row.clinic_id,
        scope,
    })
}

pub async fn validate_public_share_token(
    pool: &PgPool,
    token: &str,
) -> Result<PublicShareRecord, ApiError> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return Err(ApiError::not_found(
            "share_not_found",
            "Share link not found",
        ));
    }

    // A permanent patient link identifies a challenge, never a viewing session.
    if trimmed.starts_with("p_") {
        use sha2::{Digest, Sha256};
        return sqlx::query_as::<_, PublicShareRecord>(
            "SELECT s.id,s.study_id,s.token,LEAST(s.expires_at,v.expires_at) AS expires_at
             FROM patient_share_sessions v JOIN study_shares s ON s.id=v.share_id
             WHERE v.digest=$1 AND v.expires_at>now() AND s.expires_at>now()
               AND s.patient_pin_mac IS NOT NULL",
        )
        .bind(Sha256::digest(trimmed.as_bytes()).to_vec())
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| {
            ApiError::unauthorized("pin_required", "Masukkan PIN untuk membuka pemeriksaan.")
        });
    }
    let row = sqlx::query_as::<_, PublicShareRecord>(
        r#"
        SELECT id, study_id, token, expires_at
        FROM study_shares
        WHERE token = $1
        "#,
    )
    .bind(trimmed)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("share_not_found", "Share link not found"))?;

    evaluate_public_share_token(row.expires_at, false, Utc::now())?;
    Ok(row)
}

pub async fn require_eligible_share_recipient(
    pool: &PgPool,
    owner: &AuthenticatedUser,
    study_id: i64,
    recipient_user_id: i64,
) -> Result<i64, ApiError> {
    let resolved = require_study_access(pool, owner, study_id, StudyAction::ManageShares).await?;

    let recipient_member = sqlx::query_as::<_, MemberLookupRow>(
        r#"
        SELECT clinic_id, role
        FROM xcore_clinic_members
        WHERE user_id = $1 AND is_active = TRUE
        LIMIT 1
        "#,
    )
    .bind(recipient_user_id)
    .fetch_optional(pool)
    .await?;

    let recipient_ctx = ActorContext {
        user_id: recipient_user_id,
        active_clinic_id: recipient_member.as_ref().map(|m| m.clinic_id),
        active_clinic_role: recipient_member
            .as_ref()
            .and_then(|m| ClinicRole::from_legacy_str(&m.role)),
    };

    let study_clinic_ids = resolved.clinic_id.into_iter().collect::<Vec<_>>();
    let shared_clinic_id = evaluate_same_clinic_share_eligibility(
        &actor_from_user(owner),
        &recipient_ctx,
        &study_clinic_ids,
    )?;

    Ok(shared_clinic_id)
}

/// Centralized explicit positive authorization for study-level implant plans and nerve canal tracing.
/// Access is granted ONLY if the user has valid study read access AND at least one explicit implant grant:
/// - Study owner (`AccessScope::Owner`)
/// - Authorized clinic role / administrator (`AccessScope::ClinicReadOnly`)
/// - Authorized DPJP assignment (`AccessScope::DpjpReadOnly`)
/// - Active independent direct study share (`study_dentist_shares.source = 'direct'`)
/// - Active case share covering the study with `include_implant_plan = TRUE`
pub async fn require_implant_plan_read_access(
    pool: &PgPool,
    user: &AuthenticatedUser,
    study_id: i64,
) -> Result<ResolvedStudyAccess, ApiError> {
    let access = require_study_access(pool, user, study_id, StudyAction::Read).await?;

    let has_clinic_portal_grant = user
        .active_membership
        .as_ref()
        .filter(|m| ClinicRole::is_clinic_portal_authorized(m.role))
        .map(|m| access.clinic_id == Some(m.clinic_id))
        .unwrap_or(false);

    if access.owner_dentist_id == Some(user.id)
        || has_clinic_portal_grant
        || matches!(
            access.scope,
            AccessScope::Owner | AccessScope::ClinicReadOnly | AccessScope::DpjpReadOnly
        )
    {
        return Ok(access);
    }

    let has_explicit_implant_grant: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS (
            SELECT 1
            FROM study_dentist_shares ds
            WHERE ds.study_id = $1
              AND ds.recipient_dentist_id = $2
              AND ds.revoked_at IS NULL
              AND ds.source = 'direct'
        )
        OR EXISTS (
            SELECT 1
            FROM analysis_case_shares acs
            INNER JOIN xcore_analysis_case_items ci ON ci.case_id = acs.case_id
            WHERE ci.study_id = $1
              AND acs.recipient_dentist_id = $2
              AND acs.revoked_at IS NULL
              AND acs.include_implant_plan = TRUE
        )
        OR EXISTS (
            SELECT 1
            FROM student_supervisor_approvals ssa
            INNER JOIN imaging_studies st ON st.id = $1
            WHERE ssa.supervisor_dentist_id = $2
              AND (
                ssa.study_id = st.id
                OR (
                  ssa.analysis_case_id IS NOT NULL
                  AND EXISTS (
                    SELECT 1
                    FROM xcore_analysis_case_items ci
                    WHERE ci.case_id = ssa.analysis_case_id
                      AND ci.study_id = st.id
                  )
                )
                OR (
                  ssa.study_id IS NULL
                  AND ssa.analysis_case_id IS NULL
                  AND ssa.student_user_id = st.dentist_id
                  AND ssa.patient_id IS NOT NULL
                  AND ssa.patient_id = st.patient_id
                )
              )
        )
        "#,
    )
    .bind(study_id)
    .bind(user.id)
    .fetch_one(pool)
    .await?;

    if !has_explicit_implant_grant {
        return Err(ApiError::forbidden(
            "implant_plan_access_denied",
            "Implant plan and nerve tracing are not included in this shared access",
        ));
    }

    Ok(access)
}
