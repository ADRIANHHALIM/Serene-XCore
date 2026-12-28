use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::Response;
use axum::Json;
use jsonwebtoken::{decode, DecodingKey, Validation};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;

use crate::auth::JwtClaims;
use crate::error::ApiError;
use crate::AppState;

pub const PRICING_VERSION: &str = "2026-04-anthropic-v1";
pub const TELEMETRY_KEY_HEADER: &str = "x-xcore-telemetry-key";
pub const USER_AUTH_HEADER: &str = "x-xcore-user-authorization";

#[derive(Debug, Clone, Copy)]
pub struct ModelPricingUsdPerMillion {
    pub input: f64,
    pub output: f64,
    pub cache_creation: f64,
    pub cache_read: f64,
}

/// Versioned reference pricing (USD per 1M tokens) for administrative cost
/// estimation ONLY. Never used for automated billing or invoicing.
pub fn resolve_model_pricing(provider: &str, model: &str) -> Option<ModelPricingUsdPerMillion> {
    if !provider.eq_ignore_ascii_case("anthropic") {
        return None;
    }
    let m = model.trim().to_ascii_lowercase();
    if m.starts_with("claude-opus-4") || m.starts_with("claude-opus-5") {
        Some(ModelPricingUsdPerMillion {
            input: 15.0,
            output: 75.0,
            cache_creation: 18.75,
            cache_read: 1.50,
        })
    } else if m.starts_with("claude-sonnet-4")
        || m.starts_with("claude-3-7-sonnet")
        || m.starts_with("claude-3-5-sonnet")
    {
        Some(ModelPricingUsdPerMillion {
            input: 3.0,
            output: 15.0,
            cache_creation: 3.75,
            cache_read: 0.30,
        })
    } else if m.starts_with("claude-haiku-4") || m.starts_with("claude-3-5-haiku") {
        Some(ModelPricingUsdPerMillion {
            input: 0.80,
            output: 4.0,
            cache_creation: 1.0,
            cache_read: 0.08,
        })
    } else {
        None
    }
}

