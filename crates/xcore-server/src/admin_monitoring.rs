use axum::extract::{Query, State};
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};

use crate::admin_registrations::require_platform_admin;
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

pub(crate) fn pagination(page: Option<i64>, page_size: Option<i64>) -> (i64, i64, i64) {
    let page = page.unwrap_or(1).max(1);
    let page_size = page_size.unwrap_or(25).clamp(1, 100);
    let offset = (page - 1).saturating_mul(page_size);
    (page, page_size, offset)
}

pub(crate) async fn fetch_page<T, F>(
    page_size: i64,
    offset: i64,
    fetch: impl Fn(i64, i64) -> F,
    total: impl Fn(&T) -> i64,
) -> Result<(Vec<T>, i64), sqlx::Error>
where
    F: std::future::Future<Output = Result<Vec<T>, sqlx::Error>>,
{
    let rows = fetch(page_size, offset).await?;
    let total_items = match rows.first() {
        Some(row) => total(row),
        None if offset == 0 => 0,
        // An empty page carries no COUNT(*) OVER() value. Probe the same filters at offset zero.
        None => fetch(1, 0).await?.first().map(total).unwrap_or(0),
    };
    Ok((rows, total_items))
}

pub const DEFAULT_OVERVIEW_DAYS: i32 = 30;
pub const MAX_OVERVIEW_DAYS: i32 = 365;

/// Shared SQL scope predicate matching `admin_registrations.rs` so counts across
/// Overview, Registration, and User Management stay strictly aligned.
pub const MONITORED_USER_PREDICATE: &str = "NOT ('platform_admin' = ANY(u.roles)) \
    AND lower(u.email) NOT LIKE '%@xcore.test' \
    AND lower(u.email) NOT LIKE '%@example.%'";

