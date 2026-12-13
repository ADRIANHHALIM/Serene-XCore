use std::fs;
use std::io::Write;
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

fn build_synthetic_morita_bytes() -> Vec<u8> {
    let xml = b"<?xml version='1.0' encoding='Shift_JIS' ?><JmVolume><Attribute><tfXGridSize value=\"0.25\"/><tfYGridSize value=\"0.25\"/><tfZGridSize value=\"0.25\"/></Attribute></JmVolume>";
    let mut out = Vec::new();
    out.write_all(&17u32.to_le_bytes()).unwrap();
    out.write_all(b"JmVolumeVersion=1").unwrap();
    out.write_all(&(xml.len() as u32).to_le_bytes()).unwrap();
    out.write_all(xml).unwrap();
    out.write_all(&8u32.to_le_bytes()).unwrap();
    out.write_all(b"CArray3D").unwrap();
    for bound in [0i32, 3, 0, 3, 0, 3] {
        out.write_all(&bound.to_le_bytes()).unwrap();
    }
    for i in 0..64i16 {
        out.write_all(&(i * 15 - 100).to_le_bytes()).unwrap();
    }
    out
}

fn build_multipart_body(boundary: &str, folder_name: &str, files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut body = Vec::new();
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"originalFolderName\"\r\n\r\n{folder_name}\r\n"
        )
        .as_bytes(),
    );
    for (filename, content) in files {
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{filename}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(content);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    body
}

#[tokio::test]
async fn study_upload_gallery_assign_patient_and_delete_lifecycle() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let storage_root = std::env::temp_dir().join(format!("xcore-studies-{}", Uuid::new_v4()));
    fs::create_dir_all(&storage_root).unwrap();

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: storage_root.clone(),
        jwt_secret: "phase4-studies-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));

    // Register dentist
    let email = format!("study-owner-{}@xcore.test", Uuid::new_v4());
    let (s, reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": email,
            "password": "Password123!",
            "full_name": "Dr. Radiologist"
        })),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let token = reg["accessToken"].as_str().unwrap().to_string();

    // Create a patient
    let (ps, patient) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&token),
        Some(json!({ "full_name": "Siti Rahma" })),
    )
    .await;
    assert_eq!(ps, StatusCode::CREATED);
    let patient_id = patient["id"].as_i64().unwrap();

    // Upload multipart study containing a Morita .vol + a 2D PNG
    let morita_bytes = build_synthetic_morita_bytes();
    let boundary = "----XCoreTestBoundary41";
    let body = build_multipart_body(
        boundary,
        "Morita_CBCT_Case",
        &[("CT_0.vol", &morita_bytes), ("Panoramik.png", b"pngbytes")],
    );

    let upload_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/x-core/upload")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body))
        .unwrap();

    let upload_resp = app.clone().oneshot(upload_req).await.unwrap();
    assert_eq!(upload_resp.status(), StatusCode::OK);
    let upload_bytes = upload_resp.into_body().collect().await.unwrap().to_bytes();
    let upload_json: Value = serde_json::from_slice(&upload_bytes).unwrap();
    let study_id = upload_json["id"].as_i64().unwrap();
    let folder_name = upload_json["folderName"].as_str().unwrap().to_string();
    assert!(upload_json["study"]["patientId"].is_null());
    assert_eq!(upload_json["study"]["series"].as_array().unwrap().len(), 2);

    // Wait briefly for background VTI conversion
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;

    // Storage quota usage increased
    let (qs, quota_after_upload) = send_json(
        &app,
        Method::GET,
        "/api/v1/storage/quota",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(qs, StatusCode::OK);
    assert!(quota_after_upload["usage"].as_i64().unwrap() > 0);

    // List studies in gallery
    let (ls, list_json) = send_json(
        &app,
        Method::GET,
        "/api/v1/x-core/studies?q=Morita",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(ls, StatusCode::OK);
    assert_eq!(list_json.as_array().unwrap().len(), 1);
    assert_eq!(list_json[0]["id"], study_id);

    // Get study detail with scanned series cards
    let (ds, detail_json) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(ds, StatusCode::OK);
    assert_eq!(detail_json["total_series"], 2);

    // Assign patient to study
    let (as_status, assign_json) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/x-core/studies/{study_id}/patient"),
        Some(&token),
        Some(json!({ "patientId": patient_id })),
    )
    .await;
    assert_eq!(as_status, StatusCode::OK);
    assert_eq!(assign_json["changed"], true);
    assert_eq!(assign_json["study"]["patientId"], patient_id);

    // Verify audit row created in imaging_study_patient_assignments
    let audit_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM imaging_study_patient_assignments WHERE study_id = $1 AND patient_id = $2",
    )
    .bind(study_id)
    .bind(patient_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit_count, 1);

    // Unassign patient
    let (un_status, unassign_json) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/x-core/studies/{study_id}/patient"),
        Some(&token),
        Some(json!({ "patientId": null })),
    )
    .await;
    assert_eq!(un_status, StatusCode::OK);
    assert!(unassign_json["study"]["patientId"].is_null());

    // Delete study -> files removed and quota released back to 0
    let (del_status, del_json) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{study_id}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(del_status, StatusCode::OK);
    assert_eq!(del_json["deleted"], true);
    assert!(!storage_root.join(&folder_name).exists());

    let (_, quota_after_delete) = send_json(
        &app,
        Method::GET,
        "/api/v1/storage/quota",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(quota_after_delete["usage"], 0);

    let _ = fs::remove_dir_all(PathBuf::from(storage_root));
}

