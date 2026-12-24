use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;
use xcore_domain::access_policy::StudyAction;
use xcore_domain::annotation::{validate_annotation_payload, AnnotationPayloadInput};
use xcore_domain::models::SourceInstanceKey;

use crate::access_policy::require_study_access;
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AnnotationRecord {
    pub id: String,
    pub study_id: i64,
    pub series_uid: String,
    pub viewer_type: String,
    pub slice_axis: Option<String>,
    pub slice_index: Option<i32>,
    pub sop_instance_uid: Option<String>,
    pub instance_number: Option<i32>,
    pub frame_index: Option<i32>,
    pub image_index: Option<i32>,
    pub source_instance_key: Option<String>,
    #[serde(rename = "type")]
    pub annotation_type: String,
    pub coordinates: Value,
    pub label: Option<String>,
    pub color: Option<String>,
    pub metadata: Value,
    pub review_status: String,
    pub reviewed_by: Option<i64>,
    pub reviewed_at: Option<DateTime<Utc>>,
    pub reviewer_comment: Option<String>,
    pub confidence_score: f64,
    pub created_by: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct AnnotationSnapshotRecord {
    pub id: String,
    pub study_id: i64,
    pub series_uid: String,
    pub snapshot_at: DateTime<Utc>,
    pub created_by: i64,
    pub note: Option<String>,
    pub annotations: Value,
    pub feature_state: Value,
}

#[derive(Debug, Deserialize)]
pub struct GetAnnotationsQuery {
    #[serde(default)]
    pub series_uid: Option<String>,
    #[serde(default)]
    pub viewer_type: Option<String>,
    #[serde(default)]
    pub source_instance_key: Option<String>,
    #[serde(default)]
    pub sop_instance_uid: Option<String>,
    #[serde(default)]
    pub slice_axis: Option<String>,
    #[serde(default)]
    pub tooth: Option<String>,
    #[serde(default)]
    pub review_status: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SaveAnnotationItem {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default, alias = "seriesUid")]
    pub series_uid: Option<String>,
    #[serde(default, alias = "viewerType")]
    pub viewer_type: Option<String>,
    #[serde(default, alias = "sliceAxis")]
    pub slice_axis: Option<String>,
    #[serde(default, alias = "sliceIndex")]
    pub slice_index: Option<i32>,
    #[serde(default, alias = "sopInstanceUid")]
    pub sop_instance_uid: Option<String>,
    #[serde(default, alias = "instanceNumber")]
    pub instance_number: Option<i32>,
    #[serde(default, alias = "frameIndex")]
    pub frame_index: Option<i32>,
    #[serde(default, alias = "imageIndex")]
    pub image_index: Option<i32>,
    #[serde(default, alias = "sourceInstanceKey")]
    pub source_instance_key: Option<String>,
    #[serde(default, rename = "type")]
    pub kind: Option<String>,
    #[serde(default, rename = "annotation_type", alias = "annotationType")]
    pub annotation_type: Option<String>,
    pub coordinates: Value,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default = "default_empty_obj")]
    pub metadata: Value,
    #[serde(default, alias = "reviewStatus")]
    pub review_status: Option<String>,
    #[serde(default, alias = "confidenceScore")]
    pub confidence_score: Option<f64>,
}

impl SaveAnnotationItem {
    fn resolved_type(&self) -> String {
        self.kind
            .as_deref()
            .or(self.annotation_type.as_deref())
            .map(str::trim)
            .unwrap_or("")
            .to_string()
    }

    fn resolved_review_status(&self) -> String {
        self.review_status
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("draft")
            .to_string()
    }

    fn resolved_confidence(&self) -> f64 {
        self.confidence_score.unwrap_or(0.7).clamp(0.0, 1.0)
    }
}

fn default_empty_obj() -> Value {
    json!({})
}

