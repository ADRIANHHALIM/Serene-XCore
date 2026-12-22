//! Scales remembered per X-ray machine (`xcore_device_scales`).
//!
//! A scale found this way is an approximation: the machine is the same, the distance
//! between tooth and sensor is not. The answer therefore always says where it came from.

use axum::extract::{Path as AxumPath, State};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool};
use xcore_domain::access_policy::StudyAction;
use xcore_imaging::dicom::scan_study_directory;
use xcore_imaging::error::ImagingError;
use xcore_imaging::mmap_slice::load_2d_source;
use xcore_imaging::types::{InstanceInfo, SeriesInfo};

use crate::access_policy::{require_study_access, ResolvedStudyAccess};
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::imaging::resolve_authorized_study_dir;
use crate::studies::require_sensible_scale;
use crate::AppState;

/// Under which name the calibration of one picture is kept. Pictures of a series can
/// differ in magnification, so each has its own as soon as there is more than one.
pub fn calibration_key(series: &SeriesInfo, instance: &InstanceInfo) -> String {
    if series.instances.len() > 1 {
        format!("{}#{}", series.series_uid, instance.source_instance_key.0)
    } else {
        series.series_uid.clone()
    }
}

/// What pictures must have in common to share a scale.
pub struct ScaleSubject {
    key: String,
    /// Maker and model for people to read; `None` when the file does not name them.
    pub label: Option<String>,
}

impl ScaleSubject {
    pub fn of(series: &SeriesInfo, instance: &InstanceInfo, width: usize, height: usize) -> Self {
        let size = format!("{width}x{height}");
        match &instance.device {
            Some(device) => Self {
                key: [
                    "device",
                    &device.manufacturer,
                    &device.model,
                    device.serial.as_deref().unwrap_or(""),
                    &series.modality,
                    &size,
                ]
                .map(|part| part.trim().to_lowercase().replace('|', " "))
                .join("|"),
                label: Some(format!("{} {}", device.manufacturer, device.model)),
            },
            None => Self {
                key: format!("size|{size}"),
                label: None,
            },
        }
    }
}

#[derive(Debug, FromRow)]
struct DeviceScaleRow {
    device_label: Option<String>,
    mm_per_pixel: f64,
    reference_label: Option<String>,
}

/// The scale the study's own clinic (or owner) remembers for this kind of picture.
/// Everyone who may open the study sees the same numbers.
pub async fn find_device_scale(
    pool: &PgPool,
    study_id: i64,
    subject: &ScaleSubject,
) -> Result<Option<Value>, ApiError> {
    let row = sqlx::query_as::<_, DeviceScaleRow>(
        r#"
        SELECT d.device_label, d.mm_per_pixel, d.reference_label
        FROM xcore_device_scales d
        INNER JOIN imaging_studies s ON s.id = $1
        WHERE d.device_key = $2
          AND ((s.clinic_id IS NOT NULL AND d.clinic_id = s.clinic_id)
            OR (s.clinic_id IS NULL AND d.owner_user_id = s.dentist_id))
        "#,
    )
    .bind(study_id)
    .bind(&subject.key)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|row| {
        json!({
            "mm_per_pixel": row.mm_per_pixel,
            "reference_label": row.reference_label,
            "device_label": row.device_label,
            // Same size alone does not prove the same machine: a person has to agree.
            "offered": row.device_label.is_none(),
        })
    }))
}

/// Changing a machine's scale changes pictures of other patients, so being allowed to
/// edit this one study is not enough: only the study's own clinic, or its owner when it
/// has none, may do it.
fn require_scale_owner(
    user: &AuthenticatedUser,
    access: &ResolvedStudyAccess,
) -> Result<(Option<i64>, Option<i64>), ApiError> {
    let member_of = user.active_membership.as_ref().map(|m| m.clinic_id);
    match access.clinic_id {
        Some(clinic) if member_of == Some(clinic) => Ok((Some(clinic), None)),
        None if access.owner_dentist_id == Some(user.id) => Ok((None, Some(user.id))),
        _ => Err(ApiError::forbidden(
            "device_scale_not_yours",
            "Only the clinic that owns this study can remember a scale for its machine",
        )),
    }
}

