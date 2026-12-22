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

async fn call(
    app: &axum::Router,
    method: Method,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Vec<u8>) {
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
    (
        status,
        resp.into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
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
async fn metadata_exposes_scalar_stats_after_conversion_and_backfills_legacy_caches() {
    let Some(pool) = setup_test_pool().await else {
        return;
    };

    let storage_root = std::env::temp_dir().join(format!("xcore-stats-ep-{}", Uuid::new_v4()));
    let folder_name = format!("study_{}", &Uuid::new_v4().to_string()[..8]);
    let study_dir = storage_root.join(&folder_name);
    fs::create_dir_all(&study_dir).unwrap();
    let series_uid = "1.2.826.0.1.3680043.8.498.77";
    for (idx, raw) in [0u16, 0, 1040, 1500].into_iter().enumerate() {
        write_ct_slice(
            &study_dir.join(format!("s{idx}.dcm")),
            series_uid,
            idx as i32 + 1,
            raw,
        );
    }

    let app = build_router(AppState::new(
        ServerConfig {
            port: 8080,
            database_url: None,
            storage_root: storage_root.clone(),
            jwt_secret: "scalar-stats-endpoint-secret".to_string(),
            allowed_origins: vec!["http://localhost:5174".to_string()],
            embed_frame_ancestors: "'self'".to_string(),
            frontend_dist_dir: None,
        },
        Some(pool.clone()),
    ));

    let (status, body) = call(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({
            "email": format!("stats-{}@xcore.test", Uuid::new_v4()),
            "password": "Password123!",
            "full_name": "Dr. Stats"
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

    let metadata_uri = format!("/metadata/{study_id}?series_uid={series_uid}");

    let (status, body) = call(&app, Method::GET, &metadata_uri, Some(&token), None).await;
    assert_eq!(status, StatusCode::OK);
    let before: Value = serde_json::from_slice(&body).unwrap();
    assert!(before["scalar_stats"].is_null(), "no cache yet, no stats");
    assert!(before["series"].is_array());

    let (status, _) = call(
        &app,
        Method::GET,
        &format!("/volume/{study_id}?series_uid={series_uid}"),
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, body) = call(&app, Method::GET, &metadata_uri, Some(&token), None).await;
    let after: Value = serde_json::from_slice(&body).unwrap();
    let stats = &after["scalar_stats"];
    assert_eq!(stats["is_true_hu"], json!(true));
    assert_eq!(stats["scalar_min"].as_f64().unwrap(), -1000.0);
    assert_eq!(stats["scalar_max"].as_f64().unwrap(), 500.0);
    assert_eq!(stats["spacing"], json!([0.25, 0.25, 0.5]));
    assert!(stats["suggested_bone_threshold"].as_f64().unwrap() > 0.0);

    // Simulate a cache written before scalar stats existed.
    let meta_path = fs::read_dir(xcore_imaging::vti::volume_cache_dir(&study_dir))
        .unwrap()
        .filter_map(Result::ok)
        .map(|e| e.path())
        .find(|p| p.to_string_lossy().ends_with(".meta.json"))
        .expect("volume meta sidecar");
    let mut meta: Value = serde_json::from_slice(&fs::read(&meta_path).unwrap()).unwrap();
    meta.as_object_mut().unwrap().remove("scalar_stats");
    fs::write(&meta_path, serde_json::to_vec(&meta).unwrap()).unwrap();

    let (_, body) = call(&app, Method::GET, &metadata_uri, Some(&token), None).await;
    let backfilled: Value = serde_json::from_slice(&body).unwrap();
    assert!(backfilled["scalar_stats"]["suggested_bone_threshold"].is_number());
    let persisted: Value = serde_json::from_slice(&fs::read(&meta_path).unwrap()).unwrap();
    assert!(
        persisted["scalar_stats"].is_object(),
        "fallback must be persisted"
    );

    fs::remove_dir_all(storage_root).ok();
}
