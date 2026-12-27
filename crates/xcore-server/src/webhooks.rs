use std::env;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::time::Duration;

use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use sqlx::{FromRow, PgPool};
use tokio::net::lookup_host;
use uuid::Uuid;
use xcore_domain::models::ClinicRole;

use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

type HmacSha256 = Hmac<Sha256>;

pub const ALLOWED_WEBHOOK_EVENTS: &[&str] = &["study.ready", "case.updated", "report.generated"];

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct WebhookSubscriptionView {
    pub id: Uuid,
    pub owner_user_id: i64,
    pub clinic_id: Option<i64>,
    pub target_url: String,
    pub events: Vec<String>,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct WebhookDeliveryView {
    pub id: Uuid,
    pub subscription_id: Uuid,
    pub event_type: String,
    pub payload: Value,
    pub status: String,
    pub attempts: i32,
    pub max_attempts: i32,
    pub next_retry_at: DateTime<Utc>,
    pub last_http_status: Option<i32>,
    pub last_error: Option<String>,
    pub delivered_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateWebhookRequest {
    pub target_url: String,
    #[serde(default)]
    pub secret_key: Option<String>,
    pub events: Vec<String>,
    #[serde(default)]
    pub is_active: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateWebhookRequest {
    #[serde(default)]
    pub target_url: Option<String>,
    #[serde(default)]
    pub secret_key: Option<String>,
    #[serde(default)]
    pub events: Option<Vec<String>>,
    #[serde(default)]
    pub is_active: Option<bool>,
}

#[derive(Debug, FromRow)]
struct DueOutboxRow {
    id: Uuid,
    event_type: String,
    payload: Value,
    attempts: i32,
    max_attempts: i32,
    target_url: String,
    secret_key: String,
}

pub fn compute_hmac_signature(secret: &str, body: &[u8]) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts keys of any size");
    mac.update(body);
    let digest = mac.finalize().into_bytes();
    format!("sha256={}", hex::encode(digest))
}

fn allow_private_webhook_urls() -> bool {
    env::var("WEBHOOK_ALLOW_PRIVATE_URLS")
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false)
}

fn require_webhook_role(user: &AuthenticatedUser) -> Result<(), ApiError> {
    let is_clinic_admin = user
        .active_clinic_role()
        .map(ClinicRole::is_clinic_portal_authorized)
        .unwrap_or(false);
    if user.has_role("platform_admin") || user.has_role("dentist") || is_clinic_admin {
        return Ok(());
    }
    Err(ApiError::forbidden(
        "webhook_role_forbidden",
        "Pengelolaan webhook hanya tersedia untuk akun dokter gigi atau admin yang berwenang.",
    ))
}

pub fn is_forbidden_webhook_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_forbidden_ipv4(v4),
        IpAddr::V6(v6) => is_forbidden_ipv6(v6),
    }
}

fn is_forbidden_ipv4(v4: Ipv4Addr) -> bool {
    let [a, b, _, _] = v4.octets();
    v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_broadcast()
        || v4.is_documentation()
        || v4.is_multicast()
        || v4.is_unspecified()
        // Shared address space / CGNAT (100.64.0.0/10)
        || (a == 100 && (64..=127).contains(&b))
        // Benchmarking (198.18.0.0/15)
        || (a == 198 && (b == 18 || b == 19))
        // Reserved / future use (240.0.0.0/4)
        || a >= 240
}

fn is_forbidden_ipv6(v6: Ipv6Addr) -> bool {
    if let Some(mapped_v4) = v6.to_ipv4_mapped() {
        return is_forbidden_ipv4(mapped_v4);
    }
    let seg0 = v6.segments()[0];
    v6.is_loopback()
        || v6.is_unspecified()
        || v6.is_multicast()
        // Unique Local Address (fc00::/7)
        || (seg0 & 0xfe00) == 0xfc00
        // Link-local unicast (fe80::/10)
        || (seg0 & 0xffc0) == 0xfe80
}

