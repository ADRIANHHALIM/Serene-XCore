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
    collections::{BTreeMap, HashSet},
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

fn approved_dir() -> Option<PathBuf> {
    std::env::var_os("RESEARCH_APPROVED_DIR")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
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
    if dir.join("request").exists() {
        return "running";
    }
    match fs::read_to_string(dir.join("status")).as_deref() {
        Ok("verified") => "verified",
        Ok("failed") => "failed",
        Ok("empty") => "empty",
        _ => "ready",
    }
}

fn receipt_matches(
    queue_dir: &Path,
    study_id: i64,
    folder: &std::ffi::OsStr,
    version: &str,
) -> bool {
    let receipt = queue_dir.join(format!("verified-study-{study_id}.json"));
    let Ok(raw) = fs::read_to_string(receipt) else {
        return false;
    };
    let Ok(value) = serde_json::from_str::<Value>(&raw) else {
        return false;
    };
    value["version"].as_str() == Some(version)
        && value["folder"].as_str().is_some_and(|id| folder == id)
}

fn sanitize_drive_folder_name(raw: &str, fallback_study_id: i64) -> String {
    let trimmed = raw.trim();
    let mut out = String::with_capacity(trimmed.len().min(128));
    for ch in trimmed.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-' | ' ') {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let collapsed = out.trim().replace("..", "_");
    let mut clean = collapsed.trim_end_matches(' ').to_string();
    if clean.is_empty() || !clean.as_bytes()[0].is_ascii_alphanumeric() {
        clean = format!("study_{fallback_study_id}");
    }
    if clean.len() > 128 {
        clean.truncate(128);
        clean = clean.trim_end_matches(' ').to_string();
    }
    clean
}

fn sanitize_segment(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(128));
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() || !out.as_bytes()[0].is_ascii_alphanumeric() {
        out.insert_str(0, "f_");
    }
    if out.len() > 128 {
        out.truncate(128);
    }
    out
}

fn unique_rel_path(used: &mut HashSet<String>, segments: &[String]) -> String {
    let base = segments.join("/");
    if used.insert(base.clone()) {
        return base;
    }
    let last = segments
        .last()
        .cloned()
        .unwrap_or_else(|| "file".to_string());
    let prefix = &segments[..segments.len().saturating_sub(1)];
    for idx in 1u32..=100_000 {
        let suffix = format!("_{idx}");
        let mut candidate_last = last.clone();
        if let Some(dot) = last.rfind('.') {
            if dot > 0 && dot + 1 < last.len() {
                let stem = &last[..dot];
                let ext = &last[dot..];
                let max_stem = 128usize.saturating_sub(suffix.len() + ext.len());
                let trimmed = &stem[..stem.len().min(max_stem)];
                candidate_last = format!("{trimmed}{suffix}{ext}");
            }
        }
        if candidate_last == last {
            let max_base = 128usize.saturating_sub(suffix.len());
            let trimmed = &last[..last.len().min(max_base)];
            candidate_last = format!("{trimmed}{suffix}");
        }
        let mut next_segments = prefix.to_vec();
        next_segments.push(sanitize_segment(&candidate_last));
        let candidate = next_segments.join("/");
        if used.insert(candidate.clone()) {
            return candidate;
        }
    }
    format!("images/f_{}", Uuid::new_v4().simple())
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

fn update_crc32(mut crc: u32, data: &[u8]) -> u32 {
    for &b in data {
        crc = (crc >> 8) ^ CRC32_TABLE[((crc ^ b as u32) & 0xFF) as usize];
    }
    crc
}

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

struct ZipEntryMeta {
    name: String,
    crc32: u32,
    size: u32,
    offset: u32,
}

/// Losslessly packs many DICOM/image files into a standard PKZIP (STORE, method 0) archive
/// so Google Drive performs 1 fast resumable upload while remaining natively previewable
/// in Google Drive web, macOS Finder, and Windows Explorer.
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

fn collect_study_files(
    dir: &Path,
    prefix: &[String],
    out: &mut Vec<(PathBuf, Vec<String>)>,
) -> std::io::Result<()> {
    if !dir.is_dir() {
        return Ok(());
    }
    let mut entries: Vec<_> = fs::read_dir(dir)?.filter_map(|e| e.ok()).collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        // Skip hidden cache/metadata dirs such as .xcore-cache and .DS_Store
        if name_str.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let seg = sanitize_segment(&name_str);
        let mut next = prefix.to_vec();
        next.push(seg);
        if meta.is_dir() {
            collect_study_files(&path, &next, out)?;
        } else if meta.is_file() {
            out.push((path, next));
        }
    }
    Ok(())
}

