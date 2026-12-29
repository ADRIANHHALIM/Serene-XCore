use crate::{
    admin_registrations::require_platform_admin, auth::AuthenticatedUser, error::ApiError,
};
use axum::Json;
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn queue() -> PathBuf {
    std::env::var_os("RESEARCH_QUEUE_DIR")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| PathBuf::from("/run/research-queue"))
}

fn status_at(dir: &Path) -> &'static str {
    let live = fs::metadata(dir.join("heartbeat"))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age.as_secs() < 45);
    if !live {
        return "offline";
    }
    if dir.join("request").exists() {
        return "running";
    }
    match fs::read_to_string(dir.join("status")).as_deref() {
        Ok("verified") => "verified",
        Ok("failed") => "failed",
        Ok("empty") => "empty",
        _ => "ready",
    }
}

pub async fn status(user: AuthenticatedUser) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    Ok(Json(json!({"status":status_at(&queue())})))
}

pub async fn start(user: AuthenticatedUser) -> Result<Json<Value>, ApiError> {
    require_platform_admin(&user)?;
    let dir = queue();
    if status_at(&dir) == "offline" {
        return Err(ApiError::bad_request(
            "research_offline",
            "Layanan arsip riset belum aktif.",
        ));
    }
    match fs::File::create_new(dir.join("request")) {
        Ok(_) => tracing::info!(admin_id = user.id, "Research backup requested"),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
        Err(_) => return Err(ApiError::internal("Research queue unavailable")),
    }
    Ok(Json(json!({"status":"running"})))
}
