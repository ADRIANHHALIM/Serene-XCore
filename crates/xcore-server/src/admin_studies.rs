use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use crate::admin_registrations::require_platform_admin;
use crate::admin_users::{resolve_primary_role, PaginationMeta};
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

const DEFAULT_PAGE_SIZE: i64 = 25;
const MAX_PAGE_SIZE: i64 = 100;

#[derive(Debug, Deserialize)]
pub struct ListAdminStudiesQuery {
    #[serde(default)]
    pub q: Option<String>,
    #[serde(default)]
    pub owner_id: Option<i64>,
    #[serde(default)]
    pub owner_role: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub modality_kind: Option<String>,
    #[serde(default)]
    pub from_date: Option<String>,
    #[serde(default)]
    pub to_date: Option<String>,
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
pub struct AdminStudyListItem {
    pub study_id: i64,
    pub owner_id: Option<i64>,
    pub owner_name: Option<String>,
    pub owner_email: Option<String>,
    pub owner_role: String,
    pub primary_modality: String,
    pub modality_kind: String,
    pub series_count: i64,
    pub series_3d_count: i64,
    pub series_2d_count: i64,
    pub size_in_bytes: i64,
    pub status: String,
    pub is_effectively_ready: bool,
    pub capture_count: i64,
    pub active_share_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStudiesSummary {
    pub total_studies: i64,
    pub ready_studies: i64,
    pub processing_studies: i64,
    pub failed_or_incomplete_studies: i64,
    pub cbct_3d_studies: i64,
    pub standalone_2d_studies: i64,
    pub mixed_modality_studies: i64,
    pub unknown_modality_studies: i64,
    pub total_series: i64,
    pub cbct_3d_series: i64,
    pub radiograph_2d_series: i64,
    pub total_storage_bytes: i64,
    pub total_captures: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct StudyUploadTrendPoint {
    pub date: String,
    pub studies: i64,
    pub bytes: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ListAdminStudiesResponse {
    pub studies: Vec<AdminStudyListItem>,
    pub pagination: PaginationMeta,
    pub summary: AdminStudiesSummary,
    pub upload_trend: Vec<StudyUploadTrendPoint>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStudySeriesMeta {
    pub id: i64,
    pub series_number: Option<i32>,
    pub modality: String,
    pub classification: String,
    pub num_slices: i32,
    pub slice_thickness: Option<f64>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStudyCaptureModeRow {
    pub capture_mode: String,
    pub count: i64,
    pub logical_bytes: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStudyCapturesSummary {
    pub total_count: i64,
    pub total_logical_bytes: i64,
    pub by_mode: Vec<AdminStudyCaptureModeRow>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStudySharingSummary {
    pub active_dentist_shares: i64,
    pub active_case_shares: i64,
    pub active_public_shares: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStudyAcademicSummary {
    pub total_submissions: i64,
    pub pending: i64,
    pub revision_requested: i64,
    pub approved: i64,
    pub rejected: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStudyMetadataView {
    pub study_id: i64,
    pub owner_id: Option<i64>,
    pub owner_name: Option<String>,
    pub owner_email: Option<String>,
    pub owner_role: String,
    pub primary_modality: String,
    pub modality_kind: String,
    pub status: String,
    pub is_effectively_ready: bool,
    pub size_in_bytes: i64,
    pub has_patient_link: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminStudySummaryResponse {
    pub study: AdminStudyMetadataView,
    pub series: Vec<AdminStudySeriesMeta>,
    pub captures: AdminStudyCapturesSummary,
    pub sharing: AdminStudySharingSummary,
    pub academic: AdminStudyAcademicSummary,
}

#[derive(Debug, FromRow)]
struct StudyListRow {
    study_id: i64,
    owner_id: Option<i64>,
    owner_name: Option<String>,
    owner_email: Option<String>,
    owner_roles: Option<Vec<String>>,
    primary_modality: String,
    modality_kind: String,
    series_count: i64,
    series_3d_count: i64,
    series_2d_count: i64,
    size_in_bytes: i64,
    status: String,
    capture_count: i64,
    active_share_count: i64,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    total_filtered: i64,
}

#[derive(Debug, FromRow)]
struct StudiesSummaryRow {
    total_studies: i64,
    ready_studies: i64,
    processing_studies: i64,
    failed_or_incomplete_studies: i64,
    cbct_3d_studies: i64,
    standalone_2d_studies: i64,
    mixed_modality_studies: i64,
    unknown_modality_studies: i64,
    total_series: i64,
    cbct_3d_series: i64,
    radiograph_2d_series: i64,
    total_storage_bytes: i64,
    total_captures: i64,
}

#[derive(Debug, FromRow)]
struct UploadTrendRow {
    day: NaiveDate,
    studies: i64,
    bytes: i64,
}

#[derive(Debug, FromRow)]
struct StudyHeaderRow {
    study_id: i64,
    owner_id: Option<i64>,
    owner_name: Option<String>,
    owner_email: Option<String>,
    owner_roles: Option<Vec<String>>,
    primary_modality: String,
    status: String,
    size_in_bytes: i64,
    has_patient_link: bool,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, FromRow)]
struct SeriesRow {
    id: i64,
    series_number: Option<i32>,
    modality: String,
    num_slices: i32,
    slice_thickness: Option<f64>,
    created_at: DateTime<Utc>,
}

#[derive(Debug, FromRow)]
struct CaptureModeRow {
    capture_mode: String,
    count: i64,
    logical_bytes: i64,
}

#[derive(Debug, FromRow)]
struct StudySharingRow {
    active_dentist_shares: i64,
    active_case_shares: i64,
    active_public_shares: i64,
}

#[derive(Debug, FromRow)]
struct StudyAcademicRow {
    total_submissions: i64,
    pending: i64,
    revision_requested: i64,
    approved: i64,
    rejected: i64,
}

fn classify_series(modality: &str, num_slices: i32) -> &'static str {
    let upper = modality.trim().to_ascii_uppercase();
    if matches!(upper.as_str(), "CBCT" | "CT") || num_slices > 1 {
        "cbct_3d"
    } else if matches!(
        upper.as_str(),
        "PX" | "DX"
            | "IO"
            | "CR"
            | "XC"
            | "OT"
            | "OP"
            | "PANORAMIC"
            | "CEPH"
            | "CEPHALOMETRIC"
            | "PERIAPICAL"
            | "INTRAORAL"
            | "BITEWING"
            | "OCCLUSAL"
            | "2D"
            | "XRAY"
    ) {
        "radiograph_2d"
    } else {
        "unknown"
    }
}

pub fn parse_date_param(raw: Option<&str>, field: &str) -> Result<Option<NaiveDate>, ApiError> {
    let Some(s) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    NaiveDate::parse_from_str(s, "%Y-%m-%d")
        .map(Some)
        .map_err(|_| {
            ApiError::bad_request(
                "invalid_date_param",
                format!("Parameter {field} harus berformat YYYY-MM-DD."),
            )
        })
}

pub fn resolve_study_sort_clause(
    sort_by: Option<&str>,
    sort_dir: Option<&str>,
) -> Result<&'static str, ApiError> {
    let field = sort_by
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("created_at");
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
        ("created_at", true) => Ok("created_at ASC, study_id ASC"),
        ("created_at", false) => Ok("created_at DESC, study_id DESC"),
        ("updated_at", true) => Ok("updated_at ASC, study_id ASC"),
        ("updated_at", false) => Ok("updated_at DESC, study_id DESC"),
        ("size_in_bytes", true) => Ok("size_in_bytes ASC, study_id ASC"),
        ("size_in_bytes", false) => Ok("size_in_bytes DESC, study_id DESC"),
        ("series_count", true) => Ok("series_count ASC, study_id ASC"),
        ("series_count", false) => Ok("series_count DESC, study_id DESC"),
        ("capture_count", true) => Ok("capture_count ASC, study_id ASC"),
        ("capture_count", false) => Ok("capture_count DESC, study_id DESC"),
        _ => Err(ApiError::bad_request(
            "invalid_sort_by",
            "Parameter sort_by tidak didukung.",
        )),
    }
}

pub async fn list_admin_studies(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<ListAdminStudiesQuery>,
) -> Result<Json<ListAdminStudiesResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let owner_role = match query
        .owner_role
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some("dentist") => Some("dentist"),
        Some("student") => Some("student"),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_owner_role",
                "Filter owner_role harus dentist, student, atau all.",
            ))
        }
    };

    let status_filter = match query
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some("ready") => Some("ready"),
        Some("processing") => Some("processing"),
        Some("failed_or_incomplete") => Some("failed_or_incomplete"),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_status_filter",
                "Filter status harus ready, processing, failed_or_incomplete, atau all.",
            ))
        }
    };

    let modality_filter = match query
        .modality_kind
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some("cbct_3d") => Some("cbct_3d"),
        Some("standalone_2d") => Some("standalone_2d"),
        Some("mixed") => Some("mixed"),
        Some("unknown") => Some("unknown"),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_modality_kind",
                "Filter modality_kind harus cbct_3d, standalone_2d, mixed, unknown, atau all.",
            ))
        }
    };

    let from_date = parse_date_param(query.from_date.as_deref(), "from_date")?;
    let to_date = parse_date_param(query.to_date.as_deref(), "to_date")?;
    if let (Some(f), Some(t)) = (from_date, to_date) {
        if f > t {
            return Err(ApiError::bad_request(
                "invalid_date_range",
                "from_date tidak boleh melebihi to_date.",
            ));
        }
    }

    let search_pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let page = query.page.unwrap_or(1).max(1);
    let page_size = query
        .page_size
        .unwrap_or(DEFAULT_PAGE_SIZE)
        .clamp(1, MAX_PAGE_SIZE);
    let offset = (page - 1) * page_size;
    let order_by = resolve_study_sort_clause(query.sort_by.as_deref(), query.sort_dir.as_deref())?;

    let summary_row = sqlx::query_as::<_, StudiesSummaryRow>(
        r#"
        WITH base AS (
          SELECT
            s.id,
            s.modality,
            s.status,
            s.size_in_bytes,
            COALESCE(ser.series_count, 0)::BIGINT AS series_count,
            COALESCE(ser.series_3d_count, 0)::BIGINT AS series_3d_count,
            COALESCE(ser.series_2d_count, 0)::BIGINT AS series_2d_count,
            COALESCE(cap.capture_count, 0)::BIGINT AS capture_count
          FROM imaging_studies s
          LEFT JOIN xcore_users u ON u.id = s.dentist_id
          LEFT JOIN LATERAL (
            SELECT
              COUNT(*)::BIGINT AS series_count,
              COUNT(*) FILTER (
                WHERE UPPER(COALESCE(se.modality, '')) IN ('CBCT', 'CT') OR se.num_slices > 1
              )::BIGINT AS series_3d_count,
              COUNT(*) FILTER (
                WHERE NOT (UPPER(COALESCE(se.modality, '')) IN ('CBCT', 'CT') OR se.num_slices > 1)
                  AND UPPER(COALESCE(se.modality, '')) IN (
                    'PX', 'DX', 'IO', 'CR', 'XC', 'OT', 'OP',
                    'PANORAMIC', 'CEPH', 'CEPHALOMETRIC', 'PERIAPICAL',
                    'INTRAORAL', 'BITEWING', 'OCCLUSAL', '2D', 'XRAY'
                  )
              )::BIGINT AS series_2d_count
            FROM imaging_series se
            WHERE se.study_id = s.id
          ) ser ON TRUE
          LEFT JOIN LATERAL (
            SELECT COUNT(*)::BIGINT AS capture_count
            FROM derived_captures c
            WHERE c.study_id = s.id
          ) cap ON TRUE
          WHERE s.dentist_id IS NULL
             OR (lower(u.email) NOT LIKE '%@xcore.test' AND lower(u.email) NOT LIKE '%@example.%')
        ),
        classified AS (
          SELECT
            base.*,
            CASE
              WHEN series_count > 0 AND series_3d_count > 0 AND series_2d_count > 0 THEN 'mixed'
              WHEN series_count > 0 AND series_3d_count > 0 THEN 'cbct_3d'
              WHEN series_count > 0 AND series_2d_count > 0 THEN 'standalone_2d'
              WHEN series_count = 0 AND UPPER(COALESCE(modality, '')) IN ('CBCT', 'CT') THEN 'cbct_3d'
              WHEN series_count = 0 AND UPPER(COALESCE(modality, '')) IN (
                'PX', 'DX', 'IO', 'CR', 'XC', 'OT', 'OP',
                'PANORAMIC', 'CEPH', 'CEPHALOMETRIC', 'PERIAPICAL',
                'INTRAORAL', 'BITEWING', 'OCCLUSAL', '2D', 'XRAY'
              ) THEN 'standalone_2d'
              ELSE 'unknown'
            END AS modality_kind
          FROM base
        )
        SELECT
          COUNT(*)::BIGINT AS total_studies,
          COUNT(*) FILTER (WHERE status = 'ready' AND size_in_bytes > 0)::BIGINT AS ready_studies,
          COUNT(*) FILTER (WHERE status IN ('uploading', 'processing'))::BIGINT AS processing_studies,
          COUNT(*) FILTER (
            WHERE status NOT IN ('uploading', 'processing', 'ready')
               OR (status = 'ready' AND size_in_bytes <= 0)
          )::BIGINT AS failed_or_incomplete_studies,
          COUNT(*) FILTER (WHERE modality_kind = 'cbct_3d')::BIGINT AS cbct_3d_studies,
          COUNT(*) FILTER (WHERE modality_kind = 'standalone_2d')::BIGINT AS standalone_2d_studies,
          COUNT(*) FILTER (WHERE modality_kind = 'mixed')::BIGINT AS mixed_modality_studies,
          COUNT(*) FILTER (WHERE modality_kind = 'unknown')::BIGINT AS unknown_modality_studies,
          COALESCE(SUM(series_count), 0)::BIGINT AS total_series,
          COALESCE(SUM(series_3d_count), 0)::BIGINT AS cbct_3d_series,
          COALESCE(SUM(series_2d_count), 0)::BIGINT AS radiograph_2d_series,
          COALESCE(SUM(size_in_bytes), 0)::BIGINT AS total_storage_bytes,
          COALESCE(SUM(capture_count), 0)::BIGINT AS total_captures
        FROM classified
        "#,
    )
    .fetch_one(pool)
    .await?;

    let list_sql = format!(
        r#"
        WITH base AS (
          SELECT
            s.id AS study_id,
            s.dentist_id AS owner_id,
            u.full_name AS owner_name,
            u.email AS owner_email,
            u.roles AS owner_roles,
            s.modality AS primary_modality,
            COALESCE(ser.series_count, 0)::BIGINT AS series_count,
            COALESCE(ser.series_3d_count, 0)::BIGINT AS series_3d_count,
            COALESCE(ser.series_2d_count, 0)::BIGINT AS series_2d_count,
            s.size_in_bytes,
            s.status,
            COALESCE(cap.capture_count, 0)::BIGINT AS capture_count,
            COALESCE(sh.active_share_count, 0)::BIGINT AS active_share_count,
            s.created_at,
            s.updated_at,
            CASE
              WHEN COALESCE(ser.series_count, 0) > 0 AND COALESCE(ser.series_3d_count, 0) > 0 AND COALESCE(ser.series_2d_count, 0) > 0 THEN 'mixed'
              WHEN COALESCE(ser.series_count, 0) > 0 AND COALESCE(ser.series_3d_count, 0) > 0 THEN 'cbct_3d'
              WHEN COALESCE(ser.series_count, 0) > 0 AND COALESCE(ser.series_2d_count, 0) > 0 THEN 'standalone_2d'
              WHEN COALESCE(ser.series_count, 0) = 0 AND UPPER(COALESCE(s.modality, '')) IN ('CBCT', 'CT') THEN 'cbct_3d'
              WHEN COALESCE(ser.series_count, 0) = 0 AND UPPER(COALESCE(s.modality, '')) IN (
                'PX', 'DX', 'IO', 'CR', 'XC', 'OT', 'OP',
                'PANORAMIC', 'CEPH', 'CEPHALOMETRIC', 'PERIAPICAL',
                'INTRAORAL', 'BITEWING', 'OCCLUSAL', '2D', 'XRAY'
              ) THEN 'standalone_2d'
              ELSE 'unknown'
            END AS modality_kind
          FROM imaging_studies s
          LEFT JOIN xcore_users u ON u.id = s.dentist_id
          LEFT JOIN LATERAL (
            SELECT
              COUNT(*)::BIGINT AS series_count,
              COUNT(*) FILTER (
                WHERE UPPER(COALESCE(se.modality, '')) IN ('CBCT', 'CT') OR se.num_slices > 1
              )::BIGINT AS series_3d_count,
              COUNT(*) FILTER (
                WHERE NOT (UPPER(COALESCE(se.modality, '')) IN ('CBCT', 'CT') OR se.num_slices > 1)
                  AND UPPER(COALESCE(se.modality, '')) IN (
                    'PX', 'DX', 'IO', 'CR', 'XC', 'OT', 'OP',
                    'PANORAMIC', 'CEPH', 'CEPHALOMETRIC', 'PERIAPICAL',
                    'INTRAORAL', 'BITEWING', 'OCCLUSAL', '2D', 'XRAY'
                  )
              )::BIGINT AS series_2d_count
            FROM imaging_series se
            WHERE se.study_id = s.id
          ) ser ON TRUE
          LEFT JOIN LATERAL (
            SELECT COUNT(*)::BIGINT AS capture_count
            FROM derived_captures c
            WHERE c.study_id = s.id
          ) cap ON TRUE
          LEFT JOIN LATERAL (
            SELECT (
              (SELECT COUNT(*) FROM study_dentist_shares ds WHERE ds.study_id = s.id AND ds.revoked_at IS NULL)
              + (SELECT COUNT(*) FROM study_shares ps WHERE ps.study_id = s.id AND ps.expires_at > NOW())
            )::BIGINT AS active_share_count
          ) sh ON TRUE
          WHERE s.dentist_id IS NULL
             OR (lower(u.email) NOT LIKE '%@xcore.test' AND lower(u.email) NOT LIKE '%@example.%')
        ),
        filtered AS (
          SELECT *
          FROM base
          WHERE ($1::BIGINT IS NULL OR owner_id = $1)
            AND (
              $2::TEXT IS NULL
              OR ($2 = 'student' AND owner_roles IS NOT NULL AND 'student' = ANY(owner_roles))
              OR ($2 = 'dentist' AND owner_roles IS NOT NULL AND 'dentist' = ANY(owner_roles) AND NOT ('student' = ANY(owner_roles)))
            )
            AND (
              $3::TEXT IS NULL
              OR ($3 = 'ready' AND status = 'ready' AND size_in_bytes > 0)
              OR ($3 = 'processing' AND status IN ('uploading', 'processing'))
              OR ($3 = 'failed_or_incomplete' AND (status NOT IN ('uploading', 'processing', 'ready') OR (status = 'ready' AND size_in_bytes <= 0)))
            )
            AND ($4::TEXT IS NULL OR modality_kind = $4)
            AND ($5::DATE IS NULL OR (created_at AT TIME ZONE 'UTC')::DATE >= $5)
            AND ($6::DATE IS NULL OR (created_at AT TIME ZONE 'UTC')::DATE <= $6)
            AND (
              $7::TEXT IS NULL
              OR study_id::TEXT LIKE $7
              OR lower(COALESCE(owner_name, '')) LIKE $7
              OR lower(COALESCE(owner_email, '')) LIKE $7
              OR lower(primary_modality) LIKE $7
            )
        )
        SELECT
          filtered.*,
          COUNT(*) OVER()::BIGINT AS total_filtered
        FROM filtered
        ORDER BY {order_by}
        LIMIT $8 OFFSET $9
        "#
    );

    let rows = sqlx::query_as::<_, StudyListRow>(&list_sql)
        .bind(query.owner_id)
        .bind(owner_role)
        .bind(status_filter)
        .bind(modality_filter)
        .bind(from_date)
        .bind(to_date)
        .bind(search_pattern.as_deref())
        .bind(page_size)
        .bind(offset)
        .fetch_all(pool)
        .await?;

    let trend_rows = sqlx::query_as::<_, UploadTrendRow>(
        r#"
        WITH days AS (
          SELECT generate_series(
            (CURRENT_DATE - INTERVAL '13 days')::DATE,
            CURRENT_DATE,
            INTERVAL '1 day'
          )::DATE AS day
        ),
        daily AS (
          SELECT
            (s.created_at AT TIME ZONE 'UTC')::DATE AS day,
            COUNT(*)::BIGINT AS studies,
            COALESCE(SUM(s.size_in_bytes), 0)::BIGINT AS bytes
          FROM imaging_studies s
          LEFT JOIN xcore_users u ON u.id = s.dentist_id
          WHERE (s.dentist_id IS NULL
                 OR (lower(u.email) NOT LIKE '%@xcore.test' AND lower(u.email) NOT LIKE '%@example.%'))
            AND s.created_at >= (CURRENT_DATE - INTERVAL '13 days')::TIMESTAMPTZ
          GROUP BY 1
        )
        SELECT
          d.day,
          COALESCE(daily.studies, 0)::BIGINT AS studies,
          COALESCE(daily.bytes, 0)::BIGINT AS bytes
        FROM days d
        LEFT JOIN daily ON daily.day = d.day
        ORDER BY d.day ASC
        "#,
    )
    .fetch_all(pool)
    .await?;

    let total_items = rows.first().map(|r| r.total_filtered).unwrap_or(0);
    let total_pages = if total_items == 0 {
        1
    } else {
        (total_items + page_size - 1) / page_size
    };

    let studies = rows
        .into_iter()
        .map(|row| {
            let owner_role = row
                .owner_roles
                .as_deref()
                .map(resolve_primary_role)
                .unwrap_or_else(|| "unassigned".to_string());
            let is_effectively_ready = row.status == "ready" && row.size_in_bytes > 0;
            AdminStudyListItem {
                study_id: row.study_id,
                owner_id: row.owner_id,
                owner_name: row.owner_name,
                owner_email: row.owner_email,
                owner_role,
                primary_modality: row.primary_modality,
                modality_kind: row.modality_kind,
                series_count: row.series_count,
                series_3d_count: row.series_3d_count,
                series_2d_count: row.series_2d_count,
                size_in_bytes: row.size_in_bytes,
                status: row.status,
                is_effectively_ready,
                capture_count: row.capture_count,
                active_share_count: row.active_share_count,
                created_at: row.created_at,
                updated_at: row.updated_at,
            }
        })
        .collect();

    Ok(Json(ListAdminStudiesResponse {
        studies,
        pagination: PaginationMeta {
            page,
            page_size,
            total_items,
            total_pages,
        },
        summary: AdminStudiesSummary {
            total_studies: summary_row.total_studies,
            ready_studies: summary_row.ready_studies,
            processing_studies: summary_row.processing_studies,
            failed_or_incomplete_studies: summary_row.failed_or_incomplete_studies,
            cbct_3d_studies: summary_row.cbct_3d_studies,
            standalone_2d_studies: summary_row.standalone_2d_studies,
            mixed_modality_studies: summary_row.mixed_modality_studies,
            unknown_modality_studies: summary_row.unknown_modality_studies,
            total_series: summary_row.total_series,
            cbct_3d_series: summary_row.cbct_3d_series,
            radiograph_2d_series: summary_row.radiograph_2d_series,
            total_storage_bytes: summary_row.total_storage_bytes,
            total_captures: summary_row.total_captures,
        },
        upload_trend: trend_rows
            .into_iter()
            .map(|r| StudyUploadTrendPoint {
                date: r.day.format("%Y-%m-%d").to_string(),
                studies: r.studies,
                bytes: r.bytes,
            })
            .collect(),
    }))
}