/// Whether to offer remembering at all, so nobody is asked for something that is refused.
pub async fn may_remember(pool: &PgPool, user: Option<&AuthenticatedUser>, study_id: i64) -> bool {
    let Some(user) = user.filter(|u| u.embed_scope.is_none()) else {
        return false;
    };
    require_study_access(pool, user, study_id, StudyAction::Write)
        .await
        .is_ok_and(|access| require_scale_owner(user, &access).is_ok())
}

#[derive(Debug, Deserialize)]
pub struct DeviceScaleRequest {
    /// `calibrationKey` of the picture the scale was set on.
    pub picture_key: String,
    /// `None` forgets the machine's scale.
    pub mm_per_pixel: Option<f64>,
    #[serde(default)]
    pub reference_label: Option<String>,
    #[serde(default)]
    pub reference_length_mm: Option<f64>,
}

pub async fn put_device_scale(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    AxumPath(study_id): AxumPath<i64>,
    Json(payload): Json<DeviceScaleRequest>,
) -> Result<Json<Value>, ApiError> {
    let pool = state.require_db()?;
    user.forbid_embed()?;
    let access = require_study_access(pool, &user, study_id, StudyAction::Write).await?;
    let (clinic_id, owner_user_id) = require_scale_owner(&user, &access)?;
    if let Some(mm) = payload.mm_per_pixel {
        require_sensible_scale(mm)?;
    }

    // Which machine it was is read from the picture, never taken from the request.
    let (_, study_dir) = resolve_authorized_study_dir(
        pool,
        &state.config.storage_root,
        &study_id.to_string(),
        Some(&user),
        None,
    )
    .await?;
    let picture_key = payload.picture_key.trim().to_string();
    let subject = tokio::task::spawn_blocking(move || {
        let scanned = scan_study_directory(&study_dir)?;
        let (series, instance) = scanned
            .series
            .iter()
            .flat_map(|series| series.instances.iter().map(move |i| (series, i)))
            .find(|(series, instance)| calibration_key(series, instance) == picture_key)
            .ok_or_else(|| ImagingError::InvalidInput("Picture not found".to_string()))?;
        let frame = instance.frame_index.map(|f| f.max(0) as usize);
        let source = load_2d_source(&instance.file_path, frame)?;
        Ok::<_, ImagingError>(ScaleSubject::of(
            series,
            instance,
            source.width,
            source.height,
        ))
    })
    .await
    .map_err(|e| ApiError::internal(format!("Device lookup failed: {e}")))?
    .map_err(|e| ApiError::not_found("image_not_found", e.to_string()))?;

    let mut tx = pool.begin().await?;
    // Two people calibrating the same machine at once: the later one wins, neither fails.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 9))")
        .bind(&subject.key)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "DELETE FROM xcore_device_scales WHERE device_key = $1 AND clinic_id IS NOT DISTINCT FROM $2 AND owner_user_id IS NOT DISTINCT FROM $3",
    )
    .bind(&subject.key)
    .bind(clinic_id)
    .bind(owner_user_id)
    .execute(&mut *tx)
    .await?;
    if let Some(mm) = payload.mm_per_pixel {
        sqlx::query(
            r#"
            INSERT INTO xcore_device_scales
              (clinic_id, owner_user_id, device_key, device_label, mm_per_pixel, reference_label, reference_length_mm, set_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            "#,
        )
        .bind(clinic_id)
        .bind(owner_user_id)
        .bind(&subject.key)
        .bind(&subject.label)
        .bind(mm)
        .bind(payload.reference_label.as_deref().map(str::trim).filter(|s| !s.is_empty()))
        .bind(payload.reference_length_mm.filter(|v| v.is_finite() && *v > 0.0))
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    Ok(Json(json!({
        "study_id": study_id,
        "device_scale": find_device_scale(pool, study_id, &subject).await?,
    })))
}