#[derive(Debug, Deserialize)]
pub struct SaveAnnotationsBody {
    pub annotations: Vec<SaveAnnotationItem>,
    #[serde(default, alias = "seriesUid")]
    pub series_uid: Option<String>,
    #[serde(default, alias = "viewerType")]
    pub viewer_type: Option<String>,
    #[serde(default, alias = "sourceInstanceKey")]
    pub source_instance_key: Option<String>,
    #[serde(default, alias = "deletedAnnotationIds")]
    pub deleted_annotation_ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct ReviewAnnotationsBody {
    #[serde(alias = "reviewStatus")]
    pub review_status: String,
    #[serde(default, alias = "annotationIds")]
    pub annotation_ids: Vec<String>,
    #[serde(default, alias = "seriesUid")]
    pub series_uid: Option<String>,
    #[serde(default, alias = "viewerType")]
    pub viewer_type: Option<String>,
    #[serde(default, alias = "reviewerComment")]
    pub reviewer_comment: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateSnapshotBody {
    #[serde(alias = "seriesUid")]
    pub series_uid: String,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub annotations: Vec<SaveAnnotationItem>,
    #[serde(default = "default_empty_obj", alias = "featureState")]
    pub feature_state: Value,
}

#[derive(Debug, Deserialize)]
pub struct ListSnapshotsQuery {
    #[serde(default)]
    pub series_uid: Option<String>,
}

fn confidence_for_status(status: &str) -> f64 {
    match status {
        "approved" => 1.0,
        "submitted" => 0.8,
        "rejected" => 0.2,
        _ => 0.7,
    }
}

fn resolve_instance_key(
    series_uid: &str,
    explicit_key: Option<&str>,
    sop_uid: Option<&str>,
    frame_index: Option<i32>,
    image_index: Option<i32>,
) -> String {
    if let Some(key) = explicit_key.map(str::trim).filter(|s| !s.is_empty()) {
        return key.to_string();
    }
    SourceInstanceKey::compute(series_uid, sop_uid, frame_index, image_index).0
}

pub async fn get_study_annotations(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Query(query): Query<GetAnnotationsQuery>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::Read).await?;

    let viewer_type = query
        .viewer_type
        .as_deref()
        .map(|s| s.trim().to_lowercase());
    let legacy_key = query
        .series_uid
        .as_deref()
        .map(|uid| format!("series:{uid}:legacy"));

    let rows = sqlx::query_as::<_, AnnotationRecord>(
        r#"
        SELECT id, study_id, series_uid, viewer_type, slice_axis, slice_index,
               sop_instance_uid, instance_number, frame_index, image_index,
               source_instance_key, type AS annotation_type, coordinates, label, color,
               COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
                 'collaboration', jsonb_build_object(
                   'createdByName', (SELECT full_name FROM xcore_users WHERE id = study_annotations.created_by),
                   'updatedByName', (SELECT full_name FROM xcore_users WHERE id = study_annotations.updated_by),
                   'createdById', study_annotations.created_by,
                   'updatedById', study_annotations.updated_by
                 )
               )AS metadata, review_status,
               reviewed_by, reviewed_at, reviewer_comment, confidence_score,
               created_by, created_at, updated_at
        FROM study_annotations
        WHERE study_id = $1
          AND ($2::TEXT IS NULL OR series_uid = $2)
          AND ($3::TEXT IS NULL OR viewer_type = $3)
          AND (
              $4::TEXT IS NULL
              OR source_instance_key = $4
              OR ($5::TEXT IS NOT NULL AND (source_instance_key IS NULL OR source_instance_key = $5))
          )
          AND ($6::TEXT IS NULL OR sop_instance_uid = $6)
          AND ($7::TEXT IS NULL OR slice_axis = $7)
          AND ($8::TEXT IS NULL OR metadata->>'tooth_number' = $8)
          AND ($9::TEXT IS NULL OR review_status = $9)
        ORDER BY created_at ASC, id ASC
        "#,
    )
    .bind(study_id)
    .bind(query.series_uid.as_deref())
    .bind(viewer_type.as_deref())
    .bind(query.source_instance_key.as_deref())
    .bind(
        query
            .source_instance_key
            .as_deref()
            .and_then(|_| legacy_key.as_deref()),
    )
    .bind(query.sop_instance_uid.as_deref())
    .bind(query.slice_axis.as_deref())
    .bind(query.tooth.as_deref())
    .bind(query.review_status.as_deref())
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "annotations": rows })))
}

