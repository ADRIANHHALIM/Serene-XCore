use crate::{
    admin_registrations::require_platform_admin, auth::AuthenticatedUser, error::ApiError,
};
use axum::{
    extract::{Path as AxumPath, State},
    Json,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::OnceLock,
    time::{Duration, Instant},
};
use uuid::Uuid;

static AUTO_EXPORT_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

fn auto_export_lock() -> &'static tokio::sync::Mutex<()> {
    AUTO_EXPORT_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn queue() -> PathBuf {
    std::env::var_os("RESEARCH_QUEUE_DIR")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| PathBuf::from("/run/research-queue"))
}

fn status_at(dir: &Path) -> &'static str {
    let live = fs::metadata(dir.join("heartbeat"))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age.as_secs() < 45);
    if !live {
        return "offline";
    }
    if dir.join("request").exists() || BATCH.try_lock().is_err() {
        return "running";
    }
    match fs::read_to_string(dir.join("status")).as_deref() {
        Ok("verified") => "verified",
        Ok("failed") => "failed",
        Ok("empty") => "empty",
        _ => "ready",
    }
}

fn write_hashed_bytes(dest: &Path, bytes: &[u8]) -> std::io::Result<String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut file = fs::File::create(dest)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

fn copy_and_hash_file(src: &Path, dest: &Path) -> std::io::Result<String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut reader = fs::File::open(src)?;
    let mut writer = fs::File::create(dest)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 256 * 1024];
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        writer.write_all(&buf[..n])?;
    }
    writer.flush()?;
    Ok(format!("{:x}", hasher.finalize()))
}

#[cfg(test)]
const CRC32_TABLE: [u32; 256] = {
    let mut table = [0u32; 256];
    let mut i = 0;
    while i < 256 {
        let mut c = i as u32;
        let mut j = 0;
        while j < 8 {
            c = if (c & 1) != 0 {
                0xEDB8_8320 ^ (c >> 1)
            } else {
                c >> 1
            };
            j += 1;
        }
        table[i] = c;
        i += 1;
    }
    table
};

#[cfg(test)]
fn update_crc32(mut crc: u32, data: &[u8]) -> u32 {
    for &b in data {
        crc = (crc >> 8) ^ CRC32_TABLE[((crc ^ b as u32) & 0xFF) as usize];
    }
    crc
}

#[cfg(test)]
fn hash_and_crc_file(path: &Path) -> std::io::Result<(u64, u32, String)> {
    let mut reader = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut crc = 0xFFFF_FFFFu32;
    let mut total = 0u64;
    let mut buf = [0u8; 256 * 1024];
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        crc = update_crc32(crc, &buf[..n]);
        total += n as u64;
    }
    Ok((total, !crc, format!("{:x}", hasher.finalize())))
}

#[cfg(test)]
struct ZipEntryMeta {
    name: String,
    crc32: u32,
    size: u32,
    offset: u32,
}

