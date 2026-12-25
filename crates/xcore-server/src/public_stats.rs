use crate::{error::ApiError, AppState};
use axum::{extract::State, http::header, Json};
use serde::Serialize;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PublicStats {
    pub dentists: i64,
    pub students: i64,
    pub analyzed_patients: i64,
    pub total_studies: i64,
}

pub async fn get(
    State(state): State<AppState>,
) -> Result<([(header::HeaderName, &'static str); 1], Json<PublicStats>), ApiError> {
    let stats: PublicStats = sqlx::query_as(
        r#"
        SELECT
          (SELECT COUNT(*)::BIGINT
           FROM xcore_users
           WHERE is_active = TRUE
             AND 'dentist' = ANY(roles)
             AND lower(email) NOT LIKE '%@xcore.test') AS dentists,
          (SELECT COUNT(*)::BIGINT
           FROM xcore_users
           WHERE is_active = TRUE
             AND 'student' = ANY(roles)
             AND lower(email) NOT LIKE '%@xcore.test') AS students,
          (SELECT COUNT(DISTINCT COALESCE('p:' || patient_id::text, 's:' || id::text))::BIGINT
           FROM imaging_studies
           WHERE status <> 'failed') AS analyzed_patients,
          (SELECT COUNT(*)::BIGINT
           FROM imaging_studies
           WHERE status <> 'failed') AS total_studies
        "#,
    )
    .fetch_one(state.require_db()?)
    .await?;

    Ok(([(header::CACHE_CONTROL, "no-store")], Json(stats)))
}
