use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use axum::body::Body;
use axum::extract::{FromRequestParts, Path as AxumPath, Query, Request, State};
use axum::http::request::Parts;
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tower_http::services::ServeFile;
use xcore_domain::access_policy::StudyAction;
use xcore_domain::models::{SliceAxis, SourceKind};
use xcore_imaging::dicom::scan_study_directory;
use xcore_imaging::error::ImagingError;
use xcore_imaging::mmap_slice::{
    load_2d_source, render_2d_instance_png_with_options, BoneDensityHistogram, MmapVolume,
    NormalizedRoi, WindowLevel,
};
use xcore_imaging::sr::{extract_structured_reports, StructuredReportResponse};
use xcore_imaging::types::{
    InstanceInfo, ScannedStudy, SeriesClassification, SeriesInfo, SpacingSource,
};
use xcore_imaging::vti::{
    find_cached_vti_for_quality, has_volume_cache, touch_volume_cache_files, volume_cache_dir,
    volume_meta_path, QualityPreset, VolumeCacheMeta,
};

use crate::access_policy::{require_study_access, validate_public_share_token};
use crate::auth::{authenticate_token_str, AuthenticatedUser};
use crate::device_scales::{calibration_key, find_device_scale, may_remember, ScaleSubject};
use crate::error::ApiError;
use crate::AppState;

pub struct OptionalAuthUser(pub Option<AuthenticatedUser>);

fn extract_query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=')?;
        if k == key && !v.is_empty() {
            return Some(v.to_string());
        }
    }
    None
}

impl FromRequestParts<AppState> for OptionalAuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        if parts.headers.contains_key(header::AUTHORIZATION) {
            let user = AuthenticatedUser::from_request_parts(parts, state).await?;
            return Ok(Self(Some(user)));
        }
        if let Some(query) = parts.uri.query() {
            if let Some(token) = extract_query_param(query, "token") {
                let user = authenticate_token_str(state, &token).await?;
                return Ok(Self(Some(user)));
            }
        }
        Ok(Self(None))
    }
}

#[derive(Debug, Deserialize)]
pub struct ImagingQuery {
    #[serde(default)]
    pub series_uid: Option<String>,
    #[serde(default)]
    pub share_token: Option<String>,
    #[serde(default)]
    pub sop_instance_uid: Option<String>,
    #[serde(default)]
    pub index: Option<usize>,
    #[serde(default)]
    pub instance: Option<usize>,
    #[serde(default)]
    pub frame: Option<usize>,
    #[serde(default)]
    pub wc: Option<f32>,
    #[serde(default)]
    pub ww: Option<f32>,
    #[serde(default)]
    pub quality: Option<String>,
    #[serde(default)]
    pub roi_x_min: Option<f64>,
    #[serde(default)]
    pub roi_x_max: Option<f64>,
    #[serde(default)]
    pub roi_y_min: Option<f64>,
    #[serde(default)]
    pub roi_y_max: Option<f64>,
    #[serde(default)]
    pub roi_z_min: Option<f64>,
    #[serde(default)]
    pub roi_z_max: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct InstanceEntryResponse {
    pub sop_instance_uid: Option<String>,
    pub instance_number: Option<i32>,
    pub frame_index: Option<i32>,
    pub image_index: i32,
    pub source_kind: SourceKind,
    pub source_path: String,
    pub source_instance_key: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Debug, Serialize)]
pub struct SeriesInstancesResponse {
    pub study_id: String,
    pub series_uid: String,
    pub total: usize,
    pub instances: Vec<InstanceEntryResponse>,
}

#[derive(Debug, FromRow)]
struct StudyFolderRow {
    id: i64,
    status: String,
    folder_name: String,
}

pub(crate) async fn resolve_authorized_study_dir(
    pool: &PgPool,
    storage_root: &Path,
    study_key: &str,
    auth_user: Option<&AuthenticatedUser>,
    share_token: Option<&str>,
) -> Result<(i64, PathBuf), ApiError> {
    let (id, dir, _) =
        authorized_study(pool, storage_root, study_key, auth_user, share_token).await?;
    Ok((id, dir))
}

async fn authorized_study(
    pool: &PgPool,
    storage_root: &Path,
    study_key: &str,
    auth_user: Option<&AuthenticatedUser>,
    share_token: Option<&str>,
) -> Result<(i64, PathBuf, String), ApiError> {
    let row = if let Ok(numeric_id) = study_key.parse::<i64>() {
        sqlx::query_as::<_, StudyFolderRow>(
            "SELECT id, folder_name, status FROM imaging_studies WHERE id = $1",
        )
        .bind(numeric_id)
        .fetch_optional(pool)
        .await?
    } else {
        sqlx::query_as::<_, StudyFolderRow>(
            "SELECT id, folder_name, status FROM imaging_studies WHERE folder_name = $1 LIMIT 1",
        )
        .bind(study_key)
        .fetch_optional(pool)
        .await?
    }
    .ok_or_else(|| ApiError::not_found("study_not_found", "Study not found"))?;

    if let Some(token) = share_token.map(str::trim).filter(|s| !s.is_empty()) {
        let share = validate_public_share_token(pool, token).await?;
        if share.study_id != row.id {
            return Err(ApiError::forbidden(
                "share_study_mismatch",
                "Share token does not grant access to this study",
            ));
        }
    } else if let Some(user) = auth_user {
        require_study_access(pool, user, row.id, StudyAction::Read).await?;
    } else {
        return Err(ApiError::unauthorized(
            "token_required",
            "Authentication or a valid share_token is required",
        ));
    }

    if row.folder_name.contains("..")
        || row.folder_name.contains('/')
        || row.folder_name.contains('\\')
    {
        return Err(ApiError::bad_request(
            "invalid_study_folder",
            "Invalid study folder name",
        ));
    }

    let study_dir = storage_root.join(&row.folder_name);
    if !study_dir.exists() || !study_dir.is_dir() {
        return Err(ApiError::not_found(
            "study_files_not_found",
            "Study imaging directory not found on disk",
        ));
    }

    Ok((row.id, study_dir, row.status))
}

