use std::time::{Duration, Instant};

use axum::extract::{Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};

use crate::admin_registrations::require_platform_admin;
use crate::admin_storage::get_cached_physical_storage;
use crate::admin_users::PaginationMeta;
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

const DEFAULT_ACTIVITY_DAYS: i32 = 14;
const MAX_ACTIVITY_DAYS: i32 = 90;
const DEFAULT_ACTIVITY_LIMIT: i64 = 50;
const MAX_ACTIVITY_LIMIT: i64 = 150;

/// Append-only helper for administrative actions. Never logs clinical/PHI content
/// and never blocks or breaks the primary operation if logging fails.
pub async fn record_admin_audit(
    pool: &PgPool,
    actor_user_id: i64,
    action: &str,
    resource_type: &str,
    resource_id: &str,
    outcome: &str,
    metadata: Value,
) {
    let safe_meta = if metadata.is_object() {
        metadata
    } else {
        json!({})
    };
    let _ = sqlx::query(
        r#"
        INSERT INTO xcore_admin_audit_logs
          (actor_user_id, action, resource_type, resource_id, outcome, metadata)
        VALUES ($1, $2, $3, $4, $5, $6)
        "#,
    )
    .bind(actor_user_id)
    .bind(&action[..action.len().min(96)])
    .bind(&resource_type[..resource_type.len().min(64)])
    .bind(&resource_id[..resource_id.len().min(128)])
    .bind(outcome)
    .bind(safe_meta)
    .execute(pool)
    .await;
}

