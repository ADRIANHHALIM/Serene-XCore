use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};

use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;
use xcore_domain::access_policy::StudyAction;

use crate::access_policy::require_study_access;
use crate::admin_registrations::require_platform_admin;
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::storage_quota::release_quota_on;
use crate::AppState;

pub const BACKUP_RETENTION_NOTICE: &str = "Penghapusan berlaku pada penyimpanan aktif server. Salinan pada cadangan (backup) tidak dihapus secara instan dan mengikuti siklus kedaluwarsa cadangan operator.";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum StorageTarget {
    StudyDirectory { relative_path: String },
    CaptureBlob { storage_key: String },
    ReportCaseDirectory { relative_path: String },
}

impl StorageTarget {
    pub fn relative_path(&self) -> &str {
        match self {
            StorageTarget::StudyDirectory { relative_path } => relative_path,
            StorageTarget::CaptureBlob { storage_key } => storage_key,
            StorageTarget::ReportCaseDirectory { relative_path } => relative_path,
        }
    }

    pub fn is_directory(&self) -> bool {
        matches!(
            self,
            StorageTarget::StudyDirectory { .. } | StorageTarget::ReportCaseDirectory { .. }
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuotaReleaseEntry {
    pub user_id: i64,
    pub bytes: i64,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct DeletionJobRow {
    pub id: Uuid,
    pub resource_type: String,
    pub resource_id: String,
    pub requested_by: Option<i64>,
    pub status: String,
    pub storage_targets: Value,
    pub remaining_targets: Value,
    pub quota_releases: Value,
    pub quota_released: bool,
    pub attempts: i32,
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize, Default)]
pub struct DeleteStudyQuery {
    #[serde(default)]
    pub force_revoke_shares: bool,
}

#[derive(Debug, Deserialize, Default)]
pub struct ListDeletionJobsQuery {
    #[serde(default)]
    pub status: Option<String>,
}

#[derive(Debug, Clone)]
pub struct CleanupOutcome {
    pub removed_count: usize,
    pub remaining: Vec<StorageTarget>,
    pub error_summary: Option<String>,
}

pub fn resolve_relative_under_root(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let trimmed = rel.trim();
    if trimmed.is_empty() {
        return Err("empty_storage_target".to_string());
    }
    let path = Path::new(trimmed);
    if path.is_absolute() {
        return Err("absolute_storage_target_rejected".to_string());
    }
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => normalized.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("path_traversal_rejected".to_string());
            }
        }
    }
    if normalized.as_os_str().is_empty() {
        return Err("empty_storage_target".to_string());
    }
    Ok(root.join(normalized))
}

fn sanitize_io_error(err: &std::io::Error) -> String {
    format!("io_{:?}", err.kind()).to_lowercase()
}

pub fn remove_target_from_fs(root: &Path, target: &StorageTarget) -> Result<bool, String> {
    let full_path = resolve_relative_under_root(root, target.relative_path())?;
    let meta = match fs::symlink_metadata(&full_path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(sanitize_io_error(&e)),
    };

    if target.is_directory() && meta.is_dir() {
        fs::remove_dir_all(&full_path).map_err(|e| sanitize_io_error(&e))?;
        Ok(true)
    } else {
        fs::remove_file(&full_path).map_err(|e| sanitize_io_error(&e))?;
        Ok(true)
    }
}

pub fn execute_cleanup_targets_with<F>(
    root: &Path,
    targets: &[StorageTarget],
    mut remove_fn: F,
) -> CleanupOutcome
where
    F: FnMut(&Path, &StorageTarget) -> Result<bool, String>,
{
    let mut removed_count = 0usize;
    let mut remaining = Vec::new();
    let mut errors = Vec::new();

    for target in targets {
        match remove_fn(root, target) {
            Ok(removed) => {
                if removed {
                    removed_count += 1;
                }
            }
            Err(code) => {
                remaining.push(target.clone());
                errors.push(code);
            }
        }
    }

    let error_summary = if errors.is_empty() {
        None
    } else {
        errors.sort();
        errors.dedup();
        Some(errors.join(", "))
    };

    CleanupOutcome {
        removed_count,
        remaining,
        error_summary,
    }
}