#[tokio::test]
async fn upload_ignores_os_junk_files_and_succeeds_cleanly() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let storage_root = std::env::temp_dir().join(format!("xcore-studies-junk-{}", Uuid::new_v4()));
    fs::create_dir_all(&storage_root).unwrap();

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: storage_root.clone(),
        jwt_secret: "phase2-upload-junk-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));

    let email = format!("study-junk-{}@xcore.test", Uuid::new_v4());
    let (s, reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": email,
            "password": "Password123!",
            "full_name": "Dr. Junk Filter"
        })),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let token = reg["accessToken"].as_str().unwrap().to_string();

    let morita_bytes = build_synthetic_morita_bytes();
    let boundary = "----XCoreTestJunkBoundary";
    let body = build_multipart_body(
        boundary,
        "RSGM_Clean_Test",
        &[
            ("RSGM_Clean_Test/.DS_Store", b"macos-finder-junk"),
            ("RSGM_Clean_Test/._CT_0.vol", b"appledouble-junk"),
            ("__MACOSX/RSGM_Clean_Test/._Panoramik.png", b"macosx-junk"),
            ("RSGM_Clean_Test/Thumbs.db", b"windows-thumb-junk"),
            ("RSGM_Clean_Test/CT_0.vol", &morita_bytes),
            ("RSGM_Clean_Test/Panoramik.png", b"pngbytes"),
        ],
    );

    let upload_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/x-core/upload")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body))
        .unwrap();

    let upload_resp = app.clone().oneshot(upload_req).await.unwrap();
    assert_eq!(upload_resp.status(), StatusCode::OK);
    let upload_bytes = upload_resp.into_body().collect().await.unwrap().to_bytes();
    let upload_json: Value = serde_json::from_slice(&upload_bytes).unwrap();
    let folder_name = upload_json["folderName"].as_str().unwrap();

    assert_eq!(upload_json["study"]["metadata"]["fileCount"], 2);
    assert_eq!(upload_json["study"]["metadata"]["ignoredJunkCount"], 4);
    assert_eq!(
        upload_json["study"]["sizeInBytes"].as_i64().unwrap(),
        (morita_bytes.len() + b"pngbytes".len()) as i64
    );

    let study_dir = storage_root.join(folder_name);
    assert!(!study_dir.join("RSGM_Clean_Test/.DS_Store").exists());
    assert!(!study_dir.join("RSGM_Clean_Test/Thumbs.db").exists());
    assert!(!study_dir.join("__MACOSX").exists());

    let _ = fs::remove_dir_all(storage_root);
}

#[tokio::test]
async fn upload_failures_clean_up_disk_and_preserve_quota_atomically() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let storage_root =
        std::env::temp_dir().join(format!("xcore-studies-atomic-{}", Uuid::new_v4()));
    fs::create_dir_all(&storage_root).unwrap();

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: storage_root.clone(),
        jwt_secret: "phase2-upload-atomic-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));

    let email = format!("study-atomic-{}@xcore.test", Uuid::new_v4());
    let (s, reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": email,
            "password": "Password123!",
            "full_name": "Dr. Atomic"
        })),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let token = reg["accessToken"].as_str().unwrap().to_string();
    let user_id = reg["user"]["id"].as_i64().unwrap();

    // 1. Upload containing ONLY OS junk files -> 400, 0 orphan dirs, 0 quota used
    let boundary = "----XCoreAtomicBoundary1";
    let only_junk_body = build_multipart_body(
        boundary,
        "OnlyJunk",
        &[
            ("OnlyJunk/.DS_Store", b"junk"),
            ("OnlyJunk/._hidden", b"junk"),
        ],
    );
    let resp1 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/x-core/upload")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(only_junk_body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp1.status(), StatusCode::BAD_REQUEST);
    assert_eq!(fs::read_dir(&storage_root).unwrap().count(), 0);

    let (_, quota1) = send_json(
        &app,
        Method::GET,
        "/api/v1/storage/quota",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(quota1["usage"], 0);

    // 2. Upload containing unparseable non-imaging text -> 400 after quota reservation,
    //    RAII rollback removes directory AND releases quota back to 0.
    let garbage_body = build_multipart_body(
        boundary,
        "NotMedical",
        &[("NotMedical/notes.txt", b"plain text not a dicom or radiograph")],
    );
    let resp2 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/x-core/upload")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(garbage_body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp2.status(), StatusCode::BAD_REQUEST);
    assert_eq!(fs::read_dir(&storage_root).unwrap().count(), 0);

    let (_, quota2) = send_json(
        &app,
        Method::GET,
        "/api/v1/storage/quota",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(quota2["usage"], 0);

    // 3. Lower user's quota limit below payload size -> 413, 0 orphan dirs, quota unchanged
    sqlx::query("UPDATE xcore_storage_quotas SET storage_limit = 64 WHERE user_id = $1")
        .bind(user_id)
        .execute(&pool)
        .await
        .unwrap();

    let morita_bytes = build_synthetic_morita_bytes();
    assert!(morita_bytes.len() > 64);
    let over_quota_body = build_multipart_body(
        boundary,
        "OverQuotaCase",
        &[("OverQuotaCase/CT_0.vol", &morita_bytes)],
    );
    let resp3 = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/x-core/upload")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(
                    header::CONTENT_TYPE,
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(over_quota_body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp3.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(fs::read_dir(&storage_root).unwrap().count(), 0);

    let (_, quota3) = send_json(
        &app,
        Method::GET,
        "/api/v1/storage/quota",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(quota3["usage"], 0);

    let _ = fs::remove_dir_all(storage_root);
}