pub async fn get_admin_study_summary(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Path(study_id): Path<i64>,
) -> Result<Json<AdminStudySummaryResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let header = sqlx::query_as::<_, StudyHeaderRow>(
        r#"
        SELECT
          s.id AS study_id,
          s.dentist_id AS owner_id,
          u.full_name AS owner_name,
          u.email AS owner_email,
          u.roles AS owner_roles,
          s.modality AS primary_modality,
          s.status,
          s.size_in_bytes,
          (s.patient_id IS NOT NULL) AS has_patient_link,
          s.created_at,
          s.updated_at
        FROM imaging_studies s
        LEFT JOIN xcore_users u ON u.id = s.dentist_id
        WHERE s.id = $1
        "#,
    )
    .bind(study_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("study_not_found", "Studi tidak ditemukan."))?;

    let series_rows = sqlx::query_as::<_, SeriesRow>(
        r#"
        SELECT id, series_number, modality, num_slices, slice_thickness, created_at
        FROM imaging_series
        WHERE study_id = $1
        ORDER BY series_number ASC NULLS LAST, id ASC
        "#,
    )
    .bind(study_id)
    .fetch_all(pool)
    .await?;

    let mut has_3d = false;
    let mut has_2d = false;
    let series: Vec<AdminStudySeriesMeta> = series_rows
        .into_iter()
        .map(|row| {
            let classification = classify_series(&row.modality, row.num_slices);
            if classification == "cbct_3d" {
                has_3d = true;
            } else if classification == "radiograph_2d" {
                has_2d = true;
            }
            AdminStudySeriesMeta {
                id: row.id,
                series_number: row.series_number,
                modality: row.modality,
                classification: classification.to_string(),
                num_slices: row.num_slices,
                slice_thickness: row.slice_thickness,
                created_at: row.created_at,
            }
        })
        .collect();

    let modality_kind = if !series.is_empty() {
        if has_3d && has_2d {
            "mixed"
        } else if has_3d {
            "cbct_3d"
        } else if has_2d {
            "standalone_2d"
        } else {
            "unknown"
        }
    } else {
        match classify_series(&header.primary_modality, 1) {
            "cbct_3d" => "cbct_3d",
            "radiograph_2d" => "standalone_2d",
            _ => "unknown",
        }
    };

    let capture_rows = sqlx::query_as::<_, CaptureModeRow>(
        r#"
        SELECT
          capture_mode,
          COUNT(*)::BIGINT AS count,
          COALESCE(SUM(byte_size), 0)::BIGINT AS logical_bytes
        FROM derived_captures
        WHERE study_id = $1
        GROUP BY capture_mode
        ORDER BY capture_mode ASC
        "#,
    )
    .bind(study_id)
    .fetch_all(pool)
    .await?;

    let total_capture_count: i64 = capture_rows.iter().map(|r| r.count).sum();
    let total_capture_bytes: i64 = capture_rows.iter().map(|r| r.logical_bytes).sum();

    let sharing_row = sqlx::query_as::<_, StudySharingRow>(
        r#"
        SELECT
          (SELECT COUNT(*)::BIGINT FROM study_dentist_shares WHERE study_id = $1 AND revoked_at IS NULL) AS active_dentist_shares,
          (SELECT COUNT(DISTINCT cs.id)::BIGINT
           FROM analysis_case_shares cs
           INNER JOIN xcore_analysis_case_items ci ON ci.case_id = cs.case_id
           WHERE ci.study_id = $1 AND cs.revoked_at IS NULL) AS active_case_shares,
          (SELECT COUNT(*)::BIGINT FROM study_shares WHERE study_id = $1 AND expires_at > NOW()) AS active_public_shares
        "#,
    )
    .bind(study_id)
    .fetch_one(pool)
    .await?;

    let academic_row = sqlx::query_as::<_, StudyAcademicRow>(
        r#"
        SELECT
          COUNT(*)::BIGINT AS total_submissions,
          COUNT(*) FILTER (WHERE status = 'pending')::BIGINT AS pending,
          COUNT(*) FILTER (WHERE status = 'revision_requested')::BIGINT AS revision_requested,
          COUNT(*) FILTER (WHERE status = 'approved')::BIGINT AS approved,
          COUNT(*) FILTER (WHERE status = 'rejected')::BIGINT AS rejected
        FROM student_supervisor_approvals
        WHERE study_id = $1
        "#,
    )
    .bind(study_id)
    .fetch_one(pool)
    .await?;

    let owner_role = header
        .owner_roles
        .as_deref()
        .map(resolve_primary_role)
        .unwrap_or_else(|| "unassigned".to_string());
    let is_effectively_ready = header.status == "ready" && header.size_in_bytes > 0;

    Ok(Json(AdminStudySummaryResponse {
        study: AdminStudyMetadataView {
            study_id: header.study_id,
            owner_id: header.owner_id,
            owner_name: header.owner_name,
            owner_email: header.owner_email,
            owner_role,
            primary_modality: header.primary_modality,
            modality_kind: modality_kind.to_string(),
            status: header.status,
            is_effectively_ready,
            size_in_bytes: header.size_in_bytes,
            has_patient_link: header.has_patient_link,
            created_at: header.created_at,
            updated_at: header.updated_at,
        },
        series,
        captures: AdminStudyCapturesSummary {
            total_count: total_capture_count,
            total_logical_bytes: total_capture_bytes,
            by_mode: capture_rows
                .into_iter()
                .map(|r| AdminStudyCaptureModeRow {
                    capture_mode: r.capture_mode,
                    count: r.count,
                    logical_bytes: r.logical_bytes,
                })
                .collect(),
        },
        sharing: AdminStudySharingSummary {
            active_dentist_shares: sharing_row.active_dentist_shares,
            active_case_shares: sharing_row.active_case_shares,
            active_public_shares: sharing_row.active_public_shares,
        },
        academic: AdminStudyAcademicSummary {
            total_submissions: academic_row.total_submissions,
            pending: academic_row.pending,
            revision_requested: academic_row.revision_requested,
            approved: academic_row.approved,
            rejected: academic_row.rejected,
        },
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
    fn date_and_sort_validation_rejects_bad_inputs() {
        assert!(parse_date_param(Some("2026-12-28"), "from_date").is_ok());
        assert!(parse_date_param(Some("not-a-date"), "from_date").is_err());
        assert!(resolve_study_sort_clause(Some("size_in_bytes"), Some("desc")).is_ok());
        assert!(resolve_study_sort_clause(Some("invalid_col"), Some("desc")).is_err());
    }

    #[tokio::test]
    async fn admin_studies_classifies_mixed_modalities_and_redacts_patient_phi() {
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

        let mut cfg = ServerConfig::from_env();
        cfg.jwt_secret = "test-admin-studies-secret".to_string();
        let secret = cfg.jwt_secret.clone();
        let app = build_router(AppState::new(cfg, Some(pool.clone())));
        let tag = uuid::Uuid::new_v4().simple().to_string();

        let admin_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Admin Studies', ARRAY['platform_admin']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("s-adm-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let owner_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Dr. Study Owner', ARRAY['dentist']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("s-own-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        // Patient with secret PHI that MUST NEVER leak into admin study endpoints
        let secret_patient_name = format!("CONFIDENTIAL-PATIENT-{tag}");
        let secret_mrn = format!("MRN-SECRET-{tag}");
        let patient_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_patients (owner_user_id, full_name, mrn) VALUES ($1, $2, $3) RETURNING id",
        )
        .bind(owner_id)
        .bind(&secret_patient_name)
        .bind(&secret_mrn)
        .fetch_one(&pool)
        .await
        .unwrap();

        // Mixed-modality study with 1 3D CBCT series + 1 2D PX series
        let mixed_study_id: i64 = sqlx::query_scalar(
            "INSERT INTO imaging_studies (patient_id, dentist_id, study_date, description, modality, folder_name, status, size_in_bytes) VALUES ($1, $2, CURRENT_DATE, 'Private clinical note', 'CBCT', $3, 'ready', 8388608) RETURNING id",
        )
        .bind(patient_id)
        .bind(owner_id)
        .bind(format!("s_mixed_{tag}"))
        .fetch_one(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO imaging_series (study_id, series_number, modality, num_slices, folder_path) VALUES ($1, 1, 'CT', 256, '/secret/path/1'), ($1, 2, 'PX', 1, '/secret/path/2')",
        )
        .bind(mixed_study_id)
        .execute(&pool)
        .await
        .unwrap();

        // Zero-size ready study must be flagged incomplete (is_effectively_ready = false)
        let zero_study_id: i64 = sqlx::query_scalar(
            "INSERT INTO imaging_studies (dentist_id, study_date, modality, folder_name, status, size_in_bytes) VALUES ($1, CURRENT_DATE, 'PANORAMIC', $2, 'ready', 0) RETURNING id",
        )
        .bind(owner_id)
        .bind(format!("s_zero_{tag}"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let admin_token = issue_jwt(&secret, admin_id, vec!["platform_admin"]);

        // List filtered by owner_id + modality_kind=mixed
        let list_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/v1/admin/studies?owner_id={owner_id}&modality_kind=mixed"
                    ))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(list_resp.status(), StatusCode::OK);
        let list_raw = String::from_utf8(
            list_resp
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes()
                .to_vec(),
        )
        .unwrap();
        assert!(!list_raw.contains(&secret_patient_name));
        assert!(!list_raw.contains(&secret_mrn));
        assert!(!list_raw.contains("Private clinical note"));
        let list_json: Value = serde_json::from_str(&list_raw).unwrap();
        assert_eq!(list_json["studies"].as_array().unwrap().len(), 1);
        assert_eq!(
            list_json["studies"][0]["study_id"].as_i64(),
            Some(mixed_study_id)
        );
        assert_eq!(
            list_json["studies"][0]["modality_kind"].as_str(),
            Some("mixed")
        );
        assert_eq!(list_json["studies"][0]["series_count"].as_i64(), Some(2));
        assert_eq!(list_json["studies"][0]["series_3d_count"].as_i64(), Some(1));
        assert_eq!(list_json["studies"][0]["series_2d_count"].as_i64(), Some(1));

        // Zero-size study appears under failed_or_incomplete, not ready
        let inc_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/v1/admin/studies?owner_id={owner_id}&status=failed_or_incomplete"
                    ))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(inc_resp.status(), StatusCode::OK);
        let inc_json: Value =
            serde_json::from_slice(&inc_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(inc_json["studies"].as_array().unwrap().len(), 1);
        assert_eq!(
            inc_json["studies"][0]["study_id"].as_i64(),
            Some(zero_study_id)
        );
        assert_eq!(
            inc_json["studies"][0]["is_effectively_ready"].as_bool(),
            Some(false)
        );

        // Summary endpoint redacts patient name, MRN, and filesystem folder_path
        let sum_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/admin/studies/{mixed_study_id}/summary"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(sum_resp.status(), StatusCode::OK);
        let sum_raw = String::from_utf8(
            sum_resp
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes()
                .to_vec(),
        )
        .unwrap();
        assert!(!sum_raw.contains(&secret_patient_name));
        assert!(!sum_raw.contains(&secret_mrn));
        assert!(!sum_raw.contains("/secret/path"));
        let sum_json: Value = serde_json::from_str(&sum_raw).unwrap();
        assert_eq!(sum_json["study"]["modality_kind"].as_str(), Some("mixed"));
        assert_eq!(sum_json["study"]["has_patient_link"].as_bool(), Some(true));
        assert_eq!(sum_json["series"].as_array().unwrap().len(), 2);

        // Cleanup
        let _ = sqlx::query("DELETE FROM imaging_studies WHERE id = ANY($1)")
            .bind(vec![mixed_study_id, zero_study_id])
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM xcore_patients WHERE id = $1")
            .bind(patient_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM xcore_users WHERE id = ANY($1)")
            .bind(vec![admin_id, owner_id])
            .execute(&pool)
            .await;
    }
}
