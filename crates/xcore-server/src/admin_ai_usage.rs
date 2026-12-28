use axum::extract::{Query, State};
use axum::Json;
use chrono::{DateTime, Datelike, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use crate::admin_registrations::require_platform_admin;
use crate::admin_studies::parse_date_param;
use crate::admin_users::{resolve_primary_role, PaginationMeta};
use crate::ai_usage::PRICING_VERSION;
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

const DEFAULT_PAGE_SIZE: i64 = 25;
const MAX_PAGE_SIZE: i64 = 100;

#[derive(Debug, Deserialize)]
pub struct AiUsageFilterQuery {
    #[serde(default)]
    pub range: Option<String>,
    #[serde(default)]
    pub from_date: Option<String>,
    #[serde(default)]
    pub to_date: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub user_id: Option<i64>,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub page: Option<i64>,
    #[serde(default)]
    pub page_size: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct ResolvedAiFilters {
    pub from_date: NaiveDate,
    pub to_date: NaiveDate,
    pub role: Option<String>,
    pub user_id: Option<i64>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub status: Option<String>,
}

pub fn resolve_ai_filters(query: &AiUsageFilterQuery) -> Result<ResolvedAiFilters, ApiError> {
    let today = Utc::now().date_naive();
    let custom_from = parse_date_param(query.from_date.as_deref(), "from_date")?;
    let custom_to = parse_date_param(query.to_date.as_deref(), "to_date")?;

    let (from_date, to_date) = if custom_from.is_some() || custom_to.is_some() {
        let to = custom_to.unwrap_or(today);
        let from = custom_from.unwrap_or_else(|| to - Duration::days(29));
        (from, to)
    } else {
        match query
            .range
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some("today") => (today, today),
            Some("7d") => (today - Duration::days(6), today),
            Some("this_month") => {
                let first =
                    NaiveDate::from_ymd_opt(today.year(), today.month(), 1).unwrap_or(today);
                (first, today)
            }
            None | Some("30d") => (today - Duration::days(29), today),
            Some("90d") => (today - Duration::days(89), today),
            Some(_) => {
                return Err(ApiError::bad_request(
                    "invalid_range",
                    "Parameter range harus today, 7d, 30d, 90d, atau this_month.",
                ))
            }
        }
    };

    if from_date > to_date {
        return Err(ApiError::bad_request(
            "invalid_date_range",
            "from_date tidak boleh melebihi to_date.",
        ));
    }
    if (to_date - from_date).num_days() > 366 {
        return Err(ApiError::bad_request(
            "date_range_too_large",
            "Rentang tanggal maksimal adalah 366 hari.",
        ));
    }

    let role = match query
        .role
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some("dentist") => Some("dentist".to_string()),
        Some("student") => Some("student".to_string()),
        Some("unattributed") => Some("unattributed".to_string()),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_role_filter",
                "Filter role harus dentist, student, unattributed, atau all.",
            ))
        }
    };

    let status = match query
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some(s @ ("success" | "error" | "aborted" | "refused" | "budget_exceeded")) => {
            Some(s.to_string())
        }
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_status_filter",
                "Filter status AI tidak valid.",
            ))
        }
    };

    let provider = query
        .provider
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
        .map(String::from);

    let model = query
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
        .map(String::from);

    Ok(ResolvedAiFilters {
        from_date,
        to_date,
        role,
        user_id: query.user_id,
        provider,
        model,
        status,
    })
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminAiSummaryResponse {
    pub from_date: String,
    pub to_date: String,
    pub telemetry_configured: bool,
    pub pricing_version: &'static str,
    pub total_requests: i64,
    pub successful_requests: i64,
    pub failed_requests: i64,
    pub aborted_requests: i64,
    pub incomplete_usage_requests: i64,
    pub unattributed_requests: i64,
    pub known_input_tokens: i64,
    pub known_output_tokens: i64,
    pub known_cache_creation_tokens: i64,
    pub known_cache_read_tokens: i64,
    pub known_total_tokens: i64,
    pub avg_duration_ms: Option<f64>,
    pub reported_cost_usd: Option<f64>,
    pub estimated_cost_usd: Option<f64>,
    pub unknown_cost_requests: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiTrendPoint {
    pub date: String,
    pub requests: i64,
    pub successful_requests: i64,
    pub failed_requests: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_tokens: i64,
    pub total_tokens: i64,
    pub reported_cost_usd: Option<f64>,
    pub estimated_cost_usd: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminAiTrendsResponse {
    pub from_date: String,
    pub to_date: String,
    pub points: Vec<AiTrendPoint>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiUserConsumerItem {
    pub user_id: Option<i64>,
    pub full_name: String,
    pub email: Option<String>,
    pub primary_role: String,
    pub total_requests: i64,
    pub failed_requests: i64,
    pub incomplete_requests: i64,
    pub known_input_tokens: i64,
    pub known_output_tokens: i64,
    pub known_total_tokens: i64,
    pub estimated_cost_usd: Option<f64>,
    pub reported_cost_usd: Option<f64>,
    pub last_request_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiRoleUsageItem {
    pub role: String,
    pub requests: i64,
    pub failed_requests: i64,
    pub known_total_tokens: i64,
    pub estimated_cost_usd: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminAiUsersResponse {
    pub users: Vec<AiUserConsumerItem>,
    pub by_role: Vec<AiRoleUsageItem>,
    pub pagination: PaginationMeta,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiModelUsageItem {
    pub provider: String,
    pub model: String,
    pub requests: i64,
    pub successful_requests: i64,
    pub failed_requests: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub cache_tokens: i64,
    pub total_tokens: i64,
    pub avg_duration_ms: Option<f64>,
    pub reported_cost_usd: Option<f64>,
    pub estimated_cost_usd: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminAiModelsResponse {
    pub models: Vec<AiModelUsageItem>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiRequestHistoryItem {
    pub id: i64,
    pub created_at: DateTime<Utc>,
    pub user_id: Option<i64>,
    pub user_name: Option<String>,
    pub user_email: Option<String>,
    pub user_role: String,
    pub provider: String,
    pub model: Option<String>,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub cache_creation_tokens: Option<i64>,
    pub cache_read_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
    pub duration_ms: Option<i64>,
    pub status: String,
    pub accounting_source: String,
    pub auth_mode: String,
    pub usage_complete: bool,
    pub tool_call_count: i32,
    pub reported_cost_usd: Option<f64>,
    pub estimated_cost_usd: Option<f64>,
    pub cost_status: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminAiRequestsResponse {
    pub requests: Vec<AiRequestHistoryItem>,
    pub pagination: PaginationMeta,
}

#[derive(Debug, FromRow)]
struct SummaryDbRow {
    total_requests: i64,
    successful_requests: i64,
    failed_requests: i64,
    aborted_requests: i64,
    incomplete_usage_requests: i64,
    unattributed_requests: i64,
    known_input_tokens: i64,
    known_output_tokens: i64,
    known_cache_creation_tokens: i64,
    known_cache_read_tokens: i64,
    known_total_tokens: i64,
    avg_duration_ms: Option<f64>,
    reported_cost_usd: Option<f64>,
    estimated_cost_usd: Option<f64>,
    unknown_cost_requests: i64,
}

#[derive(Debug, FromRow)]
struct TrendDbRow {
    day: NaiveDate,
    requests: i64,
    successful_requests: i64,
    failed_requests: i64,
    input_tokens: i64,
    output_tokens: i64,
    cache_tokens: i64,
    total_tokens: i64,
    reported_cost_usd: Option<f64>,
    estimated_cost_usd: Option<f64>,
}

#[derive(Debug, FromRow)]
struct UserConsumerDbRow {
    user_id: Option<i64>,
    full_name: Option<String>,
    email: Option<String>,
    roles: Option<Vec<String>>,
    total_requests: i64,
    failed_requests: i64,
    incomplete_requests: i64,
    known_input_tokens: i64,
    known_output_tokens: i64,
    known_total_tokens: i64,
    estimated_cost_usd: Option<f64>,
    reported_cost_usd: Option<f64>,
    last_request_at: Option<DateTime<Utc>>,
    total_filtered: i64,
}

#[derive(Debug, FromRow)]
struct RoleUsageDbRow {
    role: String,
    requests: i64,
    failed_requests: i64,
    known_total_tokens: i64,
    estimated_cost_usd: Option<f64>,
}

#[derive(Debug, FromRow)]
struct ModelUsageDbRow {
    provider: String,
    model: String,
    requests: i64,
    successful_requests: i64,
    failed_requests: i64,
    input_tokens: i64,
    output_tokens: i64,
    cache_tokens: i64,
    total_tokens: i64,
    avg_duration_ms: Option<f64>,
    reported_cost_usd: Option<f64>,
    estimated_cost_usd: Option<f64>,
}

#[derive(Debug, FromRow)]
struct RequestHistoryDbRow {
    id: i64,
    created_at: DateTime<Utc>,
    user_id: Option<i64>,
    user_name: Option<String>,
    user_email: Option<String>,
    user_roles: Option<Vec<String>>,
    provider: String,
    model: Option<String>,
    input_tokens: Option<i64>,
    output_tokens: Option<i64>,
    cache_creation_tokens: Option<i64>,
    cache_read_tokens: Option<i64>,
    total_tokens: Option<i64>,
    duration_ms: Option<i64>,
    status: String,
    accounting_source: String,
    auth_mode: String,
    usage_complete: bool,
    tool_call_count: i32,
    reported_cost_usd: Option<f64>,
    estimated_cost_usd: Option<f64>,
    total_filtered: i64,
}

const SHARED_FILTER_WHERE: &str = r#"
  WHERE (e.created_at AT TIME ZONE 'UTC')::DATE >= $1
    AND (e.created_at AT TIME ZONE 'UTC')::DATE <= $2
    AND (
      $3::TEXT IS NULL
      OR ($3 = 'unattributed' AND e.user_id IS NULL)
      OR ($3 = 'student' AND u.roles IS NOT NULL AND 'student' = ANY(u.roles))
      OR ($3 = 'dentist' AND u.roles IS NOT NULL AND 'dentist' = ANY(u.roles) AND NOT ('student' = ANY(u.roles)))
    )
    AND ($4::BIGINT IS NULL OR e.user_id = $4)
    AND ($5::TEXT IS NULL OR lower(e.provider) = lower($5))
    AND ($6::TEXT IS NULL OR lower(COALESCE(e.model, '')) = lower($6))
    AND ($7::TEXT IS NULL OR e.status = $7)
"#;

pub async fn get_admin_ai_summary(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<AiUsageFilterQuery>,
) -> Result<Json<AdminAiSummaryResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let f = resolve_ai_filters(&query)?;
    let pool = state.require_db()?;

    let sql = format!(
        r#"
        SELECT
          COUNT(*)::BIGINT AS total_requests,
          COUNT(*) FILTER (WHERE e.status = 'success')::BIGINT AS successful_requests,
          COUNT(*) FILTER (WHERE e.status IN ('error', 'refused', 'budget_exceeded'))::BIGINT AS failed_requests,
          COUNT(*) FILTER (WHERE e.status = 'aborted')::BIGINT AS aborted_requests,
          COUNT(*) FILTER (WHERE e.usage_complete = FALSE)::BIGINT AS incomplete_usage_requests,
          COUNT(*) FILTER (WHERE e.user_id IS NULL)::BIGINT AS unattributed_requests,
          COALESCE(SUM(e.input_tokens), 0)::BIGINT AS known_input_tokens,
          COALESCE(SUM(e.output_tokens), 0)::BIGINT AS known_output_tokens,
          COALESCE(SUM(e.cache_creation_tokens), 0)::BIGINT AS known_cache_creation_tokens,
          COALESCE(SUM(e.cache_read_tokens), 0)::BIGINT AS known_cache_read_tokens,
          COALESCE(SUM(e.total_tokens), 0)::BIGINT AS known_total_tokens,
          AVG(e.duration_ms)::DOUBLE PRECISION AS avg_duration_ms,
          SUM(e.reported_cost_usd)::DOUBLE PRECISION AS reported_cost_usd,
          SUM(e.estimated_cost_usd)::DOUBLE PRECISION AS estimated_cost_usd,
          COUNT(*) FILTER (WHERE e.reported_cost_usd IS NULL AND e.estimated_cost_usd IS NULL)::BIGINT AS unknown_cost_requests
        FROM xcore_ai_usage_events e
        LEFT JOIN xcore_users u ON u.id = e.user_id
        {SHARED_FILTER_WHERE}
        "#
    );

    let row = sqlx::query_as::<_, SummaryDbRow>(&sql)
        .bind(f.from_date)
        .bind(f.to_date)
        .bind(f.role.as_deref())
        .bind(f.user_id)
        .bind(f.provider.as_deref())
        .bind(f.model.as_deref())
        .bind(f.status.as_deref())
        .fetch_one(pool)
        .await?;

    Ok(Json(AdminAiSummaryResponse {
        from_date: f.from_date.format("%Y-%m-%d").to_string(),
        to_date: f.to_date.format("%Y-%m-%d").to_string(),
        telemetry_configured: state.config.ai_telemetry_secret.is_some(),
        pricing_version: PRICING_VERSION,
        total_requests: row.total_requests,
        successful_requests: row.successful_requests,
        failed_requests: row.failed_requests,
        aborted_requests: row.aborted_requests,
        incomplete_usage_requests: row.incomplete_usage_requests,
        unattributed_requests: row.unattributed_requests,
        known_input_tokens: row.known_input_tokens,
        known_output_tokens: row.known_output_tokens,
        known_cache_creation_tokens: row.known_cache_creation_tokens,
        known_cache_read_tokens: row.known_cache_read_tokens,
        known_total_tokens: row.known_total_tokens,
        avg_duration_ms: row.avg_duration_ms,
        reported_cost_usd: row.reported_cost_usd,
        estimated_cost_usd: row.estimated_cost_usd,
        unknown_cost_requests: row.unknown_cost_requests,
    }))
}

pub async fn get_admin_ai_trends(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<AiUsageFilterQuery>,
) -> Result<Json<AdminAiTrendsResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let f = resolve_ai_filters(&query)?;
    let pool = state.require_db()?;

    let sql = format!(
        r#"
        WITH days AS (
          SELECT generate_series($1::DATE, $2::DATE, INTERVAL '1 day')::DATE AS day
        ),
        daily AS (
          SELECT
            (e.created_at AT TIME ZONE 'UTC')::DATE AS day,
            COUNT(*)::BIGINT AS requests,
            COUNT(*) FILTER (WHERE e.status = 'success')::BIGINT AS successful_requests,
            COUNT(*) FILTER (WHERE e.status IN ('error', 'refused', 'budget_exceeded'))::BIGINT AS failed_requests,
            COALESCE(SUM(e.input_tokens), 0)::BIGINT AS input_tokens,
            COALESCE(SUM(e.output_tokens), 0)::BIGINT AS output_tokens,
            COALESCE(SUM(COALESCE(e.cache_creation_tokens, 0) + COALESCE(e.cache_read_tokens, 0)), 0)::BIGINT AS cache_tokens,
            COALESCE(SUM(e.total_tokens), 0)::BIGINT AS total_tokens,
            SUM(e.reported_cost_usd)::DOUBLE PRECISION AS reported_cost_usd,
            SUM(e.estimated_cost_usd)::DOUBLE PRECISION AS estimated_cost_usd
          FROM xcore_ai_usage_events e
          LEFT JOIN xcore_users u ON u.id = e.user_id
          {SHARED_FILTER_WHERE}
          GROUP BY 1
        )
        SELECT
          d.day,
          COALESCE(daily.requests, 0)::BIGINT AS requests,
          COALESCE(daily.successful_requests, 0)::BIGINT AS successful_requests,
          COALESCE(daily.failed_requests, 0)::BIGINT AS failed_requests,
          COALESCE(daily.input_tokens, 0)::BIGINT AS input_tokens,
          COALESCE(daily.output_tokens, 0)::BIGINT AS output_tokens,
          COALESCE(daily.cache_tokens, 0)::BIGINT AS cache_tokens,
          COALESCE(daily.total_tokens, 0)::BIGINT AS total_tokens,
          daily.reported_cost_usd,
          daily.estimated_cost_usd
        FROM days d
        LEFT JOIN daily ON daily.day = d.day
        ORDER BY d.day ASC
        "#
    );

    let rows = sqlx::query_as::<_, TrendDbRow>(&sql)
        .bind(f.from_date)
        .bind(f.to_date)
        .bind(f.role.as_deref())
        .bind(f.user_id)
        .bind(f.provider.as_deref())
        .bind(f.model.as_deref())
        .bind(f.status.as_deref())
        .fetch_all(pool)
        .await?;

    Ok(Json(AdminAiTrendsResponse {
        from_date: f.from_date.format("%Y-%m-%d").to_string(),
        to_date: f.to_date.format("%Y-%m-%d").to_string(),
        points: rows
            .into_iter()
            .map(|r| AiTrendPoint {
                date: r.day.format("%Y-%m-%d").to_string(),
                requests: r.requests,
                successful_requests: r.successful_requests,
                failed_requests: r.failed_requests,
                input_tokens: r.input_tokens,
                output_tokens: r.output_tokens,
                cache_tokens: r.cache_tokens,
                total_tokens: r.total_tokens,
                reported_cost_usd: r.reported_cost_usd,
                estimated_cost_usd: r.estimated_cost_usd,
            })
            .collect(),
    }))
}

pub async fn get_admin_ai_users(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<AiUsageFilterQuery>,
) -> Result<Json<AdminAiUsersResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let f = resolve_ai_filters(&query)?;
    let pool = state.require_db()?;

    let page = query.page.unwrap_or(1).max(1);
    let page_size = query
        .page_size
        .unwrap_or(DEFAULT_PAGE_SIZE)
        .clamp(1, MAX_PAGE_SIZE);
    let offset = (page - 1) * page_size;

    let users_sql = format!(
        r#"
        WITH grouped AS (
          SELECT
            e.user_id,
            u.full_name,
            u.email,
            u.roles,
            COUNT(*)::BIGINT AS total_requests,
            COUNT(*) FILTER (WHERE e.status IN ('error', 'refused', 'budget_exceeded'))::BIGINT AS failed_requests,
            COUNT(*) FILTER (WHERE e.usage_complete = FALSE)::BIGINT AS incomplete_requests,
            COALESCE(SUM(e.input_tokens), 0)::BIGINT AS known_input_tokens,
            COALESCE(SUM(e.output_tokens), 0)::BIGINT AS known_output_tokens,
            COALESCE(SUM(e.total_tokens), 0)::BIGINT AS known_total_tokens,
            SUM(e.estimated_cost_usd)::DOUBLE PRECISION AS estimated_cost_usd,
            SUM(e.reported_cost_usd)::DOUBLE PRECISION AS reported_cost_usd,
            MAX(e.created_at) AS last_request_at
          FROM xcore_ai_usage_events e
          LEFT JOIN xcore_users u ON u.id = e.user_id
          {SHARED_FILTER_WHERE}
          GROUP BY e.user_id, u.full_name, u.email, u.roles
        )
        SELECT
          grouped.*,
          COUNT(*) OVER()::BIGINT AS total_filtered
        FROM grouped
        ORDER BY known_total_tokens DESC, total_requests DESC, user_id ASC NULLS LAST
        LIMIT $8 OFFSET $9
        "#
    );

    let rows = sqlx::query_as::<_, UserConsumerDbRow>(&users_sql)
        .bind(f.from_date)
        .bind(f.to_date)
        .bind(f.role.as_deref())
        .bind(f.user_id)
        .bind(f.provider.as_deref())
        .bind(f.model.as_deref())
        .bind(f.status.as_deref())
        .bind(page_size)
        .bind(offset)
        .fetch_all(pool)
        .await?;

    let by_role_sql = format!(
        r#"
        SELECT
          CASE
            WHEN e.user_id IS NULL THEN 'unattributed'
            WHEN u.roles IS NOT NULL AND 'student' = ANY(u.roles) THEN 'student'
            WHEN u.roles IS NOT NULL AND 'dentist' = ANY(u.roles) THEN 'dentist'
            ELSE 'other'
          END AS role,
          COUNT(*)::BIGINT AS requests,
          COUNT(*) FILTER (WHERE e.status IN ('error', 'refused', 'budget_exceeded'))::BIGINT AS failed_requests,
          COALESCE(SUM(e.total_tokens), 0)::BIGINT AS known_total_tokens,
          SUM(e.estimated_cost_usd)::DOUBLE PRECISION AS estimated_cost_usd
        FROM xcore_ai_usage_events e
        LEFT JOIN xcore_users u ON u.id = e.user_id
        {SHARED_FILTER_WHERE}
        GROUP BY 1
        ORDER BY known_total_tokens DESC, requests DESC
        "#
    );

    let role_rows = sqlx::query_as::<_, RoleUsageDbRow>(&by_role_sql)
        .bind(f.from_date)
        .bind(f.to_date)
        .bind(f.role.as_deref())
        .bind(f.user_id)
        .bind(f.provider.as_deref())
        .bind(f.model.as_deref())
        .bind(f.status.as_deref())
        .fetch_all(pool)
        .await?;

    let total_items = rows.first().map(|r| r.total_filtered).unwrap_or(0);
    let total_pages = if total_items == 0 {
        1
    } else {
        (total_items + page_size - 1) / page_size
    };

    Ok(Json(AdminAiUsersResponse {
        users: rows
            .into_iter()
            .map(|r| {
                let primary_role = match r.user_id {
                    None => "unattributed".to_string(),
                    Some(_) => r
                        .roles
                        .as_deref()
                        .map(resolve_primary_role)
                        .unwrap_or_else(|| "unknown".to_string()),
                };
                AiUserConsumerItem {
                    user_id: r.user_id,
                    full_name: r
                        .full_name
                        .unwrap_or_else(|| "Unattributed (Local Dev)".to_string()),
                    email: r.email,
                    primary_role,
                    total_requests: r.total_requests,
                    failed_requests: r.failed_requests,
                    incomplete_requests: r.incomplete_requests,
                    known_input_tokens: r.known_input_tokens,
                    known_output_tokens: r.known_output_tokens,
                    known_total_tokens: r.known_total_tokens,
                    estimated_cost_usd: r.estimated_cost_usd,
                    reported_cost_usd: r.reported_cost_usd,
                    last_request_at: r.last_request_at,
                }
            })
            .collect(),
        by_role: role_rows
            .into_iter()
            .map(|r| AiRoleUsageItem {
                role: r.role,
                requests: r.requests,
                failed_requests: r.failed_requests,
                known_total_tokens: r.known_total_tokens,
                estimated_cost_usd: r.estimated_cost_usd,
            })
            .collect(),
        pagination: PaginationMeta {
            page,
            page_size,
            total_items,
            total_pages,
        },
    }))
}

pub async fn get_admin_ai_models(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<AiUsageFilterQuery>,
) -> Result<Json<AdminAiModelsResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let f = resolve_ai_filters(&query)?;
    let pool = state.require_db()?;

    let sql = format!(
        r#"
        SELECT
          e.provider,
          COALESCE(e.model, 'unknown') AS model,
          COUNT(*)::BIGINT AS requests,
          COUNT(*) FILTER (WHERE e.status = 'success')::BIGINT AS successful_requests,
          COUNT(*) FILTER (WHERE e.status IN ('error', 'refused', 'budget_exceeded'))::BIGINT AS failed_requests,
          COALESCE(SUM(e.input_tokens), 0)::BIGINT AS input_tokens,
          COALESCE(SUM(e.output_tokens), 0)::BIGINT AS output_tokens,
          COALESCE(SUM(COALESCE(e.cache_creation_tokens, 0) + COALESCE(e.cache_read_tokens, 0)), 0)::BIGINT AS cache_tokens,
          COALESCE(SUM(e.total_tokens), 0)::BIGINT AS total_tokens,
          AVG(e.duration_ms)::DOUBLE PRECISION AS avg_duration_ms,
          SUM(e.reported_cost_usd)::DOUBLE PRECISION AS reported_cost_usd,
          SUM(e.estimated_cost_usd)::DOUBLE PRECISION AS estimated_cost_usd
        FROM xcore_ai_usage_events e
        LEFT JOIN xcore_users u ON u.id = e.user_id
        {SHARED_FILTER_WHERE}
        GROUP BY e.provider, COALESCE(e.model, 'unknown')
        ORDER BY total_tokens DESC, requests DESC
        "#
    );

    let rows = sqlx::query_as::<_, ModelUsageDbRow>(&sql)
        .bind(f.from_date)
        .bind(f.to_date)
        .bind(f.role.as_deref())
        .bind(f.user_id)
        .bind(f.provider.as_deref())
        .bind(f.model.as_deref())
        .bind(f.status.as_deref())
        .fetch_all(pool)
        .await?;

    Ok(Json(AdminAiModelsResponse {
        models: rows
            .into_iter()
            .map(|r| AiModelUsageItem {
                provider: r.provider,
                model: r.model,
                requests: r.requests,
                successful_requests: r.successful_requests,
                failed_requests: r.failed_requests,
                input_tokens: r.input_tokens,
                output_tokens: r.output_tokens,
                cache_tokens: r.cache_tokens,
                total_tokens: r.total_tokens,
                avg_duration_ms: r.avg_duration_ms,
                reported_cost_usd: r.reported_cost_usd,
                estimated_cost_usd: r.estimated_cost_usd,
            })
            .collect(),
    }))
}

pub async fn list_admin_ai_requests(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<AiUsageFilterQuery>,
) -> Result<Json<AdminAiRequestsResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let f = resolve_ai_filters(&query)?;
    let pool = state.require_db()?;

    let page = query.page.unwrap_or(1).max(1);
    let page_size = query
        .page_size
        .unwrap_or(DEFAULT_PAGE_SIZE)
        .clamp(1, MAX_PAGE_SIZE);
    let offset = (page - 1) * page_size;

    let sql = format!(
        r#"
        SELECT
          e.id,
          e.created_at,
          e.user_id,
          u.full_name AS user_name,
          u.email AS user_email,
          u.roles AS user_roles,
          e.provider,
          e.model,
          e.input_tokens,
          e.output_tokens,
          e.cache_creation_tokens,
          e.cache_read_tokens,
          e.total_tokens,
          e.duration_ms,
          e.status,
          e.accounting_source,
          e.auth_mode,
          e.usage_complete,
          e.tool_call_count,
          e.reported_cost_usd,
          e.estimated_cost_usd,
          COUNT(*) OVER()::BIGINT AS total_filtered
        FROM xcore_ai_usage_events e
        LEFT JOIN xcore_users u ON u.id = e.user_id
        {SHARED_FILTER_WHERE}
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT $8 OFFSET $9
        "#
    );

    let rows = sqlx::query_as::<_, RequestHistoryDbRow>(&sql)
        .bind(f.from_date)
        .bind(f.to_date)
        .bind(f.role.as_deref())
        .bind(f.user_id)
        .bind(f.provider.as_deref())
        .bind(f.model.as_deref())
        .bind(f.status.as_deref())
        .bind(page_size)
        .bind(offset)
        .fetch_all(pool)
        .await?;

    let total_items = rows.first().map(|r| r.total_filtered).unwrap_or(0);
    let total_pages = if total_items == 0 {
        1
    } else {
        (total_items + page_size - 1) / page_size
    };

    Ok(Json(AdminAiRequestsResponse {
        requests: rows
            .into_iter()
            .map(|r| {
                let user_role = match r.user_id {
                    None => "unattributed".to_string(),
                    Some(_) => r
                        .user_roles
                        .as_deref()
                        .map(resolve_primary_role)
                        .unwrap_or_else(|| "unknown".to_string()),
                };
                let cost_status = if r.reported_cost_usd.is_some() {
                    "reported"
                } else if r.estimated_cost_usd.is_some() {
                    "estimated"
                } else {
                    "unknown"
                };
                AiRequestHistoryItem {
                    id: r.id,
                    created_at: r.created_at,
                    user_id: r.user_id,
                    user_name: r.user_name,
                    user_email: r.user_email,
                    user_role,
                    provider: r.provider,
                    model: r.model,
                    input_tokens: r.input_tokens,
                    output_tokens: r.output_tokens,
                    cache_creation_tokens: r.cache_creation_tokens,
                    cache_read_tokens: r.cache_read_tokens,
                    total_tokens: r.total_tokens,
                    duration_ms: r.duration_ms,
                    status: r.status,
                    accounting_source: r.accounting_source,
                    auth_mode: r.auth_mode,
                    usage_complete: r.usage_complete,
                    tool_call_count: r.tool_call_count,
                    reported_cost_usd: r.reported_cost_usd,
                    estimated_cost_usd: r.estimated_cost_usd,
                    cost_status,
                }
            })
            .collect(),
        pagination: PaginationMeta {
            page,
            page_size,
            total_items,
            total_pages,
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

    #[tokio::test]
    async fn admin_ai_usage_endpoints_aggregate_and_filter_accurately() {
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
        cfg.jwt_secret = "test-admin-ai-secret".to_string();
        let secret = cfg.jwt_secret.clone();
        let app = build_router(AppState::new(cfg, Some(pool.clone())));
        let tag = uuid::Uuid::new_v4().simple().to_string();

        let admin_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Admin AI', ARRAY['platform_admin']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("aia-adm-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let dent_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Dr. AI Analytics', ARRAY['dentist']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("aia-dent-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let model_name = format!("claude-sonnet-4-{tag}");

        sqlx::query(
            r#"
            INSERT INTO xcore_ai_usage_events
              (idempotency_key, user_id, request_id, conversation_id, provider, model, input_tokens, output_tokens, cache_creation_tokens, cache_read_tokens, total_tokens, estimated_cost_usd, duration_ms, status, accounting_source, auth_mode, usage_complete, tool_call_count)
            VALUES
              ($1, $3, 'r1', 'c1', 'anthropic', $4, 1000, 500, 0, 200, 1700, 0.0105, 1200, 'success', 'claude_agent_sdk', 'key', TRUE, 1),
              ($2, NULL, 'r2', 'c2', 'anthropic', $4, NULL, NULL, NULL, NULL, NULL, NULL, 300, 'error', 'dev_unattributed', 'login', FALSE, 0)
            "#,
        )
        .bind(format!("aia-k1-{tag}"))
        .bind(format!("aia-k2-{tag}"))
        .bind(dent_id)
        .bind(&model_name)
        .execute(&pool)
        .await
        .unwrap();

        let admin_token = issue_jwt(&secret, admin_id, vec!["platform_admin"]);

        let sum_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/v1/admin/ai-usage/summary?range=7d&model={model_name}"
                    ))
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
        assert_eq!(sum_json["total_requests"].as_i64(), Some(2));
        assert_eq!(sum_json["successful_requests"].as_i64(), Some(1));
        assert_eq!(sum_json["failed_requests"].as_i64(), Some(1));
        assert_eq!(sum_json["incomplete_usage_requests"].as_i64(), Some(1));
        assert_eq!(sum_json["unattributed_requests"].as_i64(), Some(1));
        assert_eq!(sum_json["known_total_tokens"].as_i64(), Some(1700));

        // Models endpoint
        let mod_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!(
                        "/api/v1/admin/ai-usage/models?range=7d&model={model_name}"
                    ))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(mod_resp.status(), StatusCode::OK);
        let mod_json: Value =
            serde_json::from_slice(&mod_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(mod_json["models"].as_array().unwrap().len(), 1);
        assert_eq!(mod_json["models"][0]["total_tokens"].as_i64(), Some(1700));

        // User detail endpoint reflects real tracked AI usage
        let u_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(format!("/api/v1/admin/users/{dent_id}"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(u_resp.status(), StatusCode::OK);
        let u_json: Value =
            serde_json::from_slice(&u_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(u_json["ai_usage"]["tracked"].as_bool(), Some(true));
        assert_eq!(u_json["ai_usage"]["total_requests"].as_i64(), Some(1));
        assert_eq!(
            u_json["ai_usage"]["known_total_tokens"].as_i64(),
            Some(1700)
        );

        // Cleanup
        let _ = sqlx::query("DELETE FROM xcore_ai_usage_events WHERE idempotency_key LIKE $1")
            .bind(format!("aia-%-{tag}"))
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM xcore_users WHERE id = ANY($1)")
            .bind(vec![admin_id, dent_id])
            .execute(&pool)
            .await;
    }
}
