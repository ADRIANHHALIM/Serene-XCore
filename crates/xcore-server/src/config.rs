use std::env;
use std::fmt;
use std::fs;
use std::path::PathBuf;

pub const DEFAULT_DEV_JWT_SECRET: &str = "xcore-dev-secret-change-in-production";

const KNOWN_UNSAFE_SECRETS: &[&str] = &[
    DEFAULT_DEV_JWT_SECRET,
    "change-me-in-production-use-at-least-32-chars",
    "xcore_dev_password",
    "dev-secret",
    "secret",
    "changeme",
    "Password123!",
    "admin123",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RuntimeEnvironment {
    Development,
    Test,
    Staging,
    Production,
}

impl RuntimeEnvironment {
    pub fn from_env() -> Self {
        let raw = env::var("XCORE_ENV")
            .or_else(|_| env::var("APP_ENV"))
            .unwrap_or_default();
        Self::parse(&raw)
    }

    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "prod" | "production" => Self::Production,
            "stage" | "staging" => Self::Staging,
            "test" | "testing" => Self::Test,
            _ => Self::Development,
        }
    }

    pub fn is_production(self) -> bool {
        matches!(self, Self::Production)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Development => "development",
            Self::Test => "test",
            Self::Staging => "staging",
            Self::Production => "production",
        }
    }
}

#[derive(Clone)]
pub struct ServerConfig {
    pub environment: RuntimeEnvironment,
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
    pub allow_private_webhooks: bool,
}

impl fmt::Debug for ServerConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ServerConfig")
            .field("environment", &self.environment)
            .field("port", &self.port)
            .field(
                "database_url",
                &self.database_url.as_ref().map(|_| "[REDACTED]"),
            )
            .field("storage_root", &self.storage_root)
            .field("jwt_secret", &"[REDACTED]")
            .field("allowed_origins", &self.allowed_origins)
            .field("embed_frame_ancestors", &self.embed_frame_ancestors)
            .field("frontend_dist_dir", &self.frontend_dist_dir)
            .field("admin_bootstrap_email", &self.admin_bootstrap_email)
            .field(
                "admin_bootstrap_password",
                &self.admin_bootstrap_password.as_ref().map(|_| "[REDACTED]"),
            )
            .field("admin_bootstrap_name", &self.admin_bootstrap_name)
            .field(
                "ai_telemetry_secret",
                &self.ai_telemetry_secret.as_ref().map(|_| "[REDACTED]"),
            )
            .field("copilot_agent_url", &self.copilot_agent_url)
            .field("allow_private_webhooks", &self.allow_private_webhooks)
            .finish()
    }
}

impl ServerConfig {
    pub fn from_env() -> Self {
        let environment = RuntimeEnvironment::from_env();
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
            .unwrap_or_else(|| DEFAULT_DEV_JWT_SECRET.to_string());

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
        let allow_private_webhooks = env::var("WEBHOOK_ALLOW_PRIVATE_URLS")
            .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
            .unwrap_or(false);

        Self {
            environment,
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
            allow_private_webhooks,
        }
    }