/// Losslessly packs many DICOM/image files into a standard PKZIP (STORE, method 0) archive
/// so Google Drive performs 1 fast resumable upload while remaining natively previewable
/// in Google Drive web, macOS Finder, and Windows Explorer.
#[cfg(test)]
fn pack_files_as_zip(
    dest: &Path,
    items: &[(PathBuf, String)],
) -> std::io::Result<(String, Vec<Value>)> {
    if items.len() > u16::MAX as usize {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "too many files for standard zip",
        ));
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut writer = std::io::BufWriter::new(fs::File::create(dest)?);
    let mut zip_hasher = Sha256::new();
    let mut write_tracked = |data: &[u8]| -> std::io::Result<()> {
        zip_hasher.update(data);
        writer.write_all(data)
    };

    let mut entries = Vec::with_capacity(items.len());
    let mut index = Vec::with_capacity(items.len());
    let mut offset: u64 = 0;
    let mut buf = [0u8; 256 * 1024];

    for (src_path, rel_path) in items {
        let (size_u64, crc32, file_sha256) = hash_and_crc_file(src_path)?;
        let size = u32::try_from(size_u64).map_err(|_| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "file exceeds 4 GiB zip limit",
            )
        })?;
        let local_offset = u32::try_from(offset).map_err(|_| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "archive exceeds 4 GiB zip limit",
            )
        })?;
        let name_bytes = rel_path.as_bytes();
        let name_len = u16::try_from(name_bytes.len()).map_err(|_| {
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "zip entry name too long")
        })?;

        let mut lfh = [0u8; 30];
        lfh[0..4].copy_from_slice(&0x0403_4B50u32.to_le_bytes());
        lfh[4..6].copy_from_slice(&20u16.to_le_bytes());
        lfh[6..8].copy_from_slice(&0x0800u16.to_le_bytes());
        lfh[8..10].copy_from_slice(&0u16.to_le_bytes());
        lfh[10..12].copy_from_slice(&0u16.to_le_bytes());
        lfh[12..14].copy_from_slice(&0x0021u16.to_le_bytes());
        lfh[14..18].copy_from_slice(&crc32.to_le_bytes());
        lfh[18..22].copy_from_slice(&size.to_le_bytes());
        lfh[22..26].copy_from_slice(&size.to_le_bytes());
        lfh[26..28].copy_from_slice(&name_len.to_le_bytes());
        lfh[28..30].copy_from_slice(&0u16.to_le_bytes());
        write_tracked(&lfh)?;
        write_tracked(name_bytes)?;
        offset += 30 + name_bytes.len() as u64;

        let mut reader = fs::File::open(src_path)?;
        let mut copied = 0u64;
        loop {
            let n = reader.read(&mut buf)?;
            if n == 0 {
                break;
            }
            write_tracked(&buf[..n])?;
            copied += n as u64;
        }
        if copied != size_u64 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "source file changed during zip staging",
            ));
        }
        offset += copied;

        entries.push(ZipEntryMeta {
            name: rel_path.clone(),
            crc32,
            size,
            offset: local_offset,
        });
        index.push(json!({
            "path": rel_path,
            "bytes": size_u64,
            "sha256": file_sha256,
        }));
    }

    let cd_offset = u32::try_from(offset).map_err(|_| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "archive exceeds 4 GiB zip limit",
        )
    })?;
    let mut cd_size: u64 = 0;

    for entry in &entries {
        let name_bytes = entry.name.as_bytes();
        let name_len = name_bytes.len() as u16;
        let mut cdfh = [0u8; 46];
        cdfh[0..4].copy_from_slice(&0x0201_4B50u32.to_le_bytes());
        cdfh[4..6].copy_from_slice(&20u16.to_le_bytes());
        cdfh[6..8].copy_from_slice(&20u16.to_le_bytes());
        cdfh[8..10].copy_from_slice(&0x0800u16.to_le_bytes());
        cdfh[10..12].copy_from_slice(&0u16.to_le_bytes());
        cdfh[12..14].copy_from_slice(&0u16.to_le_bytes());
        cdfh[14..16].copy_from_slice(&0x0021u16.to_le_bytes());
        cdfh[16..20].copy_from_slice(&entry.crc32.to_le_bytes());
        cdfh[20..24].copy_from_slice(&entry.size.to_le_bytes());
        cdfh[24..28].copy_from_slice(&entry.size.to_le_bytes());
        cdfh[28..30].copy_from_slice(&name_len.to_le_bytes());
        cdfh[30..32].copy_from_slice(&0u16.to_le_bytes());
        cdfh[32..34].copy_from_slice(&0u16.to_le_bytes());
        cdfh[34..36].copy_from_slice(&0u16.to_le_bytes());
        cdfh[36..38].copy_from_slice(&0u16.to_le_bytes());
        cdfh[38..42].copy_from_slice(&0u32.to_le_bytes());
        cdfh[42..46].copy_from_slice(&entry.offset.to_le_bytes());
        write_tracked(&cdfh)?;
        write_tracked(name_bytes)?;
        cd_size += 46 + name_bytes.len() as u64;
    }

    let cd_size_u32 = u32::try_from(cd_size).map_err(|_| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "zip central directory too large",
        )
    })?;
    let count_u16 = entries.len() as u16;
    let mut eocd = [0u8; 22];
    eocd[0..4].copy_from_slice(&0x0605_4B50u32.to_le_bytes());
    eocd[4..6].copy_from_slice(&0u16.to_le_bytes());
    eocd[6..8].copy_from_slice(&0u16.to_le_bytes());
    eocd[8..10].copy_from_slice(&count_u16.to_le_bytes());
    eocd[10..12].copy_from_slice(&count_u16.to_le_bytes());
    eocd[12..16].copy_from_slice(&cd_size_u32.to_le_bytes());
    eocd[16..20].copy_from_slice(&cd_offset.to_le_bytes());
    eocd[20..22].copy_from_slice(&0u16.to_le_bytes());
    write_tracked(&eocd)?;
    writer.flush()?;

    Ok((format!("{:x}", zip_hasher.finalize()), index))
}

static ACTIVE_BACKUP_IDS: OnceLock<std::sync::Mutex<std::collections::HashSet<i64>>> =
    OnceLock::new();

fn active_backup_ids() -> &'static std::sync::Mutex<std::collections::HashSet<i64>> {
    ACTIVE_BACKUP_IDS.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

#[derive(serde::Deserialize, Default)]
pub struct StartBackupRequest {
    #[serde(default)]
    pub study_ids: Vec<i64>,
}