pub async fn run_deletion_job(
    pool: &PgPool,
    storage_root: &Path,
    job_id: Uuid,
) -> Result<(DeletionJobRow, usize, i64), ApiError> {
    // Serialize retries and commit quota changes with the job marker.
    let mut tx = pool.begin().await?;
    let job = sqlx::query_as::<_, DeletionJobRow>(
        r#"
        SELECT id, resource_type, resource_id, requested_by, status,
               storage_targets, remaining_targets, quota_releases, quota_released,
               attempts, last_error, created_at, updated_at, completed_at
        FROM xcore_deletion_jobs
        WHERE id = $1 FOR UPDATE
        "#,
    )
    .bind(job_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| ApiError::not_found("deletion_job_not_found", "Deletion job not found"))?;

    if job.status == "completed" {
        return Ok((job, 0, 0));
    }

    let remaining_targets: Vec<StorageTarget> =
        serde_json::from_value(job.remaining_targets.clone())
            .map_err(|_| ApiError::internal("Invalid deletion targets"))?;
    let quota_entries: Vec<QuotaReleaseEntry> = serde_json::from_value(job.quota_releases.clone())
        .map_err(|_| ApiError::internal("Invalid deletion quota entries"))?;

    let root_owned = storage_root.to_path_buf();
    let targets_clone = remaining_targets.clone();
    let cleanup = tokio::task::spawn_blocking(move || {
        execute_cleanup_targets_with(&root_owned, &targets_clone, remove_target_from_fs)
    })
    .await
    .map_err(|_| ApiError::internal("Deletion cleanup worker panicked"))?;

    let mut quota_released = job.quota_released;
    let mut quota_error: Option<String> = None;
    let mut released_total = 0i64;

    if !quota_released && cleanup.remaining.is_empty() {
        // Keep the retry record even when one account update fails.
        let mut batch = sqlx::Acquire::begin(&mut tx).await?;
        let mut all_ok = true;
        for entry in &quota_entries {
            if entry.bytes <= 0 {
                continue;
            }
            match release_quota_on(&mut batch, entry.user_id, entry.bytes).await {
                Ok(_) => {
                    released_total = released_total.saturating_add(entry.bytes);
                }
                Err(_) => {
                    all_ok = false;
                    quota_error = Some("quota_release_failed".to_string());
                    break;
                }
            }
        }
        if all_ok {
            batch.commit().await?;
            quota_released = true;
        } else {
            batch.rollback().await?;
            released_total = 0;
        }
    }

    let combined_error = match (cleanup.error_summary, quota_error) {
        (Some(a), Some(b)) => Some(format!("{a}; {b}")),
        (Some(a), None) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    };

    let next_status = if cleanup.remaining.is_empty() && quota_released {
        "completed"
    } else {
        "partial_cleanup_failed"
    };

    let remaining_json = serde_json::to_value(&cleanup.remaining)
        .map_err(|_| ApiError::internal("Cannot encode remaining deletion targets"))?;
    let updated = sqlx::query_as::<_, DeletionJobRow>(
        r#"
        UPDATE xcore_deletion_jobs
        SET status = $2,
            remaining_targets = $3,
            quota_released = $4,
            attempts = attempts + 1,
            last_error = $5,
            completed_at = CASE WHEN $2 = 'completed' THEN NOW() ELSE completed_at END
        WHERE id = $1
        RETURNING id, resource_type, resource_id, requested_by, status,
                  storage_targets, remaining_targets, quota_releases, quota_released,
                  attempts, last_error, created_at, updated_at, completed_at
        "#,
    )
    .bind(job_id)
    .bind(next_status)
    .bind(remaining_json)
    .bind(quota_released)
    .bind(&combined_error)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;

    if updated.status == "completed" {
        tracing::info!(
            job_id = %updated.id,
            resource_type = %updated.resource_type,
            resource_id = %updated.resource_id,
            removed_artifacts = cleanup.removed_count,
            "active storage deletion completed"
        );
    } else {
        tracing::warn!(
            job_id = %updated.id,
            resource_type = %updated.resource_type,
            resource_id = %updated.resource_id,
            remaining_targets = cleanup.remaining.len(),
            attempts = updated.attempts,
            error_code = updated.last_error.as_deref().unwrap_or("unknown"),
            "active storage deletion incomplete; retry required"
        );
    }

    Ok((updated, cleanup.removed_count, released_total))
}

