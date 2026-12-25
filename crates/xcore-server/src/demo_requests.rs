use crate::{error::ApiError, AppState};
use axum::{extract::State, http::StatusCode, Json};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Request {
    name: String,
    institution: String,
    email: String,
}

pub async fn create(
    State(state): State<AppState>,
    Json(request): Json<Request>,
) -> Result<StatusCode, ApiError> {
    let name = request.name.trim();
    let institution = request.institution.trim();
    let email = request.email.trim().to_ascii_lowercase();
    let valid_email = email.split_once('@').is_some_and(|(local, domain)| {
        !local.is_empty()
            && !domain.contains('@')
            && domain.split('.').count() >= 2
            && domain.split('.').all(|part| !part.is_empty())
    });
    if !valid_email
        || email.contains(char::is_whitespace)
        || email.len() > 254
        || name.is_empty()
        || name.chars().count() > 120
        || institution.is_empty()
        || institution.chars().count() > 160
        || [name, institution, &email]
            .iter()
            .any(|s| s.contains(char::is_control))
    {
        return Err(ApiError::bad_request(
            "invalid_demo_request",
            "Invalid contact details",
        ));
    }
    sqlx::query(
        "INSERT INTO xcore_demo_requests (full_name, institution, email)
         VALUES ($1, $2, $3) ON CONFLICT (email, institution) DO UPDATE
         SET full_name = EXCLUDED.full_name, created_at = now()",
    )
    .bind(name)
    .bind(institution)
    .bind(email)
    .execute(state.require_db()?)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
