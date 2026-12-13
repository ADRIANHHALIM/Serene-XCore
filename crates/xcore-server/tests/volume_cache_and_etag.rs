use std::fs;
use std::path::Path;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use dicom_core::{DataElement, PrimitiveValue, VR};
use dicom_dictionary_std::{tags, uids};
use dicom_object::{FileMetaTableBuilder, InMemDicomObject};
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

async fn send(
    app: &axum::Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    extra_headers: &[(&str, &str)],
    body: Option<Value>,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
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
    let bytes = resp.into_body().collect().await.unwrap().to_bytes().to_vec();
    (status, headers, bytes)
}

fn write_ct_slice(path: &Path, series_uid: &str, idx: i32, raw_u16: u16) {
    let sop_uid = format!("{series_uid}.{idx}");
    let mut obj = InMemDicomObject::new_empty();
    let mut put = |tag, vr, value: PrimitiveValue| obj.put(DataElement::new(tag, vr, value));
    put(tags::SERIES_INSTANCE_UID, VR::UI, series_uid.into());
    put(tags::SOP_INSTANCE_UID, VR::UI, sop_uid.clone().into());
    put(tags::SOP_CLASS_UID, VR::UI, uids::CT_IMAGE_STORAGE.into());
    put(tags::MODALITY, VR::CS, "CT".into());
    put(tags::INSTANCE_NUMBER, VR::IS, idx.to_string().into());
    put(
        tags::IMAGE_POSITION_PATIENT,
        VR::DS,
        format!("0.0\\0.0\\{:.2}", idx as f64 * 0.5).into(),
    );
    put(tags::PIXEL_SPACING, VR::DS, "0.25\\0.25".into());
    put(tags::RESCALE_SLOPE, VR::DS, "1.0".into());
    put(tags::RESCALE_INTERCEPT, VR::DS, "-1000.0".into());
    put(tags::ROWS, VR::US, 4u16.into());
    put(tags::COLUMNS, VR::US, 4u16.into());
    put(tags::BITS_ALLOCATED, VR::US, 16u16.into());
    put(tags::BITS_STORED, VR::US, 16u16.into());
    put(tags::HIGH_BIT, VR::US, 15u16.into());
    put(tags::PIXEL_REPRESENTATION, VR::US, 0u16.into());
    put(tags::SAMPLES_PER_PIXEL, VR::US, 1u16.into());
    let pixels: Vec<u8> = (0..16).flat_map(|_| raw_u16.to_le_bytes()).collect();
    put(tags::PIXEL_DATA, VR::OW, pixels.into());

    obj.with_meta(
        FileMetaTableBuilder::new()
            .transfer_syntax(uids::EXPLICIT_VR_LITTLE_ENDIAN)
            .media_storage_sop_class_uid(uids::CT_IMAGE_STORAGE)
            .media_storage_sop_instance_uid(sop_uid),
    )
    .unwrap()
    .write_to_file(path)
    .unwrap();
}