pub async fn save_study_annotations(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Json(body): Json<SaveAnnotationsBody>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let access = require_study_access(pool, &user, study_id, StudyAction::Annotate).await?;
    let is_study_owner = access.owner_dentist_id == Some(user.id);

    let scope_series_uid = body
        .series_uid
        .clone()
        .or_else(|| body.annotations.first().and_then(|a| a.series_uid.clone()))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError::bad_request(
                "scope_required",
                "series_uid and viewer_type are required for annotation save scope",
            )
        })?;

    let scope_viewer_type = body
        .viewer_type
        .clone()
        .or_else(|| body.annotations.first().and_then(|a| a.viewer_type.clone()))
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError::bad_request(
                "scope_required",
                "series_uid and viewer_type are required for annotation save scope",
            )
        })?;

    if !matches!(scope_viewer_type.as_str(), "2d" | "slice" | "3d") {
        return Err(ApiError::bad_request(
            "invalid_viewer_type",
            "viewer_type must be one of 2d, slice, or 3d",
        ));
    }

    let mut validated_items = Vec::with_capacity(body.annotations.len());
    let mut all_errors = Vec::new();

    for item in body.annotations {
        let id = item
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let item_series_uid = item
            .series_uid
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&scope_series_uid)
            .to_string();
        let item_viewer_type = item
            .viewer_type
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_lowercase)
            .unwrap_or_else(|| scope_viewer_type.clone());

        if item_series_uid != scope_series_uid || item_viewer_type != scope_viewer_type {
            return Err(ApiError::bad_request(
                "scope_mismatch",
                "Annotation payload contains records outside the requested save scope",
            ));
        }

        let resolved_type = item.resolved_type();
        let resolved_review_status = item.resolved_review_status();
        let resolved_confidence = item.resolved_confidence();

        let payload_input = AnnotationPayloadInput {
            id: id.clone(),
            series_uid: item_series_uid.clone(),
            viewer_type: item_viewer_type.clone(),
            slice_axis: item.slice_axis.clone(),
            slice_index: item.slice_index,
            annotation_type: resolved_type.clone(),
            coordinates: item.coordinates.clone(),
            metadata: item.metadata.clone(),
            review_status: resolved_review_status.clone(),
        };

        let check = validate_annotation_payload(&payload_input);
        if !check.valid {
            for e in check.errors {
                all_errors.push(format!("{id}: {e}"));
            }
            continue;
        }

        let source_instance_key = resolve_instance_key(
            &item_series_uid,
            item.source_instance_key
                .as_deref()
                .or(body.source_instance_key.as_deref()),
            item.sop_instance_uid.as_deref(),
            item.frame_index,
            item.image_index,
        );

        validated_items.push((
            id,
            item_series_uid,
            item_viewer_type,
            item.slice_axis,
            item.slice_index,
            item.sop_instance_uid,
            item.instance_number,
            item.frame_index,
            item.image_index,
            source_instance_key,
            resolved_type,
            item.coordinates,
            item.label,
            item.color,
            item.metadata,
            resolved_review_status,
            resolved_confidence,
        ));
    }

    if !all_errors.is_empty() {
        return Err(ApiError {
            status: StatusCode::BAD_REQUEST,
            code: "invalid_annotation_payload",
            message: "Invalid annotation payload".to_string(),
            details: Some(all_errors),
        });
    }

    let mut tx = pool.begin().await?;

    if !is_study_owner {
        if !body.deleted_annotation_ids.is_empty() {
            let protected_delete: i64 = sqlx::query_scalar(
                r#"
                SELECT COUNT(*)::BIGINT
                FROM study_annotations
                WHERE study_id = $1
                  AND id = ANY($2)
                  AND created_by <> $3
                "#,
            )
            .bind(study_id)
            .bind(&body.deleted_annotation_ids)
            .bind(user.id)
            .fetch_one(&mut *tx)
            .await?;
            if protected_delete > 0 {
                return Err(ApiError::forbidden(
                    "cannot_modify_owner_annotations",
                    "Shared study peers cannot delete annotations created by another user",
                ));
            }
        }
        let incoming_ids: Vec<String> = validated_items.iter().map(|i| i.0.clone()).collect();
        if !incoming_ids.is_empty() {
            fn json_eq_tolerant(a: &serde_json::Value, b: &serde_json::Value) -> bool {
                match (a, b) {
                    (serde_json::Value::Number(na), serde_json::Value::Number(nb)) => {
                        na == nb
                            || match (na.as_f64(), nb.as_f64()) {
                                (Some(fa), Some(fb)) => (fa - fb).abs() <= 1e-9,
                                _ => false,
                            }
                    }
                    (serde_json::Value::Array(aa), serde_json::Value::Array(ab)) => {
                        aa.len() == ab.len()
                            && aa.iter().zip(ab.iter()).all(|(x, y)| json_eq_tolerant(x, y))
                    }
                    (serde_json::Value::Object(oa), serde_json::Value::Object(ob)) => {
                        oa.len() == ob.len()
                            && oa
                                .iter()
                                .all(|(k, va)| ob.get(k).is_some_and(|vb| json_eq_tolerant(va, vb)))
                    }
                    _ => a == b,
                }
            }
            let existing_other_rows: Vec<(String, String, Option<String>)> = sqlx::query_as(
                r#"
                SELECT id, coordinates::text, label
                FROM study_annotations
                WHERE study_id = $1
                  AND id = ANY($2)
                  AND created_by <> $3
                "#,
            )
            .bind(study_id)
            .bind(&incoming_ids)
            .bind(user.id)
            .fetch_all(&mut *tx)
            .await?;
            if !existing_other_rows.is_empty() {
                let existing_map: std::collections::HashMap<
                    String,
                    (Option<serde_json::Value>, Option<String>),
                > = existing_other_rows
                    .into_iter()
                    .map(|(id, coords_raw, label)| {
                        (id, (serde_json::from_str(&coords_raw).ok(), label))
                    })
                    .collect();
                let mut unchanged_ids = std::collections::HashSet::new();
                for item in &validated_items {
                    if let Some((existing_coords, existing_label)) = existing_map.get(&item.0) {
                        let coords_changed = existing_coords
                            .as_ref()
                            .map(|c| !json_eq_tolerant(c, &item.11))
                            .unwrap_or(true);
                        let label_changed = existing_label.as_deref().unwrap_or("")
                            != item.12.as_deref().unwrap_or("");
                        if coords_changed || label_changed {
                            return Err(ApiError::forbidden(
                                "cannot_modify_owner_annotations",
                                "Shared study peers cannot overwrite annotations created by another user",
                            ));
                        }
                        unchanged_ids.insert(item.0.clone());
                    }
                }
                validated_items.retain(|item| !unchanged_ids.contains(&item.0));
            }
        }
    }

    if !body.deleted_annotation_ids.is_empty() {
        sqlx::query(
            r#"
            DELETE FROM study_annotations
            WHERE study_id = $1
              AND series_uid = $2
              AND viewer_type = $3
              AND id = ANY($4)
            "#,
        )
        .bind(study_id)
        .bind(&scope_series_uid)
        .bind(&scope_viewer_type)
        .bind(&body.deleted_annotation_ids)
        .execute(&mut *tx)
        .await?;
    }

    for (
        id,
        series_uid,
        viewer_type,
        slice_axis,
        slice_index,
        sop_instance_uid,
        instance_number,
        frame_index,
        image_index,
        source_instance_key,
        annotation_type,
        coordinates,
        label,
        color,
        metadata,
        review_status,
        confidence_score,
    ) in validated_items
    {
        let written = sqlx::query(
            r#"
            INSERT INTO study_annotations (
                id, study_id, series_uid, viewer_type, slice_axis, slice_index,
                sop_instance_uid, instance_number, frame_index, image_index,
                source_instance_key, type, coordinates, label, color, metadata,
                review_status, confidence_score, created_by, updated_by
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $19)
            ON CONFLICT (id) DO UPDATE SET
                slice_axis = EXCLUDED.slice_axis,
                slice_index = EXCLUDED.slice_index,
                sop_instance_uid = EXCLUDED.sop_instance_uid,
                instance_number = EXCLUDED.instance_number,
                frame_index = EXCLUDED.frame_index,
                image_index = EXCLUDED.image_index,
                source_instance_key = EXCLUDED.source_instance_key,
                type = EXCLUDED.type,
                coordinates = EXCLUDED.coordinates,
                label = EXCLUDED.label,
                color = EXCLUDED.color,
                metadata = EXCLUDED.metadata,
                review_status = EXCLUDED.review_status,
                confidence_score = EXCLUDED.confidence_score,
                updated_by = EXCLUDED.updated_by
            WHERE study_annotations.study_id = $2
              AND study_annotations.series_uid = $3
              AND study_annotations.viewer_type = $4
            "#,
        )
        .bind(&id)
        .bind(study_id)
        .bind(&series_uid)
        .bind(&viewer_type)
        .bind(&slice_axis)
        .bind(slice_index)
        .bind(&sop_instance_uid)
        .bind(instance_number)
        .bind(frame_index)
        .bind(image_index)
        .bind(&source_instance_key)
        .bind(&annotation_type)
        .bind(&coordinates)
        .bind(&label)
        .bind(&color)
        .bind(&metadata)
        .bind(&review_status)
        .bind(confidence_score)
        .bind(user.id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
        // The id exists in another study, series or viewer, which must not be changed from
        // here. Saying "saved" would lose the record without anybody noticing.
        if written == 0 {
            return Err(ApiError::conflict(
                "annotation_id_in_use",
                format!("Annotation id '{id}' already belongs to another study or series; nothing was saved"),
            ));
        }
    }

    tx.commit().await?;

    let saved = load_scoped_annotations(
        pool,
        study_id,
        &scope_series_uid,
        &scope_viewer_type,
        body.source_instance_key.as_deref(),
    )
    .await?;

    Ok(Json(json!({ "annotations": saved })))
}

