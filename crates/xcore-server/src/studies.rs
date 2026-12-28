use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use axum::extract::{Multipart, Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};
use tokio::io::AsyncWriteExt;
use uuid::Uuid;
use xcore_domain::access_policy::{AccessScope, StudyAction};
use xcore_imaging::dicom::scan_study_directory;
use xcore_imaging::storage_io::compress_file_in_place_lossless;
use xcore_imaging::types::SeriesClassification;
use xcore_imaging::vti::{has_volume_cache, QualityPreset, VOLUME_CACHE_DIR_NAME};

use crate::access_policy::{require_patient_access, require_study_access};
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::patients::find_or_create_patient_from_dicom_metadata;
use crate::storage_quota::{check_and_reserve_quota, release_quota};
use crate::AppState;

#[derive(Debug, Clone, Serialize)]
pub struct StudyPatientSummary {
    pub id: i64,
    pub name: String,
    pub full_name: String,
    pub mrn: Option<String>,
    pub phone_number: Option<String>,
    pub date_of_birth: Option<NaiveDate>,
    pub gender: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StudyOwnerSummary {
    pub id: i64,
    pub name: String,
    pub email: String,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct SeriesRowView {
    pub id: i64,
    #[serde(rename = "studyId")]
    pub study_id: i64,
    #[serde(rename = "seriesNumber")]
    pub series_number: Option<i32>,
    pub modality: String,
    pub description: Option<String>,
    #[serde(rename = "bodyPart")]
    pub body_part: Option<String>,
    #[serde(rename = "sliceThickness")]
    pub slice_thickness: Option<f64>,
    #[serde(rename = "pixelSpacing")]
    pub pixel_spacing: Option<Value>,
    #[serde(rename = "numSlices")]
    pub num_slices: i32,
    #[serde(rename = "folderPath")]
    pub folder_path: String,
    #[serde(rename = "previewImageUrl")]
    pub preview_image_url: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StudyResponse {
    pub id: i64,
    #[serde(rename = "patientId")]
    pub patient_id: Option<i64>,
    #[serde(rename = "dentistId")]
    pub dentist_id: Option<i64>,
    #[serde(rename = "clinicId")]
    pub clinic_id: Option<i64>,
    #[serde(rename = "studyDate")]
    pub study_date: NaiveDate,
    pub description: Option<String>,
    pub modality: String,
    #[serde(rename = "folderName")]
    pub folder_name: String,
    #[serde(rename = "originalName")]
    pub original_name: Option<String>,
    pub status: String,
    pub metadata: Value,
    #[serde(rename = "sizeInBytes")]
    pub size_in_bytes: i64,
    #[serde(rename = "createdAt")]
    pub created_at: DateTime<Utc>,
    #[serde(rename = "updatedAt")]
    pub updated_at: DateTime<Utc>,
    pub patient: Option<StudyPatientSummary>,
    #[serde(rename = "ownerDentist")]
    pub owner_dentist: Option<StudyOwnerSummary>,
    pub series: Vec<SeriesRowView>,
    #[serde(rename = "canEditSharedStudy")]
    pub can_edit_shared_study: bool,
    #[serde(rename = "xcoreAccessScope")]
    pub xcore_access_scope: String,
    #[serde(rename = "sharedWithMe")]
    pub shared_with_me: bool,
}

#[derive(Debug, Serialize)]
pub struct GallerySeriesCard {
    pub series_uid: String,
    pub series_number: Option<i32>,
    pub series_description: String,
    pub modality: String,
    pub dental_modality: String,
    pub classification: String,
    #[serde(rename = "type")]
    pub series_type: String,
    pub source_kind: String,
    pub num_slices: usize,
    pub has_vti: bool,
    pub status: String,
    pub spacing: [f64; 3],
}

#[derive(Debug, Serialize)]
pub struct StudyDetailResponse {
    pub study: StudyResponse,
    pub total_series: usize,
    pub series_cards: Vec<GallerySeriesCard>,
}

#[derive(Debug, Deserialize)]
pub struct ListStudiesQuery {
    #[serde(default, alias = "search")]
    pub q: Option<String>,
    #[serde(default)]
    pub scope: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct AssignPatientRequest {
    #[serde(rename = "patientId", alias = "patient_id")]
    pub patient_id: Option<i64>,
}

#[derive(Debug, FromRow)]
struct StudyJoinedRow {
    id: i64,
    patient_id: Option<i64>,
    dentist_id: Option<i64>,
    clinic_id: Option<i64>,
    study_date: NaiveDate,
    description: Option<String>,
    modality: String,
    folder_name: String,
    original_name: Option<String>,
    status: String,
    metadata: Value,
    size_in_bytes: i64,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    patient_full_name: Option<String>,
    patient_mrn: Option<String>,
    patient_phone: Option<String>,
    patient_date_of_birth: Option<NaiveDate>,
    patient_gender: Option<String>,
    owner_name: Option<String>,
    owner_email: Option<String>,
}

fn is_os_junk_relative_path(raw: &str) -> bool {
    let normalized = raw.replace('\\', "/");
    let segments: Vec<&str> = normalized
        .split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if segments.is_empty() {
        return false;
    }
    if segments
        .iter()
        .any(|seg| seg.eq_ignore_ascii_case("__MACOSX"))
    {
        return true;
    }
    let filename = segments.last().copied().unwrap_or_default();
    filename.eq_ignore_ascii_case(".DS_Store")
        || filename.eq_ignore_ascii_case("Thumbs.db")
        || filename.eq_ignore_ascii_case("desktop.ini")
        || filename.starts_with("._")
}

fn is_non_clinical_export_path(raw: &str) -> bool {
    let normalized = raw.replace('\\', "/").to_ascii_lowercase();
    let paths: Vec<_> = normalized
        .split('/')
        .map(str::trim)
        .filter(|part| !part.is_empty() && *part != "." && *part != "..")
        .collect();
    let Some(name) = paths.last().copied() else {
        return true;
    };
    if name == "photo_proc.txt" {
        return false;
    }
    let extension = name.rsplit_once('.').map_or("", |(_, extension)| extension);
    if matches!(
        extension,
        "exe"
            | "dll"
            | "msi"
            | "com"
            | "bat"
            | "cmd"
            | "inf"
            | "ini"
            | "sys"
            | "so"
            | "dylib"
            | "vti"
            | "json"
            | "txt"
            | "xml"
            | "gif"
            | "zip"
            | "tar"
            | "gz"
            | "py"
            | "js"
            | "html"
            | "css"
            | "log"
            | "sql"
            | "md"
            | "pdf"
            | "zsttmp"
            | "tmp"
    ) {
        return true;
    }
    if matches!(extension, "tif" | "tiff") {
        let stem = name.rsplit_once('.').unwrap().0;
        if matches!(stem, "capture" | "scout") || stem.starts_with("pixelgain") {
            return true;
        }
    }
    if !matches!(
        extension,
        "jpg" | "jpeg" | "png" | "bmp" | "webp" | "tif" | "tiff"
    ) {
        return false;
    }
    let asset_name = ["logo", "icon", "button", "splash", "toolbar"]
        .iter()
        .any(|prefix| {
            name.strip_prefix(prefix)
                .and_then(|rest| rest.chars().next())
                .is_some_and(|separator| {
                    matches!(separator, '_' | '-' | '.' | ' ') || separator.is_ascii_digit()
                })
        });
    let asset_directory = paths
        .iter()
        .take(paths.len().saturating_sub(1))
        .any(|part| {
            matches!(
                *part,
                "bin" | "viewer" | "system" | "icons" | "assets" | "resources" | "photo_proc"
            )
        });
    asset_name || asset_directory
}

fn retain_indexed_upload_files(
    study_dir: &Path,
    series: &[xcore_imaging::types::SeriesInfo],
    uploaded_paths: Vec<PathBuf>,
) -> std::io::Result<Vec<PathBuf>> {
    let mut retained: HashSet<_> = series
        .iter()
        .flat_map(|series| {
            series
                .instances
                .iter()
                .map(|instance| instance.file_path.as_path())
        })
        .collect();
    let photo_proc = study_dir.join("photo_proc.txt");
    if series
        .iter()
        .any(|series| series.series_uid == "morita_default_series")
    {
        retained.insert(&photo_proc);
    }
    let mut sources = Vec::new();
    for path in uploaded_paths {
        if retained.contains(path.as_path()) {
            sources.push(path);
        } else {
            fs::remove_file(path)?;
        }
    }
    Ok(sources)
}

/// RAII guard that removes partial study files and rolls back reserved storage
/// quota if upload fails or the client disconnects mid-request.
struct UploadCleanupGuard {
    study_dir: PathBuf,
    pool: PgPool,
    user_id: i64,
    reserved_bytes: i64,
    armed: bool,
}

impl UploadCleanupGuard {
    fn new(study_dir: PathBuf, pool: PgPool, user_id: i64) -> Self {
        Self {
            study_dir,
            pool,
            user_id,
            reserved_bytes: 0,
            armed: true,
        }
    }

    fn set_reserved_bytes(&mut self, bytes: i64) {
        self.reserved_bytes = bytes;
    }

    fn disarm(&mut self) {
        self.armed = false;
    }

    async fn rollback_now(&mut self) {
        if !self.armed {
            return;
        }
        self.armed = false;
        let _ = fs::remove_dir_all(&self.study_dir);
        if self.reserved_bytes > 0 {
            let _ = release_quota(&self.pool, self.user_id, self.reserved_bytes).await;
            self.reserved_bytes = 0;
        }
    }
}

impl Drop for UploadCleanupGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let _ = fs::remove_dir_all(&self.study_dir);
        if self.reserved_bytes > 0 {
            let pool = self.pool.clone();
            let user_id = self.user_id;
            let bytes = self.reserved_bytes;
            if let Ok(handle) = tokio::runtime::Handle::try_current() {
                handle.spawn(async move {
                    let _ = release_quota(&pool, user_id, bytes).await;
                });
            }
        }
    }
}

fn sanitize_relative_filename(raw: &str, fallback_index: usize) -> PathBuf {
    let normalized = raw.replace('\\', "/");
    let mut clean = PathBuf::new();
    for segment in normalized.split('/') {
        let trimmed = segment.trim();
        if trimmed.is_empty()
            || trimmed == "."
            || trimmed == ".."
            || trimmed.eq_ignore_ascii_case(VOLUME_CACHE_DIR_NAME)
        {
            continue;
        }
        let safe_seg: String = trimmed
            .chars()
            .filter(|c| !c.is_control() && *c != '\0')
            .collect();
        if !safe_seg.is_empty() {
            clean.push(safe_seg);
        }
    }
    if clean.as_os_str().is_empty() {
        clean.push(format!("file_{fallback_index:04}"));
    }
    clean
}

fn parse_dicom_date(raw: Option<&str>) -> Option<NaiveDate> {
    let s = raw?.trim();
    if s.len() == 8 && s.chars().all(|c| c.is_ascii_digit()) {
        NaiveDate::parse_from_str(s, "%Y%m%d").ok()
    } else {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()
    }
}

async fn hydrate_study_responses(
    pool: &PgPool,
    rows: Vec<StudyJoinedRow>,
    viewer_user_id: i64,
    forced_scope: Option<&str>,
) -> Result<Vec<StudyResponse>, ApiError> {
    if rows.is_empty() {
        return Ok(Vec::new());
    }

    let study_ids: Vec<i64> = rows.iter().map(|r| r.id).collect();
    let series_rows = sqlx::query_as::<_, SeriesRowView>(
        r#"
        SELECT id, study_id, series_number, modality, description, body_part,
               slice_thickness, pixel_spacing, num_slices, folder_path,
               preview_image_url, created_at
        FROM imaging_series
        WHERE study_id = ANY($1)
        ORDER BY series_number ASC NULLS LAST, id ASC
        "#,
    )
    .bind(&study_ids)
    .fetch_all(pool)
    .await?;

    let editable_shares: std::collections::HashSet<i64> = sqlx::query_scalar::<_, i64>(
        "SELECT study_id FROM study_dentist_shares WHERE study_id = ANY($1)
         AND recipient_dentist_id = $2 AND source = 'direct' AND revoked_at IS NULL AND can_edit",
    )
    .bind(&study_ids)
    .bind(viewer_user_id)
    .fetch_all(pool)
    .await?
    .into_iter()
    .collect();

    let mut series_by_study: std::collections::HashMap<i64, Vec<SeriesRowView>> =
        std::collections::HashMap::new();
    for s in series_rows {
        series_by_study.entry(s.study_id).or_default().push(s);
    }

    Ok(rows
        .into_iter()
        .map(|row| {
            let scope = forced_scope.unwrap_or(if row.dentist_id == Some(viewer_user_id) {
                "owner"
            } else {
                "shared_with_me"
            });
            let patient = row.patient_id.and_then(|pid| {
                row.patient_full_name.map(|name| StudyPatientSummary {
                    id: pid,
                    full_name: name.clone(),
                    name,
                    mrn: row.patient_mrn,
                    phone_number: row.patient_phone,
                    date_of_birth: row.patient_date_of_birth,
                    gender: row.patient_gender,
                })
            });
            let owner_dentist = row.dentist_id.and_then(|did| {
                row.owner_name
                    .zip(row.owner_email)
                    .map(|(name, email)| StudyOwnerSummary {
                        id: did,
                        name,
                        email,
                    })
            });
            let series = series_by_study.remove(&row.id).unwrap_or_default();

            StudyResponse {
                id: row.id,
                patient_id: row.patient_id,
                dentist_id: row.dentist_id,
                clinic_id: row.clinic_id,
                study_date: row.study_date,
                description: row.description,
                modality: row.modality,
                folder_name: row.folder_name,
                original_name: row.original_name,
                status: row.status,
                metadata: row.metadata,
                size_in_bytes: row.size_in_bytes,
                created_at: row.created_at,
                updated_at: row.updated_at,
                patient,
                owner_dentist,
                series,
                xcore_access_scope: scope.to_string(),
                shared_with_me: scope == "shared_with_me",
                can_edit_shared_study: scope == "shared_with_me"
                    && editable_shares.contains(&row.id),
            }
        })
        .collect())
}

pub async fn upload_study(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    user.enforce_embed_write()?;
    let pool = state.require_db()?;

    let folder_name = format!("study_{}_{}", user.id, Uuid::new_v4().simple());
    let study_dir = state.config.storage_root.join(&folder_name);
    tokio::fs::create_dir_all(&study_dir)
        .await
        .map_err(|e| ApiError::internal(format!("Failed to create study directory: {e}")))?;
    let mut guard = UploadCleanupGuard::new(study_dir.clone(), pool.clone(), user.id);

    let mut original_folder_name: Option<String> = None;
    let mut explicit_patient_id: Option<i64> = None;
    let mut auto_link_patient = false;
    let mut file_count: usize = 0;
    let mut ignored_junk_count: usize = 0;
    let mut ignored_non_clinical_count: usize = 0;
    let mut uploaded_paths: Vec<PathBuf> = Vec::new();

    let stream_result: Result<(), ApiError> = async {
        while let Some(mut field) = multipart.next_field().await.map_err(|e| {
            ApiError::bad_request("invalid_multipart", format!("Multipart error: {e}"))
        })? {
            let field_name = field.name().unwrap_or_default().to_string();
            match field_name.as_str() {
                "originalFolderName" | "original_folder_name" => {
                    let val = field
                        .text()
                        .await
                        .map_err(|e| ApiError::bad_request("invalid_field", e.to_string()))?;
                    let trimmed = val.trim();
                    if !trimmed.is_empty() {
                        original_folder_name = Some(trimmed.to_string());
                    }
                }
                "patientId" | "patient_id" => {
                    let val = field
                        .text()
                        .await
                        .map_err(|e| ApiError::bad_request("invalid_field", e.to_string()))?;
                    let trimmed = val.trim();
                    if !trimmed.is_empty() {
                        let parsed = trimmed.parse::<i64>().map_err(|_| {
                            ApiError::bad_request("invalid_patient_id", "Invalid patientId")
                        })?;
                        explicit_patient_id = Some(parsed);
                    }
                }
                "autoLinkPatient" | "auto_link_patient" => {
                    let val = field.text().await.unwrap_or_default();
                    auto_link_patient = matches!(val.trim().to_lowercase().as_str(), "true" | "1");
                }
                _ => {
                    if let Some(raw_filename) = field.file_name().map(ToString::to_string) {
                        let is_junk = is_os_junk_relative_path(&raw_filename);
                        if is_junk || is_non_clinical_export_path(&raw_filename) {
                            while field
                                .chunk()
                                .await
                                .map_err(|e| {
                                    ApiError::bad_request("upload_stream_error", e.to_string())
                                })?
                                .is_some()
                            {}
                            if is_junk {
                                ignored_junk_count += 1;
                            } else {
                                ignored_non_clinical_count += 1;
                            }
                            continue;
                        }

                        let rel = sanitize_relative_filename(&raw_filename, file_count);
                        let target_path = study_dir.join(&rel);
                        if let Some(parent) = target_path.parent() {
                            tokio::fs::create_dir_all(parent).await.map_err(|e| {
                                ApiError::internal(format!("Failed to create subdir: {e}"))
                            })?;
                        }
                        let mut out =
                            tokio::fs::File::create_new(&target_path)
                                .await
                                .map_err(|e| {
                                    ApiError::internal(format!(
                                        "Failed to create uploaded file: {e}"
                                    ))
                                })?;

                        while let Some(chunk) = field.chunk().await.map_err(|e| {
                            ApiError::bad_request("upload_stream_error", e.to_string())
                        })? {
                            out.write_all(&chunk).await.map_err(|e| {
                                ApiError::internal(format!("Failed to write chunk: {e}"))
                            })?;
                        }
                        out.flush().await.map_err(|e| {
                            ApiError::internal(format!("Failed to flush uploaded file: {e}"))
                        })?;
                        uploaded_paths.push(target_path);
                        file_count += 1;
                    }
                }
            }
        }
        Ok(())
    }
    .await;

    if let Err(err) = stream_result {
        guard.rollback_now().await;
        return Err(err);
    }

    if file_count == 0 {
        guard.rollback_now().await;
        return Err(ApiError::bad_request(
            "no_files",
            "No valid study files uploaded",
        ));
    }

    if let Some(pid) = explicit_patient_id {
        if let Err(err) = require_patient_access(pool, &user, pid, true).await {
            guard.rollback_now().await;
            return Err(err);
        }
    }

    let scan_dir = study_dir.clone();
    // The scanner indexes static files by suffix. Never report a multi-page
    // or unreadable TIFF as a ready single-frame study.
    let tiffs: Vec<_> = uploaded_paths
        .iter()
        .filter(|p| {
            p.extension().and_then(|v| v.to_str()).is_some_and(|ext| {
                ext.eq_ignore_ascii_case("tif") || ext.eq_ignore_ascii_case("tiff")
            })
        })
        .cloned()
        .collect();
    let scanned = match tokio::task::spawn_blocking(move || {
        for path in tiffs {
            xcore_imaging::radiograph::decode_tiff(std::fs::read(path)?)?;
        }
        scan_study_directory(&scan_dir)
    })
    .await
    {
        Ok(Ok(scanned)) => scanned,
        Ok(Err(e)) => {
            guard.rollback_now().await;
            return Err(ApiError::bad_request("scan_failed", e.to_string()));
        }
        Err(e) => {
            guard.rollback_now().await;
            return Err(ApiError::internal(format!("Scanner task failed: {e}")));
        }
    };

    if scanned.series.is_empty() {
        guard.rollback_now().await;
        return Err(ApiError::bad_request(
            "no_valid_series",
            "No valid DICOM or radiograph series found in uploaded files",
        ));
    }

    // Remove sources the scanner did not index, then compress and bill the retained files.
    let uploaded_count = uploaded_paths.len();
    let scan_series = scanned.series.clone();
    let upload_dir = study_dir.clone();
    let (retained_count, compressed_file_count, raw_total_bytes, total_bytes) =
        match tokio::task::spawn_blocking(move || {
            let uploaded_paths =
                retain_indexed_upload_files(&upload_dir, &scan_series, uploaded_paths)
                    .map_err(|err| err.to_string())?;
            let outcomes: Result<Vec<_>, _> = uploaded_paths
                .par_iter()
                .map(|p| compress_file_in_place_lossless(p))
                .collect();
            outcomes.map_err(|err| err.to_string()).map(|list| {
                let raw_bytes: i64 = list.iter().map(|o| o.raw_bytes as i64).sum();
                let compressed_cnt = list.iter().filter(|o| o.compressed).count();
                let stored: i64 = list.iter().map(|o| o.stored_bytes as i64).sum();
                (list.len(), compressed_cnt, raw_bytes, stored)
            })
        })
        .await
        {
            Ok(Ok(res)) => res,
            Ok(Err(e)) => {
                guard.rollback_now().await;
                return Err(ApiError::internal(format!(
                    "Lossless compression failed: {e}"
                )));
            }
            Err(e) => {
                guard.rollback_now().await;
                return Err(ApiError::internal(format!("Compression task failed: {e}")));
            }
        };

    // Reserve quota atomically based on actual stored bytes on disk; guard removes files if rejected
    if let Err(err) = check_and_reserve_quota(pool, user.id, total_bytes).await {
        guard.rollback_now().await;
        return Err(err);
    }
    guard.set_reserved_bytes(total_bytes);

    let clinic_id = user.active_clinic_id();

    let resolved_patient_id = if let Some(pid) = explicit_patient_id {
        Some(pid)
    } else if auto_link_patient
        && (scanned.metadata.patient.name.is_some()
            || scanned.metadata.patient.patient_id.is_some())
    {
        let dob = parse_dicom_date(scanned.metadata.patient.birth_date.as_deref());
        match find_or_create_patient_from_dicom_metadata(
            pool,
            user.id,
            clinic_id,
            scanned.metadata.patient.name.as_deref(),
            scanned.metadata.patient.patient_id.as_deref(),
            dob,
            scanned.metadata.patient.sex.as_deref(),
        )
        .await
        {
            Ok(p) => Some(p.id),
            Err(err) => {
                guard.rollback_now().await;
                return Err(err);
            }
        }
    } else {
        None
    };

    let has_3d = scanned
        .series
        .iter()
        .any(|s| s.classification == SeriesClassification::ThreeD);
    let primary_modality = scanned
        .series
        .first()
        .map(|s| s.dental_modality.clone())
        .unwrap_or_else(|| "DICOM".to_string());
    let study_date = parse_dicom_date(scanned.metadata.study_date.as_deref())
        .unwrap_or_else(|| Utc::now().date_naive());
    let initial_status = if has_3d { "processing" } else { "ready" };
    let mut devices = scanned
        .series
        .iter()
        .flat_map(|series| &series.instances)
        .filter_map(|instance| instance.device.as_ref());
    let model_name = devices.next().and_then(|first| {
        devices
            .all(|device| device.manufacturer == first.manufacturer && device.model == first.model)
            .then_some(first.model.as_str())
    });
    let study_meta = json!({
        "studyInstanceUid": scanned.metadata.study_instance_uid,
        "institutionName": scanned.metadata.institution_name,
        "manufacturer": scanned.metadata.manufacturer,
        "manufacturerModelName": model_name,
        "fileCount": retained_count,
        "ignoredNonClinicalCount": ignored_non_clinical_count + uploaded_count - retained_count,
        "ignoredJunkCount": ignored_junk_count,
        "compressedFileCount": compressed_file_count,
        "rawSizeInBytes": raw_total_bytes,
        "seriesCount": scanned.series.len(),
    });

    let tx_result: Result<i64, ApiError> = async {
        let mut tx = pool.begin().await?;
        let study_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO imaging_studies (
                patient_id, dentist_id, clinic_id, study_date, description,
                modality, folder_name, original_name, status, metadata, size_in_bytes
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            RETURNING id
            "#,
        )
        .bind(resolved_patient_id)
        .bind(user.id)
        .bind(clinic_id)
        .bind(study_date)
        .bind(scanned.metadata.study_description.as_deref())
        .bind(&primary_modality)
        .bind(&folder_name)
        .bind(original_folder_name.as_deref().unwrap_or("Upload"))
        .bind(initial_status)
        .bind(&study_meta)
        .bind(total_bytes)
        .fetch_one(&mut *tx)
        .await?;

        for series in &scanned.series {
            sqlx::query(
                r#"
                INSERT INTO imaging_series (
                    study_id, series_number, modality, description,
                    slice_thickness, pixel_spacing, num_slices, folder_path
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                "#,
            )
            .bind(study_id)
            .bind(series.series_number)
            .bind(&series.modality)
            .bind(&series.series_description)
            .bind(series.spacing[2])
            .bind(json!([series.spacing[0], series.spacing[1]]))
            .bind(series.num_slices as i32)
            .bind(&series.series_uid)
            .execute(&mut *tx)
            .await?;
        }

        if let Some(pid) = resolved_patient_id {
            sqlx::query(
                r#"
                INSERT INTO imaging_study_patient_assignments (
                    study_id, previous_patient_id, patient_id, assigned_by_dentist_id, source
                )
                VALUES ($1, NULL, $2, $3, 'upload')
                "#,
            )
            .bind(study_id)
            .bind(pid)
            .bind(user.id)
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;
        Ok(study_id)
    }
    .await;

    let study_id = match tx_result {
        Ok(id) => {
            guard.disarm();
            id
        }
        Err(err) => {
            guard.rollback_now().await;
            return Err(err);
        }
    };

    // Trigger background VTI conversion for 3D series (progress streams over /ws/conversion-status)
    let three_d_series: Vec<_> = scanned
        .series
        .into_iter()
        .filter(|s| s.classification == SeriesClassification::ThreeD)
        .collect();
    let has_three_d = !three_d_series.is_empty();

    for series in three_d_series {
        let conversions = state.conversions.clone();
        let bg_dir = study_dir.clone();
        let bg_pool = pool.clone();
        let folder_key = folder_name.clone();
        let owner_id = user.id;
        let bg_clinic_id = clinic_id;
        let bg_patient_id = resolved_patient_id;
        let bg_modality = primary_modality.clone();
        tokio::spawn(async move {
            let outcome = conversions
                .convert_study_series(folder_key.clone(), bg_dir, series, QualityPreset::Standard)
                .await;
            let next_status = if outcome.is_ok() { "ready" } else { "error" };
            let _ = sqlx::query("UPDATE imaging_studies SET status = $2 WHERE id = $1")
                .bind(study_id)
                .bind(next_status)
                .execute(&bg_pool)
                .await;
            if outcome.is_ok() {
                crate::webhooks::enqueue_webhook_event(
                    &bg_pool,
                    owner_id,
                    bg_clinic_id,
                    "study.ready",
                    json!({
                        "event": "study.ready",
                        "study_id": study_id,
                        "patient_id": bg_patient_id,
                        "modality": bg_modality,
                        "status": "ready",
                    }),
                )
                .await;
            }
        });
    }

    if !has_three_d {
        crate::webhooks::enqueue_webhook_event(
            pool,
            user.id,
            clinic_id,
            "study.ready",
            json!({
                "event": "study.ready",
                "study_id": study_id,
                "patient_id": resolved_patient_id,
                "modality": primary_modality,
                "status": initial_status,
            }),
        )
        .await;
    }

    let study = fetch_single_study(pool, study_id, user.id, Some("owner")).await?;
    Ok((
        StatusCode::OK,
        Json(json!({
            "study": study,
            "id": study_id,
            "folderName": folder_name,
            "status": initial_status,
        })),
    ))
}

async fn fetch_single_study(
    pool: &PgPool,
    study_id: i64,
    viewer_user_id: i64,
    forced_scope: Option<&str>,
) -> Result<StudyResponse, ApiError> {
    let row = sqlx::query_as::<_, StudyJoinedRow>(
        r#"
        SELECT s.id, s.patient_id, s.dentist_id, s.clinic_id, s.study_date,
               s.description, s.modality, s.folder_name, s.original_name, s.status,
               COALESCE(s.metadata, '{}'::jsonb) AS metadata, s.size_in_bytes,
               s.created_at, s.updated_at,
               p.full_name AS patient_full_name,
               p.mrn AS patient_mrn,
               p.phone AS patient_phone,
               p.date_of_birth AS patient_date_of_birth,
               p.gender AS patient_gender,
               u.full_name AS owner_name,
               u.email AS owner_email
        FROM imaging_studies s
        LEFT JOIN xcore_patients p ON p.id = s.patient_id
        LEFT JOIN xcore_users u ON u.id = s.dentist_id
        WHERE s.id = $1
        "#,
    )
    .bind(study_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("study_not_found", "Study not found"))?;

    let mut list = hydrate_study_responses(pool, vec![row], viewer_user_id, forced_scope).await?;
    list.pop()
        .ok_or_else(|| ApiError::not_found("study_not_found", "Study not found"))
}

pub async fn list_studies(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Query(query): Query<ListStudiesQuery>,
) -> Result<Json<Vec<StudyResponse>>, ApiError> {
    let pool = state.require_db()?;
    user.forbid_embed()?;
    let q_pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));
    let scope_filter = query
        .scope
        .as_deref()
        .map(str::trim)
        .unwrap_or("all")
        .to_lowercase();

    let rows = sqlx::query_as::<_, StudyJoinedRow>(
        r#"
        SELECT s.id, s.patient_id, s.dentist_id, s.clinic_id, s.study_date,
               s.description, s.modality, s.folder_name, s.original_name, s.status,
               COALESCE(s.metadata, '{}'::jsonb) AS metadata, s.size_in_bytes,
               s.created_at, s.updated_at,
               p.full_name AS patient_full_name,
               p.mrn AS patient_mrn,
               p.phone AS patient_phone,
               p.date_of_birth AS patient_date_of_birth,
               p.gender AS patient_gender,
               u.full_name AS owner_name,
               u.email AS owner_email
        FROM imaging_studies s
        LEFT JOIN xcore_patients p ON p.id = s.patient_id
        LEFT JOIN xcore_users u ON u.id = s.dentist_id
        WHERE (
            ($2 <> 'shared' AND s.dentist_id = $1)
            OR ($2 <> 'mine' AND s.dentist_id IS DISTINCT FROM $1 AND (
                EXISTS (
                    SELECT 1 FROM study_dentist_shares ds
                    WHERE ds.study_id = s.id
                      AND ds.recipient_dentist_id = $1
                      AND ds.revoked_at IS NULL
                      AND ds.source IN ('direct', 'case_bundle')
                )
                OR EXISTS (
                    SELECT 1 FROM analysis_case_shares acs
                    JOIN xcore_analysis_case_items ci ON ci.case_id = acs.case_id
                    WHERE ci.study_id = s.id
                      AND acs.owner_dentist_id = s.dentist_id
                      AND acs.recipient_dentist_id = $1
                      AND acs.revoked_at IS NULL
                )
            ))
        )
        AND (
            $3::TEXT IS NULL
            OR COALESCE(s.original_name, '') ILIKE $3
            OR COALESCE(s.description, '') ILIKE $3
            OR s.modality ILIKE $3
            OR COALESCE(p.full_name, '') ILIKE $3
            OR COALESCE(p.mrn, '') ILIKE $3
        )
        ORDER BY s.created_at DESC, s.id DESC
        "#,
    )
    .bind(user.id)
    .bind(&scope_filter)
    .bind(&q_pattern)
    .fetch_all(pool)
    .await?;

    let hydrated = hydrate_study_responses(pool, rows, user.id, None).await?;
    Ok(Json(hydrated))
}

pub async fn get_study_detail(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
) -> Result<Json<StudyDetailResponse>, ApiError> {
    let pool = state.require_db()?;
    let access = require_study_access(pool, &user, study_id, StudyAction::Read).await?;
    let scope_label = match access.scope {
        AccessScope::Owner => "owner",
        AccessScope::SharedWithMe => "shared_with_me",
        AccessScope::ClinicReadOnly => "clinic",
        AccessScope::DpjpReadOnly => "dpjp_read_only",
        AccessScope::PublicToken => "public",
    };

    let study = fetch_single_study(pool, study_id, user.id, Some(scope_label)).await?;
    let study_dir = state.config.storage_root.join(&study.folder_name);

    let series_cards = if study_dir.exists() {
        let dir_clone = study_dir.clone();
        let scanned = tokio::task::spawn_blocking(move || scan_study_directory(&dir_clone))
            .await
            .map_err(|e| ApiError::internal(format!("Scan failed: {e}")))?
            .map_err(|e| ApiError::internal(e.to_string()))?;

        scanned
            .series
            .into_iter()
            .map(|s| {
                let has_vti = has_volume_cache(&study_dir, &s.series_uid);
                let status = if s.classification == SeriesClassification::ThreeD {
                    if has_vti {
                        "ready"
                    } else {
                        "pending"
                    }
                } else {
                    "ready"
                };
                GallerySeriesCard {
                    series_uid: s.series_uid,
                    series_number: s.series_number,
                    series_description: s.series_description,
                    modality: s.modality,
                    dental_modality: s.dental_modality,
                    classification: s.classification.as_str().to_string(),
                    series_type: s.classification.series_type_label().to_string(),
                    source_kind: serde_json::to_value(s.source_kind)
                        .ok()
                        .and_then(|v| v.as_str().map(ToString::to_string))
                        .unwrap_or_else(|| "DICOM".to_string()),
                    num_slices: s.num_slices,
                    has_vti,
                    status: status.to_string(),
                    spacing: s.spacing,
                }
            })
            .collect()
    } else {
        Vec::new()
    };

    let total_series = series_cards.len();
    Ok(Json(StudyDetailResponse {
        study,
        total_series,
        series_cards,
    }))
}

pub async fn assign_study_patient(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Json(payload): Json<AssignPatientRequest>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::Write).await?;

    let current_patient_id: Option<i64> =
        sqlx::query_scalar("SELECT patient_id FROM imaging_studies WHERE id = $1")
            .bind(study_id)
            .fetch_one(pool)
            .await?;

    if let Some(pid) = payload.patient_id {
        require_patient_access(pool, &user, pid, true).await?;
    }

    if current_patient_id == payload.patient_id {
        let study = fetch_single_study(pool, study_id, user.id, Some("owner")).await?;
        return Ok(Json(json!({ "study": study, "changed": false })));
    }

    let mut tx = pool.begin().await?;
    sqlx::query("UPDATE imaging_studies SET patient_id = $2 WHERE id = $1")
        .bind(study_id)
        .bind(payload.patient_id)
        .execute(&mut *tx)
        .await?;

    if let Some(pid) = payload.patient_id {
        sqlx::query(
            r#"
            INSERT INTO imaging_study_patient_assignments (
                study_id, previous_patient_id, patient_id, assigned_by_dentist_id, source
            )
            VALUES ($1, $2, $3, $4, 'manual')
            "#,
        )
        .bind(study_id)
        .bind(current_patient_id)
        .bind(pid)
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    let study = fetch_single_study(pool, study_id, user.id, Some("owner")).await?;
    Ok(Json(json!({ "study": study, "changed": true })))
}

pub async fn delete_study(
    state: State<AppState>,
    user: AuthenticatedUser,
    path: AxumPath<i64>,
    query: Query<crate::deletion::DeleteStudyQuery>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    crate::deletion::delete_study_safely(state, user, path, query).await
}

pub async fn list_clinic_studies_rows(
    pool: &PgPool,
    clinic_id: i64,
    viewer_user_id: i64,
    q: Option<&str>,
) -> Result<Vec<StudyResponse>, ApiError> {
    let q_pattern = q
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));