#[tokio::test]
async fn volume_vti_fast_path_etag_304_head_range_non3d_guard_and_delete_cleanup() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let storage_root = std::env::temp_dir().join(format!("xcore-vcache-{}", Uuid::new_v4()));
    let folder_name = format!("study_{}", &Uuid::new_v4().to_string()[..8]);
    let study_dir = storage_root.join(&folder_name);
    fs::create_dir_all(&study_dir).unwrap();

    let ct_series = "1.2.826.0.1.3680043.8.498.91";
    for (idx, raw) in [0u16, 1000, 1800].into_iter().enumerate() {
        write_ct_slice(&study_dir.join(format!("s{idx}.dcm")), ct_series, idx as i32 + 1, raw);
    }
    // Mixed study also includes a 2D static image
    fs::write(study_dir.join("pano.png"), b"\x89PNG\r\n\x1a\nplaceholder").unwrap();

    let app = build_router(AppState::new(
        ServerConfig {
            port: 8080,
            database_url: None,
            storage_root: storage_root.clone(),
            jwt_secret: "volume-cache-etag-secret".to_string(),
            allowed_origins: vec!["http://localhost:5174".to_string()],
            embed_frame_ancestors: "'self'".to_string(),
            frontend_dist_dir: None,
        },
        Some(pool.clone()),
    ));

    let (status, _, body) = send(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        &[],
        Some(json!({
            "email": format!("vcache-{}@xcore.test", Uuid::new_v4()),
            "password": "Password123!",
            "full_name": "Dr. Cache"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let reg: Value = serde_json::from_slice(&body).unwrap();
    let token = reg["accessToken"].as_str().unwrap().to_string();
    let user_id = reg["user"]["id"].as_i64().unwrap();

    let study_id: i64 = sqlx::query_scalar(
        "INSERT INTO imaging_studies (dentist_id, study_date, modality, folder_name) VALUES ($1, '2026-12-13', 'CT', $2) RETURNING id",
    )
    .bind(user_id)
    .bind(&folder_name)
    .fetch_one(&pool)
    .await
    .unwrap();

    // 1. Requesting /volume for a 2D series in a mixed study must NOT trigger 3D conversion
    let (_, _, gallery_bytes) = send(
        &app,
        Method::GET,
        &format!("/gallery/{study_id}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    let gallery: Value = serde_json::from_slice(&gallery_bytes).unwrap();
    let two_d_uid = gallery["series"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["classification"] == "2D")
        .unwrap()["series_uid"]
        .as_str()
        .unwrap()
        .to_string();

    let (non3d_status, _, _) = send(
        &app,
        Method::GET,
        &format!("/volume/{study_id}?series_uid={two_d_uid}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(non3d_status, StatusCode::BAD_REQUEST);
    assert!(
        !study_dir
            .join(format!(
                "volume_{}.vti",
                xcore_imaging::vti::safe_series_uid(ct_series)
            ))
            .exists(),
        "requesting a 2D series must never trigger 3D VTI conversion"
    );

    // 2. First GET /volume converts on-demand and returns ETag + Cache-Control
    let vol_uri = format!("/volume/{study_id}?series_uid={ct_series}&quality=standard");
    let (status1, headers1, bytes1) = send(&app, Method::GET, &vol_uri, Some(&token), &[], None).await;
    assert_eq!(status1, StatusCode::OK);
    let etag = headers1
        .get(header::ETAG)
        .expect("ETag header")
        .to_str()
        .unwrap()
        .to_string();
    assert_eq!(
        headers1.get(header::CACHE_CONTROL).unwrap().to_str().unwrap(),
        "private, max-age=3600"
    );
    assert!(!bytes1.is_empty());

    let vti_path = study_dir.join(format!(
        "volume_{}.vti",
        xcore_imaging::vti::safe_series_uid(ct_series)
    ));
    let mtime_first = fs::metadata(&vti_path).unwrap().modified().unwrap();

    // 3. Second GET hits disk cache without re-converting (mtime unchanged)
    let (status2, headers2, bytes2) = send(&app, Method::GET, &vol_uri, Some(&token), &[], None).await;
    assert_eq!(status2, StatusCode::OK);
    assert_eq!(headers2.get(header::ETAG).unwrap().to_str().unwrap(), etag);
    assert_eq!(bytes2.len(), bytes1.len());
    assert_eq!(fs::metadata(&vti_path).unwrap().modified().unwrap(), mtime_first);

    // 4. If-None-Match -> 304 Not Modified with empty body
    let (status_304, _, bytes_304) = send(
        &app,
        Method::GET,
        &vol_uri,
        Some(&token),
        &[("If-None-Match", &etag)],
        None,
    )
    .await;
    assert_eq!(status_304, StatusCode::NOT_MODIFIED);
    assert!(bytes_304.is_empty());

    // 5. HEAD -> 200 OK with Content-Length & ETag and empty body
    let (status_head, headers_head, bytes_head) =
        send(&app, Method::HEAD, &vol_uri, Some(&token), &[], None).await;
    assert_eq!(status_head, StatusCode::OK);
    assert!(bytes_head.is_empty());
    assert_eq!(
        headers_head.get(header::CONTENT_LENGTH).unwrap().to_str().unwrap(),
        bytes1.len().to_string()
    );

    // 6. Range -> 206 Partial Content with exact byte slice
    let (status_206, headers_206, bytes_206) = send(
        &app,
        Method::GET,
        &vol_uri,
        Some(&token),
        &[("Range", "bytes=0-31")],
        None,
    )
    .await;
    assert_eq!(status_206, StatusCode::PARTIAL_CONTENT);
    assert_eq!(bytes_206.len(), 32);
    assert_eq!(&bytes_206[..], &bytes1[..32]);
    assert_eq!(
        headers_206.get(header::CONTENT_RANGE).unwrap().to_str().unwrap(),
        format!("bytes 0-31/{}", bytes1.len())
    );

    // 7. DELETE study removes 100% of study files and derived caches (zero orphans)
    let (del_status, _, _) = send(
        &app,
        Method::DELETE,
        &format!("/api/v1/x-core/studies/{study_id}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(del_status, StatusCode::OK);
    assert!(!study_dir.exists(), "study directory and all caches must be completely removed");

    fs::remove_dir_all(storage_root).ok();
}
