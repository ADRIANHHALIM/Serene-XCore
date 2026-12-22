use std::io::Cursor;
use std::path::PathBuf;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use http_body_util::BodyExt;
use image::{ImageBuffer, ImageFormat, Luma};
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

fn synthetic_png_bytes(seed: u32) -> Vec<u8> {
    let img = ImageBuffer::from_fn(320, 320, |x, y| {
        let fx = (x as f64) / 320.0;
        let fy = (y as f64) / 320.0;
        let v = ((fx * 17.0 + seed as f64).sin() * 50.0 + (fy * 11.0).cos() * 50.0 + 128.0)
            .clamp(12.0, 242.0) as u8;
        Luma([v])
    });
    let mut cursor = Cursor::new(Vec::new());
    img.write_to(&mut cursor, ImageFormat::Png).unwrap();
    cursor.into_inner()
}

#[tokio::test]
async fn canonical_render_upload_validation_and_fetch_roundtrip() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let tag = Uuid::new_v4().to_string();
    let temp_storage = std::env::temp_dir().join(format!("xcore-renders-test-{tag}"));
    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from(&temp_storage),
        jwt_secret: "phase5-renders-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));

    let (_, co_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("rnd-co-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Clinic Owner",
            "clinic_name": format!("Render Clinic {tag}")
        })),
    )
    .await;
    let clinic_id = co_reg["memberships"][0]["clinic_id"].as_i64().unwrap();
    let clinic_owner_token = co_reg["accessToken"].as_str().unwrap().to_string();

    let (_, dr_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("rnd-dr-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. Render"
        })),
    )
    .await;
    let dr_id = dr_reg["user"]["id"].as_i64().unwrap();
    let dr_token = dr_reg["accessToken"].as_str().unwrap().to_string();

    sqlx::query(
        "INSERT INTO xcore_clinic_members (clinic_id, user_id, role, is_active) VALUES ($1, $2, 'dentist', TRUE)",
    )
    .bind(clinic_id)
    .bind(dr_id)
    .execute(&pool)
    .await
    .unwrap();

    let (_, patient_body) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&dr_token),
        Some(json!({
            "full_name": "Render Patient",
            "mrn": format!("MRN-RND-{}", &tag[..8])
        })),
    )
    .await;
    let patient_id = patient_body["id"].as_i64().unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, clinic_id, study_date, modality, folder_name) VALUES ($1, $2, $3, '2026-12-12', 'PX', $4) RETURNING id",
    )
    .bind(patient_id)
    .bind(dr_id)
    .bind(clinic_id)
    .bind(format!("rnd-study-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let (status, case_body) = send_json(
        &app,
        Method::POST,
        "/api/v1/x-core/analysis-cases",
        Some(&dr_token),
        Some(json!({
            "patient_id": patient_id,
            "title": "Render Validation Case",
            "items": [
                {
                    "study_id": study_id,
                    "series_uid": "1.2.3.rnd",
                    "sop_instance_uid": "1.2.3.rnd.1",
                    "viewer_type": "2d",
                    "radiograph_type": "PANORAMIC",
                    "tooth_numbers": [],
                    "display_order": 0
                }
            ]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "create case={case_body}");
    let case_id = case_body["case"]["id"].as_str().unwrap().to_string();
    let item_id = case_body["case"]["items"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(
        case_body["case"]["items"][0]["render_status"]["status"],
        "MISSING"
    );

    // 1. All-black render is rejected with 400
    let black = ImageBuffer::from_pixel(300, 300, Luma([0u8]));
    let mut black_buf = Cursor::new(Vec::new());
    black.write_to(&mut black_buf, ImageFormat::Png).unwrap();
    let black_url = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(black_buf.into_inner())
    );

    let (status, err_body) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/items/{item_id}/render"),
        Some(&dr_token),
        Some(json!({
            "ANNOTATED": {
                "data_url": black_url,
                "metadata": { "report_render_version": 2 }
            }
        })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "err={err_body}");

    // 2. Read-only clinic owner cannot upload render (403)
    let annotated_bytes = synthetic_png_bytes(1);
    let clean_bytes = synthetic_png_bytes(2);
    let annotated_url = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(&annotated_bytes)
    );
    let clean_url = format!("data:image/png;base64,{}", STANDARD.encode(&clean_bytes));

    let (status, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/items/{item_id}/render"),
        Some(&clinic_owner_token),
        Some(json!({
            "ANNOTATED": { "data_url": annotated_url, "metadata": { "report_render_version": 2 } }
        })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // 3. Owner uploads valid ANNOTATED + CLEAN renders -> status becomes READY
    let (status, save_body) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/items/{item_id}/render"),
        Some(&dr_token),
        Some(json!({
            "ANNOTATED": {
                "data_url": annotated_url,
                "metadata": {
                    "report_render_version": 2,
                    "viewer_type": "2d",
                    "series_uid": "1.2.3.rnd",
                    "source_instance_key": "sop:1.2.3.rnd.1"
                }
            },
            "CLEAN": {
                "data_url": clean_url,
                "metadata": {
                    "report_render_version": 2,
                    "viewer_type": "2d",
                    "series_uid": "1.2.3.rnd",
                    "source_instance_key": "sop:1.2.3.rnd.1"
                }
            }
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "save={save_body}");
    assert_eq!(save_body["status"]["status"], "READY");
    assert_eq!(save_body["status"]["ready"], true);
    let annotated_render_id = save_body["annotated"]["id"].as_str().unwrap();
    let clean_render_id = save_body["clean"]["id"].as_str().unwrap();

    // 4. Fetch both stored renders via GET and verify exact bytes & Content-Type
    for (render_id, expected_bytes) in [
        (annotated_render_id, &annotated_bytes),
        (clean_render_id, &clean_bytes),
    ] {
        let req = Request::builder()
            .method(Method::GET)
            .uri(format!(
                "/api/v1/x-core/analysis-cases/{case_id}/items/{item_id}/renders/{render_id}"
            ))
            .header(
                header::AUTHORIZATION,
                format!("Bearer {clinic_owner_token}"),
            )
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(
            resp.headers().get(header::CONTENT_TYPE).unwrap(),
            "image/png"
        );
        let body_bytes = resp.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(body_bytes.as_ref(), expected_bytes.as_slice());
    }

    let _ = std::fs::remove_dir_all(&temp_storage);
}