    let rows = sqlx::query_as::<_, StudyJoinedRow>(
        r#"
        SELECT s.id, s.patient_id, s.dentist_id, s.clinic_id, s.study_date,
               s.description, s.modality, s.folder_name, s.original_name, s.status,
               COALESCE(s.metadata, '{}'::jsonb) AS metadata, s.size_in_bytes,
               s.created_at, s.updated_at,
               p.full_name AS patient_full_name,
               p.mrn AS patient_mrn,
               p.phone AS patient_phone,
               p.date_of_birth AS patient_date_of_birth,
               p.gender AS patient_gender,
               u.full_name AS owner_name,
               u.email AS owner_email
        FROM imaging_studies s
        LEFT JOIN xcore_patients p ON p.id = s.patient_id
        LEFT JOIN xcore_users u ON u.id = s.dentist_id
        WHERE (
            s.clinic_id = $1
            OR EXISTS (
                SELECT 1 FROM xcore_clinic_members m
                WHERE m.user_id = s.dentist_id AND m.clinic_id = $1 AND m.is_active = TRUE
            )
        )
        AND (
            $2::TEXT IS NULL
            OR COALESCE(s.original_name, '') ILIKE $2
            OR COALESCE(s.description, '') ILIKE $2
            OR s.modality ILIKE $2
            OR COALESCE(p.full_name, '') ILIKE $2
        )
        ORDER BY s.created_at DESC, s.id DESC
        "#,
    )
    .bind(clinic_id)
    .bind(&q_pattern)
    .fetch_all(pool)
    .await?;

