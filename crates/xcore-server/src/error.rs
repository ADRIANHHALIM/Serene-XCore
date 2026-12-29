use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use xcore_domain::error::DomainError;
use xcore_report::error::ReportError;

#[derive(Debug)]
pub struct ApiError {
    pub status: StatusCode,
    pub code: &'static str,
    pub message: String,
    pub details: Option<Vec<String>>,
}

#[derive(Debug, Serialize)]
struct ErrorBody<'a> {
    error: &'a str,
    code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<&'a [String]>,
}

impl ApiError {
    pub fn bad_request(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn unauthorized(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn forbidden(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::FORBIDDEN,
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn not_found(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn conflict(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn payload_too_large(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::PAYLOAD_TOO_LARGE,
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn service_unavailable(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            code: "internal_error",
            message: message.into(),
            details: None,
        }
    }
}

impl From<DomainError> for ApiError {
    fn from(err: DomainError) -> Self {
        let status = StatusCode::from_u16(err.status).unwrap_or(StatusCode::BAD_REQUEST);
        Self {
            status,
            code: err.code,
            message: err.message,
            details: if err.details.is_empty() {
                None
            } else {
                Some(err.details)
            },
        }
    }
}

impl From<ReportError> for ApiError {
    fn from(err: ReportError) -> Self {
        let status = StatusCode::from_u16(err.status).unwrap_or(StatusCode::BAD_REQUEST);
        Self {
            status,
            code: err.code,
            message: err.message,
            details: err.details.map(|v| vec![v.to_string()]),
        }
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(err: sqlx::Error) -> Self {
        if matches!(err, sqlx::Error::PoolTimedOut) {
            tracing::warn!("database connection pool acquire timed out");
            return ApiError::service_unavailable(
                "database_busy",
                "Database connection pool is busy; please retry shortly",
            );
        }
        if let sqlx::Error::Database(ref db_err) = err {
            if db_err.code().as_deref() == Some("23505") {
                return ApiError::conflict("unique_violation", "Resource already exists");
            }
            if db_err.code().as_deref() == Some("23503") {
                return ApiError::bad_request(
                    "foreign_key_violation",
                    "Referenced resource does not exist",
                );
            }
            if db_err.code().as_deref() == Some("40P01") {
                tracing::warn!("database deadlock detected");
                return ApiError::conflict(
                    "transaction_conflict",
                    "Concurrent update conflict; please retry",
                );
            }
        }
        tracing::error!(error = %err, "database query failed");
        ApiError::internal("Internal database error")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let client_message = if self.status == StatusCode::INTERNAL_SERVER_ERROR {
            tracing::error!(
                code = self.code,
                detail = %self.message,
                "sanitizing internal server error response"
            );
            "Internal server error"
        } else {
            self.message.as_str()
        };
        let body = ErrorBody {
            error: client_message,
            code: self.code,
            details: if self.status == StatusCode::INTERNAL_SERVER_ERROR {
                None
            } else {
                self.details.as_deref()
            },
        };
        (self.status, Json(body)).into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    #[tokio::test]
    async fn internal_error_redacts_filesystem_paths_from_http_response() {
        let err = ApiError::internal("Failed to read /data/uploads/study_42/secret_patient.dcm");
        let resp = err.into_response();
        assert_eq!(resp.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let bytes = to_bytes(resp.into_body(), 16 * 1024).await.unwrap();
        let body = String::from_utf8(bytes.to_vec()).unwrap();
        assert!(!body.contains("/data/uploads"));
        assert!(!body.contains("secret_patient.dcm"));
        assert!(body.contains("Internal server error"));
    }

    #[test]
    fn pool_timeout_maps_to_service_unavailable() {
        let api_err = ApiError::from(sqlx::Error::PoolTimedOut);
        assert_eq!(api_err.status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(api_err.code, "database_busy");
    }
}