fn read_verified_receipt(dir: &Path, study_id: i64) -> Option<(Value, Option<String>)> {
    let path = dir.join(format!("verified-study-{study_id}.json"));
    let bytes = fs::read(&path).ok()?;
    let receipt: Value = serde_json::from_slice(&bytes).ok()?;
    let modified = fs::metadata(&path)
        .ok()
        .and_then(|m| m.modified().ok())
        .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339());
    Some((receipt, modified))
}

async fn study_version_readonly(pool: &sqlx::PgPool, study_id: i64) -> Result<String, ApiError> {
    let snapshot: String = sqlx::query_scalar(
        "SELECT jsonb_build_array(
          to_jsonb(s),
          ARRAY(SELECT to_jsonb(r) FROM imaging_series r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          ARRAY(SELECT to_jsonb(r) FROM imaging_study_patient_assignments r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          ARRAY(SELECT to_jsonb(r) FROM study_annotations r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          ARRAY(SELECT to_jsonb(r) FROM annotation_snapshots r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          ARRAY(SELECT to_jsonb(r) FROM study_implant_plans r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          ARRAY(SELECT to_jsonb(r) FROM derived_captures r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          (SELECT to_jsonb(p) FROM xcore_patients p WHERE p.id = s.patient_id),
          (SELECT jsonb_build_object(
              'id', u.id,
              'email', u.email,
              'full_name', u.full_name,
              'roles', u.roles
           ) FROM xcore_users u WHERE u.id = s.dentist_id),
          (SELECT to_jsonb(c) FROM xcore_clinics c WHERE c.id = s.clinic_id),
          ARRAY(
            SELECT DISTINCT to_jsonb(rep)
            FROM xcore_analysis_case_items ci
            JOIN xcore_analysis_reports rep ON rep.case_id = ci.case_id
            WHERE ci.study_id = s.id
            ORDER BY to_jsonb(rep)
          )
        )::text FROM imaging_studies s WHERE s.id = $1",
    )
    .bind(study_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("study_not_found", "Study not found"))?;
    Ok(format!("{:x}", Sha256::digest(snapshot.as_bytes())))
}

pub async fn list_studies_backup_status(
    State(state): State<crate::AppState>,
    user: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    let pool = state.require_db()?;
    let dir = queue();
    let configured_folder = std::env::var("RESEARCH_DELETE_BACKUP_FOLDER_ID")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());

    let rows: Vec<(
        i64,
        Option<String>,
        Option<String>,
        String,
        Option<String>,
        i64,
        Option<String>,
        Option<String>,
        Option<String>,
        chrono::DateTime<chrono::Utc>,
        i64,
    )> = sqlx::query_as(
        "SELECT
            s.id,
            s.original_name,
            s.description,
            s.folder_name,
            s.modality,
            s.size_in_bytes,
            u.full_name,
            u.email,
            p.full_name,
            s.updated_at,
            (SELECT COUNT(*) FROM study_annotations a WHERE a.study_id = s.id)
         FROM imaging_studies s
         LEFT JOIN xcore_users u ON u.id = s.dentist_id
         LEFT JOIN xcore_patients p ON p.id = s.patient_id
         ORDER BY s.updated_at DESC
         LIMIT 500",
    )
    .fetch_all(pool)
    .await?;

    let active_ids: std::collections::HashSet<i64> = active_backup_ids()
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();

    let mut studies = Vec::with_capacity(rows.len());
    for (
        id,
        original_name,
        description,
        raw_folder,
        modality,
        size_in_bytes,
        owner_name,
        owner_email,
        patient_name,
        updated_at,
        annotation_count,
    ) in rows
    {
        // Only list studies whose imaging folder actually exists on disk and can be backed up.
        let has_disk_folder = safe_path(&state.config.storage_root, &raw_folder)
            .map(|p| p.is_dir())
            .unwrap_or(false);
        if !has_disk_folder {
            continue;
        }
        let display_name = original_name
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| description.as_deref().filter(|s| !s.trim().is_empty()))
            .unwrap_or(&raw_folder);
        let drive_folder_name = sanitize_drive_folder_name(display_name, id);
        let current_version = study_version_readonly(pool, id).await.unwrap_or_default();
        let receipt_info = read_verified_receipt(&dir, id);

        let (backup_status, last_backed_up_at, remote) = if active_ids.contains(&id) {
            let (ts, rem) = receipt_info
                .as_ref()
                .map(|(r, t)| (t.clone(), r["remote"].as_str().map(String::from)))
                .unwrap_or((None, None));
            ("syncing", ts, rem)
        } else if let Some((receipt, modified)) = receipt_info {
            let folder_matches = configured_folder
                .as_deref()
                .map(|f| receipt["folder"].as_str() == Some(f))
                .unwrap_or(true);
            let version_matches =
                !current_version.is_empty() && receipt["version"].as_str() == Some(&current_version);
            let st = if folder_matches && version_matches {
                "backed_up"
            } else {
                "outdated"
            };
            (st, modified, receipt["remote"].as_str().map(String::from))
        } else {
            ("not_backed_up", None, None)
        };

        studies.push(json!({
            "id": id,
            "folder_name": drive_folder_name,
            "modality": modality.unwrap_or_else(|| "DICOM".to_string()),
            "size_in_bytes": size_in_bytes,
            "owner_name": owner_name,
            "owner_email": owner_email,
            "patient_name": patient_name,
            "updated_at": updated_at.to_rfc3339(),
            "annotation_count": annotation_count,
            "backup_status": backup_status,
            "last_backed_up_at": last_backed_up_at,
            "remote": remote,
        }));
    }

    let worker_status = if !active_ids.is_empty() {
        "running"
    } else {
        status_at(&dir)
    };

    Ok(Json(json!({
        "worker_status": worker_status,
        "configured": configured_folder.is_some(),
        "studies": studies,
    })))
}

pub async fn status(user: AuthenticatedUser) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    Ok(Json(json!({"status":status_at(&queue())})))
}

static BATCH: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub async fn start(
    State(state): State<crate::AppState>,
    user: AuthenticatedUser,
    payload: Option<Json<StartBackupRequest>>,
) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    let dir = queue();
    if status_at(&dir) == "offline" {
        return Err(ApiError::bad_request(
            "research_offline",
            "Layanan arsip riset belum aktif.",
        ));
    }
    let Ok(batch) = BATCH.try_lock() else {
        return Ok(Json(json!({"status":"running"})));
    };

    let pool = state.require_db()?.clone();
    let requested_ids: Vec<i64> = payload
        .map(|Json(req)| req.study_ids)
        .unwrap_or_default()
        .into_iter()
        .filter(|id| *id > 0)
        .collect();

    let candidate_ids: Vec<i64> = if !requested_ids.is_empty() {
        let mut seen = std::collections::HashSet::new();
        requested_ids
            .into_iter()
            .filter(|id| seen.insert(*id))
            .collect()
    } else {
        sqlx::query_scalar("SELECT id FROM imaging_studies ORDER BY updated_at DESC LIMIT 200")
            .fetch_all(&pool)
            .await?
    };

    // Skip studies that are already verified on Google Drive with the exact same version.
    let configured_folder = std::env::var("RESEARCH_DELETE_BACKUP_FOLDER_ID")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());
    let mut ids_to_sync = Vec::new();
    for id in candidate_ids {
        let current_version = match study_version_readonly(&pool, id).await {
            Ok(v) => v,
            Err(_) => continue,
        };
        let already_up_to_date = read_verified_receipt(&dir, id).is_some_and(|(receipt, _)| {
            let folder_matches = configured_folder
                .as_deref()
                .map(|f| receipt["folder"].as_str() == Some(f))
                .unwrap_or(true);
            folder_matches && receipt["version"].as_str() == Some(current_version.as_str())
        });
        if !already_up_to_date {
            ids_to_sync.push(id);
        }
    }

    if ids_to_sync.is_empty() {
        return Ok(Json(json!({
            "status": "verified",
            "queued": 0,
        })));
    }

    if let Ok(mut guard) = active_backup_ids().lock() {
        for &id in &ids_to_sync {
            guard.insert(id);
        }
    }
    let queued_count = ids_to_sync.len();
    let root = state.config.storage_root.clone();
    tokio::spawn(async move {
        let _batch = batch;
        let mut failed = false;
        for id in ids_to_sync {
            let res = backup_study(&pool, &root, id).await;
            if res.is_err() {
                failed = true;
            }
            if let Ok(mut guard) = active_backup_ids().lock() {
                guard.remove(&id);
            }
        }
        if failed {
            let _ = fs::write(dir.join("status"), "failed");
        }
    });
    tracing::info!(admin_id = user.id, queued = queued_count, "Selective Drive backup started");
    Ok(Json(json!({
        "status": "running",
        "queued": queued_count,
    })))
}