fn has_valid_raw_cache(study_dir: &Path, meta_path: &Path) -> bool {
    let Ok(bytes) = std::fs::read(meta_path) else {
        return false;
    };
    let Ok(meta) = serde_json::from_slice::<VolumeCacheMeta>(&bytes) else {
        return false;
    };
    // Without a range the values were cut off when they were stored.
    !meta.is_outdated() && volume_cache_dir(study_dir).join(&meta.raw_file).is_file()
}

async fn resolve_or_build_volume_meta(
    state: &AppState,
    study_id: i64,
    study_dir: &Path,
    requested_series_uid: Option<&str>,
) -> Result<PathBuf, ApiError> {
    if let Some(uid) = requested_series_uid {
        let meta_path = volume_meta_path(study_dir, uid);
        if has_valid_raw_cache(study_dir, &meta_path) {
            return Ok(meta_path);
        }
    } else if let Ok(entries) = std::fs::read_dir(volume_cache_dir(study_dir)) {
        let mut metas: Vec<PathBuf> = entries
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("volume_") && n.ends_with(".meta.json"))
            })
            .collect();
        metas.sort();
        if let Some(first) = metas
            .into_iter()
            .find(|p| has_valid_raw_cache(study_dir, p))
        {
            return Ok(first);
        }
    }

    let study_dir_owned = study_dir.to_path_buf();
    let scanned = tokio::task::spawn_blocking(move || scan_study_directory(&study_dir_owned))
        .await
        .map_err(|e| ApiError::internal(format!("Scan task failed: {e}")))?
        .map_err(|e| ApiError::bad_request("scan_failed", e.to_string()))?;

    let target_series = match requested_series_uid {
        Some(uid) => scanned.series.into_iter().find(|s| s.series_uid == uid),
        None => scanned
            .series
            .into_iter()
            .find(|s| s.classification == SeriesClassification::ThreeD),
    }
    .ok_or_else(|| ApiError::not_found("volume_series_not_found", "3D volume series not found"))?;

    let converted = state
        .conversions
        .convert_study_series(
            state.require_db()?,
            study_id,
            study_dir.to_path_buf(),
            target_series,
            QualityPreset::Standard,
        )
        .await
        .map_err(|e| ApiError::internal(format!("Volume conversion failed: {e}")))?;

    Ok(converted.meta_path)
}

fn parse_slice_axis(view: &str) -> Result<SliceAxis, ApiError> {
    match view.trim().to_lowercase().as_str() {
        "axial" => Ok(SliceAxis::Axial),
        "coronal" => Ok(SliceAxis::Coronal),
        "sagittal" => Ok(SliceAxis::Sagittal),
        _ => Err(ApiError::bad_request(
            "invalid_view",
            "view must be axial, coronal, or sagittal",
        )),
    }
}

pub async fn stream_slice(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath((study_key, view, index)): AxumPath<(String, String, i64)>,
    Query(query): Query<ImagingQuery>,
) -> Result<Response, ApiError> {
    let axis = parse_slice_axis(&view)?;
    if index < 0 {
        return Err(ApiError::bad_request(
            "slice_index_out_of_bounds",
            "Slice index must be non-negative",
        ));
    }

    reject_patient_link(&query)?;
    let pool = state.require_db()?;
    let (study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;

    let meta_path =
        resolve_or_build_volume_meta(&state, study_id, &study_dir, query.series_uid.as_deref())
            .await?;

    let wl = WindowLevel {
        center: query.wc.unwrap_or(0.5),
        width: query.ww.unwrap_or(1.0),
    };
    let idx_usize = index as usize;

    let touch_dir = study_dir.clone();
    let touch_uid = query.series_uid.clone();
    let (jpeg_bytes, spacing, slice_thickness) = tokio::task::spawn_blocking(move || {
        let vol = MmapVolume::open(&meta_path)?;
        let jpeg = vol.render_slice_jpeg(axis, idx_usize, wl)?;
        touch_volume_cache_files(&touch_dir, touch_uid.as_deref());
        Ok::<_, xcore_imaging::error::ImagingError>((
            jpeg,
            vol.meta.spacing[0],
            vol.meta.spacing[2],
        ))
    })
    .await
    .map_err(|e| ApiError::internal(format!("Slice task failed: {e}")))?
    .map_err(|e| {
        let msg = e.to_string();
        if msg.contains("out of bounds") {
            ApiError::bad_request("slice_index_out_of_bounds", msg)
        } else {
            ApiError::internal(msg)
        }
    })?;

    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/jpeg"));
    if let Ok(v) = HeaderValue::from_str(&spacing.to_string()) {
        headers.insert("X-Pixel-Spacing", v);
    }
    if let Ok(v) = HeaderValue::from_str(&slice_thickness.to_string()) {
        headers.insert("X-Slice-Thickness", v);
    }
    if let Ok(v) = HeaderValue::from_str(&index.to_string()) {
        headers.insert("X-Slice-Index", v);
    }
    headers.insert("X-View-Type", HeaderValue::from_static(axis.as_str()));

    Ok((StatusCode::OK, headers, jpeg_bytes).into_response())
}

fn find_existing_volume_meta(
    study_dir: &Path,
    requested_series_uid: Option<&str>,
) -> Option<PathBuf> {
    if let Some(uid) = requested_series_uid {
        let meta_path = volume_meta_path(study_dir, uid);
        if meta_path.exists() {
            return Some(meta_path);
        }
        return None;
    }

    let entries = std::fs::read_dir(volume_cache_dir(study_dir)).ok()?;
    let mut metas: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("volume_") && n.ends_with(".meta.json"))
        })
        .collect();
    metas.sort();
    metas.into_iter().next()
}