async fn load_scoped_annotations(
    pool: &PgPool,
    study_id: i64,
    series_uid: &str,
    viewer_type: &str,
    source_instance_key: Option<&str>,
) -> Result<Vec<AnnotationRecord>, ApiError> {
    let rows = sqlx::query_as::<_, AnnotationRecord>(
        r#"
        SELECT id, study_id, series_uid, viewer_type, slice_axis, slice_index,
               sop_instance_uid, instance_number, frame_index, image_index,
               source_instance_key, type AS annotation_type, coordinates, label, color,
               COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
                 'collaboration', jsonb_build_object(
                   'createdByName', (SELECT full_name FROM xcore_users WHERE id = study_annotations.created_by),
                   'updatedByName', (SELECT full_name FROM xcore_users WHERE id = study_annotations.updated_by),
                   'createdById', study_annotations.created_by,
                   'updatedById', study_annotations.updated_by
                 )
               ) AS metadata, review_status,
               reviewed_by, reviewed_at, reviewer_comment, confidence_score,
               created_by, created_at, updated_at
        FROM study_annotations
        WHERE study_id = $1
          AND series_uid = $2
          AND viewer_type = $3
          AND ($4::TEXT IS NULL OR source_instance_key = $4)
        ORDER BY created_at ASC, id ASC
        "#,
    )
    .bind(study_id)
    .bind(series_uid)
    .bind(viewer_type)
    .bind(source_instance_key)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn review_study_annotations(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Json(body): Json<ReviewAnnotationsBody>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let access = require_study_access(pool, &user, study_id, StudyAction::Annotate).await?;
    if access.owner_dentist_id != Some(user.id) {
        return Err(ApiError::forbidden(
            "study_owner_required",
            "Only the study owner can review annotation status",
        ));
    }

    let review_status = body.review_status.trim().to_lowercase();
    if !matches!(
        review_status.as_str(),
        "draft" | "submitted" | "approved" | "rejected"
    ) {
        return Err(ApiError::bad_request(
            "invalid_review_status",
            "review_status must be draft, submitted, approved, or rejected",
        ));
    }

    let candidates = if !body.annotation_ids.is_empty() {
        sqlx::query_as::<_, AnnotationRecord>(
            r#"
            SELECT id, study_id, series_uid, viewer_type, slice_axis, slice_index,
                   sop_instance_uid, instance_number, frame_index, image_index,
                   source_instance_key, type AS annotation_type, coordinates, label, color,
                   COALESCE(metadata, '{}'::jsonb) AS metadata, review_status,
                   reviewed_by, reviewed_at, reviewer_comment, confidence_score,
                   created_by, created_at, updated_at
            FROM study_annotations
            WHERE study_id = $1 AND id = ANY($2)
            "#,
        )
        .bind(study_id)
        .bind(&body.annotation_ids)
        .fetch_all(pool)
        .await?
    } else if let (Some(series_uid), Some(viewer_type)) =
        (body.series_uid.as_deref(), body.viewer_type.as_deref())
    {
        load_scoped_annotations(
            pool,
            study_id,
            series_uid,
            &viewer_type.to_lowercase(),
            None,
        )
        .await?
    } else {
        return Err(ApiError::bad_request(
            "review_target_required",
            "annotation_ids or series_uid + viewer_type are required",
        ));
    };

    if matches!(review_status.as_str(), "submitted" | "approved") {
        let mut errs = Vec::new();
        for row in &candidates {
            let check = validate_annotation_payload(&AnnotationPayloadInput {
                id: row.id.clone(),
                series_uid: row.series_uid.clone(),
                viewer_type: row.viewer_type.clone(),
                slice_axis: row.slice_axis.clone(),
                slice_index: row.slice_index,
                annotation_type: row.annotation_type.clone(),
                coordinates: row.coordinates.clone(),
                metadata: row.metadata.clone(),
                review_status: review_status.clone(),
            });
            if !check.valid {
                for e in check.errors {
                    errs.push(format!("{}: {e}", row.id));
                }
            }
        }
        if !errs.is_empty() {
            return Err(ApiError {
                status: StatusCode::BAD_REQUEST,
                code: "review_metadata_incomplete",
                message: "Annotations are missing required clinical metadata for review"
                    .to_string(),
                details: Some(errs),
            });
        }
    }

    let ids: Vec<String> = candidates.iter().map(|c| c.id.clone()).collect();
    let reviewed_by = if matches!(review_status.as_str(), "approved" | "rejected") {
        Some(user.id)
    } else {
        None
    };
    let reviewed_at = reviewed_by.map(|_| Utc::now());
    let comment = body
        .reviewer_comment
        .as_deref()
        .map(|s| s.trim().chars().take(1000).collect::<String>())
        .filter(|s| !s.is_empty());
    let confidence = confidence_for_status(&review_status);

    let updated = if ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as::<_, AnnotationRecord>(
            r#"
            UPDATE study_annotations
            SET review_status = $3,
                reviewed_by = $4,
                reviewed_at = $5,
                reviewer_comment = $6,
                confidence_score = $7
            WHERE study_id = $1 AND id = ANY($2)
            RETURNING id, study_id, series_uid, viewer_type, slice_axis, slice_index,
                      sop_instance_uid, instance_number, frame_index, image_index,
                      source_instance_key, type AS annotation_type, coordinates, label, color,
                      COALESCE(metadata, '{}'::jsonb) AS metadata, review_status,
                      reviewed_by, reviewed_at, reviewer_comment, confidence_score,
                      created_by, created_at, updated_at
            "#,
        )
        .bind(study_id)
        .bind(&ids)
        .bind(&review_status)
        .bind(reviewed_by)
        .bind(reviewed_at)
        .bind(&comment)
        .bind(confidence)
        .fetch_all(pool)
        .await?
    };

    Ok(Json(json!({
        "updated": updated.len(),
        "annotations": updated,
    })))
}

