use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::{Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use crate::admin_registrations::require_platform_admin;
use crate::admin_users::{resolve_primary_role, PaginationMeta};
use crate::auth::AuthenticatedUser;
use crate::config::volume_cache_max_bytes;
use crate::error::ApiError;
use crate::AppState;

const PHYSICAL_SCAN_CACHE_TTL: Duration = Duration::from_secs(60);
const PHYSICAL_SCAN_MIN_COOLDOWN: Duration = Duration::from_secs(10);
const MAX_SCAN_ENTRIES: usize = 250_000;

#[derive(Debug, Clone)]
struct CachedPhysicalScan {
    root: PathBuf,
    captured_instant: Instant,
    snapshot: PhysicalStorageOverview,
}

static PHYSICAL_SCAN_CACHE: OnceLock<Mutex<Option<CachedPhysicalScan>>> = OnceLock::new();

#[derive(Debug, Deserialize)]
pub struct StorageSummaryQuery {
    #[serde(default)]
    pub refresh: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct ListAdminStorageUsersQuery {
    #[serde(default)]
    pub q: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub plan_code: Option<String>,
    #[serde(default)]
    pub quota_state: Option<String>,
    #[serde(default)]
    pub sort_by: Option<String>,
    #[serde(default)]
    pub sort_dir: Option<String>,
    #[serde(default)]
    pub page: Option<i64>,
    #[serde(default)]
    pub page_size: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StoragePlanView {
    pub code: String,
    pub name: String,
    pub storage_limit_bytes: i64,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct LogicalStorageSummary {
    pub total_allocated_quota_bytes: i64,
    pub total_used_quota_bytes: i64,
    pub total_remaining_quota_bytes: i64,
    pub overall_quota_utilization_percent: f64,
    pub accounts_with_quota: i64,
    pub accounts_nearing_quota: i64,
    pub accounts_exceeding_quota: i64,
    pub derived_capture_count: i64,
    pub derived_capture_unique_blobs: i64,
    pub derived_capture_logical_bytes: i64,
    pub derived_capture_unique_physical_bytes: i64,
    pub plans: Vec<StoragePlanView>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PhysicalStorageOverview {
    pub storage_root_available: bool,
    pub scanned_at: DateTime<Utc>,
    pub from_cache: bool,
    pub scan_truncated: bool,
    pub filesystem_total_bytes: Option<u64>,
    pub filesystem_used_bytes: Option<u64>,
    pub filesystem_available_bytes: Option<u64>,
    pub storage_root_total_bytes: u64,
    pub imaging_original_bytes: u64,
    pub volume_cache_bytes: u64,
    pub volume_cache_file_count: u64,
    pub volume_cache_budget_bytes: Option<u64>,
    pub derived_captures_physical_bytes: u64,
    pub analysis_reports_bytes: u64,
    pub other_storage_root_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStorageSummaryResponse {
    pub generated_at: DateTime<Utc>,
    pub logical: LogicalStorageSummary,
    pub physical: PhysicalStorageOverview,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStorageUserRow {
    pub user_id: i64,
    pub full_name: String,
    pub email: String,
    pub primary_role: String,
    pub plan_code: String,
    pub plan_name: String,
    pub allocated_bytes: i64,
    pub used_bytes: i64,
    pub remaining_bytes: i64,
    pub usage_percent: f64,
    pub is_nearing_quota: bool,
    pub is_exceeding_quota: bool,
    pub study_count: i64,
    pub capture_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ListAdminStorageUsersResponse {
    pub users: Vec<AdminStorageUserRow>,
    pub pagination: PaginationMeta,
}

#[derive(Debug, Clone, Serialize)]
pub struct StorageByRoleItem {
    pub role: String,
    pub user_count: i64,
    pub allocated_bytes: i64,
    pub used_bytes: i64,
    pub study_count: i64,
    pub capture_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct StorageByPlanItem {
    pub plan_code: String,
    pub plan_name: String,
    pub configured_limit_bytes: i64,
    pub user_count: i64,
    pub allocated_bytes: i64,
    pub used_bytes: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStorageBreakdownResponse {
    pub by_role: Vec<StorageByRoleItem>,
    pub by_plan: Vec<StorageByPlanItem>,
    pub top_consumers: Vec<AdminStorageUserRow>,
    pub nearing_quota_accounts: Vec<AdminStorageUserRow>,
    pub exceeding_quota_accounts: Vec<AdminStorageUserRow>,
}

#[derive(Debug, FromRow)]
struct LogicalAggRow {
    total_allocated_quota_bytes: i64,
    total_used_quota_bytes: i64,
    accounts_with_quota: i64,
    accounts_nearing_quota: i64,
    accounts_exceeding_quota: i64,
    derived_capture_count: i64,
    derived_capture_unique_blobs: i64,
    derived_capture_logical_bytes: i64,
    derived_capture_unique_physical_bytes: i64,
}

#[derive(Debug, FromRow)]
struct PlanDbRow {
    code: String,
    name: String,
    storage_limit_bytes: i64,
    is_active: bool,
}

#[derive(Debug, FromRow)]
struct StorageUserDbRow {
    user_id: i64,
    full_name: String,
    email: String,
    roles: Vec<String>,
    plan_code: String,
    plan_name: String,
    allocated_bytes: i64,
    used_bytes: i64,
    usage_percent: f64,
    study_count: i64,
    capture_count: i64,
    total_filtered: i64,
}

#[derive(Debug, FromRow)]
struct RoleBreakdownDbRow {
    role: String,
    user_count: i64,
    allocated_bytes: i64,
    used_bytes: i64,
    study_count: i64,
    capture_count: i64,
}

#[derive(Debug, FromRow)]
struct PlanBreakdownDbRow {
    plan_code: String,
    plan_name: String,
    configured_limit_bytes: i64,
    user_count: i64,
    allocated_bytes: i64,
    used_bytes: i64,
}

fn is_volume_cache_file(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    lower.ends_with(".vti")
        || (lower.starts_with("volume_")
            && (lower.ends_with(".raw")
                || lower.ends_with(".meta.json")
                || lower.ends_with(".vti")))
}

#[cfg(windows)]
fn query_filesystem_space(path: &Path) -> Option<(u64, u64, u64)> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            lp_directory_name: *const u16,
            lp_free_bytes_available_to_caller: *mut u64,
            lp_total_number_of_bytes: *mut u64,
            lp_total_number_of_free_bytes: *mut u64,
        ) -> i32;
    }

    let check_path = if path.exists() {
        path.to_path_buf()
    } else {
        path.parent()
            .filter(|p| p.exists())
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."))
    };
    let canonical = std::fs::canonicalize(&check_path).unwrap_or(check_path);
    let wide: Vec<u16> = canonical
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut avail: u64 = 0;
    let mut total: u64 = 0;
    let mut free: u64 = 0;
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, &mut total, &mut free) };
    if ok != 0 && total > 0 {
        let used = total.saturating_sub(avail);
        Some((total, used, avail))
    } else {
        None
    }
}

#[cfg(not(windows))]
fn query_filesystem_space(path: &Path) -> Option<(u64, u64, u64)> {
    let check_path = if path.exists() {
        path.to_path_buf()
    } else {
        path.parent()
            .filter(|p| p.exists())
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."))
    };
    let output = std::process::Command::new("df")
        .arg("-Pk")
        .arg(&check_path)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text.lines().nth(1)?;
    let cols: Vec<&str> = line.split_whitespace().collect();
    if cols.len() < 4 {
        return None;
    }
    let total_kb = cols[1].parse::<u64>().ok()?;
    let used_kb = cols[2].parse::<u64>().ok()?;
    let avail_kb = cols[3].parse::<u64>().ok()?;
    Some((
        total_kb.saturating_mul(1024),
        used_kb.saturating_mul(1024),
        avail_kb.saturating_mul(1024),
    ))
}

pub fn scan_physical_storage_sync(storage_root: &Path) -> PhysicalStorageOverview {
    let scanned_at = Utc::now();
    let budget = volume_cache_max_bytes();
    let fs_space = query_filesystem_space(storage_root);

    if !storage_root.exists() {
        return PhysicalStorageOverview {
            storage_root_available: false,
            scanned_at,
            from_cache: false,
            scan_truncated: false,
            filesystem_total_bytes: fs_space.map(|(t, _, _)| t),
            filesystem_used_bytes: fs_space.map(|(_, u, _)| u),
            filesystem_available_bytes: fs_space.map(|(_, _, a)| a),
            storage_root_total_bytes: 0,
            imaging_original_bytes: 0,
            volume_cache_bytes: 0,
            volume_cache_file_count: 0,
            volume_cache_budget_bytes: budget,
            derived_captures_physical_bytes: 0,
            analysis_reports_bytes: 0,
            other_storage_root_bytes: 0,
        };
    }

    let mut imaging_original_bytes = 0u64;
    let mut volume_cache_bytes = 0u64;
    let mut volume_cache_file_count = 0u64;
    let mut derived_captures_physical_bytes = 0u64;
    let mut analysis_reports_bytes = 0u64;
    let mut other_storage_root_bytes = 0u64;
    let mut seen_entries = 0usize;
    let mut scan_truncated = false;

    for entry in walkdir::WalkDir::new(storage_root).into_iter().flatten() {
        seen_entries += 1;
        if seen_entries > MAX_SCAN_ENTRIES {
            scan_truncated = true;
            break;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let len = meta.len();
        let Ok(rel) = entry.path().strip_prefix(storage_root) else {
            continue;
        };
        let mut comps = rel.components();
        let top = comps
            .next()
            .map(|c| c.as_os_str().to_string_lossy().to_string())
            .unwrap_or_default();
        let file_name = entry
            .path()
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();

        if top == "captures" {
            derived_captures_physical_bytes = derived_captures_physical_bytes.saturating_add(len);
        } else if top == "analysis-reports" {
            analysis_reports_bytes = analysis_reports_bytes.saturating_add(len);
        } else if rel.components().count() == 1 {
            if is_volume_cache_file(&file_name) {
                volume_cache_bytes = volume_cache_bytes.saturating_add(len);
                volume_cache_file_count += 1;
            } else {
                other_storage_root_bytes = other_storage_root_bytes.saturating_add(len);
            }
        } else if is_volume_cache_file(&file_name) {
            volume_cache_bytes = volume_cache_bytes.saturating_add(len);
            volume_cache_file_count += 1;
        } else {
            imaging_original_bytes = imaging_original_bytes.saturating_add(len);
        }
    }

    let storage_root_total_bytes = imaging_original_bytes
        .saturating_add(volume_cache_bytes)
        .saturating_add(derived_captures_physical_bytes)
        .saturating_add(analysis_reports_bytes)
        .saturating_add(other_storage_root_bytes);

    PhysicalStorageOverview {
        storage_root_available: true,
        scanned_at,
        from_cache: false,
        scan_truncated,
        filesystem_total_bytes: fs_space.map(|(t, _, _)| t),
        filesystem_used_bytes: fs_space.map(|(_, u, _)| u),
        filesystem_available_bytes: fs_space.map(|(_, _, a)| a),
        storage_root_total_bytes,
        imaging_original_bytes,
        volume_cache_bytes,
        volume_cache_file_count,
        volume_cache_budget_bytes: budget,
        derived_captures_physical_bytes,
        analysis_reports_bytes,
        other_storage_root_bytes,
    }
}

pub async fn get_cached_physical_storage(
    storage_root: PathBuf,
    force_refresh: bool,
) -> PhysicalStorageOverview {
    let cache = PHYSICAL_SCAN_CACHE.get_or_init(|| Mutex::new(None));
    {
        if let Ok(guard) = cache.lock() {
            if let Some(cached) = guard.as_ref() {
                if cached.root == storage_root {
                    let age = cached.captured_instant.elapsed();
                    let within_ttl = if force_refresh {
                        age < PHYSICAL_SCAN_MIN_COOLDOWN
                    } else {
                        age < PHYSICAL_SCAN_CACHE_TTL
                    };
                    if within_ttl {
                        let mut snap = cached.snapshot.clone();
                        snap.from_cache = true;
                        return snap;
                    }
                }
            }
        }
    }

    let root_for_task = storage_root.clone();
    let fresh = tokio::task::spawn_blocking(move || scan_physical_storage_sync(&root_for_task))
        .await
        .unwrap_or_else(|_| PhysicalStorageOverview {
            storage_root_available: false,
            scanned_at: Utc::now(),
            from_cache: false,
            scan_truncated: false,
            filesystem_total_bytes: None,
            filesystem_used_bytes: None,
            filesystem_available_bytes: None,
            storage_root_total_bytes: 0,
            imaging_original_bytes: 0,
            volume_cache_bytes: 0,
            volume_cache_file_count: 0,
            volume_cache_budget_bytes: volume_cache_max_bytes(),
            derived_captures_physical_bytes: 0,
            analysis_reports_bytes: 0,
            other_storage_root_bytes: 0,
        });

    if let Ok(mut guard) = cache.lock() {
        *guard = Some(CachedPhysicalScan {
            root: storage_root,
            captured_instant: Instant::now(),
            snapshot: fresh.clone(),
        });
    }
    fresh
}

pub(crate) fn is_nearing_quota(used: i64, limit: i64) -> bool {
    limit > 0 && used <= limit && i128::from(used) * 5 >= i128::from(limit) * 4
}

fn map_storage_user_row(row: StorageUserDbRow) -> AdminStorageUserRow {
    let remaining_bytes = (row.allocated_bytes - row.used_bytes).max(0);
    let is_exceeding_quota = row.allocated_bytes > 0 && row.used_bytes > row.allocated_bytes;
    let is_nearing_quota = is_nearing_quota(row.used_bytes, row.allocated_bytes);
    AdminStorageUserRow {
        user_id: row.user_id,
        full_name: row.full_name,
        email: row.email,
        primary_role: resolve_primary_role(&row.roles),
        plan_code: row.plan_code,
        plan_name: row.plan_name,
        allocated_bytes: row.allocated_bytes,
        used_bytes: row.used_bytes,
        remaining_bytes,
        usage_percent: row.usage_percent,
        is_nearing_quota,
        is_exceeding_quota,
        study_count: row.study_count,
        capture_count: row.capture_count,
    }
}

pub fn resolve_storage_user_sort(
    sort_by: Option<&str>,
    sort_dir: Option<&str>,
) -> Result<&'static str, ApiError> {
    let field = sort_by
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("used_bytes");
    let dir = sort_dir
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("desc");
    let is_asc = match dir {
        "asc" => true,
        "desc" => false,
        _ => {
            return Err(ApiError::bad_request(
                "invalid_sort_dir",
                "Parameter sort_dir harus asc atau desc.",
            ))
        }
    };
    match (field, is_asc) {
        ("used_bytes", true) => Ok("used_bytes ASC, user_id ASC"),
        ("used_bytes", false) => Ok("used_bytes DESC, user_id DESC"),
        ("usage_percent", true) => Ok("usage_percent ASC, user_id ASC"),
        ("usage_percent", false) => Ok("usage_percent DESC, user_id DESC"),
        ("allocated_bytes", true) => Ok("allocated_bytes ASC, user_id ASC"),
        ("allocated_bytes", false) => Ok("allocated_bytes DESC, user_id DESC"),
        ("study_count", true) => Ok("study_count ASC, user_id ASC"),
        ("study_count", false) => Ok("study_count DESC, user_id DESC"),
        ("capture_count", true) => Ok("capture_count ASC, user_id ASC"),
        ("capture_count", false) => Ok("capture_count DESC, user_id DESC"),
        _ => Err(ApiError::bad_request(
            "invalid_sort_by",
            "Parameter sort_by tidak didukung.",
        )),
    }
}

pub async fn get_admin_storage_summary(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<StorageSummaryQuery>,
) -> Result<Json<AdminStorageSummaryResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let agg = sqlx::query_as::<_, LogicalAggRow>(
        r#"
        SELECT
          COALESCE(q_agg.total_limit, 0)::BIGINT AS total_allocated_quota_bytes,
          COALESCE(q_agg.total_usage, 0)::BIGINT AS total_used_quota_bytes,
          COALESCE(q_agg.accounts_with_quota, 0)::BIGINT AS accounts_with_quota,
          COALESCE(q_agg.accounts_nearing_quota, 0)::BIGINT AS accounts_nearing_quota,
          COALESCE(q_agg.accounts_exceeding_quota, 0)::BIGINT AS accounts_exceeding_quota,
          COALESCE(c_agg.capture_count, 0)::BIGINT AS derived_capture_count,
          COALESCE(c_uniq.unique_blobs, 0)::BIGINT AS derived_capture_unique_blobs,
          COALESCE(c_agg.logical_bytes, 0)::BIGINT AS derived_capture_logical_bytes,
          COALESCE(c_uniq.unique_physical_bytes, 0)::BIGINT AS derived_capture_unique_physical_bytes
        FROM (
          SELECT
            COALESCE(SUM(q.storage_limit), 0)::BIGINT AS total_limit,
            COALESCE(SUM(q.storage_usage), 0)::BIGINT AS total_usage,
            COUNT(*)::BIGINT AS accounts_with_quota,
            COUNT(*) FILTER (
              WHERE q.storage_limit > 0
                AND q.storage_usage <= q.storage_limit
                AND q.storage_usage >= q.storage_limit * 0.80
            )::BIGINT AS accounts_nearing_quota,
            COUNT(*) FILTER (
              WHERE q.storage_limit > 0
                AND q.storage_usage > q.storage_limit
            )::BIGINT AS accounts_exceeding_quota
          FROM xcore_storage_quotas q
          INNER JOIN xcore_users u ON u.id = q.user_id
          WHERE NOT ('platform_admin' = ANY(u.roles))
            AND lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
        ) q_agg,
        (
          SELECT
            COUNT(*)::BIGINT AS capture_count,
            COALESCE(SUM(c.byte_size), 0)::BIGINT AS logical_bytes
          FROM derived_captures c
          INNER JOIN xcore_users u ON u.id = c.dentist_id
          WHERE lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
        ) c_agg,
        (
          SELECT
            COUNT(*)::BIGINT AS unique_blobs,
            COALESCE(SUM(blob_bytes), 0)::BIGINT AS unique_physical_bytes
          FROM (
            SELECT c.storage_key, MAX(c.byte_size)::BIGINT AS blob_bytes
            FROM derived_captures c
            INNER JOIN xcore_users u ON u.id = c.dentist_id
            WHERE lower(u.email) NOT LIKE '%@xcore.test'
              AND lower(u.email) NOT LIKE '%@example.%'
            GROUP BY c.storage_key
          ) dedup
        ) c_uniq
        "#,
    )
    .fetch_one(pool)
    .await?;

    let plan_rows = sqlx::query_as::<_, PlanDbRow>(
        r#"
        SELECT code, name, storage_limit_bytes, is_active
        FROM xcore_storage_plans
        ORDER BY storage_limit_bytes ASC, code ASC
        "#,
    )
    .fetch_all(pool)
    .await?;

    let remaining = (agg.total_allocated_quota_bytes - agg.total_used_quota_bytes).max(0);
    let util_pct = if agg.total_allocated_quota_bytes > 0 {
        ((agg.total_used_quota_bytes as f64 / agg.total_allocated_quota_bytes as f64) * 10000.0)
            .round()
            / 100.0
    } else {
        0.0
    };

    let physical = get_cached_physical_storage(
        state.config.storage_root.clone(),
        query.refresh.unwrap_or(false),
    )
    .await;

    Ok(Json(AdminStorageSummaryResponse {
        generated_at: Utc::now(),
        logical: LogicalStorageSummary {
            total_allocated_quota_bytes: agg.total_allocated_quota_bytes,
            total_used_quota_bytes: agg.total_used_quota_bytes,
            total_remaining_quota_bytes: remaining,
            overall_quota_utilization_percent: util_pct,
            accounts_with_quota: agg.accounts_with_quota,
            accounts_nearing_quota: agg.accounts_nearing_quota,
            accounts_exceeding_quota: agg.accounts_exceeding_quota,
            derived_capture_count: agg.derived_capture_count,
            derived_capture_unique_blobs: agg.derived_capture_unique_blobs,
            derived_capture_logical_bytes: agg.derived_capture_logical_bytes,
            derived_capture_unique_physical_bytes: agg.derived_capture_unique_physical_bytes,
            plans: plan_rows
                .into_iter()
                .map(|p| StoragePlanView {
                    code: p.code,
                    name: p.name,
                    storage_limit_bytes: p.storage_limit_bytes,
                    is_active: p.is_active,
                })
                .collect(),
        },
        physical,
    }))
}

pub async fn list_admin_storage_users(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<ListAdminStorageUsersQuery>,
) -> Result<Json<ListAdminStorageUsersResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let role_filter = match query
        .role
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some("dentist") => Some("dentist"),
        Some("student") => Some("student"),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_role_filter",
                "Filter role harus dentist, student, atau all.",
            ))
        }
    };

    let plan_filter = query
        .plan_code
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all");

    let quota_state = match query
        .quota_state
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some("nearing") => Some("nearing"),
        Some("exceeding") => Some("exceeding"),
        Some("normal") => Some("normal"),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_quota_state",
                "Filter quota_state harus nearing, exceeding, normal, atau all.",
            ))
        }
    };

    let search_pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let (page, page_size, offset) = crate::admin_monitoring::pagination(query.page, query.page_size);
    let order_by = resolve_storage_user_sort(query.sort_by.as_deref(), query.sort_dir.as_deref())?;

    let sql = format!(
        r#"
        WITH free_plan AS (
          SELECT code, name, storage_limit_bytes
          FROM xcore_storage_plans
          WHERE code = 'free'
          LIMIT 1
        ),
        base AS (
          SELECT
            u.id AS user_id,
            u.full_name,
            u.email,
            u.roles,
            COALESCE(q.plan_code, fp.code, 'free') AS plan_code,
            COALESCE(p.name, fp.name, 'Free') AS plan_name,
            COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240)::BIGINT AS allocated_bytes,
            COALESCE(q.storage_usage, 0)::BIGINT AS used_bytes,
            CASE
              WHEN COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240) > 0 THEN
                ROUND(
                  (COALESCE(q.storage_usage, 0)::NUMERIC
                    / COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240)::NUMERIC) * 100.0,
                  2
                )::DOUBLE PRECISION
              ELSE 0.0
            END AS usage_percent,
            COALESCE(st.study_count, 0)::BIGINT AS study_count,
            COALESCE(cap.capture_count, 0)::BIGINT AS capture_count
          FROM xcore_users u
          LEFT JOIN free_plan fp ON TRUE
          LEFT JOIN xcore_storage_quotas q ON q.user_id = u.id
          LEFT JOIN xcore_storage_plans p ON p.code = q.plan_code
          LEFT JOIN LATERAL (
            SELECT COUNT(*)::BIGINT AS study_count
            FROM imaging_studies s
            WHERE s.dentist_id = u.id
          ) st ON TRUE
          LEFT JOIN (
            SELECT dentist_id, COUNT(*) AS capture_count
            FROM derived_captures
            GROUP BY dentist_id
          ) cap ON cap.dentist_id = u.id
          WHERE NOT ('platform_admin' = ANY(u.roles))
            AND lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
        ),
        filtered AS (
          SELECT *
          FROM base
          WHERE (
            $1::TEXT IS NULL
            OR ($1 = 'student' AND 'student' = ANY(roles))
            OR ($1 = 'dentist' AND 'dentist' = ANY(roles) AND NOT ('student' = ANY(roles)))
          )
          AND ($2::TEXT IS NULL OR plan_code = $2)
          AND (
            $3::TEXT IS NULL
            OR ($3 = 'exceeding' AND allocated_bytes > 0 AND used_bytes > allocated_bytes)
            OR ($3 = 'nearing' AND allocated_bytes > 0 AND used_bytes <= allocated_bytes AND used_bytes >= allocated_bytes * 0.80)
            OR ($3 = 'normal' AND (allocated_bytes <= 0 OR used_bytes < allocated_bytes * 0.80))
          )
          AND (
            $4::TEXT IS NULL
            OR lower(full_name) LIKE $4
            OR lower(email) LIKE $4
          )
        )
        SELECT
          filtered.*,
          COUNT(*) OVER()::BIGINT AS total_filtered
        FROM filtered
        ORDER BY {order_by}
        LIMIT $5 OFFSET $6
        "#
    );

    let fetch = |limit, start| {
        sqlx::query_as::<_, StorageUserDbRow>(&sql)
            .bind(role_filter)
            .bind(plan_filter)
            .bind(quota_state)
            .bind(search_pattern.as_deref())
            .bind(limit)
            .bind(start)
            .fetch_all(pool)
    };
    let (rows, total_items) =
        crate::admin_monitoring::fetch_page(page_size, offset, fetch, |row| row.total_filtered)
            .await?;

    let total_pages = if total_items == 0 {
        1
    } else {
        (total_items + page_size - 1) / page_size
    };

    Ok(Json(ListAdminStorageUsersResponse {
        users: rows.into_iter().map(map_storage_user_row).collect(),
        pagination: PaginationMeta {
            page,
            page_size,
            total_items,
            total_pages,
        },
    }))
}

