pub mod access_policy;
pub mod admin_ai_usage;
pub mod admin_monitoring;
pub mod admin_operations;
pub mod admin_registrations;
mod admin_research;
pub mod admin_storage;
pub mod admin_studies;
pub mod admin_users;
pub mod ai_usage;
pub mod analysis_cases;
pub mod analysis_renders;
pub mod analysis_reports;
pub mod annotations;
pub mod auth;
pub mod captures;
pub mod config;
pub mod conversion;
pub mod deletion;
mod demo_requests;
pub mod device_scales;
pub mod error;
mod experiences;
pub mod imaging;
pub mod implant_plans;
pub mod patients;
mod public_stats;
pub mod shares;
pub mod storage_quota;
pub mod student_approvals;
pub mod studies;
pub mod webhooks;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{header, HeaderName, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Serialize;
use sqlx::PgPool;
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

use crate::config::ServerConfig;
use crate::conversion::ConversionManager;
use crate::error::ApiError;

pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("../../migrations");

pub async fn run_migrations(pool: &PgPool) -> Result<(), sqlx::migrate::MigrateError> {
    MIGRATOR.run(pool).await
}

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<ServerConfig>,
    pub db: Option<PgPool>,
    pub conversions: ConversionManager,
    pub shutting_down: Arc<AtomicBool>,
}