pub fn estimate_cost_usd(
    provider: &str,
    model: Option<&str>,
    auth_mode: &str,
    usage_complete: bool,
    input_tokens: Option<i64>,
    output_tokens: Option<i64>,
    cache_creation_tokens: Option<i64>,
    cache_read_tokens: Option<i64>,
) -> (Option<f64>, Option<&'static str>) {
    if !usage_complete || !auth_mode.eq_ignore_ascii_case("key") {
        return (None, None);
    }
    let Some(model_name) = model else {
        return (None, None);
    };
    let Some(pricing) = resolve_model_pricing(provider, model_name) else {
        return (None, None);
    };
    let inp = input_tokens.unwrap_or(0) as f64;
    let out = output_tokens.unwrap_or(0) as f64;
    let cc = cache_creation_tokens.unwrap_or(0) as f64;
    let cr = cache_read_tokens.unwrap_or(0) as f64;

    let cost = (inp * pricing.input
        + out * pricing.output
        + cc * pricing.cache_creation
        + cr * pricing.cache_read)
        / 1_000_000.0;
    let rounded = (cost * 1_000_000.0).round() / 1_000_000.0;
    (Some(rounded), Some(PRICING_VERSION))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Strictly typed telemetry payload. Unknown fields (such as raw prompts,
/// responses, images, or credentials) are rejected automatically.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecordAiUsageRequest {
    pub idempotency_key: String,
    pub request_id: String,
    pub conversation_id: String,
    #[serde(default = "default_provider")]
    pub provider: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub input_tokens: Option<i64>,
    #[serde(default)]
    pub output_tokens: Option<i64>,
    #[serde(default)]
    pub cache_creation_tokens: Option<i64>,
    #[serde(default)]
    pub cache_read_tokens: Option<i64>,
    #[serde(default)]
    pub reported_cost_usd: Option<f64>,
    #[serde(default)]
    pub duration_ms: Option<i64>,
    pub status: String,
    #[serde(default = "default_accounting_source")]
    pub accounting_source: String,
    #[serde(default = "default_auth_mode")]
    pub auth_mode: String,
    #[serde(default)]
    pub usage_complete: bool,
    #[serde(default)]
    pub tool_call_count: i32,
}

fn default_provider() -> String {
    "anthropic".to_string()
}

fn default_accounting_source() -> String {
    "claude_agent_sdk".to_string()
}

fn default_auth_mode() -> String {
    "unknown".to_string()
}

#[derive(Debug, Serialize)]
pub struct RecordAiUsageResponse {
    pub recorded: bool,
    pub duplicate: bool,
    pub id: Option<i64>,
    pub attributed_user_id: Option<i64>,
    pub estimated_cost_usd: Option<f64>,
    pub pricing_version: Option<String>,
}

async fn resolve_verified_user_id(
    pool: &PgPool,
    jwt_secret: &str,
    headers: &HeaderMap,
) -> Result<Option<i64>, ApiError> {
    let Some(raw) = headers.get(USER_AUTH_HEADER).and_then(|v| v.to_str().ok()) else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let token = trimmed
        .strip_prefix("Bearer ")
        .or_else(|| trimmed.strip_prefix("bearer "))
        .ok_or_else(|| {
            ApiError::unauthorized(
                "invalid_user_authorization",
                "Header otorisasi tidak valid.",
            )
        })?;

    let decoded = decode::<JwtClaims>(
        token,
        &DecodingKey::from_secret(jwt_secret.as_bytes()),
        &Validation::default(),
    )
    .map_err(|_| {
        ApiError::unauthorized(
            "invalid_user_token",
            "Token pengguna tidak valid atau kedaluwarsa.",
        )
    })?;

    if decoded.claims.embed_scope.is_some() || decoded.claims.token_type.as_deref() == Some("embed")
    {
        return Err(ApiError::forbidden(
            "embed_token_not_allowed",
            "Token embed tidak dapat digunakan untuk atribusi Copilot.",
        ));
    }

    let user_id = decoded.claims.sub.parse::<i64>().map_err(|_| {
        ApiError::unauthorized(
            "invalid_user_sub",
            "Identitas pengguna pada token tidak valid.",
        )
    })?;

    let exists_active: Option<bool> =
        sqlx::query_scalar("SELECT is_active FROM xcore_users WHERE id = $1")
            .bind(user_id)
            .fetch_optional(pool)
            .await?;

    match exists_active {
        Some(true) => Ok(Some(user_id)),
        _ => Err(ApiError::unauthorized(
            "user_not_active",
            "Akun pengguna tidak aktif atau tidak ditemukan.",
        )),
    }
}

pub async fn record_ai_usage(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<RecordAiUsageRequest>,
) -> Result<(StatusCode, Json<RecordAiUsageResponse>), ApiError> {
    let Some(expected_secret) = state.config.ai_telemetry_secret.as_deref() else {
        return Err(ApiError::service_unavailable(
            "ai_telemetry_not_configured",
            "AI telemetry write endpoint is not configured on this server.",
        ));
    };

    let provided_secret = headers
        .get(TELEMETRY_KEY_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .unwrap_or("");
    if !constant_time_eq(provided_secret.as_bytes(), expected_secret.as_bytes()) {
        return Err(ApiError::unauthorized(
            "invalid_telemetry_key",
            "Telemetry service key is missing or invalid.",
        ));
    }

    let pool = state.require_db()?;

    let idempotency_key = payload.idempotency_key.trim();
    let request_id = payload.request_id.trim();
    let conversation_id = payload.conversation_id.trim();
    if idempotency_key.is_empty()
        || idempotency_key.len() > 128
        || request_id.is_empty()
        || request_id.len() > 128
        || conversation_id.is_empty()
        || conversation_id.len() > 128
    {
        return Err(ApiError::bad_request(
            "invalid_telemetry_identifiers",
            "idempotency_key, request_id, dan conversation_id wajib diisi (maks 128 karakter).",
        ));
    }

    let status = payload.status.trim();
    if !matches!(
        status,
        "success" | "error" | "aborted" | "refused" | "budget_exceeded"
    ) {
        return Err(ApiError::bad_request(
            "invalid_ai_usage_status",
            "Status AI usage tidak valid.",
        ));
    }

    for (name, val) in [
        ("input_tokens", payload.input_tokens),
        ("output_tokens", payload.output_tokens),
        ("cache_creation_tokens", payload.cache_creation_tokens),
        ("cache_read_tokens", payload.cache_read_tokens),
        ("duration_ms", payload.duration_ms),
    ] {
        if let Some(v) = val {
            if v < 0 {
                return Err(ApiError::bad_request(
                    "negative_counter",
                    format!("Nilai {name} tidak boleh negatif."),
                ));
            }
        }
    }
    if payload.tool_call_count < 0 {
        return Err(ApiError::bad_request(
            "negative_counter",
            "tool_call_count tidak boleh negatif.",
        ));
    }

    let attributed_user_id =
        resolve_verified_user_id(pool, &state.config.jwt_secret, &headers).await?;

    let provider = payload.provider.trim();
    let provider = if provider.is_empty() {
        "anthropic"
    } else {
        &provider[..provider.len().min(64)]
    };
    let model = payload
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s[..s.len().min(128)].to_string());

    let auth_mode = match payload.auth_mode.trim().to_ascii_lowercase().as_str() {
        "key" => "key",
        "login" => "login",
        _ => "unknown",
    };

    let accounting_source = if attributed_user_id.is_none() {
        "dev_unattributed".to_string()
    } else {
        let src = payload.accounting_source.trim();
        if src.is_empty() {
            "claude_agent_sdk".to_string()
        } else {
            src[..src.len().min(64)].to_string()
        }
    };

    let any_token_known = payload.input_tokens.is_some()
        || payload.output_tokens.is_some()
        || payload.cache_creation_tokens.is_some()
        || payload.cache_read_tokens.is_some();

    let total_tokens = if any_token_known {
        Some(
            payload
                .input_tokens
                .unwrap_or(0)
                .saturating_add(payload.output_tokens.unwrap_or(0))
                .saturating_add(payload.cache_creation_tokens.unwrap_or(0))
                .saturating_add(payload.cache_read_tokens.unwrap_or(0)),
        )
    } else {
        None
    };

    // Never infer actual billing cost from personal developer login subscriptions.
    let reported_cost_usd = if auth_mode == "key" {
        payload
            .reported_cost_usd
            .filter(|c| c.is_finite() && *c >= 0.0)
    } else {
        None
    };

    let (estimated_cost_usd, pricing_version) = estimate_cost_usd(
        provider,
        model.as_deref(),
        auth_mode,
        payload.usage_complete,
        payload.input_tokens,
        payload.output_tokens,
        payload.cache_creation_tokens,
        payload.cache_read_tokens,
    );

    let inserted_id: Option<i64> = sqlx::query_scalar(
        r#"
        INSERT INTO xcore_ai_usage_events (
          idempotency_key,
          user_id,
          request_id,
          conversation_id,
          provider,
          model,
          input_tokens,
          output_tokens,
          cache_creation_tokens,
          cache_read_tokens,
          total_tokens,
          reported_cost_usd,
          estimated_cost_usd,
          pricing_version,
          cost_currency,
          duration_ms,
          status,
          accounting_source,
          auth_mode,
          usage_complete,
          tool_call_count
        )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11,
          $12, $13, $14, 'USD', $15,
          $16, $17, $18, $19, $20
        )
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id
        "#,
    )
    .bind(idempotency_key)
    .bind(attributed_user_id)
    .bind(request_id)
    .bind(conversation_id)
    .bind(provider)
    .bind(model.as_deref())
    .bind(payload.input_tokens)
    .bind(payload.output_tokens)
    .bind(payload.cache_creation_tokens)
    .bind(payload.cache_read_tokens)
    .bind(total_tokens)
    .bind(reported_cost_usd)
    .bind(estimated_cost_usd)
    .bind(pricing_version)
    .bind(payload.duration_ms)
    .bind(status)
    .bind(&accounting_source)
    .bind(auth_mode)
    .bind(payload.usage_complete)
    .bind(payload.tool_call_count)
    .fetch_optional(pool)
    .await?;

    let duplicate = inserted_id.is_none();
    let http_status = if duplicate {
        StatusCode::OK
    } else {
        StatusCode::CREATED
    };

    Ok((
        http_status,
        Json(RecordAiUsageResponse {
            recorded: !duplicate,
            duplicate,
            id: inserted_id,
            attributed_user_id,
            estimated_cost_usd,
            pricing_version: pricing_version.map(String::from),
        }),
    ))
}

