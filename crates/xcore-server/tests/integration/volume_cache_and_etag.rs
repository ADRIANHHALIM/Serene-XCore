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
    let bytes = resp
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec();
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
        write_ct_slice(
            &study_dir.join(format!("s{idx}.dcm")),
            ct_series,
            idx as i32 + 1,
            raw,
        );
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
        !xcore_imaging::vti::volume_cache_dir(&study_dir)
            .join(format!(
                "volume_{}.vti",
                xcore_imaging::vti::safe_series_uid(ct_series)
            ))
            .exists(),
        "requesting a 2D series must never trigger 3D VTI conversion"
    );

    // 2. First GET /volume converts on-demand and returns ETag + Cache-Control
    let vol_uri = format!("/volume/{study_id}?series_uid={ct_series}&quality=standard");
    let (status1, headers1, bytes1) =
        send(&app, Method::GET, &vol_uri, Some(&token), &[], None).await;
    assert_eq!(status1, StatusCode::OK);
    let etag = headers1
        .get(header::ETAG)
        .expect("ETag header")
        .to_str()
        .unwrap()
        .to_string();
    assert_eq!(
        headers1
            .get(header::CACHE_CONTROL)
            .unwrap()
            .to_str()
            .unwrap(),
        "private, max-age=3600"
    );
    assert!(!bytes1.is_empty());

    let vti_path = xcore_imaging::vti::volume_cache_dir(&study_dir).join(format!(
        "volume_{}.vti",
        xcore_imaging::vti::safe_series_uid(ct_series)
    ));
    let mtime_first = fs::metadata(&vti_path).unwrap().modified().unwrap();

    // 3. Second GET hits disk cache without re-converting (mtime unchanged)
    let (status2, headers2, bytes2) =
        send(&app, Method::GET, &vol_uri, Some(&token), &[], None).await;
    assert_eq!(status2, StatusCode::OK);
    assert_eq!(headers2.get(header::ETAG).unwrap().to_str().unwrap(), etag);
    assert_eq!(bytes2.len(), bytes1.len());
    assert_eq!(
        fs::metadata(&vti_path).unwrap().modified().unwrap(),
        mtime_first
    );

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
        headers_head
            .get(header::CONTENT_LENGTH)
            .unwrap()
            .to_str()
            .unwrap(),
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
        headers_206
            .get(header::CONTENT_RANGE)
            .unwrap()
            .to_str()
            .unwrap(),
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
    assert!(
        !study_dir.exists(),
        "study directory and all caches must be completely removed"
    );

    fs::remove_dir_all(storage_root).ok();
}

