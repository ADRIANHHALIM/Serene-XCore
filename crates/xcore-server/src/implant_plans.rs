use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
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

    let expected_version = payload.expected_version.ok_or_else(|| ApiError {
        status: StatusCode::PRECONDITION_REQUIRED,
        code: "expected_version_required",
        message: "expectedVersion is required for versioned implant plan saves".to_string(),
        details: None,
    })?;

    if expected_version < 0 {
        return Err(ApiError::bad_request(
            "invalid_expected_version",
            "expectedVersion must be >= 0",
        ));
    }

    if let Some(ref v) = payload.implants {
        if !v.is_array() {
            return Err(ApiError::bad_request(
                "invalid_implants",
                "implants must be a JSON array",
            ));
        }
    }
    if let Some(ref v) = payload.nerve_canals {
        if !v.is_array() {
            return Err(ApiError::bad_request(
                "invalid_nerve_canals",
                "nerveCanals must be a JSON array",
            ));
        }
    }

    let series_uid = normalize_series_uid(payload.series_uid.as_deref());

    let saved: Option<ImplantPlanRow> = if expected_version == 0 {
        let implants = payload.implants.unwrap_or_else(|| json!([]));
        let nerve_canals = payload.nerve_canals.unwrap_or_else(|| json!([]));
        sqlx::query_as::<_, ImplantPlanRow>(
            r#"
            INSERT INTO study_implant_plans (
                study_id, series_uid, implants, nerve_canals, version, updated_by
            )
            VALUES ($1, $2, $3, $4, 1, $5)
            ON CONFLICT (study_id, series_uid) DO NOTHING
            RETURNING study_id, series_uid, implants, nerve_canals, version, updated_by, updated_at
            "#,
        )
        .bind(study_id)
        .bind(&series_uid)
        .bind(&implants)
        .bind(&nerve_canals)
        .bind(user.id)
        .fetch_optional(pool)
        .await?
    } else {
        sqlx::query_as::<_, ImplantPlanRow>(
            r#"
            UPDATE study_implant_plans
            SET implants = COALESCE($3, implants),
                nerve_canals = COALESCE($4, nerve_canals),
                version = version + 1,
                updated_by = $5
            WHERE study_id = $1
              AND series_uid = $2
              AND version = $6
            RETURNING study_id, series_uid, implants, nerve_canals, version, updated_by, updated_at
            "#,
        )
        .bind(study_id)
        .bind(&series_uid)
        .bind(&payload.implants)
        .bind(&payload.nerve_canals)
        .bind(user.id)
        .bind(expected_version)
        .fetch_optional(pool)
        .await?
    };

    let Some(saved) = saved else {
        let current_version: i32 = sqlx::query_scalar(
            "SELECT version FROM study_implant_plans WHERE study_id = $1 AND series_uid = $2",
        )
        .bind(study_id)
        .bind(&series_uid)
        .fetch_optional(pool)
        .await?
        .unwrap_or(0);

        return Err(ApiError {
            status: StatusCode::CONFLICT,
            code: "implant_plan_version_conflict",
            message: format!(
                "Implant plan version conflict: expected v{expected_version}, but server is at v{current_version}. Reload before saving."
            ),
            details: Some(vec![
                format!("expectedVersion={expected_version}"),
                format!("currentVersion={current_version}"),
            ]),
        });
    };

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