    /// Validates configuration invariants. Strict checks are enforced when
    /// `XCORE_ENV=production` while preserving developer convenience outside
    /// explicit production mode.
    pub fn validate(&self) -> Result<(), Vec<String>> {
        let mut errors = Vec::new();
        if self.port == 0 {
            errors.push("PORT must be between 1 and 65535".to_string());
        }

        if !self.environment.is_production() {
            return if errors.is_empty() {
                Ok(())
            } else {
                Err(errors)
            };
        }

        match self.database_url.as_deref() {
            None => errors.push("DATABASE_URL is required when XCORE_ENV=production".to_string()),
            Some(url) => {
                let lower = url.to_ascii_lowercase();
                if !lower.starts_with("postgres://") && !lower.starts_with("postgresql://") {
                    errors.push(
                        "DATABASE_URL must use postgres:// or postgresql:// scheme in production"
                            .to_string(),
                    );
                }
                if lower.contains("xcore_dev_password") {
                    errors.push(
                        "DATABASE_URL must not use the default development password in production"
                            .to_string(),
                    );
                }
            }
        }

        if self.jwt_secret.len() < 32 {
            errors.push("JWT_SECRET must be at least 32 characters in production".to_string());
        }
        if KNOWN_UNSAFE_SECRETS
            .iter()
            .any(|unsafe_val| self.jwt_secret.eq_ignore_ascii_case(unsafe_val))
        {
            errors.push(
                "JWT_SECRET must not use a known development or placeholder value in production"
                    .to_string(),
            );
        }

        if self.allowed_origins.is_empty() {
            errors.push(
                "ALLOWED_ORIGINS must specify at least one explicit origin in production"
                    .to_string(),
            );
        }
        for origin in &self.allowed_origins {
            let lower = origin.to_ascii_lowercase();
            if origin == "*" {
                errors.push("ALLOWED_ORIGINS must not contain wildcard '*' in production".to_string());
            } else if !lower.starts_with("https://") {
                errors.push(format!(
                    "ALLOWED_ORIGINS entry '{origin}' must use https:// in production"
                ));
            } else if lower.contains("localhost") || lower.contains("127.0.0.1") {
                errors.push(format!(
                    "ALLOWED_ORIGINS entry '{origin}' must not point to loopback in production"
                ));
            }
        }

        if self.embed_frame_ancestors.contains('*') {
            errors.push(
                "EMBED_FRAME_ANCESTORS must not contain wildcard '*' in production".to_string(),
            );
        }

        if self.allow_private_webhooks {
            errors.push(
                "WEBHOOK_ALLOW_PRIVATE_URLS must be disabled in production".to_string(),
            );
        }

        if let Some(pwd) = self.admin_bootstrap_password.as_deref() {
            if pwd.len() < 12
                || KNOWN_UNSAFE_SECRETS
                    .iter()
                    .any(|unsafe_val| pwd.eq_ignore_ascii_case(unsafe_val))
            {
                errors.push(
                    "ADMIN_BOOTSTRAP_PASSWORD must be at least 12 characters and not a known default in production"
                        .to_string(),
                );
            }
        }

        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }

