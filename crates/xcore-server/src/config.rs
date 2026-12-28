use std::env;
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub port: u16,
    pub database_url: Option<String>,
    pub storage_root: PathBuf,
    pub jwt_secret: String,
    pub allowed_origins: Vec<String>,
    pub embed_frame_ancestors: String,
    pub frontend_dist_dir: Option<PathBuf>,
    pub admin_bootstrap_email: Option<String>,
    pub admin_bootstrap_password: Option<String>,
    pub admin_bootstrap_name: Option<String>,
    pub ai_telemetry_secret: Option<String>,
    pub copilot_agent_url: Option<String>,
}

impl ServerConfig {
    pub fn from_env() -> Self {
        let port = env::var("PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(8080);

        let database_url = env::var("DATABASE_URL")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        let storage_root = env::var("STORAGE_ROOT")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("./uploads"));

        let jwt_secret = env::var("JWT_SECRET")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "xcore-dev-secret-change-in-production".to_string());

        let allowed_origins = env::var("ALLOWED_ORIGINS")
            .ok()
            .map(|raw| {
                raw.split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
            })
            .filter(|list| !list.is_empty())
            .unwrap_or_else(|| {
                vec![
                    "http://localhost:5174".to_string(),
                    "http://127.0.0.1:5174".to_string(),
                ]
            });

        let embed_frame_ancestors = env::var("EMBED_FRAME_ANCESTORS")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "'self'".to_string());

        let frontend_dist_dir = env::var("FRONTEND_DIST_DIR")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .map(PathBuf::from);

        let admin_bootstrap_email = env::var("ADMIN_BOOTSTRAP_EMAIL")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let admin_bootstrap_password = env::var("ADMIN_BOOTSTRAP_PASSWORD")
            .ok()
            .filter(|v| !v.trim().is_empty());
        let admin_bootstrap_name = env::var("ADMIN_BOOTSTRAP_NAME")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let ai_telemetry_secret = env::var("AI_TELEMETRY_SECRET")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let copilot_agent_url = env::var("XCORE_AGENT_URL")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        Self {
            port,
            database_url,
            storage_root,
            jwt_secret,
            allowed_origins,
            embed_frame_ancestors,
            frontend_dist_dir,
            admin_bootstrap_email,
            admin_bootstrap_password,
            admin_bootstrap_name,
            ai_telemetry_secret,
            copilot_agent_url,
        }
    }
}

/// One 0.08 mm scan needs several hundred MB, so a small budget would rebuild on every visit.
pub const DEFAULT_VOLUME_CACHE_MAX_MB: u64 = 8192;

/// Parses an optional `VOLUME_CACHE_MAX_MB` value into a byte ceiling.
/// - Unset / blank -> defaults to `DEFAULT_VOLUME_CACHE_MAX_MB` (8 GB)
/// - `"0"` -> disables the LRU cache cap (`None`)
/// - Positive integer -> `N * 1024 * 1024` bytes
pub fn volume_cache_max_bytes_for(raw_env: Option<&str>) -> Option<u64> {
    match raw_env.map(str::trim).filter(|s| !s.is_empty()) {
        None => DEFAULT_VOLUME_CACHE_MAX_MB.checked_mul(1024 * 1024),
        Some(val) => match val.parse::<u64>() {
            Ok(0) => None,
            Ok(mb) => mb.checked_mul(1024 * 1024),
            Err(_) => DEFAULT_VOLUME_CACHE_MAX_MB.checked_mul(1024 * 1024),
        },
    }
}

/// Derived volume cache ceiling (`VOLUME_CACHE_MAX_MB`) in bytes.
/// Defaults to 8 GB (set `VOLUME_CACHE_MAX_MB=0` for unbounded cache).
/// Oldest derived `.vti`/`.raw`/`.meta.json` caches outside the active study
/// are evicted automatically without touching original study DICOM/image files.
pub fn volume_cache_max_bytes() -> Option<u64> {
    let raw = env::var("VOLUME_CACHE_MAX_MB").ok();
    volume_cache_max_bytes_for(raw.as_deref())
}
