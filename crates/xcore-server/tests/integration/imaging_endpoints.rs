use std::fs;
use std::path::PathBuf;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use chrono::{Duration, Utc};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;
use uuid::Uuid;
use xcore_imaging::vti::{hu_to_normalized, write_volume_cache};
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

async fn request_bytes(
    app: &axum::Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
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
    let bytes = resp
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec();
    (status, headers, bytes)
}

#[tokio::test]
async fn streaming_preview_histogram_sr_and_share_token_work_end_to_end() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let storage_root = std::env::temp_dir().join(format!("xcore-img-ep-{}", Uuid::new_v4()));
    let folder_name = format!("study_{}", &Uuid::new_v4().to_string()[..8]);
    let study_dir = storage_root.join(&folder_name);
    fs::create_dir_all(&study_dir).unwrap();

    // Write a 4x4x3 mmap volume cache directly in study_dir
    let voxels: Vec<f32> = (0..48)
        .map(|i| hu_to_normalized(-500.0 + (i as f32) * 50.0))
        .collect();
    write_volume_cache(
        &study_dir,
        "1_2_3_ct",
        &voxels,
        [4, 4, 3],
        [0.25, 0.25, 0.5],
        [0.0; 3],
    )
    .unwrap();
    // Also place a static 2D image so /instances can enumerate it
    fs::write(study_dir.join("pano.png"), b"not-decoded-for-list").unwrap();

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: storage_root.clone(),
        jwt_secret: "phase3-imaging-endpoints-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));

    // Register owner & outsider
    let owner_email = format!("img-owner-{}@xcore.test", Uuid::new_v4());
    let (s, _, b) = request_bytes(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": owner_email, "password": "Password123!", "full_name": "Dr. Owner" })),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let reg_owner: Value = serde_json::from_slice(&b).unwrap();
    let owner_id = reg_owner["user"]["id"].as_i64().unwrap();
    let owner_token = reg_owner["accessToken"].as_str().unwrap().to_string();

    let out_email = format!("img-out-{}@xcore.test", Uuid::new_v4());
    let (s, _, b) = request_bytes(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": out_email, "password": "Password123!", "full_name": "Dr. Out" })),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let reg_out: Value = serde_json::from_slice(&b).unwrap();
    let out_token = reg_out["accessToken"].as_str().unwrap().to_string();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (dentist_id, study_date, modality, folder_name) VALUES ($1, '2026-12-11', 'CT', $2) RETURNING id",
    )
    .bind(owner_id)
    .bind(&folder_name)
    .fetch_one(&pool)
    .await
    .unwrap();

    // Outsider gets 403
    let (status, _, _) = request_bytes(
        &app,
        Method::GET,
        &format!("/stream/{study_id}/axial/0"),
        Some(&out_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Owner streams axial, coronal, sagittal JPEG slices
    for (view, idx) in [("axial", 1), ("coronal", 2), ("sagittal", 3)] {
        let (status, headers, bytes) = request_bytes(
            &app,
            Method::GET,
            &format!("/stream/{study_id}/{view}/{idx}"),
            Some(&owner_token),
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "failed for {view}/{idx}");
        assert_eq!(headers.get(header::CONTENT_TYPE).unwrap(), "image/jpeg");
        assert_eq!(headers.get("X-View-Type").unwrap(), view);
        assert_eq!(&bytes[0..2], &[0xFF, 0xD8]);
    }

    // Out-of-bounds index -> 400
    let (oob_status, _, _) = request_bytes(
        &app,
        Method::GET,
        &format!("/stream/{study_id}/axial/99"),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(oob_status, StatusCode::BAD_REQUEST);

    // Invalid view -> 400
    let (bad_view, _, _) = request_bytes(
        &app,
        Method::GET,
        &format!("/stream/{study_id}/oblique/0"),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(bad_view, StatusCode::BAD_REQUEST);

    // Preview PNG
    let (prev_status, prev_headers, prev_bytes) = request_bytes(
        &app,
        Method::GET,
        &format!("/preview/{study_id}"),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(prev_status, StatusCode::OK);
    assert_eq!(prev_headers.get(header::CONTENT_TYPE).unwrap(), "image/png");
    assert_eq!(&prev_bytes[0..4], &[137, 80, 78, 71]);

    // Density histogram (full volume + ROI query params + invalid ROI validation)
    let (hist_status, _, hist_bytes) = request_bytes(
        &app,
        Method::GET,
        &format!("/density-histogram/{study_id}"),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(hist_status, StatusCode::OK);
    let hist_json: Value = serde_json::from_slice(&hist_bytes).unwrap();
    let full_voxels = hist_json["density_voxel_count"].as_u64().unwrap();
    assert!(full_voxels > 0);
    assert_eq!(hist_json["categories"].as_array().unwrap().len(), 4);
    assert_eq!(hist_json["calibration_mode"], "true_hu");
    assert!(hist_json["roi_volume_ml"].as_f64().unwrap() > 0.0);

    let (roi_status, _, roi_bytes) = request_bytes(
        &app,
        Method::GET,
        &format!(
            "/density-histogram/{study_id}?roi_x_min=0.0&roi_x_max=0.5&roi_y_min=0.0&roi_y_max=0.5&roi_z_min=0.33&roi_z_max=1.0"
        ),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(roi_status, StatusCode::OK);
    let roi_json: Value = serde_json::from_slice(&roi_bytes).unwrap();
    assert!(roi_json["density_voxel_count"].as_u64().unwrap() < full_voxels);
    assert!(
        roi_json["roi_volume_ml"].as_f64().unwrap() < hist_json["roi_volume_ml"].as_f64().unwrap()
    );
    assert_eq!(roi_json["roi_normalized"]["x_max"], 0.5);

    let (bad_roi_status, _, _) = request_bytes(
        &app,
        Method::GET,
        &format!("/density-histogram/{study_id}?roi_x_min=0.8&roi_x_max=0.2"),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(bad_roi_status, StatusCode::BAD_REQUEST);

    // Instances endpoint (enumerates static_2d_0_pano)
    let (inst_status, _, inst_bytes) = request_bytes(
        &app,
        Method::GET,
        &format!("/instances/{study_id}/static_2d_0_pano"),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(inst_status, StatusCode::OK);
    let inst_json: Value = serde_json::from_slice(&inst_bytes).unwrap();
    assert_eq!(inst_json["total"], 1);
    assert_eq!(inst_json["instances"][0]["source_kind"], "STATIC_PNG");

    // SR endpoint (no SR in this study -> hasReport: false)
    let (sr_status, _, sr_bytes) = request_bytes(
        &app,
        Method::GET,
        &format!("/sr/{study_id}"),
        Some(&owner_token),
        None,
    )
    .await;
    assert_eq!(sr_status, StatusCode::OK);
    let sr_json: Value = serde_json::from_slice(&sr_bytes).unwrap();
    assert_eq!(sr_json["hasReport"], false);

    // Public share_token access works without JWT
    let share_tok = format!("pub-{}", Uuid::new_v4());
    sqlx::query("INSERT INTO study_shares (study_id, token, expires_at) VALUES ($1, $2, $3)")
        .bind(study_id)
        .bind(&share_tok)
        .bind(Utc::now() + Duration::hours(1))
        .execute(&pool)
        .await
        .unwrap();

    let (pub_status, _, _) = request_bytes(
        &app,
        Method::GET,
        &format!("/preview/{study_id}?share_token={share_tok}"),
        None,
        None,
    )
    .await;
    assert_eq!(pub_status, StatusCode::OK);

    let _ = fs::remove_dir_all(PathBuf::from(storage_root));
}