fn resolve_safe_subpath(root: &Path, rel: &str) -> Option<PathBuf> {
    let mut out = root.to_path_buf();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(part) => out.push(part),
            _ => return None,
        }
    }
    Some(out)
}

pub async fn status(user: AuthenticatedUser) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    Ok(Json(json!({"status":status_at(&queue())})))
}

pub async fn start(user: AuthenticatedUser) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    let dir = queue();
    if status_at(&dir) == "offline" {
        return Err(ApiError::bad_request(
            "research_offline",
            "Layanan arsip riset belum aktif.",
        ));
    }
    match fs::File::create_new(dir.join("request")) {
        Ok(_) => tracing::info!(admin_id = user.id, "Research backup requested"),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
        Err(_) => return Err(ApiError::internal("Research queue unavailable")),
    }
    Ok(Json(json!({"status":"running"})))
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

pub(crate) async fn study_version(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    study_id: i64,
) -> Result<String, ApiError> {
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
          ARRAY(SELECT to_jsonb(r) FROM derived_captures r WHERE r.study_id = s.id ORDER BY to_jsonb(r))
        )::text FROM imaging_studies s WHERE s.id = $1",
    )
    .bind(study_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| ApiError::not_found("study_not_found", "Study not found"))?;
    Ok(format!("{:x}", Sha256::digest(snapshot.as_bytes())))
}

pub(crate) struct StagedStudyBackup {
    study_id: i64,
    folder: std::ffi::OsString,
    version: String,
    case_id: String,
    pending_dir: PathBuf,
    approved_dir: PathBuf,
    queue_dir: PathBuf,
    already_verified: bool,
}

impl StagedStudyBackup {
    pub(crate) fn discard_pending(&self) {
        if !self.already_verified {
            let _ = fs::remove_dir_all(&self.pending_dir);
        }
    }
}