pub fn validate_target_url_with_policy(raw: &str, allow_private: bool) -> Result<String, ApiError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err(ApiError::bad_request(
            "invalid_webhook_url",
            "URL webhook tidak valid atau terlalu panjang.",
        ));
    }

    let parsed = Url::parse(trimmed).map_err(|_| {
        ApiError::bad_request("invalid_webhook_url", "Format URL webhook tidak valid.")
    })?;

    match parsed.scheme() {
        "https" => {}
        "http" if allow_private => {}
        _ => {
            return Err(ApiError::bad_request(
                "webhook_https_required",
                "Webhook tujuan wajib menggunakan protokol https://.",
            ));
        }
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(ApiError::bad_request(
            "invalid_webhook_url",
            "URL webhook tidak boleh menyertakan kredensial tertanam.",
        ));
    }

    let host = parsed.host_str().ok_or_else(|| {
        ApiError::bad_request("invalid_webhook_url", "Host URL webhook wajib tersedia.")
    })?;

    if !allow_private {
        let lower_host = host.trim_end_matches('.').to_ascii_lowercase();
        if lower_host == "localhost"
            || lower_host.ends_with(".localhost")
            || lower_host.ends_with(".local")
            || lower_host.ends_with(".internal")
            || lower_host == "metadata.google.internal"
        {
            return Err(ApiError::bad_request(
                "webhook_host_forbidden",
                "Host lokal atau internal tidak diizinkan sebagai tujuan webhook.",
            ));
        }

        let ip_candidate = lower_host.trim_start_matches('[').trim_end_matches(']');
        if let Ok(ip) = ip_candidate.parse::<IpAddr>() {
            if is_forbidden_webhook_ip(ip) {
                return Err(ApiError::bad_request(
                    "webhook_host_forbidden",
                    "Alamat IP privat, loopback, atau link-local tidak diizinkan sebagai tujuan webhook.",
                ));
            }
        }
    }

    Ok(trimmed.to_string())
}

fn validate_target_url(raw: &str) -> Result<String, ApiError> {
    validate_target_url_with_policy(raw, allow_private_webhook_urls())
}

async fn verify_dispatch_destination(target_url: &str) -> Result<(), String> {
    let allow_private = allow_private_webhook_urls();
    if let Err(err) = validate_target_url_with_policy(target_url, allow_private) {
        return Err(err.code.to_string());
    }
    if allow_private {
        return Ok(());
    }

    let parsed = Url::parse(target_url).map_err(|_| "invalid_webhook_url".to_string())?;
    let host = parsed
        .host_str()
        .ok_or_else(|| "invalid_webhook_url".to_string())?;
    let port = parsed.port_or_known_default().unwrap_or(443);

    let addrs = lookup_host((host, port))
        .await
        .map_err(|_| "dns_resolution_failed".to_string())?;

    let mut saw_any = false;
    for sock in addrs {
        saw_any = true;
        if is_forbidden_webhook_ip(sock.ip()) {
            return Err("ssrf_blocked_resolved_ip".to_string());
        }
    }
    if !saw_any {
        return Err("dns_no_records".to_string());
    }
    Ok(())
}

fn validate_events(raw: &[String]) -> Result<Vec<String>, ApiError> {
    let mut normalized = Vec::new();
    for ev in raw {
        let trimmed = ev.trim();
        if !ALLOWED_WEBHOOK_EVENTS.contains(&trimmed) {
            return Err(ApiError::bad_request(
                "invalid_webhook_event",
                format!(
                    "Unsupported webhook event '{trimmed}'. Allowed: {}",
                    ALLOWED_WEBHOOK_EVENTS.join(", ")
                ),
            ));
        }
        if !normalized
            .iter()
            .any(|existing: &String| existing == trimmed)
        {
            normalized.push(trimmed.to_string());
        }
    }
    if normalized.is_empty() {
        return Err(ApiError::bad_request(
            "empty_webhook_events",
            "At least one webhook event must be selected",
        ));
    }
    Ok(normalized)
}

fn validate_secret(raw: Option<&str>) -> Result<String, ApiError> {
    match raw {
        Some(s) => {
            let trimmed = s.trim();
            if trimmed.len() < 16 {
                return Err(ApiError::bad_request(
                    "invalid_webhook_secret",
                    "secret_key must be at least 16 characters",
                ));
            }
            Ok(trimmed.to_string())
        }
        None => Ok(format!(
            "whsec_{}{}",
            Uuid::new_v4().simple(),
            Uuid::new_v4().simple()
        )),
    }
}