fn format_study_deletion_response(
    study_id: i64,
    job: &DeletionJobRow,
    removed_count: usize,
    released_bytes: i64,
    already_completed: bool,
) -> (StatusCode, Json<Value>) {
    let remaining_count = job.remaining_targets.as_array().map(Vec::len).unwrap_or(0);

    if job.status == "completed" {
        (
            StatusCode::OK,
            Json(json!({
                "deleted": true,
                "databaseDeleted": true,
                "alreadyCompleted": already_completed,
                "cleanupStatus": "completed",
                "jobId": job.id,
                "id": study_id,
                "removedArtifacts": removed_count,
                "remainingTargets": 0,
                "releasedBytes": released_bytes,
                "backupNotice": BACKUP_RETENTION_NOTICE,
            })),
        )
    } else {
        (
            StatusCode::ACCEPTED,
            Json(json!({
                "deleted": false,
                "databaseDeleted": true,
                "alreadyCompleted": false,
                "cleanupStatus": job.status,
                "retryable": true,
                "jobId": job.id,
                "id": study_id,
                "removedArtifacts": removed_count,
                "remainingTargets": remaining_count,
                "releasedBytes": released_bytes,
                "lastError": job.last_error,
                "message": "Catatan studi telah dihapus dari database, tetapi pembersihan berkas di penyimpanan aktif belum selesai sepenuhnya. Ulangi permintaan hapus atau jalankan retry admin.",
                "backupNotice": BACKUP_RETENTION_NOTICE,
            })),
        )
    }
}

