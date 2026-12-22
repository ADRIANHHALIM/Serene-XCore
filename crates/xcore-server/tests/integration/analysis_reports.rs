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
use xcore_report::fingerprint::sha256_hex;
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

fn synthetic_png_data_url(seed: u32) -> String {
    let img = ImageBuffer::from_fn(320, 320, |x, y| {
        let fx = (x as f64) / 320.0;
        let fy = (y as f64) / 320.0;
        let v = ((fx * 19.0 + seed as f64).sin() * 50.0 + (fy * 13.0).cos() * 50.0 + 125.0)
            .clamp(14.0, 242.0) as u8;
        Luma([v])
    });
    let mut cursor = Cursor::new(Vec::new());
    img.write_to(&mut cursor, ImageFormat::Png).unwrap();
    format!(
        "data:image/png;base64,{}",
        STANDARD.encode(cursor.into_inner())
    )
}

#[tokio::test]
async fn preflight_staleness_and_immutable_pdf_versioning_lifecycle() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let tag = Uuid::new_v4().to_string();
    let temp_storage = std::env::temp_dir().join(format!("xcore-reports-test-{tag}"));
    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from(&temp_storage),
        jwt_secret: "phase5-reports-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));

    // Clinic owner (read-only on colleague's case)
    let (_, co_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("rpt-co-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Clinic Director",
            "clinic_name": format!("Report Clinic {tag}")
        })),
    )
    .await;
    let clinic_id = co_reg["memberships"][0]["clinic_id"].as_i64().unwrap();
    let clinic_owner_token = co_reg["accessToken"].as_str().unwrap().to_string();

    // Dentist owner
    let (_, dr_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("rpt-dr-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. Report Author"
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

    let (_, pat) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&dr_token),
        Some(json!({ "full_name": "Pasien Laporan" })),
    )
    .await;
    let patient_id = pat["id"].as_i64().unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, clinic_id, study_date, modality, folder_name) VALUES ($1, $2, $3, '2026-12-12', 'PX', $4) RETURNING id",
    )
    .bind(patient_id)
    .bind(dr_id)
    .bind(clinic_id)
    .bind(format!("rpt-study-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    // Seed annotation + measurement on sop:rpt-1
    let ann_id = format!("ann-rpt-{tag}");
    let meas_id = format!("meas-rpt-{tag}");
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotations"),
        Some(&dr_token),
        Some(json!({
            "series_uid": "1.2.3.rpt",
            "viewer_type": "2d",
            "source_instance_key": "sop:rpt-1",
            "annotations": [
                {
                    "id": ann_id,
                    "type": "circle",
                    "coordinates": {
                        "start": { "x": 0.3, "y": 0.4 },
                        "end": { "x": 0.5, "y": 0.6 }
                    },
                    "label": "Apical radiolucency",
                    "metadata": { "finding_type": "periapical_lesion", "severity": "S2" }
                },
                {
                    "id": meas_id,
                    "type": "measurement",
                    "coordinates": { "start": { "x": 0.3, "y": 0.4 }, "end": { "x": 0.5, "y": 0.6 } },
                    "label": "3.45 mm",
                    "metadata": { "finding_type": "measurement", "distance_mm": 3.45, "clinical_record_type": "measurement" }
                }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Create Analysis Case
    let (st, created) = send_json(
        &app,
        Method::POST,
        "/api/v1/x-core/analysis-cases",
        Some(&dr_token),
        Some(json!({
            "patient_id": patient_id,
            "title": "Laporan Endodontik 36",
            "clinical_data": { "chief_complaint": "Nyeri ketuk gigi 36" },
            "conclusion": "Periapikal periodontitis kronis gigi 36.",
            "items": [
                {
                    "study_id": study_id,
                    "series_uid": "1.2.3.rpt",
                    "sop_instance_uid": "rpt-1",
                    "viewer_type": "2d",
                    "radiograph_type": "PERIAPICAL",
                    "tooth_numbers": ["36"],
                    "display_order": 0,
                    "structured_findings": [
                        {
                            "id": Uuid::new_v4().to_string(),
                            "marker_number": 1,
                            "tooth_numbers": ["36"],
                            "title": "Lesi apikal",
                            "description": "Radiolusensi berbatas tegas pada akar distal.",
                            "annotation_id": ann_id,
                            "measurement_id": meas_id
                        }
                    ]
                }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "created={created}");
    let case_id = created["case"]["id"].as_str().unwrap().to_string();
    let item_id = created["case"]["items"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();

    // 1. Preflight is MISSING before render upload, and generate report returns 409
    let (st, pre) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports/preflight"),
        Some(&dr_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(pre["preflight"]["ready"], false);
    assert_eq!(pre["preflight"]["issues"][0]["status"], "MISSING");

    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports"),
        Some(&dr_token),
        Some(json!({ "status": "DRAFT" })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);

    // Upload CLEAN + ANNOTATED renders -> preflight becomes READY
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/items/{item_id}/render"),
        Some(&dr_token),
        Some(json!({
            "renders": {
                "ANNOTATED": {
                    "data_url": synthetic_png_data_url(10),
                    "metadata": { "report_render_version": 2, "marker_count": 1 }
                },
                "CLEAN": {
                    "data_url": synthetic_png_data_url(11),
                    "metadata": { "report_render_version": 2 }
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, pre_ready) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports/preflight"),
        Some(&clinic_owner_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(pre_ready["preflight"]["ready"], true);

    // Read-only clinic owner cannot generate report (403)
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports"),
        Some(&clinic_owner_token),
        Some(json!({ "status": "DRAFT" })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // 2. Generate Report v1 -> valid PDF + SHA-256 checksum verified
    let (st, v1_body) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports"),
        Some(&dr_token),
        Some(json!({ "status": "DRAFT" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "v1={v1_body}");
    let v1_id = v1_body["report"]["id"].as_str().unwrap().to_string();
    let v1_checksum = v1_body["report"]["checksum"].as_str().unwrap().to_string();
    assert_eq!(v1_body["report"]["version"], 1);
    assert_eq!(v1_body["report"]["status"], "DRAFT");

    let req = Request::builder()
        .method(Method::GET)
        .uri(format!(
            "/api/v1/x-core/analysis-cases/{case_id}/reports/{v1_id}/pdf"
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
        "application/pdf"
    );
    assert_eq!(
        resp.headers().get(header::ETAG).unwrap().to_str().unwrap(),
        format!("\"{v1_checksum}\"")
    );
    let v1_pdf_bytes = resp.into_body().collect().await.unwrap().to_bytes();
    assert!(v1_pdf_bytes.starts_with(b"%PDF-"));
    assert_eq!(sha256_hex(&v1_pdf_bytes), v1_checksum);

    // 3. Mutate annotation -> preflight automatically becomes STALE & generate is rejected
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotations"),
        Some(&dr_token),
        Some(json!({
            "series_uid": "1.2.3.rpt",
            "viewer_type": "2d",
            "source_instance_key": "sop:rpt-1",
            "annotations": [
                {
                    "id": ann_id,
                    "type": "circle",
                    "coordinates": {
                        "start": { "x": 0.32, "y": 0.41 },
                        "end": { "x": 0.52, "y": 0.61 }
                    },
                    "label": "Updated apical radiolucency",
                    "metadata": { "finding_type": "periapical_lesion", "severity": "S2" }
                },
                {
                    "id": meas_id,
                    "type": "measurement",
                    "coordinates": { "start": { "x": 0.3, "y": 0.4 }, "end": { "x": 0.52, "y": 0.62 } },
                    "label": "3.80 mm",
                    "metadata": { "finding_type": "measurement", "distance_mm": 3.80, "clinical_record_type": "measurement" }
                }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, pre_stale) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports/preflight"),
        Some(&dr_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(pre_stale["preflight"]["ready"], false);
    assert_eq!(pre_stale["preflight"]["issues"][0]["status"], "STALE");

    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports"),
        Some(&dr_token),
        Some(json!({ "status": "FINAL" })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);

    // 4. Re-upload render -> generate Report v2 (FINAL) -> v1 remains completely immutable
    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/items/{item_id}/render"),
        Some(&dr_token),
        Some(json!({
            "renders": {
                "ANNOTATED": {
                    "data_url": synthetic_png_data_url(20),
                    "metadata": { "report_render_version": 2, "marker_count": 1 }
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, v2_body) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports"),
        Some(&dr_token),
        Some(json!({ "status": "FINALIZED" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "v2={v2_body}");
    assert_eq!(v2_body["report"]["version"], 2);
    assert_eq!(v2_body["report"]["status"], "FINAL");
    let v2_checksum = v2_body["report"]["checksum"].as_str().unwrap().to_string();
    assert_ne!(v1_checksum, v2_checksum);

    // List reports returns both versions ordered DESC
    let (st, list_body) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports"),
        Some(&dr_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let reports = list_body["reports"].as_array().unwrap();
    assert_eq!(reports.len(), 2);
    assert_eq!(reports[0]["version"], 2);
    assert_eq!(reports[1]["version"], 1);
    assert_eq!(reports[1]["checksum"], v1_checksum);

    // Re-download v1 and verify bytes are byte-for-byte identical to original v1
    let req_v1_again = Request::builder()
        .method(Method::GET)
        .uri(format!(
            "/api/v1/x-core/analysis-cases/{case_id}/reports/{v1_id}/pdf"
        ))
        .header(header::AUTHORIZATION, format!("Bearer {dr_token}"))
        .body(Body::empty())
        .unwrap();
    let resp_v1_again = app.clone().oneshot(req_v1_again).await.unwrap();
    assert_eq!(resp_v1_again.status(), StatusCode::OK);
    let v1_again_bytes = resp_v1_again
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes();
    assert_eq!(v1_again_bytes, v1_pdf_bytes);

    let _ = std::fs::remove_dir_all(&temp_storage);
}
