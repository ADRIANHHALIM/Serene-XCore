use crate::{error::ApiError, AppState};
use axum::{
    extract::State,
    http::{header, StatusCode},
    Json,
};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct Submission {
    #[serde(flatten)]
    experience: Experience,
    email: String,
}

#[derive(Deserialize, Serialize, sqlx::FromRow)]
pub struct Experience {
    role: String,
    name: String,
    story: String,
}

pub async fn list(
    State(state): State<AppState>,
) -> Result<
    (
        [(header::HeaderName, &'static str); 1],
        Json<Vec<Experience>>,
    ),
    ApiError,
> {
    let stories = sqlx::query_as(
        "SELECT role, name, story FROM xcore_experiences
         WHERE published_at IS NOT NULL ORDER BY published_at DESC, id DESC LIMIT 60",
    )
    .fetch_all(state.require_db()?)
    .await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(stories)))
}

pub async fn create(
    State(state): State<AppState>,
    Json(submission): Json<Submission>,
) -> Result<StatusCode, ApiError> {
    let input = submission.experience;
    let email = submission.email.trim();
    let valid_email = email.len() <= 254
        && !email.contains(char::is_whitespace)
        && !email.contains(char::is_control)
        && email.split_once('@').is_some_and(|(local, domain)| {
            !local.is_empty()
                && !domain.contains('@')
                && domain.contains('.')
                && domain.split('.').all(|part| !part.is_empty())
        });
    let name = input.name.trim();
    let story = input.story.trim();
    if !valid_email
        || !matches!(input.role.as_str(), "dentist" | "student")
        || !(2..=80).contains(&name.chars().count())
        || !(1..=500).contains(&story.chars().count())
        || name.contains(char::is_control)
        || story
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return Err(ApiError::bad_request(
            "invalid_experience",
            "Invalid experience",
        ));
    }
    sqlx::query(
        "INSERT INTO xcore_experiences (role, name, story, email, published_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (role, name, story) DO UPDATE
         SET published_at = COALESCE(xcore_experiences.published_at, now())",
    )
    .bind(input.role)
    .bind(name)
    .bind(story)
    .bind(email)
    .execute(state.require_db()?)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
