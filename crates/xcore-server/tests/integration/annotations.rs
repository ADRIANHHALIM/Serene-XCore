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
async fn annotations_instance_isolation_snapshots_review_and_readonly_enforcement() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from("./uploads"),
        jwt_secret: "phase4-annotations-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));
    let tag = Uuid::new_v4().to_string();

    // Register clinic owner (will be read-only clinic role on another dentist's study)
    let (_, clinic_owner_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("ann-cowner-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Clinic Owner",
            "clinic_name": format!("Ann Clinic {tag}")
        })),
    )
    .await;
    let clinic_id = clinic_owner_reg["memberships"][0]["clinic_id"]
        .as_i64()
        .unwrap();
    let clinic_owner_token = clinic_owner_reg["accessToken"]
        .as_str()
        .unwrap()
        .to_string();

    // Register dentist owner and attach to same clinic
    let (_, dentist_reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("ann-dentist-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. Annotator"
        })),
    )
    .await;
    let dentist_id = dentist_reg["user"]["id"].as_i64().unwrap();
    let dentist_token = dentist_reg["accessToken"].as_str().unwrap().to_string();
    sqlx::query(
        "INSERT INTO xcore_clinic_members (clinic_id, user_id, role, is_active) VALUES ($1, $2, 'dentist', TRUE)",
    )
    .bind(clinic_id)
    .bind(dentist_id)
    .execute(&pool)
    .await
    .unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (dentist_id, clinic_id, study_date, modality, folder_name) VALUES ($1, $2, '2026-12-12', 'PX', $3) RETURNING id",
    )
    .bind(dentist_id)
    .bind(clinic_id)
    .bind(format!("ann-study-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    // Save annotation on instance sop:img-1
    let ann_1_id = format!("ann-1-{tag}");
    let (s1, save1) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotations"),
        Some(&dentist_token),
        Some(json!({
            "series_uid": "1.2.3.px",
            "viewer_type": "2d",
            "source_instance_key": "sop:img-1",
            "annotations": [{
                "id": ann_1_id,
                "type": "arrow",
                "sop_instance_uid": "img-1",
                "coordinates": {
                    "start": { "x": 0.1, "y": 0.2 },
                    "end": { "x": 0.4, "y": 0.5 }
                },
                "label": "Caries 36",
                "metadata": {
                    "finding_type": "caries",
                    "severity": "S2",
                    "source_width": 1024,
                    "source_height": 768,
                    "tooth_number": "36",
                    "surface": "occlusal"
                }
            }]
        })),
    )
    .await;
    assert_eq!(s1, StatusCode::OK, "save1 failed: {save1}");
    assert_eq!(save1["annotations"].as_array().unwrap().len(), 1);

    // Save measurement on a different instance sop:img-2 (must not overwrite sop:img-1)
    let ann_2_id = format!("meas-2-{tag}");
    let (s2, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotations"),
        Some(&dentist_token),
        Some(json!({
            "series_uid": "1.2.3.px",
            "viewer_type": "2d",
            "source_instance_key": "sop:img-2",
            "annotations": [{
                "id": ann_2_id,
                "type": "measurement",
                "sop_instance_uid": "img-2",
                "coordinates": {
                    "start": { "x": 0.2, "y": 0.2 },
                    "end": { "x": 0.6, "y": 0.2 }
                },
                "label": "12.4 mm",
                "metadata": {
                    "source_width": 1024,
                    "source_height": 768
                }
            }]
        })),
    )
    .await;
    assert_eq!(s2, StatusCode::OK);

    // Verify strict instance isolation on re-fetch
    let (_, fetched_1) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/annotations?series_uid=1.2.3.px&viewer_type=2d&source_instance_key=sop:img-1"),
        Some(&dentist_token),
        None,
    )
    .await;
    assert_eq!(fetched_1["annotations"].as_array().unwrap().len(), 1);
    assert_eq!(fetched_1["annotations"][0]["id"], ann_1_id);

    let (_, fetched_2) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/annotations?series_uid=1.2.3.px&viewer_type=2d&source_instance_key=sop:img-2"),
        Some(&dentist_token),
        None,
    )
    .await;
    assert_eq!(fetched_2["annotations"].as_array().unwrap().len(), 1);
    assert_eq!(fetched_2["annotations"][0]["id"], ann_2_id);

    // Review workflow: approve ann_1_id
    let (rev_status, rev_body) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotations/review"),
        Some(&dentist_token),
        Some(json!({
            "review_status": "approved",
            "annotation_ids": [ann_1_id],
            "reviewer_comment": "Confirmed occlusal caries"
        })),
    )
    .await;
    assert_eq!(rev_status, StatusCode::OK, "review failed: {rev_body}");
    assert_eq!(rev_body["updated"], 1);
    assert_eq!(rev_body["annotations"][0]["review_status"], "approved");
    assert_eq!(rev_body["annotations"][0]["confidence_score"], 1.0);

    // Create snapshot with feature_state
    let (snap_status, snap_body) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotation-snapshots"),
        Some(&dentist_token),
        Some(json!({
            "series_uid": "1.2.3.px",
            "note": "Baseline session",
            "feature_state": { "zoom": 1.5, "invert": true },
            "annotations": []
        })),
    )
    .await;
    assert_eq!(snap_status, StatusCode::CREATED);
    let snapshot_id = snap_body["snapshot"]["id"].as_str().unwrap().to_string();
    assert_eq!(snap_body["snapshot"]["feature_state"]["zoom"], 1.5);

    // The same id from another study is refused aloud, and the first record stays as it was.
    let other_study: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (dentist_id, clinic_id, study_date, modality, folder_name) VALUES ($1, $2, '2026-12-12', 'PX', $3) RETURNING id",
    )
    .bind(dentist_id)
    .bind(clinic_id)
    .bind(format!("ann-other-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();
    let (taken, taken_body) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{other_study}/annotations"),
        Some(&dentist_token),
        Some(json!({
            "series_uid": "1.2.3.px",
            "viewer_type": "2d",
            "annotations": [{
                "id": ann_1_id,
                "type": "arrow",
                "coordinates": { "start": { "x": 0.7, "y": 0.7 }, "end": { "x": 0.8, "y": 0.8 } },
                "label": "Other patient",
                "metadata": { "finding_type": "caries", "severity": "S2", "source_width": 1024, "source_height": 768 }
            }]
        })),
    )
    .await;
    assert_eq!(taken, StatusCode::CONFLICT, "{taken_body}");
    let kept: (i64, Option<String>) =
        sqlx::query_as("SELECT study_id, label FROM study_annotations WHERE id = $1")
            .bind(&ann_1_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(kept, (study_id, Some("Caries 36".to_string())));

    // Clinic owner (read-only role) can READ annotations & snapshots, but CANNOT mutate (403)
    let (ro_get, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/studies/{study_id}/annotations"),
        Some(&clinic_owner_token),
        None,
    )
    .await;
    assert_eq!(ro_get, StatusCode::OK);

    let (ro_save, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotations"),
        Some(&clinic_owner_token),
        Some(json!({
            "series_uid": "1.2.3.px",
            "viewer_type": "2d",
            "annotations": []
        })),
    )
    .await;
    assert_eq!(ro_save, StatusCode::FORBIDDEN);

    let (ro_del_snap, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{study_id}/annotation-snapshots/{snapshot_id}"),
        Some(&clinic_owner_token),
        None,
    )
    .await;
    assert_eq!(ro_del_snap, StatusCode::FORBIDDEN);

    // Owner deletes snapshot
    let (del_snap, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{study_id}/annotation-snapshots/{snapshot_id}"),
        Some(&dentist_token),
        None,
    )
    .await;
    assert_eq!(del_snap, StatusCode::OK);
}
