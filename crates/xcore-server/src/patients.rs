use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};

use crate::access_policy::require_patient_access;
use crate::auth::AuthenticatedUser;
use crate::error::ApiError;
use crate::AppState;

const VALID_GENDERS: &[&str] = &["male", "female", "other", "unknown"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PatientView {
    pub id: i64,
    pub owner_user_id: i64,
    pub clinic_id: Option<i64>,
    pub full_name: String,
    pub name: String,
    pub mrn: Option<String>,
    pub date_of_birth: Option<NaiveDate>,
    pub gender: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub notes: Option<String>,
    pub external_patient_ref: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, FromRow)]
struct PatientRow {
    id: i64,
    owner_user_id: i64,
    clinic_id: Option<i64>,
    full_name: String,
    mrn: Option<String>,
    date_of_birth: Option<NaiveDate>,
    gender: Option<String>,
    phone: Option<String>,
    email: Option<String>,
    notes: Option<String>,
    external_patient_ref: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

impl From<PatientRow> for PatientView {
    fn from(row: PatientRow) -> Self {
        let name = row.full_name.clone();
        Self {
            id: row.id,
            owner_user_id: row.owner_user_id,
            clinic_id: row.clinic_id,
            full_name: row.full_name,
            name,
            mrn: row.mrn,
            date_of_birth: row.date_of_birth,
            gender: row.gender,
            phone: row.phone,
            email: row.email,
            notes: row.notes,
            external_patient_ref: row.external_patient_ref,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct CreatePatientRequest {
    #[serde(alias = "name")]
    pub full_name: String,
    #[serde(default)]
    pub mrn: Option<String>,
    #[serde(default, alias = "dateOfBirth")]
    pub date_of_birth: Option<NaiveDate>,
    #[serde(default)]
    pub gender: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default, alias = "externalPatientRef")]
    pub external_patient_ref: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdatePatientRequest {
    #[serde(default, alias = "name")]
    pub full_name: Option<String>,
    #[serde(default)]
    pub mrn: Option<String>,
    #[serde(default, alias = "dateOfBirth")]
    pub date_of_birth: Option<NaiveDate>,
    #[serde(default)]
    pub gender: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default, alias = "externalPatientRef")]
    pub external_patient_ref: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ListPatientsQuery {
    #[serde(default, alias = "search")]
    pub q: Option<String>,
    #[serde(default)]
    pub mrn: Option<String>,
    #[serde(default)]
    pub external_patient_ref: Option<String>,
    #[serde(default = "default_page")]
    pub page: i64,
    #[serde(default = "default_limit")]
    pub limit: i64,
}

fn default_page() -> i64 {
    1
}

fn default_limit() -> i64 {
    20
}

#[derive(Debug, Serialize)]
pub struct ListPatientsResponse {
    pub patients: Vec<PatientView>,
    pub total: i64,
    pub page: i64,
    pub limit: i64,
}

fn clean_opt(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn validate_gender(gender: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(raw) = clean_opt(gender) else {
        return Ok(None);
    };
    let lower = raw.to_lowercase();
    if !VALID_GENDERS.contains(&lower.as_str()) {
        return Err(ApiError::bad_request(
            "invalid_gender",
            "gender must be male, female, other, or unknown",
        ));
    }
    Ok(Some(lower))
}

fn validate_dob(dob: Option<NaiveDate>) -> Result<Option<NaiveDate>, ApiError> {
    if let Some(date) = dob {
        if date > Utc::now().date_naive() {
            return Err(ApiError::bad_request(
                "invalid_date_of_birth",
                "date_of_birth cannot be in the future",
            ));
        }
    }
    Ok(dob)
}

fn map_patient_db_error(err: sqlx::Error) -> ApiError {
    if let sqlx::Error::Database(ref db_err) = err {
        if db_err.code().as_deref() == Some("23505") {
            return ApiError::conflict(
                "mrn_already_exists",
                "A patient with this MRN already exists in this workspace",
            );
        }
        if db_err.code().as_deref() == Some("23503") {
            return ApiError::conflict(
                "patient_in_use",
                "Patient cannot be deleted while referenced by clinical records",
            );
        }
    }
    ApiError::from(err)
}

pub async fn create_patient(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Json(payload): Json<CreatePatientRequest>,
) -> Result<(StatusCode, Json<PatientView>), ApiError> {
    user.enforce_embed_write()?;
    let full_name = payload.full_name.trim().to_string();
    if full_name.is_empty() {
        return Err(ApiError::bad_request(
            "invalid_full_name",
            "Patient full_name is required",
        ));
    }

    let mrn = clean_opt(payload.mrn.as_deref());
    let gender = validate_gender(payload.gender.as_deref())?;
    let dob = validate_dob(payload.date_of_birth)?;
    let phone = clean_opt(payload.phone.as_deref());
    let email = clean_opt(payload.email.as_deref());
    let notes = clean_opt(payload.notes.as_deref());
    let external_ref = clean_opt(payload.external_patient_ref.as_deref());
    let clinic_id = user.active_clinic_id();

    let pool = state.require_db()?;

    let row = sqlx::query_as::<_, PatientRow>(
        r#"
        INSERT INTO xcore_patients (
            owner_user_id, clinic_id, full_name, mrn, date_of_birth,
            gender, phone, email, notes, external_patient_ref
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING id, owner_user_id, clinic_id, full_name, mrn, date_of_birth,
                  gender, phone, email, notes, external_patient_ref, created_at, updated_at
        "#,
    )
    .bind(user.id)
    .bind(clinic_id)
    .bind(&full_name)
    .bind(&mrn)
    .bind(dob)
    .bind(&gender)
    .bind(&phone)
    .bind(&email)
    .bind(&notes)
    .bind(&external_ref)
    .fetch_one(pool)
    .await
    .map_err(map_patient_db_error)?;

    Ok((StatusCode::CREATED, Json(PatientView::from(row))))
}

pub async fn list_patients(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Query(query): Query<ListPatientsQuery>,
) -> Result<Json<ListPatientsResponse>, ApiError> {
    let pool = state.require_db()?;
    let page = query.page.max(1);
    let limit = query.limit.clamp(1, 100);
    let offset = (page - 1) * limit;
    let clinic_id = user.active_clinic_id();

    let q_pattern = clean_opt(query.q.as_deref()).map(|s| format!("%{s}%"));
    let mrn_filter = clean_opt(query.mrn.as_deref());
    let ext_filter = clean_opt(query.external_patient_ref.as_deref());

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM xcore_patients
        WHERE (owner_user_id = $1 OR ($2::BIGINT IS NOT NULL AND clinic_id = $2))
          AND ($3::TEXT IS NULL OR full_name ILIKE $3 OR COALESCE(mrn, '') ILIKE $3 OR COALESCE(external_patient_ref, '') ILIKE $3)
          AND ($4::TEXT IS NULL OR mrn = $4)
          AND ($5::TEXT IS NULL OR external_patient_ref = $5)
        "#,
    )
    .bind(user.id)
    .bind(clinic_id)
    .bind(&q_pattern)
    .bind(&mrn_filter)
    .bind(&ext_filter)
    .fetch_one(pool)
    .await?;

    let rows = sqlx::query_as::<_, PatientRow>(
        r#"
        SELECT id, owner_user_id, clinic_id, full_name, mrn, date_of_birth,
               gender, phone, email, notes, external_patient_ref, created_at, updated_at
        FROM xcore_patients
        WHERE (owner_user_id = $1 OR ($2::BIGINT IS NOT NULL AND clinic_id = $2))
          AND ($3::TEXT IS NULL OR full_name ILIKE $3 OR COALESCE(mrn, '') ILIKE $3 OR COALESCE(external_patient_ref, '') ILIKE $3)
          AND ($4::TEXT IS NULL OR mrn = $4)
          AND ($5::TEXT IS NULL OR external_patient_ref = $5)
        ORDER BY updated_at DESC, id DESC
        LIMIT $6 OFFSET $7
        "#,
    )
    .bind(user.id)
    .bind(clinic_id)
    .bind(&q_pattern)
    .bind(&mrn_filter)
    .bind(&ext_filter)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await?;

    Ok(Json(ListPatientsResponse {
        patients: rows.into_iter().map(PatientView::from).collect(),
        total,
        page,
        limit,
    }))
}

pub async fn get_patient(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(patient_id): Path<i64>,
) -> Result<Json<PatientView>, ApiError> {
    let pool = state.require_db()?;
    require_patient_access(pool, &user, patient_id, false).await?;

    let row = sqlx::query_as::<_, PatientRow>(
        r#"
        SELECT id, owner_user_id, clinic_id, full_name, mrn, date_of_birth,
               gender, phone, email, notes, external_patient_ref, created_at, updated_at
        FROM xcore_patients
        WHERE id = $1
        "#,
    )
    .bind(patient_id)
    .fetch_one(pool)
    .await?;

    Ok(Json(PatientView::from(row)))
}

pub async fn update_patient(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(patient_id): Path<i64>,
    Json(payload): Json<UpdatePatientRequest>,
) -> Result<Json<PatientView>, ApiError> {
    let pool = state.require_db()?;
    require_patient_access(pool, &user, patient_id, true).await?;

    let existing = sqlx::query_as::<_, PatientRow>(
        r#"
        SELECT id, owner_user_id, clinic_id, full_name, mrn, date_of_birth,
               gender, phone, email, notes, external_patient_ref, created_at, updated_at
        FROM xcore_patients
        WHERE id = $1
        "#,
    )
    .bind(patient_id)
    .fetch_one(pool)
    .await?;

    let full_name = match payload.full_name {
        Some(raw) => {
            let trimmed = raw.trim().to_string();
            if trimmed.is_empty() {
                return Err(ApiError::bad_request(
                    "invalid_full_name",
                    "Patient full_name cannot be empty",
                ));
            }
            trimmed
        }
        None => existing.full_name,
    };

    let mrn = match payload.mrn {
        Some(raw) => clean_opt(Some(&raw)),
        None => existing.mrn,
    };
    let date_of_birth = match payload.date_of_birth {
        Some(dob) => validate_dob(Some(dob))?,
        None => existing.date_of_birth,
    };
    let gender = match payload.gender {
        Some(raw) => validate_gender(Some(&raw))?,
        None => existing.gender,
    };
    let phone = match payload.phone {
        Some(raw) => clean_opt(Some(&raw)),
        None => existing.phone,
    };
    let email = match payload.email {
        Some(raw) => clean_opt(Some(&raw)),
        None => existing.email,
    };
    let notes = match payload.notes {
        Some(raw) => clean_opt(Some(&raw)),
        None => existing.notes,
    };
    let external_patient_ref = match payload.external_patient_ref {
        Some(raw) => clean_opt(Some(&raw)),
        None => existing.external_patient_ref,
    };

    let updated = sqlx::query_as::<_, PatientRow>(
        r#"
        UPDATE xcore_patients
        SET full_name = $2,
            mrn = $3,
            date_of_birth = $4,
            gender = $5,
            phone = $6,
            email = $7,
            notes = $8,
            external_patient_ref = $9
        WHERE id = $1
        RETURNING id, owner_user_id, clinic_id, full_name, mrn, date_of_birth,
                  gender, phone, email, notes, external_patient_ref, created_at, updated_at
        "#,
    )
    .bind(patient_id)
    .bind(&full_name)
    .bind(&mrn)
    .bind(date_of_birth)
    .bind(&gender)
    .bind(&phone)
    .bind(&email)
    .bind(&notes)
    .bind(&external_patient_ref)
    .fetch_one(pool)
    .await
    .map_err(map_patient_db_error)?;

    Ok(Json(PatientView::from(updated)))
}

pub async fn delete_patient(
    State(state): State<AppState>,
    user: AuthenticatedUser,
    Path(patient_id): Path<i64>,
) -> Result<StatusCode, ApiError> {
    let pool = state.require_db()?;
    require_patient_access(pool, &user, patient_id, true).await?;

    sqlx::query("DELETE FROM xcore_patients WHERE id = $1")
        .bind(patient_id)
        .execute(pool)
        .await
        .map_err(map_patient_db_error)?;

    Ok(StatusCode::NO_CONTENT)
}

pub async fn find_or_create_patient_from_dicom_metadata(
    pool: &PgPool,
    owner_user_id: i64,
    clinic_id: Option<i64>,
    dicom_patient_name: Option<&str>,
    dicom_patient_id: Option<&str>,
    dicom_dob: Option<NaiveDate>,
    dicom_sex: Option<&str>,
) -> Result<PatientView, ApiError> {
    let mrn = clean_opt(dicom_patient_id);
    if let Some(ref mrn_val) = mrn {
        let existing = match clinic_id {
            Some(cid) => {
                sqlx::query_as::<_, PatientRow>(
                    r#"
                    SELECT id, owner_user_id, clinic_id, full_name, mrn, date_of_birth,
                           gender, phone, email, notes, external_patient_ref, created_at, updated_at
                    FROM xcore_patients
                    WHERE clinic_id = $1 AND mrn = $2
                    LIMIT 1
                    "#,
                )
                .bind(cid)
                .bind(mrn_val)
                .fetch_optional(pool)
                .await?
            }
            None => {
                sqlx::query_as::<_, PatientRow>(
                    r#"
                    SELECT id, owner_user_id, clinic_id, full_name, mrn, date_of_birth,
                           gender, phone, email, notes, external_patient_ref, created_at, updated_at
                    FROM xcore_patients
                    WHERE clinic_id IS NULL AND owner_user_id = $1 AND mrn = $2
                    LIMIT 1
                    "#,
                )
                .bind(owner_user_id)
                .bind(mrn_val)
                .fetch_optional(pool)
                .await?
            }
        };

        if let Some(row) = existing {
            return Ok(PatientView::from(row));
        }
    }

    let full_name = clean_opt(dicom_patient_name)
        .map(|s| s.replace('^', " ").trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Unnamed DICOM Patient".to_string());

    let gender = dicom_sex.and_then(|raw| match raw.trim().to_uppercase().as_str() {
        "M" | "MALE" => Some("male".to_string()),
        "F" | "FEMALE" => Some("female".to_string()),
        "O" | "OTHER" => Some("other".to_string()),
        _ => None,
    });

    let safe_dob = dicom_dob.filter(|d| *d <= Utc::now().date_naive());

    let created = sqlx::query_as::<_, PatientRow>(
        r#"
        INSERT INTO xcore_patients (
            owner_user_id, clinic_id, full_name, mrn, date_of_birth, gender
        )
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, owner_user_id, clinic_id, full_name, mrn, date_of_birth,
                  gender, phone, email, notes, external_patient_ref, created_at, updated_at
        "#,
    )
    .bind(owner_user_id)
    .bind(clinic_id)
    .bind(&full_name)
    .bind(&mrn)
    .bind(safe_dob)
    .bind(&gender)
    .fetch_one(pool)
    .await
    .map_err(map_patient_db_error)?;

    Ok(PatientView::from(created))
}
