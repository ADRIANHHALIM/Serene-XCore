use std::fs;
use std::io::Cursor;
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::http::{header, HeaderMap, Method, Request, StatusCode};
use axum::routing::post;
use axum::Router;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::{tags, uids};
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use http_body_util::BodyExt;
use image::{ImageBuffer, ImageFormat, Luma};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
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

async fn send_req(
    app: &Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    extra_headers: &[(&str, &str)],
    body: Option<Value>,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(tok) = token {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {tok}"));
    }
    for (k, v) in extra_headers {
        builder = builder.header(*k, *v);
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

fn build_synthetic_cbct_slice_bytes(series_uid: &str, slice_idx: i32, dim: u16) -> Vec<u8> {
    let sop_uid = format!("{series_uid}.{slice_idx}");
    let mut obj = InMemDicomObject::new_empty();
    let mut put = |tag, vr, value: PrimitiveValue| obj.put(DataElement::new(tag, vr, value));
    put(tags::SERIES_INSTANCE_UID, VR::UI, series_uid.into());
    put(tags::SOP_INSTANCE_UID, VR::UI, sop_uid.clone().into());
    put(tags::SOP_CLASS_UID, VR::UI, uids::CT_IMAGE_STORAGE.into());
    put(tags::MODALITY, VR::CS, "CT".into());
    put(tags::INSTANCE_NUMBER, VR::IS, slice_idx.to_string().into());
    put(
        tags::IMAGE_POSITION_PATIENT,
        VR::DS,
        format!("0.0\\0.0\\{:.2}", slice_idx as f64 * 0.5).into(),
    );
    put(tags::PIXEL_SPACING, VR::DS, "0.25\\0.25".into());
    put(tags::RESCALE_SLOPE, VR::DS, "1.0".into());
    put(tags::RESCALE_INTERCEPT, VR::DS, "-1000.0".into());
    put(tags::ROWS, VR::US, dim.into());
    put(tags::COLUMNS, VR::US, dim.into());
    put(tags::BITS_ALLOCATED, VR::US, 16u16.into());
    put(tags::BITS_STORED, VR::US, 16u16.into());
    put(tags::HIGH_BIT, VR::US, 15u16.into());
    put(tags::PIXEL_REPRESENTATION, VR::US, 0u16.into());
    put(tags::SAMPLES_PER_PIXEL, VR::US, 1u16.into());

    // Distinct air (-1000 HU -> raw 0), D3/D2 trabecular (600..1000 HU), and D1 cortical (>1400 HU)
    let mut pixels = Vec::with_capacity((dim as usize) * (dim as usize) * 2);
    for y in 0..dim {
        for x in 0..dim {
            let val: u16 = if x >= dim / 3 && x < (dim * 2) / 3 && y >= dim / 3 && y < (dim * 2) / 3
            {
                2500 // 1500 HU (D1 cortical)
            } else if x >= dim / 5 && x < (dim * 4) / 5 && y >= dim / 5 && y < (dim * 4) / 5 {
                1600 // 600 HU (D3/D2 bone)
            } else {
                0 // -1000 HU (air)
            };
            pixels.extend_from_slice(&val.to_le_bytes());
        }
    }
    put(tags::PIXEL_DATA, VR::OW, pixels.into());

    let mut out = Vec::new();
    obj.with_meta(
        FileMetaTableBuilder::new()
            .transfer_syntax(uids::EXPLICIT_VR_LITTLE_ENDIAN)
            .media_storage_sop_class_uid(uids::CT_IMAGE_STORAGE)
            .media_storage_sop_instance_uid(sop_uid),
    )
    .unwrap()
    .write_all(&mut out)
    .unwrap();
    out
}

fn synthetic_png_bytes(width: u32, height: u32, seed: u32) -> Vec<u8> {
    let img = ImageBuffer::from_fn(width, height, |x, y| {
        let fx = (x as f64) / (width.max(1) as f64);
        let fy = (y as f64) / (height.max(1) as f64);
        let v = ((fx * 21.0 + seed as f64).sin() * 52.0 + (fy * 15.0).cos() * 48.0 + 128.0)
            .clamp(16.0, 240.0) as u8;
        Luma([v])
    });
    let mut cursor = Cursor::new(Vec::new());
    img.write_to(&mut cursor, ImageFormat::Png).unwrap();
    cursor.into_inner()
}

fn build_multipart_upload(
    boundary: &str,
    folder_name: &str,
    patient_id: i64,
    files: &[(&str, &[u8])],
) -> Vec<u8> {
    let mut body = Vec::new();
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"folderName\"\r\n\r\n{folder_name}\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"patientId\"\r\n\r\n{patient_id}\r\n"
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
async fn e2e_clinical_workflow_zstd_mpr_roi_annotations_pdf_webhooks_and_embed_scope() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };
    let _webhook_guard = crate::WEBHOOK_DISPATCH_LOCK.lock().await;

    // 1. Local mock webhook receiver validating HMAC-SHA256 deliveries
    let captured: Arc<Mutex<Vec<CapturedWebhook>>> = Arc::new(Mutex::new(Vec::new()));
    let receiver_app = Router::new()
        .route(
            "/hook",
            post(
                |State(store): State<Arc<Mutex<Vec<CapturedWebhook>>>>,
                 headers: HeaderMap,
                 body: Bytes| async move {
                    store.lock().await.push(CapturedWebhook {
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
                    });
                    StatusCode::OK
                },
            ),
        )
        .with_state(captured.clone());

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let recv_addr = listener.local_addr().unwrap();
    let receiver_handle = tokio::spawn(async move {
        let _ = axum::serve(listener, receiver_app).await;
    });

    let tag = Uuid::new_v4().to_string();
    let storage_root = std::env::temp_dir().join(format!("xcore-e2e-clinical-{tag}"));
    fs::create_dir_all(&storage_root).unwrap();

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: storage_root.clone(),
        jwt_secret: format!("e2e-clinical-secret-{tag}"),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self' https://sereneapps.example.com".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));

    // 2. Register dentist + clinic, create primary + outsider patients, register webhook for all 3 events
    let (st, _, reg_bytes) = send_req(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        &[],
        Some(json!({
            "email": format!("e2e-{tag}@xcore.test"),
            "password": "Password123!",
            "full_name": "Dr. E2E Clinical",
            "clinic_name": format!("E2E Dental Clinic {tag}")
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let reg: Value = serde_json::from_slice(&reg_bytes).unwrap();
    let token = reg["accessToken"].as_str().unwrap().to_string();

    let webhook_secret = format!("whsec_e2e_{}", &tag[..8]);
    let (st, _, sub_bytes) = send_req(
        &app,
        Method::POST,
        "/api/v1/webhooks",
        Some(&token),
        &[],
        Some(json!({
            "target_url": format!("http://{recv_addr}/hook"),
            "secret_key": webhook_secret,
            "events": ["study.ready", "case.updated", "report.generated"]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let webhook_sub_id = serde_json::from_slice::<Value>(&sub_bytes).unwrap()["webhook"]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let ext_ref = format!("SERENE-PAT-{}", &tag[..8]);
    let (st, _, pat_bytes) = send_req(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&token),
        &[],
        Some(json!({
            "full_name": "E2E Primary Patient",
            "external_patient_ref": ext_ref
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let patient_id = serde_json::from_slice::<Value>(&pat_bytes).unwrap()["id"]
        .as_i64()
        .unwrap();

    let (st, _, other_pat_bytes) = send_req(
        &app,
        Method::POST,
        "/api/v1/patients",
        Some(&token),
        &[],
        Some(json!({
            "full_name": "E2E Out-Of-Scope Patient"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let other_patient_id = serde_json::from_slice::<Value>(&other_pat_bytes).unwrap()["id"]
        .as_i64()
        .unwrap();

    // 3. Upload mixed 3D CBCT (4 slices, 128x128 -> Zstd compressed) + 2D panoramic PNG
    let cbct_uid = "1.2.826.0.1.3680043.8.498.403";
    let cbct_slices: Vec<Vec<u8>> = (1..=4)
        .map(|i| build_synthetic_cbct_slice_bytes(cbct_uid, i, 128))
        .collect();
    let pano_png = synthetic_png_bytes(400, 220, 3);
    let raw_total: usize = cbct_slices.iter().map(Vec::len).sum::<usize>() + pano_png.len();

    let boundary = "XCoreE2EBoundary43";
    let upload_body = build_multipart_upload(
        boundary,
        "E2E_CBCT_Mixed",
        patient_id,
        &[
            ("s1.dcm", &cbct_slices[0]),
            ("s2.dcm", &cbct_slices[1]),
            ("s3.dcm", &cbct_slices[2]),
            ("s4.dcm", &cbct_slices[3]),
            ("panoramic.png", &pano_png),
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
        .body(Body::from(upload_body))
        .unwrap();
    let upload_resp = app.clone().oneshot(upload_req).await.unwrap();
    assert_eq!(upload_resp.status(), StatusCode::OK);
    let upload_json: Value =
        serde_json::from_slice(&upload_resp.into_body().collect().await.unwrap().to_bytes())
            .unwrap();
    let study_id = upload_json["id"].as_i64().unwrap();
    let folder_name = upload_json["folderName"].as_str().unwrap().to_string();
    let study_dir = storage_root.join(&folder_name);

    // Verify lossless Zstd compression on disk & accurate storage quota
    let stored_size = upload_json["study"]["sizeInBytes"].as_i64().unwrap() as usize;
    assert!(
        stored_size < raw_total / 2,
        "DICOM slices should compress >50% losslessly (stored={stored_size}, raw={raw_total})"
    );
    for slice_name in ["s1.dcm", "s2.dcm", "s3.dcm", "s4.dcm"] {
        assert!(
            xcore_imaging::storage_io::is_zstd_bytes(
                &fs::read(study_dir.join(slice_name)).unwrap()
            ),
            "{slice_name} must be Zstd-compressed on disk"
        );
    }
    let (q_st, _, q_bytes) = send_req(
        &app,
        Method::GET,
        "/api/v1/x-core/storage",
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(q_st, StatusCode::OK);
    let quota_json: Value = serde_json::from_slice(&q_bytes).unwrap();
    assert_eq!(quota_json["usage"].as_i64().unwrap() as usize, stored_size);

    // Upload a second study for out-of-scope embed verification
    let other_body = build_multipart_upload(
        boundary,
        "E2E_Other_Study",
        other_patient_id,
        &[("other.png", &pano_png)],
    );
    let other_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/x-core/upload")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(other_body))
        .unwrap();
    let other_resp = app.clone().oneshot(other_req).await.unwrap();
    assert_eq!(other_resp.status(), StatusCode::OK);
    let other_study_id = serde_json::from_slice::<Value>(
        &other_resp.into_body().collect().await.unwrap().to_bytes(),
    )
    .unwrap()["id"]
        .as_i64()
        .unwrap();

    // Wait briefly for background conversion task to finish and enqueue `study.ready`
    for _ in 0..40 {
        let status_row: String =
            sqlx::query_scalar("SELECT status FROM imaging_studies WHERE id = $1")
                .bind(study_id)
                .fetch_one(&pool)
                .await
                .unwrap();
        if status_row == "ready" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    // 4. Verify /gallery, /volume (200 + ETag -> 304), /metadata (scalar_stats), /stream, and /density-histogram with ROI
    let (st, _, gal_bytes) = send_req(
        &app,
        Method::GET,
        &format!("/gallery/{study_id}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let gal_json: Value = serde_json::from_slice(&gal_bytes).unwrap();
    let series_list = gal_json["series"].as_array().unwrap();
    assert!(series_list
        .iter()
        .any(|s| s["series_uid"] == cbct_uid && s["classification"] == "3D"));
    let two_d_uid = series_list
        .iter()
        .find(|s| s["classification"] == "2D")
        .expect("mixed study must contain 2D series")["series_uid"]
        .as_str()
        .unwrap()
        .to_string();

    let vol_uri = format!("/volume/{study_id}?series_uid={cbct_uid}&quality=standard");
    let (st, vol_headers, vol_bytes) =
        send_req(&app, Method::GET, &vol_uri, Some(&token), &[], None).await;
    assert_eq!(st, StatusCode::OK);
    assert!(!vol_bytes.is_empty());
    let etag = vol_headers
        .get(header::ETAG)
        .expect("volume response must include ETag")
        .to_str()
        .unwrap()
        .to_string();
    let (st_304, _, bytes_304) = send_req(
        &app,
        Method::GET,
        &vol_uri,
        Some(&token),
        &[("if-none-match", etag.as_str())],
        None,
    )
    .await;
    assert_eq!(st_304, StatusCode::NOT_MODIFIED);
    assert!(bytes_304.is_empty());

    let (st, _, meta_bytes) = send_req(
        &app,
        Method::GET,
        &format!("/metadata/{study_id}?series_uid={cbct_uid}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let meta_json: Value = serde_json::from_slice(&meta_bytes).unwrap();
    assert!(
        meta_json["scalar_stats"].is_object(),
        "metadata must expose scalar_stats"
    );
    assert_eq!(meta_json["scalar_stats"]["is_true_hu"], true);

    let (st, stream_headers, stream_bytes) = send_req(
        &app,
        Method::GET,
        &format!("/stream/{study_id}/axial/0?series_uid={cbct_uid}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        stream_headers.get(header::CONTENT_TYPE).unwrap(),
        "image/jpeg"
    );
    assert_eq!(&stream_bytes[0..2], &[0xFF, 0xD8]);

    let (st, _, roi_bytes) = send_req(
        &app,
        Method::GET,
        &format!(
            "/density-histogram/{study_id}?series_uid={cbct_uid}&roi_x_min=0.2&roi_x_max=0.8&roi_y_min=0.2&roi_y_max=0.8&roi_z_min=0.0&roi_z_max=1.0"
        ),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let roi_json: Value = serde_json::from_slice(&roi_bytes).unwrap();
    assert_eq!(roi_json["calibration_mode"], "true_hu");
    assert!(roi_json["density_voxel_count"].as_u64().unwrap() > 0);
    assert_eq!(roi_json["roi_normalized"]["x_min"], 0.2);

    // 5. Create clinical annotation (FDI + severity S2 + isolated source_instance_key)
    let ann_id = format!("ann-e2e-{tag}");
    let instance_key = format!("series:{two_d_uid}:image:0");
    let (st, _, _) = send_req(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotations"),
        Some(&token),
        &[],
        Some(json!({
            "series_uid": two_d_uid,
            "viewer_type": "2d",
            "source_instance_key": instance_key,
            "annotations": [{
                "id": ann_id,
                "type": "circle",
                "coordinates": { "start": { "x": 0.25, "y": 0.25 }, "end": { "x": 0.55, "y": 0.55 } },
                "label": "Periapical radiolucency 36",
                "metadata": { "finding_type": "periapical_lesion", "severity": "S2", "tooth_number": "36" }
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 6. Create Analysis Case -> upload CLEAN & ANNOTATED renders -> preflight READY -> generate Immutable A4 PDF v1
    let (st, _, case_bytes) = send_req(
        &app,
        Method::POST,
        "/api/v1/x-core/analysis-cases",
        Some(&token),
        &[],
        Some(json!({
            "patient_id": patient_id,
            "title": "E2E Comprehensive Dental Analysis",
            "items": [{
                "study_id": study_id,
                "series_uid": two_d_uid,
                "image_index": 0,
                "viewer_type": "2d",
                "radiograph_type": "PERIAPICAL",
                "tooth_numbers": ["36"],
                "display_order": 0,
                "structured_findings": [{
                    "id": Uuid::new_v4().to_string(),
                    "marker_number": 1,
                    "tooth_numbers": ["36"],
                    "description": "Well-defined apical radiolucency at distal root of tooth 36",
                    "annotation_id": ann_id
                }]
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let case_json: Value = serde_json::from_slice(&case_bytes).unwrap();
    let case_id = case_json["case"]["id"].as_str().unwrap().to_string();
    let item_id = case_json["case"]["items"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let clean_url = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(synthetic_png_bytes(480, 360, 11))
    );
    let ann_url = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(synthetic_png_bytes(480, 360, 22))
    );
    let (st, _, _) = send_req(
        &app,
        Method::PUT,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/items/{item_id}/render"),
        Some(&token),
        &[],
        Some(json!({
            "renders": {
                "CLEAN": {
                    "data_url": clean_url,
                    "metadata": { "report_render_version": 2, "viewer_type": "2d" }
                },
                "ANNOTATED": {
                    "data_url": ann_url,
                    "metadata": { "report_render_version": 2, "viewer_type": "2d", "marker_count": 1 }
                }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, preflight_bytes) = send_req(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports/preflight"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let preflight_json: Value = serde_json::from_slice(&preflight_bytes).unwrap();
    assert_eq!(
        preflight_json["preflight"]["ready"], true,
        "preflight={preflight_json}"
    );

    let (st, _, rep_bytes) = send_req(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports"),
        Some(&token),
        &[],
        Some(json!({ "status": "FINAL" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rep_json: Value = serde_json::from_slice(&rep_bytes).unwrap();
    let report_id = rep_json["report"]["id"].as_str().unwrap().to_string();
    let expected_sha = rep_json["report"]["checksum"].as_str().unwrap().to_string();
    assert_eq!(rep_json["report"]["version"], 1);

    let (st, pdf_headers, pdf_bytes) = send_req(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}/reports/{report_id}/pdf"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        pdf_headers.get(header::CONTENT_TYPE).unwrap(),
        "application/pdf"
    );
    assert!(pdf_bytes.starts_with(b"%PDF-"));
    assert!(pdf_bytes.windows(5).any(|w| w == b"%%EOF"));
    let computed_sha = hex::encode(Sha256::digest(&pdf_bytes));
    assert_eq!(computed_sha, expected_sha);

    // 7. Dispatch any remaining outbox rows & verify study.ready, case.updated, and report.generated HMAC-SHA256 signatures
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let _ = dispatch_due_batch(&pool, &client, 50).await.unwrap();

    let delivered = captured.lock().await.clone();
    assert!(
        delivered.len() >= 3,
        "expected >= 3 webhook HTTP deliveries, got {}",
        delivered.len()
    );
    for required_event in ["study.ready", "case.updated", "report.generated"] {
        let matched = delivered
            .iter()
            .find(|entry| entry.event == required_event)
            .unwrap_or_else(|| panic!("missing required webhook event: {required_event}"));
        assert!(!matched.delivery_id.is_empty());
        assert_eq!(
            matched.signature,
            compute_hmac_signature(&webhook_secret, &matched.raw_body),
            "invalid HMAC-SHA256 signature for {required_event}"
        );
    }

    let (st, _, deliv_bytes) = send_req(
        &app,
        Method::GET,
        &format!("/api/v1/webhooks/{webhook_sub_id}/deliveries"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let deliv_list = serde_json::from_slice::<Value>(&deliv_bytes).unwrap()["deliveries"]
        .as_array()
        .unwrap()
        .clone();
    assert!(deliv_list.len() >= 3);
    assert!(deliv_list
        .iter()
        .all(|d| d["status"] == "delivered" && d["last_http_status"] == 200));

    // 8. Scoped Read-Only Embed Token + CSP frame-ancestors enforcement
    let (st, _, embed_bytes) = send_req(
        &app,
        Method::POST,
        "/api/v1/auth/embed-token",
        Some(&token),
        &[],
        Some(json!({
            "ttl_seconds": 600,
            "external_patient_ref": ext_ref,
            "study_id": study_id,
            "case_id": case_id,
            "readonly": true
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let embed_token = serde_json::from_slice::<Value>(&embed_bytes).unwrap()["embed_token"]
        .as_str()
        .unwrap()
        .to_string();

    // In-scope GET allowed + CSP frame-ancestors present
    let (st, csp_headers, _) = send_req(
        &app,
        Method::GET,
        &format!("/gallery/{study_id}"),
        Some(&embed_token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        csp_headers
            .get("content-security-policy")
            .and_then(|v| v.to_str().ok()),
        Some("frame-ancestors 'self' https://sereneapps.example.com")
    );

    let (st, _, _) = send_req(
        &app,
        Method::GET,
        &format!("/api/v1/x-core/analysis-cases/{case_id}"),
        Some(&embed_token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Out-of-scope study & patient rejected (403 embed_scope_mismatch)
    let (st, _, err_study_bytes) = send_req(
        &app,
        Method::GET,
        &format!("/gallery/{other_study_id}"),
        Some(&embed_token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_slice::<Value>(&err_study_bytes).unwrap()["code"],
        "embed_scope_mismatch"
    );

    let (st, _, err_pat_bytes) = send_req(
        &app,
        Method::GET,
        &format!("/api/v1/patients/{other_patient_id}"),
        Some(&embed_token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_slice::<Value>(&err_pat_bytes).unwrap()["code"],
        "embed_scope_mismatch"
    );

    // Mutations blocked under readonly=true (403 embed_readonly)
    let (st, _, err_del_bytes) = send_req(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{study_id}"),
        Some(&embed_token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_slice::<Value>(&err_del_bytes).unwrap()["code"],
        "embed_readonly"
    );

    let (st, _, err_ann_bytes) = send_req(
        &app,
        Method::POST,
        &format!("/api/v1/x-core/studies/{study_id}/annotations"),
        Some(&embed_token),
        &[],
        Some(json!({
            "series_uid": two_d_uid,
            "viewer_type": "2d",
            "source_instance_key": instance_key,
            "annotations": []
        })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_slice::<Value>(&err_ann_bytes).unwrap()["code"],
        "embed_readonly"
    );

    receiver_handle.abort();
    let _ = fs::remove_dir_all(&storage_root);
}