pub async fn create_annotation_snapshot(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Json(body): Json<CreateSnapshotBody>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::Annotate).await?;

    let series_uid = body.series_uid.trim().to_string();
    if series_uid.is_empty() {
        return Err(ApiError::bad_request(
            "series_uid_required",
            "series_uid is required",
        ));
    }

    let mut serialized_annotations = Vec::with_capacity(body.annotations.len());
    for item in body.annotations {
        let resolved_type = item.resolved_type();
        let resolved_review_status = item.resolved_review_status();
        let resolved_confidence = item.resolved_confidence();
        let id = item.id.unwrap_or_else(|| Uuid::new_v4().to_string());
        let viewer_type = item
            .viewer_type
            .unwrap_or_else(|| "2d".to_string())
            .to_lowercase();
        let check = validate_annotation_payload(&AnnotationPayloadInput {
            id: id.clone(),
            series_uid: series_uid.clone(),
            viewer_type: viewer_type.clone(),
            slice_axis: item.slice_axis.clone(),
            slice_index: item.slice_index,
            annotation_type: resolved_type.clone(),
            coordinates: item.coordinates.clone(),
            metadata: item.metadata.clone(),
            review_status: resolved_review_status.clone(),
        });
        if !check.valid {
            return Err(ApiError {
                status: StatusCode::BAD_REQUEST,
                code: "invalid_snapshot_payload",
                message: "Invalid annotation snapshot payload".to_string(),
                details: Some(check.errors),
            });
        }
        serialized_annotations.push(json!({
            "id": id,
            "series_uid": series_uid,
            "viewer_type": viewer_type,
            "slice_axis": item.slice_axis,
            "slice_index": item.slice_index,
            "source_instance_key": item.source_instance_key,
            "type": resolved_type,
            "coordinates": item.coordinates,
            "label": item.label,
            "color": item.color,
            "metadata": item.metadata,
            "review_status": resolved_review_status,
            "confidence_score": resolved_confidence,
        }));
    }

    let snapshot_id = Uuid::new_v4().to_string();
    let note = body
        .note
        .as_deref()
        .map(|s| s.trim().chars().take(1000).collect::<String>())
        .filter(|s| !s.is_empty());
    let feature_state = if body.feature_state.is_object() {
        body.feature_state
    } else {
        json!({})
    };

    let row = sqlx::query_as::<_, AnnotationSnapshotRecord>(
        r#"
        INSERT INTO annotation_snapshots (
            id, study_id, series_uid, created_by, note, annotations, feature_state
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, study_id, series_uid, snapshot_at, created_by, note, annotations, feature_state
        "#,
    )
    .bind(&snapshot_id)
    .bind(study_id)
    .bind(&series_uid)
    .bind(user.id)
    .bind(&note)
    .bind(Value::Array(serialized_annotations))
    .bind(&feature_state)
    .fetch_one(pool)
    .await?;

    Ok((StatusCode::CREATED, Json(json!({ "snapshot": row }))))
}