pub async fn get_study_version(
    State(state): State<crate::AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    let mut tx = state.require_db()?.begin().await?;
    let version = study_version(&mut tx, study_id).await?;
    tx.rollback().await?;
    Ok(Json(json!({"study_id": study_id, "version": version})))
}

async fn study_snapshot(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    study_id: i64,
) -> Result<(String, Value), ApiError> {
    // Hold these locks through DELETE so concurrent changes cannot invalidate the receipt.
    sqlx::query(
        "LOCK TABLE imaging_series, imaging_study_patient_assignments, study_annotations,
         annotation_snapshots, study_implant_plans, derived_captures IN SHARE ROW EXCLUSIVE MODE",
    )
    .execute(&mut **tx)
    .await?;
    let snapshot: String = sqlx::query_scalar(
        "SELECT jsonb_build_array(
          to_jsonb(s),
          ARRAY(SELECT to_jsonb(r) FROM imaging_series r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          ARRAY(SELECT to_jsonb(r) FROM imaging_study_patient_assignments r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          ARRAY(SELECT to_jsonb(r) FROM study_annotations r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          ARRAY(SELECT to_jsonb(r) FROM annotation_snapshots r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          ARRAY(SELECT to_jsonb(r) FROM study_implant_plans r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          ARRAY(SELECT to_jsonb(r) FROM derived_captures r WHERE r.study_id = s.id ORDER BY to_jsonb(r)),
          (SELECT to_jsonb(p) FROM xcore_patients p WHERE p.id = s.patient_id),
          (SELECT jsonb_build_object(
              'id', u.id,
              'email', u.email,
              'full_name', u.full_name,
              'roles', u.roles
           ) FROM xcore_users u WHERE u.id = s.dentist_id),
          (SELECT to_jsonb(c) FROM xcore_clinics c WHERE c.id = s.clinic_id),
          ARRAY(
            SELECT DISTINCT to_jsonb(rep)
            FROM xcore_analysis_case_items ci
            JOIN xcore_analysis_reports rep ON rep.case_id = ci.case_id
            WHERE ci.study_id = s.id
            ORDER BY to_jsonb(rep)
          )
        )::text FROM imaging_studies s WHERE s.id = $1",
    )
    .bind(study_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| ApiError::not_found("study_not_found", "Study not found"))?;
    let rows = serde_json::from_str(&snapshot).map_err(|_| blocked())?;
    Ok((format!("{:x}", Sha256::digest(snapshot.as_bytes())), rows))
}

async fn study_version(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: i64,
) -> Result<String, ApiError> {
    Ok(study_snapshot(tx, id).await?.0)
}

fn blocked() -> ApiError {
    ApiError::conflict(
        "study_backup_required",
        "Study belum dihapus. Backup Drive untuk versi ini belum terverifikasi.",
    )
}

fn default_case_id(id: i64) -> String {
    let digest = format!("{:x}", Sha256::digest(format!("xcore-research-study:{id}").as_bytes()));
    digest[..32].to_owned()
}

fn resolve_case_id(id: i64) -> String {
    let dir = queue();
    if let Some(parent) = dir.parent() {
        let path = parent.join("approved/studies").join(format!("{id}.json"));
        if let Ok(bytes) = fs::read(path) {
            if let Ok(a) = serde_json::from_slice::<Value>(&bytes) {
                let case = a["case"].as_str().unwrap_or_default();
                if case.len() == 32
                    && case
                        .bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                {
                    return case.to_owned();
                }
            }
        }
    }
    default_case_id(id)
}

// Retain only known numeric geometry. Never serialize arbitrary keys, strings or identifiers.
#[cfg(test)]
fn geometry(v: &Value) -> Value {
    match v {
        Value::Number(_) | Value::Bool(_) => v.clone(),
        Value::Array(items) => Value::Array(items.iter().map(geometry).collect()),
        Value::Object(fields) => Value::Object(
            fields
                .iter()
                .filter(|(k, _)| {
                    matches!(
                        k.as_str(),
                        "series_number"
                            | "slice_thickness"
                            | "num_slices"
                            | "slice_index"
                            | "instance_number"
                            | "frame_index"
                            | "image_index"
                            | "confidence_score"
                            | "coordinates"
                            | "annotations"
                            | "feature_state"
                            | "implants"
                            | "nerve_canals"
                            | "points"
                            | "handles"
                            | "position"
                            | "direction"
                            | "center"
                            | "start"
                            | "end"
                            | "x"
                            | "y"
                            | "z"
                            | "radius"
                            | "diameter"
                            | "length"
                            | "angle"
                            | "width"
                            | "height"
                            | "depth"
                            | "rotation"
                            | "scale"
                            | "spacing"
                            | "sliceIndex"
                            | "distance"
                            | "area"
                            | "volume"
                    )
                })
                .map(|(k, v)| (k.clone(), geometry(v)))
                .collect(),
        ),
        _ => Value::Null,
    }
}

fn safe_path(root: &Path, rel: &str) -> std::io::Result<PathBuf> {
    let mut p = root.to_owned();
    for c in Path::new(rel).components() {
        let Component::Normal(part) = c else {
            return Err(std::io::ErrorKind::InvalidInput.into());
        };
        p.push(part);
        if p.symlink_metadata()?.is_symlink() {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
    }
    if p == root {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    Ok(p)
}
fn collect(dir: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let e = entry?;
        if matches!(e.file_name().to_str(), Some(".xcore-cache" | ".DS_Store")) {
            continue;
        }
        let kind = e.file_type()?;
        if kind.is_dir() {
            collect(&e.path(), out)?
        } else if kind.is_file() {
            out.push(e.path())
        } else {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
    }
    Ok(())
}
fn media(root: &Path, rows: &Value) -> std::io::Result<Vec<PathBuf>> {
    let mut paths = vec![];
    collect(
        &safe_path(root, rows[0]["folder_name"].as_str().unwrap_or_default())?,
        &mut paths,
    )?;
    if paths.is_empty() {
        return Err(std::io::ErrorKind::NotFound.into());
    }
    for capture in rows[6].as_array().into_iter().flatten() {
        let key = capture["storage_key"].as_str().unwrap_or_default();
        paths.push(safe_path(&safe_path(root, "captures")?, key)?);
    }
    paths.sort();
    Ok(paths)
}
fn sanitize_drive_folder_name(raw: &str, fallback_id: i64) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-' | ' ') {
            cleaned.push(ch);
        } else {
            cleaned.push('_');
        }
    }
    while cleaned.contains("..") {
        cleaned = cleaned.replace("..", "_");
    }
    let trimmed = cleaned.trim().trim_matches(|c| c == '.' || c == '-' || c == ' ');
    let candidate = if trimmed.is_empty() || !trimmed.as_bytes()[0].is_ascii_alphanumeric() {
        format!("study_{fallback_id}")
    } else {
        trimmed.chars().take(120).collect::<String>()
    };
    candidate.trim_end().to_owned()
}

fn sanitize_archive_segment(raw: &str, index: usize) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    while out.contains("..") {
        out = out.replace("..", "_");
    }
    let trimmed = out.trim_matches('.');
    if trimmed.is_empty() || !trimmed.as_bytes()[0].is_ascii_alphanumeric() {
        format!("file_{index:06}.bin")
    } else {
        trimmed.chars().take(120).collect()
    }
}

fn study_drive_folder_name(rows: &Value, study_id: i64) -> String {
    let study = &rows[0];
    let preferred = study["original_name"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| study["description"].as_str().filter(|s| !s.trim().is_empty()))
        .or_else(|| study["folder_name"].as_str().filter(|s| !s.trim().is_empty()))
        .unwrap_or("");
    let suffix = format!("__{study_id}");
    let base = sanitize_drive_folder_name(preferred, study_id);
    if base.ends_with(&suffix) {
        return base;
    }
    let max_base = 128usize.saturating_sub(suffix.len());
    let truncated: String = base.chars().take(max_base).collect();
    format!("{}{}", truncated.trim_end(), suffix)
}

fn package(
    stage: &Path,
    root: &Path,
    rows: &Value,
    study_id: i64,
    case: &str,
    version: &str,
    folder: &str,
) -> std::io::Result<Vec<String>> {
    let study = &rows[0];
    let study_folder = safe_path(root, study["folder_name"].as_str().unwrap_or_default())?;
    let paths = media(root, rows)?;
    let mut files = BTreeMap::new();
    let mut hashes = vec![];
    let mut file_index = vec![];
    let mut used_paths = std::collections::HashSet::new();

    for (i, path) in paths.iter().enumerate() {
        let rel = path
            .strip_prefix(&study_folder)
            .ok()
            .and_then(|p| p.to_str())
            .map(|s| {
                s.split('/')
                    .enumerate()
                    .map(|(j, seg)| sanitize_archive_segment(seg, i + j))
                    .collect::<Vec<_>>()
                    .join("/")
            })
            .unwrap_or_else(|| {
                let fname = path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .map(|s| sanitize_archive_segment(s, i))
                    .unwrap_or_else(|| format!("capture-{i:06}.bin"));
                format!("captures/{fname}")
            });
        let mut rel_path = rel.clone();
        if !used_paths.insert(rel_path.clone()) {
            rel_path = format!("dup_{i:06}_{rel}");
            used_paths.insert(rel_path.clone());
        }
        let key = format!("{case}/images/{rel_path}");
        let hash = copy_and_hash_file(path, &stage.join(&key))?;
        let bytes = path.metadata()?.len();
        hashes.push(hash.clone());
        files.insert(key, hash.clone());
        file_index.push(json!({
            "name": rel_path,
            "bytes": bytes,
            "sha256": hash,
        }));
    }

    let index_key = format!("{case}/images/file_index.json");
    let index_bytes = serde_json::to_vec_pretty(&json!({
        "study_id": study_id,
        "file_count": file_index.len(),
        "files": file_index,
    }))
    .unwrap_or_else(|_| b"{}".to_vec());
    files.insert(
        index_key.clone(),
        write_hashed_bytes(&stage.join(index_key), &index_bytes)?,
    );

    hashes.sort();

    let case_doc = json!({
        "case": case,
        "study_id": study_id,
        "version": version,
        "exported_at": chrono::Utc::now().to_rfc3339(),
        "study": study,
        "patient": rows.get(7).cloned().unwrap_or(Value::Null),
        "patient_assignments": rows.get(2).cloned().unwrap_or_else(|| json!([])),
        "owner": rows.get(8).cloned().unwrap_or(Value::Null),
        "clinic": rows.get(9).cloned().unwrap_or(Value::Null),
    });
    let reports_doc = json!({
        "analysis_reports": rows.get(10).cloned().unwrap_or_else(|| json!([])),
        "typed_report": study.get("metadata").and_then(|m| m.get("typedReport")).cloned().unwrap_or(Value::Null),
        "study_metadata_reports": study.get("metadata").and_then(|m| m.get("reports")).cloned().unwrap_or(Value::Null),
    });
    let features_doc = json!({
        "study_metadata": study.get("metadata").cloned().unwrap_or_else(|| json!({})),
        "derived_captures": rows.get(6).cloned().unwrap_or_else(|| json!([])),
    });

    for (name, data) in [
        ("case", case_doc),
        ("series", rows.get(1).cloned().unwrap_or_else(|| json!([]))),
        ("annotations", rows.get(3).cloned().unwrap_or_else(|| json!([]))),
        ("snapshots", rows.get(4).cloned().unwrap_or_else(|| json!([]))),
        ("plans", rows.get(5).cloned().unwrap_or_else(|| json!([]))),
        ("reports", reports_doc),
        ("features", features_doc),
    ] {
        let key = format!("{case}/metadata/{name}.json");
        let pretty = serde_json::to_vec_pretty(&data).unwrap_or_else(|_| data.to_string().into_bytes());
        files.insert(key.clone(), write_hashed_bytes(&stage.join(key), &pretty)?);
    }

    let id = study_id.to_string();
    let folder_name = study_drive_folder_name(rows, study_id);
    let release = json!({
        "approved": true,
        "deidentified": true,
        "folder": folder,
        "folder_name": folder_name,
        "batch": case,
        "files": files,
        "studies": { (id): { "case": case, "version": version } },
    });
    let release_bytes = serde_json::to_vec_pretty(&release).unwrap_or_else(|_| release.to_string().into_bytes());
    write_hashed_bytes(&stage.join("release.json"), &release_bytes)?;
    Ok(hashes)
}

pub(crate) struct Verified {
    _guard: tokio::sync::MutexGuard<'static, ()>,
    case: String,
    folder: String,
    version: String,
}
impl Verified {
    pub(crate) async fn recheck(
        &self,
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
        id: i64,
    ) -> Result<(), ApiError> {
        if study_version(tx, id).await? != self.version {
            return Err(blocked());
        }
        let receipt: Value = serde_json::from_slice(
            &fs::read(queue().join(format!("verified-study-{id}.json"))).map_err(|_| blocked())?,
        )
        .map_err(|_| blocked())?;
        if receipt["version"] != self.version
            || receipt["folder"] != self.folder
            || receipt["case"] != self.case
        {
            return Err(blocked());
        }
        Ok(())
    }
}

/// Stages a complete self-contained backup package (full DB metadata, annotations,
/// segmentations, snapshots, implant/nerve plans, reports, and original imaging files)
/// into the local research queue so the user's DELETE returns immediately while
/// `worker.py` uploads and verifies it to Google Drive in the background.
pub(crate) async fn queue_study_backup_for_delete(
    pool: &sqlx::PgPool,
    root: &Path,
    id: i64,
) -> Result<(), ApiError> {
    let _guard = auto_export_lock().lock().await;
    let dir = queue();
    let Ok(folder) = std::env::var("RESEARCH_DELETE_BACKUP_FOLDER_ID") else {
        return Ok(());
    };
    if folder.trim().is_empty() {
        return Ok(());
    }
    if status_at(&dir) == "offline" {
        return Err(ApiError::service_unavailable(
            "research_offline",
            "Study belum dihapus. Worker Google Drive tidak aktif.",
        ));
    }
    let mut tx = pool.begin().await?;
    let (version, rows) = study_snapshot(&mut tx, id).await?;
    tx.rollback().await?;
    let case = resolve_case_id(id);
    let job = Uuid::new_v4().simple().to_string();
    let stage = dir.join(format!("stage-{job}"));
    let ready = dir.join(format!("job-{job}"));
    let root = root.to_owned();
    tokio::task::spawn_blocking(move || {
        fs::create_dir(&stage).map_err(|_| blocked())?;
        let result = package(&stage, &root, &rows, id, &case, &version, &folder)
            .and_then(|_| fs::rename(&stage, &ready));
        if result.is_err() {
            let _ = fs::remove_dir_all(stage);
        }
        result.map_err(|_| blocked())
    })
    .await
    .map_err(|_| blocked())??;
    tracing::info!(study_id = id, job = %job, "Queued complete study backup for background Drive upload");
    Ok(())
}

pub(crate) async fn backup_study(
    pool: &sqlx::PgPool,
    root: &Path,
    id: i64,
) -> Result<Verified, ApiError> {
    let guard = auto_export_lock().lock().await;
    let dir = queue();
    let folder = std::env::var("RESEARCH_DELETE_BACKUP_FOLDER_ID").map_err(|_| blocked())?;
    if status_at(&dir) == "offline" {
        return Err(ApiError::service_unavailable(
            "research_offline",
            "Study belum dihapus. Worker Google Drive tidak aktif.",
        ));
    }
    let mut tx = pool.begin().await?;
    let (version, rows) = study_snapshot(&mut tx, id).await?;
    tx.rollback().await?;
    let case = resolve_case_id(id);
    let job = Uuid::new_v4().simple().to_string();
    let stage = dir.join(format!("stage-{job}"));
    let ready = dir.join(format!("job-{job}"));
    let done = dir.join(format!("done-{job}"));
    let source = root.to_owned();
    let original = rows.clone();
    let root = root.to_owned();
    let case_for_pkg = case.clone();
    let version_for_pkg = version.clone();
    let dest = folder.clone();
    let packaged_hashes = tokio::task::spawn_blocking(move || {
        fs::create_dir(&stage).map_err(|_| blocked())?;
        let result = package(
            &stage,
            &root,
            &rows,
            id,
            &case_for_pkg,
            &version_for_pkg,
            &dest,
        )
        .and_then(|hashes| fs::rename(&stage, &ready).map(|_| hashes));
        if result.is_err() {
            let _ = fs::remove_dir_all(stage);
        }
        result.map_err(|_| blocked())
    })
    .await
    .map_err(|_| blocked())??;
    let start = Instant::now();
    loop {
        if let Ok(result) = fs::read_to_string(&done) {
            let _ = fs::remove_file(&done);
            if result != "verified" {
                return Err(blocked());
            }
            break;
        }
        if start.elapsed() > Duration::from_secs(3600) || status_at(&dir) == "offline" {
            return Err(blocked());
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    // The database version cannot detect direct file replacements during upload.
    let hashes = tokio::task::spawn_blocking(move || -> std::io::Result<Vec<String>> {
        let mut hashes = vec![];
        for path in media(&source, &original)? {
            let mut file = fs::File::open(path)?;
            let mut digest = Sha256::new();
            std::io::copy(&mut file, &mut digest)?;
            hashes.push(format!("{:x}", digest.finalize()));
        }
        hashes.sort();
        Ok(hashes)
    })
    .await
    .map_err(|_| blocked())?
    .map_err(|_| blocked())?;
    if hashes != packaged_hashes {
        return Err(blocked());
    }
    Ok(Verified {
        _guard: guard,
        case,
        folder,
        version,
    })
}
pub async fn manual_backup(
    State(state): State<crate::AppState>,
    user: AuthenticatedUser,
    AxumPath(id): AxumPath<i64>,
) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    let pool = state.require_db()?;
    let backup = backup_study(pool, &state.config.storage_root, id).await?;
    let mut tx = pool.begin().await?;
    backup.recheck(&mut tx, id).await?;
    tx.rollback().await?;
    Ok(Json(json!({"status":"verified"})))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn geometry_excludes_identifiers_and_free_text() {
        let input = json!({"id":57,"patient_name":"sample","coordinates":[{"x":1,"label":"secret","y":2}],"email":"a","metadata":{"id":2}});
        assert_eq!(geometry(&input), json!({"coordinates":[{"x":1,"y":2}]}));
    }

    #[test]
    fn pack_files_as_zip_produces_valid_lossless_archive() {
        let tmp = std::env::temp_dir().join(format!("xcore_zip_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let f1 = tmp.join("slice1.dcm");
        let f2 = tmp.join("slice2.dcm");
        let data1 = vec![0xABu8; 700];
        let data2 = b"hello-dicom-bytes".to_vec();
        fs::write(&f1, &data1).unwrap();
        fs::write(&f2, &data2).unwrap();

        let zip_path = tmp.join("study_images.zip");
        let (digest, index) = pack_files_as_zip(
            &zip_path,
            &[
                (f1, "images/RSGM/slice1.dcm".to_string()),
                (f2, "images/RSGM/slice2.dcm".to_string()),
            ],
        )
        .unwrap();

        assert_eq!(digest.len(), 64);
        assert_eq!(index.len(), 2);
        assert_eq!(index[0]["bytes"], 700);
        assert_eq!(index[1]["bytes"], data2.len());
        let zip_bytes = fs::read(&zip_path).unwrap();
        assert_eq!(format!("{:x}", Sha256::digest(&zip_bytes)), digest);
        assert_eq!(&zip_bytes[0..4], &0x0403_4B50u32.to_le_bytes());

        // Cross-check archive integrity with system `unzip -t` if available.
        let status = std::process::Command::new("unzip")
            .arg("-tqq")
            .arg(&zip_path)
            .status();
        if let Ok(st) = status {
            assert!(st.success(), "unzip -tqq failed on generated zip");
        }

        let _ = fs::remove_dir_all(&tmp);
    }
}