    hydrate_study_responses(pool, rows, viewer_user_id, Some("clinic")).await
}

const CALIBRATION_MIN_MM_PER_PX: f64 = 0.005;
const CALIBRATION_MAX_MM_PER_PX: f64 = 5.0;

#[derive(Debug, Deserialize)]
pub struct UpdateCalibrationRequest {
    #[serde(alias = "seriesUid")]
    pub series_uid: String,
    #[serde(default, alias = "mmPerPixel")]
    pub mm_per_pixel: Option<f64>,
    #[serde(default, alias = "referenceLabel")]
    pub reference_label: Option<String>,
    #[serde(default, alias = "referenceLengthMm")]
    pub reference_length_mm: Option<f64>,
    /// Taken over from another picture of the same size, not measured on this one.
    #[serde(default, alias = "sameSize")]
    pub same_size: bool,
}

/// Sizes no dental picture can have are a mistake, wherever they are entered.
pub(crate) fn require_sensible_scale(mm_per_px: f64) -> Result<(), ApiError> {
    if (CALIBRATION_MIN_MM_PER_PX..=CALIBRATION_MAX_MM_PER_PX).contains(&mm_per_px) {
        return Ok(());
    }
    Err(ApiError::bad_request(
        "invalid_calibration",
        format!(
            "mm_per_pixel must be between {CALIBRATION_MIN_MM_PER_PX} and {CALIBRATION_MAX_MM_PER_PX}"
        ),
    ))
}

