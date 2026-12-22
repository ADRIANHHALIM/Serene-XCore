use std::fs;
use std::path::PathBuf;

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use tower::ServiceExt;
use uuid::Uuid;
use xcore_server::config::ServerConfig;
use xcore_server::{build_router, AppState};

#[tokio::test]
async fn spa_static_serving_handles_assets_fallback_csp_and_api_404() {
    let tag = Uuid::new_v4().to_string();
    let dist_dir = std::env::temp_dir().join(format!("xcore-spa-test-{tag}"));
    fs::create_dir_all(dist_dir.join("assets")).unwrap();
    fs::write(
        dist_dir.join("index.html"),
        "<!doctype html><html><body><div id=\"root\">X-Core SPA</div></body></html>",
    )
    .unwrap();
    fs::write(
        dist_dir.join("assets/app.js"),
        "console.log('xcore-bundle');",
    )
    .unwrap();

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from("./uploads"),
        jwt_secret: "spa-test-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self' https://portal.clinic.test".to_string(),
        frontend_dist_dir: Some(dist_dir.clone()),
    };
    let app = build_router(AppState::new(cfg, None));

    // 1. Root serves index.html with CSP frame-ancestors
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(
        resp.headers()
            .get("content-security-policy")
            .and_then(|v| v.to_str().ok()),
        Some("frame-ancestors 'self' https://portal.clinic.test")
    );
    let body = resp.into_body().collect().await.unwrap().to_bytes();
    assert!(String::from_utf8_lossy(&body).contains("X-Core SPA"));

    // 2. Static asset serves directly
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/assets/app.js")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = resp.into_body().collect().await.unwrap().to_bytes();
    assert!(String::from_utf8_lossy(&body).contains("xcore-bundle"));

    // 3. Unknown client route falls back to SPA index.html
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/patients")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = resp.into_body().collect().await.unwrap().to_bytes();
    assert!(String::from_utf8_lossy(&body).contains("X-Core SPA"));

    // 4. Unknown /api/* route returns JSON 404 (never index.html)
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/api/v1/does-not-exist")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    let body = resp.into_body().collect().await.unwrap().to_bytes();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["code"], "route_not_found");

    let _ = fs::remove_dir_all(&dist_dir);
}
