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
async fn analysis_case_crud_fdi_reorder_finding_binding_and_readonly_enforcement() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from("./uploads"),
        jwt_secret: "phase5-cases-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));
    let tag = Uuid::new_v4().to_string();

    // Register clinic owner (read-only role on colleague's case)
    let (_, co_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("case-co-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Clinic Director",
            "clinic_name": format!("Case Clinic {tag}")
        })),
    )
    .await;
    let clinic_id = co_reg["memberships"][0]["clinic_id"].as_i64().unwrap();
    let clinic_owner_token = co_reg["accessToken"].as_str().unwrap().to_string();

    // Register dentist in same clinic
    let (_, dr_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("case-dr-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. Case Author"
        })),
    )
    .await;
    let dentist_id = dr_reg["user"]["id"].as_i64().unwrap();
    let dentist_token = dr_reg["accessToken"].as_str().unwrap().to_string();
    sqlx::query(
        "INSERT INTO xcore_clinic_members (clinic_id, user_id, role, is_active) VALUES ($1, $2, 'dentist', TRUE)",
    )
    .bind(clinic_id)
    .bind(dentist_id)
    .execute(&pool)
    .await
    .unwrap();

    // Create clinic-scoped patient & study
    let (_, pat) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&dentist_token),
        Some(json!({ "full_name": "Pasien Analisis" })),
    )
    .await;
    let patient_id = pat["id"].as_i64().unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, clinic_id, study_date, modality, folder_name) VALUES ($1, $2, $3, '2026-12-12', 'PX', $4) RETURNING id",
    )
    .bind(patient_id)
    .bind(dentist_id)
    .bind(clinic_id)
    .bind(format!("case-study-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    // Seed annotation on sop:pa-1 so structured_findings can bind to it
    let ann_id = format!("ann-pa-{tag}");
    let (as_status, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotations"),
        Some(&dentist_token),
        Some(json!({
            "series_uid": "1.2.3.pa",
            "viewer_type": "2d",
            "source_instance_key": "sop:pa-1",
            "annotations": [{
                "id": ann_id,
                "type": "circle",
                "sop_instance_uid": "pa-1",
                "coordinates": {
                    "start": { "x": 0.2, "y": 0.2 },
                    "end": { "x": 0.4, "y": 0.4 }
                },
                "metadata": { "finding_type": "periapical_lesion", "severity": "S2" }
            }]
        })),
    )
    .await;
    assert_eq!(as_status, StatusCode::OK);

    // Invalid FDI (PERIAPICAL without tooth_numbers) -> 400
    let (bad_fdi, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/x-core/analysis-cases",
        Some(&dentist_token),
        Some(json!({
            "patient_id": patient_id,
            "title": "Invalid PA",
            "items": [{
                "study_id": study_id,
                "series_uid": "1.2.3.pa",
                "sop_instance_uid": "pa-1",
                "viewer_type": "2d",
                "radiograph_type": "PERIAPICAL",
                "tooth_numbers": []
            }]
        })),
    )
    .await;
    assert_eq!(bad_fdi, StatusCode::BAD_REQUEST);

    // Invalid finding annotation link -> 409
    let (bad_link, _) = send_json(
        &app,
        Method::POST,
        "/api/v1/x-core/analysis-cases",
        Some(&dentist_token),
        Some(json!({
            "patient_id": patient_id,
            "title": "Broken Link",
            "items": [{
                "study_id": study_id,
                "series_uid": "1.2.3.pa",
                "sop_instance_uid": "pa-1",
                "viewer_type": "2d",
                "radiograph_type": "PERIAPICAL",
                "tooth_numbers": ["36"],
                "structured_findings": [{
                    "id": Uuid::new_v4().to_string(),
                    "marker_number": 1,
                    "annotation_id": "non-existent-ann",
                    "description": "Missing annotation"
                }]
            }]
        })),
    )
    .await;
    assert_eq!(bad_link, StatusCode::CONFLICT);

    // Create valid 2-item case (PA 36 + Panoramic)
    let item1_id = Uuid::new_v4().to_string();
    let item2_id = Uuid::new_v4().to_string();
    let (cs, created) = send_json(
        &app,
        Method::POST,
        "/api/v1/x-core/analysis-cases",
        Some(&dentist_token),
        Some(json!({
            "patient_id": patient_id,
            "title": "Endo Case 36",
            "items": [
                {
                    "id": item1_id,
                    "study_id": study_id,
                    "series_uid": "1.2.3.pa",
                    "sop_instance_uid": "pa-1",
                    "source_kind": "DICOM",
                    "viewer_type": "2d",
                    "radiograph_type": "PERIAPICAL",
                    "tooth_numbers": ["36"],
                    "display_order": 0,
                    "structured_findings": [{
                        "id": Uuid::new_v4().to_string(),
                        "marker_number": 1,
                        "annotation_id": ann_id,
                        "tooth_numbers": ["36"],
                        "description": "Radiolusensi apikal pada gigi 36"
                    }]
                },
                {
                    "id": item2_id,
                    "study_id": study_id,
                    "series_uid": "1.2.3.pano",
                    "sop_instance_uid": "pano-1",
                    "source_kind": "DICOM",
                    "viewer_type": "2d",
                    "radiograph_type": "PANORAMIC",
                    "tooth_numbers": [],
                    "display_order": 1
                }
            ]
        })),
    )
    .await;
    assert_eq!(cs, StatusCode::CREATED, "create case failed: {created}");
    let case_id = created["case"]["id"].as_str().unwrap().to_string();
    assert_eq!(created["case"]["items"].as_array().unwrap().len(), 2);

    // Reorder items (swap display_order 0 <-> 1)
    let (us, updated) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&dentist_token),
        Some(json!({
            "title": "Endo Case 36 Reordered",
            "items": [
                {
                    "id": item2_id,
                    "study_id": study_id,
                    "series_uid": "1.2.3.pano",
                    "sop_instance_uid": "pano-1",
                    "viewer_type": "2d",
                    "radiograph_type": "PANORAMIC",
                    "tooth_numbers": [],
                    "display_order": 0
                },
                {
                    "id": item1_id,
                    "study_id": study_id,
                    "series_uid": "1.2.3.pa",
                    "sop_instance_uid": "pa-1",
                    "viewer_type": "2d",
                    "radiograph_type": "PERIAPICAL",
                    "tooth_numbers": ["36"],
                    "display_order": 1
                }
            ]
        })),
    )
    .await;
    assert_eq!(us, StatusCode::OK, "reorder failed: {updated}");
    assert_eq!(updated["case"]["items"][0]["id"], item2_id);
    assert_eq!(updated["case"]["items"][1]["id"], item1_id);

    // Clinic read-only role can READ case (200) but CANNOT update or delete (403)
    let (ro_get, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&clinic_owner_token),
        None,
    )
    .await;
    assert_eq!(ro_get, StatusCode::OK);

    let (ro_put, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&clinic_owner_token),
        Some(json!({ "title": "Unauthorized Edit" })),
    )
    .await;
    assert_eq!(ro_put, StatusCode::FORBIDDEN);

    let (ro_del, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&clinic_owner_token),
        None,
    )
    .await;
    assert_eq!(ro_del, StatusCode::FORBIDDEN);

    // Owner deletes case -> 204
    let (del_status, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&dentist_token),
        None,
    )
    .await;
    assert_eq!(del_status, StatusCode::NO_CONTENT);
}
