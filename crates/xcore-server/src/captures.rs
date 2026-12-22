use axum::extract::{Multipart, Path as AxumPath, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;
use xcore_domain::access_policy::StudyAction;
use xcore_imaging::capture_store::{
    transcode_to_lossless_webp, CaptureBlobStore, LocalCaptureBlobStore,
};

use crate::access_policy::require_study_access;
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::storage_quota::{check_and_reserve_quota, release_quota};
use crate::AppState;

const MIN_PIXEL_SPACING_MM: f64 = 0.001;
const MAX_PIXEL_SPACING_MM: f64 = 5.0;
const ALLOWED_CAPTURE_MODES: &[&str] = &["ortho_3d", "xray_slab", "mpr_native"];
const ALLOWED_RADIOGRAPH_TYPES: &[&str] = &[
    "BITEWING",
    "PERIAPICAL",
    "PANORAMIC",
    "OCCLUSAL",
    "CEPHALOMETRIC",
    "OTHER",
];

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct DerivedCaptureRow {
    pub id: Uuid,
    pub study_id: i64,
    pub dentist_id: i64,
    pub clinic_id: Option<i64>,
    pub case_id: Option<Uuid>,
    pub series_uid: String,
    pub title: String,
    pub capture_mode: String,
    pub image_url: String,
    pub storage_key: String,
    pub sha256: String,
    pub mime_type: String,
    pub byte_size: i64,
    pub width_px: i32,
    pub height_px: i32,
    pub pixel_spacing_mm: f64,
    #[serde(rename = "provenance")]
    pub provenance_json: Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct DerivedCaptureWithStudyRow {
    pub id: Uuid,
    pub study_id: i64,
    pub dentist_id: i64,
    pub clinic_id: Option<i64>,
    pub case_id: Option<Uuid>,
    pub series_uid: String,
    pub title: String,
    pub capture_mode: String,
    pub image_url: String,
    pub storage_key: String,
    pub sha256: String,
    pub mime_type: String,
    pub byte_size: i64,
    pub width_px: i32,
    pub height_px: i32,
    pub pixel_spacing_mm: f64,
    #[serde(rename = "provenance")]
    pub provenance_json: Value,
    pub created_at: DateTime<Utc>,
    pub study_folder_name: String,
    pub study_name: String,
    pub patient_name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateCapturePayload {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CreateCapturePayload {
    #[serde(alias = "seriesUid")]
    series_uid: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(alias = "captureMode")]
    capture_mode: String,
    #[serde(alias = "pixelSpacingMm")]
    pixel_spacing_mm: f64,
    #[serde(default, alias = "provenanceJson")]
    provenance: Value,
    #[serde(default = "default_true", alias = "createCase")]
    create_case: bool,
    #[serde(default, alias = "caseId")]
    case_id: Option<Uuid>,
    #[serde(default, alias = "radiographType")]
    radiograph_type: Option<String>,
    #[serde(default, alias = "toothNumbers")]
    tooth_numbers: Vec<String>,
}

fn default_true() -> bool {
    true
}

fn validate_vec3_if_present(
    obj: &serde_json::Map<String, Value>,
    key: &str,
) -> Result<(), ApiError> {
    let Some(val) = obj.get(key) else {
        return Ok(());
    };
    let arr = val.as_array().ok_or_else(|| {
        ApiError::bad_request(
            "invalid_provenance",
            format!("provenance.{key} must be a 3-element array"),
        )
    })?;
    if arr.len() != 3
        || !arr
            .iter()
            .all(|v| v.as_f64().is_some_and(|n| n.is_finite()))
    {
        return Err(ApiError::bad_request(
            "invalid_provenance",
            format!("provenance.{key} must contain 3 finite numbers"),
        ));
    }
    Ok(())
}

fn validate_capture_payload(payload: &CreateCapturePayload) -> Result<Value, ApiError> {
    if payload.series_uid.trim().is_empty() {
        return Err(ApiError::bad_request(
            "invalid_series_uid",
            "series_uid is required",
        ));
    }
    if !ALLOWED_CAPTURE_MODES.contains(&payload.capture_mode.as_str()) {
        return Err(ApiError::bad_request(
            "invalid_capture_mode",
            "capture_mode must be ortho_3d, xray_slab, or mpr_native",
        ));
    }
    if !payload.pixel_spacing_mm.is_finite()
        || !(MIN_PIXEL_SPACING_MM..=MAX_PIXEL_SPACING_MM).contains(&payload.pixel_spacing_mm)
    {
        return Err(ApiError::bad_request(
            "invalid_pixel_spacing",
            format!(
                "pixel_spacing_mm must be finite and within {MIN_PIXEL_SPACING_MM}..={MAX_PIXEL_SPACING_MM}"
            ),
        ));
    }

    let prov = if payload.provenance.is_null() {
        json!({})
    } else {
        payload.provenance.clone()
    };
    let obj = prov.as_object().ok_or_else(|| {
        ApiError::bad_request("invalid_provenance", "provenance must be a JSON object")
    })?;
    for key in ["focal_point_mm", "view_right", "view_up", "view_direction"] {
        validate_vec3_if_present(obj, key)?;
    }

    Ok(prov)
}

pub async fn create_study_capture(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let pool = state.require_db()?;
    let access = require_study_access(pool, &user, study_id, StudyAction::Write).await?;

    let mut image_bytes: Option<Vec<u8>> = None;
    let mut payload_raw: Option<String> = None;

    while let Some(field) = multipart.next_field().await.map_err(|err| {
        ApiError::bad_request("invalid_multipart", format!("Multipart error: {err}"))
    })? {
        let name = field.name().unwrap_or("").to_string();
        if name == "image" || name == "file" {
            let data = field.bytes().await.map_err(|err| {
                ApiError::bad_request(
                    "invalid_image_field",
                    format!("Failed reading image: {err}"),
                )
            })?;
            image_bytes = Some(data.to_vec());
        } else if name == "payload" || name == "metadata" {
            let text = field.text().await.map_err(|err| {
                ApiError::bad_request(
                    "invalid_payload_field",
                    format!("Failed reading payload: {err}"),
                )
            })?;
            payload_raw = Some(text);
        }
    }

    let raw_img = image_bytes.ok_or_else(|| {
        ApiError::bad_request("missing_image", "Multipart field 'image' is required")
    })?;
    let raw_json = payload_raw.ok_or_else(|| {
        ApiError::bad_request("missing_payload", "Multipart field 'payload' is required")
    })?;

    let payload: CreateCapturePayload = serde_json::from_str(&raw_json).map_err(|err| {
        ApiError::bad_request(
            "invalid_payload",
            format!("Invalid capture payload JSON: {err}"),
        )
    })?;
    let provenance_json = validate_capture_payload(&payload)?;

    let title = payload
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Clinical Capture")
        .chars()
        .take(255)
        .collect::<String>();

    let storage_root = state.config.storage_root.clone();
    let scope_id = access.clinic_id.unwrap_or(user.id);

    // Transcode to pure-Rust lossless WebP and write content-addressed blob off the async runtime
    let stored = tokio::task::spawn_blocking(move || {
        let webp = transcode_to_lossless_webp(&raw_img)?;
        let store = LocalCaptureBlobStore::new(&storage_root);
        store.put_lossless_webp(scope_id, &webp)
    })
    .await
    .map_err(|err| ApiError::internal(format!("Capture transcode task failed: {err}")))?
    .map_err(|err| ApiError::bad_request("invalid_capture_image", err.to_string()))?;

    let reserved_bytes = if stored.deduplicated {
        0i64
    } else {
        stored.byte_size as i64
    };

    if reserved_bytes > 0 {
        if let Err(err) = check_and_reserve_quota(pool, user.id, reserved_bytes).await {
            let store = LocalCaptureBlobStore::new(&state.config.storage_root);
            let _ = store.delete_key(&stored.storage_key);
            return Err(err);
        }
    }

    let cleanup_on_failure = |storage_root: std::path::PathBuf, key: String, was_dedup: bool| {
        if !was_dedup {
            let store = LocalCaptureBlobStore::new(&storage_root);
            let _ = store.delete_key(&key);
        }
    };

    let capture_id = Uuid::new_v4();
    let image_url = format!("/api/v1/x-core/captures/{capture_id}/image");
    let source_instance_key = format!("capture:{capture_id}");

    let tx_result: Result<(DerivedCaptureRow, Option<Value>), ApiError> = async {
        let mut tx = pool.begin().await?;

        let study_patient_id: Option<i64> =
            sqlx::query_scalar("SELECT patient_id FROM imaging_studies WHERE id = $1")
                .bind(study_id)
                .fetch_optional(&mut *tx)
                .await?
                .flatten();

        let requested_rad_type = payload
            .radiograph_type
            .as_deref()
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| ALLOWED_RADIOGRAPH_TYPES.contains(&s.as_str()))
            .unwrap_or_else(|| "OTHER".to_string());
        // Satisfy DB constraint: PERIAPICAL requires non-empty tooth_numbers
        let effective_rad_type =
            if requested_rad_type == "PERIAPICAL" && payload.tooth_numbers.is_empty() {
                "OTHER".to_string()
            } else {
                requested_rad_type
            };

        let mut linked_case_id: Option<Uuid> = None;
        let mut case_summary: Option<Value> = None;

        if let Some(existing_case_id) = payload.case_id {
            let case_exists: Option<(Uuid, i64, String)> = sqlx::query_as(
                "SELECT id, created_by, title FROM xcore_analysis_cases WHERE id = $1",
            )
            .bind(existing_case_id)
            .fetch_optional(&mut *tx)
            .await?;

            let (cid, owner_id, case_title) = case_exists
                .ok_or_else(|| ApiError::not_found("case_not_found", "Analysis case not found"))?;
            if owner_id != user.id {
                return Err(ApiError::forbidden(
                    "case_forbidden",
                    "You do not have permission to attach captures to this case",
                ));
            }

            let next_order: i32 = sqlx::query_scalar(
                "SELECT COALESCE(MAX(display_order), -1) + 1 FROM xcore_analysis_case_items WHERE case_id = $1",
            )
            .bind(cid)
            .fetch_one(&mut *tx)
            .await?;

            let item_id = Uuid::new_v4();
            sqlx::query(
                r#"
                INSERT INTO xcore_analysis_case_items (
                  id, case_id, study_id, series_uid, source_instance_key, source_kind,
                  viewer_type, radiograph_type, tooth_numbers, display_order, title
                ) VALUES ($1, $2, $3, $4, $5, 'STATIC_PNG', '2d', $6, $7, $8, $9)
                "#,
            )
            .bind(item_id)
            .bind(cid)
            .bind(study_id)
            .bind(payload.series_uid.trim())
            .bind(&source_instance_key)
            .bind(&effective_rad_type)
            .bind(&payload.tooth_numbers)
            .bind(next_order)
            .bind(&title)
            .execute(&mut *tx)
            .await?;

            linked_case_id = Some(cid);
            case_summary = Some(json!({
                "id": cid,
                "title": case_title,
                "item_id": item_id,
                "source_instance_key": source_instance_key,
            }));
        } else if payload.create_case {
            if let Some(pid) = study_patient_id {
                let new_case_id = Uuid::new_v4();
                sqlx::query(
                    r#"
                    INSERT INTO xcore_analysis_cases (id, patient_id, created_by, title, status, clinical_data)
                    VALUES ($1, $2, $3, $4, 'DRAFT', $5)
                    "#,
                )
                .bind(new_case_id)
                .bind(pid)
                .bind(user.id)
                .bind(&title)
                .bind(json!({
                    "origin": "derived_capture",
                    "capture_id": capture_id,
                    "capture_mode": payload.capture_mode,
                }))
                .execute(&mut *tx)
                .await?;

                let item_id = Uuid::new_v4();
                sqlx::query(
                    r#"
                    INSERT INTO xcore_analysis_case_items (
                      id, case_id, study_id, series_uid, source_instance_key, source_kind,
                      viewer_type, radiograph_type, tooth_numbers, display_order, title
                    ) VALUES ($1, $2, $3, $4, $5, 'STATIC_PNG', '2d', $6, $7, 0, $8)
                    "#,
                )
                .bind(item_id)
                .bind(new_case_id)
                .bind(study_id)
                .bind(payload.series_uid.trim())
                .bind(&source_instance_key)
                .bind(&effective_rad_type)
                .bind(&payload.tooth_numbers)
                .bind(&title)
                .execute(&mut *tx)
                .await?;

                linked_case_id = Some(new_case_id);
                case_summary = Some(json!({
                    "id": new_case_id,
                    "title": title,
                    "patient_id": pid,
                    "item_id": item_id,
                    "source_instance_key": source_instance_key,
                }));
            }
        }

        let row = sqlx::query_as::<_, DerivedCaptureRow>(
            r#"
            INSERT INTO derived_captures (
              id, study_id, dentist_id, clinic_id, case_id, series_uid, title,
              capture_mode, image_url, storage_key, sha256, mime_type,
              byte_size, width_px, height_px, pixel_spacing_mm, provenance_json
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'image/webp', $12, $13, $14, $15, $16)
            RETURNING id, study_id, dentist_id, clinic_id, case_id, series_uid, title,
                      capture_mode, image_url, storage_key, sha256, mime_type,
                      byte_size, width_px, height_px, pixel_spacing_mm, provenance_json, created_at
            "#,
        )
        .bind(capture_id)
        .bind(study_id)
        .bind(user.id)
        .bind(access.clinic_id)
        .bind(linked_case_id)
        .bind(payload.series_uid.trim())
        .bind(&title)
        .bind(&payload.capture_mode)
        .bind(&image_url)
        .bind(&stored.storage_key)
        .bind(&stored.sha256)
        .bind(stored.byte_size as i64)
        .bind(stored.width as i32)
        .bind(stored.height as i32)
        .bind(payload.pixel_spacing_mm)
        .bind(&provenance_json)
        .fetch_one(&mut *tx)
        .await?;

        tx.commit().await?;
        Ok((row, case_summary))
    }
    .await;

    match tx_result {
        Ok((row, case_summary)) => Ok((
            StatusCode::CREATED,
            Json(json!({
                "capture": row,
                "case": case_summary,
                "deduplicated": stored.deduplicated,
            })),
        )),
        Err(err) => {
            cleanup_on_failure(
                state.config.storage_root.clone(),
                stored.storage_key,
                stored.deduplicated,
            );
            if reserved_bytes > 0 {
                let _ = release_quota(pool, user.id, reserved_bytes).await;
            }
            Err(err)
        }
    }
}

pub async fn list_all_captures(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let clinic_id = user.active_clinic_id();

    let rows = sqlx::query_as::<_, DerivedCaptureWithStudyRow>(
        r#"
        SELECT dc.id, dc.study_id, dc.dentist_id, dc.clinic_id, dc.case_id, dc.series_uid, dc.title,
               dc.capture_mode, dc.image_url, dc.storage_key, dc.sha256, dc.mime_type,
               dc.byte_size, dc.width_px, dc.height_px, dc.pixel_spacing_mm, dc.provenance_json, dc.created_at,
               s.folder_name AS study_folder_name,
               COALESCE(NULLIF(s.original_name, ''), NULLIF(s.description, ''), s.folder_name) AS study_name,
               p.full_name AS patient_name
        FROM derived_captures dc
        JOIN imaging_studies s ON s.id = dc.study_id
        LEFT JOIN xcore_patients p ON p.id = s.patient_id
        WHERE (
            s.dentist_id = $1
            OR ($2::bigint IS NOT NULL AND s.clinic_id = $2)
            OR EXISTS (
                SELECT 1 FROM study_dentist_shares sh
                WHERE sh.study_id = s.id
                  AND sh.recipient_dentist_id = $1
                  AND sh.revoked_at IS NULL
            )
        )
        ORDER BY dc.created_at DESC
        "#,
    )
    .bind(user.id)
    .bind(clinic_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({
        "captures": rows,
    })))
}

pub async fn update_capture(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(capture_id): AxumPath<Uuid>,
    Json(payload): Json<UpdateCapturePayload>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let row = sqlx::query_as::<_, DerivedCaptureRow>(
        r#"
        SELECT id, study_id, dentist_id, clinic_id, case_id, series_uid, title,
               capture_mode, image_url, storage_key, sha256, mime_type,
               byte_size, width_px, height_px, pixel_spacing_mm, provenance_json, created_at
        FROM derived_captures
        WHERE id = $1
        "#,
    )
    .bind(capture_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("capture_not_found", "Derived capture not found"))?;

    require_study_access(pool, &user, row.study_id, StudyAction::Write).await?;

    let next_title = match payload.title.as_deref().map(str::trim) {
        Some(t) if !t.is_empty() => t.chars().take(140).collect::<String>(),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_title",
                "Capture title cannot be empty",
            ));
        }
        None => row.title.clone(),
    };

    let mut next_prov = row.provenance_json.clone();
    if let Some(notes) = payload.notes.as_deref() {
        if let Some(obj) = next_prov.as_object_mut() {
            let trimmed = notes.trim();
            if trimmed.is_empty() {
                obj.remove("notes");
            } else {
                obj.insert("notes".to_string(), Value::String(trimmed.to_string()));
            }
        }
    }

    let updated = sqlx::query_as::<_, DerivedCaptureRow>(
        r#"
        UPDATE derived_captures
        SET title = $2,
            provenance_json = $3
        WHERE id = $1
        RETURNING id, study_id, dentist_id, clinic_id, case_id, series_uid, title,
                  capture_mode, image_url, storage_key, sha256, mime_type,
                  byte_size, width_px, height_px, pixel_spacing_mm, provenance_json, created_at
        "#,
    )
    .bind(capture_id)
    .bind(&next_title)
    .bind(&next_prov)
    .fetch_one(pool)
    .await?;

    Ok(Json(json!({ "capture": updated })))
}

