use std::path::PathBuf;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use uuid::Uuid;
use xcore_server::auth::{sign_embed_token, EmbedScope};
use xcore_server::config::ServerConfig;
use xcore_server::{build_router, run_migrations, AppState};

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
) -> (StatusCode, axum::http::HeaderMap, Value) {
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
    let headers = resp.headers().clone();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let val: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, headers, val)
}

#[tokio::test]
async fn csp_frame_ancestors_and_embed_token_scope_readonly_and_expiry() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let jwt_secret = "phase7-embed-secret".to_string();
    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from("./uploads"),
        jwt_secret: jwt_secret.clone(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self' https://emr.example.com".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));
    let tag = Uuid::new_v4().to_string();

    // 1. Verify CSP frame-ancestors header and absence of X-Frame-Options: DENY
    let (status, headers, _) = send_json(&app, Method::GET, "/api/v1/health", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        headers
            .get("content-security-policy")
            .and_then(|v| v.to_str().ok()),
        Some("frame-ancestors 'self' https://emr.example.com")
    );
    assert!(headers.get("x-frame-options").is_none());
    assert_eq!(
        headers
            .get("x-content-type-options")
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );

    // 2. Register user, create patient & study
    let (status, _, reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("embed-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. Embed Host",
            "clinic_name": format!("Embed Clinic {tag}")
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let user_id = reg["user"]["id"].as_i64().unwrap();
    let clinic_id = reg["memberships"][0]["clinic_id"].as_i64().unwrap();
    let access_token = reg["accessToken"].as_str().unwrap().to_string();

    let (_, _, pat) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&access_token),
        Some(json!({
            "full_name": "Embed Patient",
            "external_patient_ref": format!("EMR-{tag}")
        })),
    )
    .await;
    let patient_id = pat["id"].as_i64().unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, clinic_id, study_date, modality, folder_name) VALUES ($1, $2, $3, '2026-12-12', 'PX', $4) RETURNING id",
    )
    .bind(patient_id)
    .bind(user_id)
    .bind(clinic_id)
    .bind(format!("embed-study-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    // 3. Mint short-lived read-only embed token scoped to external_patient_ref & study_id
    let (status, _, embed_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/embed-token",
        Some(&access_token),
        Some(json!({
            "ttl_seconds": 600,
            "external_patient_ref": format!("EMR-{tag}"),
            "study_id": study_id,
            "readonly": true
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "embed_res={embed_res}");
    assert_eq!(embed_res["token_type"], "embed");
    assert_eq!(embed_res["expires_in"], 600);
    assert_eq!(embed_res["scope"]["patient_id"], patient_id);
    assert_eq!(embed_res["scope"]["study_id"], study_id);
    assert_eq!(embed_res["scope"]["readonly"], true);
    let embed_token = embed_res["embed_token"].as_str().unwrap().to_string();

    // 4. Embed token works on GET /auth/me and exposes embed_scope
    let (status, _, me) = send_json(
        &app,
        Method::GET,
        "/api/v1/auth/me",
        Some(&embed_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["embed_scope"]["readonly"], true);
    assert_eq!(me["embed_scope"]["study_id"], study_id);

    // 5. Read-only embed token can read its scoped patient, but is blocked from writes (403)
    let (status, _, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/patients/{patient_id}"),
        Some(&embed_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, err) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&embed_token),
        Some(json!({ "full_name": "Should Fail" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(err["code"], "embed_readonly");

    // 6. Embed token cannot mint another embed token (403)
    let (status, _, err) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/embed-token",
        Some(&embed_token),
        Some(json!({ "readonly": false })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(err["code"], "embed_cannot_mint_embed");

    // 7. Expired embed token is rejected with 401
    let (expired_token, _) = sign_embed_token(
        &jwt_secret,
        user_id,
        &["dentist".to_string()],
        EmbedScope {
            clinic_id: Some(clinic_id),
            patient_id: Some(patient_id),
            external_patient_ref: None,
            study_id: Some(study_id),
            case_id: None,
            readonly: true,
        },
        -120,
    )
    .unwrap();
    let (status, _, _) = send_json(
        &app,
        Method::GET,
        "/api/v1/auth/me",
        Some(&expired_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