pub async fn create_webhook(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Json(payload): Json<CreateWebhookRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    user.enforce_embed_write()?;
    require_webhook_role(&user)?;
    let pool = state.require_db()?;
    let target_url = validate_target_url(&payload.target_url)?;
    let events = validate_events(&payload.events)?;
    let secret_key = validate_secret(payload.secret_key.as_deref())?;
    let is_active = payload.is_active.unwrap_or(true);
    let id = Uuid::new_v4();

    let created = sqlx::query_as::<_, WebhookSubscriptionView>(
        r#"
        INSERT INTO xcore_webhook_subscriptions (
            id, owner_user_id, clinic_id, target_url, secret_key, events, is_active
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, owner_user_id, clinic_id, target_url, events, is_active, created_at, updated_at
        "#,
    )
    .bind(id)
    .bind(user.id)
    .bind(user.active_clinic_id())
    .bind(&target_url)
    .bind(&secret_key)
    .bind(&events)
    .bind(is_active)
    .fetch_one(pool)
    .await?;

    Ok((
        StatusCode::CREATED,
        Json(json!({
            "webhook": created,
            "secret_key": secret_key,
        })),
    ))
}

pub async fn list_webhooks(
    State(state): State<AppState>,
    user: AuthenticatedUser,
) -> Result<Json<Value>, ApiError> {
    require_webhook_role(&user)?;
    let pool = state.require_db()?;
    let clinic_id = user.active_clinic_id();
    let webhooks = sqlx::query_as::<_, WebhookSubscriptionView>(
        r#"
        SELECT id, owner_user_id, clinic_id, target_url, events, is_active, created_at, updated_at
        FROM xcore_webhook_subscriptions
        WHERE owner_user_id = $1
           OR ($2::bigint IS NOT NULL AND clinic_id = $2)
        ORDER BY created_at DESC
        "#,
    )
    .bind(user.id)
    .bind(clinic_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "webhooks": webhooks })))
}

pub async fn update_webhook(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(webhook_id): AxumPath<Uuid>,
    Json(payload): Json<UpdateWebhookRequest>,
) -> Result<Json<Value>, ApiError> {
    user.enforce_embed_write()?;
    require_webhook_role(&user)?;
    let pool = state.require_db()?;

    let existing = sqlx::query_as::<_, WebhookSubscriptionView>(
        r#"
        SELECT id, owner_user_id, clinic_id, target_url, events, is_active, created_at, updated_at
        FROM xcore_webhook_subscriptions
        WHERE id = $1 AND owner_user_id = $2
        "#,
    )
    .bind(webhook_id)
    .bind(user.id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("webhook_not_found", "Webhook subscription not found"))?;

    let target_url = match payload.target_url.as_deref() {
        Some(u) => validate_target_url(u)?,
        None => existing.target_url,
    };
    let events = match payload.events.as_deref() {
        Some(e) => validate_events(e)?,
        None => existing.events,
    };
    let is_active = payload.is_active.unwrap_or(existing.is_active);

    let updated = if let Some(ref secret) = payload.secret_key {
        let valid_secret = validate_secret(Some(secret))?;
        sqlx::query_as::<_, WebhookSubscriptionView>(
            r#"
            UPDATE xcore_webhook_subscriptions
            SET target_url = $2, events = $3, is_active = $4, secret_key = $5
            WHERE id = $1
            RETURNING id, owner_user_id, clinic_id, target_url, events, is_active, created_at, updated_at
            "#,
        )
        .bind(webhook_id)
        .bind(&target_url)
        .bind(&events)
        .bind(is_active)
        .bind(&valid_secret)
        .fetch_one(pool)
        .await?
    } else {
        sqlx::query_as::<_, WebhookSubscriptionView>(
            r#"
            UPDATE xcore_webhook_subscriptions
            SET target_url = $2, events = $3, is_active = $4
            WHERE id = $1
            RETURNING id, owner_user_id, clinic_id, target_url, events, is_active, created_at, updated_at
            "#,
        )
        .bind(webhook_id)
        .bind(&target_url)
        .bind(&events)
        .bind(is_active)
        .fetch_one(pool)
        .await?
    };

    Ok(Json(json!({ "webhook": updated })))
}

