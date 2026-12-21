use chrono::{Duration, Utc};
use xcore_domain::access_policy::{
    evaluate_case_access, evaluate_patient_access, evaluate_public_share_token,
    evaluate_same_clinic_share_eligibility, evaluate_study_access, AccessScope, ActorContext,
    PatientAccessFacts, StudyAccessFacts, StudyAction,
};
use xcore_domain::models::ClinicRole;

#[test]
fn owner_has_full_study_permissions() {
    let owner = ActorContext {
        user_id: 1,
        active_clinic_id: None,
        active_clinic_role: None,
    };
    let facts = StudyAccessFacts {
        owner_dentist_id: Some(1),
        study_clinic_ids: vec![],
        has_active_dentist_share: false,
        has_dpjp_assignment: false,
    };

    for action in [
        StudyAction::Read,
        StudyAction::Annotate,
        StudyAction::Write,
        StudyAction::ManageShares,
        StudyAction::Delete,
    ] {
        assert_eq!(
            evaluate_study_access(&owner, &facts, action).unwrap(),
            AccessScope::Owner
        );
    }
}

#[test]
fn same_clinic_shared_dentist_can_read_and_annotate_but_not_delete_or_share() {
    let recipient = ActorContext {
        user_id: 2,
        active_clinic_id: Some(10),
        active_clinic_role: Some(ClinicRole::Dentist),
    };
    let facts = StudyAccessFacts {
        owner_dentist_id: Some(1),
        study_clinic_ids: vec![10],
        has_active_dentist_share: true,
        has_dpjp_assignment: false,
    };

    assert_eq!(
        evaluate_study_access(&recipient, &facts, StudyAction::Read).unwrap(),
        AccessScope::SharedWithMe
    );
    assert_eq!(
        evaluate_study_access(&recipient, &facts, StudyAction::Annotate).unwrap(),
        AccessScope::SharedWithMe
    );
    assert_eq!(
        evaluate_study_access(&recipient, &facts, StudyAction::Delete)
            .unwrap_err()
            .status,
        403
    );
    assert_eq!(
        evaluate_study_access(&recipient, &facts, StudyAction::ManageShares)
            .unwrap_err()
            .status,
        403
    );
}

#[test]
fn all_four_clinic_roles_have_read_only_access_in_same_clinic_and_none_cross_clinic() {
    let facts = StudyAccessFacts {
        owner_dentist_id: Some(1),
        study_clinic_ids: vec![10],
        has_active_dentist_share: false,
        has_dpjp_assignment: false,
    };

    for role in [
        ClinicRole::ClinicOwner,
        ClinicRole::ClinicalDirector,
        ClinicRole::AuthorizedClinicDoctor,
        ClinicRole::ClinicAdminXcore,
    ] {
        let same_clinic = ActorContext {
            user_id: 50,
            active_clinic_id: Some(10),
            active_clinic_role: Some(role),
        };
        assert_eq!(
            evaluate_study_access(&same_clinic, &facts, StudyAction::Read).unwrap(),
            AccessScope::ClinicReadOnly
        );
        assert_eq!(
            evaluate_study_access(&same_clinic, &facts, StudyAction::Annotate)
                .unwrap_err()
                .code,
            "clinic_read_only"
        );
        assert_eq!(
            evaluate_study_access(&same_clinic, &facts, StudyAction::Delete)
                .unwrap_err()
                .code,
            "clinic_read_only"
        );

        assert_eq!(
            evaluate_case_access(&same_clinic, 1, &[10], false).unwrap(),
            AccessScope::ClinicReadOnly
        );
        assert_eq!(
            evaluate_case_access(&same_clinic, 1, &[10], true)
                .unwrap_err()
                .code,
            "clinic_read_only"
        );

        let other_clinic = ActorContext {
            user_id: 51,
            active_clinic_id: Some(99),
            active_clinic_role: Some(role),
        };
        assert_eq!(
            evaluate_study_access(&other_clinic, &facts, StudyAction::Read)
                .unwrap_err()
                .code,
            "study_access_denied"
        );
    }

    // Plain dentist in same clinic without share is denied
    let unshared_dentist = ActorContext {
        user_id: 52,
        active_clinic_id: Some(10),
        active_clinic_role: Some(ClinicRole::Dentist),
    };
    assert_eq!(
        evaluate_study_access(&unshared_dentist, &facts, StudyAction::Read)
            .unwrap_err()
            .code,
        "study_access_denied"
    );
}

#[test]
fn same_clinic_share_eligibility_blocks_cross_clinic_and_self_share() {
    let owner = ActorContext {
        user_id: 1,
        active_clinic_id: Some(10),
        active_clinic_role: Some(ClinicRole::Dentist),
    };
    let peer = ActorContext {
        user_id: 2,
        active_clinic_id: Some(10),
        active_clinic_role: Some(ClinicRole::Dentist),
    };
    let outsider = ActorContext {
        user_id: 3,
        active_clinic_id: Some(20),
        active_clinic_role: Some(ClinicRole::Dentist),
    };

    assert_eq!(
        evaluate_same_clinic_share_eligibility(&owner, &peer, &[10]).unwrap(),
        10
    );
    assert_eq!(
        evaluate_same_clinic_share_eligibility(&owner, &owner, &[10])
            .unwrap_err()
            .code,
        "self_share_not_allowed"
    );
    assert_eq!(
        evaluate_same_clinic_share_eligibility(&owner, &outsider, &[10])
            .unwrap_err()
            .code,
        "cross_clinic_share_denied"
    );
}

#[test]
fn public_share_token_checks_expiry_and_revocation() {
    let now = Utc::now();
    assert_eq!(
        evaluate_public_share_token(now + Duration::hours(1), false, now).unwrap(),
        AccessScope::PublicToken
    );
    assert_eq!(
        evaluate_public_share_token(now - Duration::seconds(1), false, now)
            .unwrap_err()
            .code,
        "share_expired"
    );
    assert_eq!(
        evaluate_public_share_token(now + Duration::hours(1), true, now)
            .unwrap_err()
            .code,
        "share_revoked"
    );
}

#[test]
fn decoupled_patient_access_enforces_workspace_isolation() {
    let solo_patient = PatientAccessFacts {
        owner_user_id: 1,
        clinic_id: None,
    };
    let clinic_patient = PatientAccessFacts {
        owner_user_id: 1,
        clinic_id: Some(10),
    };

    let owner = ActorContext {
        user_id: 1,
        active_clinic_id: Some(10),
        active_clinic_role: Some(ClinicRole::Dentist),
    };
    let same_clinic_colleague = ActorContext {
        user_id: 2,
        active_clinic_id: Some(10),
        active_clinic_role: Some(ClinicRole::ClinicalDirector),
    };
    let other_user = ActorContext {
        user_id: 3,
        active_clinic_id: Some(20),
        active_clinic_role: Some(ClinicRole::ClinicOwner),
    };

    assert_eq!(
        evaluate_patient_access(&owner, &solo_patient, true).unwrap(),
        AccessScope::Owner
    );
    assert_eq!(
        evaluate_patient_access(&same_clinic_colleague, &solo_patient, false)
            .unwrap_err()
            .code,
        "patient_access_denied"
    );
    assert_eq!(
        evaluate_patient_access(&same_clinic_colleague, &clinic_patient, false).unwrap(),
        AccessScope::ClinicReadOnly
    );
    assert_eq!(
        evaluate_patient_access(&other_user, &clinic_patient, false)
            .unwrap_err()
            .code,
        "patient_access_denied"
    );
}