pub async fn delete_study_safely(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Query(query): Query<DeleteStudyQuery>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let pool = state.require_db()?;
    let resource_id = study_id.to_string();

    // Idempotent handling if a deletion job already exists for this study
    if let Some(existing_job) = sqlx::query_as::<_, DeletionJobRow>(
        r#"
        SELECT id, resource_type, resource_id, requested_by, status,
               storage_targets, remaining_targets, quota_releases, quota_released,
               attempts, last_error, created_at, updated_at, completed_at
        FROM xcore_deletion_jobs
        WHERE resource_type = 'study' AND resource_id = $1
        "#,
    )
    .bind(&resource_id)
    .fetch_optional(pool)
    .await?
    {
        let can_retry =
            existing_job.requested_by == Some(user.id) || user.has_role("platform_admin");
        if can_retry {
            if existing_job.status == "completed" {
                return Ok(format_study_deletion_response(
                    study_id,
                    &existing_job,
                    0,
                    0,
                    true,
                ));
            }
            let (updated, removed_count, released_bytes) =
                run_deletion_job(pool, &state.config.storage_root, existing_job.id).await?;
            return Ok(format_study_deletion_response(
                study_id,
                &updated,
                removed_count,
                released_bytes,
                false,
            ));
        }
    }

    require_study_access(pool, &user, study_id, StudyAction::Delete).await?;

    // Guard 1: Protect studies referenced by clinical analysis cases
    let case_refs: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM xcore_analysis_case_items WHERE study_id = $1")
            .bind(study_id)
            .fetch_one(pool)
            .await?;
    if case_refs > 0 {
        return Err(ApiError::conflict(
            "study_in_use",
            "Studi tidak dapat dihapus karena masih digunakan dalam kasus analisis. Lepaskan rujukan kasus terlebih dahulu.",
        ));
    }

    // Guard 2: Protect studies bound to active or finalized DPJP academic supervision records
    let approval_refs: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM student_supervisor_approvals
        WHERE study_id = $1
          AND status IN ('pending', 'revision_requested', 'approved')
        "#,
    )
    .bind(study_id)
    .fetch_one(pool)
    .await?;
    if approval_refs > 0 {
        return Err(ApiError::conflict(
            "study_in_approval_workflow",
            "Studi ini terikat pada catatan pengajuan atau persetujuan DPJP yang harus dipertahankan dan tidak dapat dihapus langsung.",
        ));
    }

    // Guard 3: Protect actively shared studies unless caller explicitly requests revocation
    let active_dentist_shares: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM study_dentist_shares WHERE study_id = $1 AND revoked_at IS NULL",
    )
    .bind(study_id)
    .fetch_one(pool)
    .await?;
    let active_public_shares: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM study_shares WHERE study_id = $1 AND expires_at > NOW()",
    )
    .bind(study_id)
    .fetch_one(pool)
    .await?;

    if (active_dentist_shares > 0 || active_public_shares > 0) && !query.force_revoke_shares {
        return Err(ApiError::conflict(
            "study_has_active_shares",
            format!(
                "Studi masih memiliki akses berbagi aktif ({active_dentist_shares} dokter, {active_public_shares} tautan publik). Cabut akses berbagi terlebih dahulu atau konfirmasi pencabutan sebelum menghapus."
            ),
        ));
    }

    let staged_backup = crate::admin_research::stage_study_backup_for_delete(
        pool,
        &state.config.storage_root,
        study_id,
    )
    .await?;

    let mut tx = pool.begin().await?;

    let study_row: Option<(String, i64, Option<i64>)> = sqlx::query_as(
        "SELECT folder_name, size_in_bytes, dentist_id FROM imaging_studies WHERE id = $1 FOR UPDATE",
    )
    .bind(study_id)
    .fetch_optional(&mut *tx)
    .await?;

    let Some((folder_name, size_in_bytes, owner_dentist_id)) = study_row else {
        if let Some(staged) = staged_backup {
            staged.discard_pending();
        }
        return Err(ApiError::not_found("study_not_found", "Study not found"));
    };

    if staged_backup.is_none() {
        crate::admin_research::require_verified_study(&mut tx, study_id).await?;
    }

    // Snapshot derived captures before cascading delete so we can remove orphaned blobs safely
    let study_captures: Vec<(String, i64, i64)> = sqlx::query_as(
        "SELECT storage_key, dentist_id, byte_size FROM derived_captures WHERE study_id = $1",
    )
    .bind(study_id)
    .fetch_all(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM imaging_studies WHERE id = $1")
        .bind(study_id)
        .execute(&mut *tx)
        .await
        .map_err(|err| {
            if let Some(ref staged) = staged_backup {
                staged.discard_pending();
            }
            if let sqlx::Error::Database(ref db_err) = err {
                if db_err.code().as_deref() == Some("23503") {
                    return ApiError::conflict(
                        "study_in_use",
                        "Studi tidak dapat dihapus karena masih dirujuk oleh kasus analisis.",
                    );
                }
            }
            ApiError::from(err)
        })?;

    let mut targets = Vec::new();
    if !folder_name.trim().is_empty() {
        targets.push(StorageTarget::StudyDirectory {
            relative_path: folder_name,
        });
    }

    let mut quota_by_user: HashMap<i64, i64> = HashMap::new();
    if size_in_bytes > 0 {
        let quota_owner = owner_dentist_id.unwrap_or(user.id);
        *quota_by_user.entry(quota_owner).or_insert(0) += size_in_bytes;
    }

    // Deduplicate capture storage keys and check remaining DB references after cascade
    let mut seen_keys = HashSet::new();
    for (storage_key, capture_owner_id, byte_size) in study_captures {
        if !seen_keys.insert(storage_key.clone()) {
            continue;
        }
        let remaining_refs: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM derived_captures WHERE storage_key = $1")
                .bind(&storage_key)
                .fetch_one(&mut *tx)
                .await?;
        if remaining_refs == 0 {
            targets.push(StorageTarget::CaptureBlob { storage_key });
            if byte_size > 0 {
                *quota_by_user.entry(capture_owner_id).or_insert(0) += byte_size;
            }
        }
    }

    let quota_releases: Vec<QuotaReleaseEntry> = quota_by_user
        .into_iter()
        .map(|(user_id, bytes)| QuotaReleaseEntry { user_id, bytes })
        .collect();

    let job_id = Uuid::new_v4();
    let targets_json = serde_json::to_value(&targets).unwrap_or_else(|_| json!([]));
    let quota_json = serde_json::to_value(&quota_releases).unwrap_or_else(|_| json!([]));

    sqlx::query(
        r#"
        INSERT INTO xcore_deletion_jobs (
            id, resource_type, resource_id, requested_by, status,
            storage_targets, remaining_targets, quota_releases, quota_released
        )
        VALUES ($1, 'study', $2, $3, 'pending', $4, $4, $5, FALSE)
        "#,
    )
    .bind(job_id)
    .bind(&resource_id)
    .bind(user.id)
    .bind(&targets_json)
    .bind(&quota_json)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    if let Some(staged) = staged_backup {
        crate::admin_research::spawn_background_drive_upload(staged);
    }

    let (updated, removed_count, released_bytes) =
        run_deletion_job(pool, &state.config.storage_root, job_id).await?;

    Ok(format_study_deletion_response(
        study_id,
        &updated,
        removed_count,
        released_bytes,
        false,
    ))
}