impl AppState {
    pub fn new(config: ServerConfig, db: Option<PgPool>) -> Self {
        Self {
            config: Arc::new(config),
            db,
            conversions: ConversionManager::new(),
            shutting_down: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn mark_shutting_down(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
    }

    pub fn is_shutting_down(&self) -> bool {
        self.shutting_down.load(Ordering::SeqCst)
    }

    pub fn require_db(&self) -> Result<&PgPool, ApiError> {
        self.db.as_ref().ok_or_else(|| {
            ApiError::service_unavailable("database_unavailable", "Database connection unavailable")
        })
    }
}

#[derive(Debug, Serialize)]
pub struct HealthResponse {
    pub status: &'static str,
    pub service: &'static str,
    pub version: &'static str,
    pub database: &'static str,
    pub modules: [&'static str; 3],
}

pub fn build_router(state: AppState) -> Router {
    let cors = build_cors_layer(&state.config.allowed_origins);
    let frontend_dist_dir = state.config.frontend_dist_dir.clone();

    let mut router = Router::new()
        .route("/api/v1/health", get(health_check))
        .route("/api/v1/health/live", get(liveness_check))
        .route("/api/v1/health/ready", get(readiness_check))
        .route("/api/v1/public/stats", get(public_stats::get))
        .route(
            "/api/v1/experiences",
            get(experiences::list)
                .post(experiences::create)
                .layer(axum::extract::DefaultBodyLimit::max(4096)),
        )
        .route(
            "/api/v1/experiences/withdraw",
            post(experiences::withdraw).layer(axum::extract::DefaultBodyLimit::max(4096)),
        )
        .route("/api/v1/admin/experiences", get(experiences::admin_list))
        .route(
            "/api/v1/admin/experiences/{id}/decision",
            post(experiences::admin_decide),
        )
        .route(
            "/api/v1/admin/deletion-jobs",
            get(deletion::list_deletion_jobs),
        )
        .route(
            "/api/v1/admin/deletion-jobs/{id}/retry",
            post(deletion::retry_deletion_job),
        )
        .route(
            "/api/v1/admin/storage/orphans",
            get(deletion::scan_orphaned_storage),
        )
        .route(
            "/api/v1/demo-requests",
            post(demo_requests::create).layer(axum::extract::DefaultBodyLimit::max(4096)),
        )
        .route("/api/v1/auth/register", post(auth::register))
        .route("/api/v1/auth/login", post(auth::login))
        .route("/api/v1/auth/me", get(auth::me))
        .route("/api/v1/auth/embed-token", post(auth::create_embed_token))
        .route(
            "/api/v1/admin/overview",
            get(admin_monitoring::get_admin_overview),
        )
        .route("/api/v1/admin/users", get(admin_users::list_admin_users))
        .route(
            "/api/v1/admin/users/{user_id}",
            get(admin_users::get_admin_user_detail),
        )
        .route(
            "/api/v1/admin/studies",
            get(admin_studies::list_admin_studies),
        )
        .route(
            "/api/v1/admin/studies/{study_id}/summary",
            get(admin_studies::get_admin_study_summary),
        )
        .route(
            "/api/v1/admin/storage/research-backup/studies",
            get(admin_research::list_studies_backup_status),
        )
        .route(
            "/api/v1/admin/storage/research-backup/studies/{study_id}/version",
            get(admin_research::get_study_version),
        )
        .route(
            "/api/v1/admin/storage/research-backup/studies/{study_id}/backup",
            post(admin_research::manual_backup),
        )
        .route(
            "/api/v1/admin/storage/research-backup",
            get(admin_research::status).post(admin_research::start),
        )
        .route(
            "/api/v1/admin/storage/summary",
            get(admin_storage::get_admin_storage_summary),
        )
        .route(
            "/api/v1/admin/storage/users",
            get(admin_storage::list_admin_storage_users),
        )
        .route(
            "/api/v1/admin/storage/breakdown",
            get(admin_storage::get_admin_storage_breakdown),
        )
        .route(
            "/api/v1/admin/ai-usage/summary",
            get(admin_ai_usage::get_admin_ai_summary),
        )
        .route(
            "/api/v1/admin/ai-usage/trends",
            get(admin_ai_usage::get_admin_ai_trends),
        )
        .route(
            "/api/v1/admin/ai-usage/users",
            get(admin_ai_usage::get_admin_ai_users),
        )
        .route(
            "/api/v1/admin/ai-usage/models",
            get(admin_ai_usage::get_admin_ai_models),
        )
        .route(
            "/api/v1/admin/ai-usage/requests",
            get(admin_ai_usage::list_admin_ai_requests),
        )
        .route(
            "/api/v1/admin/activity",
            get(admin_operations::get_admin_activity),
        )
        .route(
            "/api/v1/admin/system-health",
            get(admin_operations::get_admin_system_health),
        )
        .route(
            "/api/v1/admin/audit-logs",
            get(admin_operations::list_admin_audit_logs),
        )
        .route(
            "/api/v1/internal/ai-usage",
            post(ai_usage::record_ai_usage).layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route(
            "/copilot/{*path}",
            get(ai_usage::proxy_copilot)
                .post(ai_usage::proxy_copilot)
                .layer(DefaultBodyLimit::max(32 * 1024 * 1024)),
        )
        .route(
            "/api/v1/admin/registrations",
            get(admin_registrations::list_registrations),
        )
        .route(
            "/api/v1/admin/registrations/{id}/decision",
            post(admin_registrations::decide_registration),
        )
        .route(
            "/api/v1/patients",
            get(patients::list_patients).post(patients::create_patient),
        )
        .route(
            "/api/v1/patients/{id}",
            get(patients::get_patient)
                .patch(patients::update_patient)
                .delete(patients::delete_patient),
        )
        .route(
            "/api/v1/storage/quota",
            get(storage_quota::get_storage_quota),
        )
        .route(
            "/api/v1/x-core/storage",
            get(storage_quota::get_storage_quota),
        )
        .route(
            "/api/v1/x-core/upload",
            post(studies::upload_study).layer(DefaultBodyLimit::max(512 * 1024 * 1024)),
        )
        .route("/api/v1/x-core/studies", get(studies::list_studies))
        .route(
            "/api/v1/student-supervisors/dentists",
            get(student_approvals::list_supervisor_dentists),
        )
        .route(
            "/api/v1/student-supervisors",
            get(student_approvals::list_student_supervisors)
                .post(student_approvals::create_student_supervisor),
        )
        .route(
            "/api/v1/student-approvals",
            get(student_approvals::list_dpjp_approvals),
        )
        .route(
            "/api/v1/student-approvals/{id}/decision",
            post(student_approvals::decide_student_approval),
        )
        .route(
            "/api/v1/student-approvals/{id}/resubmit",
            post(student_approvals::resubmit_student_approval),
        )
        .route(
            "/api/v1/student-approvals/{id}/detail",
            get(student_approvals::get_student_approval_detail),
        )
        .route(
            "/api/v1/x-core/clinic/studies",
            get(shares::get_clinic_studies),
        )
        .route(
            "/api/v1/x-core/studies/{id}",
            get(studies::get_study_detail).delete(studies::delete_study),
        )
        .route(
            "/api/v1/x-core/studies/{id}/calibration",
            axum::routing::patch(studies::update_series_calibration),
        )
        .route(
            "/api/v1/x-core/studies/{id}/device-scale",
            axum::routing::put(device_scales::put_device_scale),
        )
        .route(
            "/api/v1/x-core/studies/{id}/implant-plan",
            get(implant_plans::get_implant_plan).put(implant_plans::save_implant_plan),
        )
        .route(
            "/api/v1/x-core/studies/{id}/captures",
            get(captures::list_study_captures)
                .post(captures::create_study_capture)
                .layer(DefaultBodyLimit::max(32 * 1024 * 1024)),
        )
        .route("/api/v1/x-core/captures", get(captures::list_all_captures))
        .route(
            "/api/v1/x-core/captures/{capture_id}",
            get(captures::get_capture_detail)
                .patch(captures::update_capture)
                .delete(captures::delete_capture),
        )
        .route(
            "/api/v1/x-core/captures/{capture_id}/image",
            get(captures::get_capture_image),
        )
        .route(
            "/api/v1/x-core/studies/{id}/share/recent-dentists",
            get(shares::list_recent_share_recipients),
        )
        .route(
            "/api/v1/x-core/studies/{id}/share/eligible-dentists",
            get(shares::get_eligible_dentists),
        )
        .route(
            "/api/v1/x-core/studies/{id}/share",
            post(shares::create_dentist_share),
        )
        .route(
            "/api/v1/x-core/studies/{id}/shares/dentists",
            get(shares::list_dentist_shares),
        )
        .route(
            "/api/v1/x-core/studies/{id}/shares/dentists/{recipient_id}",
            axum::routing::delete(shares::revoke_dentist_share),
        )
        .route(
            "/api/v1/x-core/studies/{id}/shares/public",
            get(shares::list_public_shares).post(shares::create_public_share),
        )
        .route(
            "/api/v1/x-core/studies/{id}/shares/public/{share_id}",
            axum::routing::delete(shares::revoke_public_share),
        )
        .route(
            "/api/v1/x-core/share/unlock",
            post(shares::unlock_patient_share),
        )
        .route(
            "/api/v1/x-core/share/{token}",
            get(shares::get_public_shared_study),
        )
        .route(
            "/api/v1/x-core/share/{token}/validate",
            get(shares::validate_public_share),
        )
        .route(
            "/api/v1/x-core/analysis-cases",
            get(analysis_cases::list_cases).post(analysis_cases::create_case),
        )
        .route(
            "/api/v1/x-core/analysis-cases/{case_id}",
            get(analysis_cases::get_case)
                .put(analysis_cases::update_case)
                .delete(analysis_cases::delete_case),
        )
        .route(
            "/api/v1/x-core/analysis-cases/{case_id}/shares",
            get(shares::list_case_shares).post(shares::create_case_share),
        )
        .route(
            "/api/v1/x-core/analysis-cases/{case_id}/shares/{recipient_id}",
            axum::routing::delete(shares::revoke_case_share),
        )
        .route(
            "/api/v1/x-core/analysis-cases/{case_id}/items/{item_id}/render",
            axum::routing::put(analysis_renders::save_case_item_render)
                .layer(DefaultBodyLimit::max(40 * 1024 * 1024)),
        )
        .route(
            "/api/v1/x-core/analysis-cases/{case_id}/items/{item_id}/renders/{render_id}",
            get(analysis_renders::get_case_item_render),
        )
        .route(
            "/api/v1/x-core/analysis-cases/{case_id}/reports/preflight",
            get(analysis_reports::preflight_report),
        )
        .route(
            "/api/v1/x-core/analysis-cases/{case_id}/reports",
            get(analysis_reports::list_reports).post(analysis_reports::generate_report),
        )
        .route(
            "/api/v1/x-core/analysis-cases/{case_id}/reports/{report_id}/pdf",
            get(analysis_reports::download_report_pdf),
        )
        .route(
            "/api/v1/x-core/studies/{id}/patient",
            axum::routing::patch(studies::assign_study_patient),
        )
        .route(
            "/api/v1/x-core/studies/{id}/annotations",
            get(annotations::get_study_annotations).post(annotations::save_study_annotations),
        )
        .route(
            "/api/v1/x-core/studies/{id}/annotations/review",
            post(annotations::review_study_annotations),
        )
        .route(
            "/api/v1/x-core/studies/{id}/annotation-snapshots",
            get(annotations::get_annotation_snapshots)
                .post(annotations::create_annotation_snapshot),
        )
        .route(
            "/api/v1/x-core/studies/{id}/annotation-snapshots/{snapshot_id}",
            axum::routing::delete(annotations::delete_annotation_snapshot),
        )
        .route(
            "/stream/{study_id}/{view}/{index}",
            get(imaging::stream_slice),
        )
        .route(
            "/api/v1/x-core/stream-slice/{study_id}/{view}/{index}",
            get(imaging::stream_slice),
        )
        .route("/preview/{study_id}", get(imaging::get_volume_preview))
        .route(
            "/api/v1/x-core/preview/{study_id}",
            get(imaging::get_volume_preview),
        )
        .route(
            "/density-histogram/{study_id}",
            get(imaging::get_density_histogram),
        )
        .route(
            "/api/v1/x-core/density-histogram/{study_id}",
            get(imaging::get_density_histogram),
        )
        .route(
            "/instances/{study_id}/{series_uid}",
            get(imaging::get_series_instances),
        )
        .route(
            "/api/v1/x-core/studies/{study_id}/series/{series_uid}/instances",
            get(imaging::get_series_instances),
        )
        .route("/sr/{study_id}", get(imaging::get_structured_report))
        .route(
            "/api/v1/x-core/sr/{study_id}",
            get(imaging::get_structured_report),
        )
        .route("/gallery/{study_id}", get(imaging::get_study_gallery))
        .route(
            "/api/v1/x-core/gallery/{study_id}",
            get(imaging::get_study_gallery),
        )
        .route("/metadata/{study_id}", get(imaging::get_study_metadata))
        .route(
            "/api/v1/x-core/metadata/{study_id}",
            get(imaging::get_study_metadata),
        )
        .route(
            "/api/v1/x-core/volume-source/{study_id}",
            get(imaging::get_volume_source),
        )
        .route(
            "/api/v1/x-core/volume-source/{study_id}/data",
            get(imaging::get_volume_source_data),
        )
        .route("/volume/{study_id}", get(imaging::get_volume_vti))
        .route(
            "/api/v1/x-core/volume/{study_id}",
            get(imaging::get_volume_vti),
        )
        .route("/image/{study_id}/{series_uid}", get(imaging::get_2d_image))
        .route(
            "/api/v1/x-core/image-source/{study_id}/{series_uid}",
            get(imaging::get_image_source),
        )
        .route(
            "/api/v1/x-core/image/{study_id}/{series_uid}",
            get(imaging::get_2d_image),
        )
        .route(
            "/thumbnail/{study_id}/{series_uid}",
            get(imaging::get_series_thumbnail),
        )
        .route(
            "/api/v1/x-core/thumbnail/{study_id}/{series_uid}",
            get(imaging::get_series_thumbnail),
        )
        .route(
            "/thumb/{study_id}/{series_uid}",
            get(imaging::get_series_thumbnail),
        )
        .route(
            "/api/v1/x-core/thumb/{study_id}/{series_uid}",
            get(imaging::get_series_thumbnail),
        )
        .route(
            "/api/v1/webhooks",
            get(webhooks::list_webhooks).post(webhooks::create_webhook),
        )
        .route(
            "/api/v1/webhooks/{id}",
            axum::routing::patch(webhooks::update_webhook).delete(webhooks::delete_webhook),
        )
        .route(
            "/api/v1/webhooks/{id}/deliveries",
            get(webhooks::list_webhook_deliveries),
        )
        .route(
            "/ws/conversion-status",
            get(conversion::ws_conversion_status),
        )
        .route("/api/{*rest}", axum::routing::any(api_not_found));

    if let Some(dist_dir) = frontend_dist_dir {
        if dist_dir.is_dir() {
            let index_file = dist_dir.join("index.html");
            let spa_service = ServeDir::new(&dist_dir).fallback(ServeFile::new(index_file));
            router = router.fallback_service(spa_service);
        }
    }

    router
        .layer(middleware::from_fn_with_state(
            state.clone(),
            apply_security_headers,
        ))
        .layer(cors)
        // Request URIs may contain patient links and imaging credentials.
        .layer(TraceLayer::new_for_http().make_span_with(|req: &Request| {
            let route = req
                .extensions()
                .get::<axum::extract::MatchedPath>()
                .map(|path| path.as_str())
                .unwrap_or("static");
            tracing::debug_span!("request", method = %req.method(), route = %route)
        }))
        .with_state(state)
}

async fn api_not_found() -> ApiError {
    ApiError::not_found("route_not_found", "API endpoint not found")
}

async fn apply_security_headers(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path();
    let is_api_path = path.starts_with("/api/");
    let shared = path.starts_with("/share/")
        || path.starts_with("/api/v1/x-core/share/")
        || path.contains("/shares/public")
        || req
            .uri()
            .query()
            .is_some_and(|q| q.contains("share_token="));
    let mut response = next.run(req).await;
    let headers = response.headers_mut();
    let csp = format!("frame-ancestors {}", state.config.embed_frame_ancestors);
    if let Ok(val) = HeaderValue::from_str(&csp) {
        headers.insert(HeaderName::from_static("content-security-policy"), val);
    }
    headers.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    headers.insert(
        HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("camera=(), microphone=(), geolocation=(), payment=()"),
    );
    if shared {
        headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
        headers.insert(
            "x-robots-tag",
            HeaderValue::from_static("noindex, nofollow, noarchive"),
        );
        headers.insert(
            "content-security-policy",
            HeaderValue::from_static("frame-ancestors 'none'"),
        );
    }
    if shared || (is_api_path && !headers.contains_key(header::CACHE_CONTROL)) {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    response
}

fn build_cors_layer(allowed_origins: &[String]) -> CorsLayer {
    let origins: Vec<HeaderValue> = allowed_origins
        .iter()
        .filter_map(|origin| HeaderValue::from_str(origin).ok())
        .collect();

    CorsLayer::new()
        .allow_origin(origins)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE, header::ACCEPT])
        .expose_headers([HeaderName::from_static("x-image-info")])
        .allow_credentials(true)
}

async fn health_check(State(state): State<AppState>) -> Json<HealthResponse> {
    let database = match &state.db {
        None => "unconfigured",
        Some(pool) => match sqlx::query_scalar::<_, i32>("SELECT 1")
            .fetch_one(pool)
            .await
        {
            Ok(_) => "connected",
            Err(_) => "disconnected",
        },
    };

    Json(HealthResponse {
        status: "online",
        service: "xcore-server",
        version: env!("CARGO_PKG_VERSION"),
        database,
        modules: [
            xcore_domain::CRATE_NAME,
            xcore_imaging::CRATE_NAME,
            xcore_report::CRATE_NAME,
        ],
    })
}

#[derive(Debug, Serialize)]
pub struct ProbeResponse {
    pub status: &'static str,
    pub service: &'static str,
    pub database: &'static str,
    pub storage: &'static str,
}

async fn liveness_check(State(state): State<AppState>) -> impl IntoResponse {
    if state.is_shutting_down() {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({ "status": "shutting_down", "service": "xcore-server" })),
        );
    }
    (
        StatusCode::OK,
        Json(serde_json::json!({ "status": "alive", "service": "xcore-server" })),
    )
}

async fn readiness_check(State(state): State<AppState>) -> impl IntoResponse {
    if state.is_shutting_down() {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(ProbeResponse {
                status: "shutting_down",
                service: "xcore-server",
                database: "draining",
                storage: "draining",
            }),
        );
    }