// A Morita instance points at the entire .vol, not a decodable 2D frame.
// On a cold cache, join the same conversion as the workstation and uploader.
async fn preview_png(
    state: &AppState,
    study_id: i64,
    study_dir: PathBuf,
    requested_uid: Option<String>,
    missing: &'static str,
) -> Result<Vec<u8>, ApiError> {
    enum Preview {
        Ready(Vec<u8>),
        Volume(Box<SeriesInfo>),
    }
    let dir = study_dir.clone();
    let preview = tokio::task::spawn_blocking(move || {
        if let Some(meta_path) = find_existing_volume_meta(&dir, requested_uid.as_deref()) {
            if let Ok(png) =
                MmapVolume::open(&meta_path).and_then(|vol| vol.render_middle_axial_preview_png())
            {
                return Ok(Preview::Ready(png));
            }
        }
        let scanned = scan_study_directory(&dir)?;
        let series = scanned
            .series
            .into_iter()
            .filter(|s| {
                requested_uid
                    .as_ref()
                    .is_none_or(|uid| s.series_uid == *uid)
            })
            .min_by_key(|s| match s.classification {
                SeriesClassification::ThreeD => 0,
                SeriesClassification::TwoD => 1,
                _ => 2,
            })
            .ok_or_else(|| ImagingError::InvalidInput("No matching series".into()))?;
        if series.morita_volume.is_some() {
            return Ok(Preview::Volume(Box::new(series)));
        }
        let index = if series.classification == SeriesClassification::ThreeD {
            series.instances.len() / 2
        } else {
            0
        };
        let instance = series
            .instances
            .get(index)
            .ok_or_else(|| ImagingError::InvalidInput("Instance not found".into()))?;
        let frame = instance.frame_index.map(|f| f.max(0) as usize);
        render_2d_instance_png_with_options(&instance.file_path, frame, None, None)
            .map(Preview::Ready)
    })
    .await
    .map_err(|e| ApiError::internal(format!("Preview task failed: {e}")))?
    .map_err(|e| ApiError::not_found(missing, e.to_string()))?;

    match preview {
        Preview::Ready(png) => Ok(png),
        Preview::Volume(series) => {
            let converted = state
                .conversions
                .convert_study_series(
                    state.require_db()?,
                    study_id,
                    study_dir,
                    *series,
                    QualityPreset::Standard,
                )
                .await
                .map_err(|e| ApiError::internal(format!("Volume conversion failed: {e}")))?;
            tokio::task::spawn_blocking(move || {
                MmapVolume::open(&converted.meta_path)?.render_middle_axial_preview_png()
            })
            .await
            .map_err(|e| ApiError::internal(format!("Preview task failed: {e}")))?
            .map_err(|e| ApiError::not_found(missing, e.to_string()))
        }
    }
}

pub async fn get_volume_preview(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath(study_key): AxumPath<String>,
    Query(query): Query<ImagingQuery>,
) -> Result<Response, ApiError> {
    reject_patient_link(&query)?;
    let pool = state.require_db()?;
    let (study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;

    let png_bytes = preview_png(
        &state,
        study_id,
        study_dir,
        query.series_uid,
        "preview_not_found",
    )
    .await?;

    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=300"),
    );

    Ok((StatusCode::OK, headers, png_bytes).into_response())
}

pub async fn get_series_thumbnail(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath((study_key, series_uid)): AxumPath<(String, String)>,
    Query(query): Query<ImagingQuery>,
) -> Result<Response, ApiError> {
    reject_patient_link(&query)?;
    let pool = state.require_db()?;
    let (study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;

    let png_bytes = preview_png(
        &state,
        study_id,
        study_dir,
        Some(series_uid),
        "thumbnail_not_found",
    )
    .await?;

    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=300"),
    );

    Ok((StatusCode::OK, headers, png_bytes).into_response())
}

