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
    let val: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, val)
}

#[tokio::test]
async fn dentist_shares_public_token_lifecycle_and_clinic_readonly_gallery() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from("./uploads"),
        jwt_secret: "phase4-shares-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));
    let tag = Uuid::new_v4().to_string();

    // Register clinic owner (creates Clinic A)
    let (_, owner_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("sh-owner-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. Clinic Owner",
            "clinic_name": format!("Clinic A {tag}")
        })),
    )
    .await;
    let owner_id = owner_reg["user"]["id"].as_i64().unwrap();
    let owner_token = owner_reg["accessToken"].as_str().unwrap().to_string();
    let clinic_a_id = owner_reg["memberships"][0]["clinic_id"].as_i64().unwrap();

    // Register same-clinic peer dentist
    let (_, peer_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("sh-peer-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. Peer"
        })),
    )
    .await;
    let peer_id = peer_reg["user"]["id"].as_i64().unwrap();
    let peer_token = peer_reg["accessToken"].as_str().unwrap().to_string();
    sqlx::query(
        "INSERT INTO xcore_clinic_members (clinic_id, user_id, role, is_active) VALUES ($1, $2, 'dentist', TRUE)",
    )
    .bind(clinic_a_id)
    .bind(peer_id)
    .execute(&pool)
    .await
    .unwrap();

    // Register outsider dentist in Clinic B
    let (_, out_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("sh-out-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. Outsider",
            "clinic_name": format!("Clinic B {tag}")
        })),
    )
    .await;
    let outsider_id = out_reg["user"]["id"].as_i64().unwrap();

    // Seed a study owned by owner_id in clinic_a_id
    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (dentist_id, clinic_id, study_date, modality, folder_name, original_name) VALUES ($1, $2, '2026-12-12', 'CBCT', $3, 'ClinicA_CBCT') RETURNING id",
    )
    .bind(owner_id)
    .bind(clinic_a_id)
    .bind(format!("share-study-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    // Eligible dentists includes peer_id, excludes outsider_id and self
    let (el_status, el_body) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/share/eligible-dentists"),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(el_status, StatusCode::OK);
    let eligible = el_body["dentists"].as_array().unwrap();
    assert_eq!(eligible.len(), 1);
    assert_eq!(eligible[0]["id"], peer_id);

    // Cross-clinic share -> 403
    let (cross_status, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/share"),
        Some(&owner_token),
        Some(json!({ "recipientDentistId": outsider_id })),
    )
    .await;
    assert_eq!(cross_status, StatusCode::FORBIDDEN);

    // Self-share -> 400
    let (self_status, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/share"),
        Some(&owner_token),
        Some(json!({ "recipientDentistId": owner_id })),
    )
    .await;
    assert_eq!(self_status, StatusCode::BAD_REQUEST);

    // Same-clinic share -> 200
    let (ok_share, share_body) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/share"),
        Some(&owner_token),
        Some(json!({ "recipientDentistId": peer_id })),
    )
    .await;
    assert_eq!(ok_share, StatusCode::OK, "share failed: {share_body}");

    // Peer sees shared study in /studies?scope=shared
    let (ps, peer_studies) = send_json(
        &app,
        Method::GET,
        "/api/v1/x-core/studies?scope=shared",
        Some(&peer_token),
        None,
    )
    .await;
    assert_eq!(ps, StatusCode::OK);
    assert_eq!(peer_studies.as_array().unwrap().len(), 1);
    assert_eq!(peer_studies[0]["sharedWithMe"], true);

    // Revoke dentist share -> peer no longer sees it
    let (rev_status, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{study_id}/shares/dentists/{peer_id}"),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(rev_status, StatusCode::OK);

    let (_, peer_after_revoke) = send_json(
        &app,
        Method::GET,
        "/api/v1/x-core/studies?scope=shared",
        Some(&peer_token),
        None,
    )
    .await;
    assert_eq!(peer_after_revoke.as_array().unwrap().len(), 0);

    // Public share lifecycle: create -> validate -> access -> revoke -> 404
    let (pub_create, pub_body) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/shares/public"),
        Some(&owner_token),
        Some(json!({ "expires_in_hours": 24 })),
    )
    .await;
    assert_eq!(pub_create, StatusCode::CREATED);
    let share_id = pub_body["share"]["id"].as_i64().unwrap();
    let share_token = pub_body["share"]["token"].as_str().unwrap().to_string();

    let (val_status, val_body) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/share/{share_token}/validate"),
        None,
        None,
    )
    .await;
    assert_eq!(val_status, StatusCode::OK);
    assert_eq!(val_body["valid"], true);

    let (get_pub, pub_study) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/share/{share_token}"),
        None,
        None,
    )
    .await;
    assert_eq!(get_pub, StatusCode::OK);
    assert_eq!(pub_study["study"]["id"], study_id);
    assert_eq!(pub_study["study"]["readOnly"], true);

    let (rev_pub, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{study_id}/shares/public/{share_id}"),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(rev_pub, StatusCode::OK);

    let (after_rev_pub, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/share/{share_token}"),
        None,
        None,
    )
    .await;
    assert_eq!(after_rev_pub, StatusCode::NOT_FOUND);

    // Clinic read-only gallery: clinic_owner allowed (200), plain dentist rejected (403)
    let (clinic_ok, clinic_studies) = send_json(
        &app,
        Method::GET,
        "/api/v1/x-core/clinic/studies",
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(clinic_ok, StatusCode::OK);
    assert_eq!(clinic_studies.as_array().unwrap().len(), 1);
    assert_eq!(clinic_studies[0]["xcoreAccessScope"], "clinic");

    let (clinic_denied, _) = send_json(
        &app,
        Method::GET,
        "/api/v1/x-core/clinic/studies",
        Some(&peer_token),
        None,
    )
    .await;
    assert_eq!(clinic_denied, StatusCode::FORBIDDEN);
}
