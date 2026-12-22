use axum::extract::{Path as AxumPath, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;
use xcore_domain::models::StructuredFinding;
use xcore_report::fingerprint::{
    compute_analysis_fingerprint, normalize_render_metadata, RenderMetadataContext,
};
use xcore_report::pixel_validator::decode_and_validate_data_url;
use xcore_report::storage::ReportStorage;

use crate::analysis_cases::{
    check_case_access, load_case_detail_json, load_case_header,
    load_scoped_annotations_for_fingerprint, CaseItemDbRow, ItemRenderRow,
};
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct SingleRenderInput {
    pub data_url: String,
    #[serde(default)]
    pub metadata: Value,
}

#[derive(Debug, Deserialize)]
pub struct RendersMap {
    #[serde(default, alias = "ANNOTATED", alias = "annotated")]
    pub annotated: Option<SingleRenderInput>,
    #[serde(default, alias = "CLEAN", alias = "clean")]
    pub clean: Option<SingleRenderInput>,
}

#[derive(Debug, Deserialize)]
pub struct SaveRenderRequest {
    #[serde(default)]
    pub renders: Option<RendersMap>,
    #[serde(default, alias = "ANNOTATED", alias = "annotated")]
    pub annotated: Option<SingleRenderInput>,
    #[serde(default, alias = "CLEAN", alias = "clean")]
    pub clean: Option<SingleRenderInput>,
    #[serde(default, alias = "render_data_url")]
    pub data_url: Option<String>,
    #[serde(default)]
    pub metadata: Option<Value>,
}

pub async fn save_case_item_render(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath((case_id, item_id)): AxumPath<(Uuid, Uuid)>,
    Json(payload): Json<SaveRenderRequest>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    let header = load_case_header(pool, case_id).await?;
    check_case_access(&user, &header, true)?;

    let item = sqlx::query_as::<_, CaseItemDbRow>(
        r#"
        SELECT id, case_id, study_id, series_id, series_uid,
               sop_instance_uid, instance_number, frame_index, image_index,
               source_instance_key, source_kind, viewer_type, radiograph_type,
               tooth_numbers, display_order, title, findings, structured_findings,
               render_storage_path, render_checksum, created_at, updated_at
        FROM xcore_analysis_case_items
        WHERE id = $1 AND case_id = $2
        "#,
    )
    .bind(item_id)
    .bind(case_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("case_item_not_found", "Analysis case item not found"))?;

    let (nested_annotated, nested_clean) = match payload.renders {
        Some(r) => (r.annotated, r.clean),
        None => (None, None),
    };
    let annotated_input = match (nested_annotated.or(payload.annotated), payload.data_url) {
        (Some(ann), _) => ann,
        (None, Some(data_url)) => SingleRenderInput {
            data_url,
            metadata: payload.metadata.unwrap_or_else(|| json!({})),
        },
        (None, None) => {
            return Err(ApiError::bad_request(
                "missing_annotated_render",
                "Render ANNOTATED wajib memiliki data_url.",
            ))
        }
    };
    let clean_input_opt = nested_clean.or(payload.clean);

    let structured_findings: Vec<StructuredFinding> =
        serde_json::from_value(item.structured_findings.clone()).unwrap_or_default();
    let annotations = load_scoped_annotations_for_fingerprint(
        pool,
        item.study_id,
        &item.series_uid,
        &item.viewer_type,
        &item.source_instance_key,
    )
    .await?;

    let fp_item = item.to_fingerprint_item(structured_findings.clone());
    let current_fingerprint = compute_analysis_fingerprint(&fp_item, &annotations);

    let annotated_meta = normalize_render_metadata(
        &annotated_input.metadata,
        &RenderMetadataContext {
            item_id: item.id,
            study_id: item.study_id,
            series_uid: &item.series_uid,
            source_instance_key: &item.source_instance_key,
            viewer_type: &item.viewer_type,
            render_type: "ANNOTATED",
            structured_findings_count: structured_findings.len(),
        },
    )?;

    let validated_annotated = decode_and_validate_data_url(&annotated_input.data_url)?;

    let clean_bundle = if let Some(clean_input) = clean_input_opt {
        let clean_meta = normalize_render_metadata(
            &clean_input.metadata,
            &RenderMetadataContext {
                item_id: item.id,
                study_id: item.study_id,
                series_uid: &item.series_uid,
                source_instance_key: &item.source_instance_key,
                viewer_type: &item.viewer_type,
                render_type: "CLEAN",
                structured_findings_count: structured_findings.len(),
            },
        )?;
        let validated_clean = decode_and_validate_data_url(&clean_input.data_url)?;
        Some((clean_meta, validated_clean))
    } else {
        None
    };

    let storage = ReportStorage::from_storage_root(&state.config.storage_root);
    let annotated_path =
        storage.write_render(case_id, item.id, "ANNOTATED", &validated_annotated)?;
    let clean_stored = match clean_bundle {
        Some((meta, validated)) => {
            let path = storage.write_render(case_id, item.id, "CLEAN", &validated)?;
            Some((meta, validated, path))
        }
        None => None,
    };

    let mut tx = pool.begin().await?;

    let annotated_id = Uuid::new_v4();
    let annotated_validation_json =
        serde_json::to_value(&validated_annotated.validation).unwrap_or_else(|_| json!({}));

    sqlx::query(
        r#"
        INSERT INTO xcore_analysis_case_item_renders (
            id, case_item_id, render_type, storage_path, checksum, width, height,
            mime_type, render_metadata, analysis_fingerprint, validation_result, created_by
        )
        VALUES ($1, $2, 'ANNOTATED', $3, $4, $5, $6, $7, $8, $9, $10, $11)
        ON CONFLICT (case_item_id, render_type, checksum, analysis_fingerprint)
        DO UPDATE SET created_at = NOW()
        "#,
    )
    .bind(annotated_id)
    .bind(item.id)
    .bind(&annotated_path)
    .bind(&validated_annotated.checksum)
    .bind(validated_annotated.width as i32)
    .bind(validated_annotated.height as i32)
    .bind(&validated_annotated.mime_type)
    .bind(&annotated_meta)
    .bind(&current_fingerprint)
    .bind(&annotated_validation_json)
    .bind(user.id)
    .execute(&mut *tx)
    .await?;

    if let Some((clean_meta, validated_clean, clean_path)) = clean_stored {
        let clean_id = Uuid::new_v4();
        let clean_validation_json =
            serde_json::to_value(&validated_clean.validation).unwrap_or_else(|_| json!({}));

        sqlx::query(
            r#"
            INSERT INTO xcore_analysis_case_item_renders (
                id, case_item_id, render_type, storage_path, checksum, width, height,
                mime_type, render_metadata, analysis_fingerprint, validation_result, created_by
            )
            VALUES ($1, $2, 'CLEAN', $3, $4, $5, $6, $7, $8, $9, $10, $11)
            ON CONFLICT (case_item_id, render_type, checksum, analysis_fingerprint)
            DO UPDATE SET created_at = NOW()
            "#,
        )
        .bind(clean_id)
        .bind(item.id)
        .bind(&clean_path)
        .bind(&validated_clean.checksum)
        .bind(validated_clean.width as i32)
        .bind(validated_clean.height as i32)
        .bind(&validated_clean.mime_type)
        .bind(&clean_meta)
        .bind(&current_fingerprint)
        .bind(&clean_validation_json)
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        r#"
        UPDATE xcore_analysis_case_items
        SET render_storage_path = $2,
            render_checksum = $3,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(item.id)
    .bind(&annotated_path)
    .bind(&validated_annotated.checksum)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    let updated_case = load_case_detail_json(pool, case_id).await?;
    let updated_item = updated_case
        .get("items")
        .and_then(Value::as_array)
        .and_then(|arr| {
            arr.iter()
                .find(|entry| entry.get("id").and_then(Value::as_str) == Some(&item_id.to_string()))
        })
        .cloned()
        .unwrap_or_else(|| json!({}));

    Ok(Json(json!({
        "item_id": item.id,
        "status": updated_item.get("render_status").cloned().unwrap_or(Value::Null),
        "annotated": updated_item
            .get("report_renders")
            .and_then(|r| r.get("annotated"))
            .cloned()
            .unwrap_or(Value::Null),
        "clean": updated_item
            .get("report_renders")
            .and_then(|r| r.get("clean"))
            .cloned()
            .unwrap_or(Value::Null),
    })))
}

pub async fn get_case_item_render(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath((case_id, item_id, render_id)): AxumPath<(Uuid, Uuid, Uuid)>,
) -> Result<Response, ApiError> {
    let pool = state.require_db()?;
    let header = load_case_header(pool, case_id).await?;
    check_case_access(&user, &header, false)?;

    let row = sqlx::query_as::<_, ItemRenderRow>(
        r#"
        SELECT r.id, r.case_item_id, r.render_type, r.storage_path, r.checksum, r.width, r.height,
               r.mime_type, r.render_metadata, r.analysis_fingerprint, r.validation_result,
               r.created_by, r.created_at
        FROM xcore_analysis_case_item_renders r
        INNER JOIN xcore_analysis_case_items i ON i.id = r.case_item_id
        WHERE r.id = $1 AND r.case_item_id = $2 AND i.case_id = $3
        "#,
    )
    .bind(render_id)
    .bind(item_id)
    .bind(case_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| ApiError::not_found("render_not_found", "Canonical render not found"))?;

    let storage = ReportStorage::from_storage_root(&state.config.storage_root);
    let bytes = storage.read_file(&row.storage_path)?;

    let mut response = (StatusCode::OK, bytes).into_response();
    if let Ok(ct) = HeaderValue::from_str(&row.mime_type) {
        response.headers_mut().insert(header::CONTENT_TYPE, ct);
    }
    if let Ok(etag) = HeaderValue::from_str(&format!("\"{}\"", row.checksum)) {
        response.headers_mut().insert(header::ETAG, etag);
    }
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    Ok(response)
}
