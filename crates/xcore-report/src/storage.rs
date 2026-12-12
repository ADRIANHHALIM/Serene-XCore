use std::fs;
use std::path::{Component, Path, PathBuf};

use uuid::Uuid;

use crate::error::ReportError;
use crate::fingerprint::sha256_hex;
use crate::pixel_validator::ValidatedRender;

#[derive(Debug, Clone)]
pub struct ReportStorage {
    root: PathBuf,
}

impl ReportStorage {
    pub fn from_storage_root(storage_root: impl AsRef<Path>) -> Self {
        Self {
            root: storage_root.as_ref().join("analysis-reports"),
        }
    }

    pub fn safe_resolve(&self, rel_path: &str) -> Result<PathBuf, ReportError> {
        let candidate = Path::new(rel_path);
        if candidate.is_absolute() {
            return Err(ReportError::bad_request(
                "invalid_storage_path",
                "Storage path must be relative",
            ));
        }

        let mut normalized = PathBuf::new();
        for component in candidate.components() {
            match component {
                Component::Normal(part) => normalized.push(part),
                Component::CurDir => {}
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err(ReportError::bad_request(
                        "invalid_storage_path",
                        "Storage path traversal is not allowed",
                    ));
                }
            }
        }

        if normalized.as_os_str().is_empty() {
            return Err(ReportError::bad_request(
                "invalid_storage_path",
                "Storage path cannot be empty",
            ));
        }

        Ok(self.root.join(normalized))
    }

    /// Writes a validated render immutably keyed by its SHA-256 digest.
    pub fn write_render(
        &self,
        case_id: Uuid,
        item_id: Uuid,
        render_type: &str,
        validated: &ValidatedRender,
    ) -> Result<String, ReportError> {
        let kind = render_type.to_ascii_lowercase();
        let rel_path = format!(
            "{case_id}/renders/{item_id}/{kind}-{}.{}",
            validated.checksum, validated.extension
        );
        let full_path = self.safe_resolve(&rel_path)?;

        if let Some(parent) = full_path.parent() {
            fs::create_dir_all(parent).map_err(|e| {
                ReportError::internal("io_error", format!("Failed to create render dir: {e}"))
            })?;
        }

        if !full_path.exists() {
            fs::write(&full_path, &validated.bytes).map_err(|e| {
                ReportError::internal("io_error", format!("Failed to write render artifact: {e}"))
            })?;
        }

        Ok(rel_path)
    }

    pub fn write_pdf(
        &self,
        case_id: Uuid,
        report_id: Uuid,
        version: i32,
        bytes: &[u8],
    ) -> Result<(String, String), ReportError> {
        let checksum = sha256_hex(bytes);
        let rel_path = format!("{case_id}/reports/v{version}-{report_id}.pdf");
        let full_path = self.safe_resolve(&rel_path)?;

        if let Some(parent) = full_path.parent() {
            fs::create_dir_all(parent).map_err(|e| {
                ReportError::internal("io_error", format!("Failed to create report dir: {e}"))
            })?;
        }

        fs::write(&full_path, bytes).map_err(|e| {
            ReportError::internal("io_error", format!("Failed to write report PDF: {e}"))
        })?;

        Ok((rel_path, checksum))
    }

    pub fn read_file(&self, rel_path: &str) -> Result<Vec<u8>, ReportError> {
        let full_path = self.safe_resolve(rel_path)?;
        fs::read(&full_path).map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                ReportError::not_found("artifact_not_found", "Stored artifact file not found")
            } else {
                ReportError::internal("io_error", format!("Failed to read artifact: {e}"))
            }
        })
    }

    pub fn remove_file(&self, rel_path: &str) -> Result<(), ReportError> {
        let full_path = self.safe_resolve(rel_path)?;
        match fs::remove_file(&full_path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(ReportError::internal(
                "io_error",
                format!("Failed to remove artifact: {e}"),
            )),
        }
    }
}