pub async fn delete_case_safely(
    state: &AppState,
    user: &AuthenticatedUser,
    case_id: Uuid,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let pool = state.require_db()?;
    let resource_id = case_id.to_string();

    if let Some(existing_job) = sqlx::query_as::<_, DeletionJobRow>(
        r#"
        SELECT id, resource_type, resource_id, requested_by, status,
               storage_targets, remaining_targets, quota_releases, quota_released,
               attempts, last_error, created_at, updated_at, completed_at
        FROM xcore_deletion_jobs
        WHERE resource_type = 'analysis_case' AND resource_id = $1
        "#,
    )
    .bind(&resource_id)
    .fetch_optional(pool)
    .await?
    {
        if existing_job.requested_by == Some(user.id) || user.has_role("platform_admin") {
            if existing_job.status == "completed" {
                return Ok((
                    StatusCode::OK,
                    Json(json!({
                        "deleted": true,
                        "alreadyCompleted": true,
                        "cleanupStatus": "completed",
                        "jobId": existing_job.id,
                        "id": case_id,
                        "backupNotice": BACKUP_RETENTION_NOTICE,
                    })),
                ));
            }
            let (updated, removed_count, _) =
                run_deletion_job(pool, &state.config.storage_root, existing_job.id).await?;
            let status = if updated.status == "completed" {
                StatusCode::OK
            } else {
                StatusCode::ACCEPTED
            };
            return Ok((
                status,
                Json(json!({
                    "deleted": updated.status == "completed",
                    "databaseDeleted": true,
                    "cleanupStatus": updated.status,
                    "jobId": updated.id,
                    "id": case_id,
                    "removedArtifacts": removed_count,
                    "backupNotice": BACKUP_RETENTION_NOTICE,
                })),
            ));
        }
    }

    let header = crate::analysis_cases::load_case_header(pool, case_id).await?;
    crate::analysis_cases::check_case_access(user, &header, true)?;

    let approval_refs: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM student_supervisor_approvals
        WHERE analysis_case_id = $1
          AND status IN ('pending', 'revision_requested', 'approved')
        "#,
    )
    .bind(case_id)
    .fetch_one(pool)
    .await?;
    if approval_refs > 0 {
        return Err(ApiError::conflict(
            "case_in_approval_workflow",
            "Kasus analisis ini terikat pada catatan persetujuan DPJP dan tidak dapat dihapus.",
        ));
    }

    let targets = vec![StorageTarget::ReportCaseDirectory {
        relative_path: format!("analysis-reports/{case_id}"),
    }];
    let targets_json = serde_json::to_value(&targets).unwrap_or_else(|_| json!([]));
    let job_id = Uuid::new_v4();

    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM xcore_analysis_reports WHERE case_id = $1")
        .bind(case_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM xcore_analysis_cases WHERE id = $1")
        .bind(case_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        r#"
        INSERT INTO xcore_deletion_jobs (
            id, resource_type, resource_id, requested_by, status,
            storage_targets, remaining_targets, quota_releases, quota_released
        )
        VALUES ($1, 'analysis_case', $2, $3, 'pending', $4, $4, '[]'::jsonb, TRUE)
        "#,
    )
    .bind(job_id)
    .bind(&resource_id)
    .bind(user.id)
    .bind(&targets_json)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let (updated, removed_count, _) =
        run_deletion_job(pool, &state.config.storage_root, job_id).await?;
    let status = if updated.status == "completed" {
        StatusCode::OK
    } else {
        StatusCode::ACCEPTED
    };

    Ok((
        status,
        Json(json!({
            "deleted": updated.status == "completed",
            "databaseDeleted": true,
            "cleanupStatus": updated.status,
            "jobId": updated.id,
            "id": case_id,
            "removedArtifacts": removed_count,
            "backupNotice": BACKUP_RETENTION_NOTICE,
        })),
    ))
}

