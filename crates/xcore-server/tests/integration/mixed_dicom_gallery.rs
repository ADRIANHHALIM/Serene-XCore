use std::fs;
use std::io::Cursor;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::tags;
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
use dicom_transfer_syntax_registry::entries::IMPLICIT_VR_LITTLE_ENDIAN;
use http_body_util::BodyExt;
use image::{GrayImage, ImageFormat, Luma};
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

async fn get_bytes(
    app: &axum::Router,
    uri: &str,
    token: &str,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let req = Request::builder()
        .method(Method::GET)
        .uri(uri)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .body(Body::empty())
        .unwrap();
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

fn build_dicom_bytes(
    modality: &str,
    series_uid: &str,
    sop_uid: &str,
    instance_number: i32,
    cols: u16,
    rows: u16,
    headerless: bool,
) -> Vec<u8> {
    let mut obj = InMemDicomObject::new_empty();
    obj.put(DataElement::new(
        tags::MODALITY,
        VR::CS,
        PrimitiveValue::from(modality),
    ));
    obj.put(DataElement::new(
        tags::SOP_CLASS_UID,
        VR::UI,
        PrimitiveValue::from(if modality == "CT" {
            "1.2.840.10008.5.1.4.1.1.2"
        } else {
            "1.2.840.10008.5.1.4.1.1.1.1"
        }),
    ));
    obj.put(DataElement::new(
        tags::STUDY_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from("1.2.826.0.1.3680043.8.498.500"),
    ));
    obj.put(DataElement::new(
        tags::SERIES_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from(series_uid),
    ));
    obj.put(DataElement::new(
        tags::SOP_INSTANCE_UID,
        VR::UI,
        PrimitiveValue::from(sop_uid),
    ));
    obj.put(DataElement::new(
        tags::SERIES_NUMBER,
        VR::IS,
        PrimitiveValue::from("1"),
    ));
    obj.put(DataElement::new(
        tags::INSTANCE_NUMBER,
        VR::IS,
        PrimitiveValue::from(instance_number.to_string()),
    ));
    obj.put(DataElement::new(
        tags::ROWS,
        VR::US,
        PrimitiveValue::from(rows),
    ));
    obj.put(DataElement::new(
        tags::COLUMNS,
        VR::US,
        PrimitiveValue::from(cols),
    ));
    obj.put(DataElement::new(
        tags::SAMPLES_PER_PIXEL,
        VR::US,
        PrimitiveValue::from(1u16),
    ));
    obj.put(DataElement::new(
        tags::PHOTOMETRIC_INTERPRETATION,
        VR::CS,
        PrimitiveValue::from("MONOCHROME2"),
    ));
    obj.put(DataElement::new(
        tags::BITS_ALLOCATED,
        VR::US,
        PrimitiveValue::from(16u16),
    ));
    obj.put(DataElement::new(
        tags::BITS_STORED,
        VR::US,
        PrimitiveValue::from(16u16),
    ));
    obj.put(DataElement::new(
        tags::HIGH_BIT,
        VR::US,
        PrimitiveValue::from(15u16),
    ));
    obj.put(DataElement::new(
        tags::PIXEL_REPRESENTATION,
        VR::US,
        PrimitiveValue::from(1u16),
    ));
    obj.put(DataElement::new(
        tags::PIXEL_SPACING,
        VR::DS,
        PrimitiveValue::from("0.20\\0.20"),
    ));

    let mut raw = Vec::with_capacity((cols as usize) * (rows as usize) * 2);
    for y in 0..rows {
        for x in 0..cols {
            let val: i16 = -200 + (x as i16 * 15) + (y as i16 * 10);
            raw.extend_from_slice(&val.to_le_bytes());
        }
    }
    obj.put(DataElement::new(
        tags::PIXEL_DATA,
        VR::OW,
        PrimitiveValue::from(raw),
    ));

    let mut out = Vec::new();
    if headerless {
        obj.write_dataset_with_ts(&mut out, &IMPLICIT_VR_LITTLE_ENDIAN.erased())
            .expect("write headerless dicom");
    } else {
        let file_obj = obj
            .with_meta(
                FileMetaTableBuilder::new()
                    .media_storage_sop_class_uid("1.2.840.10008.5.1.4.1.1.2")
                    .media_storage_sop_instance_uid(sop_uid)
                    .transfer_syntax("1.2.840.10008.1.2.1"),
            )
            .expect("build part10 meta");
        file_obj.write_all(&mut out).expect("write part10 dicom");
    }
    out
}

fn build_jpeg_bytes(w: u32, h: u32) -> Vec<u8> {
    let mut img = GrayImage::new(w, h);
    for (x, y, px) in img.enumerate_pixels_mut() {
        *px = Luma([((x * 5 + y * 3) % 255) as u8]);
    }
    let mut cursor = Cursor::new(Vec::new());
    img.write_to(&mut cursor, ImageFormat::Jpeg).unwrap();
    cursor.into_inner()
}

fn assert_non_blank_png(bytes: &[u8], expected_dims: Option<(u32, u32)>) {
    assert!(bytes.starts_with(b"\x89PNG\r\n\x1a\n"), "must be valid PNG");
    let img = image::load_from_memory(bytes).unwrap().to_luma8();
    if let Some(dims) = expected_dims {
        assert_eq!(img.dimensions(), dims);
    }
    let pixels: Vec<f64> = img.pixels().map(|p| p[0] as f64).collect();
    let mean = pixels.iter().sum::<f64>() / pixels.len() as f64;
    let var = pixels.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / pixels.len() as f64;
    assert!(
        var > 50.0,
        "PNG render must have non-zero variance (got {var})"
    );
}

#[tokio::test]
async fn nested_dx_single_slice_and_panoramic_jpg_gallery_and_thumbnails_work() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let storage_root = std::env::temp_dir().join(format!("xcore-mixed-gallery-{}", Uuid::new_v4()));
    fs::create_dir_all(&storage_root).unwrap();

    let cfg = ServerConfig {
        port: 8080,
        database_url: None,
        storage_root: storage_root.clone(),
        jwt_secret: "mixed-dicom-gallery-secret".to_string(),
        allowed_origins: vec!["http://localhost:5174".to_string()],
        embed_frame_ancestors: "'self'".to_string(),
        frontend_dist_dir: None,
    };
    let app = build_router(AppState::new(cfg, Some(pool.clone())));

    let email = format!("mixed-gallery-{}@xcore.test", Uuid::new_v4());
    let (status, reg) = send_json(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": email,
            "password": "Password123!",
            "name": "drg. Gallery Test"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let token = reg["token"].as_str().unwrap().to_string();

    // 1. Mixed folder: nested headerless single-slice DX DICOM (64x48) + panoramic JPEG
    let dx_uid = "1.2.3.4.99.dx";
    let dx_bytes = build_dicom_bytes("DX", dx_uid, "1.2.3.4.99.dx.1", 1, 64, 48, true);
    let jpg_bytes = build_jpeg_bytes(96, 48);

    let boundary = "XCORE_MIXED_BOUNDARY";
    let body = build_multipart_body(
        boundary,
        "RSGM_P0193",
        &[
            ("RSGM_P0193/dcm/dx_single.dcm", dx_bytes.as_slice()),
            ("RSGM_P0193/panoramic-p0193.jpg", jpg_bytes.as_slice()),
        ],
    );
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/x-core/upload")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let upload_json: Value =
        serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(
        upload_json["status"], "ready",
        "mixed 2D-only study must not enter 3D processing"
    );
    let folder_name = upload_json["folderName"].as_str().unwrap().to_string();
    let study_id = upload_json["id"].as_i64().unwrap();

    // Verify /gallery returns 2 series, both classified 2D
    let (g_status, gallery) = send_json(
        &app,
        Method::GET,
        &format!("/gallery/{folder_name}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(g_status, StatusCode::OK);
    assert_eq!(gallery["total_series"], 2);
    let series = gallery["series"].as_array().unwrap();
    assert_eq!(series.len(), 2);

    for s in series {
        assert_eq!(s["classification"], "2D");
        assert_eq!(s["type"], "2D Image");
        assert_eq!(s["status"], "ready");
        let thumb_url = s["thumbnail_url"].as_str().unwrap();
        let (t_status, t_headers, t_bytes) = get_bytes(&app, thumb_url, &token).await;
        assert_eq!(t_status, StatusCode::OK);
        assert_eq!(t_headers.get(header::CONTENT_TYPE).unwrap(), "image/png");
        let expected_dims = if s["series_uid"] == dx_uid {
            Some((64, 48))
        } else {
            Some((96, 48))
        };
        assert_non_blank_png(&t_bytes, expected_dims);
    }

    // Verify /image, /thumbnail, /thumb, and /preview all work for the DX series
    for ep in [
        format!("/image/{folder_name}/{dx_uid}"),
        format!("/thumbnail/{folder_name}/{dx_uid}"),
        format!("/thumb/{folder_name}/{dx_uid}"),
        format!("/preview/{folder_name}"),
    ] {
        let (st, hdrs, bytes) = get_bytes(&app, &ep, &token).await;
        assert_eq!(st, StatusCode::OK, "endpoint {ep} failed");
        assert_eq!(hdrs.get(header::CONTENT_TYPE).unwrap(), "image/png");
        assert_non_blank_png(&bytes, None);
    }

    // 2. Regression check: 3-slice CT study MUST remain classified as 3D CBCT with working thumbnail
    let ct_uid = "1.2.3.4.99.ct";
    let ct1 = build_dicom_bytes("CT", ct_uid, "1.2.3.4.99.ct.1", 1, 32, 32, false);
    let ct2 = build_dicom_bytes("CT", ct_uid, "1.2.3.4.99.ct.2", 2, 32, 32, false);
    let ct3 = build_dicom_bytes("CT", ct_uid, "1.2.3.4.99.ct.3", 3, 32, 32, false);
    let ct_body = build_multipart_body(
        boundary,
        "CBCT_3D_TEST",
        &[
            ("CBCT_3D_TEST/dcm/s1.dcm", ct1.as_slice()),
            ("CBCT_3D_TEST/dcm/s2.dcm", ct2.as_slice()),
            ("CBCT_3D_TEST/dcm/s3.dcm", ct3.as_slice()),
        ],
    );
    let ct_req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/x-core/upload")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(ct_body))
        .unwrap();
    let ct_resp = app.clone().oneshot(ct_req).await.unwrap();
    assert_eq!(ct_resp.status(), StatusCode::OK);
    let ct_json: Value =
        serde_json::from_slice(&ct_resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
    let ct_folder = ct_json["folderName"].as_str().unwrap().to_string();
    let ct_study_id = ct_json["id"].as_i64().unwrap();

    let (cg_status, ct_gallery) = send_json(
        &app,
        Method::GET,
        &format!("/gallery/{ct_folder}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(cg_status, StatusCode::OK);
    let ct_series = &ct_gallery["series"][0];
    assert_eq!(ct_series["classification"], "3D");
    assert_eq!(ct_series["type"], "3D Volume");
    assert_eq!(ct_series["dental_modality"], "CBCT");
    assert_eq!(ct_series["num_slices"], 3);

    // 3D thumbnail renders immediately on-demand even before VTI completes
    let ct_thumb_url = ct_series["thumbnail_url"].as_str().unwrap();
    assert_eq!(ct_thumb_url, format!("/thumbnail/{ct_folder}/{ct_uid}"));
    let (ts, th, tb) = get_bytes(&app, ct_thumb_url, &token).await;
    assert_eq!(ts, StatusCode::OK);
    assert_eq!(th.get(header::CONTENT_TYPE).unwrap(), "image/png");
    assert_non_blank_png(&tb, Some((32, 32)));

    // Cleanup test studies
    let _ = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{study_id}"),
        Some(&token),
        None,
    )
    .await;
    let _ = send_json(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{ct_study_id}"),
        Some(&token),
        None,
    )
    .await;
    let _ = fs::remove_dir_all(&storage_root);
}