pub async fn list_study_captures(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::Read).await?;

    let rows = sqlx::query_as::<_, DerivedCaptureRow>(
        r#"
        SELECT id, study_id, dentist_id, clinic_id, case_id, series_uid, title,
               capture_mode, image_url, storage_key, sha256, mime_type,
               byte_size, width_px, height_px, pixel_spacing_mm, provenance_json, created_at
        FROM derived_captures
        WHERE study_id = $1
        ORDER BY created_at DESC
        "#,
    )
    .bind(study_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({
        "study_id": study_id,
        "captures": rows,
    })))
}

pub async fn get_capture_detail(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(capture_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let row = sqlx::query_as::<_, DerivedCaptureRow>(
        r#"
        SELECT id, study_id, dentist_id, clinic_id, case_id, series_uid, title,
               capture_mode, image_url, storage_key, sha256, mime_type,
               byte_size, width_px, height_px, pixel_spacing_mm, provenance_json, created_at
        FROM derived_captures
        WHERE id = $1
        "#,
    )
    .bind(capture_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("capture_not_found", "Derived capture not found"))?;

    require_study_access(pool, &user, row.study_id, StudyAction::Read).await?;

    Ok(Json(json!({ "capture": row })))
}

pub async fn get_capture_image(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(capture_id): AxumPath<Uuid>,
    req_headers: HeaderMap,
) -> Result<Response, ApiError> {
    let pool = state.require_db()?;
    let row = sqlx::query_as::<_, DerivedCaptureRow>(
        r#"
        SELECT id, study_id, dentist_id, clinic_id, case_id, series_uid, title,
               capture_mode, image_url, storage_key, sha256, mime_type,
               byte_size, width_px, height_px, pixel_spacing_mm, provenance_json, created_at
        FROM derived_captures
        WHERE id = $1
        "#,
    )
    .bind(capture_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("capture_not_found", "Derived capture not found"))?;

    require_study_access(pool, &user, row.study_id, StudyAction::Read).await?;

    let etag = format!("\"{}\"", row.sha256);
    if let Some(inm) = req_headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
    {
        if inm.trim() == etag || inm.trim().trim_start_matches("W/") == etag {
            let mut headers = HeaderMap::new();
            if let Ok(val) = HeaderValue::from_str(&etag) {
                headers.insert(header::ETAG, val);
            }
            headers.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("private, max-age=31536000, immutable"),
            );
            return Ok((StatusCode::NOT_MODIFIED, headers).into_response());
        }
    }

    let storage_root = state.config.storage_root.clone();
    let storage_key = row.storage_key.clone();
    let bytes = tokio::task::spawn_blocking(move || {
        let store = LocalCaptureBlobStore::new(&storage_root);
        store.get_bytes(&storage_key)
    })
    .await
    .map_err(|err| ApiError::internal(format!("Capture read task failed: {err}")))?
    .map_err(|_| ApiError::not_found("capture_blob_missing", "Capture image file not found"))?;

    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/webp"));
    if let Ok(val) = HeaderValue::from_str(&etag) {
        headers.insert(header::ETAG, val);
    }
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    if let Ok(val) = HeaderValue::from_str(&format!("{:.6}", row.pixel_spacing_mm)) {
        headers.insert("x-pixel-spacing-mm", val);
    }

    Ok((StatusCode::OK, headers, bytes).into_response())
}