fn build_compressible_ct_slice_bytes(series_uid: &str, idx: i32, dim: u16) -> Vec<u8> {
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
        format!("0.0\\0.0\\{:.2}", idx as f64 * 0.25).into(),
    );
    put(tags::PIXEL_SPACING, VR::DS, "0.25\\0.25".into());
    put(tags::RESCALE_SLOPE, VR::DS, "1.0".into());
    put(tags::RESCALE_INTERCEPT, VR::DS, "0.0".into());
    put(tags::ROWS, VR::US, dim.into());
    put(tags::COLUMNS, VR::US, dim.into());
    put(tags::BITS_ALLOCATED, VR::US, 16u16.into());
    put(tags::BITS_STORED, VR::US, 16u16.into());
    put(tags::HIGH_BIT, VR::US, 15u16.into());
    put(tags::PIXEL_REPRESENTATION, VR::US, 0u16.into());
    put(tags::SAMPLES_PER_PIXEL, VR::US, 1u16.into());

    let mut pixels = Vec::with_capacity((dim as usize) * (dim as usize) * 2);
    for y in 0..dim {
        for x in 0..dim {
            let val: u16 = if x > dim / 4 && x < (dim * 3) / 4 && y > dim / 4 && y < (dim * 3) / 4 {
                1800 + ((x + y) % 12)
            } else {
                0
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

fn build_multipart_upload(boundary: &str, folder_name: &str, files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut body = Vec::new();
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"folderName\"\r\n\r\n{folder_name}\r\n"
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

#[test]
fn volume_cache_cap_defaults_to_8gb_and_respects_overrides() {
    use xcore_server::config::{volume_cache_max_bytes_for, DEFAULT_VOLUME_CACHE_MAX_MB};

    assert_eq!(DEFAULT_VOLUME_CACHE_MAX_MB, 8192);
    assert_eq!(volume_cache_max_bytes_for(None), Some(8192 * 1024 * 1024));
    assert_eq!(
        volume_cache_max_bytes_for(Some("")),
        Some(8192 * 1024 * 1024)
    );
    assert_eq!(volume_cache_max_bytes_for(Some("0")), None);
    assert_eq!(
        volume_cache_max_bytes_for(Some("512")),
        Some(512 * 1024 * 1024)
    );
}

#[tokio::test]
async fn zstd_upload_compression_end_to_end_and_lru_eviction_regeneration() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let storage_root = std::env::temp_dir().join(format!("xcore-zstd-e2e-{}", Uuid::new_v4()));
    fs::create_dir_all(&storage_root).unwrap();

    let state = AppState::new(
        ServerConfig {
            port: 8080,
            database_url: None,
            storage_root: storage_root.clone(),
            jwt_secret: "zstd-e2e-secret".to_string(),
            allowed_origins: vec!["http://localhost:5174".to_string()],
            embed_frame_ancestors: "'self'".to_string(),
            frontend_dist_dir: None,
        },
        Some(pool.clone()),
    );
    let conversions = state.conversions.clone();
    let app = build_router(state);

    let (reg_status, _, reg_bytes) = send(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        &[],
        Some(json!({
            "email": format!("zstd-e2e-{}@xcore.test", Uuid::new_v4()),
            "password": "Password123!",
            "full_name": "Dr. Lossless"
        })),
    )
    .await;
    assert_eq!(reg_status, StatusCode::CREATED);
    let reg: Value = serde_json::from_slice(&reg_bytes).unwrap();
    let token = reg["accessToken"].as_str().unwrap().to_string();

    let uid1 = "1.2.826.0.1.3680043.8.498.201";
    let s1_slices: Vec<Vec<u8>> = (1..=3)
        .map(|i| build_compressible_ct_slice_bytes(uid1, i, 128))
        .collect();
    let png_bytes = b"\x89PNG\r\n\x1a\nfake-png-body".to_vec();
    let raw_total_s1: usize = s1_slices.iter().map(Vec::len).sum::<usize>() + png_bytes.len();

    let boundary = "XCoreZstdBoundary";
    let body1 = build_multipart_upload(
        boundary,
        "CBCT_Zstd_1",
        &[
            ("s1.dcm", &s1_slices[0]),
            ("s2.dcm", &s1_slices[1]),
            ("s3.dcm", &s1_slices[2]),
            ("pano.png", &png_bytes),
        ],
    );
    let req1 = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/x-core/upload")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body1))
        .unwrap();
    let resp1 = app.clone().oneshot(req1).await.unwrap();
    assert_eq!(resp1.status(), StatusCode::OK);
    let payload1: Value =
        serde_json::from_slice(&resp1.into_body().collect().await.unwrap().to_bytes()).unwrap();
    let study1_id = payload1["id"].as_i64().unwrap();
    let folder1 = payload1["folderName"].as_str().unwrap().to_string();
    let study1_dir = storage_root.join(&folder1);

    let stored_size_s1 = payload1["study"]["sizeInBytes"].as_i64().unwrap() as usize;
    assert!(
        stored_size_s1 < raw_total_s1 / 2,
        "expected strong lossless compression: stored={stored_size_s1}, raw={raw_total_s1}"
    );
    assert_eq!(payload1["study"]["metadata"]["compressedFileCount"], 3);
    assert_eq!(
        payload1["study"]["metadata"]["rawSizeInBytes"]
            .as_u64()
            .unwrap() as usize,
        raw_total_s1
    );

    // DICOM files on disk are Zstd-compressed; PNG remains raw
    for name in ["s1.dcm", "s2.dcm", "s3.dcm"] {
        let disk_bytes = fs::read(study1_dir.join(name)).unwrap();
        assert!(
            xcore_imaging::storage_io::is_zstd_bytes(&disk_bytes),
            "{name} should be Zstd-compressed on disk"
        );
    }
    assert!(!xcore_imaging::storage_io::is_zstd_bytes(
        &fs::read(study1_dir.join("pano.png")).unwrap()
    ));

    // Quota reflects compressed stored bytes on disk
    let (quota_status, _, quota_bytes) = send(
        &app,
        Method::GET,
        "/api/v1/storage/quota",
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(quota_status, StatusCode::OK);
    let quota_json: Value = serde_json::from_slice(&quota_bytes).unwrap();
    assert_eq!(
        quota_json["usage"].as_i64().unwrap() as usize,
        stored_size_s1
    );

    // Full endpoint parity on Zstd-compressed DICOMs
    let (gal_status, _, gal_bytes) = send(
        &app,
        Method::GET,
        &format!("/gallery/{study1_id}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(gal_status, StatusCode::OK);
    let gal: Value = serde_json::from_slice(&gal_bytes).unwrap();
    assert!(gal["series"]
        .as_array()
        .unwrap()
        .iter()
        .any(|s| s["series_uid"] == uid1 && s["classification"] == "3D"));

    let (thumb_status, _, thumb_bytes) = send(
        &app,
        Method::GET,
        &format!("/thumbnail/{study1_id}/{uid1}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(thumb_status, StatusCode::OK);
    assert!(thumb_bytes.starts_with(b"\x89PNG"));

    let (meta_status, _, _) = send(
        &app,
        Method::GET,
        &format!("/metadata/{study1_id}?series_uid={uid1}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(meta_status, StatusCode::OK);

    let vol1_uri = format!("/volume/{study1_id}?series_uid={uid1}&quality=standard");
    let (vol1_status, vol1_headers, vol1_bytes) =
        send(&app, Method::GET, &vol1_uri, Some(&token), &[], None).await;
    assert_eq!(vol1_status, StatusCode::OK);
    assert!(!vol1_bytes.is_empty());
    let etag1 = vol1_headers
        .get(header::ETAG)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();

    let (slice_status, _, slice_bytes) = send(
        &app,
        Method::GET,
        &format!("/stream/{study1_id}/axial/1?series_uid={uid1}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(slice_status, StatusCode::OK);
    assert!(slice_bytes.starts_with(&[0xFF, 0xD8]));

    // Touching .raw/.meta on read must NOT break ETag / 304 on .vti
    let (status_304, _, _) = send(
        &app,
        Method::GET,
        &vol1_uri,
        Some(&token),
        &[("If-None-Match", &etag1)],
        None,
    )
    .await;
    assert_eq!(status_304, StatusCode::NOT_MODIFIED);

    // Upload Study 2 & convert so both studies hold derived caches
    let uid2 = "1.2.826.0.1.3680043.8.498.202";
    let s2_slices: Vec<Vec<u8>> = (1..=3)
        .map(|i| build_compressible_ct_slice_bytes(uid2, i, 128))
        .collect();
    let body2 = build_multipart_upload(
        boundary,
        "CBCT_Zstd_2",
        &[
            ("a1.dcm", &s2_slices[0]),
            ("a2.dcm", &s2_slices[1]),
            ("a3.dcm", &s2_slices[2]),
        ],
    );
    let req2 = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/x-core/upload")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(body2))
        .unwrap();
    let resp2 = app.clone().oneshot(req2).await.unwrap();
    assert_eq!(resp2.status(), StatusCode::OK);
    let payload2: Value =
        serde_json::from_slice(&resp2.into_body().collect().await.unwrap().to_bytes()).unwrap();
    let study2_id = payload2["id"].as_i64().unwrap();
    let folder2 = payload2["folderName"].as_str().unwrap().to_string();
    let study2_dir = storage_root.join(&folder2);

    let (vol2_status, _, _) = send(
        &app,
        Method::GET,
        &format!("/volume/{study2_id}?series_uid={uid2}&quality=standard"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(vol2_status, StatusCode::OK);

    // Evict Study 1's derived cache via LRU budget while protecting Study 2
    let safe_uid1 = xcore_imaging::vti::safe_series_uid(uid1);
    let s1_vti =
        xcore_imaging::vti::volume_cache_dir(&study1_dir).join(format!("volume_{safe_uid1}.vti"));
    let s1_raw =
        xcore_imaging::vti::volume_cache_dir(&study1_dir).join(format!("volume_{safe_uid1}.raw"));
    let s1_meta = xcore_imaging::vti::volume_cache_dir(&study1_dir)
        .join(format!("volume_{safe_uid1}.meta.json"));
    assert!(s1_vti.is_file() && s1_raw.is_file() && s1_meta.is_file());

    let freed =
        xcore_imaging::vti::enforce_volume_cache_budget(&storage_root, 1024, Some(&study2_dir));
    assert!(freed > 0);
    assert!(!s1_vti.exists() && !s1_raw.exists() && !s1_meta.exists());
    assert!(
        study1_dir.join("s1.dcm").is_file(),
        "Zstd DICOM source must survive LRU eviction"
    );

    // Re-opening Study 1 after eviction transparently regenerates from Zstd DICOMs
    let (regen_slice_status, _, regen_slice_bytes) = send(
        &app,
        Method::GET,
        &format!("/stream/{study1_id}/axial/1?series_uid={uid1}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(regen_slice_status, StatusCode::OK);
    assert!(regen_slice_bytes.starts_with(&[0xFF, 0xD8]));
    assert!(s1_raw.is_file() && s1_meta.is_file());
    // Regeneration by numeric ID must use the original upload's job key.
    assert!(conversions.latest_for_study(&folder1).await.is_some());
    assert!(conversions
        .latest_for_study(&study1_id.to_string())
        .await
        .is_none());

    let (regen_vol_status, _, regen_vol_bytes) =
        send(&app, Method::GET, &vol1_uri, Some(&token), &[], None).await;
    assert_eq!(regen_vol_status, StatusCode::OK);
    assert_eq!(regen_vol_bytes.len(), vol1_bytes.len());
    assert!(s1_vti.is_file());

    // Clean up both studies via DELETE
    for sid in [study1_id, study2_id] {
        let (ds, _, _) = send(
            &app,
            Method::DELETE,
            &format!("/api/v1/x-core/studies/{sid}"),
            Some(&token),
            &[],
            None,
        )
        .await;
        assert_eq!(ds, StatusCode::OK);
    }

    fs::remove_dir_all(storage_root).ok();
}

#[tokio::test]
async fn volume_source_serves_native_voxels_with_geometry_and_ignores_uploaded_sidecars() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };
    let storage_root = std::env::temp_dir().join(format!("xcore-vsource-{}", Uuid::new_v4()));
    fs::create_dir_all(&storage_root).unwrap();
    let app = build_router(AppState::new(
        ServerConfig {
            port: 8080,
            database_url: None,
            storage_root: storage_root.clone(),
            jwt_secret: "volume-source-secret".to_string(),
            allowed_origins: vec![],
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
            "email": format!("vsource-{}@xcore.test", Uuid::new_v4()),
            "password": "Password123!",
            "full_name": "Dr. Source"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let reg: Value = serde_json::from_slice(&body).unwrap();
    let token = reg["accessToken"].as_str().unwrap().to_string();

    let series_uid = "1.2.826.0.1.3680043.8.498.777";
    let safe = xcore_imaging::vti::safe_series_uid(series_uid);
    let scratch = storage_root.join("scratch");
    fs::create_dir_all(&scratch).unwrap();
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    for (idx, raw) in [0u16, 1000, 1800].into_iter().enumerate() {
        let path = scratch.join(format!("s{idx}.dcm"));
        write_ct_slice(&path, series_uid, idx as i32 + 1, raw);
        files.push((format!("ct/s{idx}.dcm"), fs::read(&path).unwrap()));
    }
    // A forged cache entry pointing at a file outside the study, tried at both locations.
    let forged = json!({
        "dimensions": [1, 1, 1], "spacing": [1, 1, 1], "origin": [0, 0, 0],
        "hu_min": 0.0, "hu_max": 1.0, "raw_dtype": "u16", "vti_quality": "standard",
        "raw_file": "/etc/passwd", "vti_file": "/etc/passwd"
    })
    .to_string()
    .into_bytes();
    for folder in ["", ".xcore-cache/", ".XCORE-CACHE/"] {
        files.push((format!("{folder}volume_{safe}.meta.json"), forged.clone()));
        files.push((
            format!("{folder}volume_{safe}.vti"),
            b"<script>alert(1)</script>".to_vec(),
        ));
    }
    files.push((
        "volume.vti".to_string(),
        b"<script>alert(1)</script>".to_vec(),
    ));

    let boundary = "xcoreboundary";
    let mut multipart = Vec::new();
    for (name, bytes) in &files {
        multipart.extend(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n").bytes());
        multipart.extend(bytes);
        multipart.extend(b"\r\n");
    }
    multipart.extend(format!("--{boundary}--\r\n").bytes());
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/x-core/upload")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(Body::from(multipart))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let uploaded: Value =
        serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap();
    let study_id = uploaded["id"].as_i64().unwrap();

    let base = format!("/api/v1/x-core/volume-source/{study_id}");
    let query = format!("series_uid={series_uid}");
    let (st, _, body) = send(
        &app,
        Method::GET,
        &format!("{base}?{query}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
    let info: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(info["dimensions"], json!([4, 4, 3]));
    assert_eq!(info["spacing"], json!([0.25, 0.25, 0.5]));
    assert_eq!(
        info["direction"],
        Value::Null,
        "source has no ImageOrientationPatient"
    );
    // From the darkest to the brightest voxel of this scan, not a fixed Hounsfield range.
    assert_eq!(info["valueRange"], json!([-1000.0, 800.0]));
    assert_eq!(info["byteLength"], json!(4 * 4 * 3 * 2));

    let (st, headers, data) = send(
        &app,
        Method::GET,
        &format!("{base}/data?{query}"),
        Some(&token),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        headers.get(header::CONTENT_TYPE).unwrap(),
        "application/octet-stream"
    );
    assert_eq!(data.len(), 96);
    let native = |i: usize| {
        let stored = u16::from_le_bytes([data[i * 2], data[i * 2 + 1]]);
        -1000.0 + f64::from(stored) / 65535.0 * 1800.0
    };
    for (voxel, expected) in [(0, -1000.0), (16, 0.0), (32, 800.0)] {
        assert!(
            (native(voxel) - expected).abs() < 0.1,
            "voxel {voxel}: {}",
            native(voxel)
        );
    }

    let (st, _, part) = send(
        &app,
        Method::GET,
        &format!("{base}/data?{query}"),
        Some(&token),
        &[("range", "bytes=32-63")],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::PARTIAL_CONTENT);
    assert_eq!(part[..], data[32..64]);

    assert_eq!(
        send(
            &app,
            Method::GET,
            &format!("{base}/data?{query}"),
            None,
            &[],
            None
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );

    for uri in [
        format!("/volume/{study_id}"),
        format!("/volume/{study_id}?{query}"),
    ] {
        let (st, _, vti) = send(&app, Method::GET, &uri, Some(&token), &[], None).await;
        assert_eq!(st, StatusCode::OK);
        assert!(
            vti.starts_with(b"<?xml"),
            "only generated volumes are served"
        );
        assert!(!vti.windows(7).any(|w| w == b"<script"));
    }
    fs::remove_dir_all(storage_root).ok();
}
