use axum::extract::State;
use axum::Json;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};

use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageQuotaDetail {
    pub plan_code: String,
    pub plan_name: String,
    pub usage: i64,
    pub limit: i64,
    pub remaining: i64,
    pub percent: f64,
}

#[derive(Debug, FromRow)]
struct QuotaDetailRow {
    plan_code: String,
    plan_name: String,
    storage_usage: i64,
    storage_limit: i64,
}

impl From<QuotaDetailRow> for StorageQuotaDetail {
    fn from(row: QuotaDetailRow) -> Self {
        let remaining = (row.storage_limit - row.storage_usage).max(0);
        let percent = if row.storage_limit > 0 {
            ((row.storage_usage as f64 / row.storage_limit as f64) * 10000.0).round() / 100.0
        } else {
            0.0
        };
        Self {
            plan_code: row.plan_code,
            plan_name: row.plan_name,
            usage: row.storage_usage,
            limit: row.storage_limit,
            remaining,
            percent,
        }
    }
}

async fn ensure_quota_row<'a>(
    pool: impl sqlx::PgExecutor<'a>,
    user_id: i64,
) -> Result<(), ApiError> {
    sqlx::query(
        r#"
        INSERT INTO xcore_storage_quotas (user_id, plan_code, storage_usage, storage_limit)
        SELECT $1, code, 0, storage_limit_bytes
        FROM xcore_storage_plans
        WHERE code = 'free'
        ON CONFLICT (user_id) DO NOTHING
        "#,
    )
    .bind(user_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn fetch_quota_detail(
    pool: &PgPool,
    user_id: i64,
) -> Result<StorageQuotaDetail, ApiError> {
    ensure_quota_row(pool, user_id).await?;

    let row = sqlx::query_as::<_, QuotaDetailRow>(
        r#"
        SELECT q.plan_code, p.name AS plan_name, q.storage_usage, q.storage_limit
        FROM xcore_storage_quotas q
        INNER JOIN xcore_storage_plans p ON p.code = q.plan_code
        WHERE q.user_id = $1
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    Ok(StorageQuotaDetail::from(row))
}

pub async fn check_and_reserve_quota(
    pool: &PgPool,
    user_id: i64,
    additional_bytes: i64,
) -> Result<StorageQuotaDetail, ApiError> {
    if additional_bytes < 0 {
        return Err(ApiError::bad_request(
            "invalid_quota_delta",
            "additional_bytes must be non-negative",
        ));
    }

    ensure_quota_row(pool, user_id).await?;

    let updated = sqlx::query_as::<_, QuotaDetailRow>(
        r#"
        UPDATE xcore_storage_quotas q
        SET storage_usage = q.storage_usage + $2
        FROM xcore_storage_plans p
        WHERE q.user_id = $1
          AND p.code = q.plan_code
          AND q.storage_usage + $2 <= q.storage_limit
        RETURNING q.plan_code, p.name AS plan_name, q.storage_usage, q.storage_limit
        "#,
    )
    .bind(user_id)
    .bind(additional_bytes)
    .fetch_optional(pool)
    .await?;

    match updated {
        Some(row) => Ok(StorageQuotaDetail::from(row)),
        None => Err(ApiError::payload_too_large(
            "storage_quota_exceeded",
            "Storage quota exceeded for this account",
        )),
    }
}

pub async fn release_quota(
    pool: &PgPool,
    user_id: i64,
    bytes_to_release: i64,
) -> Result<StorageQuotaDetail, ApiError> {
    let mut connection = pool.acquire().await?;
    release_quota_on(&mut connection, user_id, bytes_to_release).await
}

pub(crate) async fn release_quota_on(
    connection: &mut sqlx::PgConnection,
    user_id: i64,
    bytes_to_release: i64,
) -> Result<StorageQuotaDetail, ApiError> {
    if bytes_to_release < 0 {
        return Err(ApiError::bad_request(
            "invalid_quota_delta",
            "bytes_to_release must be non-negative",
        ));
    }

    ensure_quota_row(&mut *connection, user_id).await?;

    let updated = sqlx::query_as::<_, QuotaDetailRow>(
        r#"
        UPDATE xcore_storage_quotas q
        SET storage_usage = GREATEST(0, q.storage_usage - $2)
        FROM xcore_storage_plans p
        WHERE q.user_id = $1
          AND p.code = q.plan_code
        RETURNING q.plan_code, p.name AS plan_name, q.storage_usage, q.storage_limit
        "#,
    )
    .bind(user_id)
    .bind(bytes_to_release)
    .fetch_one(connection)
    .await?;

    Ok(StorageQuotaDetail::from(updated))
}

pub async fn get_storage_quota(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<StorageQuotaDetail>, ApiError> {
    let pool = state.require_db()?;
    let detail = fetch_quota_detail(pool, user.id).await?;
    Ok(Json(detail))
}