/// Persists or clears a manual 2D series calibration (`mm_per_pixel`) in
/// `imaging_studies.metadata -> manual_calibrations -> <series_uid>`.
/// Enforces `StudyAction::Write` (blocks `embed_readonly` and read-only shares with 403).
pub async fn update_series_calibration(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Json(payload): Json<UpdateCalibrationRequest>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::Write).await?;

    let series_uid = payload.series_uid.trim().to_string();
    if series_uid.is_empty() {
        return Err(ApiError::bad_request(
            "invalid_series_uid",
            "series_uid is required",
        ));
    }

    if let Some(mm_per_px) = payload.mm_per_pixel {
        require_sensible_scale(mm_per_px)?;
    }

    let existing_meta: Value = sqlx::query_scalar(
        "SELECT COALESCE(metadata, '{}'::jsonb) FROM imaging_studies WHERE id = $1",
    )
    .bind(study_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("study_not_found", "Study not found"))?;

    let mut meta_obj = match existing_meta {
        Value::Object(map) => map,
        _ => serde_json::Map::new(),
    };

    let mut take = |name: &str| match meta_obj.remove(name) {
        Some(Value::Object(map)) => map,
        _ => serde_json::Map::new(),
    };
    let mut calibrations = take("manual_calibrations");
    // Kept apart: whoever reads `manual_calibrations` writes plain millimetres.
    let mut borrowed = take("borrowed_scales");
    calibrations.remove(&series_uid);
    borrowed.remove(&series_uid);

    let saved_entry = if let Some(mm_per_px) = payload.mm_per_pixel {
        let entry = json!({
            "mm_per_pixel": mm_per_px,
            "reference_label": payload.reference_label.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            "reference_length_mm": payload.reference_length_mm.filter(|v| v.is_finite() && *v > 0.0),
            "calibrated_by": user.id,
            "calibrated_at": Utc::now().to_rfc3339(),
        });
        let target = if payload.same_size {
            &mut borrowed
        } else {
            &mut calibrations
        };
        target.insert(series_uid.clone(), entry.clone());
        Some(entry)
    } else {
        None
    };

    let calibrations_value = Value::Object(calibrations);
    meta_obj.insert(
        "manual_calibrations".to_string(),
        calibrations_value.clone(),
    );
    if !borrowed.is_empty() {
        meta_obj.insert("borrowed_scales".to_string(), Value::Object(borrowed));
    }
    let updated_meta = Value::Object(meta_obj);

    sqlx::query("UPDATE imaging_studies SET metadata = $1, updated_at = NOW() WHERE id = $2")
        .bind(&updated_meta)
        .bind(study_id)
        .execute(pool)
        .await?;

    Ok(Json(json!({
        "study_id": study_id,
        "series_uid": series_uid,
        "calibration": saved_entry,
        "manual_calibrations": calibrations_value,
    })))
}