    let database = match &state.db {
        None => "unconfigured",
        Some(pool) => match tokio::time::timeout(
            Duration::from_secs(2),
            sqlx::query_scalar::<_, i32>("SELECT 1").fetch_one(pool),
        )
        .await
        {
            Ok(Ok(_)) => "connected",
            _ => "disconnected",
        },
    };

    let storage = if state.config.storage_root.exists() {
        "accessible"
    } else {
        "unavailable"
    };

    let ready = database == "connected" && storage == "accessible";
    let status_code = if ready {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };

    (
        status_code,
        Json(ProbeResponse {
            status: if ready { "ready" } else { "not_ready" },
            service: "xcore-server",
            database,
            storage,
        }),
    )
}

#[cfg(test)]
mod probe_tests {
    use super::*;
    use axum::http::Request as HttpRequest;
    use tower::ServiceExt;

    #[tokio::test]
    async fn patient_links_never_allow_storage_or_referrers_even_on_failure() {
        let app = build_router(AppState::new(ServerConfig::from_env(), None));
        for uri in [
            "/share/p_view",
            "/api/v1/x-core/share/p_synthetic",
            "/api/v1/x-core/volume-source/1/data?share_token=p_synthetic",
        ] {
            let response = app
                .clone()
                .oneshot(
                    HttpRequest::builder()
                        .uri(uri)
                        .body(axum::body::Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            let headers = response.headers();
            assert_eq!(headers[header::CACHE_CONTROL], "no-store");
            assert_eq!(headers["referrer-policy"], "no-referrer");
            assert_eq!(headers["content-security-policy"], "frame-ancestors 'none'");
        }
    }

    #[tokio::test]
    async fn liveness_and_readiness_reflect_shutdown_and_db_state() {
        let state = AppState::new(ServerConfig::from_env(), None);
        let app = build_router(state.clone());

        let live_ok = app
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .uri("/api/v1/health/live")
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(live_ok.status(), StatusCode::OK);

        let ready_no_db = app
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .uri("/api/v1/health/ready")
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ready_no_db.status(), StatusCode::SERVICE_UNAVAILABLE);

        state.mark_shutting_down();
        let live_draining = app
            .clone()
            .oneshot(
                HttpRequest::builder()
                    .uri("/api/v1/health/live")
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(live_draining.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            live_draining
                .headers()
                .get(header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("no-store")
        );
        assert_eq!(
            live_draining
                .headers()
                .get("x-content-type-options")
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );
        assert!(live_draining.headers().contains_key("permissions-policy"));
    }
}

#[cfg(test)]
mod storage_lifecycle_tests;