    /// Ensures `STORAGE_ROOT` exists and is writable by the current process.
    pub fn validate_storage_writable(&self) -> Result<(), String> {
        fs::create_dir_all(&self.storage_root).map_err(|err| {
            format!(
                "STORAGE_ROOT '{}' could not be created: {err}",
                self.storage_root.display()
            )
        })?;
        let probe = self
            .storage_root
            .join(format!(".xcore_write_probe_{}", std::process::id()));
        fs::write(&probe, b"ok").map_err(|err| {
            format!(
                "STORAGE_ROOT '{}' is not writable: {err}",
                self.storage_root.display()
            )
        })?;
        let _ = fs::remove_file(&probe);
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DbPoolConfig {
    pub max_connections: u32,
    pub min_connections: u32,
    pub acquire_timeout_secs: u64,
    pub idle_timeout_secs: u64,
    pub max_lifetime_secs: u64,
}

impl Default for DbPoolConfig {
    fn default() -> Self {
        Self {
            max_connections: 10,
            min_connections: 1,
            acquire_timeout_secs: 3,
            idle_timeout_secs: 300,
            max_lifetime_secs: 1800,
        }
    }
}

impl DbPoolConfig {
    pub fn from_env() -> Self {
        let defaults = Self::default();
        let max_connections = env::var("DB_POOL_MAX_CONNECTIONS")
            .ok()
            .and_then(|v| v.trim().parse::<u32>().ok())
            .unwrap_or(defaults.max_connections)
            .clamp(2, 50);
        let min_connections = env::var("DB_POOL_MIN_CONNECTIONS")
            .ok()
            .and_then(|v| v.trim().parse::<u32>().ok())
            .unwrap_or(defaults.min_connections)
            .min(max_connections);
        let acquire_timeout_secs = env::var("DB_POOL_ACQUIRE_TIMEOUT_SECS")
            .ok()
            .and_then(|v| v.trim().parse::<u64>().ok())
            .unwrap_or(defaults.acquire_timeout_secs)
            .clamp(1, 30);
        let idle_timeout_secs = env::var("DB_POOL_IDLE_TIMEOUT_SECS")
            .ok()
            .and_then(|v| v.trim().parse::<u64>().ok())
            .unwrap_or(defaults.idle_timeout_secs)
            .clamp(30, 3600);
        let max_lifetime_secs = env::var("DB_POOL_MAX_LIFETIME_SECS")
            .ok()
            .and_then(|v| v.trim().parse::<u64>().ok())
            .unwrap_or(defaults.max_lifetime_secs)
            .clamp(60, 7200);

        Self {
            max_connections,
            min_connections,
            acquire_timeout_secs,
            idle_timeout_secs,
            max_lifetime_secs,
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

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_prod_config() -> ServerConfig {
        ServerConfig {
            environment: RuntimeEnvironment::Production,
            port: 8080,
            database_url: Some(
                "postgres://xcore_prod:Str0ngRandomDbPass9876@postgres:5432/xcore".to_string(),
            ),
            storage_root: PathBuf::from("./uploads"),
            jwt_secret: "a_very_strong_random_jwt_signing_secret_over_32_bytes".to_string(),
            allowed_origins: vec!["https://xcore.example.edu".to_string()],
            embed_frame_ancestors: "'self'".to_string(),
            frontend_dist_dir: Some(PathBuf::from("/app/public")),
            admin_bootstrap_email: Some("admin@example.edu".to_string()),
            admin_bootstrap_password: Some("Str0ngAdm1nBootstrap!".to_string()),
            admin_bootstrap_name: Some("Admin".to_string()),
            ai_telemetry_secret: Some("telemetry_secret_value_12345".to_string()),
            copilot_agent_url: None,
            allow_private_webhooks: false,
        }
    }

    #[test]
    fn production_config_accepts_valid_settings() {
        assert!(valid_prod_config().validate().is_ok());
    }

    #[test]
    fn production_config_rejects_unsafe_defaults() {
        let mut cfg = valid_prod_config();
        cfg.jwt_secret = DEFAULT_DEV_JWT_SECRET.to_string();
        cfg.database_url = Some("postgres://xcore:xcore_dev_password@localhost:5433/xcore".into());
        cfg.allowed_origins = vec!["*".to_string(), "http://localhost:5174".to_string()];
        cfg.allow_private_webhooks = true;
        cfg.admin_bootstrap_password = Some("Password123!".to_string());

        let errs = cfg.validate().expect_err("unsafe prod config must fail");
        assert!(errs.iter().any(|e| e.contains("JWT_SECRET")));
        assert!(errs.iter().any(|e| e.contains("DATABASE_URL")));
        assert!(errs.iter().any(|e| e.contains("wildcard")));
        assert!(errs.iter().any(|e| e.contains("WEBHOOK_ALLOW_PRIVATE_URLS")));
        assert!(errs.iter().any(|e| e.contains("ADMIN_BOOTSTRAP_PASSWORD")));
    }

    #[test]
    fn development_config_preserves_convenience_defaults() {
        let mut cfg = valid_prod_config();
        cfg.environment = RuntimeEnvironment::Development;
        cfg.jwt_secret = DEFAULT_DEV_JWT_SECRET.to_string();
        cfg.database_url = None;
        cfg.allowed_origins = vec!["http://localhost:5174".to_string()];
        assert!(cfg.validate().is_ok());
    }

    #[test]
    fn debug_redacts_all_secrets() {
        let cfg = valid_prod_config();
        let rendered = format!("{cfg:?}");
        assert!(!rendered.contains("Str0ngRandomDbPass9876"));
        assert!(!rendered.contains("a_very_strong_random_jwt_signing_secret"));
        assert!(!rendered.contains("Str0ngAdm1nBootstrap!"));
        assert!(!rendered.contains("telemetry_secret_value_12345"));
        assert!(rendered.contains("[REDACTED]"));
    }

    #[test]
    fn db_pool_defaults_are_safe_for_low_memory_servers() {
        let pool = DbPoolConfig::default();
        assert_eq!(pool.max_connections, 10);
        assert!(pool.min_connections <= pool.max_connections);
        assert!(pool.acquire_timeout_secs >= 1);
        assert!(pool.idle_timeout_secs >= 30);
        assert!(pool.max_lifetime_secs >= 60);
    }
}
