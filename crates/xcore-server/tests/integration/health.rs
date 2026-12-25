use std::path::PathBuf;

use axum::body::Body;
use axum::http::{header, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::Value;
use tower::ServiceExt;
use xcore_server::config::ServerConfig;
use xcore_server::{build_router, AppState};

fn test_config() -> ServerConfig {
    ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from("./uploads"),
        jwt_secret: "test-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    }
}

#[tokio::test]
async fn health_endpoint_returns_online_json_with_version_and_db_status() {
    let app = build_router(AppState::new(test_config(), None));

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/health")
                .header(header::ORIGIN, "http://localhost:5174")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response
            .headers()
            .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
            .and_then(|v| v.to_str().ok()),
        Some("http://localhost:5174")
    );

    let body_bytes = response.into_body().collect().await.unwrap().to_bytes();
    let payload: Value = serde_json::from_slice(&body_bytes).unwrap();

    assert_eq!(payload["status"], "online");
    assert_eq!(payload["service"], "xcore-server");
    assert_eq!(payload["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(payload["database"], "unconfigured");
}

#[tokio::test]
async fn cors_does_not_allow_unlisted_origin() {
    let app = build_router(AppState::new(test_config(), None));

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/health")
                .header(header::ORIGIN, "https://untrusted.example.com")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    assert!(response
        .headers()
        .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
        .is_none());
}

#[tokio::test]
async fn public_stats_returns_live_dentist_student_and_analyzed_patient_counts() {
    let Ok(database_url) = std::env::var("DATABASE_URL") else {
        return;
    };
    let pool = sqlx::PgPool::connect(&database_url).await.unwrap();
    let app = build_router(AppState::new(test_config(), Some(pool)));

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/public/stats")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body_bytes = response.into_body().collect().await.unwrap().to_bytes();
    let payload: Value = serde_json::from_slice(&body_bytes).unwrap();
    assert!(payload["dentists"].as_i64().is_some_and(|n| n >= 0));
    assert!(payload["students"].as_i64().is_some_and(|n| n >= 0));
    assert!(payload["analyzed_patients"]
        .as_i64()
        .is_some_and(|n| n >= 0));
    assert!(payload["total_studies"].as_i64().is_some_and(|n| n >= 0));
}

#[tokio::test]
async fn experience_submission_with_valid_email_publishes_immediately() {
    let Ok(database_url) = std::env::var("DATABASE_URL") else {
        return;
    };
    let pool = sqlx::PgPool::connect(&database_url).await.unwrap();
    let app = build_router(AppState::new(test_config(), Some(pool.clone())));
    let unique_story = format!("Auto-publish test {}", uuid::Uuid::new_v4());

    let create_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/experiences")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "role": "dentist",
                        "name": "drg. Test Auto",
                        "email": "test-auto@serene.example",
                        "story": unique_story
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(create_res.status(), StatusCode::NO_CONTENT);

    let list_res = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/experiences")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(list_res.status(), StatusCode::OK);
    let body_bytes = list_res.into_body().collect().await.unwrap().to_bytes();
    let items: Vec<Value> = serde_json::from_slice(&body_bytes).unwrap();
    let found = items
        .iter()
        .find(|item| item["story"].as_str() == Some(unique_story.as_str()));
    assert!(
        found.is_some(),
        "submitted story with valid email should appear immediately"
    );
    assert!(
        found.unwrap().get("email").is_none(),
        "email must remain private in public listing"
    );

    sqlx::query("DELETE FROM xcore_experiences WHERE story = $1")
        .bind(&unique_story)
        .execute(&pool)
        .await
        .unwrap();
}