#[derive(Debug, Deserialize)]
pub struct AdminActivityQuery {
    #[serde(default)]
    pub days: Option<i32>,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub kind: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminActivityEvent {
    pub kind: String,
    pub timestamp: DateTime<Utc>,
    pub title: String,
    pub subtitle: Option<String>,
    pub actor_name: Option<String>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminActivityCounts {
    pub registrations: i64,
    pub recent_last_logins: i64,
    pub study_uploads: i64,
    pub student_submissions: i64,
    pub dpjp_reviews: i64,
    pub ai_requests: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminActivityResponse {
    pub generated_at: DateTime<Utc>,
    pub period_days: i32,
    pub login_caveat: &'static str,
    pub counts: AdminActivityCounts,
    pub events: Vec<AdminActivityEvent>,
}

#[derive(Debug, FromRow)]
struct ActivityCountsRow {
    registrations: i64,
    recent_last_logins: i64,
    study_uploads: i64,
    student_submissions: i64,
    dpjp_reviews: i64,
    ai_requests: i64,
}

#[derive(Debug, FromRow)]
struct ActivityFeedRow {
    kind: String,
    ts: DateTime<Utc>,
    title: String,
    subtitle: Option<String>,
    actor_name: Option<String>,
    status: Option<String>,
}

pub async fn get_admin_activity(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<AdminActivityQuery>,
) -> Result<Json<AdminActivityResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let days = query
        .days
        .unwrap_or(DEFAULT_ACTIVITY_DAYS)
        .clamp(1, MAX_ACTIVITY_DAYS);
    let limit = query
        .limit
        .unwrap_or(DEFAULT_ACTIVITY_LIMIT)
        .clamp(1, MAX_ACTIVITY_LIMIT);
    let kind_filter = match query
        .kind
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some(
            k @ ("registration" | "last_login" | "study_upload" | "student_submission"
            | "dpjp_review" | "ai_request"),
        ) => Some(k),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_activity_kind",
                "Filter kind aktivitas tidak valid.",
            ))
        }
    };

    let counts_row = sqlx::query_as::<_, ActivityCountsRow>(
        r#"
        SELECT
          (SELECT COUNT(*)::BIGINT FROM xcore_users u
           WHERE NOT ('platform_admin' = ANY(u.roles))
             AND lower(u.email) NOT LIKE '%@xcore.test'
             AND lower(u.email) NOT LIKE '%@example.%'
             AND u.created_at >= NOW() - make_interval(days => $1)) AS registrations,
          (SELECT COUNT(*)::BIGINT FROM xcore_users u
           WHERE NOT ('platform_admin' = ANY(u.roles))
             AND lower(u.email) NOT LIKE '%@xcore.test'
             AND lower(u.email) NOT LIKE '%@example.%'
             AND u.last_login_at IS NOT NULL
             AND u.last_login_at >= NOW() - make_interval(days => $1)) AS recent_last_logins,
          (SELECT COUNT(*)::BIGINT FROM imaging_studies s
           LEFT JOIN xcore_users u ON u.id = s.dentist_id
           WHERE (s.dentist_id IS NULL
                  OR (lower(u.email) NOT LIKE '%@xcore.test' AND lower(u.email) NOT LIKE '%@example.%'))
             AND s.created_at >= NOW() - make_interval(days => $1)) AS study_uploads,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals a
           INNER JOIN xcore_users u ON u.id = a.student_user_id
           WHERE lower(u.email) NOT LIKE '%@xcore.test'
             AND lower(u.email) NOT LIKE '%@example.%'
             AND a.created_at >= NOW() - make_interval(days => $1)) AS student_submissions,
          (SELECT COUNT(*)::BIGINT FROM student_supervisor_approvals a
           INNER JOIN xcore_users u ON u.id = a.student_user_id
           WHERE lower(u.email) NOT LIKE '%@xcore.test'
             AND lower(u.email) NOT LIKE '%@example.%'
             AND a.reviewed_at IS NOT NULL
             AND a.reviewed_at >= NOW() - make_interval(days => $1)) AS dpjp_reviews,
          (SELECT COUNT(*)::BIGINT FROM xcore_ai_usage_events e
           WHERE e.created_at >= NOW() - make_interval(days => $1)) AS ai_requests
        "#,
    )
    .bind(days)
    .fetch_one(pool)
    .await?;

    let rows = sqlx::query_as::<_, ActivityFeedRow>(
        r#"
        WITH combined AS (
          SELECT
            'registration'::TEXT AS kind,
            u.created_at AS ts,
            'Pendaftaran akun baru'::TEXT AS title,
            (u.email || ' (' || u.registration_status || ')')::TEXT AS subtitle,
            u.full_name::TEXT AS actor_name,
            u.registration_status::TEXT AS status
          FROM xcore_users u
          WHERE NOT ('platform_admin' = ANY(u.roles))
            AND lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
            AND u.created_at >= NOW() - make_interval(days => $1)

          UNION ALL

          SELECT
            'last_login'::TEXT AS kind,
            u.last_login_at AS ts,
            'Login terakhir tercatat'::TEXT AS title,
            u.email::TEXT AS subtitle,
            u.full_name::TEXT AS actor_name,
            CASE WHEN u.is_active THEN 'active' ELSE 'disabled' END::TEXT AS status
          FROM xcore_users u
          WHERE NOT ('platform_admin' = ANY(u.roles))
            AND lower(u.email) NOT LIKE '%@xcore.test'
            AND lower(u.email) NOT LIKE '%@example.%'
            AND u.last_login_at IS NOT NULL
            AND u.last_login_at >= NOW() - make_interval(days => $1)

          UNION ALL

          SELECT
            'study_upload'::TEXT AS kind,
            s.created_at AS ts,
            ('Unggahan Studi #' || s.id::TEXT || ' (' || s.modality || ')')::TEXT AS title,
            ('Ukuran: ' || s.size_in_bytes::TEXT || ' B')::TEXT AS subtitle,
            u.full_name::TEXT AS actor_name,
            s.status::TEXT AS status
          FROM imaging_studies s
          LEFT JOIN xcore_users u ON u.id = s.dentist_id
          WHERE (s.dentist_id IS NULL
                 OR (lower(u.email) NOT LIKE '%@xcore.test' AND lower(u.email) NOT LIKE '%@example.%'))
            AND s.created_at >= NOW() - make_interval(days => $1)

          UNION ALL

          SELECT
            'student_submission'::TEXT AS kind,
            a.created_at AS ts,
            ('Pengajuan mahasiswa #' || a.id::TEXT)::TEXT AS title,
            ('DPJP: ' || COALESCE(sup.full_name, '-') || ' · v' || a.submission_version::TEXT)::TEXT AS subtitle,
            stu.full_name::TEXT AS actor_name,
            a.status::TEXT AS status
          FROM student_supervisor_approvals a
          INNER JOIN xcore_users stu ON stu.id = a.student_user_id
          LEFT JOIN xcore_users sup ON sup.id = a.supervisor_dentist_id
          WHERE lower(stu.email) NOT LIKE '%@xcore.test'
            AND lower(stu.email) NOT LIKE '%@example.%'
            AND a.created_at >= NOW() - make_interval(days => $1)

          UNION ALL

          SELECT
            'dpjp_review'::TEXT AS kind,
            a.reviewed_at AS ts,
            ('Review DPJP pada pengajuan #' || a.id::TEXT)::TEXT AS title,
            ('Mahasiswa: ' || stu.full_name)::TEXT AS subtitle,
            sup.full_name::TEXT AS actor_name,
            a.status::TEXT AS status
          FROM student_supervisor_approvals a
          INNER JOIN xcore_users stu ON stu.id = a.student_user_id
          LEFT JOIN xcore_users sup ON sup.id = a.supervisor_dentist_id
          WHERE lower(stu.email) NOT LIKE '%@xcore.test'
            AND lower(stu.email) NOT LIKE '%@example.%'
            AND a.reviewed_at IS NOT NULL
            AND a.reviewed_at >= NOW() - make_interval(days => $1)

          UNION ALL

          SELECT
            'ai_request'::TEXT AS kind,
            e.created_at AS ts,
            ('Permintaan AI Copilot (' || COALESCE(e.model, 'unknown') || ')')::TEXT AS title,
            ('Token: ' || COALESCE(e.total_tokens::TEXT, 'tidak tersedia'))::TEXT AS subtitle,
            COALESCE(u.full_name, 'Unattributed (Dev)')::TEXT AS actor_name,
            e.status::TEXT AS status
          FROM xcore_ai_usage_events e
          LEFT JOIN xcore_users u ON u.id = e.user_id
          WHERE e.created_at >= NOW() - make_interval(days => $1)
        )
        SELECT kind, ts, title, subtitle, actor_name, status
        FROM combined
        WHERE ($2::TEXT IS NULL OR kind = $2)
        ORDER BY ts DESC
        LIMIT $3
        "#,
    )
    .bind(days)
    .bind(kind_filter)
    .bind(limit)
    .fetch_all(pool)
    .await?;

    Ok(Json(AdminActivityResponse {
        generated_at: Utc::now(),
        period_days: days,
        login_caveat: "Aktivitas login berasal dari kolom last_login_at (hanya mencatat login terbaru per akun, bukan riwayat sesi lengkap).",
        counts: AdminActivityCounts {
            registrations: counts_row.registrations,
            recent_last_logins: counts_row.recent_last_logins,
            study_uploads: counts_row.study_uploads,
            student_submissions: counts_row.student_submissions,
            dpjp_reviews: counts_row.dpjp_reviews,
            ai_requests: counts_row.ai_requests,
        },
        events: rows
            .into_iter()
            .map(|r| AdminActivityEvent {
                kind: r.kind,
                timestamp: r.ts,
                title: r.title,
                subtitle: r.subtitle,
                actor_name: r.actor_name,
                status: r.status,
            })
            .collect(),
    }))
}

