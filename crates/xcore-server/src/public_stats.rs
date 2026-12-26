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
             AND lower(email) NOT LIKE '%@xcore.test'
             AND lower(email) NOT LIKE '%@example.%') AS dentists,
          (SELECT COUNT(*)::BIGINT
           FROM xcore_users
           WHERE is_active = TRUE
             AND 'student' = ANY(roles)
             AND lower(email) NOT LIKE '%@xcore.test'
             AND lower(email) NOT LIKE '%@example.%') AS students,
          (SELECT COUNT(DISTINCT COALESCE('p:' || s.patient_id::text, 's:' || s.id::text))::BIGINT
           FROM imaging_studies s
           JOIN xcore_users u ON u.id = s.dentist_id
           WHERE u.is_active = TRUE
             AND lower(u.email) NOT LIKE '%@xcore.test'
             AND lower(u.email) NOT LIKE '%@example.%'
             AND s.status = 'ready'
             AND s.size_in_bytes > 0) AS analyzed_patients,
          (SELECT COUNT(*)::BIGINT
           FROM imaging_studies s
           JOIN xcore_users u ON u.id = s.dentist_id
           WHERE u.is_active = TRUE
             AND lower(u.email) NOT LIKE '%@xcore.test'
             AND lower(u.email) NOT LIKE '%@example.%'
             AND s.status = 'ready'
             AND s.size_in_bytes > 0) AS total_studies
        "#,
    )
    .fetch_one(state.require_db()?)
    .await?;

    Ok(([(header::CACHE_CONTROL, "no-store")], Json(stats)))
}
