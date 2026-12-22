use std::path::PathBuf;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use chrono::NaiveDate;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use uuid::Uuid;
use xcore_server::config::ServerConfig;
use xcore_server::patients::find_or_create_patient_from_dicom_metadata;
use xcore_server::storage_quota::{check_and_reserve_quota, release_quota};
use xcore_server::{build_router, run_migrations, AppState};

fn test_config() -> ServerConfig {
    ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from("./uploads"),
        jwt_secret: "phase2-patients-quota-test-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    }
}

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

async fn send_json(
    app: &axum::Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(tok) = token {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {tok}"));
    }
    let req = match body {
        Some(val) => builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(val.to_string()))
            .unwrap(),
        None => builder.body(Body::empty()).unwrap(),
    };
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json_val: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, json_val)
}

async fn register_dentist(app: &axum::Router, prefix: &str) -> (i64, String) {
    let email = format!("{prefix}-{}@xcore.test", Uuid::new_v4());
    let (status, body) = send_json(
        app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": email,
            "password": "Password123!",
            "full_name": format!("Dr. {prefix}")
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    (
        body["user"]["id"].as_i64().unwrap(),
        body["accessToken"].as_str().unwrap().to_string(),
    )
}

#[tokio::test]
async fn patient_crud_tenant_isolation_and_mrn_uniqueness() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };
    let app = build_router(AppState::new(test_config(), Some(pool.clone())));
    let (user_a_id, token_a) = register_dentist(&app, "user-a").await;
    let (_user_b_id, token_b) = register_dentist(&app, "user-b").await;
    let mrn = format!("MRN-{}", &Uuid::new_v4().to_string()[..8]);

    // Create patient for user A
    let (create_status, created) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&token_a),
        Some(json!({
            "full_name": "Budi Santoso",
            "mrn": mrn,
            "date_of_birth": "1992-05-14",
            "gender": "male",
            "phone": "08123456789",
            "external_patient_ref": "ext-budi-001"
        })),
    )
    .await;
    assert_eq!(
        create_status,
        StatusCode::CREATED,
        "create failed: {created}"
    );
    let patient_id = created["id"].as_i64().unwrap();
    assert_eq!(created["external_patient_ref"], "ext-budi-001");

    // Duplicate MRN in same solo scope -> 409 Conflict
    let (dup_status, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&token_a),
        Some(json!({
            "full_name": "Duplicate MRN",
            "mrn": mrn
        })),
    )
    .await;
    assert_eq!(dup_status, StatusCode::CONFLICT);

    // Same MRN in user B's separate solo scope succeeds
    let (b_create_status, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&token_b),
        Some(json!({
            "full_name": "Other Tenant Patient",
            "mrn": mrn
        })),
    )
    .await;
    assert_eq!(b_create_status, StatusCode::CREATED);

    // Tenant isolation: user B cannot read or update user A's patient
    let (b_get_status, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/patients/{patient_id}"),
        Some(&token_b),
        None,
    )
    .await;
    assert_eq!(b_get_status, StatusCode::FORBIDDEN);

    let (b_patch_status, _) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/patients/{patient_id}"),
        Some(&token_b),
        Some(json!({ "full_name": "Hacked" })),
    )
    .await;
    assert_eq!(b_patch_status, StatusCode::FORBIDDEN);

    // Search & list for user A
    let (list_status, list_body) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/patients?q=Budi&page=1&limit=10"),
        Some(&token_a),
        None,
    )
    .await;
    assert_eq!(list_status, StatusCode::OK);
    assert_eq!(list_body["total"], 1);
    assert_eq!(list_body["patients"][0]["id"], patient_id);

    // Update patient for user A
    let (patch_status, patched) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/patients/{patient_id}"),
        Some(&token_a),
        Some(json!({ "notes": "Allergic to penicillin" })),
    )
    .await;
    assert_eq!(patch_status, StatusCode::OK);
    assert_eq!(patched["notes"], "Allergic to penicillin");

    // Helper find_or_create_patient_from_dicom_metadata reuses existing MRN
    let found = find_or_create_patient_from_dicom_metadata(
        &pool,
        user_a_id,
        None,
        Some("SANTOSO^BUDI"),
        Some(&mrn),
        NaiveDate::from_ymd_opt(1992, 5, 14),
        Some("M"),
    )
    .await
    .unwrap();
    assert_eq!(found.id, patient_id);

    // Delete patient for user A
    let (del_status, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/patients/{patient_id}"),
        Some(&token_a),
        None,
    )
    .await;
    assert_eq!(del_status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn storage_quota_endpoint_and_atomic_reservation() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };
    let app = build_router(AppState::new(test_config(), Some(pool.clone())));
    let (user_id, token) = register_dentist(&app, "quota-user").await;

    let (status, quota) = send_json(
        &app,
        Method::GET,
        "/api/v1/storage/quota",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(quota["plan_code"], "free");
    assert_eq!(quota["usage"], 0);
    assert_eq!(quota["limit"], 10_737_418_240_i64);

    // Reserve 1 GiB
    let after_reserve = check_and_reserve_quota(&pool, user_id, 1_073_741_824)
        .await
        .unwrap();
    assert_eq!(after_reserve.usage, 1_073_741_824);

    // Attempt to reserve 10 GiB more (exceeds 10 GiB free limit) -> 413
    let err = check_and_reserve_quota(&pool, user_id, 10_737_418_240)
        .await
        .unwrap_err();
    assert_eq!(err.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(err.code, "storage_quota_exceeded");

    // Release 1 GiB -> back to 0
    let after_release = release_quota(&pool, user_id, 1_073_741_824).await.unwrap();
    assert_eq!(after_release.usage, 0);
}