#[derive(Debug, Clone, Serialize)]
pub struct HealthApiInfo {
    pub status: &'static str,
    pub service: &'static str,
    pub version: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct HealthDatabaseInfo {
    pub status: &'static str,
    pub latency_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct HealthStorageInfo {
    pub status: &'static str,
    pub from_cache: bool,
    pub scanned_at: DateTime<Utc>,
    pub filesystem_total_bytes: Option<u64>,
    pub filesystem_available_bytes: Option<u64>,
    pub volume_cache_bytes: u64,
    pub volume_cache_budget_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct HealthProcessingInfo {
    pub active_conversion_jobs: usize,
    pub studies_processing: i64,
    pub studies_failed_or_incomplete: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct HealthDeletionJobsInfo {
    pub pending: i64,
    pub partial_cleanup_failed: i64,
    pub completed: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct HealthCopilotInfo {
    pub configured: bool,
    pub telemetry_configured: bool,
    pub status: &'static str,
    pub requests_24h: i64,
    pub failed_requests_24h: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminSystemHealthResponse {
    pub generated_at: DateTime<Utc>,
    pub overall_status: &'static str,
    pub api: HealthApiInfo,
    pub database: HealthDatabaseInfo,
    pub imaging_storage: HealthStorageInfo,
    pub study_processing: HealthProcessingInfo,
    pub deletion_jobs: HealthDeletionJobsInfo,
    pub copilot_service: HealthCopilotInfo,
}

#[derive(Debug, FromRow)]
struct HealthCountsRow {
    studies_processing: i64,
    studies_failed_or_incomplete: i64,
    del_pending: i64,
    del_failed: i64,
    del_completed: i64,
    ai_req_24h: i64,
    ai_fail_24h: i64,
}

pub async fn get_admin_system_health(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
) -> Result<Json<AdminSystemHealthResponse>, ApiError> {
    require_platform_admin(&auth_user)?;

    let (db_connected, db_latency_ms, counts) = if let Some(pool) = state.db.as_ref() {
        let start = Instant::now();
        let ping_ok = sqlx::query_scalar::<_, i32>("SELECT 1")
            .fetch_one(pool)
            .await
            .is_ok();
        let latency = start.elapsed().as_millis() as i64;

        let counts = if ping_ok {
            sqlx::query_as::<_, HealthCountsRow>(
                r#"
                SELECT
                  (SELECT COUNT(*)::BIGINT FROM imaging_studies WHERE status IN ('uploading', 'processing')) AS studies_processing,
                  (SELECT COUNT(*)::BIGINT FROM imaging_studies WHERE status NOT IN ('uploading', 'processing', 'ready') OR (status = 'ready' AND size_in_bytes <= 0)) AS studies_failed_or_incomplete,
                  (SELECT COUNT(*)::BIGINT FROM xcore_deletion_jobs WHERE status = 'pending') AS del_pending,
                  (SELECT COUNT(*)::BIGINT FROM xcore_deletion_jobs WHERE status = 'partial_cleanup_failed') AS del_failed,
                  (SELECT COUNT(*)::BIGINT FROM xcore_deletion_jobs WHERE status = 'completed') AS del_completed,
                  (SELECT COUNT(*)::BIGINT FROM xcore_ai_usage_events WHERE created_at >= NOW() - INTERVAL '24 hours') AS ai_req_24h,
                  (SELECT COUNT(*)::BIGINT FROM xcore_ai_usage_events WHERE created_at >= NOW() - INTERVAL '24 hours' AND status IN ('error', 'refused', 'budget_exceeded')) AS ai_fail_24h
                "#,
            )
            .fetch_one(pool)
            .await
            .ok()
        } else {
            None
        };
        (ping_ok, Some(latency), counts)
    } else {
        (false, None, None)
    };

    let physical = get_cached_physical_storage(state.config.storage_root.clone(), false).await;
    let active_jobs = state.conversions.active_job_count().await;

    let copilot_configured = state.config.copilot_agent_url.is_some();
    let copilot_status: &'static str =
        if let Some(agent_url) = state.config.copilot_agent_url.as_deref() {
            let health_url = format!("{}/copilot/health", agent_url.trim_end_matches('/'));
            let client = reqwest::Client::builder()
                .timeout(Duration::from_millis(1500))
                .build();
            match client {
                Ok(c) => match c.get(&health_url).send().await {
                    Ok(resp) if resp.status().is_success() => "available",
                    _ => "unreachable",
                },
                Err(_) => "unreachable",
            }
        } else {
            "not_configured"
        };

    let counts = counts.unwrap_or(HealthCountsRow {
        studies_processing: 0,
        studies_failed_or_incomplete: 0,
        del_pending: 0,
        del_failed: 0,
        del_completed: 0,
        ai_req_24h: 0,
        ai_fail_24h: 0,
    });

    let overall_status = if !db_connected || !physical.storage_root_available {
        "degraded"
    } else if counts.del_failed > 0 || counts.studies_failed_or_incomplete > 0 {
        "attention"
    } else {
        "healthy"
    };

    Ok(Json(AdminSystemHealthResponse {
        generated_at: Utc::now(),
        overall_status,
        api: HealthApiInfo {
            status: "healthy",
            service: "xcore-server",
            version: env!("CARGO_PKG_VERSION"),
        },
        database: HealthDatabaseInfo {
            status: if db_connected {
                "connected"
            } else {
                "unavailable"
            },
            latency_ms: db_latency_ms,
        },
        imaging_storage: HealthStorageInfo {
            status: if physical.storage_root_available {
                "available"
            } else {
                "unavailable"
            },
            from_cache: physical.from_cache,
            scanned_at: physical.scanned_at,
            filesystem_total_bytes: physical.filesystem_total_bytes,
            filesystem_available_bytes: physical.filesystem_available_bytes,
            volume_cache_bytes: physical.volume_cache_bytes,
            volume_cache_budget_bytes: physical.volume_cache_budget_bytes,
        },
        study_processing: HealthProcessingInfo {
            active_conversion_jobs: active_jobs,
            studies_processing: counts.studies_processing,
            studies_failed_or_incomplete: counts.studies_failed_or_incomplete,
        },
        deletion_jobs: HealthDeletionJobsInfo {
            pending: counts.del_pending,
            partial_cleanup_failed: counts.del_failed,
            completed: counts.del_completed,
        },
        copilot_service: HealthCopilotInfo {
            configured: copilot_configured,
            telemetry_configured: state.config.ai_telemetry_secret.is_some(),
            status: copilot_status,
            requests_24h: counts.ai_req_24h,
            failed_requests_24h: counts.ai_fail_24h,
        },
    }))
}

#[derive(Debug, Deserialize)]
pub struct ListAdminAuditLogsQuery {
    #[serde(default)]
    pub action: Option<String>,
    #[serde(default)]
    pub resource_type: Option<String>,
    #[serde(default)]
    pub outcome: Option<String>,
    #[serde(default)]
    pub page: Option<i64>,
    #[serde(default)]
    pub page_size: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminAuditLogItem {
    pub id: i64,
    pub actor_user_id: Option<i64>,
    pub actor_name: Option<String>,
    pub actor_email: Option<String>,
    pub action: String,
    pub resource_type: String,
    pub resource_id: String,
    pub outcome: String,
    pub metadata: Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ListAdminAuditLogsResponse {
    pub logs: Vec<AdminAuditLogItem>,
    pub recorded_actions: Vec<String>,
    pub pagination: PaginationMeta,
}

#[derive(Debug, FromRow)]
struct AuditLogDbRow {
    id: i64,
    actor_user_id: Option<i64>,
    actor_name: Option<String>,
    actor_email: Option<String>,
    action: String,
    resource_type: String,
    resource_id: String,
    outcome: String,
    metadata: Value,
    created_at: DateTime<Utc>,
    total_filtered: i64,
}

pub async fn list_admin_audit_logs(
    State(state): State<AppState>,
    auth_user: AuthenticatedUser,
    Query(query): Query<ListAdminAuditLogsQuery>,
) -> Result<Json<ListAdminAuditLogsResponse>, ApiError> {
    require_platform_admin(&auth_user)?;
    let pool = state.require_db()?;

    let action_filter = query
        .action
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all");
    let resource_filter = query
        .resource_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all");
    let outcome_filter = match query
        .outcome
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("all") => None,
        Some(o @ ("success" | "failure" | "denied")) => Some(o),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_outcome",
                "Filter outcome harus success, failure, denied, atau all.",
            ))
        }
    };

    let (page, page_size, offset) = crate::admin_monitoring::pagination(query.page, query.page_size);

    let fetch = |limit, start| {
        sqlx::query_as::<_, AuditLogDbRow>(
            r#"
            SELECT
              l.id,
              l.actor_user_id,
              u.full_name AS actor_name,
              u.email AS actor_email,
              l.action,
              l.resource_type,
              l.resource_id,
              l.outcome,
              l.metadata,
              l.created_at,
              COUNT(*) OVER()::BIGINT AS total_filtered
            FROM xcore_admin_audit_logs l
            LEFT JOIN xcore_users u ON u.id = l.actor_user_id
            WHERE ($1::TEXT IS NULL OR l.action = $1)
              AND ($2::TEXT IS NULL OR l.resource_type = $2)
              AND ($3::TEXT IS NULL OR l.outcome = $3)
            ORDER BY l.created_at DESC, l.id DESC
            LIMIT $4 OFFSET $5
            "#,
        )
            .bind(action_filter)
            .bind(resource_filter)
            .bind(outcome_filter)
            .bind(limit)
            .bind(start)
            .fetch_all(pool)
    };
    let (rows, total_items) =
        crate::admin_monitoring::fetch_page(page_size, offset, fetch, |row| row.total_filtered)
            .await?;

    let recorded_actions: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT action FROM xcore_admin_audit_logs ORDER BY action ASC LIMIT 100",
    )
    .fetch_all(pool)
    .await?;

    let total_pages = if total_items == 0 {
        1
    } else {
        (total_items + page_size - 1) / page_size
    };

    Ok(Json(ListAdminAuditLogsResponse {
        logs: rows
            .into_iter()
            .map(|r| AdminAuditLogItem {
                id: r.id,
                actor_user_id: r.actor_user_id,
                actor_name: r.actor_name,
                actor_email: r.actor_email,
                action: r.action,
                resource_type: r.resource_type,
                resource_id: r.resource_id,
                outcome: r.outcome,
                metadata: r.metadata,
                created_at: r.created_at,
            })
            .collect(),
        recorded_actions,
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
    async fn admin_operations_health_activity_and_append_only_audit_logs_work() {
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
        cfg.jwt_secret = "test-admin-ops-secret".to_string();
        cfg.ai_telemetry_secret = Some("super-secret-must-never-leak".to_string());
        let secret = cfg.jwt_secret.clone();
        let app = build_router(AppState::new(cfg, Some(pool.clone())));
        let tag = uuid::Uuid::new_v4().simple().to_string();

        let admin_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Admin Ops', ARRAY['platform_admin']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("ops-adm-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let pending_id: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Pending Ops', ARRAY['dentist']::text[], FALSE, 'pending') RETURNING id",
        )
        .bind(format!("ops-pend-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let admin_token = issue_jwt(&secret, admin_id, vec!["platform_admin"]);

        // 1. System health reports connected DB and leaks NO secrets or env paths
        let health_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/admin/system-health")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(health_resp.status(), StatusCode::OK);
        let health_raw = String::from_utf8(
            health_resp
                .into_body()
                .collect()
                .await
                .unwrap()
                .to_bytes()
                .to_vec(),
        )
        .unwrap();
        assert!(!health_raw.contains("super-secret-must-never-leak"));
        assert!(!health_raw.contains("postgres://"));
        let health_json: Value = serde_json::from_str(&health_raw).unwrap();
        assert_eq!(
            health_json["database"]["status"].as_str(),
            Some("connected")
        );
        assert_eq!(
            health_json["copilot_service"]["status"].as_str(),
            Some("not_configured")
        );

        // 2. Approving a pending registration appends an audit log entry
        let dec_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri(format!("/api/v1/admin/registrations/{pending_id}/decision"))
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(r#"{"decision":"approve"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(dec_resp.status(), StatusCode::OK);

        let audit_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/admin/audit-logs?action=registration.approved")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(audit_resp.status(), StatusCode::OK);
        let audit_json: Value =
            serde_json::from_slice(&audit_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert!(audit_json["logs"]
            .as_array()
            .unwrap()
            .iter()
            .any(
                |l| l["resource_id"].as_str() == Some(&pending_id.to_string())
                    && l["actor_user_id"].as_i64() == Some(admin_id)
            ));

        // 3. Activity feed returns real events
        let act_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/v1/admin/activity?days=7")
                    .header(header::AUTHORIZATION, format!("Bearer {admin_token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(act_resp.status(), StatusCode::OK);
        let act_json: Value =
            serde_json::from_slice(&act_resp.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert!(act_json["counts"]["registrations"].as_i64().unwrap() >= 1);

        // Cleanup
        let _ = sqlx::query("DELETE FROM xcore_admin_audit_logs WHERE actor_user_id = $1")
            .bind(admin_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM xcore_users WHERE id = ANY($1)")
            .bind(vec![admin_id, pending_id])
            .execute(&pool)
            .await;
    }
}
