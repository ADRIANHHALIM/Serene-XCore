use std::io::Cursor;
use std::path::PathBuf;
use std::sync::Arc;

use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{header, HeaderMap, Method, Request, StatusCode};
use axum::routing::post;
use axum::Router;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use http_body_util::BodyExt;
use image::{ImageBuffer, ImageFormat, Luma};
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use tokio::net::TcpListener;
use tokio::sync::Mutex;
use tower::ServiceExt;
use uuid::Uuid;
use xcore_server::config::ServerConfig;
use xcore_server::webhooks::{compute_hmac_signature, dispatch_due_batch};
use xcore_server::{build_router, run_migrations, AppState};

#[derive(Debug, Clone)]
struct CapturedWebhook {
    event: String,
    delivery_id: String,
    signature: String,
    raw_body: Vec<u8>,
}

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
    app: &Router,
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
async fn webhook_outbox_dispatches_signed_report_event_and_retries_on_500() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };
    let _webhook_guard = crate::WEBHOOK_DISPATCH_LOCK.lock().await;

    // Start local mock webhook receiver
    let captured: Arc<Mutex<Vec<CapturedWebhook>>> = Arc::new(Mutex::new(Vec::new()));
    let receiver_app = Router::new()
        .route(
            "/ok",
            post(
                |State(store): State<Arc<Mutex<Vec<CapturedWebhook>>>>,
                 headers: HeaderMap,
                 body: Bytes| async move {
                    let entry = CapturedWebhook {
                        event: headers
                            .get("x-xcore-event")
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or_default()
                            .to_string(),
                        delivery_id: headers
                            .get("x-xcore-delivery-id")
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or_default()
                            .to_string(),
                        signature: headers
                            .get("x-xcore-signature-256")
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or_default()
                            .to_string(),
                        raw_body: body.to_vec(),
                    };
                    store.lock().await.push(entry);
                    StatusCode::OK
                },
            ),
        )
        .route(
            "/fail",
            post(|| async { StatusCode::INTERNAL_SERVER_ERROR }),
        )
        .with_state(captured.clone());

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let recv_addr = listener.local_addr().unwrap();
    let receiver_handle = tokio::spawn(async move {
        let _ = axum::serve(listener, receiver_app).await;
    });

    let tag = Uuid::new_v4().to_string();
    let temp_storage = std::env::temp_dir().join(format!("xcore-webhooks-test-{tag}"));
    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: PathBuf::from(&temp_storage),
        jwt_secret: "phase7-webhooks-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));

    let (_, reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("wh-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. Webhook",
            "clinic_name": format!("Webhook Clinic {tag}")
        })),
    )
    .await;
    let user_id = reg["user"]["id"].as_i64().unwrap();
    let clinic_id = reg["memberships"][0]["clinic_id"].as_i64().unwrap();
    let token = reg["accessToken"].as_str().unwrap().to_string();

    let secret = format!("whsec_test_secret_{}", &tag[..8]);
    let (st, ok_sub) = send_json(
        &app,
        Method::POST,
        "/api/v1/webhooks",
        Some(&token),
        Some(json!({
            "target_url": format!("http://{recv_addr}/ok"),
            "secret_key": secret,
            "events": ["case.updated", "report.generated"]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "ok_sub={ok_sub}");
    let ok_sub_id = ok_sub["webhook"]["id"].as_str().unwrap().to_string();

    let (st, fail_sub) = send_json(
        &app,
        Method::POST,
        "/api/v1/webhooks",
        Some(&token),
        Some(json!({
            "target_url": format!("http://{recv_addr}/fail"),
            "secret_key": "whsec_fail_secret_123456",
            "events": ["case.updated"]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let fail_sub_id = fail_sub["webhook"]["id"].as_str().unwrap().to_string();

    // Create patient with external_patient_ref, study, annotation, case, render, report
    let ext_ref = format!("EMR-WH-{}", &tag[..8]);
    let (_, pat) = send_json(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&token),
        Some(json!({
            "full_name": "Webhook Patient",
            "external_patient_ref": ext_ref
        })),
    )
    .await;
    let patient_id = pat["id"].as_i64().unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (patient_id, dentist_id, clinic_id, study_date, modality, folder_name) VALUES ($1, $2, $3, '2026-12-12', 'PX', $4) RETURNING id",
    )
    .bind(patient_id)
    .bind(user_id)
    .bind(clinic_id)
    .bind(format!("wh-study-{tag}"))
    .fetch_one(&pool)
    .await
    .unwrap();

    let ann_id = format!("ann-wh-{tag}");
    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotations"),
        Some(&token),
        Some(json!({
            "series_uid": "1.2.3.wh",
            "viewer_type": "2d",
            "source_instance_key": "sop:wh-1",
            "annotations": [{
                "id": ann_id,
                "type": "circle",
                "coordinates": { "start": { "x": 0.2, "y": 0.2 }, "end": { "x": 0.5, "y": 0.5 } },
                "label": "Lesion",
                "metadata": { "finding_type": "periapical_lesion", "severity": "S2" }
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, case_res) = send_json(
        &app,
        Method::POST,
        "/api/v1/x-core/analysis-cases",
        Some(&token),
        Some(json!({
            "patient_id": patient_id,
            "title": "Webhook Report Case",
            "items": [{
                "study_id": study_id,
                "series_uid": "1.2.3.wh",
                "sop_instance_uid": "wh-1",
                "viewer_type": "2d",
                "radiograph_type": "PERIAPICAL",
                "tooth_numbers": ["11"],
                "display_order": 0,
                "structured_findings": [{
                    "id": Uuid::new_v4().to_string(),
                    "marker_number": 1,
                    "tooth_numbers": ["11"],
                    "description": "Webhook finding",
                    "annotation_id": ann_id
                }]
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let case_id = case_res["case"]["id"].as_str().unwrap().to_string();
    let item_id = case_res["case"]["items"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let (st, _) = send_json(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/items/{item_id}/render"),
        Some(&token),
        Some(json!({
            "renders": {
                "ANNOTATED": {
                    "data_url": synthetic_png_data_url(7),
                    "metadata": { "report_render_version": 2, "marker_count": 1 }
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, rep_res) = send_json(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports"),
        Some(&token),
        Some(json!({ "status": "FINAL" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let report_id = rep_res["report"]["id"].as_str().unwrap().to_string();
    let expected_sha = rep_res["report"]["checksum"].as_str().unwrap().to_string();

    // Dispatch due outbox events using reqwest without proxy
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let dispatched = dispatch_due_batch(&pool, &client, 50).await.unwrap();
    assert!(
        dispatched >= 3,
        "expected >=3 outbox rows dispatched, got {dispatched}"
    );

    // Verify captured OK deliveries & HMAC-SHA256 signatures
    let received = captured.lock().await.clone();
    let report_ev = received
        .iter()
        .find(|c| c.event == "report.generated")
        .expect("report.generated webhook must be delivered");
    assert!(!report_ev.delivery_id.is_empty());
    assert_eq!(
        report_ev.signature,
        compute_hmac_signature(&secret, &report_ev.raw_body)
    );
    let parsed_payload: Value = serde_json::from_slice(&report_ev.raw_body).unwrap();
    assert_eq!(parsed_payload["external_patient_ref"], ext_ref);
    assert_eq!(parsed_payload["patient_id"], patient_id);
    assert_eq!(parsed_payload["case_id"], case_id);
    assert_eq!(parsed_payload["report_id"], report_id);
    assert_eq!(parsed_payload["report_version"], 1);
    assert_eq!(parsed_payload["sha256_checksum"], expected_sha);
    assert!(parsed_payload["download_url"]
        .as_str()
        .unwrap()
        .ends_with("/pdf"));

    // Verify delivery logs via API: OK subscription is 'delivered', FAIL subscription is 'failed' with retry scheduled
    let (st, ok_logs) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/webhooks/{ok_sub_id}/deliveries"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let ok_deliveries = ok_logs["deliveries"].as_array().unwrap();
    assert_eq!(ok_deliveries.len(), 2);
    assert!(ok_deliveries
        .iter()
        .all(|d| d["status"] == "delivered" && d["last_http_status"] == 200));

    let (st, fail_logs) = send_json(
        &app,
        Method::GET,
        &format!("/api/v1/webhooks/{fail_sub_id}/deliveries"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let fail_deliveries = fail_logs["deliveries"].as_array().unwrap();
    assert_eq!(fail_deliveries.len(), 1);
    assert_eq!(fail_deliveries[0]["status"], "failed");
    assert_eq!(fail_deliveries[0]["attempts"], 1);
    assert_eq!(fail_deliveries[0]["last_http_status"], 500);

    // Update & delete webhook subscription
    let (st, upd) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/v1/webhooks/{fail_sub_id}"),
        Some(&token),
        Some(json!({ "is_active": false })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(upd["webhook"]["is_active"], false);

    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/webhooks/{fail_sub_id}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::NO_CONTENT);

    receiver_handle.abort();
    let _ = std::fs::remove_dir_all(&temp_storage);
}