pub async fn list_deletion_jobs(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Query(query): Query<ListDeletionJobsQuery>,
) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    let pool = state.require_db()?;

    let status_filter = query
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all");

    let jobs = sqlx::query_as::<_, DeletionJobRow>(
        r#"
        SELECT id, resource_type, resource_id, requested_by, status,
               storage_targets, remaining_targets, quota_releases, quota_released,
               attempts, last_error, created_at, updated_at, completed_at
        FROM xcore_deletion_jobs
        WHERE ($1::TEXT IS NULL OR status = $1)
        ORDER BY updated_at DESC
        LIMIT 200
        "#,
    )
    .bind(status_filter)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "jobs": jobs })))
}

pub async fn retry_deletion_job(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(job_id): AxumPath<Uuid>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    require_platform_admin(&user)?;
    let pool = state.require_db()?;

    let (updated, removed_count, released_bytes) =
        run_deletion_job(pool, &state.config.storage_root, job_id).await?;

    crate::admin_operations::record_admin_audit(
        pool,
        user.id,
        "deletion_job.retried",
        "deletion_job",
        &job_id.to_string(),
        if updated.status == "completed" {
            "success"
        } else {
            "failure"
        },
        serde_json::json!({
            "status": updated.status,
            "removed_artifacts": removed_count,
            "released_bytes": released_bytes,
        }),
    )
    .await;

    let status = if updated.status == "completed" {
        StatusCode::OK
    } else {
        StatusCode::ACCEPTED
    };

    Ok((
        status,
        Json(json!({
            "job": updated,
            "removedArtifacts": removed_count,
            "releasedBytes": released_bytes,
            "backupNotice": BACKUP_RETENTION_NOTICE,
        })),
    ))
}

#[derive(Debug, Serialize)]
pub struct OrphanArtifactReport {
    pub kind: &'static str,
    pub relative_path: String,
    pub bytes: u64,
}

fn dir_bytes_recursive(path: &Path) -> u64 {
    let mut total = 0u64;
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if let Ok(meta) = fs::symlink_metadata(&p) {
            if meta.is_file() {
                total = total.saturating_add(meta.len());
            } else if meta.is_dir() {
                total = total.saturating_add(dir_bytes_recursive(&p));
            }
        }
    }
    total
}

fn collect_capture_files(root: &Path, dir: &Path, out: &mut Vec<(String, u64)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if let Ok(meta) = fs::symlink_metadata(&p) {
            if meta.is_dir() {
                collect_capture_files(root, &p, out);
            } else if meta.is_file() {
                if let Ok(rel) = p.strip_prefix(root) {
                    out.push((rel.to_string_lossy().replace('\\', "/"), meta.len()));
                }
            }
        }
    }
}