pub async fn delete_capture(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(capture_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let row = sqlx::query_as::<_, DerivedCaptureRow>(
        r#"
        SELECT id, study_id, dentist_id, clinic_id, case_id, series_uid, title,
               capture_mode, image_url, storage_key, sha256, mime_type,
               byte_size, width_px, height_px, pixel_spacing_mm, provenance_json, created_at
        FROM derived_captures
        WHERE id = $1
        "#,
    )
    .bind(capture_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("capture_not_found", "Derived capture not found"))?;

    require_study_access(pool, &user, row.study_id, StudyAction::Write).await?;

    sqlx::query("DELETE FROM derived_captures WHERE id = $1")
        .bind(capture_id)
        .execute(pool)
        .await?;

    let remaining_refs: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM derived_captures WHERE storage_key = $1")
            .bind(&row.storage_key)
            .fetch_one(pool)
            .await?;

    let mut blob_deleted = false;
    if remaining_refs == 0 {
        let store = LocalCaptureBlobStore::new(&state.config.storage_root);
        blob_deleted = store.delete_key(&row.storage_key).unwrap_or(false);
        let _ = release_quota(pool, row.dentist_id, row.byte_size).await;
    }

    Ok(Json(json!({
        "deleted": true,
        "id": capture_id,
        "blob_deleted": blob_deleted,
        "remaining_refs": remaining_refs,
    })))
}