#[cfg(test)]
mod upload_selection_tests {
    use super::*;

    #[test]
    fn rejects_vendor_files_and_preserves_supported_candidates() {
        for path in [
            "Patient/Viewer/Setup.EXE",
            "Patient\\bin\\images\\background.jpg",
            "Patient/System/icons/toolbar.png",
            "Patient/Images/icon_001.png",
            "Patient/autorun.inf",
            "Patient/scout.tif",
            "Patient/PixelGain01.TIFF",
            "Patient/Viewer/logo.tif",
        ] {
            assert!(is_non_clinical_export_path(path), "{path}");
        }
        for path in [
            "Patient/DCM/001.DCM",
            "Patient/DCM/001.002",
            "Patient/DCM/I0001",
            "Patient/DCM/unusual.dat",
            "Patient/CT/scan.vol",
            "Patient/Images/Panoramic.JPG",
            "Patient/Images/Panoramic.TIF",
            "Patient/Ceph.tiff",
            "photo_proc.txt",
        ] {
            assert!(!is_non_clinical_export_path(path), "{path}");
        }
    }

    #[test]
    fn removes_staged_files_the_imaging_scanner_did_not_index() {
        let directory = std::env::temp_dir().join(format!("xcore-upload-{}", Uuid::new_v4()));
        fs::create_dir(&directory).unwrap();
        let raster = directory.join("radiograph.bmp");
        let unrelated = directory.join("viewer.pak");
        // Minimal BMP header and one padded 24-bit pixel.
        let mut bmp = vec![0; 58];
        bmp[..2].copy_from_slice(b"BM");
        bmp[2] = 58;
        bmp[10] = 54;
        bmp[14] = 40;
        bmp[18] = 1;
        bmp[22] = 1;
        bmp[26] = 1;
        bmp[28] = 24;
        fs::write(&raster, bmp).unwrap();
        fs::write(&unrelated, b"export package").unwrap();

        let scanned = scan_study_directory(&directory).unwrap();
        let kept = retain_indexed_upload_files(
            &directory,
            &scanned.series,
            vec![raster.clone(), unrelated.clone()],
        )
        .unwrap();
        let raster_exists = raster.exists();
        let unrelated_exists = unrelated.exists();
        fs::remove_dir_all(directory).unwrap();

        assert_eq!(kept, vec![raster]);
        assert!(raster_exists);
        assert!(!unrelated_exists);
    }
}
