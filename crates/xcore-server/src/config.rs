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

        Self {
            port,
            database_url,
            storage_root,
            jwt_secret,
            allowed_origins,
            embed_frame_ancestors,
            frontend_dist_dir,
        }
    }
}

/// Optional derived volume cache ceiling (`VOLUME_CACHE_MAX_MB`) in bytes.
/// When configured, oldest derived `.vti`/`.raw` caches outside the active study
/// are evicted automatically without touching original study DICOM/image files.
pub fn volume_cache_max_bytes() -> Option<u64> {
    env::var("VOLUME_CACHE_MAX_MB")
        .ok()
        .and_then(|raw| raw.trim().parse::<u64>().ok())
        .filter(|&mb| mb > 0)
        .and_then(|mb| mb.checked_mul(1024 * 1024))
}