pub async fn delete_webhook(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(webhook_id): AxumPath<Uuid>,
) -> Result<StatusCode, ApiError> {
    user.enforce_embed_write()?;
    require_webhook_role(&user)?;
    let pool = state.require_db()?;
    let res =
        sqlx::query("DELETE FROM xcore_webhook_subscriptions WHERE id = $1 AND owner_user_id = $2")
            .bind(webhook_id)
            .bind(user.id)
            .execute(pool)
            .await?;

    if res.rows_affected() == 0 {
        return Err(ApiError::not_found(
            "webhook_not_found",
            "Webhook subscription not found",
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_webhook_deliveries(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(webhook_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    require_webhook_role(&user)?;
    let pool = state.require_db()?;
    let clinic_id = user.active_clinic_id();
    let allowed: Option<Uuid> = sqlx::query_scalar(
        r#"
        SELECT id FROM xcore_webhook_subscriptions
        WHERE id = $1
          AND (owner_user_id = $2 OR ($3::bigint IS NOT NULL AND clinic_id = $3))
        "#,
    )
    .bind(webhook_id)
    .bind(user.id)
    .bind(clinic_id)
    .fetch_optional(pool)
    .await?;

    if allowed.is_none() {
        return Err(ApiError::not_found(
            "webhook_not_found",
            "Webhook subscription not found",
        ));
    }

    let deliveries = sqlx::query_as::<_, WebhookDeliveryView>(
        r#"
        SELECT id, subscription_id, event_type, payload, status, attempts, max_attempts,
               next_retry_at, last_http_status, last_error, delivered_at, created_at
        FROM xcore_webhook_outbox
        WHERE subscription_id = $1
        ORDER BY created_at DESC
        LIMIT 100
        "#,
    )
    .bind(webhook_id)
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "deliveries": deliveries })))
}

pub async fn enqueue_webhook_event(
    pool: &PgPool,
    owner_user_id: i64,
    clinic_id: Option<i64>,
    event_type: &str,
    payload: Value,
) {
    let sub_ids: Result<Vec<Uuid>, _> = sqlx::query_scalar(
        r#"
        SELECT id
        FROM xcore_webhook_subscriptions
        WHERE is_active = TRUE
          AND $3 = ANY(events)
          AND (owner_user_id = $1 OR ($2::bigint IS NOT NULL AND clinic_id = $2))
        "#,
    )
    .bind(owner_user_id)
    .bind(clinic_id)
    .bind(event_type)
    .fetch_all(pool)
    .await;

    let Ok(ids) = sub_ids else {
        return;
    };

    for sub_id in ids {
        let _ = sqlx::query(
            r#"
            INSERT INTO xcore_webhook_outbox (id, subscription_id, event_type, payload)
            VALUES ($1, $2, $3, $4)
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(sub_id)
        .bind(event_type)
        .bind(&payload)
        .execute(pool)
        .await;
    }
}

pub async fn dispatch_due_batch(
    pool: &PgPool,
    client: &reqwest::Client,
    limit: i64,
) -> Result<usize, ApiError> {
    let due_rows = sqlx::query_as::<_, DueOutboxRow>(
        r#"
        SELECT o.id, o.event_type, o.payload, o.attempts, o.max_attempts,
               s.target_url, s.secret_key
        FROM xcore_webhook_outbox o
        INNER JOIN xcore_webhook_subscriptions s ON s.id = o.subscription_id
        WHERE o.status IN ('pending', 'failed')
          AND o.next_retry_at <= NOW()
          AND s.is_active = TRUE
        ORDER BY o.next_retry_at ASC, o.created_at ASC
        LIMIT $1
        "#,
    )
    .bind(limit)
    .fetch_all(pool)
    .await?;

    let processed = due_rows.len();
    for row in due_rows {
        let next_attempts = row.attempts + 1;

        if let Err(ssrf_code) = verify_dispatch_destination(&row.target_url).await {
            tracing::warn!(
                outbox_id = %row.id,
                event_type = %row.event_type,
                reason = %ssrf_code,
                "blocked outbound webhook delivery by destination policy"
            );
            record_delivery_failure(
                pool,
                row.id,
                next_attempts,
                row.max_attempts,
                None,
                &ssrf_code,
            )
            .await?;
            continue;
        }

        let body_bytes = serde_json::to_vec(&row.payload).unwrap_or_else(|_| b"{}".to_vec());
        let signature = compute_hmac_signature(&row.secret_key, &body_bytes);

        let send_res = client
            .post(&row.target_url)
            .header("Content-Type", "application/json")
            .header("X-XCore-Event", &row.event_type)
            .header("X-XCore-Delivery-Id", row.id.to_string())
            .header("X-XCore-Signature-256", &signature)
            .body(body_bytes)
            .send()
            .await;

        match send_res {
            Ok(resp) if resp.status().is_success() => {
                let code = resp.status().as_u16() as i32;
                sqlx::query(
                    r#"
                    UPDATE xcore_webhook_outbox
                    SET status = 'delivered',
                        attempts = $2,
                        last_http_status = $3,
                        last_error = NULL,
                        delivered_at = NOW()
                    WHERE id = $1
                    "#,
                )
                .bind(row.id)
                .bind(next_attempts)
                .bind(code)
                .execute(pool)
                .await?;
            }
            Ok(resp) => {
                let code = resp.status().as_u16() as i32;
                let err_msg = format!("HTTP {code}");
                record_delivery_failure(
                    pool,
                    row.id,
                    next_attempts,
                    row.max_attempts,
                    Some(code),
                    &err_msg,
                )
                .await?;
            }
            Err(err) => {
                let err_msg = err.to_string();
                record_delivery_failure(
                    pool,
                    row.id,
                    next_attempts,
                    row.max_attempts,
                    None,
                    &err_msg,
                )
                .await?;
            }
        }
    }

    Ok(processed)
}

async fn record_delivery_failure(
    pool: &PgPool,
    outbox_id: Uuid,
    attempts: i32,
    max_attempts: i32,
    http_status: Option<i32>,
    err_msg: &str,
) -> Result<(), ApiError> {
    let next_status = if attempts >= max_attempts {
        "dead_letter"
    } else {
        "failed"
    };
    let backoff_secs = (5i64.saturating_mul(1i64 << (attempts.min(10) as u32))).min(3600);

    sqlx::query(
        r#"
        UPDATE xcore_webhook_outbox
        SET status = $2,
            attempts = $3,
            last_http_status = $4,
            last_error = $5,
            next_retry_at = NOW() + make_interval(secs => $6::double precision)
        WHERE id = $1
        "#,
    )
    .bind(outbox_id)
    .bind(next_status)
    .bind(attempts)
    .bind(http_status)
    .bind(err_msg)
    .bind(backoff_secs as f64)
    .execute(pool)
    .await?;
    Ok(())
}

pub fn spawn_webhook_dispatcher(
    pool: PgPool,
    mut shutdown: tokio::sync::watch::Receiver<bool>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("build reqwest client");

        loop {
            if let Err(err) = dispatch_due_batch(&pool, &client, 20).await {
                tracing::warn!(error = %err.message, "webhook dispatch batch failed");
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                _ = shutdown.changed() => {
                    if *shutdown.borrow() {
                        break;
                    }
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_ssrf_and_insecure_webhook_urls_by_default() {
        assert!(validate_target_url_with_policy("http://hooks.example.com/xcore", false).is_err());
        assert!(validate_target_url_with_policy("https://127.0.0.1/hook", false).is_err());
        assert!(
            validate_target_url_with_policy("https://169.254.169.254/latest/meta-data", false)
                .is_err()
        );
        assert!(validate_target_url_with_policy("https://10.0.0.5/hook", false).is_err());
        assert!(validate_target_url_with_policy("https://192.168.1.10/hook", false).is_err());
        assert!(validate_target_url_with_policy("https://[::1]/hook", false).is_err());
        assert!(validate_target_url_with_policy("https://localhost:8080/hook", false).is_err());
        assert!(
            validate_target_url_with_policy("https://metadata.google.internal/v1", false).is_err()
        );
        assert!(
            validate_target_url_with_policy("https://user:pass@hooks.example.com/hook", false)
                .is_err()
        );
        assert!(
            validate_target_url_with_policy("https://hooks.clinic.example/xcore", false).is_ok()
        );
    }

    #[test]
    fn rejects_ipv4_mapped_ipv6_private_addresses() {
        let mapped: IpAddr = "::ffff:127.0.0.1".parse().unwrap();
        assert!(is_forbidden_webhook_ip(mapped));
        let public_v4: IpAddr = "93.184.216.34".parse().unwrap();
        assert!(!is_forbidden_webhook_ip(public_v4));
    }
}
