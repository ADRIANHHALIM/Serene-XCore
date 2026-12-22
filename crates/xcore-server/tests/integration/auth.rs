use std::path::PathBuf;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use uuid::Uuid;
use xcore_server::config::ServerConfig;
use xcore_server::{build_router, run_migrations, AppState};

fn test_config() -> ServerConfig {
    ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from("./uploads"),
        jwt_secret: "phase2-test-jwt-secret-key-32-chars".to_string(),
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

#[tokio::test]
async fn register_solo_dentist_login_and_me() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };
    let app = build_router(AppState::new(test_config(), Some(pool)));
    let email = format!("solo-{}@xcore.test", Uuid::new_v4());

    let (status, reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": email,
            "password": "StrongPassword123!",
            "full_name": "Dr. Solo Dentist",
            "title": "drg.",
            "specialization": "Endodontist"
        })),
    )
    .await;

    assert_eq!(status, StatusCode::CREATED, "register failed: {reg}");
    let token = reg["accessToken"].as_str().expect("accessToken");
    assert_eq!(reg["user"]["email"], email);
    assert_eq!(reg["memberships"].as_array().unwrap().len(), 0);
    assert_eq!(reg["storageQuota"]["plan_code"], "free");
    assert_eq!(reg["storageQuota"]["limit"], 10_737_418_240_i64);

    // Duplicate email rejected with 409
    let (dup_status, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": email,
            "password": "StrongPassword123!",
            "full_name": "Dr. Duplicate"
        })),
    )
    .await;
    assert_eq!(dup_status, StatusCode::CONFLICT);

    // Invalid login rejected with 401
    let (bad_login_status, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({
            "email": email,
            "password": "WrongPassword!"
        })),
    )
    .await;
    assert_eq!(bad_login_status, StatusCode::UNAUTHORIZED);

    // Valid login succeeds
    let (login_status, login_body) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({
            "email": email,
            "password": "StrongPassword123!"
        })),
    )
    .await;
    assert_eq!(login_status, StatusCode::OK);
    let login_token = login_body["accessToken"].as_str().unwrap();

    // /auth/me with valid token
    let (me_status, me_body) = send_json(
        &app,
        Method::GET,
        "/api/v1/auth/me",
        Some(login_token),
        None,
    )
    .await;
    assert_eq!(me_status, StatusCode::OK);
    assert_eq!(me_body["user"]["email"], email);
    assert_eq!(me_body["storageQuota"]["plan_code"], "free");

    // /auth/me without token -> 401
    let (no_tok_status, _) = send_json(&app, Method::GET, "/api/v1/auth/me", None, None).await;
    assert_eq!(no_tok_status, StatusCode::UNAUTHORIZED);

    // /auth/me with invalid token -> 401
    let (bad_tok_status, _) = send_json(
        &app,
        Method::GET,
        "/api/v1/auth/me",
        Some("not-a-valid-jwt"),
        None,
    )
    .await;
    assert_eq!(bad_tok_status, StatusCode::UNAUTHORIZED);
    assert!(!token.is_empty());
}

#[tokio::test]
async fn register_clinic_owner_creates_clinic_and_membership() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };
    let app = build_router(AppState::new(test_config(), Some(pool)));
    let email = format!("owner-{}@xcore.test", Uuid::new_v4());

    let (status, reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": email,
            "password": "ClinicPassword123!",
            "full_name": "Dr. Clinic Owner",
            "clinic_name": "Serene Dental Studio"
        })),
    )
    .await;

    assert_eq!(status, StatusCode::CREATED, "register failed: {reg}");
    let memberships = reg["memberships"].as_array().unwrap();
    assert_eq!(memberships.len(), 1);
    assert_eq!(memberships[0]["role"], "clinic_owner");
    assert_eq!(memberships[0]["clinic_name"], "Serene Dental Studio");

    let token = reg["accessToken"].as_str().unwrap();
    let (me_status, me_body) =
        send_json(&app, Method::GET, "/api/v1/auth/me", Some(token), None).await;
    assert_eq!(me_status, StatusCode::OK);
    assert_eq!(me_body["memberships"][0]["role"], "clinic_owner");
}