pub async fn get_annotation_snapshots(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Query(query): Query<ListSnapshotsQuery>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    require_study_access(pool, &user, study_id, StudyAction::Read).await?;

    let rows = sqlx::query_as::<_, AnnotationSnapshotRecord>(
        r#"
        SELECT id, study_id, series_uid, snapshot_at, created_by, note, annotations, feature_state
        FROM annotation_snapshots
        WHERE study_id = $1
          AND ($2::TEXT IS NULL OR series_uid = $2)
        ORDER BY snapshot_at DESC
        "#,
    )
    .bind(study_id)
    .bind(query.series_uid.as_deref())
    .fetch_all(pool)
    .await?;

    Ok(Json(json!({ "snapshots": rows })))
}

pub async fn delete_annotation_snapshot(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath((study_id, snapshot_id)): AxumPath<(i64, String)>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let access = require_study_access(pool, &user, study_id, StudyAction::Annotate).await?;
    if access.owner_dentist_id != Some(user.id) {
        return Err(ApiError::forbidden(
            "study_owner_required",
            "Only the study owner can delete annotation snapshots",
        ));
    }

    let deleted: Option<String> = sqlx::query_scalar(
        "DELETE FROM annotation_snapshots WHERE id = $1 AND study_id = $2 RETURNING id",
    )
    .bind(&snapshot_id)
    .bind(study_id)
    .fetch_optional(pool)
    .await?;

    if deleted.is_none() {
        return Err(ApiError::not_found(
            "snapshot_not_found",
            "Annotation snapshot not found",
        ));
    }

    Ok(Json(json!({ "deleted": 1, "id": snapshot_id })))
}
