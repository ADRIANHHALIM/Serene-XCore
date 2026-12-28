use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClinicRole {
    ClinicOwner,
    ClinicalDirector,
    AuthorizedClinicDoctor,
    ClinicAdminXcore,
    Dentist,
    Student,
}

impl ClinicRole {
    pub fn from_legacy_str(raw: &str) -> Option<Self> {
        match raw.trim() {
            "owner" | "clinic_owner" => Some(Self::ClinicOwner),
            "clinical_director" => Some(Self::ClinicalDirector),
            "authorized_clinic_doctor" => Some(Self::AuthorizedClinicDoctor),
            "clinic_admin_xcore" => Some(Self::ClinicAdminXcore),
            "dentist" => Some(Self::Dentist),
            "student" => Some(Self::Student),
            _ => None,
        }
    }

    pub fn is_clinic_portal_authorized(self) -> bool {
        matches!(
            self,
            Self::ClinicOwner
                | Self::ClinicalDirector
                | Self::AuthorizedClinicDoctor
                | Self::ClinicAdminXcore
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ViewerType {
    #[serde(rename = "2d")]
    TwoD,
    #[serde(rename = "slice")]
    Slice,
    #[serde(rename = "3d")]
    ThreeD,
}

impl ViewerType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::TwoD => "2d",
            Self::Slice => "slice",
            Self::ThreeD => "3d",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SliceAxis {
    Axial,
    Coronal,
    Sagittal,
}

impl SliceAxis {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Axial => "axial",
            Self::Coronal => "coronal",
            Self::Sagittal => "sagittal",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnnotationType {
    Arrow,
    Circle,
    Text,
    Freehand,
    Region,
    Brush,
    Measurement,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewStatus {
    Draft,
    Submitted,
    Approved,
    Rejected,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RadiographType {
    Periapical,
    Panoramic,
    Bitewing,
    Occlusal,
    Cephalometric,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SourceKind {
    Dicom,
    StaticJpg,
    StaticPng,
    StaticTiff,
    Morita,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CaseStatus {
    Draft,
    Finalized,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ReportStatus {
    Draft,
    Final,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RenderKind {
    Clean,
    Annotated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ReportPreflightStatus {
    Ready,
    Stale,
    Missing,
    Legacy,
    Invalid,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct SourceInstanceKey(pub String);

impl SourceInstanceKey {
    pub fn compute(
        series_uid: &str,
        sop_instance_uid: Option<&str>,
        frame_index: Option<i32>,
        image_index: Option<i32>,
    ) -> Self {
        let trimmed_series = series_uid.trim();
        let trimmed_sop = sop_instance_uid
            .map(str::trim)
            .filter(|value| !value.is_empty());

        if let Some(sop) = trimmed_sop {
            if let Some(frame) = frame_index.filter(|&idx| idx >= 0) {
                return Self(format!("sop:{sop}:frame:{frame}"));
            }
            return Self(format!("sop:{sop}"));
        }

        if let Some(img) = image_index.filter(|&idx| idx >= 0) {
            return Self(format!("series:{trimmed_series}:image:{img}"));
        }

        Self(format!("series:{trimmed_series}:legacy"))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Study {
    pub id: i64,
    pub patient_id: Option<i64>,
    pub dentist_id: Option<i64>,
    pub clinic_id: Option<i64>,
    pub study_date: NaiveDate,
    pub description: Option<String>,
    pub modality: String,
    pub folder_name: String,
    pub original_name: Option<String>,
    pub status: String,
    pub metadata: Value,
    pub size_in_bytes: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Series {
    pub id: i64,
    pub study_id: i64,
    pub series_number: Option<i32>,
    pub modality: String,
    pub description: Option<String>,
    pub body_part: Option<String>,
    pub slice_thickness: Option<f64>,
    pub pixel_spacing: Option<Value>,
    pub kv: Option<f64>,
    pub ma: Option<f64>,
    pub exposure_time: Option<f64>,
    pub num_slices: i32,
    pub folder_path: String,
    pub preview_image_url: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Annotation {
    pub id: String,
    pub study_id: i64,
    pub series_uid: String,
    pub viewer_type: ViewerType,
    pub slice_axis: Option<SliceAxis>,
    pub slice_index: Option<i32>,
    pub sop_instance_uid: Option<String>,
    pub instance_number: Option<i32>,
    pub frame_index: Option<i32>,
    pub image_index: Option<i32>,
    pub source_instance_key: Option<SourceInstanceKey>,
    #[serde(rename = "type")]
    pub annotation_type: AnnotationType,
    pub coordinates: Value,
    pub label: Option<String>,
    pub color: Option<String>,
    pub metadata: Value,
    pub review_status: ReviewStatus,
    pub reviewed_by: Option<i64>,
    pub reviewed_at: Option<DateTime<Utc>>,
    pub reviewer_comment: Option<String>,
    pub confidence_score: f64,
    pub created_by: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StructuredFinding {
    pub id: Uuid,
    pub marker_number: i32,
    pub annotation_id: String,
    pub measurement_id: Option<String>,
    pub region: Option<String>,
    pub tooth_numbers: Vec<String>,
    pub title: Option<String>,
    pub description: String,
    pub annotation_type: Option<String>,
    pub display_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaseItem {
    pub id: Uuid,
    pub case_id: Uuid,
    pub study_id: i64,
    pub series_id: Option<i64>,
    pub series_uid: String,
    pub sop_instance_uid: Option<String>,
    pub instance_number: Option<i32>,
    pub frame_index: Option<i32>,
    pub image_index: Option<i32>,
    pub source_instance_key: SourceInstanceKey,
    pub source_kind: Option<SourceKind>,
    pub viewer_type: ViewerType,
    pub radiograph_type: RadiographType,
    pub tooth_numbers: Vec<String>,
    pub display_order: i32,
    pub title: Option<String>,
    pub findings: Option<String>,
    pub structured_findings: Vec<StructuredFinding>,
    pub render_storage_path: Option<String>,
    pub render_checksum: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalysisCase {
    pub id: Uuid,
    pub patient_id: i64,
    pub created_by: i64,
    pub title: String,
    pub status: CaseStatus,
    pub clinical_data: Value,
    pub conclusion: Option<String>,
    pub items: Vec<CaseItem>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}
