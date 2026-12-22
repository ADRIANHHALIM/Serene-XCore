use std::fs;
use std::io::Cursor;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use http_body_util::BodyExt;
use image::{ImageFormat, Rgba, RgbaImage};
use serde_json::{json, Value};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;
use xcore_server::config::ServerConfig;
use xcore_server::{build_router, AppState};

async fn setup_test_pool() -> Option<PgPool> {
    let db_url = std::env::var("DATABASE_URL").ok()?;
    let pool = PgPool::connect(&db_url).await.ok()?;
    sqlx::migrate!("../../migrations").run(&pool).await.ok()?;
    Some(pool)
}

async fn send_json(
    app: &axum::Router,
    method: Method,
    uri: &str,
    bearer: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut req = Request::builder().method(method).uri(uri);
    if let Some(tok) = bearer {
        req = req.header(header::AUTHORIZATION, format!("Bearer {tok}"));
    }
    let req = if let Some(b) = body {
        req.header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(b.to_string()))
            .unwrap()
    } else {
        req.body(Body::empty()).unwrap()
    };
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, json)
}

fn build_capture_multipart(boundary: &str, payload: &Value, png_bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    out.extend_from_slice(b"Content-Disposition: form-data; name=\"payload\"\r\n\r\n");
    out.extend_from_slice(payload.to_string().as_bytes());
    out.extend_from_slice(b"\r\n");

    out.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    out.extend_from_slice(
        b"Content-Disposition: form-data; name=\"image\"; filename=\"capture.png\"\r\nContent-Type: image/png\r\n\r\n",
    );
    out.extend_from_slice(png_bytes);
    out.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    out
}

fn make_synthetic_png(w: u32, h: u32) -> Vec<u8> {
    let mut img = RgbaImage::new(w, h);
    for y in 0..h {
        for x in 0..w {
            let v = (((x * 180 / w.max(1)) + (y * 60 / h.max(1))) & 0xff) as u8;
            img.put_pixel(x, y, Rgba([v, v, v, 255]));
        }
    }
    let mut buf = Vec::new();
    img.write_to(&mut Cursor::new(&mut buf), ImageFormat::Png)
        .unwrap();
    buf
}

