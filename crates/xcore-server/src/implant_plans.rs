use axum::extract::{Path, Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use xcore_domain::access_policy::StudyAction;

use crate::access_policy::{require_implant_plan_read_access, require_study_access};
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImplantPlanQuery {
    #[serde(alias = "series_uid")]
    pub series_uid: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveImplantPlanRequest {
    #[serde(alias = "series_uid")]
    pub series_uid: Option<String>,
    pub implants: Option<Value>,
    #[serde(alias = "nerve_canals")]
    pub nerve_canals: Option<Value>,
    #[serde(alias = "expected_version")]
    pub expected_version: Option<i32>,
}

#[derive(Debug, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
struct ImplantPlanRow {
    study_id: i64,
    series_uid: String,
    implants: Value,
    nerve_canals: Value,
    version: i32,
    updated_by: i64,
    updated_at: DateTime<Utc>,
}

fn normalize_series_uid(raw: Option<&str>) -> String {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("default")
        .to_string()
}

pub async fn get_implant_plan(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(study_id): Path<i64>,
    Query(query): Query<ImplantPlanQuery>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let access = require_implant_plan_read_access(pool, &user, study_id).await?;
    let read_only = access.owner_dentist_id != Some(user.id)
        || require_study_access(pool, &user, study_id, StudyAction::Annotate)
            .await
            .is_err();

    let series_uid = normalize_series_uid(query.series_uid.as_deref());

    let row = sqlx::query_as::<_, ImplantPlanRow>(
        r#"
        SELECT study_id, series_uid, implants, nerve_canals, version, updated_by, updated_at
        FROM study_implant_plans
        WHERE study_id = $1 AND series_uid = $2
        "#,
    )
    .bind(study_id)
    .bind(&series_uid)
    .fetch_optional(pool)
    .await?;

    if let Some(plan) = row {
        Ok(Json(json!({
            "exists": true,
            "studyId": plan.study_id,
            "seriesUid": plan.series_uid,
            "implants": plan.implants,
            "nerveCanals": plan.nerve_canals,
            "version": plan.version,
            "updatedBy": plan.updated_by,
            "updatedAt": plan.updated_at,
            "readOnly": read_only
        })))
    } else {
        Ok(Json(json!({
            "exists": false,
            "studyId": study_id,
            "seriesUid": series_uid,
            "implants": [],
            "nerveCanals": [],
            "version": 0,
            "updatedBy": null,
            "updatedAt": null,
            "readOnly": read_only
        })))
    }
}

pub async fn save_implant_plan(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(study_id): Path<i64>,
    Json(payload): Json<SaveImplantPlanRequest>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let access = require_study_access(pool, &user, study_id, StudyAction::Annotate).await?;
    if access.owner_dentist_id != Some(user.id) {
        return Err(ApiError::forbidden(
            "implant_plan_readonly",
            "Only the study owner can modify the implant plan",
        ));
    }

    let series_uid = normalize_series_uid(payload.series_uid.as_deref());

    let existing = sqlx::query_as::<_, ImplantPlanRow>(
        r#"
        SELECT study_id, series_uid, implants, nerve_canals, version, updated_by, updated_at
        FROM study_implant_plans
        WHERE study_id = $1 AND series_uid = $2
        "#,
    )
    .bind(study_id)
    .bind(&series_uid)
    .fetch_optional(pool)
    .await?;

    let current_version = existing.as_ref().map(|r| r.version).unwrap_or(0);
    if let Some(expected) = payload.expected_version {
        if expected != current_version {
            return Err(ApiError::conflict(
                "implant_plan_version_conflict",
                format!(
                    "Implant plan version conflict: expected v{expected}, but server is at v{current_version}. Reload before saving."
                ),
            ));
        }
    }

    let implants = match payload.implants {
        Some(v) if v.is_array() => v,
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_implants",
                "implants must be a JSON array",
            ))
        }
        None => existing
            .as_ref()
            .map(|r| r.implants.clone())
            .unwrap_or_else(|| json!([])),
    };

    let nerve_canals = match payload.nerve_canals {
        Some(v) if v.is_array() => v,
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_nerve_canals",
                "nerveCanals must be a JSON array",
            ))
        }
        None => existing
            .as_ref()
            .map(|r| r.nerve_canals.clone())
            .unwrap_or_else(|| json!([])),
    };

    let saved = sqlx::query_as::<_, ImplantPlanRow>(
        r#"
        INSERT INTO study_implant_plans (
            study_id, series_uid, implants, nerve_canals, version, updated_by
        )
        VALUES ($1, $2, $3, $4, 1, $5)
        ON CONFLICT (study_id, series_uid) DO UPDATE SET
            implants = EXCLUDED.implants,
            nerve_canals = EXCLUDED.nerve_canals,
            version = study_implant_plans.version + 1,
            updated_by = EXCLUDED.updated_by
        RETURNING study_id, series_uid, implants, nerve_canals, version, updated_by, updated_at
        "#,
    )
    .bind(study_id)
    .bind(&series_uid)
    .bind(&implants)
    .bind(&nerve_canals)
    .bind(user.id)
    .fetch_one(pool)
    .await?;

    Ok(Json(json!({
        "exists": true,
        "studyId": saved.study_id,
        "seriesUid": saved.series_uid,
        "implants": saved.implants,
        "nerveCanals": saved.nerve_canals,
        "version": saved.version,
        "updatedBy": saved.updated_by,
        "updatedAt": saved.updated_at,
        "readOnly": false
    })))
}
