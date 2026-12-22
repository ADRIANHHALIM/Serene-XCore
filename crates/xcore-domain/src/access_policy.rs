use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::error::DomainError;
use crate::models::ClinicRole;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccessScope {
    Owner,
    SharedWithMe,
    DpjpReadOnly,
    ClinicReadOnly,
    PublicToken,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StudyAction {
    Read,
    Annotate,
    Write,
    ManageShares,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActorContext {
    pub user_id: i64,
    pub active_clinic_id: Option<i64>,
    pub active_clinic_role: Option<ClinicRole>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StudyAccessFacts {
    pub owner_dentist_id: Option<i64>,
    pub study_clinic_ids: Vec<i64>,
    pub has_active_dentist_share: bool,
    pub has_dpjp_assignment: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PatientAccessFacts {
    pub owner_user_id: i64,
    pub clinic_id: Option<i64>,
}

pub fn evaluate_study_access(
    actor: &ActorContext,
    facts: &StudyAccessFacts,
    action: StudyAction,
) -> Result<AccessScope, DomainError> {
    if facts.owner_dentist_id == Some(actor.user_id) {
        return Ok(AccessScope::Owner);
    }

    if facts.has_active_dentist_share {
        return match action {
            StudyAction::Read | StudyAction::Annotate => Ok(AccessScope::SharedWithMe),
            StudyAction::Write | StudyAction::ManageShares | StudyAction::Delete => {
                Err(DomainError {
                    code: "study_owner_required",
                    status: 403,
                    message: "Only the study owner can modify, share, or delete this study"
                        .to_string(),
                    details: Vec::new(),
                })
            }
        };
    }

    if facts.has_dpjp_assignment {
        return match action {
            StudyAction::Read => Ok(AccessScope::DpjpReadOnly),
            StudyAction::Annotate
            | StudyAction::Write
            | StudyAction::ManageShares
            | StudyAction::Delete => Err(DomainError {
                code: "dpjp_read_only",
                status: 403,
                message: "DPJP access to student studies is read-only".to_string(),
                details: Vec::new(),
            }),
        };
    }

    if let (Some(clinic_id), Some(role)) = (actor.active_clinic_id, actor.active_clinic_role) {
        if role.is_clinic_portal_authorized() && facts.study_clinic_ids.contains(&clinic_id) {
            return match action {
                StudyAction::Read => Ok(AccessScope::ClinicReadOnly),
                _ => Err(DomainError {
                    code: "clinic_read_only",
                    status: 403,
                    message: "Clinic X-Core access is read-only for this resource".to_string(),
                    details: Vec::new(),
                }),
            };
        }
    }

    Err(DomainError {
        code: "study_access_denied",
        status: 403,
        message: "You do not have permission to access this study".to_string(),
        details: Vec::new(),
    })
}

pub fn evaluate_case_access(
    actor: &ActorContext,
    case_owner_id: i64,
    case_clinic_ids: &[i64],
    write: bool,
) -> Result<AccessScope, DomainError> {
    evaluate_case_access_with_dpjp(actor, case_owner_id, case_clinic_ids, false, write)
}

pub fn evaluate_case_access_with_dpjp(
    actor: &ActorContext,
    case_owner_id: i64,
    case_clinic_ids: &[i64],
    has_dpjp_assignment: bool,
    write: bool,
) -> Result<AccessScope, DomainError> {
    if actor.user_id == case_owner_id {
        return Ok(AccessScope::Owner);
    }

    if has_dpjp_assignment {
        return if !write {
            Ok(AccessScope::DpjpReadOnly)
        } else {
            Err(DomainError {
                code: "dpjp_read_only",
                status: 403,
                message: "DPJP access to student analysis cases is read-only".to_string(),
                details: Vec::new(),
            })
        };
    }

    if let (Some(clinic_id), Some(role)) = (actor.active_clinic_id, actor.active_clinic_role) {
        if role.is_clinic_portal_authorized() && case_clinic_ids.contains(&clinic_id) {
            if !write {
                return Ok(AccessScope::ClinicReadOnly);
            }
            return Err(DomainError {
                code: "clinic_read_only",
                status: 403,
                message: "Clinic X-Core roles have read-only access to analysis cases".to_string(),
                details: Vec::new(),
            });
        }
    }

    Err(DomainError {
        code: "case_access_denied",
        status: 403,
        message: "You do not have permission to access this analysis case".to_string(),
        details: Vec::new(),
    })
}

pub fn evaluate_same_clinic_share_eligibility(
    owner: &ActorContext,
    recipient: &ActorContext,
    study_clinic_ids: &[i64],
) -> Result<i64, DomainError> {
    if owner.user_id == recipient.user_id {
        return Err(DomainError::bad_request(
            "self_share_not_allowed",
            "recipient_dentist_id must refer to another dentist",
        ));
    }

    let Some(owner_clinic_id) = owner.active_clinic_id else {
        return Err(DomainError {
            code: "clinic_membership_required",
            status: 403,
            message:
                "Only active clinic dentists can share X-Core studies with same-clinic dentists"
                    .to_string(),
            details: Vec::new(),
        });
    };

    if !study_clinic_ids.is_empty() && !study_clinic_ids.contains(&owner_clinic_id) {
        return Err(DomainError {
            code: "study_clinic_mismatch",
            status: 403,
            message: "Study is not scoped to the owner's active clinic".to_string(),
            details: Vec::new(),
        });
    }

    if recipient.active_clinic_id != Some(owner_clinic_id) {
        return Err(DomainError {
            code: "cross_clinic_share_denied",
            status: 403,
            message: "Recipient dentist must be active in the same clinic".to_string(),
            details: Vec::new(),
        });
    }

    Ok(owner_clinic_id)
}

pub fn evaluate_public_share_token(
    expires_at: DateTime<Utc>,
    revoked: bool,
    now: DateTime<Utc>,
) -> Result<AccessScope, DomainError> {
    if revoked {
        return Err(DomainError {
            code: "share_revoked",
            status: 403,
            message: "This study share link has been revoked".to_string(),
            details: Vec::new(),
        });
    }
    if expires_at <= now {
        return Err(DomainError {
            code: "share_expired",
            status: 403,
            message: "This study share link has expired".to_string(),
            details: Vec::new(),
        });
    }
    Ok(AccessScope::PublicToken)
}

pub fn evaluate_patient_access(
    actor: &ActorContext,
    facts: &PatientAccessFacts,
    write: bool,
) -> Result<AccessScope, DomainError> {
    if actor.user_id == facts.owner_user_id {
        return Ok(AccessScope::Owner);
    }

    if let (Some(patient_clinic_id), Some(actor_clinic_id)) =
        (facts.clinic_id, actor.active_clinic_id)
    {
        if patient_clinic_id == actor_clinic_id {
            if !write {
                return Ok(AccessScope::ClinicReadOnly);
            }
            if matches!(
                actor.active_clinic_role,
                Some(
                    ClinicRole::ClinicOwner
                        | ClinicRole::ClinicalDirector
                        | ClinicRole::AuthorizedClinicDoctor
                        | ClinicRole::ClinicAdminXcore
                        | ClinicRole::Dentist
                )
            ) {
                return Ok(AccessScope::SharedWithMe);
            }
        }
    }

    Err(DomainError {
        code: "patient_access_denied",
        status: 403,
        message: "You do not have permission to access this patient record".to_string(),
        details: Vec::new(),
    })
}
