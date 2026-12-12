use thiserror::Error;

#[derive(Debug, Error)]
pub enum ImagingError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("DICOM parse error: {0}")]
    Dicom(String),
    #[error("Morita volume error: {0}")]
    Morita(String),
    #[error("Invalid study or series: {0}")]
    InvalidInput(String),
}