pub async fn get_density_histogram(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath(study_key): AxumPath<String>,
    Query(query): Query<ImagingQuery>,
) -> Result<Json<BoneDensityHistogram>, ApiError> {
    reject_patient_link(&query)?;
    let pool = state.require_db()?;
    let (study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;

    let roi = NormalizedRoi::from_optional_bounds(
        query.roi_x_min,
        query.roi_x_max,
        query.roi_y_min,
        query.roi_y_max,
        query.roi_z_min,
        query.roi_z_max,
    )
    .map_err(|e| ApiError::bad_request("INVALID_ROI", e.to_string()))?;

    let meta_path =
        resolve_or_build_volume_meta(&state, study_id, &study_dir, query.series_uid.as_deref())
            .await?;

    let histogram = tokio::task::spawn_blocking(move || {
        let vol = MmapVolume::open(&meta_path)?;
        let stats = vol.meta.scalar_stats.clone();
        vol.compute_bone_density_histogram_with_roi(roi, stats.as_ref())
    })
    .await
    .map_err(|e| ApiError::internal(format!("Histogram task failed: {e}")))?
    .map_err(|e| ApiError::internal(e.to_string()))?;

    Ok(Json(histogram))
}

pub async fn get_series_instances(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath((study_key, series_uid)): AxumPath<(String, String)>,
    Query(query): Query<ImagingQuery>,
) -> Result<Json<SeriesInstancesResponse>, ApiError> {
    let pool = state.require_db()?;
    let (_study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;

    let dir_clone = study_dir.clone();
    let scanned = tokio::task::spawn_blocking(move || scan_study_directory(&dir_clone))
        .await
        .map_err(|e| ApiError::internal(format!("Scan task failed: {e}")))?
        .map_err(|e| ApiError::internal(e.to_string()))?;

    let series = scanned
        .series
        .into_iter()
        .find(|s| s.series_uid == series_uid)
        .ok_or_else(|| ApiError::not_found("series_not_found", "Series not found in study"))?;

    let source_kind = series.source_kind;
    let instances: Vec<InstanceEntryResponse> = series
        .instances
        .into_iter()
        .map(|inst| {
            let rel = inst
                .file_path
                .strip_prefix(&study_dir)
                .unwrap_or(&inst.file_path)
                .to_string_lossy()
                .replace('\\', "/");
            InstanceEntryResponse {
                sop_instance_uid: inst.sop_instance_uid,
                instance_number: inst.instance_number,
                frame_index: inst.frame_index,
                image_index: inst.image_index,
                source_kind,
                source_path: if patient_view(&query) {
                    String::new()
                } else {
                    rel
                },
                source_instance_key: inst.source_instance_key.0,
                width: inst.columns,
                height: inst.rows,
            }
        })
        .collect();

    Ok(Json(SeriesInstancesResponse {
        study_id: study_key,
        series_uid,
        total: instances.len(),
        instances,
    }))
}

pub async fn get_structured_report(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath(study_key): AxumPath<String>,
    Query(query): Query<ImagingQuery>,
) -> Result<Json<StructuredReportResponse>, ApiError> {
    reject_patient_link(&query)?;
    let pool = state.require_db()?;
    let (_study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;

    let report = tokio::task::spawn_blocking(move || extract_structured_reports(&study_dir))
        .await
        .map_err(|e| ApiError::internal(format!("SR extraction failed: {e}")))?
        .map_err(|e| ApiError::internal(e.to_string()))?;

    Ok(Json(report))
}

pub async fn get_study_gallery(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath(study_key): AxumPath<String>,
    Query(query): Query<ImagingQuery>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let (_study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;

    let dir_clone = study_dir.clone();
    let scanned = tokio::task::spawn_blocking(move || scan_study_directory(&dir_clone))
        .await
        .map_err(|e| ApiError::internal(format!("Scan task failed: {e}")))?
        .map_err(|e| ApiError::internal(e.to_string()))?;

    let series: Vec<Value> = scanned
        .series
        .iter()
        .map(|s| {
            if patient_view(&query) {
                return json!({
                    "series_uid": s.series_uid,
                    "classification": s.classification.as_str(),
                    "type": s.classification.series_type_label(),
                    "slice_count": s.instances.len(),
                    "initial_slice_index": xcore_imaging::vti::initial_slice_index(s),
                });
            }
            let has_vti = has_volume_cache(&study_dir, &s.series_uid);
            let series_type = s.classification.series_type_label();
            let thumbnail_url = match s.classification {
                SeriesClassification::TwoD => Some(format!("/image/{study_key}/{}", s.series_uid)),
                SeriesClassification::ThreeD => {
                    Some(format!("/thumbnail/{study_key}/{}", s.series_uid))
                }
                _ => None,
            };
            json!({
                "series_uid": s.series_uid,
                "series_number": s.series_number,
                "series_description": s.series_description,
                "description": s.series_description,
                "title": s.series_description,
                "modality": s.modality,
                "dental_modality": s.dental_modality,
                "classification": s.classification.as_str(),
                "type": series_type,
                "slice_count": s.instances.len(),
                "num_slices": s.instances.len(),
                "initial_slice_index": xcore_imaging::vti::initial_slice_index(s),
                "status": "ready",
                "has_vti": has_vti,
                "thumbnail_url": thumbnail_url,
                "spacing": s.spacing,
            })
        })
        .collect();

    Ok(Json(json!({
        "study_id": study_key,
        "total_series": series.len(),
        "scanning": false,
        "series": series,
    })))
}

pub async fn get_study_metadata(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath(study_key): AxumPath<String>,
    Query(query): Query<ImagingQuery>,
) -> Result<Json<Value>, ApiError> {
    reject_patient_link(&query)?;
    let pool = state.require_db()?;
    let (study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;

    let manual_calibrations: Value = sqlx::query_scalar(
        "SELECT COALESCE(metadata->'manual_calibrations', '{}'::jsonb) FROM imaging_studies WHERE id = $1",
    )
    .bind(study_id)
    .fetch_optional(pool)
    .await?
    .unwrap_or_else(|| json!({}));

    let dir_clone = study_dir.clone();
    let scanned = tokio::task::spawn_blocking(move || scan_study_directory(&dir_clone))
        .await
        .map_err(|e| ApiError::internal(format!("Scan task failed: {e}")))?
        .map_err(|e| ApiError::internal(e.to_string()))?;

    let selected = query
        .series_uid
        .as_deref()
        .and_then(|uid| scanned.series.iter().find(|s| s.series_uid == uid))
        .or_else(|| scanned.series.first());

    let series_list: Vec<Value> = scanned
        .series
        .iter()
        .map(|s| {
            json!({
                "series_uid": s.series_uid,
                "series_number": s.series_number,
                "description": s.series_description,
                "modality": s.modality,
                "dental_modality": s.dental_modality,
                "type": s.classification.series_type_label(),
                "slice_count": s.instances.len(),
                "spacing": s.spacing,
            })
        })
        .collect();

    let scalar_stats = match selected
        .filter(|s| s.classification == SeriesClassification::ThreeD)
        .and_then(|s| find_existing_volume_meta(&study_dir, Some(&s.series_uid)))
    {
        Some(meta_path) => tokio::task::spawn_blocking(move || {
            xcore_imaging::mmap_slice::load_or_compute_scalar_stats(&meta_path)
        })
        .await
        .map_err(|e| ApiError::internal(format!("Scalar stats task failed: {e}")))?
        .unwrap_or_else(|err| {
            tracing::warn!(error = %err, "volume scalar stats unavailable");
            None
        }),
        None => None,
    };

    // Without a source the size is a placeholder and must not reach anything that measures.
    // Readers of this field write plain millimetres, so approximations stay out as well.
    let spacing_source = selected.and_then(|s| s.spacing_source);
    let pixel_spacing = selected
        .filter(|_| spacing_source == Some(SpacingSource::Object))
        .map(|s| [s.spacing[0], s.spacing[1]]);
    let slice_thickness = selected.map(|s| s.spacing[2]);
    let dimensions = selected.and_then(|s| {
        let first = s.instances.first()?;
        Some([
            first.columns.unwrap_or(0),
            first.rows.unwrap_or(0),
            s.instances.len() as u32,
        ])
    });

    let manual_calibration = selected
        .and_then(|s| manual_calibrations.get(&s.series_uid))
        .cloned();

    let is_public_token_scope = auth_user.is_none();
    let exposed_patient_name = if is_public_token_scope {
        None
    } else {
        scanned.metadata.patient.name.as_deref()
    };
    let exposed_patient_id = if is_public_token_scope {
        None
    } else {
        scanned.metadata.patient.patient_id.as_deref()
    };

    Ok(Json(json!({
        "study_id": study_key,
        "study_uid": scanned.metadata.study_instance_uid,
        "patient_name": exposed_patient_name,
        "patient_id": exposed_patient_id,
        "study_date": scanned.metadata.study_date,
        "modality": selected.map(|s| s.modality.as_str()).unwrap_or("OT"),
        "pixel_spacing": pixel_spacing,
        "spacing_source": spacing_source,
        "slice_thickness": slice_thickness,
        "dimensions": dimensions,
        "series": series_list,
        "scalar_stats": scalar_stats,
        "manual_calibration": manual_calibration,
        "manual_calibrations": manual_calibrations,
    })))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeSourceResponse {
    pub series_uid: String,
    pub dimensions: [usize; 3],
    pub spacing: [f64; 3],
    pub origin: [f64; 3],
    /// LPS unit vectors of the x, y and z index axes; `null` when the source has none.
    pub direction: Option<[[f64; 3]; 3]>,
    pub uniform_slice_spacing: bool,
    /// Places kept empty because their slice is not among the files.
    pub missing_slices: usize,
    pub spacing_known: bool,
    pub byte_length: u64,
    /// Native grey value of stored 0 and 65535.
    pub value_range: [f64; 2],
    pub scalar_stats: Option<xcore_imaging::scalar_stats::VolumeScalarStats>,
}

struct SourceVolume {
    meta: VolumeCacheMeta,
    meta_path: PathBuf,
    raw_path: PathBuf,
    series_uid: String,
}

async fn resolve_source_volume(
    state: &AppState,
    study_key: &str,
    auth_user: Option<&AuthenticatedUser>,
    query: &ImagingQuery,
) -> Result<SourceVolume, ApiError> {
    let pool = state.require_db()?;
    let (study_id, study_dir, status) = authorized_study(
        pool,
        &state.config.storage_root,
        study_key,
        auth_user,
        query.share_token.as_deref(),
    )
    .await?;
    let series_uid = query
        .series_uid
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("series_uid_required", "series_uid is required"))?
        .to_string();
    let meta_path =
        resolve_or_build_volume_meta(state, study_id, &study_dir, Some(&series_uid)).await?;
    let bytes = tokio::fs::read(&meta_path)
        .await
        .map_err(|_| ApiError::not_found("volume_not_found", "Volume cache not found"))?;
    let meta: VolumeCacheMeta = serde_json::from_slice(&bytes)
        .map_err(|e| ApiError::internal(format!("Volume cache metadata is invalid: {e}")))?;
    let raw_path = meta_path.with_file_name(&meta.raw_file);
    // A prior process may have finished conversion without persisting its result.
    // Validate the complete cache before repairing a stale status on a cache hit.
    if matches!(status.as_str(), "processing" | "error") {
        let quality = QualityPreset::from_str_opt(meta.vti_quality.as_deref());
        if let Some(cached) = find_cached_vti_for_quality(&study_dir, &series_uid, quality) {
            if MmapVolume::open(&meta_path).is_ok()
                && cached.vti_path.metadata().is_ok_and(|m| m.len() > 0)
            {
                if let Err(error) =
                    crate::conversion::record_result(pool, study_id, &study_dir, &series_uid, true)
                        .await
                {
                    tracing::warn!(study_id, %error, "Could not reconcile cached volume status");
                }
            }
        }
    }
    let touch_uid = series_uid.clone();
    let _ = tokio::task::spawn_blocking(move || {
        touch_volume_cache_files(&study_dir, Some(&touch_uid));
    })
    .await;
    Ok(SourceVolume {
        meta,
        meta_path,
        raw_path,
        series_uid,
    })
}

/// Geometry of the unprocessed volume that slices, reformats and measurements use.
pub async fn get_volume_source(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath(study_key): AxumPath<String>,
    Query(query): Query<ImagingQuery>,
) -> Result<Json<VolumeSourceResponse>, ApiError> {
    let source = resolve_source_volume(&state, &study_key, auth_user.as_ref(), &query).await?;
    let meta_path = source.meta_path;
    let scalar_stats = tokio::task::spawn_blocking(move || {
        xcore_imaging::mmap_slice::load_or_compute_scalar_stats(&meta_path)
    })
    .await
    .map_err(|e| ApiError::internal(format!("Scalar stats task failed: {e}")))?
    .unwrap_or(None);
    let meta = source.meta;
    let value_range = meta
        .raw_range
        .unwrap_or([f64::from(meta.hu_min), f64::from(meta.hu_max)]);
    let scalar_stats = scalar_stats.map(|s| s.spread_over(value_range));
    let [nx, ny, nz] = meta.dimensions;
    Ok(Json(VolumeSourceResponse {
        series_uid: source.series_uid,
        dimensions: meta.dimensions,
        spacing: meta.spacing,
        origin: meta.origin,
        direction: meta.direction,
        uniform_slice_spacing: meta.uniform_slice_spacing,
        missing_slices: meta.missing_slices.unwrap_or(0),
        spacing_known: meta.spacing_known,
        byte_length: (nx * ny * nz * 2) as u64,
        value_range,
        scalar_stats,
    }))
}

/// Streams the voxels as little-endian `u16`, x fastest. Supports byte ranges.
pub async fn get_volume_source_data(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath(study_key): AxumPath<String>,
    Query(query): Query<ImagingQuery>,
    req: Request,
) -> Result<Response, ApiError> {
    let source = resolve_source_volume(&state, &study_key, auth_user.as_ref(), &query).await?;
    if source.meta.raw_dtype.as_deref() != Some(xcore_imaging::vti::RAW_DTYPE_U16) {
        return Err(ApiError::internal(
            "Volume cache has an unsupported voxel type",
        ));
    }
    let served = ServeFile::new(&source.raw_path)
        .try_call(req)
        .await
        .map_err(|_| ApiError::not_found("volume_not_found", "Volume data not found"))?;
    let mut response = served.map(Body::new);
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(if query.share_token.is_some() {
            "no-store"
        } else {
            "private, max-age=3600"
        }),
    );
    Ok(response)
}

fn compute_file_etag(len: u64, modified: Option<std::time::SystemTime>) -> String {
    let mtime_ns = modified
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("\"{len}-{mtime_ns}\"")
}

fn if_none_match_matches(req_headers: &HeaderMap, etag: &str) -> bool {
    let Some(raw) = req_headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
    else {
        return false;
    };
    let clean_target = etag.trim_start_matches("W/");
    raw.split(',').any(|candidate| {
        let trimmed = candidate.trim();
        trimmed == "*" || trimmed == etag || trimmed.trim_start_matches("W/") == clean_target
    })
}

fn parse_single_byte_range(req_headers: &HeaderMap, total_len: u64) -> Option<(u64, u64)> {
    if total_len == 0 {
        return None;
    }
    let raw = req_headers.get(header::RANGE)?.to_str().ok()?.trim();
    let spec = raw.strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (start_str, end_str) = spec.split_once('-')?;
    if start_str.is_empty() {
        let suffix: u64 = end_str.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix);
        return Some((start, total_len - 1));
    }
    let start: u64 = start_str.trim().parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_str.trim().is_empty() {
        total_len - 1
    } else {
        end_str.trim().parse::<u64>().ok()?.min(total_len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

pub async fn get_volume_vti(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    method: Method,
    req_headers: HeaderMap,
    AxumPath(study_key): AxumPath<String>,
    Query(query): Query<ImagingQuery>,
) -> Result<Response, ApiError> {
    reject_patient_link(&query)?;
    let pool = state.require_db()?;
    let (study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;

    let quality = QualityPreset::from_str_opt(query.quality.as_deref());
    let requested_uid = query
        .series_uid
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let cached_vti = match requested_uid {
        Some(uid) => find_cached_vti_for_quality(&study_dir, uid, quality).map(|c| c.vti_path),
        None => find_existing_volume_meta(&study_dir, None).and_then(|meta_path| {
            let meta: VolumeCacheMeta =
                serde_json::from_slice(&std::fs::read(&meta_path).ok()?).ok()?;
            let quality_ok = match meta.vti_quality.as_deref() {
                Some(q) => q == quality.as_str(),
                None => quality == QualityPreset::Standard,
            };
            let vti = meta_path.with_file_name(
                meta_path
                    .file_name()?
                    .to_str()?
                    .replace(".meta.json", ".vti"),
            );
            (quality_ok && vti.is_file()).then_some(vti)
        }),
    };

    let vti_path = if let Some(path) = cached_vti {
        let touch_dir = study_dir.clone();
        let touch_uid = requested_uid.map(str::to_string);
        let _ = tokio::task::spawn_blocking(move || {
            touch_volume_cache_files(&touch_dir, touch_uid.as_deref());
        })
        .await;
        path
    } else {
        let dir_clone = study_dir.clone();
        let scanned = tokio::task::spawn_blocking(move || scan_study_directory(&dir_clone))
            .await
            .map_err(|e| ApiError::internal(format!("Scan task failed: {e}")))?
            .map_err(|e| ApiError::not_found("volume_not_found", e.to_string()))?;

        let target = match requested_uid {
            Some(uid) => {
                let matched = scanned.series.into_iter().find(|s| s.series_uid == uid);
                match matched {
                    Some(series) if series.classification == SeriesClassification::ThreeD => series,
                    Some(_) => {
                        return Err(ApiError::bad_request(
                            "series_not_3d",
                            "Requested series is not a 3D volume",
                        ));
                    }
                    None => {
                        return Err(ApiError::not_found(
                            "volume_not_found",
                            "Requested 3D series not found",
                        ));
                    }
                }
            }
            None => scanned
                .series
                .into_iter()
                .find(|s| s.classification == SeriesClassification::ThreeD)
                .ok_or_else(|| ApiError::not_found("volume_not_found", "No 3D series found"))?,
        };

        let converted = state
            .conversions
            .convert_study_series(pool, study_id, study_dir.clone(), target, quality)
            .await
            .map_err(|e| ApiError::internal(format!("VTI conversion failed: {e}")))?;
        converted.vti_path
    };

    let file_meta = tokio::fs::metadata(&vti_path)
        .await
        .map_err(|_| ApiError::not_found("volume_not_found", "Volume VTI file not found"))?;
    let total_len = file_meta.len();
    let etag = compute_file_etag(total_len, file_meta.modified().ok());

    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/xml"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=3600"),
    );
    if let Ok(etag_val) = HeaderValue::from_str(&etag) {
        headers.insert(header::ETAG, etag_val);
    }
    headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if let Ok(vti_size) = HeaderValue::from_str(&total_len.to_string()) {
        headers.insert(header::HeaderName::from_static("x-vti-size"), vti_size);
    }

    if if_none_match_matches(&req_headers, &etag) {
        return Ok((StatusCode::NOT_MODIFIED, headers).into_response());
    }

    if method == Method::HEAD {
        if let Ok(cl) = HeaderValue::from_str(&total_len.to_string()) {
            headers.insert(header::CONTENT_LENGTH, cl);
        }
        return Ok((StatusCode::OK, headers).into_response());
    }

    if let Some((start, end)) = parse_single_byte_range(&req_headers, total_len) {
        let chunk_len = (end - start + 1) as usize;
        let mut file = tokio::fs::File::open(&vti_path)
            .await
            .map_err(|_| ApiError::not_found("volume_not_found", "Volume VTI file not found"))?;
        file.seek(std::io::SeekFrom::Start(start))
            .await
            .map_err(|e| ApiError::internal(format!("Seek failed: {e}")))?;
        let mut buf = vec![0u8; chunk_len];
        file.read_exact(&mut buf)
            .await
            .map_err(|e| ApiError::internal(format!("Range read failed: {e}")))?;

        if let Ok(cl) = HeaderValue::from_str(&chunk_len.to_string()) {
            headers.insert(header::CONTENT_LENGTH, cl);
        }
        if let Ok(cr) = HeaderValue::from_str(&format!("bytes {start}-{end}/{total_len}")) {
            headers.insert(header::CONTENT_RANGE, cr);
        }
        return Ok((StatusCode::PARTIAL_CONTENT, headers, buf).into_response());
    }

    let served = ServeFile::new(&vti_path)
        .try_call(Request::new(Body::empty()))
        .await
        .map_err(|_| ApiError::not_found("volume_not_found", "Volume VTI file not found"))?;
    let mut response = served.map(Body::new);
    let resp_headers = response.headers_mut();
    for (name, value) in &headers {
        resp_headers.insert(name, value.clone());
    }
    if let Ok(cl) = HeaderValue::from_str(&total_len.to_string()) {
        resp_headers.insert(header::CONTENT_LENGTH, cl);
    }

    Ok(response)
}

/// Finds one picture of a series: by SOP instance, by position, or the first.
fn pick_instance<'a>(
    scanned: &'a ScannedStudy,
    series_uid: &str,
    sop: Option<&str>,
    index: Option<usize>,
) -> Result<(&'a SeriesInfo, &'a InstanceInfo), ImagingError> {
    let series = scanned
        .series
        .iter()
        .find(|s| s.series_uid == series_uid)
        .or_else(|| scanned.series.first())
        .ok_or_else(|| ImagingError::InvalidInput("Series not found".to_string()))?;
    let by_sop = sop.and_then(|sop| {
        series
            .instances
            .iter()
            .find(|i| i.sop_instance_uid.as_deref() == Some(sop))
    });
    by_sop
        .or_else(|| index.and_then(|index| series.instances.get(index)))
        .or_else(|| series.instances.first())
        .map(|instance| (series, instance))
        .ok_or_else(|| ImagingError::InvalidInput("Instance not found".to_string()))
}

pub async fn get_2d_image(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath((study_key, series_uid)): AxumPath<(String, String)>,
    Query(query): Query<ImagingQuery>,
) -> Result<Response, ApiError> {
    reject_patient_link(&query)?;
    let pool = state.require_db()?;
    let (_study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;

    let (png_bytes, spacing) = tokio::task::spawn_blocking(move || {
        let scanned = scan_study_directory(&study_dir)?;
        let index = query.index.or(query.instance);
        let sop = query.sop_instance_uid.as_deref();
        let (_, instance) = pick_instance(&scanned, &series_uid, sop, index)?;
        let frame = query
            .frame
            .or_else(|| instance.frame_index.map(|f| f.max(0) as usize));
        let png =
            render_2d_instance_png_with_options(&instance.file_path, frame, query.wc, query.ww)?;
        // This header is read as plain millimetres; an approximation must not pass for one.
        let measured = instance
            .pixel_scale
            .filter(|scale| scale.source == SpacingSource::Object);
        Ok::<_, ImagingError>((png, measured.map(|scale| scale.mm[0])))
    })
    .await
    .map_err(|e| ApiError::internal(format!("2D render task failed: {e}")))?
    .map_err(|e| ApiError::not_found("image_not_found", e.to_string()))?;

    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=3600"),
    );
    if let Some(spacing) = spacing.filter(|v| v.is_finite() && *v > 0.0) {
        if let Ok(v) = HeaderValue::from_str(&spacing.to_string()) {
            headers.insert("X-Pixel-Spacing", v);
        }
    }

    Ok((StatusCode::OK, headers, png_bytes).into_response())
}

/// A radiograph's own grey values, not a rendering of them. What the numbers mean travels
/// in `X-Image-Info`, so picture and scale can never come from two different requests.
pub async fn get_image_source(
    State(state): State<AppState>,
    OptionalAuthUser(auth_user): OptionalAuthUser,
    AxumPath((study_key, series_uid)): AxumPath<(String, String)>,
    Query(query): Query<ImagingQuery>,
) -> Result<Response, ApiError> {
    let pool = state.require_db()?;
    let (study_id, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_key,
        auth_user.as_ref(),
        query.share_token.as_deref(),
    )
    .await?;
    let kept: Value = sqlx::query_scalar(
        "SELECT COALESCE(metadata, '{}'::jsonb) FROM imaging_studies WHERE id = $1",
    )
    .bind(study_id)
    .fetch_optional(pool)
    .await?
    .unwrap_or_else(|| json!({}));

    let for_patient = patient_view(&query);
    let (source, mut info, subject) = tokio::task::spawn_blocking(move || {
        let scanned = scan_study_directory(&study_dir)?;
        let index = query.index.or(query.instance);
        let sop = query.sop_instance_uid.as_deref();
        let (series, instance) = pick_instance(&scanned, &series_uid, sop, index)?;
        if series.series_uid != series_uid {
            return Err(ImagingError::InvalidInput("Series not found".to_string()));
        }
        let frame = query
            .frame
            .or_else(|| instance.frame_index.map(|f| f.max(0) as usize));
        let source = load_2d_source(&instance.file_path, frame)?;
        // One stored for the whole series by the older viewer still counts.
        let calibration_key = calibration_key(series, instance);
        let subject = ScaleSubject::of(series, instance, source.width, source.height);
        let info = json!({
            "manualCalibration": kept["manual_calibrations"]
                .get(&calibration_key)
                .or_else(|| kept["manual_calibrations"].get(&series.series_uid)),
            "borrowedScale": kept["borrowed_scales"].get(&calibration_key),
            "calibrationKey": calibration_key,
            "seriesUid": series.series_uid,
            "modality": series.dental_modality,
            "width": source.width,
            "height": source.height,
            "bytesPerPixel": source.bytes_per_pixel,
            "valueRange": source.value_range,
            "window": source.window,
            "spacing": instance.pixel_scale.map(|scale| scale.mm),
            "spacingSource": instance.pixel_scale.map(|scale| scale.source),
            "device": subject.label,
        });
        Ok::<_, ImagingError>((source, info, subject))
    })
    .await
    .map_err(|e| ApiError::internal(format!("2D source task failed: {e}")))?
    .map_err(|e| ApiError::not_found("image_not_found", e.to_string()))?;
    info["mayRemember"] = json!(may_remember(pool, auth_user.as_ref(), study_id).await);
    info["deviceScale"] = json!(find_device_scale(pool, study_id, &subject).await?);
    if for_patient {
        // Preserve numeric calibration while keeping device and staff labels private.
        for field in ["manualCalibration", "borrowedScale", "deviceScale"] {
            if let Some(scale) = info[field].as_object_mut() {
                scale.retain(|key, _| {
                    matches!(
                        key.as_str(),
                        "mm_per_pixel" | "offered" | "reference_length_mm"
                    )
                });
            }
        }
        if let Some(fields) = info.as_object_mut() {
            for key in ["device", "calibrationKey", "mayRemember"] {
                fields.remove(key);
            }
        }
    }
    // Header values are ASCII; labels typed by people are escaped as \uXXXX.
    let info: String = info
        .to_string()
        .chars()
        .flat_map(|c| {
            if c.is_ascii() {
                vec![c]
            } else {
                let mut units = [0u16; 2];
                c.encode_utf16(&mut units)
                    .iter()
                    .flat_map(|u| format!("\\u{u:04x}").chars().collect::<Vec<_>>())
                    .collect()
            }
        })
        .collect();
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    // Calibration can change at any time, so this answer is never reused.
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        "X-Image-Info",
        HeaderValue::from_str(&info).map_err(|e| ApiError::internal(e.to_string()))?,
    );
    Ok((StatusCode::OK, headers, source.bytes).into_response())
}

fn patient_view(query: &ImagingQuery) -> bool {
    query
        .share_token
        .as_deref()
        .is_some_and(|token| token.trim().starts_with("p_"))
}

fn reject_patient_link(query: &ImagingQuery) -> Result<(), ApiError> {
    if patient_view(query) {
        return Err(ApiError::forbidden(
            "patient_view_only",
            "Akses terbatas untuk tampilan pasien.",
        ));
    }
    Ok(())
}