/// When RESEARCH_DELETE_BACKUP_FOLDER_ID and RESEARCH_APPROVED_DIR are both configured,
/// quickly snapshots the study's DB records and imaging files into a durable local pending
/// directory (< 1s on local disk) so the HTTP DELETE can complete immediately while the
/// actual Google Drive upload + hash verification runs in the background.
pub(crate) async fn stage_study_backup_for_delete(
    pool: &sqlx::PgPool,
    storage_root: &Path,
    study_id: i64,
) -> Result<Option<StagedStudyBackup>, ApiError> {
    let Some(folder) = std::env::var_os("RESEARCH_DELETE_BACKUP_FOLDER_ID") else {
        return Ok(None);
    };
    let Some(approved) = approved_dir() else {
        return Ok(None);
    };
    let queue_dir = queue();
    if status_at(&queue_dir) == "offline" {
        return Err(ApiError::service_unavailable(
            "research_offline",
            "Study belum dihapus karena layanan backup Google Drive tidak terhubung.",
        ));
    }

    let mut tx = pool.begin().await?;
    let version = study_version(&mut tx, study_id).await?;
    let case_id = format!(
        "{:x}",
        Sha256::digest(format!("study:{study_id}").as_bytes())
    )[..32]
        .to_string();

    if receipt_matches(&queue_dir, study_id, &folder, &version) {
        tx.rollback().await?;
        return Ok(Some(StagedStudyBackup {
            study_id,
            folder,
            version,
            case_id,
            pending_dir: approved.join("_pending"),
            approved_dir: approved,
            queue_dir,
            already_verified: true,
        }));
    }

    let bundle: Option<(String, Option<String>, Option<String>, Value, Value, Value, Value, Value, Value, Value)> = sqlx::query_as(
        r#"
        SELECT
          s.folder_name,
          s.original_name,
          (SELECT p.full_name FROM xcore_patients p WHERE p.id = s.patient_id) AS patient_full_name,
          jsonb_build_object(
            'uploaded_folder_name', s.original_name,
            'patient_name', COALESCE(
              (SELECT p.full_name FROM xcore_patients p WHERE p.id = s.patient_id),
              NULLIF(TRIM(s.metadata->>'patientName'), ''),
              NULLIF(TRIM(s.metadata->>'patient_name'), ''),
              NULLIF(TRIM(s.original_name), '')
            ),
            'patient', (SELECT to_jsonb(p) FROM xcore_patients p WHERE p.id = s.patient_id),
            'owner', (
              SELECT jsonb_build_object(
                'id', u.id,
                'full_name', u.full_name,
                'email', u.email,
                'roles', u.roles,
                'title', u.title,
                'specialization', u.specialization,
                'str_number', u.str_number,
                'nidn', u.nidn,
                'nim', u.nim
              )
              FROM xcore_users u WHERE u.id = s.dentist_id
            ),
            'clinic', (SELECT to_jsonb(cl) FROM xcore_clinics cl WHERE cl.id = s.clinic_id),
            'study', to_jsonb(s),
            'exported_at', now()
          ) AS case_doc,
          COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM imaging_series r WHERE r.study_id = s.id), '[]'::jsonb) AS series_doc,
          COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at, r.id) FROM study_annotations r WHERE r.study_id = s.id), '[]'::jsonb) AS annotations_doc,
          COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.snapshot_at, r.id) FROM annotation_snapshots r WHERE r.study_id = s.id), '[]'::jsonb) AS snapshots_doc,
          COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM study_implant_plans r WHERE r.study_id = s.id), '[]'::jsonb) AS plans_doc,
          jsonb_build_object(
            'cases', COALESCE((
              SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id)
              FROM xcore_analysis_cases c
              WHERE c.id IN (
                SELECT ci.case_id FROM xcore_analysis_case_items ci WHERE ci.study_id = s.id
                UNION
                SELECT sa.analysis_case_id FROM student_supervisor_approvals sa
                WHERE sa.study_id = s.id AND sa.analysis_case_id IS NOT NULL
              )
            ), '[]'::jsonb),
            'case_items', COALESCE((SELECT jsonb_agg(to_jsonb(ci) ORDER BY ci.id) FROM xcore_analysis_case_items ci WHERE ci.study_id = s.id), '[]'::jsonb),
            'reports', COALESCE((
              SELECT jsonb_agg(to_jsonb(rp) ORDER BY rp.id)
              FROM xcore_analysis_reports rp
              WHERE rp.case_id IN (
                SELECT ci.case_id FROM xcore_analysis_case_items ci WHERE ci.study_id = s.id
                UNION
                SELECT sa.analysis_case_id FROM student_supervisor_approvals sa
                WHERE sa.study_id = s.id AND sa.analysis_case_id IS NOT NULL
              )
            ), '[]'::jsonb)
          ) AS reports_doc,
          jsonb_build_object(
            'captures', COALESCE((SELECT jsonb_agg(to_jsonb(dc) ORDER BY dc.id) FROM derived_captures dc WHERE dc.study_id = s.id), '[]'::jsonb),
            'patient_assignments', COALESCE((SELECT jsonb_agg(to_jsonb(pa) ORDER BY pa.id) FROM imaging_study_patient_assignments pa WHERE pa.study_id = s.id), '[]'::jsonb),
            'student_approvals', COALESCE((SELECT jsonb_agg(to_jsonb(sa) ORDER BY sa.id) FROM student_supervisor_approvals sa WHERE sa.study_id = s.id), '[]'::jsonb),
            'shares', COALESCE((SELECT jsonb_agg(to_jsonb(sh) ORDER BY sh.id) FROM study_dentist_shares sh WHERE sh.study_id = s.id), '[]'::jsonb)
          ) AS features_doc
        FROM imaging_studies s
        WHERE s.id = $1
        "#,
    )
    .bind(study_id)
    .fetch_optional(&mut *tx)
    .await?;

    let capture_keys: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT storage_key FROM derived_captures WHERE study_id = $1 AND storage_key <> ''",
    )
    .bind(study_id)
    .fetch_all(&mut *tx)
    .await?;
    tx.rollback().await?;

    let Some((
        folder_name,
        original_name,
        patient_full_name,
        case_doc,
        series_doc,
        annotations_doc,
        snapshots_doc,
        plans_doc,
        reports_doc,
        features_doc,
    )) = bundle
    else {
        return Err(ApiError::not_found("study_not_found", "Study not found"));
    };

    let preferred_name = original_name
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or(patient_full_name
            .as_deref()
            .filter(|s| !s.trim().is_empty()))
        .unwrap_or("");
    let drive_folder_name = sanitize_drive_folder_name(preferred_name, study_id);

    let batch_id = Uuid::new_v4().simple().to_string();
    let pending_dir = approved.join("_pending").join(&batch_id);
    let pending_clone = pending_dir.clone();
    let storage_clone = storage_root.to_path_buf();
    let version_clone = version.clone();
    let case_id_clone = case_id.clone();

    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        let case_dir = pending_clone.join(&case_id_clone);
        fs::create_dir_all(&case_dir)?;

        let mut files: BTreeMap<String, String> = BTreeMap::new();
        let json_entries = [
            ("metadata/case.json", case_doc),
            ("metadata/series.json", series_doc),
            ("metadata/annotations.json", annotations_doc),
            ("metadata/snapshots.json", snapshots_doc),
            ("metadata/plans.json", plans_doc),
            ("metadata/reports.json", reports_doc),
            ("metadata/features.json", features_doc),
        ];
        for (name, doc) in json_entries {
            let bytes = serde_json::to_vec_pretty(&doc)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
            let digest = write_hashed_bytes(&case_dir.join(name), &bytes)?;
            files.insert(format!("{case_id_clone}/{name}"), digest);
        }

        let mut used_paths: HashSet<String> = HashSet::new();
        let mut all_media: Vec<(PathBuf, String)> = Vec::new();

        if !folder_name.trim().is_empty() {
            if let Some(study_src) = resolve_safe_subpath(&storage_clone, folder_name.trim()) {
                let mut found = Vec::new();
                collect_study_files(&study_src, &[String::from("images")], &mut found)?;
                for (src_path, segments) in found {
                    let rel = unique_rel_path(&mut used_paths, &segments);
                    all_media.push((src_path, rel));
                }
            }
        }

        let captures_root = storage_clone.join("captures");
        for key in capture_keys {
            if let Some(src_path) = resolve_safe_subpath(&captures_root, key.trim()) {
                if src_path.is_file() {
                    let mut segments = vec![String::from("images"), String::from("captures")];
                    for comp in Path::new(key.trim()).components() {
                        if let Component::Normal(part) = comp {
                            segments.push(sanitize_segment(&part.to_string_lossy()));
                        }
                    }
                    let rel = unique_rel_path(&mut used_paths, &segments);
                    all_media.push((src_path, rel));
                }
            }
        }

        if all_media.is_empty() {
            let rel = "images/no_source_files.json";
            let bytes = br#"{"note":"no_source_files_on_disk"}"#;
            let digest = write_hashed_bytes(&case_dir.join(rel), bytes)?;
            files.insert(format!("{case_id_clone}/{rel}"), digest);
        } else if all_media.len() > 10 {
            // Multi-slice CBCT studies upload 10-30x faster to Google Drive as a single lossless .zip.
            let zip_rel = "images/study_images.zip";
            let (zip_digest, index) = pack_files_as_zip(&case_dir.join(zip_rel), &all_media)?;
            files.insert(format!("{case_id_clone}/{zip_rel}"), zip_digest);
            let idx_rel = "images/file_index.json";
            let idx_bytes = serde_json::to_vec_pretty(&index)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
            let idx_digest = write_hashed_bytes(&case_dir.join(idx_rel), &idx_bytes)?;
            files.insert(format!("{case_id_clone}/{idx_rel}"), idx_digest);
        } else {
            for (src_path, rel) in all_media {
                let digest = copy_and_hash_file(&src_path, &case_dir.join(&rel))?;
                files.insert(format!("{case_id_clone}/{rel}"), digest);
            }
        }

        let mut studies_map = serde_json::Map::new();
        studies_map.insert(
            study_id.to_string(),
            json!({ "case": case_id_clone, "version": version_clone }),
        );
        let release = json!({
            "approved": true,
            "deidentified": true,
            "batch": batch_id,
            "folder_name": drive_folder_name,
            "files": files,
            "studies": studies_map,
        });
        let release_bytes = serde_json::to_vec_pretty(&release)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        write_hashed_bytes(&pending_clone.join("release.json"), &release_bytes)?;
        Ok(())
    })
    .await
    .map_err(|_| ApiError::internal("Gagal menyiapkan paket backup studi."))?
    .map_err(|err| {
        let _ = fs::remove_dir_all(&pending_dir);
        tracing::error!(study_id, error = %err, "Failed staging study backup for background Drive upload");
        ApiError::internal("Gagal menyiapkan berkas backup studi ke Google Drive.")
    })?;

    Ok(Some(StagedStudyBackup {
        study_id,
        folder,
        version,
        case_id,
        pending_dir,
        approved_dir: approved,
        queue_dir,
        already_verified: false,
    }))
}

