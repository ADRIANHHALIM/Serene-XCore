use chrono::{Duration, Utc};
use sqlx::postgres::PgPoolOptions;
use uuid::Uuid;
use xcore_domain::access_policy::{AccessScope, StudyAction};
use xcore_domain::models::ClinicRole;
use xcore_server::access_policy::{
    require_eligible_share_recipient, require_patient_access, require_study_access,
    validate_public_share_token,
};
use xcore_server::auth::{AuthenticatedUser, ClinicMembershipView};
use xcore_server::run_migrations;

async fn setup_test_pool() -> Option<sqlx::PgPool> {
    let url = std::env::var("DATABASE_URL").ok()?;
    if url.trim().is_empty() {
        return None;
    }
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&url)
        .await
        .expect("connect test db");
    run_migrations(&pool).await.expect("run migrations");
    Some(pool)
}

#[tokio::test]
async fn db_policy_resolver_enforces_owner_share_clinic_and_public_tokens() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let tag = Uuid::new_v4().to_string();
    let owner_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_users (email, password_hash, full_name) VALUES ($1, 'h', 'Owner') RETURNING id",
    )
    .bind(format!("p-owner-{tag}@xcore.test"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let peer_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_users (email, password_hash, full_name) VALUES ($1, 'h', 'Peer') RETURNING id",
    )
    .bind(format!("p-peer-{tag}@xcore.test"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let director_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_users (email, password_hash, full_name) VALUES ($1, 'h', 'Director') RETURNING id",
    )
    .bind(format!("p-dir-{tag}@xcore.test"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let outsider_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_users (email, password_hash, full_name) VALUES ($1, 'h', 'Outsider') RETURNING id",
    )
    .bind(format!("p-out-{tag}@xcore.test"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let clinic_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_clinics (name, created_by) VALUES ('Policy Clinic', $1) RETURNING id",
    )
    .bind(owner_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    for (uid, role) in [
        (owner_id, "dentist"),
        (peer_id, "dentist"),
        (director_id, "clinical_director"),
    ] {
        sqlx::query(
            "INSERT INTO xcore_clinic_members (clinic_id, user_id, role, is_active) VALUES ($1, $2, $3, TRUE)",
        )
        .bind(clinic_id)
        .bind(uid)
        .bind(role)
        .execute(&pool)
        .await
        .unwrap();
    }

    let patient_id: i64 = sqlx::query_scalar(
        "INSERT INTO xcore_patients (owner_user_id, clinic_id, full_name) VALUES ($1, $2, 'Patient A') RETURNING id",
    )
    .bind(owner_id)
    .bind(clinic_id)
    .fetch_one(&pool)
    .await
    .unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, clinic_id, study_date, modality, folder_name) VALUES ($1, $2, $3, '2026-12-11', 'PX', $4) RETURNING id",
    )
    .bind(patient_id)
    .bind(owner_id)
    .bind(clinic_id)
    .bind(format!("study-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    sqlx::query(
        "INSERT INTO study_dentist_shares (study_id, owner_dentist_id, recipient_dentist_id, created_by, can_edit) VALUES ($1, $2, $3, $2, TRUE)",
    )
    .bind(study_id)
    .bind(owner_id)
    .bind(peer_id)
    .execute(&pool)
    .await
    .unwrap();

    let make_user = |id: i64, cid: Option<i64>, role: Option<ClinicRole>| AuthenticatedUser {
        id,
        email: format!("u-{id}@xcore.test"),
        full_name: format!("User {id}"),
        roles: vec!["dentist".to_string()],
        active_membership: cid.zip(role).map(|(clinic_id, role)| ClinicMembershipView {
            id: 1,
            clinic_id,
            clinic_name: "Policy Clinic".to_string(),
            role,
            is_active: true,
        }),
        embed_scope: None,
    };

    let owner_user = make_user(owner_id, Some(clinic_id), Some(ClinicRole::Dentist));
    let peer_user = make_user(peer_id, Some(clinic_id), Some(ClinicRole::Dentist));
    let director_user = make_user(
        director_id,
        Some(clinic_id),
        Some(ClinicRole::ClinicalDirector),
    );
    let outsider_user = make_user(outsider_id, None, None);

    assert_eq!(
        require_study_access(&pool, &owner_user, study_id, StudyAction::Delete)
            .await
            .unwrap()
            .scope,
        AccessScope::Owner
    );
    assert_eq!(
        require_study_access(&pool, &peer_user, study_id, StudyAction::Annotate)
            .await
            .unwrap()
            .scope,
        AccessScope::SharedWithMe
    );
    assert_eq!(
        require_study_access(&pool, &director_user, study_id, StudyAction::Read)
            .await
            .unwrap()
            .scope,
        AccessScope::ClinicReadOnly
    );
    assert!(
        require_study_access(&pool, &director_user, study_id, StudyAction::Annotate)
            .await
            .is_err()
    );
    assert!(
        require_study_access(&pool, &outsider_user, study_id, StudyAction::Read)
            .await
            .is_err()
    );

    // Same-clinic share eligibility
    assert_eq!(
        require_eligible_share_recipient(&pool, &owner_user, study_id, peer_id)
            .await
            .unwrap(),
        clinic_id
    );
    assert!(
        require_eligible_share_recipient(&pool, &owner_user, study_id, outsider_id)
            .await
            .is_err()
    );

    // Decoupled patient access
    assert_eq!(
        require_patient_access(&pool, &owner_user, patient_id, true)
            .await
            .unwrap()
            .scope,
        AccessScope::Owner
    );
    assert!(
        require_patient_access(&pool, &outsider_user, patient_id, false)
            .await
            .is_err()
    );

    // Public share token valid vs expired
    let valid_token = format!("tok-valid-{tag}");
    let expired_token = format!("tok-exp-{tag}");
    sqlx::query("INSERT INTO study_shares (study_id, token, expires_at) VALUES ($1, $2, $3)")
        .bind(study_id)
        .bind(&valid_token)
        .bind(Utc::now() + Duration::hours(2))
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO study_shares (study_id, token, expires_at) VALUES ($1, $2, $3)")
        .bind(study_id)
        .bind(&expired_token)
        .bind(Utc::now() - Duration::minutes(5))
        .execute(&pool)
        .await
        .unwrap();

    assert_eq!(
        validate_public_share_token(&pool, &valid_token)
            .await
            .unwrap()
            .study_id,
        study_id
    );
    assert!(validate_public_share_token(&pool, &expired_token)
        .await
        .is_err());
}