/// Read-only inspection of orphaned storage artifacts (never performs destructive deletes).
pub async fn scan_orphaned_storage(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    let pool = state.require_db()?;

    let known_folders: HashSet<String> =
        sqlx::query_scalar::<_, String>("SELECT folder_name FROM imaging_studies")
            .fetch_all(pool)
            .await?
            .into_iter()
            .collect();

    let known_captures: HashSet<String> =
        sqlx::query_scalar::<_, String>("SELECT storage_key FROM derived_captures")
            .fetch_all(pool)
            .await?
            .into_iter()
            .collect();

    let known_cases: HashSet<String> =
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM xcore_analysis_cases")
            .fetch_all(pool)
            .await?
            .into_iter()
            .map(|id| id.to_string())
            .collect();

    let storage_root = state.config.storage_root.clone();
    let orphans = tokio::task::spawn_blocking(move || {
        let mut list = Vec::new();
        if let Ok(entries) = fs::read_dir(&storage_root) {
            for entry in entries.flatten() {
                let path = entry.path();
                let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                if !path.is_dir() || name == "captures" || name == "analysis-reports" {
                    continue;
                }
                if !known_folders.contains(name) {
                    list.push(OrphanArtifactReport {
                        kind: "study_directory",
                        relative_path: name.to_string(),
                        bytes: dir_bytes_recursive(&path),
                    });
                }
            }
        }

        let captures_dir = storage_root.join("captures");
        if captures_dir.is_dir() {
            let mut files = Vec::new();
            collect_capture_files(&storage_root, &captures_dir, &mut files);
            for (rel, bytes) in files {
                if !known_captures.contains(&rel) {
                    list.push(OrphanArtifactReport {
                        kind: "capture_blob",
                        relative_path: rel,
                        bytes,
                    });
                }
            }
        }

        let reports_dir = storage_root.join("analysis-reports");
        if reports_dir.is_dir() {
            if let Ok(entries) = fs::read_dir(&reports_dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                        continue;
                    };
                    if path.is_dir() && !known_cases.contains(name) {
                        list.push(OrphanArtifactReport {
                            kind: "report_case_directory",
                            relative_path: format!("analysis-reports/{name}"),
                            bytes: dir_bytes_recursive(&path),
                        });
                    }
                }
            }
        }

        list
    })
    .await
    .map_err(|_| ApiError::internal("Orphan scan worker panicked"))?;

    let total_bytes: u64 = orphans.iter().map(|o| o.bytes).sum();
    Ok(Json(json!({
        "orphanCount": orphans.len(),
        "totalOrphanBytes": total_bytes,
        "orphans": orphans,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn rejects_path_traversal_and_absolute_targets() {
        let root = Path::new("/tmp/xcore-test-root");
        assert!(resolve_relative_under_root(root, "../etc/passwd").is_err());
        assert!(resolve_relative_under_root(root, "/etc/passwd").is_err());
        assert!(resolve_relative_under_root(root, "   ").is_err());
        assert_eq!(
            resolve_relative_under_root(root, "study_1_abc").unwrap(),
            PathBuf::from("/tmp/xcore-test-root/study_1_abc")
        );
    }

    #[test]
    fn partial_filesystem_failure_preserves_only_failed_targets_for_retry() {
        let root = Path::new("/tmp/xcore-test-root");
        let targets = vec![
            StorageTarget::StudyDirectory {
                relative_path: "study_1_a".to_string(),
            },
            StorageTarget::CaptureBlob {
                storage_key: "captures/1/ab/abcdef.webp".to_string(),
            },
        ];

        let outcome = execute_cleanup_targets_with(root, &targets, |_r, target| match target {
            StorageTarget::StudyDirectory { .. } => Err("io_permissiondenied".to_string()),
            StorageTarget::CaptureBlob { .. } => Ok(true),
            StorageTarget::ReportCaseDirectory { .. } => Ok(true),
        });

        assert_eq!(outcome.removed_count, 1);
        assert_eq!(outcome.remaining.len(), 1);
        assert_eq!(outcome.remaining[0], targets[0]);
        assert_eq!(
            outcome.error_summary.as_deref(),
            Some("io_permissiondenied")
        );
    }

    #[test]
    fn repeated_cleanup_is_idempotent_when_files_already_removed() {
        let temp_root = std::env::temp_dir().join(format!("xcore_del_test_{}", Uuid::new_v4()));
        let study_dir = temp_root.join("study_99_demo");
        fs::create_dir_all(&study_dir).unwrap();
        fs::write(study_dir.join("slice.dcm"), b"synthetic").unwrap();

        let targets = vec![StorageTarget::StudyDirectory {
            relative_path: "study_99_demo".to_string(),
        }];

        // First run removes the directory
        let first = execute_cleanup_targets_with(&temp_root, &targets, remove_target_from_fs);
        assert_eq!(first.removed_count, 1);
        assert!(first.remaining.is_empty());
        assert!(first.error_summary.is_none());
        assert!(!study_dir.exists());

        // Second run is idempotent: zero errors, zero remaining
        let second = execute_cleanup_targets_with(&temp_root, &targets, remove_target_from_fs);
        assert_eq!(second.removed_count, 0);
        assert!(second.remaining.is_empty());
        assert!(second.error_summary.is_none());

        let _ = fs::remove_dir_all(&temp_root);
    }

    #[test]
    fn retry_recovers_after_transient_permission_failure() {
        let root = Path::new("/tmp/xcore-test-root");
        let target = vec![StorageTarget::StudyDirectory {
            relative_path: "study_retry_1".to_string(),
        }];
        let attempt = RefCell::new(0usize);

        let first = execute_cleanup_targets_with(root, &target, |_, _| {
            *attempt.borrow_mut() += 1;
            Err("io_permissiondenied".to_string())
        });
        assert_eq!(first.remaining.len(), 1);

        let second = execute_cleanup_targets_with(root, &first.remaining, |_, _| {
            *attempt.borrow_mut() += 1;
            Ok(true)
        });
        assert!(second.remaining.is_empty());
        assert_eq!(second.removed_count, 1);
        assert_eq!(*attempt.borrow(), 2);
    }
}

#[cfg(test)]
#[tokio::test]
#[ignore = "requires isolated loopback PostgreSQL with PSO_TEST_PORT"]
async fn atomic_quota_retry() {
    use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
    let port = std::env::var("PSO_TEST_PORT").unwrap().parse().unwrap();
    let options = PgConnectOptions::new()
        .host("127.0.0.1")
        .port(port)
        .username("pso")
        .database("postgres");
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    sqlx::raw_sql(
        r#"
        CREATE TEMP TABLE xcore_storage_plans(code text, name text, storage_limit_bytes bigint);
        INSERT INTO xcore_storage_plans VALUES ('free','Free',100);
        CREATE TEMP TABLE xcore_storage_quotas(user_id bigint PRIMARY KEY, plan_code text,
            storage_usage bigint, storage_limit bigint,
            CONSTRAINT fail_second CHECK(user_id <> 2 OR storage_usage = 100));
        INSERT INTO xcore_storage_quotas VALUES (1,'free',100,100),(2,'free',100,100);
        CREATE TEMP TABLE xcore_deletion_jobs(id uuid, resource_type text, resource_id text,
            requested_by bigint, status text, storage_targets jsonb, remaining_targets jsonb,
            quota_releases jsonb, quota_released boolean, attempts int, last_error text,
            created_at timestamptz, updated_at timestamptz, completed_at timestamptz);
        INSERT INTO xcore_deletion_jobs VALUES
            ('00000000-0000-0000-0000-000000000000','study','sample',1,'pending','[]','[]',
            '[{"user_id":1,"bytes":20},{"user_id":2,"bytes":30}]',false,0,NULL,now(),now(),NULL);
        "#,
    )
    .execute(&pool)
    .await
    .unwrap();
    let root = std::env::temp_dir().join(Uuid::new_v4().to_string());
    let run = || run_deletion_job(&pool, &root, Uuid::nil());
    let usage = || {
        sqlx::query_scalar::<_, i64>(
            "SELECT storage_usage FROM xcore_storage_quotas ORDER BY user_id",
        )
        .fetch_all(&pool)
    };
    assert!(!run().await.unwrap().0.quota_released);
    assert_eq!(usage().await.unwrap(), [100, 100]);
    sqlx::query("ALTER TABLE xcore_storage_quotas DROP CONSTRAINT fail_second")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(run().await.unwrap().2, 50);
    assert_eq!(run().await.unwrap().2, 0);
    assert_eq!(usage().await.unwrap(), [80, 70]);

    for statement in [
        "UPDATE xcore_deletion_jobs SET status='pending', quota_released=false, remaining_targets='{}'",
        "UPDATE xcore_deletion_jobs SET remaining_targets='[]', quota_releases='{}'",
    ] {
        sqlx::query(statement).execute(&pool).await.unwrap();
        assert!(run().await.is_err());
        assert_eq!(usage().await.unwrap(), [80, 70]);
        let status: String = sqlx::query_scalar("SELECT status FROM xcore_deletion_jobs")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(status, "pending");
    }
}