#[derive(Debug, Deserialize)]
pub struct AdminOverviewQuery {
    #[serde(default)]
    pub days: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OverviewAccountMetrics {
    pub total_registered: i64,
    pub dentists: i64,
    pub students: i64,
    pub pending_registrations: i64,
    pub approved_accounts: i64,
    pub rejected_accounts: i64,
    pub enabled_accounts: i64,
    pub disabled_accounts: i64,
    /// Distinct monitored users whose persisted `last_login_at` falls in the selected period.
    pub logged_in_period: i64,
    pub new_registrations_period: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct OverviewStudyMetrics {
    pub total_owned: i64,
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
    pub active_dentist_shares: i64,
    pub active_case_shares: i64,
    pub active_public_shares: i64,
    pub studies_uploaded_period: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct OverviewStorageMetrics {
    pub total_logical_usage_bytes: i64,
    pub total_allocated_quota_bytes: i64,
    pub accounts_with_quota: i64,
    pub accounts_nearing_quota: i64,
    pub accounts_exceeding_quota: i64,
    pub derived_capture_count: i64,
    pub derived_capture_logical_bytes: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct OverviewAcademicMetrics {
    pub total_submissions: i64,
    pub pending_submissions: i64,
    pub revision_requested_submissions: i64,
    pub approved_submissions: i64,
    pub rejected_submissions: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct OverviewAiUsageStatus {
    pub tracked: bool,
    pub status: String,
    pub message: String,
    pub total_requests: Option<i64>,
    pub known_total_tokens: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DailyCountPoint {
    pub date: String,
    pub registrations: i64,
    pub studies: i64,
    pub logged_in_users: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminOverviewResponse {
    pub generated_at: DateTime<Utc>,
    pub period_days: i32,
    pub accounts: OverviewAccountMetrics,
    pub studies: OverviewStudyMetrics,
    pub storage: OverviewStorageMetrics,
    pub academic: OverviewAcademicMetrics,
    pub ai_usage: OverviewAiUsageStatus,
    pub trends: Vec<DailyCountPoint>,
}

#[derive(Debug, FromRow)]
struct AccountAggRow {
    total_registered: i64,
    dentists: i64,
    students: i64,
    pending_registrations: i64,
    approved_accounts: i64,
    rejected_accounts: i64,
    enabled_accounts: i64,
    disabled_accounts: i64,
    logged_in_period: i64,
    new_registrations_period: i64,
}

#[derive(Debug, FromRow)]
struct StudyAggRow {
    total_owned: i64,
    ready_studies: i64,
    processing_studies: i64,
    failed_or_incomplete_studies: i64,
    cbct_3d_studies: i64,
    standalone_2d_studies: i64,
    mixed_modality_studies: i64,
    unknown_modality_studies: i64,
    studies_uploaded_period: i64,
}

#[derive(Debug, FromRow)]
struct SeriesAndSharesAggRow {
    total_series: i64,
    cbct_3d_series: i64,
    radiograph_2d_series: i64,
    active_dentist_shares: i64,
    active_case_shares: i64,
    active_public_shares: i64,
}

#[derive(Debug, FromRow)]
struct StorageAggRow {
    total_logical_usage_bytes: i64,
    total_allocated_quota_bytes: i64,
    accounts_with_quota: i64,
    accounts_nearing_quota: i64,
    accounts_exceeding_quota: i64,
    derived_capture_count: i64,
    derived_capture_logical_bytes: i64,
}

#[derive(Debug, FromRow)]
struct AcademicAggRow {
    total_submissions: i64,
    pending_submissions: i64,
    revision_requested_submissions: i64,
    approved_submissions: i64,
    rejected_submissions: i64,
}

#[derive(Debug, FromRow)]
struct DailyTrendRow {
    day: NaiveDate,
    registrations: i64,
    studies: i64,
    logged_in_users: i64,
}

pub fn validate_period_days(days: Option<i32>) -> Result<i32, ApiError> {
    let value = days.unwrap_or(DEFAULT_OVERVIEW_DAYS);
    if !(1..=MAX_OVERVIEW_DAYS).contains(&value) {
        return Err(ApiError::bad_request(
            "invalid_period_days",
            "Parameter days harus bernilai antara 1 hingga 365.",
        ));
    }
    Ok(value)
}

pub async fn load_admin_overview(
    pool: &PgPool,
    period_days: i32,
) -> Result<AdminOverviewResponse, ApiError> {
    let account_row = sqlx::query_as::<_, AccountAggRow>(
        r#"
        SELECT
          COUNT(*)::BIGINT AS total_registered,
          COUNT(*) FILTER (WHERE 'dentist' = ANY(u.roles) AND NOT ('student' = ANY(u.roles)))::BIGINT AS dentists,
          COUNT(*) FILTER (WHERE 'student' = ANY(u.roles))::BIGINT AS students,
          COUNT(*) FILTER (WHERE u.registration_status = 'pending')::BIGINT AS pending_registrations,
          COUNT(*) FILTER (WHERE u.registration_status = 'approved')::BIGINT AS approved_accounts,
          COUNT(*) FILTER (WHERE u.registration_status = 'rejected')::BIGINT AS rejected_accounts,
          COUNT(*) FILTER (WHERE u.is_active = TRUE)::BIGINT AS enabled_accounts,
          COUNT(*) FILTER (WHERE u.is_active = FALSE)::BIGINT AS disabled_accounts,
          COUNT(*) FILTER (
            WHERE u.last_login_at IS NOT NULL
              AND u.last_login_at >= NOW() - make_interval(days => $1)
          )::BIGINT AS logged_in_period,
          COUNT(*) FILTER (
            WHERE u.created_at >= NOW() - make_interval(days => $1)
          )::BIGINT AS new_registrations_period
        FROM xcore_users u
        WHERE NOT ('platform_admin' = ANY(u.roles))
          AND lower(u.email) NOT LIKE '%@xcore.test'
          AND lower(u.email) NOT LIKE '%@example.%'
        "#,
    )
    .bind(period_days)
    .fetch_one(pool)
    .await?;

    let study_row = sqlx::query_as::<_, StudyAggRow>(
        r#"
        WITH monitored_studies AS (
          SELECT
            s.id,
            s.modality,
            s.status,
            s.size_in_bytes,
            s.created_at,
            COALESCE(ser.has_3d, FALSE) AS series_has_3d,
            COALESCE(ser.has_2d, FALSE) AS series_has_2d,
            COALESCE(ser.series_count, 0) AS series_count
          FROM imaging_studies s
          LEFT JOIN xcore_users u ON u.id = s.dentist_id
          LEFT JOIN LATERAL (
            SELECT
              COUNT(*)::BIGINT AS series_count,
              BOOL_OR(UPPER(COALESCE(se.modality, '')) IN ('CBCT', 'CT') OR se.num_slices > 1) AS has_3d,
              BOOL_OR(
                NOT (UPPER(COALESCE(se.modality, '')) IN ('CBCT', 'CT') OR se.num_slices > 1)
                AND UPPER(COALESCE(se.modality, '')) IN (
                  'PX', 'DX', 'IO', 'CR', 'XC', 'OT', 'OP',
                  'PANORAMIC', 'CEPH', 'CEPHALOMETRIC', 'PERIAPICAL',
                  'INTRAORAL', 'BITEWING', 'OCCLUSAL', '2D', 'XRAY'
                )
              ) AS has_2d
            FROM imaging_series se
            WHERE se.study_id = s.id
          ) ser ON TRUE
          WHERE s.dentist_id IS NULL
             OR (
               lower(u.email) NOT LIKE '%@xcore.test'
               AND lower(u.email) NOT LIKE '%@example.%'
             )
        ),
        classified AS (
          SELECT
            ms.*,
            CASE
              WHEN ms.series_count > 0 AND ms.series_has_3d AND ms.series_has_2d THEN 'mixed'
              WHEN ms.series_count > 0 AND ms.series_has_3d THEN 'cbct_3d'
              WHEN ms.series_count > 0 AND ms.series_has_2d THEN 'standalone_2d'
              WHEN ms.series_count = 0 AND UPPER(COALESCE(ms.modality, '')) IN ('CBCT', 'CT') THEN 'cbct_3d'
              WHEN ms.series_count = 0 AND UPPER(COALESCE(ms.modality, '')) IN (
                'PX', 'DX', 'IO', 'CR', 'XC', 'OT', 'OP',
                'PANORAMIC', 'CEPH', 'CEPHALOMETRIC', 'PERIAPICAL',
                'INTRAORAL', 'BITEWING', 'OCCLUSAL', '2D', 'XRAY'
              ) THEN 'standalone_2d'
              ELSE 'unknown'
            END AS modality_kind
          FROM monitored_studies ms
        )
        SELECT
          COUNT(*)::BIGINT AS total_owned,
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
          COUNT(*) FILTER (WHERE created_at >= NOW() - make_interval(days => $1))::BIGINT AS studies_uploaded_period
        FROM classified
        "#,
    )
    .bind(period_days)
    .fetch_one(pool)
    .await?;

    let series_shares_row = sqlx::query_as::<_, SeriesAndSharesAggRow>(
        r#"
        SELECT
          (SELECT COUNT(*)::BIGINT
           FROM imaging_series se
           INNER JOIN imaging_studies s ON s.id = se.study_id
           LEFT JOIN xcore_users u ON u.id = s.dentist_id
           WHERE s.dentist_id IS NULL
              OR (lower(u.email) NOT LIKE '%@xcore.test' AND lower(u.email) NOT LIKE '%@example.%')
          ) AS total_series,
          (SELECT COUNT(*)::BIGINT
           FROM imaging_series se
           INNER JOIN imaging_studies s ON s.id = se.study_id
           LEFT JOIN xcore_users u ON u.id = s.dentist_id
           WHERE (s.dentist_id IS NULL
                  OR (lower(u.email) NOT LIKE '%@xcore.test' AND lower(u.email) NOT LIKE '%@example.%'))
             AND (UPPER(COALESCE(se.modality, '')) IN ('CBCT', 'CT') OR se.num_slices > 1)
          ) AS cbct_3d_series,
          (SELECT COUNT(*)::BIGINT
           FROM imaging_series se
           INNER JOIN imaging_studies s ON s.id = se.study_id
           LEFT JOIN xcore_users u ON u.id = s.dentist_id
           WHERE (s.dentist_id IS NULL
                  OR (lower(u.email) NOT LIKE '%@xcore.test' AND lower(u.email) NOT LIKE '%@example.%'))
             AND NOT (UPPER(COALESCE(se.modality, '')) IN ('CBCT', 'CT') OR se.num_slices > 1)
             AND UPPER(COALESCE(se.modality, '')) IN (
               'PX', 'DX', 'IO', 'CR', 'XC', 'OT', 'OP',
               'PANORAMIC', 'CEPH', 'CEPHALOMETRIC', 'PERIAPICAL',
               'INTRAORAL', 'BITEWING', 'OCCLUSAL', '2D', 'XRAY'
             )
          ) AS radiograph_2d_series,
          (SELECT COUNT(*)::BIGINT
           FROM study_dentist_shares sh
           INNER JOIN xcore_users u ON u.id = sh.owner_dentist_id
           WHERE sh.revoked_at IS NULL
             AND lower(u.email) NOT LIKE '%@xcore.test'
             AND lower(u.email) NOT LIKE '%@example.%'
          ) AS active_dentist_shares,
          (SELECT COUNT(*)::BIGINT
           FROM analysis_case_shares cs
           INNER JOIN xcore_users u ON u.id = cs.owner_dentist_id
           WHERE cs.revoked_at IS NULL
             AND lower(u.email) NOT LIKE '%@xcore.test'
             AND lower(u.email) NOT LIKE '%@example.%'
          ) AS active_case_shares,
          (SELECT COUNT(*)::BIGINT
           FROM study_shares ps
           INNER JOIN imaging_studies s ON s.id = ps.study_id
           LEFT JOIN xcore_users u ON u.id = s.dentist_id
           WHERE ps.expires_at > NOW()
             AND (s.dentist_id IS NULL
                  OR (lower(u.email) NOT LIKE '%@xcore.test' AND lower(u.email) NOT LIKE '%@example.%'))
          ) AS active_public_shares
        "#,
    )
    .fetch_one(pool)
    .await?;

    let storage_row = sqlx::query_as::<_, StorageAggRow>(
        r#"
        SELECT
          COALESCE(q_agg.total_usage, 0)::BIGINT AS total_logical_usage_bytes,
          COALESCE(q_agg.total_limit, 0)::BIGINT AS total_allocated_quota_bytes,
          COALESCE(q_agg.accounts_with_quota, 0)::BIGINT AS accounts_with_quota,
          COALESCE(q_agg.accounts_nearing_quota, 0)::BIGINT AS accounts_nearing_quota,
          COALESCE(q_agg.accounts_exceeding_quota, 0)::BIGINT AS accounts_exceeding_quota,
          COALESCE(cap_agg.capture_count, 0)::BIGINT AS derived_capture_count,
          COALESCE(cap_agg.capture_bytes, 0)::BIGINT AS derived_capture_logical_bytes
        FROM (
          SELECT
            COALESCE(SUM(q.storage_usage), 0)::BIGINT AS total_usage,
            COALESCE(SUM(q.storage_limit), 0)::BIGINT AS total_limit,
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
            COALESCE(SUM(c.byte_size), 0)::BIGINT AS capture_bytes
          FROM derived_captures c
          INNER JOIN xcore_users u ON u.id = c.dentist_id
          WHERE lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
        ) cap_agg
        "#,
    )
    .fetch_one(pool)
    .await?;

    let academic_row = sqlx::query_as::<_, AcademicAggRow>(
        r#"
        SELECT
          COUNT(*)::BIGINT AS total_submissions,
          COUNT(*) FILTER (WHERE a.status = 'pending')::BIGINT AS pending_submissions,
          COUNT(*) FILTER (WHERE a.status = 'revision_requested')::BIGINT AS revision_requested_submissions,
          COUNT(*) FILTER (WHERE a.status = 'approved')::BIGINT AS approved_submissions,
          COUNT(*) FILTER (WHERE a.status = 'rejected')::BIGINT AS rejected_submissions
        FROM student_supervisor_approvals a
        INNER JOIN xcore_users u ON u.id = a.student_user_id
        WHERE lower(u.email) NOT LIKE '%@xcore.test'
          AND lower(u.email) NOT LIKE '%@example.%'
        "#,
    )
    .fetch_one(pool)
    .await?;

    let trend_rows = sqlx::query_as::<_, DailyTrendRow>(
        r#"
        WITH days AS (
          SELECT generate_series(
            (CURRENT_DATE - ($1 - 1) * INTERVAL '1 day')::DATE,
            CURRENT_DATE,
            INTERVAL '1 day'
          )::DATE AS day
        ),
        reg_daily AS (
          SELECT (u.created_at AT TIME ZONE 'UTC')::DATE AS day, COUNT(*)::BIGINT AS cnt
          FROM xcore_users u
          WHERE NOT ('platform_admin' = ANY(u.roles))
            AND lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
            AND u.created_at >= (CURRENT_DATE - ($1 - 1) * INTERVAL '1 day')::TIMESTAMPTZ
          GROUP BY 1
        ),
        login_daily AS (
          SELECT (u.last_login_at AT TIME ZONE 'UTC')::DATE AS day, COUNT(*)::BIGINT AS cnt
          FROM xcore_users u
          WHERE NOT ('platform_admin' = ANY(u.roles))
            AND lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
            AND u.last_login_at IS NOT NULL
            AND u.last_login_at >= (CURRENT_DATE - ($1 - 1) * INTERVAL '1 day')::TIMESTAMPTZ
          GROUP BY 1
        ),
        study_daily AS (
          SELECT (s.created_at AT TIME ZONE 'UTC')::DATE AS day, COUNT(*)::BIGINT AS cnt
          FROM imaging_studies s
          LEFT JOIN xcore_users u ON u.id = s.dentist_id
          WHERE (s.dentist_id IS NULL
                 OR (lower(u.email) NOT LIKE '%@xcore.test' AND lower(u.email) NOT LIKE '%@example.%'))
            AND s.created_at >= (CURRENT_DATE - ($1 - 1) * INTERVAL '1 day')::TIMESTAMPTZ
          GROUP BY 1
        )
        SELECT
          d.day,
          COALESCE(r.cnt, 0)::BIGINT AS registrations,
          COALESCE(st.cnt, 0)::BIGINT AS studies,
          COALESCE(l.cnt, 0)::BIGINT AS logged_in_users
        FROM days d
        LEFT JOIN reg_daily r ON r.day = d.day
        LEFT JOIN study_daily st ON st.day = d.day
        LEFT JOIN login_daily l ON l.day = d.day
        ORDER BY d.day ASC
        "#,
    )
    .bind(period_days)
    .fetch_all(pool)
    .await?;

    let trends = trend_rows
        .into_iter()
        .map(|row| DailyCountPoint {
            date: row.day.format("%Y-%m-%d").to_string(),
            registrations: row.registrations,
            studies: row.studies,
            logged_in_users: row.logged_in_users,
        })
        .collect();

    let (ai_requests, ai_known_tokens): (i64, Option<i64>) = sqlx::query_as(
        r#"
        SELECT
          COUNT(*)::BIGINT,
          SUM(total_tokens)::BIGINT
        FROM xcore_ai_usage_events
        WHERE created_at >= NOW() - make_interval(days => $1)
        "#,
    )
    .bind(period_days)
    .fetch_one(pool)
    .await?;

    let ai_usage = if ai_requests > 0 {
        OverviewAiUsageStatus {
            tracked: true,
            status: "tracked".to_string(),
            message: format!(
                "Telemetri AI Copilot aktif ({ai_requests} permintaan tercatat dalam {period_days} hari terakhir)."
            ),
            total_requests: Some(ai_requests),
            known_total_tokens: ai_known_tokens,
        }
    } else {
        OverviewAiUsageStatus {
            tracked: true,
            status: "awaiting_events".to_string(),
            message: "Telemetri AI Copilot terpasang pada server, tetapi belum ada permintaan yang tercatat pada periode ini. Copilot tetap terbatas pada mode pengembangan yang diotorisasi.".to_string(),
            total_requests: Some(0),
            known_total_tokens: None,
        }
    };

    Ok(AdminOverviewResponse {
        generated_at: Utc::now(),
        period_days,
        accounts: OverviewAccountMetrics {
            total_registered: account_row.total_registered,
            dentists: account_row.dentists,
            students: account_row.students,
            pending_registrations: account_row.pending_registrations,
            approved_accounts: account_row.approved_accounts,
            rejected_accounts: account_row.rejected_accounts,
            enabled_accounts: account_row.enabled_accounts,
            disabled_accounts: account_row.disabled_accounts,
            logged_in_period: account_row.logged_in_period,
            new_registrations_period: account_row.new_registrations_period,
        },
        studies: OverviewStudyMetrics {
            total_owned: study_row.total_owned,
            ready_studies: study_row.ready_studies,
            processing_studies: study_row.processing_studies,
            failed_or_incomplete_studies: study_row.failed_or_incomplete_studies,
            cbct_3d_studies: study_row.cbct_3d_studies,
            standalone_2d_studies: study_row.standalone_2d_studies,
            mixed_modality_studies: study_row.mixed_modality_studies,
            unknown_modality_studies: study_row.unknown_modality_studies,
            total_series: series_shares_row.total_series,
            cbct_3d_series: series_shares_row.cbct_3d_series,
            radiograph_2d_series: series_shares_row.radiograph_2d_series,
            active_dentist_shares: series_shares_row.active_dentist_shares,
            active_case_shares: series_shares_row.active_case_shares,
            active_public_shares: series_shares_row.active_public_shares,
            studies_uploaded_period: study_row.studies_uploaded_period,
        },
        storage: OverviewStorageMetrics {
            total_logical_usage_bytes: storage_row.total_logical_usage_bytes,
            total_allocated_quota_bytes: storage_row.total_allocated_quota_bytes,
            accounts_with_quota: storage_row.accounts_with_quota,
            accounts_nearing_quota: storage_row.accounts_nearing_quota,
            accounts_exceeding_quota: storage_row.accounts_exceeding_quota,
            derived_capture_count: storage_row.derived_capture_count,
            derived_capture_logical_bytes: storage_row.derived_capture_logical_bytes,
        },
        academic: OverviewAcademicMetrics {
            total_submissions: academic_row.total_submissions,
            pending_submissions: academic_row.pending_submissions,
            revision_requested_submissions: academic_row.revision_requested_submissions,
            approved_submissions: academic_row.approved_submissions,
            rejected_submissions: academic_row.rejected_submissions,
        },
        ai_usage,
        trends,
    })
}

pub async fn get_admin_overview(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<AdminOverviewQuery>,
) -> Result<Json<AdminOverviewResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let period_days = validate_period_days(query.days)?;
    let pool = state.require_db()?;
    let response = load_admin_overview(pool, period_days).await?;
    Ok(Json(response))
}

#[cfg(test)]
pub(crate) static ADMIN_DB_TEST_MUTEX: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{header, Request, StatusCode};
    use http_body_util::BodyExt;
    use serde_json::Value;
    use sqlx::postgres::PgPoolOptions;
    use tower::ServiceExt;

    use crate::auth::{EmbedScope, JwtClaims};
    use crate::config::ServerConfig;
    use crate::{build_router, run_migrations};
    use jsonwebtoken::{encode, EncodingKey, Header};

    #[test]
    fn pagination_bounds_and_overflow() {
        assert_eq!(pagination(None, None), (1, 25, 0));
        assert_eq!(pagination(Some(0), Some(-1)), (1, 1, 0));
        assert_eq!(pagination(Some(-1), Some(0)), (1, 1, 0));
        assert_eq!(pagination(Some(2), Some(101)), (2, 100, 100));
        assert_eq!(pagination(Some(i64::MAX), Some(1)), (i64::MAX, 1, i64::MAX - 1));
        assert_eq!(pagination(Some(i64::MAX), Some(100)), (i64::MAX, 100, i64::MAX));
    }

    fn test_config() -> ServerConfig {
        let mut cfg = ServerConfig::from_env();
        cfg.jwt_secret = "test-admin-monitoring-secret".to_string();
        cfg
    }

    async fn isolated_test_pool() -> Option<PgPool> {
        let base_url = std::env::var("DATABASE_URL").ok()?;
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect(&base_url)
            .await
            .ok()?;
        run_migrations(&pool).await.ok()?;
        Some(pool)
    }

    fn issue_jwt(
        secret: &str,
        user_id: i64,
        roles: Vec<&str>,
        embed: Option<EmbedScope>,
    ) -> String {
        let now = Utc::now().timestamp() as usize;
        let claims = JwtClaims {
            sub: user_id.to_string(),
            roles: roles.into_iter().map(String::from).collect(),
            clinic_id: None,
            token_type: Some(if embed.is_some() {
                "embed".to_string()
            } else {
                "access".to_string()
            }),
            embed_scope: embed,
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
    fn validate_period_days_rejects_out_of_range() {
        assert_eq!(validate_period_days(None).unwrap(), 30);
        assert_eq!(validate_period_days(Some(7)).unwrap(), 7);
        assert_eq!(validate_period_days(Some(365)).unwrap(), 365);
        assert!(validate_period_days(Some(0)).is_err());
        assert!(validate_period_days(Some(-5)).is_err());
        assert!(validate_period_days(Some(366)).is_err());
    }

    #[tokio::test]
    async fn admin_overview_enforces_platform_admin_and_returns_real_aggregates() {
        let _guard = ADMIN_DB_TEST_MUTEX.lock().await;
        let Some(pool) = isolated_test_pool().await else {
            eprintln!("SKIPPED: DATABASE_URL not set or unreachable");
            return;
        };

        let cfg = test_config();
        let secret = cfg.jwt_secret.clone();
        let app = build_router(AppState::new(cfg, Some(pool.clone())));

        // 1. Unauthenticated -> 401
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/admin/overview")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

        let tag = uuid::Uuid::new_v4().simple().to_string();

        // Real DB users so AuthenticatedUser extractor validates active accounts + roles
        let admin_user_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status)
            VALUES ($1, 'hash', 'Platform Admin Test', ARRAY['platform_admin', 'dentist']::text[], TRUE, 'approved')
            RETURNING id
            "#,
        )
        .bind(format!("adm-root-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let staff_user_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status)
            VALUES ($1, 'hash', 'Clinic Staff Test', ARRAY['clinic_staff']::text[], TRUE, 'approved')
            RETURNING id
            "#,
        )
        .bind(format!("adm-staff-{tag}@xcore.test"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let dentist_email = format!("adm-dent-{tag}@serene-mon.local");
        let student_email = format!("adm-stud-{tag}@serene-mon.local");
        let pending_email = format!("adm-pend-{tag}@serene-mon.local");

        // Snapshot BEFORE adding monitored test accounts
        let admin_token = issue_jwt(
            &secret,
            admin_user_id,
            vec!["platform_admin", "dentist"],
            None,
        );

        let before_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/admin/overview?days=30")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(before_resp.status(), StatusCode::OK);
        let before_bytes = before_resp.into_body().collect().await.unwrap().to_bytes();
        let before: Value = serde_json::from_slice(&before_bytes).unwrap();

        let dentist_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status, last_login_at)
            VALUES ($1, 'hash', 'Dr. Monitor', ARRAY['dentist']::text[], TRUE, 'approved', NOW())
            RETURNING id
            "#,
        )
        .bind(&dentist_email)
        .fetch_one(&pool)
        .await
        .unwrap();

        let student_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status)
            VALUES ($1, 'hash', 'Student Monitor', ARRAY['student']::text[], TRUE, 'approved')
            RETURNING id
            "#,
        )
        .bind(&student_email)
        .fetch_one(&pool)
        .await
        .unwrap();

        let pending_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status)
            VALUES ($1, 'hash', 'Pending Dentist', ARRAY['dentist']::text[], FALSE, 'pending')
            RETURNING id
            "#,
        )
        .bind(&pending_email)
        .fetch_one(&pool)
        .await
        .unwrap();

        // 2. Non-admin roles (dentist, student, clinic_staff) -> 403
        for (uid, roles) in [
            (dentist_id, vec!["dentist"]),
            (student_id, vec!["student"]),
            (staff_user_id, vec!["clinic_staff"]),
        ] {
            let token = issue_jwt(&secret, uid, roles, None);
            let resp = app
                .clone()
                .oneshot(
                    Request::builder()
                        .uri("/api/v1/admin/overview")
                        .header(header::AUTHORIZATION, format!("Bearer {token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        }

        // 3. Embed-scoped token even with platform_admin role -> 403
        let embed_token = issue_jwt(
            &secret,
            admin_user_id,
            vec!["platform_admin"],
            Some(EmbedScope {
                readonly: true,
                ..EmbedScope::default()
            }),
        );
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/admin/overview")
                    .header(header::AUTHORIZATION, format!("Bearer {embed_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);

        // Insert 1 ready CBCT study, 1 zero-size ready study (must NOT count as ready), 1 ready 2D study
        let cbct_study_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO imaging_studies (dentist_id, study_date, modality, folder_name, status, size_in_bytes)
            VALUES ($1, CURRENT_DATE, 'CBCT', $2, 'ready', 52428800)
            RETURNING id
            "#,
        )
        .bind(dentist_id)
        .bind(format!("adm_cbct_{tag}"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let zero_study_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO imaging_studies (dentist_id, study_date, modality, folder_name, status, size_in_bytes)
            VALUES ($1, CURRENT_DATE, 'PANORAMIC', $2, 'ready', 0)
            RETURNING id
            "#,
        )
        .bind(student_id)
        .bind(format!("adm_zero_{tag}"))
        .fetch_one(&pool)
        .await
        .unwrap();

        // Share CBCT study to student: must NOT inflate total_owned!
        sqlx::query(
            r#"
            INSERT INTO study_dentist_shares (study_id, owner_dentist_id, recipient_dentist_id, created_by)
            VALUES ($1, $2, $3, $2)
            "#,
        )
        .bind(cbct_study_id)
        .bind(dentist_id)
        .bind(student_id)
        .execute(&pool)
        .await
        .unwrap();

        // Add 1 pending student submission
        let approval_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO student_supervisor_approvals (student_user_id, supervisor_dentist_id, study_id, status)
            VALUES ($1, $2, $3, 'pending')
            RETURNING id
            "#,
        )
        .bind(student_id)
        .bind(dentist_id)
        .bind(zero_study_id)
        .fetch_one(&pool)
        .await
        .unwrap();

        let after_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/admin/overview?days=30")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(after_resp.status(), StatusCode::OK);
        let after_bytes = after_resp.into_body().collect().await.unwrap().to_bytes();
        let after: Value = serde_json::from_slice(&after_bytes).unwrap();

        // Cleanup synthetic records before asserting
        let _ = sqlx::query("DELETE FROM student_supervisor_approvals WHERE id = $1")
            .bind(approval_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM imaging_studies WHERE id = ANY($1)")
            .bind(vec![cbct_study_id, zero_study_id])
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM xcore_users WHERE id = ANY($1)")
            .bind(vec![
                dentist_id,
                student_id,
                pending_id,
                admin_user_id,
                staff_user_id,
            ])
            .execute(&pool)
            .await;

        assert_eq!(
            after["accounts"]["total_registered"].as_i64().unwrap()
                - before["accounts"]["total_registered"].as_i64().unwrap(),
            3
        );
        assert_eq!(
            after["accounts"]["dentists"].as_i64().unwrap()
                - before["accounts"]["dentists"].as_i64().unwrap(),
            2
        );
        assert_eq!(
            after["accounts"]["students"].as_i64().unwrap()
                - before["accounts"]["students"].as_i64().unwrap(),
            1
        );
        assert_eq!(
            after["accounts"]["pending_registrations"].as_i64().unwrap()
                - before["accounts"]["pending_registrations"]
                    .as_i64()
                    .unwrap(),
            1
        );
        assert_eq!(
            after["accounts"]["logged_in_period"].as_i64().unwrap()
                - before["accounts"]["logged_in_period"].as_i64().unwrap(),
            1
        );
        assert_eq!(
            after["studies"]["total_owned"].as_i64().unwrap()
                - before["studies"]["total_owned"].as_i64().unwrap(),
            2
        );
        assert_eq!(
            after["studies"]["ready_studies"].as_i64().unwrap()
                - before["studies"]["ready_studies"].as_i64().unwrap(),
            1
        );
        assert_eq!(
            after["studies"]["failed_or_incomplete_studies"]
                .as_i64()
                .unwrap()
                - before["studies"]["failed_or_incomplete_studies"]
                    .as_i64()
                    .unwrap(),
            1
        );
        assert_eq!(
            after["studies"]["active_dentist_shares"].as_i64().unwrap()
                - before["studies"]["active_dentist_shares"].as_i64().unwrap(),
            1
        );
        assert_eq!(
            after["academic"]["pending_submissions"].as_i64().unwrap()
                - before["academic"]["pending_submissions"].as_i64().unwrap(),
            1
        );
        assert_eq!(after["ai_usage"]["tracked"].as_bool(), Some(true));
        assert_eq!(after["trends"].as_array().map(|a| a.len()), Some(30));
    }

    #[tokio::test]
    async fn all_admin_monitoring_endpoints_enforce_security_matrix_and_cross_page_consistency() {
        let _guard = ADMIN_DB_TEST_MUTEX.lock().await;
        let Some(pool) = isolated_test_pool().await else {
            return;
        };

        let cfg = test_config();
        let secret = cfg.jwt_secret.clone();
        let app = build_router(AppState::new(cfg, Some(pool.clone())));
        let tag = uuid::Uuid::new_v4().simple().to_string();

        let admin_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Admin Matrix', ARRAY['platform_admin']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("mat-adm-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let dentist_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Dentist Matrix', ARRAY['dentist']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("mat-dent-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let student_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Student Matrix', ARRAY['student']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("mat-stud-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let staff_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Staff Matrix', ARRAY['clinic_staff']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("mat-staff-{tag}@xcore.test"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let study_id: i64 = sqlx::query_scalar(
            "INSERT INTO imaging_studies (dentist_id, study_date, modality, folder_name, status, size_in_bytes) VALUES ($1, CURRENT_DATE, 'CBCT', $2, 'ready', 4096) RETURNING id",
        )
        .bind(dentist_id)
        .bind(format!("mat_study_{tag}"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let endpoints = vec![
            "/api/v1/admin/overview".to_string(),
            "/api/v1/admin/users".to_string(),
            format!("/api/v1/admin/users/{dentist_id}"),
            "/api/v1/admin/studies".to_string(),
            format!("/api/v1/admin/studies/{study_id}/summary"),
            "/api/v1/admin/storage/summary".to_string(),
            "/api/v1/admin/storage/users".to_string(),
            "/api/v1/admin/storage/breakdown".to_string(),
            "/api/v1/admin/ai-usage/summary".to_string(),
            "/api/v1/admin/ai-usage/trends".to_string(),
            "/api/v1/admin/ai-usage/users".to_string(),
            "/api/v1/admin/ai-usage/models".to_string(),
            "/api/v1/admin/ai-usage/requests".to_string(),
            "/api/v1/admin/activity".to_string(),
            "/api/v1/admin/system-health".to_string(),
            "/api/v1/admin/audit-logs".to_string(),
        ];

        let expired_claims = JwtClaims {
            sub: admin_id.to_string(),
            roles: vec!["platform_admin".to_string()],
            clinic_id: None,
            token_type: Some("access".to_string()),
            embed_scope: None,
            iat: 1_600_000_000,
            exp: 1_600_000_100,
        };
        let expired_token = encode(
            &Header::default(),
            &expired_claims,
            &EncodingKey::from_secret(secret.as_bytes()),
        )
        .unwrap();

        let dent_token = issue_jwt(&secret, dentist_id, vec!["dentist"], None);
        let stud_token = issue_jwt(&secret, student_id, vec!["student"], None);
        let staff_token = issue_jwt(&secret, staff_id, vec!["clinic_staff"], None);
        let embed_token = issue_jwt(
            &secret,
            admin_id,
            vec!["platform_admin"],
            Some(EmbedScope {
                readonly: true,
                ..EmbedScope::default()
            }),
        );
        let admin_token = issue_jwt(&secret, admin_id, vec!["platform_admin"], None);

        // Security matrix across ALL 16 new admin endpoints
        for uri in &endpoints {
            // Unauthenticated -> 401
            let r_none = app
                .clone()
                .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(r_none.status(), StatusCode::UNAUTHORIZED, "unauth {uri}");

            // Expired token -> 401
            let r_exp = app
                .clone()
                .oneshot(
                    Request::builder()
                        .uri(uri)
                        .header(header::AUTHORIZATION, format!("Bearer {expired_token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(r_exp.status(), StatusCode::UNAUTHORIZED, "expired {uri}");

            // Dentist, Student, Clinic Staff, Embed -> 403
            for (label, tok) in [
                ("dentist", &dent_token),
                ("student", &stud_token),
                ("clinic_staff", &staff_token),
                ("embed", &embed_token),
            ] {
                let r_forb = app
                    .clone()
                    .oneshot(
                        Request::builder()
                            .uri(uri)
                            .header(header::AUTHORIZATION, format!("Bearer {tok}"))
                            .body(Body::empty())
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                assert_eq!(
                    r_forb.status(),
                    StatusCode::FORBIDDEN,
                    "{label} should be forbidden on {uri}"
                );
            }

            // Platform admin -> 200
            let r_ok = app
                .clone()
                .oneshot(
                    Request::builder()
                        .uri(uri)
                        .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(
                r_ok.status(),
                StatusCode::OK,
                "admin should get 200 on {uri}"
            );
        }

        // Cross-page consistency checks
        let fetch_json = |uri: &str| {
            let app = app.clone();
            let tok = admin_token.clone();
            let uri = uri.to_string();
            async move {
                let resp = app
                    .oneshot(
                        Request::builder()
                            .uri(&uri)
                            .header(header::AUTHORIZATION, format!("Bearer {tok}"))
                            .body(Body::empty())
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                assert_eq!(resp.status(), StatusCode::OK);
                let bytes = resp.into_body().collect().await.unwrap().to_bytes();
                serde_json::from_slice::<Value>(&bytes).unwrap()
            }
        };

        sqlx::query(
            "INSERT INTO xcore_storage_quotas (user_id, storage_usage, storage_limit)
             VALUES ($1, 79999, 100000), ($2, 80000, 100000)",
        )
        .bind(dentist_id)
        .bind(student_id)
        .execute(&pool)
        .await
        .unwrap();
        let ov = fetch_json("/api/v1/admin/overview?days=30").await;
        let near = fetch_json(&format!("/api/v1/admin/storage/users?quota_state=nearing&q={tag}")).await;
        assert_eq!(near["pagination"]["total_items"], 1);
        assert_eq!(near["users"][0]["user_id"], student_id);
        let detail = fetch_json(&format!("/api/v1/admin/users/{dentist_id}")).await;
        assert_eq!(detail["storage"]["is_nearing_quota"], false);

        let beyond = fetch_json(&format!(
            "/api/v1/admin/users?q={tag}&page=3&page_size=1"
        ))
        .await;
        assert_eq!(beyond["pagination"]["total_items"], 2);
        assert_eq!(beyond["pagination"]["total_pages"], 2);
        assert_eq!(beyond["users"].as_array().unwrap().len(), 0);

        let users_all = fetch_json("/api/v1/admin/users?page=1&page_size=1").await;
        let users_dent = fetch_json("/api/v1/admin/users?role=dentist&page=1&page_size=1").await;
        let users_stud = fetch_json("/api/v1/admin/users?role=student&page=1&page_size=1").await;
        let studies = fetch_json("/api/v1/admin/studies?page=1&page_size=1").await;
        let storage = fetch_json("/api/v1/admin/storage/summary").await;

        assert_eq!(
            ov["accounts"]["dentists"].as_i64(),
            users_all["summary"]["dentists"].as_i64()
        );
        assert_eq!(
            ov["accounts"]["dentists"].as_i64(),
            users_dent["pagination"]["total_items"].as_i64()
        );
        assert_eq!(
            ov["accounts"]["students"].as_i64(),
            users_all["summary"]["students"].as_i64()
        );
        assert_eq!(
            ov["accounts"]["students"].as_i64(),
            users_stud["pagination"]["total_items"].as_i64()
        );
        assert_eq!(
            ov["studies"]["total_owned"].as_i64(),
            studies["summary"]["total_studies"].as_i64()
        );
        assert_eq!(
            ov["storage"]["total_logical_usage_bytes"].as_i64(),
            storage["logical"]["total_used_quota_bytes"].as_i64()
        );

        // Cleanup
        let _ = sqlx::query("DELETE FROM imaging_studies WHERE id = $1")
            .bind(study_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM xcore_users WHERE id = ANY($1)")
            .bind(vec![admin_id, dentist_id, student_id, staff_id])
            .execute(&pool)
            .await;
    }
}