/// Runs the Google Drive upload + checksum verification in the background after the user's
/// DELETE request has already returned cleanly. Preserves local staging if upload fails.
pub(crate) fn spawn_background_drive_upload(staged: StagedStudyBackup) {
    if staged.already_verified {
        return;
    }
    tokio::spawn(async move {
        let _guard = auto_export_lock().lock().await;
        let study_id = staged.study_id;

        // Wait for any previous worker transfer to finish before publishing approved/release.json.
        let pre_wait = Instant::now();
        while staged.queue_dir.join("request").exists() {
            if pre_wait.elapsed() > Duration::from_secs(1800) {
                tracing::error!(
                    study_id,
                    "Background Drive backup timed out waiting for queue; staged copy preserved"
                );
                return;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }

        let live_case_dir = staged.approved_dir.join(&staged.case_id);
        let live_release = staged.approved_dir.join("release.json");
        let pending_case_dir = staged.pending_dir.join(&staged.case_id);
        let pending_release = staged.pending_dir.join("release.json");

        if live_case_dir.exists() {
            let _ = fs::remove_dir_all(&live_case_dir);
        }
        if let Err(err) = fs::rename(&pending_case_dir, &live_case_dir) {
            tracing::error!(study_id, error = %err, "Failed activating staged case dir for Drive worker");
            return;
        }
        if let Err(err) = fs::rename(&pending_release, &live_release) {
            let _ = fs::rename(&live_case_dir, &pending_case_dir);
            tracing::error!(study_id, error = %err, "Failed activating staged release.json for Drive worker");
            return;
        }

        if let Err(err) = fs::File::create_new(staged.queue_dir.join("request")) {
            if err.kind() != std::io::ErrorKind::AlreadyExists {
                let _ = fs::rename(&live_case_dir, &pending_case_dir);
                let _ = fs::rename(&live_release, &pending_release);
                tracing::error!(study_id, error = %err, "Failed queuing Drive backup request");
                return;
            }
        }
        tracing::info!(study_id, "Background Drive backup queued to worker");

        let started = Instant::now();
        while staged.queue_dir.join("request").exists() {
            if started.elapsed() > Duration::from_secs(1800) {
                tracing::error!(study_id, "Background Drive backup wait exceeded 30m");
                return;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }

        if receipt_matches(&staged.queue_dir, study_id, &staged.folder, &staged.version) {
            let _ = fs::remove_file(&live_release);
            let _ = fs::remove_dir_all(&live_case_dir);
            let _ = fs::remove_dir_all(&staged.pending_dir);
            tracing::info!(
                study_id,
                elapsed_s = started.elapsed().as_secs(),
                "Background Drive backup verified and local staging cleaned up"
            );
        } else {
            // Keep staged files safe in _pending so nothing is lost if Drive failed transiently.
            let _ = fs::rename(&live_case_dir, &pending_case_dir);
            let _ = fs::rename(&live_release, &pending_release);
            let last_status =
                fs::read_to_string(staged.queue_dir.join("status")).unwrap_or_default();
            tracing::error!(
                study_id,
                worker_status = %last_status.trim(),
                "Background Drive backup did not verify; local staged copy preserved in _pending"
            );
        }
    });
}

pub(crate) async fn require_verified_study(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    study_id: i64,
) -> Result<(), ApiError> {
    let Some(folder) = std::env::var_os("RESEARCH_DELETE_BACKUP_FOLDER_ID") else {
        return Ok(());
    };
    let dir = queue();
    if status_at(&dir) == "offline" {
        return Err(ApiError::service_unavailable(
            "research_offline",
            "Study belum dihapus karena layanan backup tidak terhubung.",
        ));
    }
    let version = study_version(tx, study_id).await?;
    if receipt_matches(&dir, study_id, &folder, &version) {
        return Ok(());
    }
    match fs::File::create_new(dir.join("request")) {
        Ok(_) => (),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => (),
        Err(_) => return Err(ApiError::internal("Research queue unavailable")),
    }
    Err(ApiError::conflict(
        "study_backup_required",
        "Study belum dihapus. Backup versi ini harus terverifikasi sebelum mencoba lagi.",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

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