pub async fn get_admin_storage_breakdown(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
) -> Result<Json<AdminStorageBreakdownResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let by_role = sqlx::query_as::<_, RoleBreakdownDbRow>(
        r#"
        WITH free_plan AS (
          SELECT storage_limit_bytes FROM xcore_storage_plans WHERE code = 'free' LIMIT 1
        ),
        base AS (
          SELECT
            u.id,
            CASE
              WHEN 'student' = ANY(u.roles) THEN 'student'
              WHEN 'dentist' = ANY(u.roles) THEN 'dentist'
              ELSE 'other'
            END AS role,
            COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240)::BIGINT AS allocated_bytes,
            COALESCE(q.storage_usage, 0)::BIGINT AS used_bytes,
            COALESCE(st.study_count, 0) AS study_count,
            COALESCE(cap.capture_count, 0) AS capture_count
          FROM xcore_users u
          LEFT JOIN free_plan fp ON TRUE
          LEFT JOIN xcore_storage_quotas q ON q.user_id = u.id
          LEFT JOIN (
            SELECT dentist_id, COUNT(*) AS capture_count
            FROM derived_captures
            GROUP BY dentist_id
          ) cap ON cap.dentist_id = u.id
          LEFT JOIN (
            SELECT dentist_id, COUNT(*) AS study_count
            FROM imaging_studies
            GROUP BY dentist_id
          ) st ON st.dentist_id = u.id
          WHERE NOT ('platform_admin' = ANY(u.roles))
            AND lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
        )
        SELECT
          role,
          COUNT(*)::BIGINT AS user_count,
          COALESCE(SUM(allocated_bytes), 0)::BIGINT AS allocated_bytes,
          COALESCE(SUM(used_bytes), 0)::BIGINT AS used_bytes,
          COALESCE(SUM(study_count), 0)::BIGINT AS study_count,
          COALESCE(SUM(capture_count), 0)::BIGINT AS capture_count
        FROM base
        GROUP BY role
        ORDER BY used_bytes DESC, role ASC
        "#,
    )
    .fetch_all(pool)
    .await?;

    let by_plan = sqlx::query_as::<_, PlanBreakdownDbRow>(
        r#"
        WITH user_plans AS (
          SELECT
            u.id,
            COALESCE(q.plan_code, 'free') AS plan_code,
            COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240)::BIGINT AS allocated_bytes,
            COALESCE(q.storage_usage, 0)::BIGINT AS used_bytes
          FROM xcore_users u
          LEFT JOIN xcore_storage_plans fp ON fp.code = 'free'
          LEFT JOIN xcore_storage_quotas q ON q.user_id = u.id
          WHERE NOT ('platform_admin' = ANY(u.roles))
            AND lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
        )
        SELECT
          p.code AS plan_code,
          p.name AS plan_name,
          p.storage_limit_bytes AS configured_limit_bytes,
          COUNT(up.id)::BIGINT AS user_count,
          COALESCE(SUM(up.allocated_bytes), 0)::BIGINT AS allocated_bytes,
          COALESCE(SUM(up.used_bytes), 0)::BIGINT AS used_bytes
        FROM xcore_storage_plans p
        LEFT JOIN user_plans up ON up.plan_code = p.code
        GROUP BY p.code, p.name, p.storage_limit_bytes
        ORDER BY p.storage_limit_bytes ASC, p.code ASC
        "#,
    )
    .fetch_all(pool)
    .await?;

    let top_rows = sqlx::query_as::<_, StorageUserDbRow>(
        r#"
        WITH free_plan AS (
          SELECT code, name, storage_limit_bytes FROM xcore_storage_plans WHERE code = 'free' LIMIT 1
        )
        SELECT
          u.id AS user_id,
          u.full_name,
          u.email,
          u.roles,
          COALESCE(q.plan_code, fp.code, 'free') AS plan_code,
          COALESCE(p.name, fp.name, 'Free') AS plan_name,
          COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240)::BIGINT AS allocated_bytes,
          COALESCE(q.storage_usage, 0)::BIGINT AS used_bytes,
          CASE
            WHEN COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240) > 0 THEN
              ROUND((COALESCE(q.storage_usage, 0)::NUMERIC / COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240)::NUMERIC) * 100.0, 2)::DOUBLE PRECISION
            ELSE 0.0
          END AS usage_percent,
          COALESCE((SELECT COUNT(*) FROM imaging_studies s WHERE s.dentist_id = u.id), 0)::BIGINT AS study_count,
          COALESCE((SELECT COUNT(*) FROM derived_captures c WHERE c.dentist_id = u.id), 0)::BIGINT AS capture_count,
          0::BIGINT AS total_filtered
        FROM xcore_users u
        LEFT JOIN free_plan fp ON TRUE
        LEFT JOIN xcore_storage_quotas q ON q.user_id = u.id
        LEFT JOIN xcore_storage_plans p ON p.code = q.plan_code
        WHERE NOT ('platform_admin' = ANY(u.roles))
          AND lower(u.email) NOT LIKE '%@xcore.test'
          AND lower(u.email) NOT LIKE '%@example.%'
        ORDER BY used_bytes DESC, user_id ASC
        LIMIT 10
        "#,
    )
    .fetch_all(pool)
    .await?;

    let alert_rows = sqlx::query_as::<_, StorageUserDbRow>(
        r#"
        WITH free_plan AS (
          SELECT code, name, storage_limit_bytes FROM xcore_storage_plans WHERE code = 'free' LIMIT 1
        ),
        base AS (
          SELECT
            u.id AS user_id,
            u.full_name,
            u.email,
            u.roles,
            COALESCE(q.plan_code, fp.code, 'free') AS plan_code,
            COALESCE(p.name, fp.name, 'Free') AS plan_name,
            COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240)::BIGINT AS allocated_bytes,
            COALESCE(q.storage_usage, 0)::BIGINT AS used_bytes,
            CASE
              WHEN COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240) > 0 THEN
                ROUND((COALESCE(q.storage_usage, 0)::NUMERIC / COALESCE(q.storage_limit, fp.storage_limit_bytes, 10737418240)::NUMERIC) * 100.0, 2)::DOUBLE PRECISION
              ELSE 0.0
            END AS usage_percent,
            COALESCE((SELECT COUNT(*) FROM imaging_studies s WHERE s.dentist_id = u.id), 0)::BIGINT AS study_count,
            COALESCE((SELECT COUNT(*) FROM derived_captures c WHERE c.dentist_id = u.id), 0)::BIGINT AS capture_count,
            0::BIGINT AS total_filtered
          FROM xcore_users u
          LEFT JOIN free_plan fp ON TRUE
          LEFT JOIN xcore_storage_quotas q ON q.user_id = u.id
          LEFT JOIN xcore_storage_plans p ON p.code = q.plan_code
          WHERE NOT ('platform_admin' = ANY(u.roles))
            AND lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
        )
        SELECT * FROM base
        WHERE allocated_bytes > 0 AND used_bytes >= allocated_bytes * 0.80
        ORDER BY usage_percent DESC, used_bytes DESC
        LIMIT 50
        "#,
    )
    .fetch_all(pool)
    .await?;

    let mut nearing_quota_accounts = Vec::new();
    let mut exceeding_quota_accounts = Vec::new();
    for row in alert_rows.into_iter().map(map_storage_user_row) {
        if row.is_exceeding_quota {
            exceeding_quota_accounts.push(row);
        } else if row.is_nearing_quota {
            nearing_quota_accounts.push(row);
        }
    }

    Ok(Json(AdminStorageBreakdownResponse {
        by_role: by_role
            .into_iter()
            .map(|r| StorageByRoleItem {
                role: r.role,
                user_count: r.user_count,
                allocated_bytes: r.allocated_bytes,
                used_bytes: r.used_bytes,
                study_count: r.study_count,
                capture_count: r.capture_count,
            })
            .collect(),
        by_plan: by_plan
            .into_iter()
            .map(|p| StorageByPlanItem {
                plan_code: p.plan_code,
                plan_name: p.plan_name,
                configured_limit_bytes: p.configured_limit_bytes,
                user_count: p.user_count,
                allocated_bytes: p.allocated_bytes,
                used_bytes: p.used_bytes,
            })
            .collect(),
        top_consumers: top_rows.into_iter().map(map_storage_user_row).collect(),
        nearing_quota_accounts,
        exceeding_quota_accounts,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{header, Request, StatusCode};
    use http_body_util::BodyExt;
    use jsonwebtoken::{encode, EncodingKey, Header};
    use serde_json::Value;
    use sqlx::postgres::PgPoolOptions;
    use std::fs;
    use tower::ServiceExt;

    use crate::auth::JwtClaims;
    use crate::config::ServerConfig;
    use crate::{build_router, run_migrations};

    fn issue_jwt(secret: &str, user_id: i64, roles: Vec<&str>) -> String {
        let now = Utc::now().timestamp() as usize;
        let claims = JwtClaims {
            sub: user_id.to_string(),
            roles: roles.into_iter().map(String::from).collect(),
            clinic_id: None,
            token_type: Some("access".to_string()),
            embed_scope: None,
            iat: now,
            exp: now + 3600,
        };
        encode(
            &Header::default(),
            &claims,
            &EncodingKey::from_secret(secret.as_bytes()),
        )
        .expect("token")
    }

    #[test]
    fn physical_storage_scan_separates_original_cache_captures_and_reports() {
        let tmp = std::env::temp_dir().join(format!("xcore_phys_scan_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("study_1")).unwrap();
        fs::create_dir_all(tmp.join("captures/1/ab")).unwrap();
        fs::create_dir_all(tmp.join("analysis-reports")).unwrap();

        fs::write(tmp.join("study_1/slice001.dcm"), vec![1u8; 4096]).unwrap();
        fs::write(tmp.join("study_1/volume_high.vti"), vec![2u8; 2048]).unwrap();
        fs::write(tmp.join("study_1/volume_high.meta.json"), vec![3u8; 512]).unwrap();
        fs::write(tmp.join("captures/1/ab/blob.webp"), vec![4u8; 1024]).unwrap();
        fs::write(tmp.join("analysis-reports/report.pdf"), vec![5u8; 768]).unwrap();

        let snap = scan_physical_storage_sync(&tmp);
        assert!(snap.storage_root_available);
        assert_eq!(snap.imaging_original_bytes, 4096);
        assert_eq!(snap.volume_cache_bytes, 2560);
        assert_eq!(snap.volume_cache_file_count, 2);
        assert_eq!(snap.derived_captures_physical_bytes, 1024);
        assert_eq!(snap.analysis_reports_bytes, 768);
        assert_eq!(snap.storage_root_total_bytes, 4096 + 2560 + 1024 + 768);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn admin_storage_distinguishes_dedup_captures_and_quota_thresholds() {
        let _guard = crate::admin_monitoring::ADMIN_DB_TEST_MUTEX.lock().await;
        let Ok(base_url) = std::env::var("DATABASE_URL") else {
            return;
        };
        let Ok(pool) = PgPoolOptions::new()
            .max_connections(5)
            .connect(&base_url)
            .await
        else {
            return;
        };
        run_migrations(&pool).await.unwrap();

        let tmp = std::env::temp_dir().join(format!("xcore_stg_test_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let mut cfg = ServerConfig::from_env();
        cfg.jwt_secret = "test-admin-storage-secret".to_string();
        cfg.storage_root = tmp.clone();
        let secret = cfg.jwt_secret.clone();
        let app = build_router(AppState::new(cfg, Some(pool.clone())));
        let tag = uuid::Uuid::new_v4().simple().to_string();

        let admin_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Admin Storage', ARRAY['platform_admin']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("stg-adm-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let near_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Near Quota', ARRAY['dentist']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("stg-near-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let over_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Over Quota', ARRAY['student']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("stg-over-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        // Near quota = 85%, Over quota = 110%
        sqlx::query(
            "INSERT INTO xcore_storage_quotas (user_id, plan_code, storage_usage, storage_limit) VALUES ($1, 'free', 850, 1000), ($2, 'free', 1100, 1000)",
        )
        .bind(near_id)
        .bind(over_id)
        .execute(&pool)
        .await
        .unwrap();

        // Two derived_captures sharing the exact same content-addressed storage_key (dedup test)
        let study_id: i64 = sqlx::query_scalar(
            "INSERT INTO imaging_studies (dentist_id, study_date, modality, folder_name, status, size_in_bytes) VALUES ($1, CURRENT_DATE, 'CBCT', $2, 'ready', 2048) RETURNING id",
        )
        .bind(near_id)
        .bind(format!("stg_study_{tag}"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let shared_key = format!("captures/0/aa/{tag}.webp");
        let sha = format!("{:0<64}", &tag[..32]);
        for _ in 0..2 {
            sqlx::query(
                r#"
                INSERT INTO derived_captures
                  (id, study_id, dentist_id, series_uid, title, capture_mode, image_url, storage_key, sha256, byte_size, width_px, height_px, pixel_spacing_mm)
                VALUES
                  ($1, $2, $3, 's1', 'Cap', 'ortho_3d', '/img', $4, $5, 5000, 512, 512, 0.2)
                "#,
            )
            .bind(uuid::Uuid::new_v4())
            .bind(study_id)
            .bind(near_id)
            .bind(&shared_key)
            .bind(&sha)
            .execute(&pool)
            .await
            .unwrap();
        }

        let admin_token = issue_jwt(&secret, admin_id, vec!["platform_admin"]);

        let sum_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/admin/storage/summary?refresh=true")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(sum_resp.status(), StatusCode::OK);
        let sum_json: Value =
            serde_json::from_slice(&sum_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();

        assert!(
            sum_json["logical"]["derived_capture_logical_bytes"]
                .as_i64()
                .unwrap()
                >= 10_000
        );
        assert!(
            sum_json["logical"]["derived_capture_unique_physical_bytes"]
                .as_i64()
                .unwrap()
                < sum_json["logical"]["derived_capture_logical_bytes"]
                    .as_i64()
                    .unwrap(),
            "Content-addressed captures sharing a storage_key must not double-count physical bytes"
        );
        assert!(sum_json["logical"]["plans"].as_array().unwrap().len() >= 3);

        // Breakdown distinguishes nearing vs exceeding accounts
        let brk_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/admin/storage/breakdown")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(brk_resp.status(), StatusCode::OK);
        let brk_json: Value =
            serde_json::from_slice(&brk_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert!(brk_json["nearing_quota_accounts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|u| u["user_id"].as_i64() == Some(near_id)));
        assert!(brk_json["exceeding_quota_accounts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|u| u["user_id"].as_i64() == Some(over_id)));

        // Cleanup
        let _ = sqlx::query("DELETE FROM imaging_studies WHERE id = $1")
            .bind(study_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM xcore_users WHERE id = ANY($1)")
            .bind(vec![admin_id, near_id, over_id])
            .execute(&pool)
            .await;
        let _ = fs::remove_dir_all(&tmp);
    }
}
