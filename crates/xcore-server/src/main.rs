use std::net::SocketAddr;
use std::time::Duration;

use sqlx::postgres::PgPoolOptions;
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;
use xcore_imaging::vti::enforce_volume_cache_budget;
use xcore_server::config::{volume_cache_max_bytes, DbPoolConfig, ServerConfig};
use xcore_server::{build_router, run_migrations, AppState};

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,xcore_server=debug,tower_http=debug")),
        )
        .init();

    let config = ServerConfig::from_env();
    if let Err(errors) = config.validate() {
        for err in &errors {
            tracing::error!(env = config.environment.as_str(), error = %err, "invalid server configuration");
        }
        std::process::exit(1);
    }
    if config.environment.is_production() {
        if let Err(err) = config.validate_storage_writable() {
            tracing::error!(error = %err, "storage root validation failed in production mode");
            std::process::exit(1);
        }
    }

    if let Some(max_bytes) = volume_cache_max_bytes() {
        let prune_root = config.storage_root.clone();
        if let Ok(freed) = tokio::task::spawn_blocking(move || {
            enforce_volume_cache_budget(&prune_root, max_bytes, None)
        })
        .await
        {
            if freed > 0 {
                tracing::info!(
                    freed_mb = format!("{:.1}", freed as f64 / (1024.0 * 1024.0)),
                    budget_mb = max_bytes / (1024 * 1024),
                    "pruned stale derived volume cache at startup"
                );
            }
        }
    }

    let db_pool_cfg = DbPoolConfig::from_env();
    let db = match &config.database_url {
        Some(url) => match PgPoolOptions::new()
            .max_connections(db_pool_cfg.max_connections)
            .min_connections(db_pool_cfg.min_connections)
            .acquire_timeout(Duration::from_secs(db_pool_cfg.acquire_timeout_secs))
            .idle_timeout(Duration::from_secs(db_pool_cfg.idle_timeout_secs))
            .max_lifetime(Duration::from_secs(db_pool_cfg.max_lifetime_secs))
            .connect(url)
            .await
        {
            Ok(pool) => {
                tracing::info!("connected to PostgreSQL");
                if let Err(err) = run_migrations(&pool).await {
                    tracing::error!(error = %err, "database migration failed");
                    std::process::exit(1);
                }
                if let (Some(email), Some(password)) = (
                    config.admin_bootstrap_email.as_deref(),
                    config.admin_bootstrap_password.as_deref(),
                ) {
                    let name = config
                        .admin_bootstrap_name
                        .as_deref()
                        .unwrap_or("Admin Serene X-Core");
                    if let Err(err) =
                        xcore_server::auth::ensure_bootstrap_admin(&pool, email, password, name)
                            .await
                    {
                        tracing::error!(error = ?err, "failed to bootstrap platform admin");
                    }
                }
                Some(pool)
            }
            Err(err) => {
                if config.environment.is_production() {
                    tracing::error!(error = %err, "PostgreSQL is required in production mode; aborting startup");
                    std::process::exit(1);
                }
                tracing::warn!(error = %err, "PostgreSQL unavailable at startup; continuing in degraded mode");
                None
            }
        },
        None => {
            tracing::warn!("DATABASE_URL is not set; starting without database pool");
            None
        }
    };

    let (shutdown_tx, shutdown_rx) = tokio::sync::watch::channel(false);
    let webhook_worker = db
        .as_ref()
        .map(|pool| xcore_server::webhooks::spawn_webhook_dispatcher(pool.clone(), shutdown_rx));

    let addr = SocketAddr::from(([0, 0, 0, 0], config.port));
    let state = AppState::new(config, db.clone());
    let shutdown_state = state.clone();
    let app = build_router(state);

    let listener = TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP listener");

    tracing::info!(%addr, "xcore-server listening");

    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            shutdown_state.mark_shutting_down();
            let _ = shutdown_tx.send(true);
        })
        .await
        .expect("axum server terminated unexpectedly");

    if let Some(handle) = webhook_worker {
        if tokio::time::timeout(Duration::from_secs(10), handle)
            .await
            .is_err()
        {
            tracing::warn!("webhook dispatcher did not stop within 10s shutdown budget");
        }
    }

    if let Some(pool) = db {
        pool.close().await;
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            signal.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }

    tracing::info!("shutdown signal received");
}
