use thiserror::Error;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("{message}")]
pub struct DomainError {
    pub code: &'static str,
    pub status: u16,
    pub message: String,
    pub details: Vec<String>,
}

impl DomainError {
    pub fn bad_request(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            status: 400,
            message: message.into(),
            details: Vec::new(),
        }
    }

    pub fn bad_request_with_details(
        code: &'static str,
        message: impl Into<String>,
        details: Vec<String>,
    ) -> Self {
        Self {
            code,
            status: 400,
            message: message.into(),
            details,
        }
    }

    pub fn conflict(
        code: &'static str,
        message: impl Into<String>,
        details: Vec<String>,
    ) -> Self {
        Self {
            code,
            status: 409,
            message: message.into(),
            details,
        }
    }
}