/// Production-safe reverse proxy for `/copilot/*` when `XCORE_AGENT_URL` is configured.
/// Streams NDJSON responses directly from internal `xcore-agent` without buffering.
pub async fn proxy_copilot(
    State(state): State<AppState>,
    Path(subpath): Path<String>,
    method: Method,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, ApiError> {
    let Some(agent_base) = state.config.copilot_agent_url.as_deref() else {
        return Err(ApiError::service_unavailable(
            "copilot_not_configured",
            "Layanan AI Copilot belum dikonfigurasi pada server (XCORE_AGENT_URL).",
        ));
    };

    let clean_sub = subpath.trim_start_matches('/');
    if !matches!(clean_sub, "health" | "models" | "ask" | "result") {
        return Err(ApiError::not_found(
            "copilot_route_not_found",
            "Endpoint Copilot tidak ditemukan.",
        ));
    }

    let target_url = format!("{}/copilot/{}", agent_base.trim_end_matches('/'), clean_sub);
    let client = reqwest::Client::new();
    let req_method = reqwest::Method::from_bytes(method.as_str().as_bytes())
        .map_err(|_| ApiError::bad_request("invalid_method", "HTTP method tidak valid."))?;

    let mut req = client.request(req_method, &target_url);
    if let Some(auth) = headers.get(header::AUTHORIZATION) {
        if let Ok(val) = auth.to_str() {
            req = req.header(header::AUTHORIZATION, val);
        }
    }
    if let Some(ct) = headers.get(header::CONTENT_TYPE) {
        if let Ok(val) = ct.to_str() {
            req = req.header(header::CONTENT_TYPE, val);
        }
    }

    if method == Method::POST {
        let bytes = axum::body::to_bytes(body, 32 * 1024 * 1024)
            .await
            .map_err(|_| {
                ApiError::bad_request("invalid_body", "Payload Copilot terlalu besar atau rusak.")
            })?;
        req = req.body(bytes);
    }

    let upstream = req.send().await.map_err(|_| {
        ApiError::service_unavailable(
            "copilot_unreachable",
            "Layanan AI Copilot sedang tidak dapat dijangkau.",
        )
    })?;

    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = upstream
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/json")
        .to_string();

    let stream = upstream.bytes_stream();
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from_stream(stream))
        .map_err(|_| ApiError::internal("Gagal meneruskan respons Copilot."))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{header, Request};
    use chrono::Utc;
    use http_body_util::BodyExt;
    use jsonwebtoken::{encode, EncodingKey, Header};
    use serde_json::{json, Value};
    use sqlx::postgres::PgPoolOptions;
    use tower::ServiceExt;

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
    fn pricing_estimates_only_when_complete_and_key_auth() {
        let (cost, ver) = estimate_cost_usd(
            "anthropic",
            Some("claude-sonnet-4-5"),
            "key",
            true,
            Some(1_000_000),
            Some(100_000),
            Some(0),
            Some(0),
        );
        assert_eq!(cost, Some(4.5));
        assert_eq!(ver, Some(PRICING_VERSION));

        // Personal login subscription must NOT infer cost
        let (login_cost, _) = estimate_cost_usd(
            "anthropic",
            Some("claude-sonnet-4-5"),
            "login",
            true,
            Some(1_000_000),
            Some(100_000),
            None,
            None,
        );
        assert_eq!(login_cost, None);

        // Incomplete usage must NOT fabricate cost
        let (inc_cost, _) = estimate_cost_usd(
            "anthropic",
            Some("claude-sonnet-4-5"),
            "key",
            false,
            Some(1000),
            None,
            None,
            None,
        );
        assert_eq!(inc_cost, None);
    }

    #[tokio::test]
    async fn internal_ai_usage_enforces_secret_idempotency_and_user_attribution() {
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
        cfg.jwt_secret = "test-ai-usage-jwt-secret".to_string();
        cfg.ai_telemetry_secret = Some("test-telemetry-shared-secret".to_string());
        let jwt_secret = cfg.jwt_secret.clone();
        let tel_secret = cfg.ai_telemetry_secret.clone().unwrap();
        let app = build_router(AppState::new(cfg, Some(pool.clone())));
        let tag = uuid::Uuid::new_v4().simple().to_string();

        let user_a: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Dr. AI A', ARRAY['dentist']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("ai-a-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let user_b: i64 = sqlx::query_scalar(
            "INSERT INTO xcore_users (email, password_hash, full_name, roles, is_active, registration_status) VALUES ($1, 'h', 'Mhs AI B', ARRAY['student']::text[], TRUE, 'approved') RETURNING id",
        )
        .bind(format!("ai-b-{tag}@serene-mon.local"))
        .fetch_one(&pool)
        .await
        .unwrap();

        let token_a = issue_jwt(&jwt_secret, user_a, vec!["dentist"]);
        let token_b = issue_jwt(&jwt_secret, user_b, vec!["student"]);

        let base_payload = json!({
            "idempotency_key": format!("idem-{tag}-1"),
            "request_id": format!("req-{tag}-1"),
            "conversation_id": format!("conv-{tag}"),
            "provider": "anthropic",
            "model": "claude-sonnet-4-5",
            "input_tokens": 1200,
            "output_tokens": 300,
            "cache_creation_tokens": 100,
            "cache_read_tokens": 400,
            "duration_ms": 1500,
            "status": "success",
            "accounting_source": "claude_agent_sdk",
            "auth_mode": "key",
            "usage_complete": true,
            "tool_call_count": 2
        });

        // 1. Missing telemetry key -> 401
        let r_unauth = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/internal/ai-usage")
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(base_payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r_unauth.status(), StatusCode::UNAUTHORIZED);

        // 2. Rejects unknown fields (such as raw prompt text)
        let bad_payload = json!({
            "idempotency_key": format!("idem-{tag}-bad"),
            "request_id": "r1",
            "conversation_id": "c1",
            "status": "success",
            "prompt": "raw patient question must be rejected"
        });
        let r_bad = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/internal/ai-usage")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(TELEMETRY_KEY_HEADER, &tel_secret)
                    .body(Body::from(bad_payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r_bad.status(), StatusCode::UNPROCESSABLE_ENTITY);

        // 3. Valid authenticated record for User A
        let r_ok = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/internal/ai-usage")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(TELEMETRY_KEY_HEADER, &tel_secret)
                    .header(USER_AUTH_HEADER, format!("Bearer {token_a}"))
                    .body(Body::from(base_payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r_ok.status(), StatusCode::CREATED);
        let ok_json: Value =
            serde_json::from_slice(&r_ok.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(ok_json["recorded"].as_bool(), Some(true));
        assert_eq!(ok_json["attributed_user_id"].as_i64(), Some(user_a));
        assert!(ok_json["estimated_cost_usd"].as_f64().unwrap() > 0.0);

        // 4. Duplicate idempotency_key -> 200 duplicate=true, no double count
        let r_dup = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/internal/ai-usage")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(TELEMETRY_KEY_HEADER, &tel_secret)
                    .header(USER_AUTH_HEADER, format!("Bearer {token_a}"))
                    .body(Body::from(base_payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r_dup.status(), StatusCode::OK);
        let dup_json: Value =
            serde_json::from_slice(&r_dup.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(dup_json["duplicate"].as_bool(), Some(true));

        // 5. Missing usage for User B -> stored with NULL tokens, not 0
        let missing_payload = json!({
            "idempotency_key": format!("idem-{tag}-2"),
            "request_id": format!("req-{tag}-2"),
            "conversation_id": format!("conv-{tag}-b"),
            "status": "error",
            "auth_mode": "login",
            "usage_complete": false
        });
        let r_b = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/internal/ai-usage")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(TELEMETRY_KEY_HEADER, &tel_secret)
                    .header(USER_AUTH_HEADER, format!("Bearer {token_b}"))
                    .body(Body::from(missing_payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r_b.status(), StatusCode::CREATED);

        // 6. Unattributed dev usage (no USER_AUTH_HEADER) -> user_id = NULL
        let unattr_payload = json!({
            "idempotency_key": format!("idem-{tag}-3"),
            "request_id": format!("req-{tag}-3"),
            "conversation_id": format!("conv-{tag}-dev"),
            "status": "aborted",
            "auth_mode": "login",
            "usage_complete": false
        });
        let r_dev = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/v1/internal/ai-usage")
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(TELEMETRY_KEY_HEADER, &tel_secret)
                    .body(Body::from(unattr_payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r_dev.status(), StatusCode::CREATED);
        let dev_json: Value =
            serde_json::from_slice(&r_dev.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert!(dev_json["attributed_user_id"].is_null());

        let count_for_tag: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::BIGINT FROM xcore_ai_usage_events WHERE idempotency_key LIKE $1",
        )
        .bind(format!("idem-{tag}-%"))
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(count_for_tag, 3);

        let missing_total_tokens: Option<i64> = sqlx::query_scalar(
            "SELECT total_tokens FROM xcore_ai_usage_events WHERE idempotency_key = $1",
        )
        .bind(format!("idem-{tag}-2"))
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(
            missing_total_tokens, None,
            "Missing usage must be NULL, not 0"
        );

        // Cleanup
        let _ = sqlx::query("DELETE FROM xcore_ai_usage_events WHERE idempotency_key LIKE $1")
            .bind(format!("idem-{tag}-%"))
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM xcore_users WHERE id = ANY($1)")
            .bind(vec![user_a, user_b])
            .execute(&pool)
            .await;
    }
}