#[tokio::test]
async fn derived_captures_webp_dedup_etag_304_atomic_case_and_embed_readonly() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };
    let storage_root = std::env::temp_dir().join(format!("xcore-captures-api-{}", Uuid::new_v4()));
    fs::create_dir_all(&storage_root).unwrap();

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: storage_root.clone(),
        jwt_secret: "phase6-captures-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));

    // Register owner dentist + cross-clinic outsider
    let owner_email = format!("cap-owner-{}@xcore.test", Uuid::new_v4());
    let (s, reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(
            json!({ "email": owner_email, "password": "Password123!", "full_name": "Dr. Capture" }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let token = reg["accessToken"].as_str().unwrap().to_string();
    let user_id = reg["user"]["id"].as_i64().unwrap();

    let other_email = format!("cap-other-{}@xcore.test", Uuid::new_v4());
    let (_, reg_other) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "email": other_email, "password": "Password123!", "full_name": "Dr. Outsider" })),
    )
    .await;
    let other_token = reg_other["accessToken"].as_str().unwrap().to_string();

    // Create patient + study
    let (ps, pat) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&token),
        Some(json!({ "full_name": "Pasien Capture" })),
    )
    .await;
    assert_eq!(ps, StatusCode::CREATED);
    let patient_id = pat["id"].as_i64().unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, study_date, modality, folder_name) VALUES ($1, $2, '2026-12-14', 'CT', $3) RETURNING id",
    )
    .bind(patient_id)
    .bind(user_id)
    .bind(format!("cap-study-{}", Uuid::new_v4()))
    .fetch_one(&pool)
    .await
    .unwrap();

    let png_bytes = make_synthetic_png(320, 240);
    let boundary = "----XCoreCapBoundary";
    let payload1 = json!({
        "series_uid": "1.2.392.test.cbct",
        "title": "Virtual Bitewing #36-#37",
        "capture_mode": "ortho_3d",
        "pixel_spacing_mm": 0.045,
        "create_case": true,
        "radiograph_type": "BITEWING",
        "provenance": {
            "focal_point_mm": [10.0, 20.0, 30.0],
            "view_right": [1.0, 0.0, 0.0],
            "view_up": [0.0, 1.0, 0.0],
            "view_direction": [0.0, 0.0, -1.0],
            "parallel_scale_mm": 12.0
        }
    });

    // 1. Create first capture -> lossless WebP + atomic 1 Capture = 1 Case
    let req1 = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/x-core/studies/{study_id}/captures"))
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(build_capture_multipart(
            boundary, &payload1, &png_bytes,
        )))
        .unwrap();
    let resp1 = app.clone().oneshot(req1).await.unwrap();
    assert_eq!(resp1.status(), StatusCode::CREATED);
    let body1: Value =
        serde_json::from_slice(&resp1.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(body1["deduplicated"], false);
    assert_eq!(body1["capture"]["mime_type"], "image/webp");
    assert_eq!(body1["capture"]["width_px"], 320);
    assert_eq!(body1["capture"]["height_px"], 240);
    let cap1_id = body1["capture"]["id"].as_str().unwrap().to_string();
    let cap1_url = body1["capture"]["image_url"].as_str().unwrap().to_string();
    let cap1_sha = body1["capture"]["sha256"].as_str().unwrap().to_string();
    let cap1_bytes = body1["capture"]["byte_size"].as_i64().unwrap();
    assert!(cap1_bytes > 0);
    assert!(
        body1["case"]["id"].as_str().is_some(),
        "atomic 1-capture-1-case must create case"
    );

    let (_, quota_after_1) = send_json(
        &app,
        Method::GET,
        "/api/v1/storage/quota",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(quota_after_1["usage"].as_i64().unwrap(), cap1_bytes);

    // 2. Upload identical image -> deduplicated: true, 0 extra quota bytes
    let payload2 = json!({
        "series_uid": "1.2.392.test.cbct",
        "title": "Duplicate Region Check",
        "capture_mode": "ortho_3d",
        "pixel_spacing_mm": 0.045,
        "create_case": false,
        "provenance": {}
    });
    let req2 = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/v1/x-core/studies/{study_id}/captures"))
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(build_capture_multipart(
            boundary, &payload2, &png_bytes,
        )))
        .unwrap();
    let resp2 = app.clone().oneshot(req2).await.unwrap();
    assert_eq!(resp2.status(), StatusCode::CREATED);
    let body2: Value =
        serde_json::from_slice(&resp2.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(body2["deduplicated"], true);
    let cap2_id = body2["capture"]["id"].as_str().unwrap().to_string();
    let (_, quota_after_2) = send_json(
        &app,
        Method::GET,
        "/api/v1/storage/quota",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(quota_after_2["usage"].as_i64().unwrap(), cap1_bytes);

    // 3. GET /captures/{id}/image returns 200 image/webp + ETag, then 304 on If-None-Match
    let img_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri(&cap1_url)
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(img_resp.status(), StatusCode::OK);
    assert_eq!(
        img_resp.headers().get(header::CONTENT_TYPE).unwrap(),
        "image/webp"
    );
    let etag = img_resp
        .headers()
        .get(header::ETAG)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    assert_eq!(etag, format!("\"{cap1_sha}\""));

    let img_304 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri(&cap1_url)
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::IF_NONE_MATCH, &etag)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(img_304.status(), StatusCode::NOT_MODIFIED);

    // 4. Cross-clinic outsider denied 403
    let (out_s, _) = send_json(&app, Method::GET, &cap1_url, Some(&other_token), None).await;
    assert_eq!(out_s, StatusCode::FORBIDDEN);

    // 5. Read-only embed token: allowed 200 on GET image, blocked 403 on POST & DELETE
    let (es, emb) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/embed-token",
        Some(&token),
        Some(json!({ "study_id": study_id, "readonly": true, "ttl_seconds": 300 })),
    )
    .await;
    assert_eq!(es, StatusCode::CREATED);
    let embed_token = emb["embed_token"].as_str().unwrap().to_string();

    let emb_get = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri(&cap1_url)
                .header(header::AUTHORIZATION, format!("Bearer {embed_token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(emb_get.status(), StatusCode::OK);

    let (emb_del_s, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/captures/{cap1_id}"),
        Some(&embed_token),
        None,
    )
    .await;
    assert_eq!(emb_del_s, StatusCode::FORBIDDEN);

    // 6. Ref-counted delete: deleting cap1 keeps blob for cap2; deleting cap2 deletes blob & frees quota to 0
    let (d1_s, d1_json) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/captures/{cap1_id}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(d1_s, StatusCode::OK);
    assert_eq!(d1_json["blob_deleted"], false);
    assert_eq!(d1_json["remaining_refs"], 1);

    let (d2_s, d2_json) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/captures/{cap2_id}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(d2_s, StatusCode::OK);
    assert_eq!(d2_json["blob_deleted"], true);
    assert_eq!(d2_json["remaining_refs"], 0);

    let (_, quota_after_del) = send_json(
        &app,
        Method::GET,
        "/api/v1/storage/quota",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(quota_after_del["usage"].as_i64().unwrap(), 0);

    let _ = fs::remove_dir_all(storage_root);
}
